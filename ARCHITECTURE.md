# IntervAI — System Architecture & Technical Design

IntervAI consolidates online coding assessments and real-time AI-assisted technical interviews into a single unified web application.

---

## 1. Unified Architecture

```mermaid
flowchart TB
    Browser["Browser SPA (React 18, Vite, Standard CSS, Monaco, Chart.js, WebRTC, MediaPipe)"]
    Proxy["Nginx Reverse Proxy / HTTPS Termination"]
    Backend["Express REST API + Socket.IO Gateway (@ 5001)"]
    Workers["BullMQ & Lifecycle Workers (Assessment Grading, Report Gen, Expiry)"]
    Redis[("Redis 7 (Pub/Sub Adapter, Room State, Locks, BullMQ)")]
    Mongo[("MongoDB 7+ (Collections + GridFS Resumes Bucket)")]
    AI["Internal AI Monitoring Service (TypeScript + LangChain @ 5050)"]
    Gemini["Google Gemini API"]
    Judge0["Judge0 Execution Engine (C, C++, Java, Python, JS)"]
    Coturn["Coturn STUN/TURN Relay"]

    Browser -->|"REST + HttpOnly Refresh Cookies + CSRF"| Proxy --> Backend
    Browser -->|"WSS Socket.IO + JWT Auth"| Proxy --> Backend
    Browser <-->|"WebRTC Primary/Screen + Mobile Secondary Cam"| Coturn
    Backend <--> Mongo
    Backend <--> Redis
    Backend <--> Workers
    Workers <--> Redis
    Workers <--> Mongo
    Backend -->|"Internal Bearer Token"| AI
    AI --> Gemini
    Workers -->|"Async Sandboxed Execution"| Judge0
```

---

## 2. Frontend Architecture (`frontend/src/`)

- **Visual Identity**: Built directly from SmartContest (`#07080d` obsidian dark theme, `.glass-card`, `.btn-primary`/`.btn-secondary`/`.btn-danger`, `.badge-*`, `.proctor-table`, Outfit + JetBrains Mono typography) using **standard CSS** (`index.css`, zero Tailwind).
- **Unified Routing (`App.jsx`)**: Single `<BrowserRouter>`, `<AuthProvider>`, `<SocketProvider>`, `<ToastProvider>`, and role-aware `<Navbar />` covering Candidate, Interviewer, Admin, Assessments, Practice, P2P, and Group Coding Rooms.
- **API & Realtime Layer**: Single Axios instance (`api/apiClient.js`) with automatic `/api/auth/refresh` rotation + CSRF header injection, plus shared Socket.IO context (`context/SocketContext.jsx`) with WebRTC mesh and dual-camera hooks.

---

## 3. Backend & Worker Architecture (`server/src/`)

- `modules/auth/`: Register, login, refresh rotation & family reuse detection, CSRF double-submit cookies, profile management, and profile-level GridFS resume storage (`/api/auth/resume/*`).
- `modules/interviews/`: Interview lifecycle state machine, waiting room, fixed peer roles (`p2pRoles`), Collaborative Rooms admission and capacity (`modules/collab-rooms/`), moderator removal, GridFS resume upload/download + real-time `resume:updated` socket broadcast, weighted scoring, and report generation.
- `modules/assessments.js` & `assessments.models.js`: Contest CRUD, problem bank & hidden test case storage (`-cases` projection on candidate queries), enrollment, ad-hoc `/run`, BullMQ-queued asynchronous `/submit` (`assessment:grade`), recruiter candidate review, shortlisting, and one-click interview creation (`/admin/contests/:id/schedule-interview`).
- `modules/monitoring/`: Browser & CV monitoring telemetry with interviewer disposition (`CONFIRMED` / `DISMISSED`), non-punitive audit storage, and short-lived QR dual-camera pairing tokens (`/dual-camera`).
- `workers/interview.worker.js`: Processes durable BullMQ jobs (`report:generate`, `interview:expire`, `assessment:grade`) with startup reconciliation after restarts.
