'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const HOOK = path.join(__dirname, 'context-governor-hook.cjs');
const TEST_ROOT = process.env.CONTEXT_GOVERNOR_TEST_ROOT
  || (process.platform === 'win32' && fs.existsSync('D:/tmp') ? 'D:/tmp' : os.tmpdir());
const ROOT = path.join(TEST_ROOT, `context-governor-hook-test-${process.pid}-${Date.now()}`);

function makeTranscript(dir, sessionId, ratio) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `transcript-${ratio}.jsonl`);
  const lines = [
    {
      type: 'user',
      uuid: 'h-1',
      sessionId,
      cwd: 'D:/tmp',
      message: { role: 'user', content: 'hook fixture prompt' },
      usage: { input_tokens: 70000, output_tokens: 10, context_usage_ratio: ratio },
      model: 'hook-fixture',
    },
    {
      type: 'assistant',
      uuid: 'h-2',
      sessionId,
      cwd: 'D:/tmp',
      message: { role: 'assistant', content: 'hook fixture answer' },
    },
  ];
  fs.writeFileSync(file, lines.map((line) => JSON.stringify(line)).join('\n') + '\n', 'utf8');
  return file;
}

function usageLine(sessionId, ratio, inputTokens = 70000, pad = '') {
  return JSON.stringify({
    type: 'user',
    uuid: `u-${sessionId}-${ratio}`,
    sessionId,
    cwd: 'D:/tmp',
    message: { role: 'user', content: 'appended prompt' },
    usage: { input_tokens: inputTokens, output_tokens: 10, context_usage_ratio: ratio },
    model: 'hook-fixture',
    pad,
  });
}

