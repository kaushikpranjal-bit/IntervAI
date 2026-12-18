# IntervAI — Unified Collaborative Coding & AI-Assisted Technical Interview Platform

IntervAI is a unified single-URL full-stack platform for **online coding assessments**, **real-time collaborative technical interviews**, **AI-assisted evaluation & mock interviews**, **peer-to-peer mock interviews**, **multi-user doubt-solving coding rooms**, and **dual-camera proctoring**.

The platform preserves the dark glassmorphic SmartContest visual identity across every page in a **single React + Vite application** backed by **Node.js / Express**, **MongoDB**, **Redis / BullMQ**, **Socket.IO**, **WebRTC**, **Judge0**, and a dedicated **TypeScript Gemini AI microservice**.

---

## Key Features & Modules

- **Single Unified Frontend & Auth Session**: One React Router SPA (`frontend/`), one JWT + HttpOnly refresh-cookie authentication session with CSRF protection and RBAC (`ADMIN`, `COMPANY`, `STUDENT`), zero cross-port redirects.
- **Online Coding Assessments**: Timed assessments, public/hidden test cases, multi-language Judge0 execution (`C`, `C++`, `Java`, `Python`, `JavaScript`), durable BullMQ grading queues, live leaderboards, passing cutoffs, recruiter shortlisting, and one-click interview scheduling.
- **Persistent Candidate Resume Integration**: Validated PDF/DOCX/TXT uploads stored in MongoDB GridFS (`resumes` bucket) + `Resume` metadata collection, accessible from Profile, Waiting Room, Interview Details, and Live Interview Room with real-time `resume:updated` socket sync and authorized file downloads.
- **Live Interview Workspace**: WebRTC peer audio/video, screen sharing, Shared Monaco Editor with server-authoritative single-editor token locking/request/grant/release, AI Interview Assistant, resume viewer, and PDF scorecard download.
- **Collaborative Rooms**: Peer Interviews (2 people, fixed interviewer and candidate roles) and Group Coding rooms (up to 6, configurable), both created from one wizard. Problems can come from the library, a problem ID, a custom problem, an AI draft or discussion only, with optional test cases. Rooms include a multi-peer WebRTC mesh, group chat, a real-time collaborative whiteboard, and moderator participant removal.
- **Browser Telemetry & Dual-Camera Proctoring**: Short-lived single-use QR pairing codes for mobile rear/front secondary camera over WebRTC/TURN, local MediaPipe/CV telemetry, human-reviewed alerts (`Confirm` / `Dismiss False Positive`), and automatic exemption on informal P2P/group rooms.

---

## Project Structure

```text
IntervAI/
├── frontend/                 # Single Unified React 18 + Vite + Standard CSS SPA (Monaco, Chart.js, WebRTC, Socket.IO, MediaPipe)
├── server/                   # Express REST API, Socket.IO gateway, Mongoose models, GridFS resumes, BullMQ queues/workers
├── ai-monitoring/            # Internal TypeScript + LangChain + Gemini AI microservice
├── infra/                    # Nginx HTTPS reverse proxy, Coturn TURN config, Mongo init scripts
├── scripts/                  # Monorepo setup, dev runner, release packaging & validation scripts
├── e2e/                      # Playwright multi-context End-to-End tests
├── docker-compose.yml        # Production-style single-command Docker stack (Nginx frontend, Express, AI, MongoDB, Redis, Coturn)
├── docker-compose.dev.yml    # Local development backing containers (MongoDB, Redis, Coturn)
├── .env.example              # Environment variable template
└── README.md
```

---

## Quick Start (Local Development — macOS & Windows)

### Prerequisites
- **Node.js** `>= 20` (tested on Node `22.x`) and **npm** `>= 10`
- **MongoDB** `7+` running locally (or `docker compose -f docker-compose.dev.yml up -d`)
- **Redis** `7+` (recommended; enabled via `REDIS_ENABLED=true`)

### 1. Install Dependencies & Create Local `.env` Files
```bash
npm run setup
```
This copies `.env.example` templates to `.env`, `server/.env`, `ai-monitoring/.env`, and `frontend/.env`, generates local JWT secrets, and installs packages across `server`, `ai-monitoring`, `frontend`, and `e2e`.

### 2. Run Database Migrations & Demo Seed (Local Dev Only)
```bash
npm run migrate
ALLOW_DEV_SEED=true npm run seed:dev
ALLOW_DEV_SEED=true npm run seed:reports   # optional: sample candidates and interview reports
```
Seeded demo credentials (development only):
- **Admin**: `admin.demo@intervai.local` / `DemoPass!2026`
- **Interviewer / Company**: `company.demo@intervai.local` / `DemoPass!2026`
- **Candidate / Student**: `student.demo@intervai.local` / `DemoPass!2026`

### 3. Start Unified Platform
```bash
npm run dev
```
- **Unified Application**: `http://localhost:3000`
- **Backend API & Health**: `http://localhost:5001/api/health/ready`
- **Internal AI Service**: `http://localhost:5050/health`

---

## Single-Command Docker Deployment

```bash
cp .env.example .env
# Edit .env with your secrets and domain settings
docker compose up -d --build
```
Access the unified application at `http://localhost:3000` (or via HTTPS using `docker-compose.prod.yml` and `infra/nginx/prod.conf`).
