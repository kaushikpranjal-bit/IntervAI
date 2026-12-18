# IntervAI — API Documentation & WebSocket Events

Complete reference for the REST endpoints and Socket.IO event contracts in IntervAI.

---

## 1. Authentication & Security Headers

- Private endpoints accept `Authorization: Bearer <access_token>` (default lifetime `15m`).
- Cookie-based refresh/logout endpoints (`/api/auth/refresh`, `/api/auth/logout`) use HttpOnly cookie `intervai_refresh` paired with double-submit CSRF protection (`X-CSRF-Token` header matching `intervai_csrf` cookie, issued via `GET /api/auth/csrf-token` or login/register responses).
- Request payloads are capped at `512 KB` (`10 MB` max for `multer` memory buffer on resume uploads, validated for `%PDF-` / DOCX `PK\x03\x04` magic bytes and capped by `resume.service.js`).

---

## 2. Health & Readiness (`/api/health`)

| Method | Endpoint | Access | Description |
|---|---|---|---|
| `GET` | `/api/health` | Public | Basic service ping |
| `GET` | `/api/health/live` | Public | Liveness probe (`status: LIVE`, `uptimeSeconds`) |
| `GET` | `/api/health/ready` | Public | Readiness probe inspecting MongoDB, Redis, workers, AI service `/health`, and Judge0 (`200 READY` / `503 DEGRADED`) |

---

## 3. Authentication & Profile (`/api/auth`)

| Method | Endpoint | Access | Description |
|---|---|---|---|
| `GET` | `/api/auth/csrf-token` | Public | Issue/read double-submit CSRF token cookie |
| `POST` | `/api/auth/register` | Public | Register a `STUDENT` account (rejects `COMPANY`/`ADMIN` with `403`). Returns access token + sets refresh/CSRF cookies |
| `POST` | `/api/auth/login` | Public | Authenticate credentials with brute-force lockout protection |
| `POST` | `/api/auth/refresh` | Cookie/Body + CSRF | Rotate refresh token pair; revokes entire token family on reuse detection |
| `POST` | `/api/auth/logout` | Cookie/Body + CSRF | Revoke current refresh token session and clear auth cookies |
| `POST` | `/api/auth/logout-all` | Private | Increment `User.tokenVersion` and revoke all active refresh token families |
| `POST` | `/api/auth/forgot-password` | Public | Generate expiring SHA-256 hashed password reset token |
| `POST` | `/api/auth/reset-password` | Public | Consume reset token, update password, and revoke existing sessions |
| `POST` | `/api/auth/verify-email` | Public | Verify email confirmation token |
| `GET` | `/api/auth/me` | Private | Fetch authenticated user profile & preferences |
| `PATCH` | `/api/auth/profile` | Private | Update name and user notification/theme preferences |
| `POST` | `/api/auth/change-password` | Private | Verify current password, enforce complexity policy, and update password |

---

## 4. Interviews, Collaboration & Reporting (`/api/interviews`)

