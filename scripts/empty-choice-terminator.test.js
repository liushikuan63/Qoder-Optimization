'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { advance } = require('./empty-choice-terminator.js');

const event = { sessionId: 'session', promptFingerprint: 'first', choiceEmpty: true };

test('consecutive empty responses require a matching fingerprint and a positive integer limit', () => {
  const first = advance({}, event);
  assert.equal(first.terminate, false);
  assert.equal(advance(first.state, event).terminate, true);
  assert.equal(advance(first.state, event, 3).terminate, false);
  assert.equal(advance({}, event, 1).terminate, true);
  for (const value of [0, -1, 0.5, null, 'invalid']) {
    assert.equal(advance({}, event, value).terminate, false);
  }
  const changed = advance(first.state, { ...event, promptFingerprint: 'second' });
  assert.equal(changed.emptyStreak, 1);
  for (const value of [false, 'false', 0, null, undefined]) {
    const reset = advance(first.state, { ...event, choiceEmpty: value });
    assert.equal(reset.terminate, false);
    assert.equal(reset.state.emptyStreak, 0);
  }
  assert.equal(advance(first.state, { choice_empty: true }).terminate, false);
});

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qo-empty-choice-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const script = path.join(__dirname, 'empty-choice-terminator.js');
  const env = { ...process.env, QODER_HOME: dir, EMPTY_CHOICE_STATE_DIR: path.join(dir, 'state') };
  return input => new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [script], { env, timeout: 20000, windowsHide: true }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout.trim());
    });
    child.stdin.end(typeof input === 'string' ? input : JSON.stringify(input));
  });
}

test('retry CLI separates long session IDs, handles aliases and resets after success', async t => {
  const run = fixture(t);
  const prefix = 'x'.repeat(64);
  const request = { session_id: prefix + '/1', prompt_fingerprint: 'private-fingerprint', choice_empty: true };
  assert.equal(await run(request), '');
  assert.equal(await run({ ...request, session_id: prefix + '/2' }), '');
  const result = await run(request);
  assert.equal(JSON.parse(result).decision, 'block');
  assert.match(result, /空 choice/);
  assert.doesNotMatch(result, /private-fingerprint/);
  assert.equal(await run({ ...request, choice_empty: false }), '');
  assert.equal(await run(request), '');
  assert.equal(await run({ ...event, choiceEmpty: 'false', threshold: 1 }), '');
  assert.equal(await run({ ...event, sessionId: '', threshold: 1 }), '');
  assert.equal(await run({ ...event, hook_event_name: 'Stop', threshold: 1 }), '');
  assert.equal(await run('invalid-json'), '');
});

test('concurrent retry CLI calls count every response once', async t => {
  const run = fixture(t);
  const outputs = await Promise.all(Array.from({ length: 4 }, () => run({ ...event, threshold: 4 })));
  assert.equal(outputs.filter(Boolean).length, 1);
  assert.equal(JSON.parse(outputs.find(Boolean)).decision, 'block');
});
