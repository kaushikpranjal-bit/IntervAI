const { execFile } = require('node:child_process');
const path = require('node:path');

// Limit aggregate memory on a single Render instance. Refuse concurrent
// fallback work instead of queuing a backlog during a provider outage.
let busy = false;
async function runPythonWasi(sourceCode, stdin) {
  if (busy) throw new Error('Sandbox busy');
  busy = true;
  try {
    return await new Promise((resolve, reject) => {
      const child = execFile(process.execPath, [
        '--wasm-max-mem-pages=1536', '--max-old-space-size=64', '--liftoff-only',
        path.join(__dirname, 'python-worker.mjs')
      ], {
        windowsHide: true, env: {}, timeout: 6000, killSignal: 'SIGKILL', maxBuffer: 256 * 1024
      }, (error, output) => {
        if (error) return reject(new Error('Python sandbox unavailable'));
        try {
          const { stdout, stderr, exitCode } = JSON.parse(output);
          if (!Number.isInteger(exitCode) || typeof stdout !== 'string' || typeof stderr !== 'string') {
            throw new Error('Invalid sandbox response');
          }
          // Never count unsupported modules as a failed candidate test.
          if (exitCode && /ImportError|ModuleNotFoundError|not supported|MemoryError/i.test(stderr)) {
            throw new Error('Unsupported Python runtime');
          }
          resolve({ stdout, stderr, exitCode, provider: 'python-wasi',
            status: exitCode ? { id: 11, description: 'Runtime error' } : { id: 3, description: 'Accepted' }
          });
        } catch (err) { reject(err); }
      });
      child.stdin.on('error', () => {}); // early exit is handled by execFile
      child.stdin.end(JSON.stringify({ sourceCode, stdin }));
    });
  } finally {
    busy = false;
  }
}
module.exports = { runPythonWasi };