| Method | Endpoint | Access | Description |
|---|---|---|---|
| `GET` | `/api/interviews/ice-servers` | Private | Fetch STUN list plus short-lived Coturn HMAC TURN credentials when `TURN_SECRET` is configured |
| `POST` | `/api/interviews` | `COMPANY` / `ADMIN` | Create interview from 5-step wizard payload (type, scoring weights, monitoring config, questions) |
| `GET` | `/api/interviews/templates` | `COMPANY` / `ADMIN` | Retrieve reusable interview configuration templates |
| `GET` | `/api/interviews` | Private | List interviews associated with the user |
| `GET` | `/api/interviews/room/:roomCode` | Private | Fetch interview preview & configuration by `INT-XXXXXX` room code |
| `POST` | `/api/interviews/join` | Private | Validate authorization & enter waiting room / interview |
| `POST` | `/api/interviews/:id/invite` | `COMPANY` / `ADMIN` | Invite student by email and record participation invite |
| `POST` | `/api/interviews/:id/admit` | `COMPANY` / `ADMIN` | Admit candidate from waiting room |
| `POST` | `/api/interviews/:id/start` | `COMPANY` / `ADMIN` | Atomic transition to `ACTIVE`, sets `startedAt`/`expectedEndsAt`, schedules expiration |
| `POST` | `/api/interviews/:id/complete` | `COMPANY` / `ADMIN` | Atomic idempotent completion (`COMPLETED`), revokes dual-cam tokens, builds report |
| `POST` | `/api/interviews/:id/cancel` | `COMPANY` / `ADMIN` | Cancel non-terminal session |
| `GET` | `/api/interviews/:id` | Private | Fetch interview document (sanitized for candidates; `companyNotes` withheld) |
| `GET` | `/api/interviews/:id/chat` | Private | Fetch persisted room chat history |
| `PUT` | `/api/interviews/:id/notes` | `COMPANY` / `ADMIN` | Persist private interviewer notes |
| `GET` | `/api/interviews/:id/report` | Private | Retrieve versioned `InterviewReport` scorecard |
| `POST` | `/api/interviews/:id/report/generate` | Private | Regenerate report scorecard & AI summary on demand |
| `POST` | `/api/interviews/mock` | `STUDENT` | Create AI mock interview (falls back explicitly to `FALLBACK` curated set if AI unavailable) |
| `POST` | `/api/interviews/p2p` | `STUDENT` | Legacy room creation, kept for older clients. New clients use `POST /api/collab-rooms`. Rooms are classified as Peer Interview when the title starts with `P2P Mock:`, and as Group Coding otherwise. The old `POST /api/interviews/:id/swap-roles` route has been removed (404). |
| `POST` | `/api/interviews/:id/text-submit` | Participant | Submit theory/MCQ answer for evaluation |
| `GET` / `GET .../:answerId` | `/api/interviews/:id/answers` | Private | List or inspect submitted answers |
| `POST` | `/api/interviews/:id/adaptive-turn` | `COMPANY` / `ADMIN` | Persist evaluated adaptive follow-up turn |
| `POST` | `/api/interviews/:id/progress` | `COMPANY` / `ADMIN` | Update synchronized active question index |
| `POST` | `/api/interviews/:id/hint` | Private | Request AI hint (rate & quota limited) |
| `POST` / `GET` | `/api/interviews/:id/system-design/state` | Private | Persist or load whiteboard nodes/edges/notes |
| `POST` / `GET` | `/api/interviews/:id/system-design/submit` & `.../evaluation` | Private | Evaluate whiteboard architecture with Gemini |
| `POST` / `GET` / `PUT` | `/api/interviews/:id/resume/upload` / `.../resume` | Private | Upload validated PDF/DOCX resume or update profile |
| `POST` | `/api/interviews/:id/resume/generate-questions` | `COMPANY` / `ADMIN` | Generate tailored questions from parsed resume |
| `GET` | `/api/interviews/dashboard-summary`, `/students`, `/analytics` | `COMPANY` / `ADMIN` | Real database aggregations for company dashboard & analytics |

---

## 4a. Collaborative Rooms (`/api/collab-rooms`)

One feature for peer interviews (`PEER_INTERVIEW`, exactly 2 people, fixed interviewer/candidate roles) and group coding (`GROUP_CODING`, at most `COLLAB_GROUP_MAX_PARTICIPANTS`, default 6, ceiling 8). Rooms are opened with `/room/:roomCode`, the same link format as before. Room settings are stored in `interview.collabRoom` and returned as `interview.collab` by `GET /api/interviews/:id` and the join endpoint. Rooms created before this feature have no `collabRoom` and are classified when read; they are never rewritten.

| Method | Path | Access | Description |
|---|---|---|---|
| `GET` | `/api/collab-rooms` | `STUDENT` / `ADMIN` | `{ recent, publicRooms, limits }`: your rooms (active and ended), plus public group rooms that are open to join |
| `POST` | `/api/collab-rooms` | `STUDENT` (10/min) | Create a room. Body: `sessionType`, `problem` (`{source:'LIBRARY',questionId}` \| `{source:'PROBLEM_ID',problemId}` \| `{source:'CUSTOM'\|'AI',custom}` \| `{source:'DISCUSSION',topic,notes}`), `testCases` (`{mode:'PROBLEM'\|'AI'\|'MANUAL'\|'NONE', cases}`, at most 30 cases), and optional `title`, `durationMinutes`, `visibility` (group rooms only), `creatorRole` (peer rooms only). Discussion rooms must use `NONE`. |
| `GET` | `/api/collab-rooms/problems?q=&difficulty=` | `STUDENT` / `ADMIN` | Published library coding problems. Hidden tests and reference solutions are never returned. |
| `GET` | `/api/collab-rooms/problems/:problemId` | `STUDENT` / `ADMIN` | Look up a library problem by its ObjectId or `externalId` (404 `PROBLEM_NOT_FOUND`) |
| `GET` | `/api/collab-rooms/:id/members` | Member | Participants, peer roles and room settings |
| `POST` | `/api/collab-rooms/ai/problem` | `STUDENT`: 5/min, `COLLAB_AI_DAILY_QUOTA` (default 20/day) plus the general AI quota | Draft a problem from `{ topic, difficulty, category?, focus? }`. The result is marked `verified:false` and the user edits it before creating a room. |
| `POST` | `/api/collab-rooms/ai/test-cases` | Same limits | Draft test cases for a problem. Unusable cases are dropped. |

