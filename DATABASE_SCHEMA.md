# IntervAI — Database Schema & Collections Reference

IntervAI uses **MongoDB** with **Mongoose** schemas in `server/src/modules/` and MongoDB **GridFS** (`resumes` bucket) for persistent private file binary storage.

---

## 1. Entity Relationship Diagram

```mermaid
erDiagram
    User ||--o{ RefreshToken : owns
    User ||--o| Resume : owns_profile_resume
    User ||--o{ Interview : creates_or_participates
    Interview ||--o{ Question : assigns
    Interview ||--o{ Submission : records
    Interview ||--o{ Answer : records
    Interview ||--o{ ChatMessage : logs
    Interview ||--o{ Violation : tracks
    Interview ||--o{ DualCamSession : pairs
    Interview ||--o| SystemDesign : saves
    Interview ||--o| InterviewReport : summarizes
    Contest ||--o{ Entry : enrolls
    Contest ||--o{ Problem : references
    Contest ||--o{ AssessmentSubmission : grades
```

---

## 2. Primary Collections

- **`users` (`auth.model.js`)**: Account identity, hashed password (`bcrypt`), `accountRole` (`ADMIN` | `COMPANY` | `STUDENT`), verification/reset token hashes, `tokenVersion`, and embedded `resume` summary linking GridFS `fileId` + `resumeId`.
- **`refreshtokens` (`refresh-token.model.js`)**: Hashed rotating refresh tokens supporting session family revocation and `logout-all`.
- **`resumes` & GridFS `resumes.files` / `resumes.chunks` (`resume.model.js`, `resume.service.js`)**: Persistent storage for uploaded candidate PDF/DOCX/TXT resumes, extracted skills/projects/experience, and `ownerType` (`USER` | `INTERVIEW`).
- **`interviews` (`interview.model.js`)**: Interview lifecycle (`CREATED`, `SCHEDULED`, `WAITING`, `ACTIVE`, `COMPLETED`, `CANCELLED`, `EXPIRED`), `roomCode`, `visibility` (`PRIVATE` | `PUBLIC`), `isCodingRoom`, `p2pRoles`, optional `collabRoom` (Collaborative Rooms only: `sessionType`, `problemSource`, `evaluationMode`, `testCaseSource`, `maxParticipants`, `discussionTopic`, `sourceQuestionId`, `removedUserIds`, `schemaVersion`; it is absent on company interviews, AI mocks and rooms created before the feature, which are classified at read time and not migrated), `invitedCandidateEmail`/`invitedCandidateId`, `settings`, persisted `studentResume` metadata (`fileId`, `fileName`, `mimeType`, `skills`, `projects`), and `proctoringSession`.
- **`questions` (`question.model.js`)**: Interview and global repository questions (`CODING`, `TEXT`, `MCQ`, `SYSTEM_DESIGN`) with canonical partial unique indexes for prompt deduplication and ordering.
- **`submissions` (`submission.model.js`) & `answers` (`answer.model.js`)**: Coding and written responses with Judge0 execution telemetry, idempotency keys, and AI evaluation state.
- **`contests`, `problems`, `entries`, `assessmentsubmissions` (`assessments.models.js`)**: Integrated online coding assessments, hidden test case definitions (`cases` excluded on candidate queries), enrollment/shortlist status (`shortlisted`, `interviewId`), and Judge0/BullMQ asynchronous grading results.
- **`violations` (`violation.model.js`) & `dualcamsessions` (`dual-cam-session.model.js`)**: Proctoring events (`TAB_HIDDEN`, `MULTIPLE_FACES`, etc. with `CONFIRMED` / `DISMISSED` disposition) and single-use expiring mobile QR pairing sessions.
- **`chatmessages` (`chat-message.model.js`) & `systemdesigns` (`system-design.model.js`)**: Persisted room chat history and the System Design Canvas diagrams used by company interviews and AI mocks.
- **`whiteboardelements` & `whiteboards` (`whiteboard.model.js`)**: The Collaborative Rooms whiteboard. Each stroke, shape or text item is one document, unique on (`interviewId`, `elementId`), with an operation `seq` and `authorId`. The per-room `whiteboards` document holds the `seq` counter and `clearSeq`. Limits: 2000 items per room, 1500 points per stroke, 32 KB per item.
- **`interviewreports` (`report.model.js`) & `auditlogs` (`audit-log.model.js`)**: Deterministic/weighted candidate evaluation reports and system audit logs.
