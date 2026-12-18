import { test, expect } from '@playwright/test';

test.describe('Authentication, Cookie Session Restoration & Settings', () => {
  test('Student registration keeps tokens out of localStorage, survives reload, and logout clears session', async ({ page }) => {
    const suffix = Date.now();
    const email = `e2e_auth_${suffix}@intervai.test`;

    await page.goto('/register');
    await page.fill('input[placeholder*="full name"]', 'E2E Auth Student');
    await page.fill('input[type="email"]', email);
    await page.fill('input[type="password"]', 'StrongAuth!2026');
    await page.click('button[type="submit"]');
    await page.waitForURL('**/dashboard', { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: /Welcome back/i })).toBeVisible();

    // Verify zero tokens stored in localStorage
    const storageCheck = await page.evaluate(() => ({
      authToken: window.localStorage.getItem('auth_token'),
      refreshToken: window.localStorage.getItem('auth_refresh_token'),
    }));
    expect(storageCheck.authToken).toBeNull();
    expect(storageCheck.refreshToken).toBeNull();

    // Browser reload restores session seamlessly via HttpOnly refresh cookie
    await page.reload();
    await page.waitForURL('**/dashboard', { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: /Welcome back/i })).toBeVisible();

    // Profile & Security Settings page renders cleanly
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: /Profile & Security Settings/i })).toBeVisible();

    // Logout revokes cookie and reload stays unauthenticated at /login
    const signOutBtn = page.getByRole('button', { name: /Log Out|Sign Out|Logout/i }).first();
    await signOutBtn.click();
    await page.waitForURL('**/login', { timeout: 15_000 });
    await page.goto('/dashboard');
    await page.waitForURL('**/login', { timeout: 15_000 });
  });

  test('Forgot password page renders reset workflow', async ({ page }) => {
    await page.goto('/forgot-password');
    await expect(page.getByRole('button', { name: /Request Reset Link/i })).toBeVisible();
  });
});
