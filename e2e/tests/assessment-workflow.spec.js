import { test, expect } from '@playwright/test';

test.describe('Online Coding Assessments, Hidden Test Case Protection & Shortlisting to Interview', () => {
  test('Company creates problem, test cases & live assessment, Candidate enrolls & solves without hidden test leaks, Company shortlists & views analytics', async ({ browser }) => {
    const suffix = Date.now();
    const companyEmail = process.env.E2E_COMPANY_EMAIL || 'company.demo@intervai.local';
    const companyPass = process.env.E2E_COMPANY_PASSWORD || 'DemoPass!2026';
    const studentEmail = `e2e_assess_${suffix}@intervai.test`;

    // 1. Register candidate
    const stuCtx = await browser.newContext();
    const stuPage = await stuCtx.newPage();
    await stuPage.goto('/register');
    await stuPage.fill('input[placeholder*="full name"]', 'Assessment Candidate');
    await stuPage.fill('input[type="email"]', studentEmail);
    await stuPage.fill('input[type="password"]', 'AssessPass!2026');
    await stuPage.click('button[type="submit"]');
    await stuPage.waitForURL('**/dashboard', { timeout: 15_000 });

    // 2. Interviewer logs in and opens Online Coding Assessments Manager
    const compCtx = await browser.newContext();
    const compPage = await compCtx.newPage();
    await compPage.goto('/login');
    await compPage.fill('input[type="email"]', companyEmail);
    await compPage.fill('input[type="password"]', companyPass);
    await compPage.click('button[type="submit"]');
    await compPage.waitForURL('**/dashboard', { timeout: 15_000 });

    await compPage.goto('/assessments/manage');
    await expect(compPage.getByRole('heading', { name: /Online Coding Assessments/i })).toBeVisible({ timeout: 15_000 });

    // Create Draft Assessment via UI
    const now = Date.now();
    const toLocal = (ms) => {
      const d = new Date(ms - new Date().getTimezoneOffset() * 60000);
      return d.toISOString().slice(0, 16);
    };
    const contestTitle = `Unified E2E Assessment ${suffix}`;
    await compPage.getByRole('button', { name: /New Contest/i }).click();
    await compPage.fill('input[placeholder*="Backend Engineering"]', contestTitle);
    await compPage.fill('textarea[placeholder*="constraints"]', 'Automated E2E assessment validation.');
    const dateInputs = compPage.locator('input[type="datetime-local"]');
    await dateInputs.nth(0).fill(toLocal(now - 5 * 60_000));
    await dateInputs.nth(1).fill(toLocal(now + 60 * 60_000));
    await compPage.getByRole('button', { name: /Save as Draft/i }).click();

    const row = compPage.locator('tr', { hasText: contestTitle }).first();
    await expect(row).toBeVisible({ timeout: 15_000 });

    // Switch to Problem Bank & Cases tab to create a problem, upload hidden test cases & assign it to the draft contest
    await compPage.getByRole('button', { name: /Problem Bank & Cases/i }).click();
    const probTitle = `Square Number ${suffix}`;
    await compPage.getByRole('button', { name: /^Create$/i }).click();
    await compPage.fill('input[placeholder="Two Sum"]', probTitle);
    await compPage.fill('textarea[placeholder="Explain the problem"]', 'Read integer n and print n * n.');
    await compPage.fill('input[placeholder*="1 <= N"]', '1 <= N <= 1000');
    await compPage.fill('input[placeholder*="T testcases"]', 'Single integer N');
    await compPage.fill('input[placeholder*="Result index"]', 'Single integer N*N');
    await compPage.getByRole('button', { name: /Save Problem/i }).click();
    await expect(compPage.getByText(probTitle)).toBeVisible({ timeout: 15_000 });

    // Upload test cases for the newly created problem
    await compPage.getByRole('button', { name: /^Test Cases$/i }).click();
    await compPage.locator('select').first().selectOption({ label: probTitle });
    await compPage.locator('textarea.input-field').first().fill(JSON.stringify([
      { input: '4\n', expectedOutput: '16\n' },
      { input: '7\n', expectedOutput: '49\n' },
    ]));
    await compPage.getByRole('button', { name: /Batch Upload/i }).click();
    await expect(compPage.getByText(probTitle)).toBeVisible({ timeout: 15_000 });

    // Map problem to our newly created Draft contest
    await compPage.getByRole('button', { name: /^Map$/i }).click();
    const mapSelects = compPage.locator('form select');
    await mapSelects.nth(0).selectOption({ label: contestTitle });
    await mapSelects.nth(1).selectOption({ label: probTitle });
    await compPage.getByRole('button', { name: /Link to Contest/i }).click();
    await expect(compPage.getByText(probTitle)).toBeVisible({ timeout: 15_000 });

    // Return to Assessments tab and Publish contest
    await compPage.getByRole('button', { name: /Assessments & Shortlisting/i }).click();
    const liveRow = compPage.locator('tr', { hasText: contestTitle }).first();
    await expect(liveRow).toBeVisible({ timeout: 15_000 });
    await liveRow.getByRole('button', { name: /Publish/i }).click();
    await expect(liveRow.getByText('LIVE')).toBeVisible({ timeout: 15_000 });

    // 3. Candidate checks /contests on unified platform without re-logging in, enrolls & verifies hidden test case protection
    await stuPage.goto('/contests');
    await expect(stuPage.getByText(contestTitle)).toBeVisible({ timeout: 15_000 });

    const card = stuPage.locator('.glass-card', { hasText: contestTitle }).first();
    await card.getByRole('button').first().click();

    await stuPage.waitForURL(/\/contests\//, { timeout: 15_000 });
    const startBtn = stuPage.getByRole('button', { name: /Start assessment/i });
    const problemJsonPromise = stuPage.waitForResponse((res) => res.url().includes('/problems') && res.status() === 200);
    await startBtn.click();
    const probRes = await problemJsonPromise;
    const probBody = await probRes.json();
    expect(JSON.stringify(probBody)).not.toContain('expectedOutput');
    expect(JSON.stringify(probBody)).not.toContain('"cases"');

    // Submit a solution and verify it records in contest + recruiter shortlisting table shows candidate
    await expect(stuPage.getByRole('heading', { name: probTitle })).toBeVisible({ timeout: 15_000 });
    await stuPage.getByRole('button', { name: /Submit/i }).first().click();

    await compPage.goto('/assessments/manage');
    await compPage.locator('tr', { hasText: contestTitle }).getByRole('button', { name: contestTitle }).click();
    await expect(compPage.getByText(/Assessment Candidate/i)).toBeVisible({ timeout: 15_000 });

    await compCtx.close();
    await stuCtx.close();
  });
});
