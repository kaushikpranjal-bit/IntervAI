import { test, expect } from '@playwright/test';

test.describe('AI Mock Interviews & System Design Track', () => {
  test('Student can navigate AI Mock Interview & System Design Architecture prep options', async ({ page }) => {
    const suffix = Date.now();
    await page.goto('/register');
    await page.fill('input[placeholder*="full name"]', 'E2E Mock Student');
    await page.fill('input[type="email"]', `e2e_mock_${suffix}@intervai.test`);
    await page.fill('input[type="password"]', 'MockE2E!123');
    await page.click('button[type="submit"]');
    await page.waitForURL('**/dashboard', { timeout: 15_000 });

    await page.goto('/practice');
    await expect(page.getByRole('heading', { name: /AI Mock Interviews/i })).toBeVisible({ timeout: 15_000 });
    for (const mode of ['DSA', 'DBMS', 'OS', 'CN', 'OOP', 'WEB_DEV', 'SYSTEM_DESIGN', 'RESUME']) {
      await expect(page.locator(`option[value="${mode}"]`)).toHaveCount(1);
    }

    // System Design peer option lives on the Peer Mock Interviews page
    await page.goto('/peer-interviews');
    await expect(page.locator('option[value="system"]')).toHaveCount(1);
    await page.goto('/practice');

    // Launch AI Mock round and verify workspace opens
    await page.getByRole('button', { name: /Start AI Mock Interview/i }).click();
    await page.waitForURL(/\/room\/INT-/, { timeout: 20_000 });
    await expect(page.getByRole('button', { name: /Leave/i })).toBeVisible({ timeout: 15_000 });
  });
});
