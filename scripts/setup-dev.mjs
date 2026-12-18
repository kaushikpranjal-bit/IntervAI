import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

import { randomBytes } from 'node:crypto';
const randomSecret=()=>randomBytes(40).toString('hex');
const aiToken=['server','ai-monitoring'].map(dir=>path.join(rootDir,dir,'.env')).filter(file=>fs.existsSync(file)).map(file=>fs.readFileSync(file,'utf8').match(/^AI_SERVICE_TOKEN=(.+)$/m)?.[1]).find(Boolean)||randomSecret();
const envPairs = [
  ['.env.example', '.env'],
  ['server/.env.example', 'server/.env'],
  ['ai-monitoring/.env.example', 'ai-monitoring/.env'],
  ['frontend/.env.example', 'frontend/.env'],
];

for (const [srcRel, destRel] of envPairs) {
  const src = path.join(rootDir, srcRel);
  const dest = path.join(rootDir, destRel);
  if (fs.existsSync(src) && !fs.existsSync(dest)) {
    fs.writeFileSync(dest,fs.readFileSync(src,'utf8')
      .replace('replace_with_strong_random_secret_min_32_chars',randomSecret())
      .replace('replace_with_distinct_refresh_secret_min_32_chars',randomSecret())
      .replace('replace_with_shared_ai_service_token',aiToken)
      .replace('your_gemini_api_key_here',''));
    console.log(`[Setup] Created ${destRel} from ${srcRel}`);
  }
}

for (const pkg of ['server', 'ai-monitoring', 'frontend', 'e2e']) {
  const pkgPath = path.join(rootDir, pkg);
  if (fs.existsSync(path.join(pkgPath, 'package.json'))) {
    console.log(`[Setup] Installing dependencies in ${pkg}...`);
    execSync('npm install', { cwd: pkgPath, stdio: 'inherit' });
  }
}

console.log('[Setup] Complete. Review server/.env and ai-monitoring/.env before running `npm run dev`.');
