import fs from 'fs';
import { defineConfig, chromium } from '@playwright/test';

const defaultExecutable = chromium.executablePath();
const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const winChrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const resolvedExecutablePath =
  process.env.PLAYWRIGHT_EXECUTABLE_PATH ||
  (fs.existsSync(defaultExecutable)
    ? undefined
    : fs.existsSync(macChrome)
      ? macChrome
      : fs.existsSync(winChrome)
        ? winChrome
        : undefined);

export default defineConfig({
  testDir: './tests',
  timeout: 60_000,
  retries: 0,
  use: {
    baseURL: process.env.E2E_FRONTEND_URL || 'http://localhost:3000',
    headless: true,
    launchOptions: {
      ...(resolvedExecutablePath ? { executablePath: resolvedExecutablePath } : {}),
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        '--no-sandbox',
      ],
    },
    permissions: ['camera', 'microphone'],
  },
});