function run(event, dataDir, env = {}) {
  const result = spawnSync(process.execPath, [HOOK], {
    input: typeof event === 'string' ? event : JSON.stringify(event),
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, CONTEXT_GOVERNOR_DATA: dataDir, ...env },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

test('context-governor hook', async (t) => {
  t.after(() => {
    fs.rmSync(ROOT, { recursive: true, force: true });
  });

  await t.test('PreCompact and PostCompact stay silent and exit 0', () => {
    const dir = path.join(ROOT, 'prepost');
    const dataDir = path.join(dir, 'data');
    const transcript = makeTranscript(dir, 'hook-session', 0.7);
    const pre = run({ hook_event_name: 'PreCompact', session_id: 'hook-session', transcript_path: transcript }, dataDir);
    assert.equal(pre.status, 0);
    assert.equal(pre.stdout.trim(), '');
    const post = run({ hook_event_name: 'PostCompact', session_id: 'hook-session' }, dataDir);
    assert.equal(post.status, 0);
    assert.equal(post.stdout.trim(), '');
    const state = JSON.parse(fs.readFileSync(path.join(dataDir, 'hook-state', 'hook-session.json'), 'utf8'));
    assert.equal(state.pendingRestore, true);
    assert.equal(state.lastKnownInputTokens, 70000);
    assert.equal(state.lastKnownRatio, 0.7);
    assert.equal(state.usageBasis, 'tokens');
  });

  await t.test('SessionStart emits a bounded pointer only after PostCompact', () => {
    const dir = path.join(ROOT, 'session-start');
    const dataDir = path.join(dir, 'data');
    const transcript = makeTranscript(dir, 'hook-session', 0.7);
    const post = run({ hook_event_name: 'PostCompact', session_id: 'hook-session', transcript_path: transcript }, dataDir);
    assert.equal(post.status, 0);
    const start = run({ hook_event_name: 'SessionStart', session_id: 'hook-session', transcript_path: transcript }, dataDir);
    assert.equal(start.status, 0);
    const payload = JSON.parse(start.stdout);
    assert.equal(payload.hookSpecificOutput.hookEventName, 'SessionStart');
    assert.ok(payload.hookSpecificOutput.additionalContext.length <= 300);
    assert.ok(payload.hookSpecificOutput.additionalContext.includes('context-governor'));
    const state = JSON.parse(fs.readFileSync(path.join(dataDir, 'hook-state', 'hook-session.json'), 'utf8'));
    assert.equal(state.pendingRestore, false);
    const second = run({ hook_event_name: 'SessionStart', session_id: 'hook-session' }, dataDir);
    assert.equal(second.stdout.trim(), '');
  });

  await t.test('restore pointer names the shipped continuity sibling, not a machine path', () => {
    const sibling = path.join(__dirname, 'continuity.cjs').split(path.sep).join('/');
    assert.ok(fs.existsSync(path.join(__dirname, 'continuity.cjs')), '包内必须真的带着 continuity.cjs');
    const portable = (text) => text.includes(sibling) && !/[A-Za-z]:\/tools\//.test(text) && text.length <= 300;
    const text = require(HOOK).pointerText();
    assert.ok(portable(text), '恢复指针必须指向随包兄弟脚本且不含本机专用路径：' + text);

    const dir = path.join(ROOT, 'pointer-runtime');
    const dataDir = path.join(dir, 'data');
    const transcript = makeTranscript(dir, 'pointer-session', 0.7);
    run({ hook_event_name: 'PostCompact', session_id: 'pointer-session', transcript_path: transcript }, dataDir);
    const start = run({ hook_event_name: 'SessionStart', session_id: 'pointer-session', transcript_path: transcript }, dataDir);
    assert.equal(start.status, 0);
    assert.ok(portable(JSON.parse(start.stdout).hookSpecificOutput.additionalContext), '真实 SessionStart 注入同样须可移植');

    // 负对照：把兄弟脚本换回本机专用绝对路径（旧实现），判据必须判红。
    const mutantDir = path.join(dir, 'mutant');
    fs.mkdirSync(mutantDir, { recursive: true });
    fs.writeFileSync(path.join(mutantDir, 'context-governor.cjs'), "module.exports={DEFAULT_DATA_DIR:'" + mutantDir.split(path.sep).join('/') + "'};\n");
    const source = fs.readFileSync(HOOK, 'utf8');
    const anchor = "path.join(__dirname, 'continuity.cjs').split(path.sep).join('/')";
    assert.ok(source.includes(anchor), '变异锚点必须存在于实现中');
    fs.writeFileSync(path.join(mutantDir, 'hook.cjs'), source.replace(anchor, "'D:/tools/qoder-context-continuity/continuity.cjs'"));
    const mutantText = require(path.join(mutantDir, 'hook.cjs')).pointerText();
    assert.equal(portable(mutantText), false, '旧的本机专用路径必须被这条判据杀掉');
  });

  await t.test('UserPromptSubmit is silent below threshold and injects once at soft ratio', () => {
    const belowDir = path.join(ROOT, 'below');
    const belowData = path.join(belowDir, 'data');
    const belowTranscript = makeTranscript(belowDir, 'hook-below', 0.4);
    const below = run({
      hook_event_name: 'UserPromptSubmit',
      session_id: 'hook-below',
      transcript_path: belowTranscript,
    }, belowData, { CONTEXT_GOVERNOR_INJECT: '1' });
    assert.equal(below.status, 0);
    assert.equal(below.stdout.trim(), '');

    const dir = path.join(ROOT, 'inject');
    const dataDir = path.join(dir, 'data');
    const transcript = makeTranscript(dir, 'hook-session', 0.7);
    const first = run({
      hook_event_name: 'UserPromptSubmit',
      session_id: 'hook-session',
      transcript_path: transcript,
    }, dataDir, { CONTEXT_GOVERNOR_INJECT: '1' });
    assert.equal(first.status, 0);
    const payload = JSON.parse(first.stdout);
    assert.equal(payload.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
    assert.ok(payload.hookSpecificOutput.additionalContext.length <= 400);
    assert.ok(payload.hookSpecificOutput.additionalContext.includes('70%'));
    const second = run({
      hook_event_name: 'UserPromptSubmit',
      session_id: 'hook-session',
      transcript_path: transcript,
    }, dataDir, { CONTEXT_GOVERNOR_INJECT: '1' });
    assert.equal(second.status, 0);
    assert.equal(second.stdout.trim(), '');
  });

  await t.test('default mode never injects even at emergency ratio', () => {
    const dir = path.join(ROOT, 'disabled');
    const dataDir = path.join(dir, 'data');
    const transcript = makeTranscript(dir, 'hook-disabled', 0.95);
    const result = run({
      hook_event_name: 'UserPromptSubmit',
      session_id: 'hook-disabled',
      transcript_path: transcript,
    }, dataDir, { CONTEXT_GOVERNOR_INJECT: '' });
    assert.equal(result.status, 0);
    assert.equal(result.stdout.trim(), '');
  });

  await t.test('malformed input and help are fail-open', () => {
    const dataDir = path.join(ROOT, 'malformed', 'data');
    const malformed = run('not json', dataDir);
    assert.equal(malformed.status, 0);
    assert.equal(malformed.stdout.trim(), '');
    const help = spawnSync(process.execPath, [HOOK, '--help'], { encoding: 'utf8', timeout: 30000 });
    assert.equal(help.status, 0);
    assert.ok(help.stdout.includes('context-governor-hook'));
  });

  await t.test('incremental scan reads only appended bytes and picks up new usage', () => {
    const dir = path.join(ROOT, 'incremental');
    const dataDir = path.join(dir, 'data');
    const transcript = makeTranscript(dir, 'hook-inc', 0.4);
    const first = run({
      hook_event_name: 'UserPromptSubmit',
      session_id: 'hook-inc',
      transcript_path: transcript,
    }, dataDir, { CONTEXT_GOVERNOR_INJECT: '1' });
    assert.equal(first.status, 0);
    assert.equal(first.stdout.trim(), '');
    const appended = usageLine('hook-inc', 0.7) + '\n';
    fs.appendFileSync(transcript, appended, 'utf8');
    const second = run({
      hook_event_name: 'UserPromptSubmit',
      session_id: 'hook-inc',
      transcript_path: transcript,
    }, dataDir, { CONTEXT_GOVERNOR_INJECT: '1' });
    assert.equal(second.status, 0);
    const payload = JSON.parse(second.stdout);
    assert.ok(payload.hookSpecificOutput.additionalContext.includes('70%'));
    const state = JSON.parse(fs.readFileSync(path.join(dataDir, 'hook-state', 'hook-inc.json'), 'utf8'));
    assert.equal(state.lastScanFull, false);
    assert.equal(state.lastScanBytes, Buffer.byteLength(appended));
  });

  await t.test('partial trailing line is not consumed until newline arrives', () => {
    const dir = path.join(ROOT, 'partial');
    const dataDir = path.join(dir, 'data');
    const transcript = makeTranscript(dir, 'hook-partial', 0.4);
    run({
      hook_event_name: 'UserPromptSubmit',
      session_id: 'hook-partial',
      transcript_path: transcript,
    }, dataDir, { CONTEXT_GOVERNOR_INJECT: '1' });
    const line = usageLine('hook-partial', 0.7);
    fs.appendFileSync(transcript, line.slice(0, 20), 'utf8');
    const mid = run({
      hook_event_name: 'UserPromptSubmit',
      session_id: 'hook-partial',
      transcript_path: transcript,
    }, dataDir, { CONTEXT_GOVERNOR_INJECT: '1' });
    assert.equal(mid.status, 0);
    assert.equal(mid.stdout.trim(), '');
    fs.appendFileSync(transcript, line.slice(20) + '\n', 'utf8');
    const after = run({
      hook_event_name: 'UserPromptSubmit',
      session_id: 'hook-partial',
      transcript_path: transcript,
    }, dataDir, { CONTEXT_GOVERNOR_INJECT: '1' });
    assert.equal(after.status, 0);
    const payload = JSON.parse(after.stdout);
    assert.ok(payload.hookSpecificOutput.additionalContext.includes('70%'));
  });

  await t.test('truncated transcript triggers full rescan', () => {
    const dir = path.join(ROOT, 'truncated');
    const dataDir = path.join(dir, 'data');
    const transcript = makeTranscript(dir, 'hook-trunc', 0.9);
    const first = run({
      hook_event_name: 'UserPromptSubmit',
      session_id: 'hook-trunc',
      transcript_path: transcript,
    }, dataDir, { CONTEXT_GOVERNOR_INJECT: '1' });
    assert.equal(first.status, 0);
    assert.ok(JSON.parse(first.stdout).hookSpecificOutput.additionalContext.includes('90%'));
    const rewritten = usageLine('hook-trunc', 0.4) + '\n';
    fs.writeFileSync(transcript, rewritten, 'utf8');
    const second = run({
      hook_event_name: 'UserPromptSubmit',
      session_id: 'hook-trunc',
      transcript_path: transcript,
    }, dataDir, { CONTEXT_GOVERNOR_INJECT: '1' });
    assert.equal(second.status, 0);
    assert.equal(second.stdout.trim(), '');
    const state = JSON.parse(fs.readFileSync(path.join(dataDir, 'hook-state', 'hook-trunc.json'), 'utf8'));
    assert.equal(state.lastScanFull, true);
    assert.equal(state.snapshotCache.lastUsage.ratio, 0.4);
  });

  await t.test('rewritten transcript with larger size triggers sentinel fallback', () => {
    const dir = path.join(ROOT, 'rewritten');
    const dataDir = path.join(dir, 'data');
    const transcript = makeTranscript(dir, 'hook-rewrite', 0.4);
    run({
      hook_event_name: 'UserPromptSubmit',
      session_id: 'hook-rewrite',
      transcript_path: transcript,
    }, dataDir, { CONTEXT_GOVERNOR_INJECT: '1' });
    const rewritten = [
      usageLine('hook-rewrite', 0.7, 70000, 'x'.repeat(1024)),
      JSON.stringify({ type: 'assistant', uuid: 'a-1', sessionId: 'hook-rewrite', message: { role: 'assistant', content: 'rewritten' } }),
    ].join('\n') + '\n';
    fs.writeFileSync(transcript, rewritten, 'utf8');
    const second = run({
      hook_event_name: 'UserPromptSubmit',
      session_id: 'hook-rewrite',
      transcript_path: transcript,
    }, dataDir, { CONTEXT_GOVERNOR_INJECT: '1' });
    assert.equal(second.status, 0);
    assert.ok(JSON.parse(second.stdout).hookSpecificOutput.additionalContext.includes('70%'));
    const state = JSON.parse(fs.readFileSync(path.join(dataDir, 'hook-state', 'hook-rewrite.json'), 'utf8'));
    assert.equal(state.lastScanFull, true);
  });

  await t.test('zero input tokens are recorded as null with ratio-only basis', () => {
    const dir = path.join(ROOT, 'ratio-only');
    const dataDir = path.join(dir, 'data');
    fs.mkdirSync(dir, { recursive: true });
    const transcript = path.join(dir, 'transcript-zero.jsonl');
    fs.writeFileSync(transcript, usageLine('hook-ratio-only', 0.7, 0) + '\n', 'utf8');
    const pre = run({
      hook_event_name: 'PreCompact',
      session_id: 'hook-ratio-only',
      transcript_path: transcript,
    }, dataDir);
    assert.equal(pre.status, 0);
    const state = JSON.parse(fs.readFileSync(path.join(dataDir, 'hook-state', 'hook-ratio-only.json'), 'utf8'));
    assert.equal(state.lastKnownInputTokens, null);
    assert.equal(state.lastKnownRatio, 0.7);
    assert.equal(state.usageBasis, 'ratio-only');
    assert.equal(state.snapshotCache.usageBasis, 'ratio-only');
  });

  await t.test('usage without a token count supports injection and a missing transcript clears the basis', () => {
    const dir = path.join(ROOT, 'no-token-count');
    const dataDir = path.join(dir, 'data');
    const session_id = 'hook-no-tokens';
    const transcript = makeTranscript(dir, session_id, 0.4);
    fs.appendFileSync(transcript, JSON.stringify({ message: { usage: { context_usage_ratio: 0.89 } } }) + '\n');
    const result = run({ hook_event_name: 'UserPromptSubmit', session_id, transcript_path: transcript }, dataDir, { CONTEXT_GOVERNOR_INJECT: '1' });
    assert.match(result.stdout, /89%/);
    run({ hook_event_name: 'PreCompact', session_id }, dataDir);
    const state = JSON.parse(fs.readFileSync(path.join(dataDir, 'hook-state', session_id + '.json'), 'utf8'));
    assert.equal(state.usageBasis, 'unknown');
    assert.equal(state.lastKnownRatio, null);
    assert.equal(state.lastKnownInputTokens, null);
  });

  await t.test('same-size rewrite with identical trailing bytes invalidates a cached low ratio', () => {
    const dir = path.join(ROOT, 'same-size');
    const dataDir = path.join(dir, 'data');
    const session_id = 'hook-same-size';
    const transcript = makeTranscript(dir, session_id, 0.4);
    const event = { hook_event_name: 'UserPromptSubmit', session_id, transcript_path: transcript };
    const env = { CONTEXT_GOVERNOR_INJECT: '1' };
    assert.equal(run(event, dataDir, env).stdout, '');
    const original = fs.readFileSync(transcript, 'utf8');
    fs.writeFileSync(transcript, original.replace('0.4', '0.9'));
    fs.utimesSync(transcript, new Date(0), new Date(0));
    assert.match(run(event, dataDir, env).stdout, /90%/);
  });

  await t.test('incremental cache retains numeric usage without transcript fragments or model text', () => {
    const dir = path.join(ROOT, 'cache-content');
    const dataDir = path.join(dir, 'data');
    const session_id = 'hook-cache-content';
    const transcript = makeTranscript(dir, session_id, 0.4);
    const row = { model: 'fixture-model-text', usage: { input_tokens: 2500 }, text: 'fixture-end-text' };
    fs.appendFileSync(transcript, JSON.stringify(row) + '\n');
    run({ hook_event_name: 'PreCompact', session_id, transcript_path: transcript }, dataDir);
    const raw = fs.readFileSync(path.join(dataDir, 'hook-state', session_id + '.json'), 'utf8');
    assert.equal(JSON.parse(raw).snapshotCache.lastUsage.inputTokens, 2500);
    assert.equal(raw.includes(Buffer.from(row.text).toString('hex')), false);
    assert.equal(raw.includes(row.model), false);
  });

  await t.test('UTF-8 input spanning chunks preserves BOM and rejects malformed later usage', () => {
    const dir = path.join(ROOT, 'multichunk');
    const dataDir = path.join(dir, 'data');
    const session_id = 'hook-multichunk';
    const transcript = path.join(dir, 'usage.jsonl');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(transcript, Buffer.concat([
      Buffer.from('\uFEFF' + usageLine(session_id, 0.73, 50000, '汉'.repeat(70000)) + '\n'),
      Buffer.from('{"note":"'), Buffer.from([0xff]), Buffer.from('","usage":{"context_usage_ratio":0.92}}\n'),
    ]));
    const event = { hook_event_name: 'UserPromptSubmit', session_id, transcript_path: transcript };
    assert.match(run(event, dataDir, { CONTEXT_GOVERNOR_INJECT: '1' }).stdout, /73%/);
  });

  await t.test('missing usage records report unknown basis', () => {
    const dir = path.join(ROOT, 'unknown-basis');
    const dataDir = path.join(dir, 'data');
    fs.mkdirSync(dir, { recursive: true });
    const transcript = path.join(dir, 'transcript-no-usage.jsonl');
    fs.writeFileSync(transcript, JSON.stringify({
      type: 'assistant',
      uuid: 'a-1',
      sessionId: 'hook-unknown',
      message: { role: 'assistant', content: 'no usage' },
    }) + '\n', 'utf8');
    const pre = run({
      hook_event_name: 'PreCompact',
      session_id: 'hook-unknown',
      transcript_path: transcript,
    }, dataDir);
    assert.equal(pre.status, 0);
    const state = JSON.parse(fs.readFileSync(path.join(dataDir, 'hook-state', 'hook-unknown.json'), 'utf8'));
    assert.equal(state.lastKnownInputTokens, null);
    assert.equal(state.lastKnownRatio, null);
    assert.equal(state.usageBasis, 'unknown');
  });

  await t.test('config.json inject flag enables injection and env 0 overrides', () => {
    const dir = path.join(ROOT, 'config');
    const dataDir = path.join(dir, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ inject: true }), 'utf8');
    const transcript = makeTranscript(dir, 'hook-config', 0.7);
    const on = run({
      hook_event_name: 'UserPromptSubmit',
      session_id: 'hook-config',
      transcript_path: transcript,
    }, dataDir, { CONTEXT_GOVERNOR_INJECT: '' });
    assert.equal(on.status, 0);
    assert.ok(JSON.parse(on.stdout).hookSpecificOutput.additionalContext.includes('70%'));

    const offData = path.join(dir, 'data-off');
    fs.mkdirSync(offData, { recursive: true });
    fs.writeFileSync(path.join(offData, 'config.json'), JSON.stringify({ inject: true }), 'utf8');
    const offTranscript = makeTranscript(dir, 'hook-config-off', 0.9);
    const off = run({
      hook_event_name: 'UserPromptSubmit',
      session_id: 'hook-config-off',
      transcript_path: offTranscript,
    }, offData, { CONTEXT_GOVERNOR_INJECT: '0' });
    assert.equal(off.status, 0);
    assert.equal(off.stdout.trim(), '');
  });
});
