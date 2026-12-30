/**
 * Runs the whole app as one hosted service (for example on Render):
 * the API server, which also serves the built website, and the internal AI service.
 */
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const publicUrl = (process.env.PUBLIC_CLIENT_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, '');
if (!publicUrl) {
  console.error('[start-prod] Set PUBLIC_CLIENT_URL to the public https address of the app.');
  process.exit(1);
}

const aiPort = process.env.AI_MONITORING_PORT || '5050';
const env = {
  ...process.env,
  NODE_ENV: 'production',
  // Enable the approved outage route only for this deployment. Other installs opt in.
  WANDBOX_SCOPE: process.env.WANDBOX_SCOPE || (publicUrl === 'https://intervai-51bp.onrender.com' ? 'all' : 'off'),
  CLIENT_URL: process.env.CLIENT_URL || publicUrl,
  PUBLIC_CLIENT_URL: publicUrl,
  COOKIE_SECURE: 'true',
  ALLOW_LAN_ORIGINS: 'false',
  AI_MONITORING_PORT: aiPort,
  AI_MONITORING_URL: `http://127.0.0.1:${aiPort}`,
  // Only these two processes talk to each other, so a new token on every start is enough
  AI_SERVICE_TOKEN: process.env.AI_SERVICE_TOKEN || randomBytes(32).toString('hex'),
  FRONTEND_DIST: path.join(ROOT_DIR, 'frontend', 'dist'),
};

let stopping = false;
const children = [
  ['ai-monitoring', 'dist/ai-server.js'],
  ['server', 'src/index.js'],
].map(([dir, file]) => {
  const child = spawn(process.execPath, [file], { cwd: path.join(ROOT_DIR, dir), env, stdio: 'inherit' });
  child.on('exit', (code) => {
    if (stopping) return;
    console.error(`[start-prod] ${dir} stopped (code ${code}).`);
    stop(code || 1); // the host restarts the service
  });
  return child;
});

function stop(code) {
  stopping = true;
  process.exitCode = code;
  children.forEach((child) => child.exitCode === null && child.kill('SIGTERM'));
}
process.on('SIGTERM', () => stop(0));
process.on('SIGINT', () => stop(0));
