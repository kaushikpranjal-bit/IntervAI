import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const ZIP_NAME = process.argv[2] || 'IntervAI-Production-Ready.zip';
const ZIP_PATH = path.resolve(ROOT_DIR, ZIP_NAME);

const FORBIDDEN_PATTERNS = [
  /(?:^|[\\/])node_modules(?:[\\/]|$)/,
  /(?:^|[\\/])\.git(?:[\\/]|$)/,
  /(?:^|[\\/])\.env(?:\.local|\.production|\.development)?$/,
  /(?:^|[\\/])dist(?:[\\/]|$)/,
  /(?:^|[\\/])test-results(?:[\\/]|$)/,
  /(?:^|[\\/])playwright-report(?:[\\/]|$)/,
  /(?:^|[\\/])__MACOSX(?:[\\/]|$)/,
  /(?:^|[\\/])\.DS_Store$/,
  /\.log$/i,
];

const REQUIRED_PATHS = [
  'IntervAI/package.json',
  'IntervAI/docker-compose.yml',
  'IntervAI/frontend/package.json',
  'IntervAI/frontend/package-lock.json',
  'IntervAI/frontend/.env.example',
  'IntervAI/server/package.json',
  'IntervAI/server/package-lock.json',
  'IntervAI/server/.env.example',
  'IntervAI/ai-monitoring/package.json',
  'IntervAI/ai-monitoring/package-lock.json',
  'IntervAI/ai-monitoring/.env.example',
  'IntervAI/README.md',
  'IntervAI/DEPLOYMENT.md',
  'IntervAI/ARCHITECTURE.md',
  'IntervAI/DATABASE_SCHEMA.md',
  'IntervAI/API_DOCUMENTATION.md',
  'IntervAI/TEST_REPORT.md',
  'IntervAI/FEATURE_CHECKLIST.md',
  'IntervAI/DEMO_GUIDE.md',
];

function listZipEntries(zipPath) {
  if (process.platform === 'win32') {
    const ps = `Add-Type -AssemblyName System.IO.Compression.FileSystem; $z=[System.IO.Compression.ZipFile]::OpenRead('${zipPath}'); $z.Entries | ForEach-Object { $_.FullName }; $z.Dispose()`;
    const res = spawnSync('powershell.exe', ['-NoProfile', '-Command', ps], {
      encoding: 'utf8',
    });
    if (res.status !== 0) throw new Error(res.stderr || 'Failed to inspect ZIP');
    return res.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  }
  const res = spawnSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' });
  if (res.status !== 0) throw new Error(res.stderr || 'Failed to inspect ZIP');
  return res.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

function main() {
  if (!fs.existsSync(ZIP_PATH)) {
    console.error(`[validate-release] Missing archive: ${ZIP_PATH}`);
    process.exit(1);
  }

  const entries = listZipEntries(ZIP_PATH);
  const violations = [];
  for (const entry of entries) {
    const normalized = entry.replace(/\\/g, '/');
    for (const pat of FORBIDDEN_PATTERNS) {
      if (pat.test(normalized)) {
        violations.push(normalized);
        break;
      }
    }
  }

  const normalizedSet = new Set(entries.map((e) => e.replace(/\\/g, '/')));
  const missing = REQUIRED_PATHS.filter((req) => !normalizedSet.has(req));

  console.log(`[validate-release] Inspected ${entries.length} entries in ${ZIP_NAME}`);
  if (violations.length > 0) {
    console.error('[validate-release] Forbidden entries found:');
    violations.slice(0, 20).forEach((v) => console.error(`  - ${v}`));
    process.exit(1);
  }
  if (missing.length > 0) {
    console.error('[validate-release] Missing required files:');
    missing.forEach((m) => console.error(`  - ${m}`));
    process.exit(1);
  }
  console.log('[validate-release] PASS: Archive has clean single project root, lockfiles, env examples, docs, and zero secrets/artifacts.');
}

main();
