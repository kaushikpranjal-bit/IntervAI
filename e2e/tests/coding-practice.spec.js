import { test, expect } from '@playwright/test';

test.describe('Question Bank & Coding Practice Playground', () => {
  test('Student can access Question Bank and open Coding Playground cleanly', async ({ page }) => {
    const suffix = Date.now();
    await page.goto('/register');
    await page.fill('input[placeholder*="full name"]', 'E2E Coding Student');
    await page.fill('input[type="email"]', `e2e_coding_${suffix}@intervai.test`);
    await page.fill('input[type="password"]', 'CodingE2E!123');
    await page.click('button[type="submit"]');
    await page.waitForURL('**/dashboard', { timeout: 15_000 });

    await page.goto('/questions');
    await expect(page.getByRole('heading', { name: /Question Bank & Coding Practice/i })).toBeVisible({ timeout: 15_000 });

    const solveBtn = page.getByRole('button', { name: /Solve/i }).first();
    if (await solveBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
      await solveBtn.click();
      await page.waitForURL(/\/(practice\/solve|questions\/.+\/practice)/, { timeout: 15_000 });
      await expect(page.getByRole('button', { name: /Run Code|Submit/i }).first()).toBeVisible({ timeout: 15_000 });
    }
  });
});
