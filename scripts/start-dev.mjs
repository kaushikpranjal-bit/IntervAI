import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

const SERVICES = [
  {
    name: 'ai-monitoring',
    dir: path.join(ROOT_DIR, 'ai-monitoring'),
    port: 5050,
    healthUrl: 'http://127.0.0.1:5050/health',
    envPath: path.join(ROOT_DIR, 'ai-monitoring', '.env'),
  },
  {
    name: 'server',
    dir: path.join(ROOT_DIR, 'server'),
    port: 5001,
    healthUrl: 'http://127.0.0.1:5001/api/health',
    envPath: path.join(ROOT_DIR, 'server', '.env'),
  },
  {
    name: 'frontend',
    dir: path.join(ROOT_DIR, 'frontend'),
    port: 3000,
    healthUrl: 'http://127.0.0.1:3000',
    envPath: path.join(ROOT_DIR, 'frontend', '.env'),
  },
];

function parseEnvFile(filePath) {
  const out = {};
  if (!fs.existsSync(filePath)) return out;
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim();
    out[key] = val;
  }
  return out;
}

function checkPortAvailable(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => {
      server.close(() => resolve(true));
    });
    server.listen(port, '127.0.0.1');
  });
}

async function waitForHealth(url, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 800));
  }
  return false;
}

function validateConfig() {
  for (const svc of SERVICES) {
    if (!fs.existsSync(svc.envPath)) {
      console.error(`[start-dev] Missing ${svc.envPath}. Run "npm run setup" first.`);
      process.exit(1);
    }
    if (!fs.existsSync(path.join(svc.dir, 'node_modules'))) {
      console.error(`[start-dev] Missing node_modules in ${svc.name}. Run "npm run setup" first.`);
      process.exit(1);
    }
  }

  const serverEnv = parseEnvFile(path.join(ROOT_DIR, 'server', '.env'));
  const aiEnv = parseEnvFile(path.join(ROOT_DIR, 'ai-monitoring', '.env'));
  if (!serverEnv.MONGODB_URI) {
    console.error('[start-dev] server/.env must define MONGODB_URI.');
    process.exit(1);
  }
  if (!serverEnv.JWT_SECRET) {
    console.error('[start-dev] server/.env must define JWT_SECRET.');
    process.exit(1);
  }
  if (serverEnv.AI_SERVICE_TOKEN && aiEnv.AI_SERVICE_TOKEN && serverEnv.AI_SERVICE_TOKEN !== aiEnv.AI_SERVICE_TOKEN) {
    console.error('[start-dev] AI_SERVICE_TOKEN mismatch between server/.env and ai-monitoring/.env.');
    process.exit(1);
  }
}

async function main() {
  validateConfig();

  for (const svc of SERVICES) {
    const available = await checkPortAvailable(svc.port);
    if (!available) {
      console.error(`[start-dev] Port ${svc.port} required by ${svc.name} is already in use.`);
      process.exit(1);
    }
  }

  const children = [];
  let shuttingDown = false;

  const stopAll = (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('\n[start-dev] Stopping all IntervAI services cleanly...');
    for (const { child } of children) {
      if (!child.pid || child.killed) continue;
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
      } else {
        try {
          process.kill(-child.pid, 'SIGTERM');
        } catch (_) {
          try {
            child.kill('SIGTERM');
          } catch (_) {}
        }
      }
    }
    setTimeout(() => process.exit(exitCode), 500);
  };

  process.on('SIGINT', () => stopAll(0));
  process.on('SIGTERM', () => stopAll(0));

  for (const svc of SERVICES) {
    const child = spawn('npm', ['run', 'dev'], {
      cwd: svc.dir,
      stdio: 'inherit',
      shell: process.platform === 'win32',
      detached: process.platform !== 'win32',
    });

    child.on('exit', (code) => {
      if (!shuttingDown && code !== 0) {
        console.error(`[start-dev] Service "${svc.name}" exited unexpectedly with code ${code}.`);
        stopAll(code || 1);
      }
    });

    children.push({ name: svc.name, child });
  }

  console.log('[start-dev] Waiting for service health checks...');
  const results = await Promise.all(
    SERVICES.map(async (svc) => ({
      name: svc.name,
      url: svc.healthUrl,
      ready: await waitForHealth(svc.healthUrl),
    }))
  );

  for (const r of results) {
    console.log(`[start-dev] ${r.name}: ${r.ready ? 'READY' : 'TIMED OUT'} (${r.url})`);
  }

  if (results.some((r) => !r.ready)) {
    console.error('[start-dev] One or more services failed readiness probes.');
    stopAll(1);
    return;
  }

  console.log('\nIntervAI Unified Platform is ready:');
  console.log('  Frontend : http://localhost:3000');
  console.log('  Backend  : http://localhost:5001/api/health');
  console.log('  AI Engine: http://localhost:5050/health');
  console.log('Press Ctrl+C to stop all services.\n');
}

main().catch((err) => {
  console.error('[start-dev] Fatal startup error:', err.message);
  process.exit(1);
});
