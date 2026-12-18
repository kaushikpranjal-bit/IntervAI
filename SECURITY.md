# IntervAI — Security Architecture & Controls

This document details the security controls, authentication lifecycle, real-time authorization policies, and operational hardening implemented across the IntervAI platform.

---

## 1. Authentication & Session Security

### Access & Refresh Token Lifecycle
- **Short-lived Access Tokens (`JWT_ACCESS_EXPIRES_IN`, default `15m`)**: Signed with HS256 using `JWT_SECRET` (no hardcoded secret is accepted in production; development/test uses ephemeral runtime CSPRNG keys when omitted). Verified by `server/src/shared/utils/jwt.utils.js` and `server/src/shared/middlewares/auth.middleware.js`.
- **Rotating Refresh Tokens (`JWT_REFRESH_EXPIRES_IN`, default `7d`)**:
  - Issued exclusively as `HttpOnly` cookies (`intervai_refresh`, `SameSite=Lax`, `HttpOnly`, `Path=/api/auth`, `Secure` in production) and persisted as SHA-256 hashes in `RefreshToken` (`server/src/modules/auth/refresh-token.model.js`) grouped by `familyId`. Raw refresh tokens are stripped from browser JSON responses and never written to `localStorage`.
  - Browser clients retain short-lived access tokens strictly in JavaScript memory, coordinate silent refresh across tabs with `navigator.locks` (`intervai_auth_refresh`), and broadcast sign-outs via `BroadcastChannel`.
  - Every `POST /api/auth/refresh` performs an atomic `findOneAndUpdate({ tokenHash, revokedAt: null })` rotation, eliminating concurrent refresh race conditions.
  - **Reuse Detection**: Presenting a previously rotated/revoked refresh token revokes the entire `familyId` session family (`REUSE_DETECTED`), increments `tokenVersion`, and immediately disconnects active sockets via Redis pub/sub.
- **Strict Token-Version & Session Revocation**: Legacy `tv`-less access tokens and `jti`-less dual-camera tokens are rejected unconditionally (`401`). `logout`, `logout-all`, password resets, and admin deactivations publish revocation events over `intervai:auth:revoked` to disconnect sockets immediately across all backend instances.
- **CSRF Protection (`csrf.middleware.js`)**: Uses constant-time `crypto.timingSafeEqual` comparison enforcing `X-CSRF-Token` matching `intervai_csrf` whenever `intervai_refresh` cookie or cookie authentication is used.

### Password & Brute-Force Protection
- **Password Strength (`auth.validation.js`)**: Requires >= 8 characters with uppercase, lowercase, numeric, and special characters. Hashed via `bcryptjs` (salt rounds = 10).
- **Brute-Force Lockout (`auth.model.js`, `auth.service.js`)**: Tracks `failedLoginAttempts`; locks accounts for 15 minutes (`lockUntil`) after 5 consecutive invalid attempts and records an `AuditLog` entry.
- **Password Reset & Email Verification**: Tokens are stored exclusively as SHA-256 hashes with expiration timestamps (`passwordResetExpires`, `emailVerifyExpires`).

### Privilege Escalation Prevention & CSRF
- **Public Registration**: `POST /api/auth/register` unconditionally enforces `accountRole = 'STUDENT'`; any attempt to supply `COMPANY` or `ADMIN` returns HTTP `403`.
- **CSRF Protection (`csrf.middleware.js`)**: Cookie-authenticated requests (`intervai_refresh` without an explicit JSON body token) require double-submit validation (`X-CSRF-Token` header matching `intervai_csrf` cookie).

---

## 2. Socket.IO Authorization & Room Isolation

All WebSocket events are governed by `server/src/sockets/middleware/socket-auth.middleware.js`:

1. **Handshake Verification (`socketAuthMiddleware`)**:
   - Validates JWT signature, active `User.isActive` flag, and matching `User.tokenVersion`.
   - For `DUAL_CAM_PAIRING` tokens, verifies the `DualCamSession` record by `jti` is neither `REVOKED` nor `EXPIRED` and matches an enrolled non-terminal interview.
2. **Per-Event Authorization (`authorizeInterviewSocketEvent`)**:
   Every interview-scoped event (`join-room`, `code-change`, `coding:token:*`, `system-design:change`, `question:change`, `question:followup:push`, `chat:message`, `monitoring:violation`, `webrtc:*`, `dual-camera:*`) enforces:
   - Authenticated user identity and `isActive === true`.
   - Active Socket.IO room membership (`socket.rooms.has(roomCode)` or explicit `join-room` verification via REST/database participation).
   - Valid interview existence and non-terminal lifecycle status (`CREATED`, `WAITING`, `ACTIVE`, `SCHEDULED` where appropriate).
   - Role & resource ownership checks (e.g., interviewer-only `question:change`, `coding:token:grant`, `question:followup:push`).
   - Same-room recipient validation (`isTargetInRoom(io, roomCode, targetSocketId)`) for targeted WebRTC signaling so candidates/attackers can never emit offers/answers/ICE candidates into other rooms.
   - Maximum payload byte enforcement (`maxBytes`) and 512 KB `maxHttpBufferSize` at the Engine.IO transport level.
