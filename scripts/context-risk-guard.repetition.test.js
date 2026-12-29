'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const guard = path.join(root, 'scripts/context-risk-guard.js');
const base = process.platform === 'win32' && fs.existsSync('D:/tmp') ? 'D:/tmp' : os.tmpdir();

test('repetition-flood tool output gets a bounded flood banner without echoing the block', (t) => {
  const dir = fs.mkdtempSync(path.join(base, 'crg-flood-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const client = path.join(dir, 'client');
  fs.mkdirSync(client, { recursive: true });
  const env = { ...process.env, HOME: dir, USERPROFILE: dir, QODER_HOME: client, CONTEXT_RISK_GUARD_STATE_DIR: path.join(dir, 'state') };
  const unit = '[Vue warn]: Property "isFileDag" was accessed during render but is not defined on instance.';
  const text = Array.from({ length: 80 }, () => unit).join('\n') + '\n' + 'x'.repeat(2000);
  const payload = { hook_event_name: 'PostToolUse', tool_name: 'Task', session_id: 'sX', tool_response: text };
  const r = spawnSync(process.execPath, [guard], { input: JSON.stringify(payload), env, encoding: 'utf8', timeout: 20000, windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  const ctx = out.hookSpecificOutput.additionalContext;
  assert.match(ctx, /REPETITION_FLOOD/);
  assert.match(ctx, /重复/);
  // 不回显命中块
  assert.equal(r.stdout.includes('isFileDag'), false);
});
