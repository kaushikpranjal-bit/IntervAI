import { test, expect } from '@playwright/test';

test.describe('Monitoring Permissions, Dual-Camera Pairing & Admin Console', () => {
  test('Student is denied admin console, Dual-Camera page handles tokens, and Admin accesses all portal modules', async ({ browser }) => {
    const suffix = Date.now();
    const adminEmail = process.env.E2E_ADMIN_EMAIL || 'admin.demo@intervai.local';
    const adminPass = process.env.E2E_ADMIN_PASSWORD || 'DemoPass!2026';

    // 1. Student denied admin access
    const stuCtx = await browser.newContext();
    const stuPage = await stuCtx.newPage();
    await stuPage.goto('/register');
    await stuPage.fill('input[placeholder*="full name"]', 'E2E Unprivileged');
    await stuPage.fill('input[type="email"]', `e2e_unpriv_${suffix}@intervai.test`);
    await stuPage.fill('input[type="password"]', 'UnprivE2E!123');
    await stuPage.click('button[type="submit"]');
    await stuPage.waitForURL('**/dashboard', { timeout: 15_000 });
    await stuPage.goto('/admin/users');
    await stuPage.waitForURL('**/access-denied', { timeout: 15_000 });
    await expect(stuPage.getByRole('heading', { name: /Access Restricted/i })).toBeVisible({ timeout: 10_000 });

    // Dual-camera route loads cleanly on same unified frontend without localhost redirect
    await stuPage.goto('/dual-camera');
    await expect(stuPage.locator('body')).toContainText(/Camera|Token|Pair|Secondary/i);
    await stuCtx.close();

    // 2. Admin can manage dashboard and view Users, Proctoring and Audit Logs
    const adminCtx = await browser.newContext();
    const adminPage = await adminCtx.newPage();
    await adminPage.goto('/login');
    await adminPage.fill('input[type="email"]', adminEmail);
    await adminPage.fill('input[type="password"]', adminPass);
    await adminPage.click('button[type="submit"]');
    await adminPage.waitForURL('**/admin/**', { timeout: 15_000 });

    await adminPage.goto('/admin/users');
    await expect(adminPage.getByRole('heading', { name: /User Management/i })).toBeVisible({ timeout: 15_000 });

    await adminPage.goto('/admin/proctoring');
    await expect(adminPage.locator('body')).toContainText(/Proctoring/i);

    await adminPage.goto('/admin/audit-logs');
    await expect(adminPage.locator('body')).toContainText(/Audit/i);
    await adminCtx.close();
  });
});