AI endpoints never return made-up content. If the AI service is unavailable they answer `503 AI_UNAVAILABLE`; if its output cannot be used they answer `502 AI_INVALID_OUTPUT`. Input is validated before any quota is used.

Admission and capacity errors (REST `409`/`403` or socket `room:error`): `ROOM_FULL`, `REMOVED_FROM_ROOM`, `ROOM_BUSY` (retry), `FORBIDDEN_ROLE`. In peer rooms only the candidate can submit. Rooms without tests reject submission with `409 EVALUATION_DISABLED`; Run Code still works with custom input.

## 5. Coding & Execution (`/api/coding`)

All 4 execution endpoints (`/run`, `/submit`, `/practice/run`, `/practice/submit`) enforce `executionLimiter` and `dailyQuotaMiddleware('CODING')`.

| Method | Endpoint | Access | Description |
|---|---|---|---|
| `GET` | `/api/coding/languages` | Public | List supported Judge0 runtimes and IDs |
| `POST` | `/api/coding/run` | Private | Run code against custom `stdin` in interview context |
| `POST` | `/api/coding/submit` | Private | Idempotent (`Idempotency-Key`) authoritative hidden-test grading + AI feedback |
| `GET` | `/api/coding/submissions/:interviewId` | Private | Retrieve interview submissions (hidden inputs/expected outputs masked) |
| `POST` | `/api/coding/practice/run` | Private | Execute code with custom `stdin` in coding playground |
| `POST` | `/api/coding/practice/submit` | Private | Idempotent authoritative grading for practice questions; updates `QuestionProgress` |
| `GET` | `/api/coding/practice/submissions` & `/:questionId` | Private | List candidate practice submission history |

---

## 6. Question Bank (`/api/questions`)

| Method | Endpoint | Access | Description |
|---|---|---|---|
| `GET` | `/api/questions/practice` | Private | Safe `$and`-scoped discovery of published questions (filters unpublished company drafts) |
| `GET` | `/api/questions/companies` | Private | List companies with published practice problems |
| `GET` | `/api/questions/library` | `COMPANY` / `ADMIN` | List owning company / global reusable library |
| `POST` | `/api/questions` | `COMPANY` / `ADMIN` | Create question (Coding, MCQ, Text, System Design) with duplicate detection |
| `PUT` | `/api/questions/:id` | `COMPANY` / `ADMIN` | Update question and bump snapshot `version` |
| `PATCH` | `/api/questions/:id/publish` | `COMPANY` / `ADMIN` | Toggle publication state |
| `PATCH` | `/api/questions/:id/review-status` | `COMPANY` / `ADMIN` | Update moderation/review status |
| `POST` | `/api/questions/generate-ai` | `COMPANY` / `ADMIN` | Generate draft questions via Gemini (`aiRateLimiter` + daily quota) |
| `POST` | `/api/questions/bulk` | `COMPANY` / `ADMIN` | Persist reviewed batch of generated/authored questions |
| `POST` | `/api/questions/assign-to-interview` | `COMPANY` / `ADMIN` | Clone library question snapshot (`sourceQuestionId`, `sourceVersion`) onto interview |
| `GET` | `/api/questions/interview/:interviewId` | Private | Fetch interview questions (sanitized for candidates) |
| `GET` | `/api/questions/:id` | Private | Fetch single question (sanitized for candidates) |
| `DELETE` | `/api/questions/:id` | `COMPANY` / `ADMIN` | Delete owned question |
| `POST` | `/api/questions/:id/progress` | Private | Update practice problem status |
| `POST` | `/api/questions/:id/ai-assist` | Private | Request practice AI coaching hints (`aiRateLimiter` + quota) |

---

## 7. Monitoring & Admin (`/api/monitoring`, `/api/admin`)

### Monitoring (`/api/monitoring`)
- `POST /api/monitoring/violations`: Persist validated active-participant violation log (deduplicated within cooldown window).
- `GET /api/monitoring/violations/:interviewId`: Retrieve session violations (authorized participants/admin only).
- `PATCH /api/monitoring/violations/:id/review`: Reviewer marks alert `CONFIRMED`, `DISMISSED`, or `UNREVIEWED` (`CONFIRMED`/`DISMISSED` affects integrity scoring).
- `POST /api/monitoring/dual-camera/token`: Enrolled candidate generates revocable `15m` pairing JWT backed by `DualCamSession`.
- `POST /api/monitoring/dual-camera/revoke`: Revoke active dual-camera sessions for an interview.
- `GET /api/monitoring/dual-camera/status/:interviewId`: View dual-camera connection status (authorized users only).

