import { test, expect } from '@playwright/test';

test.describe('Company Live Interview, Resume Sync, Token Transfer & Refresh Recovery', () => {
  test('Interviewer creates interview, Candidate uploads PDF resume in waiting room, Interviewer sees it live, and room survives reload', async ({ browser }) => {
    const suffix = Date.now();
    const studentEmail = `e2e_room_stu_${suffix}@intervai.test`;
    const companyEmail = process.env.E2E_COMPANY_EMAIL || 'company.demo@intervai.local';
    const companyPass = process.env.E2E_COMPANY_PASSWORD || 'DemoPass!2026';

    const studentCtx = await browser.newContext({ permissions: ['camera', 'microphone'] });
    const studentPage = await studentCtx.newPage();
    await studentPage.goto('/register');
    await studentPage.fill('input[placeholder*="full name"]', 'E2E Room Candidate');
    await studentPage.fill('input[type="email"]', studentEmail);
    await studentPage.fill('input[type="password"]', 'StudentE2E!123');
    await studentPage.click('button[type="submit"]');
    await studentPage.waitForURL('**/dashboard', { timeout: 15_000 });

    const companyCtx = await browser.newContext({ permissions: ['camera', 'microphone'] });
    const companyPage = await companyCtx.newPage();
    await companyPage.goto('/login');
    await companyPage.fill('input[type="email"]', companyEmail);
    await companyPage.fill('input[type="password"]', companyPass);
    await companyPage.click('button[type="submit"]');
    await companyPage.waitForURL('**/dashboard', { timeout: 15_000 });

    // Create interview on unified /interviews/create page
    await companyPage.goto('/interviews/create');
    const titleInput = companyPage.locator('input.input-field').first();
    await titleInput.fill(`E2E Interview ${suffix}`);
    await companyPage.fill('input[placeholder="candidate@example.com"]', studentEmail);
    await companyPage.getByRole('button', { name: /Create Interview Room/i }).click();
    await companyPage.waitForURL(/\/interviews\/[a-f0-9]+/i, { timeout: 20_000 });

    const roomChipText = (await companyPage.locator('button.sc-chip').first().textContent()) || '';
    const roomCode = roomChipText.trim();
    expect(roomCode).toMatch(/^INT-/);

    // Candidate joins waiting room via /join
    await studentPage.goto('/join');
    await studentPage.fill('input[placeholder="INT-XXXXXX"]', roomCode);
    await studentPage.getByRole('button', { name: /Verify Code/i }).click();
    await studentPage.getByRole('button', { name: /Enter Waiting Room/i }).click();
    await studentPage.waitForURL(`**/waiting/${roomCode}`, { timeout: 15_000 });

    // Candidate uploads TXT/PDF resume in waiting room (persists to Mongo GridFS)
    const resumeFileName = `candidate_resume_${suffix}.txt`;
    await studentPage.locator('input[type="file"]').setInputFiles({
      name: resumeFileName,
      mimeType: 'text/plain',
      buffer: Buffer.from('Alex Rivera\nSkills: React, Node.js, MongoDB, Docker, WebRTC\nProjects: IntervAI Real-time Platform'),
    });
    await studentPage.getByRole('button', { name: /Upload & Parse/i }).click();
    await expect(studentPage.getByText(resumeFileName)).toBeVisible({ timeout: 15_000 });

    // Dual-camera QR canvas/image is rendered in waiting room
    await expect(studentPage.locator('img[alt="Secondary camera QR code"]')).toBeVisible({ timeout: 15_000 });

    // Interviewer sees uploaded candidate resume immediately on InterviewDetailsPage
    await companyPage.getByRole('button', { name: /^Refresh$/i }).click();
    await expect(companyPage.getByText(resumeFileName)).toBeVisible({ timeout: 15_000 });

    // Interviewer starts interview and enters live room
    await companyPage.getByRole('button', { name: /Start Interview/i }).click();
    await companyPage.waitForURL(`**/room/${roomCode}`, { timeout: 20_000 });

    // Candidate accepts monitoring consent and enters live room
    await studentPage.getByLabel(/I consent to audio\/video streaming/i).check();
    const enterBtn = studentPage.getByRole('button', { name: /Enter Live Interview Room/i });
    await expect(enterBtn).toBeEnabled({ timeout: 15_000 });
    await enterBtn.click();
    await studentPage.waitForURL(`**/room/${roomCode}`, { timeout: 20_000 });
    await expect(studentPage.getByRole('button', { name: /Run Code/i })).toBeVisible({ timeout: 15_000 });

    // Interviewer checks Resume tab inside Live Room and sees uploaded file
    await companyPage.getByRole('button', { name: /^Resume$/i }).click();
    await expect(companyPage.getByText(resumeFileName)).toBeVisible({ timeout: 15_000 });

    // Candidate browser reload during live interview restores auth & room
    await studentPage.reload();
    await studentPage.waitForURL(`**/room/${roomCode}`, { timeout: 20_000 });
    await expect(studentPage.getByRole('button', { name: /Run Code/i })).toBeVisible({ timeout: 15_000 });

    // Company concludes interview
    await companyPage.getByRole('button', { name: /End Interview/i }).click();
    await companyPage.getByRole('button', { name: /Confirm & End Interview/i }).click();
    await companyPage.waitForURL('**/dashboard', { timeout: 20_000 });

    await studentCtx.close();
    await companyCtx.close();
  });
});
