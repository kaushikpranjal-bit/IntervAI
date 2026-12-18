# IntervAI — Feature Implementation & Verification Checklist

Legend:
- **[VERIFIED]** = Implemented and directly verified by automated tests, Docker runtime, or Playwright E2E + screenshot inspection.
- **[EXT-CRED]** = Implemented end-to-end; requires live external API/SMTP credentials in `.env` for live external execution.
- **[DEVICE-HTTPS]** = Implemented end-to-end; requires physical dual-device network & HTTPS/TURN domain for live field verification.

---

| Area | Requirement / Capability | Status | Notes |
|---|---|---|---|
| **Unified App** | Single React SPA, single login, single session across Assessments, Interviews, Mock, P2P, Rooms, Practice, Admin | **[VERIFIED]** | Consolidated into `frontend/` on port `3000`; `assessment/` removed |
| **Design Preservation** | SmartContest dark theme (`#07080d`), glass cards, gradients, sidebar, typography, zero Tailwind CSS | **[VERIFIED]** | Visually compared against pre-edit reference screenshots (`ref/` vs `unified/`) |
| **Auth & RBAC** | Register, login, HttpOnly refresh cookie rotation, CSRF, logout, forgot/reset password, email verify, `ADMIN` / `COMPANY` / `STUDENT` | **[VERIFIED]** / **[EXT-CRED]** | Auth + E2E verified; outbound SMTP emails require live `SMTP_*` credentials |
| **Dashboards** | Real-DB Candidate, Interviewer, Admin dashboards with Chart.js analytics | **[VERIFIED]** | Live Docker + Playwright E2E + Chart.js rendering verified |
| **Resume Integration** | PDF/DOCX/TXT upload, Mongo GridFS storage, waiting room & live interviewer preview, download, AI question trigger | **[VERIFIED]** | E2E tested candidate waiting-room upload -> interviewer Details + Live Room visibility |
| **Collaborative Coding** | Shared Monaco Editor, language sync, exclusive server-authoritative token request/grant/release, autosave, reload recovery | **[VERIFIED]** | Backend Socket.IO & Playwright E2E verified |
| **P2P & 3+ Group Rooms** | Public/private rooms, 3+ simultaneous users, group chat, WebRTC mesh, role swap, whiteboard, moderator kick | **[VERIFIED]** | 3-user Playwright browser test + `synopsis-flow.js` passed |
| **Assessments + Judge0** | Contest CRUD, public/hidden test protection, BullMQ async grading, leaderboard, shortlisting -> interview scheduling | **[VERIFIED]** / **[EXT-CRED]** | Workflow & hidden-test protection verified; live sandbox execution depends on `JUDGE0_API_URL`/`KEY` |
| **AI Assistant & Mocks** | Gemini interview Copilot, code analysis, system design eval, resume questions, topic mock interviews (honest fallback) | **[VERIFIED]** / **[EXT-CRED]** | Mock fallback & AI microservice schema verified; live LLM calls require `GEMINI_API_KEY` |
| **Proctoring & Dual-Cam** | Consent gate, tab/focus/fullscreen/CV events, false-positive dismissal, exempted on P2P/group rooms, QR pairing URLs | **[VERIFIED]** / **[DEVICE-HTTPS]** | Telemetry & QR generation verified; real mobile rear-camera cross-NAT streaming requires HTTPS + phone |
| **Reports & PDF** | Deterministic report generation, manual adjustment, `jspdf` export | **[VERIFIED]** | Verified in backend integration suites & report UI |
| **Docker Production** | Multi-container `docker compose up -d --build`, Nginx reverse proxy, WS upgrade, Redis persistence, MongoDB, Coturn | **[VERIFIED]** | Built & booted healthy 5-container stack + ran full E2E against Nginx entrypoint |
