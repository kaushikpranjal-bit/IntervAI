import { test, expect } from '@playwright/test';

test.describe('3-User Group Coding Rooms, P2P Role Swap, Chat & Reports', () => {
  test('Three independent participants join a Group Coding Room, chat in real time, toggle Whiteboard, and swap P2P roles', async ({ browser }) => {
    const suffix = Date.now();

    const registerStudent = async (name, email) => {
      const ctx = await browser.newContext({ permissions: ['camera', 'microphone'] });
      const page = await ctx.newPage();
      await page.goto('/register');
      await page.fill('input[placeholder*="full name"]', name);
      await page.fill('input[type="email"]', email);
      await page.fill('input[type="password"]', 'GroupRoom!2026');
      await page.click('button[type="submit"]');
      await page.waitForURL('**/dashboard', { timeout: 15_000 });
      return { ctx, page };
    };

    const user1 = await registerStudent('Group User 1', `e2e_grp1_${suffix}@intervai.test`);
    const user2 = await registerStudent('Group User 2', `e2e_grp2_${suffix}@intervai.test`);
    const user3 = await registerStudent('Group User 3', `e2e_grp3_${suffix}@intervai.test`);

    // User 1 creates a PUBLIC Group Coding Room on /rooms
    await user1.page.goto('/rooms');
    await user1.page.fill('input[placeholder*="Dynamic Programming"]', `Graph Room ${suffix}`);
    await user1.page.getByRole('button', { name: /Create Group Room/i }).click();
    await user1.page.waitForURL(/\/room\/INT-/, { timeout: 20_000 });

    const roomUrl = user1.page.url();
    const roomCode = roomUrl.split('/room/')[1].split('?')[0];
    expect(roomCode).toMatch(/^INT-/);

    // User 2 and User 3 both join the exact same room simultaneously (3 total participants)
    await user2.page.goto(`/room/${roomCode}`);
    await user3.page.goto(`/room/${roomCode}`);

    await expect(user1.page.getByRole('button', { name: /Run Code/i })).toBeVisible({ timeout: 20_000 });
    await expect(user2.page.getByRole('button', { name: /Run Code/i })).toBeVisible({ timeout: 20_000 });
    await expect(user3.page.getByRole('button', { name: /Run Code/i })).toBeVisible({ timeout: 20_000 });

    // Real-time chat works across all 3 participants
    for (const p of [user1.page, user2.page, user3.page]) {
      await p.getByRole('button', { name: /Chat & Status/i }).click();
      await p.locator('button:has-text("Chat (")').click();
    }

    await user1.page.fill('input[placeholder*="Send message"]', `Hello group ${suffix}`);
    await user1.page.locator('form button[type="submit"]').last().click();

    await expect(user2.page.getByText(`Hello group ${suffix}`)).toBeVisible({ timeout: 15_000 });
    await expect(user3.page.getByText(`Hello group ${suffix}`)).toBeVisible({ timeout: 15_000 });

    // Toggle Shared Whiteboard in coding room
    await user1.page.getByRole('button', { name: /Whiteboard/i }).click();
    await expect(user1.page.getByText(/SYSTEM DESIGN WHITEBOARD/i)).toBeVisible({ timeout: 10_000 });

    // User 1 swaps P2P roles cleanly via /peer-interviews flow
    await user1.page.goto('/peer-interviews');
    await expect(user1.page.getByRole('heading', { name: /Peer-to-Peer Mock Interviews/i })).toBeVisible({ timeout: 15_000 });
    await user1.page.getByRole('button', { name: /Create & Enter Peer Room/i }).click();
    await user1.page.waitForURL(/\/room\/INT-/, { timeout: 20_000 });
    await expect(user1.page.getByRole('button', { name: /Swap Roles/i })).toBeVisible({ timeout: 15_000 });
    await user1.page.getByRole('button', { name: /Swap Roles/i }).click();

    await user1.ctx.close();
    await user2.ctx.close();
    await user3.ctx.close();
  });
});