3. **WebRTC Auto-Join Removal**: `webrtc:offer`, `webrtc:answer`, `webrtc:ice-candidate`, `webrtc:request-offer`, and `webrtc:screen-share` do **not** call `socket.join()`. Unauthorized requests are rejected cleanly without mutating room state.
4. **Multi-Tab Token Safety**: Disconnect handlers release the coding token only if `room.token.holderSocketId === socket.id`, preventing a secondary browser tab disconnect from revoking an active editing session.

---

## 3. HTTP API Security, Execution Sandboxing & Prompt Security

- **Security Headers & CORS**: `helmet` (X-Content-Type-Options, X-Frame-Options, etc.), strict origin whitelist via `CLIENT_URL` / `PUBLIC_CLIENT_URL` (supporting `ALLOWED_ORIGIN_PATTERNS` when configured), and `512kb` JSON/URL-encoded body size caps (`server/src/app.js`).
- **MongoDB Query Injection Protection (`sanitize.middleware.js`)**: Recursively strips `$`-prefixed operators and `__proto__` / `constructor` / `prototype` keys from `req.body`, `req.query`, and `req.params`.
- **Centralized Zod Validation (`validate.middleware.js`)**: Strict request schema validation on auth, interviews, questions, coding execution, and monitoring routes.
- **Rate Limiting & Quotas (`rateLimit.middleware.js`)**:
  - IPv6-safe rate limiters (`ipKeyGenerator`) on code execution (`executionLimiter` applied to `/run`, `/submit`, `/practice/run`, and `/practice/submit`) and AI endpoints (`aiRateLimiter` + Redis-backed daily per-user quota).
- **Authoritative Code Execution (`coding.service.js`, `judge0.service.js`)**:
  - Enforces 64 KB source code limit, 16 KB stdin limit, CPU/wall/memory sandbox limits, and a Redis-backed distributed per-user concurrency semaphore (max 2 concurrent executions per account across backend instances).
  - `Idempotency-Key` headers on both interview (`/api/coding/submit`) and practice (`/api/coding/practice/submit`) endpoints bind to SHA-256 payload hashes (`ConflictError` `409` on key reuse with mismatched payload), while upstream Judge0 outages throw `503 ServiceUnavailableError` instead of persisting false `score: 0` failures.
  - Hidden tests (`hiddenTests`) and reference solutions (`solution`, `referenceSolution`) are stripped from candidate responses via `sanitizeQuestionForClient` and submission masking (`[Hidden Test Case]`).
- **Dual-Camera Replay & Revocation**: `DualCamSession` transitions atomically `PENDING -> ACTIVE -> DISCONNECTED` on connect/disconnect, issues single-use rotated `reconnectTokenHash` credentials on `dual-camera:session`, supersedes prior sessions on new pairing requests, provides scoped `POST /api/monitoring/dual-camera/ice-servers`, and disconnects devices across all instances via Redis pub/sub upon revocation or interview completion.
- **Prompt Injection Defense (`ai-monitoring/src/prompt-security.ts`)**: All 6 AI evaluation/generation/assistant/resume/system-design paths sanitize control characters, strip nested delimiter lookalikes (`<UNTRUSTED_INPUT>` / `&lt;UNTRUSTED_INPUT`), wrap untrusted inputs inside structural tags, and apply explicit instruction-isolation rules.

---

## 4. Secret Management & Log Redaction

- Actual `.env` files are excluded by `.gitignore` and omitted from distributable releases; documented `.env.example` templates exist at the root, `server/`, `ai-monitoring/`, and `frontend/`.
- Startup validation (`server/src/config/env.js`) checks required environment variables (`MONGODB_URI`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `AI_SERVICE_TOKEN` in production).
- Structured JSON logs (`server/src/shared/utilities/logger.js`) redact bearer tokens, passwords, secrets, MongoDB URI credentials (`sanitizeMongoUri`), email addresses, and raw source code.
- **Credential Rotation Guidance**: Before deploying or distributing after audit/testing, rotate `JWT_SECRET`, `JWT_REFRESH_SECRET`, `AI_SERVICE_TOKEN`, `TURN_SECRET`, `JUDGE0_API_KEY`, `SMTP_PASS`, and any live `GEMINI_API_KEY` (such as keys stored locally in unbundled `.env` files). Never commit credentials to version control or include `.env` files in release archives (enforced by `scripts/validate-release.sh`).
