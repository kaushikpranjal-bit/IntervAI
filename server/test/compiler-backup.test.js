const test = require('node:test');
const assert = require('node:assert/strict');
const { executeCode } = require('../src/integrations/judge0/judge0.service');

test('backup handles 502 within configured scope, without forwarding credentials', async t => {
  const previous = process.env.WANDBOX_SCOPE;
  t.after(() => {
    if (previous === undefined) delete process.env.WANDBOX_SCOPE;
    else process.env.WANDBOX_SCOPE = previous;
  });
  process.env.WANDBOX_SCOPE = 'voice';
  let calls = 0;
  const jobs = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    if (!url.startsWith('https://wandbox.org/')) {
      calls++;
      return new Response('', {status: 502});
    }
    const body = JSON.parse(options.body);
    jobs.push({body, headers: options.headers});
    if (body.stdin === 'offline') return new Response('', {status: 503});
    return Response.json({status:'0',program_output:'5',program_error:'',compiler_error:''});
  });
  const args = {sourceCode:'console.log(5)', languageId:63, stdin:'3'};
  await assert.rejects(executeCode(args,0), {code:'JUDGE0_HTTP_ERROR'});
  const voiceRun = {};
  for (let i=0;i<2;i++) {
    const result = await executeCode({...args,voiceRun},0);
    assert.equal(result.stdout,'5');
    assert.equal(result.outcome,'ACCEPTED');
  }
  assert.equal(calls,2);
  assert.deepEqual(jobs[0],{body:{compiler:'nodejs-20.17.0',code:args.sourceCode,stdin:'3',save:false},headers:{'Content-Type':'application/json'}});
  await assert.rejects(executeCode({...args,voiceRun,stdin:'offline'},0), {code:'BACKUP_UNAVAILABLE'});
  process.env.WANDBOX_SCOPE = 'all';
  assert.equal((await executeCode(args,0)).provider,'Wandbox');
  process.env.WANDBOX_SCOPE = 'off';
  await assert.rejects(executeCode({...args,voiceRun},0),{code:'JUDGE0_HTTP_ERROR'});
});

test('backup retries a timeout once and stops on a real runtime error', async t => {
  const { runBackup } = require('../src/integrations/judge0/backup');
  let calls = 0;
  t.mock.method(global, 'fetch', async () => {
    if (++calls !== 2) throw new DOMException('timeout', 'TimeoutError');
    return Response.json({status:'1', program_output:'', program_error:'Runtime error'});
  });
  assert.equal((await runBackup(63,'throw new Error()', '')).status.id,11);
  assert.equal(calls,2);
  await assert.rejects(runBackup(63,'console.log(5)',''), {name:'TimeoutError'});
  assert.equal(calls,4);
});
