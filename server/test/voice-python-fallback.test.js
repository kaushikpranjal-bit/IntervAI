const test = require('node:test');
const assert = require('node:assert/strict');
const { executeCode } = require('../src/integrations/judge0/judge0.service');
const { buildExecution, buildStdin, readOutput } = require('../src/modules/coding/test-harness');

test('voice Python survives Judge0 502 and reuses the fallback for subsequent cases', async t => {
  const request = t.mock.method(global, 'fetch', async () => new Response('', { status: 502 }));
  const execution = buildExecution({ languageId: 71, sourceCode: [
    'def longest(nums: list[int]) -> int:',
    '    return max(j-i for i in range(len(nums)) for j in range(i+1,len(nums)+1) if max(nums[i:j])-min(nums[i:j])<=1)'
  ].join('\n') });
  const mockPython = { active: false };
  for (const [input, expected] of [['[1,2,2,3,1,2]', '3'], ['[4,6,5,3,3,1]', '2']]) {
    const result = await executeCode({ languageId: 71, sourceCode: execution.sourceCode,
      stdin: buildStdin(execution, input), mockPython });
    assert.equal(result.provider, 'python-wasi');
    assert.equal(result.status.id, 3, result.stderr);
    assert.equal(readOutput(execution, result.stdout).answer, expected);
  }
  assert.equal(request.mock.callCount(), 1);
  await assert.rejects(executeCode({ languageId: 71, sourceCode: 'print(5)' }, 0), { code: 'JUDGE0_HTTP_ERROR' });
});

test('mock submission saves the actual grade and keeps hidden cases private on a 502', async t => {
  const { Types } = require('mongoose');
  const Interview = require('../src/modules/interviews/interview.model');
  const Question = require('../src/modules/questions/question.model');
  const Submission = require('../src/modules/coding/submission.model');
  const { submitInterviewCode } = require('../src/modules/coding/coding.service');
  const query = doc => ({ select() { return this; }, lean: async () => doc });
  t.mock.method(Interview, 'findOne', () => query({ mockMode: 'VOICE', status: 'IN_PROGRESS' }));
  t.mock.method(Interview, 'findById', () => query(null));
  t.mock.method(Question, 'findOne', () => query({
    prompt: 'Return the largest value', testCases: [{input:'[2,5]',expectedOutput:'5'}],
    hiddenTests: [{input:'[-4,-2]',expectedOutput:'-2'}]
  }));
  t.mock.method(Submission, 'create', async data => {
    const doc = new Submission(data);
    await doc.validate();
    return doc;
  });
  t.mock.method(global, 'fetch', async () => new Response('', { status: 502 }));
  const result = await submitInterviewCode({
    user: { _id: new Types.ObjectId(), accountRole: 'STUDENT' },
    interviewId: new Types.ObjectId(), questionId: new Types.ObjectId(), languageId: 71,
    languageName: 'Python', sourceCode: 'def largest(nums):\n    return max(nums)'
  });
  assert.equal(result.submission.score, 100);
  assert.equal(result.runner, 'Python WASI');
  assert.equal(result.safeTestResults[1].input, '[Hidden Test Case]');
  assert.equal(result.safeTestResults[1].error, '');
  await new Promise(resolve => setImmediate(resolve));
});
