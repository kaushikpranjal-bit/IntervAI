# IntervAI — Major Project Demonstration Guide

This walkthrough covers the complete unified **IntervAI** workflow on a single URL (`http://localhost:3000`).

---

## Pre-Demo Startup

1. Ensure MongoDB & Redis are running (or launch backing services via `docker compose -f docker-compose.dev.yml up -d`).
2. Run migrations & local development seed:
   ```bash
   npm run migrate
   ALLOW_DEV_SEED=true npm run seed:dev
   ```
3. Launch all services via `npm run dev` (or `docker compose up -d --build`):
   - **Unified Frontend**: `http://localhost:3000`
   - **Backend API & Socket.IO**: `http://localhost:5001/api/health/ready`
   - **AI Service**: `http://localhost:5050/health`

### Development Demo Accounts (Local Only)
- **Admin**: `admin.demo@intervai.local` / `DemoPass!2026`
- **Interviewer / Company**: `company.demo@intervai.local` / `DemoPass!2026`
- **Candidate / Student**: `student.demo@intervai.local` / `DemoPass!2026`

---

## Live Demo Flow (~15–20 Minutes)

### 1. Unified Login & Dashboards (No Separate Frontends)
- Open `http://localhost:3000/login` in Chrome.
- Sign in as **Interviewer** (`company.demo@intervai.local`): highlight real database KPIs, recent interviews, and Chart.js breakdown on the **Interviewer Command Center**.
- Open a second browser profile / Incognito window at `http://localhost:3000/login` and sign in as **Candidate** (`student.demo@intervai.local`): show Assessments, Interviews, AI Mock, Peer Mock, Group Rooms, Resume Management, and Practice without re-authenticating.

### 2. Online Coding Assessments -> Recruiter Shortlisting -> Interview
1. On **Interviewer**, open **Assessments** (`/assessments/manage`): create/open a contest, inspect Problems & hidden test cases, show Candidate Rankings & Shortlisting.
2. On **Candidate**, open **Contests** (`/contests`), enroll, start, and solve in the Monaco workspace (`C`, `C++`, `Java`, `Python`, `JavaScript`) backed by BullMQ + Judge0.
3. Back on **Interviewer**, shortlist the Candidate and schedule a follow-up interview in one click.

### 3. Scheduled Interview, Waiting Room & Persistent Resume Sync
1. On **Interviewer**, create/open an interview on `/interviews/create` -> note `INT-XXXXXX`.
2. On **Candidate**, go to `/join`, verify the room code, and enter the **Waiting Room** (`/waiting/:roomCode`).
3. Upload a PDF/DOCX resume in the Waiting Room (stored in MongoDB GridFS). Switch back to **Interviewer** (`/interviews/:id` or inside the live room Resume tab) and show the resume and extracted skills/download immediately visible!
4. Point out the live camera/microphone check, monitoring consent disclosure, and **Dual-Camera QR Code** (`/dual-camera?token=...`, supporting rear/front mobile switching).

### 4. Live Collaborative Interview Room
1. **Interviewer** clicks **Start Interview** -> **Candidate** accepts consent & enters `/room/:roomCode`.
2. **Tokenized Editing**: Demonstrate exclusive coding token ownership (`Edit Access`), Peer Read-Only state, **Request Access**, and **Grant** / **Release** across browsers.
3. Reload Candidate's tab mid-interview to verify seamless HttpOnly cookie + code/question recovery.
4. Show **Proctor & Chat** alerts (confirm / dismiss false positives), **AI Copilot**, and click **End Interview** to generate and download the PDF scorecard (`/reports/:id`).

### 5. Collaborative Rooms & Admin Console
- On **Candidate**, open **Collaborative Rooms** (`/rooms`). Choose **Peer Interview** (2 people, fixed interviewer and candidate roles) or **Group Coding** (up to 6). Pick a problem from the Library, by Problem ID, a custom problem, an AI draft, or Discussion only. Then pick test cases: the problem's own, AI-drafted, written by hand, or none.
- Join from other windows with the room code or the invite link. Show shared code, chat, the **Whiteboard** (pen, eraser, text, shapes, arrows, undo/redo, zoom/pan), the **People** tab, and the moderator's **Remove**. A participant beyond capacity sees "This room is full".
- Open **Admin Portal** (`/admin/contests`, `/admin/problems`, `/admin/users`, `/admin/proctoring`, `/admin/audit-logs`) to showcase the SmartContest collapsible admin sidebar expanded for full platform governance.
