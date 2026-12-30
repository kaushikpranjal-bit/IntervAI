const compilers = new Map([
  [50, 'gcc-13.2.0-c'], [54, 'gcc-13.2.0'], [62, 'openjdk-jdk-22+36'],
  [63, 'nodejs-20.17.0'], [71, 'cpython-3.13.18'], [74, 'typescript-5.6.2'],
  [92, 'cpython-3.13.18'], [93, 'nodejs-20.17.0'], [102, 'nodejs-20.17.0'], [103, 'gcc-13.2.0-c']
]);

async function runBackup(language, source, input, retry = true) {
  const compiler = compilers.get(language);
  if (!compiler) throw new Error('Compiler unavailable');
  // Wandbox uses prog.java. Preserve the existing Main entry point and harness.
  const code = language === 62
    ? source.replace(/\bpublic\s+((?:(?:final|abstract)\s+)?class\s+Main\b)/, '$1') +
      '\nclass prog { public static void main(String[] a) throws Throwable { Main.main(a); } }\n'
    : source;
  let response;
  try {
    response = await fetch('https://wandbox.org/api/compile.json', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(retry ? 20000 : 15000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ compiler, code, stdin: input, save: false })
    });
  } catch (error) {
    // Only a transport timeout is retried. Never rerun an actual test verdict.
    if (retry && error.name === 'TimeoutError') return runBackup(language, source, input, false);
    throw error;
  }
  if (!response.ok) throw new Error('Compiler unavailable');
  const data = await response.json();
  if (typeof data?.program_output !== 'string' || (!/^\d+$/.test(String(data.status)) && !data.signal)) {
    throw new Error('Missing execution result');
  }
  const ok = String(data.status) === '0' && !data.signal;
  const compileError = !ok && data.compiler_error && !data.program_error && !data.signal;
  const status = ok ? { id: 3, description: 'Accepted' }
    : compileError ? { id: 6, description: 'Compilation error' }
    : { id: 11, description: 'Runtime error' };
  return { provider: 'Wandbox', status, stdout: data.program_output,
    stderr: data.program_error || data.signal || '', compileOutput: data.compiler_error || '',
    exitCode: data.status === '' ? null : Number(data.status), exitSignal: data.signal || null };
}
module.exports = { runBackup, supports: language => compilers.has(language) };
