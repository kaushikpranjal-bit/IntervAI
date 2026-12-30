import { readFile } from 'node:fs/promises';
import { WASI } from '@runno/wasi';
import { fetchWASIFS } from '@runno/sandbox';

// One CPython/WASI instance per input. No host directories, network imports,
// environment variables or credentials are passed to the guest.
const assets = new URL('./langs/', import.meta.resolve('@runno/sandbox'));
const fs = await fetchWASIFS(new URL('python-3.11.3.tar.gz', assets).href);
const wasm = await readFile(new URL('python-3.11.3.wasm', assets));
let payload = '';
for await (const chunk of process.stdin) payload += chunk;
const { sourceCode, stdin } = JSON.parse(payload);
const now = new Date();
fs['/main.py'] = { path: '/main.py', mode: 'string', content: sourceCode,
  timestamps: { access: now, modification: now, change: now } };
let stdout = '', stderr = '', cursor = 0;
function append(previous, text) {
  if (previous.length + text.length > 32768) throw new Error('Output limit');
  return previous + text;
}
const { exitCode } = await WASI.start(new Response(wasm, { headers: { 'Content-Type': 'application/wasm' } }), {
  fs, args: ['python', '-B', '/main.py'], env: {},
  stdin(max) {
    if (cursor >= stdin.length) return null;
    const part = stdin.slice(cursor, cursor + max);
    cursor += part.length;
    return part;
  },
  stdout: text => { stdout = append(stdout, text); },
  stderr: text => { stderr = append(stderr, text); }
});
process.stdout.write(JSON.stringify({ stdout, stderr, exitCode }));
