# Collaborative coding and AI-assisted technical interview platform

This guide follows the NIE BIS785 synopsis. Start with README.md for installation and local accounts. The assessment interface is the entry point. Open **Interviews & practice** in the top bar. The interview workspace runs on a separate development port and uses the same accounts. Use localhost consistently across both apps.

## Demonstration

| Synopsis feature | How to demonstrate it |
|---|---|
| Centralized preparation and assessment | Sign in as a student, open Practice problems, solve a question, then use Coding assessments for a timed attempt. |
| Interview management | Sign in as a company interviewer or admin. Choose Create interview, set a duration and invite the student's registered email. Use Manage interviews to start the session. Use a different browser profile for the candidate. |
| Coding questions and automatic tests | Select manual or hybrid preparation. Add a coding question, click + Test case for each input and expected output, and click Add. Interview examples are visible to the candidate. Contest tests are hidden. Submit sends code to the configured Judge0 service for evaluation against server-held cases. |
| Live technical interview | The student chooses Join interview and enters the full room code. Complete the device checks, then use video, audio, chat and the shared editor. |
| Mock interviews | Choose AI and peer mock interviews. Start an AI mock with a configured model, or create a peer room and share the room code privately with another student. |
| Group discussions and doubt solving | Choose Group coding rooms. Create a room with a topic, share its code with two or more students, and discuss the solution using chat and shared code. |
| Exclusive coding token | Have a reader request control and the current editor grant access. The original editor becomes read-only. The server also checks ownership and code version on writes. |
| Browser monitoring | In a formal interview enable tab monitoring and fullscreen. Inform the candidate about monitoring before beginning. Switch tabs and exit fullscreen, then review events in the monitoring panel. These signals need human review. |
| Dual-camera prototype | Enable secondary camera when creating the interview. From the candidate's live panel use Pair Phone (QR). Scan with a phone, grant permission and check the second video in the interviewer panel. See network requirements below. |
| AI evaluation and interviewer assistance | Configure Gemini, submit a solution and inspect the monitor and assistant panels. The evaluation requests time and space complexity, quality score, improvements, optimization steps and trade-offs. Review the final report and use manual review where needed. |

### Example for manual question creation

Ask the candidate to read two space-separated integers and print their sum. Add an input of `2 3` with expected output `5` and a second input of `-2 2` with expected output `0`. A Python solution is `print(sum(map(int,input().split())))`.

## External dependencies

The phone needs a reachable HTTPS interview origin. A localhost QR on another device points at the phone itself. Use an HTTPS reverse proxy to the interview app on port 5179 with WebSocket support for /socket.io and routing for /api. Set PUBLIC_CLIENT_URL in server/.env to that origin, append the same origin to CLIENT_URL and restart. Use a trusted network and test accounts with unique passwords. Configure TURN if the devices cannot establish a direct WebRTC connection. Keep pairing links private. Camera permission and a secure context are required.

Set GEMINI_API_KEY and a model available to that key in ai-monitoring/.env. Set JUDGE0_API_URL and any required credentials in server/.env. Code, test inputs or interview content may go to those providers. Use sample data in demonstrations. The dual-camera prototype applies to live interviews, not standalone contests.

## Checks

Run these from the root with a local MongoDB instance on port 27017.

```sh
npm run build
npm test
node server/test/assessment-flow.js
node server/test/synopsis-flow.js
```

The assessment flow uses a simulated judge. The second integration test uses real local MongoDB and Socket.IO clients. It checks three simultaneous participants, chat, synchronized edits, token handoff, rejected writes, interview creation, stored test cases, joining, starting, browser event recording and authenticated phone session registration. It does not stream camera frames. A physical two-device call, AI provider output and external Judge0 execution require separate live checks.