### Admin (`/api/admin` — `ADMIN` role required)
- `GET /api/admin/users`, `POST /api/admin/users`, `PATCH /api/admin/users/:id` (deactivation bumps `tokenVersion` and logs `AuditLog`)
- `GET /api/admin/companies`, `GET /api/admin/interviews`, `GET /api/admin/questions`, `GET /api/admin/reports`
- `GET /api/admin/audit-logs`

---

## 8. WebSocket (Socket.IO) Protocol

Every connection authenticates via `socketAuthMiddleware` (`auth: { token }` or `{ pairingToken }`) and every interview event runs `authorizeInterviewSocketEvent`. Targeted signaling validates `isTargetInRoom(io, roomCode, targetSocketId)` and **no WebRTC event auto-joins rooms**.

| Direction | Event | Purpose |
|---|---|---|
| C -> S | `join-room` | Verify membership/status and enter interview room; triggers `room-state` + chat history |
| C -> S | `code-change` | Versioned collaborative code update (coding token holder only) |
| C -> S | `coding:token:request` / `grant` / `release` / `revoke` | Request, assign, relinquish, or revoke coding edit control |
| C -> S | `chat:message` | Persist chat message to MongoDB and broadcast to room |
| C -> S | `question:change` / `question:followup:push` | Interviewer-only question navigation and persistent AI follow-up creation |
| C -> S | `system-design:change` | Authorized canvas state sync (`nodes`, `edges`, `diagramNotes`). Used by company interviews and AI mocks only. |
| C -> S | `whiteboard:sync` | Collaborative Rooms only. Ack: `{ ok, elements, seq, clearSeq }` |
| C -> S | `whiteboard:op` | `{ roomId, op }` where `op` is `{kind:'add',elements}` (at most 20), `{kind:'remove',ids}` or `{kind:'clear',scope:'all'\|'mine'}`. Only the moderator can use `scope:'all'`. Each item is stored separately and adds are idempotent, so simultaneous drawing never overwrites anyone's work. The ack and the broadcast carry a per-room `seq`. Rate limit: 60 per 10 s. |
| C <-> S | `whiteboard:preview` | Volatile in-progress stroke relay, not stored (120 per 10 s, 24 KB) |
| S -> C | `collab:members` | Current participants and peer roles after a join or removal |
| S -> C | `room:participant-removed` | `{ interviewId, userId, targetUserId }`. The removed user's sockets are evicted. |
| C -> S | `monitoring:violation` | Deduplicated violation persistence + live `violation-alert` to interviewers |
| C <-> S | `webrtc:offer`, `webrtc:answer`, `webrtc:ice-candidate`, `webrtc:request-offer`, `webrtc:screen-share` | Same-room authorized WebRTC signaling |
| C <-> S | `dual-camera:join`, `dual-camera:offer`, `dual-camera:answer`, `dual-camera:ice-candidate` | Isolated `SECONDARY_CAM` mobile pairing handshake & stream signaling (`dual-cam-<roomCode>`) |
| C -> S | `monitoring:heartbeat` | Periodic proctoring session liveness & camera coverage telemetry |

### Additional Lifecycle, Monitoring & Reporting Endpoints (v2026)

| Method & Path | Roles | Purpose |
| :--- | :--- | :--- |
| `POST /api/monitoring/session/heartbeat` | `STUDENT` | Persist monitoring duration, camera connectivity, coverage & interruptions |
| `PATCH /api/interviews/:id/reschedule` | `COMPANY`, `ADMIN` | Reschedule session time, append `rescheduleHistory`, send reschedule email if SMTP configured |
| `POST /api/interviews/:id/remind` | `COMPANY`, `ADMIN` | Send reminder notification for upcoming/active session |
| `PATCH /api/reports/:id/adjust` | `COMPANY` (owner), `ADMIN` | Audited manual `overallScore` override requiring reviewer reason (`manualAdjustmentHistory`) |
| `POST /api/reports/:id/retry-evaluation` | `COMPANY`, `ADMIN` | Retry previously `FAILED` AI adaptive/answer evaluations and recompute report |
| `POST /api/reports/:id/feedback` | `STUDENT` | Submit post-interview candidate feedback & rating |
