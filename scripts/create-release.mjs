import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const ZIP_NAME = process.argv[2] || 'IntervAI-Production-Ready.zip';
const OUTPUT_ZIP = path.resolve(ROOT_DIR, ZIP_NAME);
const STAGING_PARENT = path.join(ROOT_DIR, '.release-staging');
const STAGING_ROOT = path.join(STAGING_PARENT, 'IntervAI');

const EXCLUDED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  'logs',
  'test-results',
  'playwright-report',
  '.release-staging',
  '__MACOSX',
]);

const EXCLUDED_FILES = new Set([
  '.env',
  '.env.local',
  '.env.production',
  '.env.development',
  '.DS_Store',
  'Thumbs.db',
]);

function shouldExclude(relPath, entryName, isDir) {
  const norm = relPath.replace(/\\/g, '/');
  if (isDir) {
    if (EXCLUDED_DIRS.has(entryName)) return true;
    if (norm.startsWith('release/')) return true;
    return false;
  }
  if (EXCLUDED_FILES.has(entryName)) return true;
  if (/^\.env\..+/.test(entryName) && entryName !== '.env.example') return true;
  if (/\.(zip|log|tar\.gz|tgz)$/i.test(entryName)) return true;
  if (/^dev-.*\.json$/i.test(entryName)) return true;
  return false;
}

function copyFiltered(srcDir, dstDir, baseRel = '') {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const rel = baseRel ? `${baseRel}/${entry.name}` : entry.name;
    const isDir = entry.isDirectory();
    if (shouldExclude(rel, entry.name, isDir)) continue;

    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (isDir) {
      copyFiltered(srcPath, dstPath, rel);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function createZipArchive(sourceFolder, zipFilePath) {
  if (fs.existsSync(zipFilePath)) {
    fs.unlinkSync(zipFilePath);
  }

  if (process.platform === 'win32') {
    const parentDir = path.dirname(sourceFolder);
    const psCmd = `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory('${parentDir}', '${zipFilePath}', [System.IO.Compression.CompressionLevel]::Optimal, $false)`;
    const res = spawnSync('powershell.exe', ['-NoProfile', '-Command', psCmd], {
      stdio: 'inherit',
    });
    if (res.status !== 0) {
      throw new Error(`ZipFile::CreateFromDirectory exited with ${res.status}`);
    }
    return;
  }

  const res = spawnSync('zip', ['-r', '-q', zipFilePath, 'IntervAI'], {
    cwd: path.dirname(sourceFolder),
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    throw new Error(`zip exited with ${res.status}`);
  }
}

function main() {
  console.log(`[create-release] Staging clean release from ${ROOT_DIR}...`);
  fs.rmSync(STAGING_PARENT, { recursive: true, force: true });
  copyFiltered(ROOT_DIR, STAGING_ROOT);

  console.log(`[create-release] Creating archive ${OUTPUT_ZIP}...`);
  createZipArchive(STAGING_ROOT, OUTPUT_ZIP);

  fs.rmSync(STAGING_PARENT, { recursive: true, force: true });
  const stat = fs.statSync(OUTPUT_ZIP);
  console.log(`[create-release] Created ${OUTPUT_ZIP} (${(stat.size / (1024 * 1024)).toFixed(2)} MB)`);
}

main();
