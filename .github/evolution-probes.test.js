'use strict';
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const cli = path.resolve(__dirname, '../skills/self-evolution/scripts/evolution.js');
const harnessCore = path.resolve(__dirname, '../skills/self-evolution/scripts/harness-evolve.cjs');
const scanner = path.resolve(__dirname, '../scripts/evolution-candidates.cjs');

function fixture(t, side = '.qoder') {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'evo-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const client = path.join(home, side);
  const journal = path.join(client, 'evolution');
  fs.mkdirSync(client);
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  delete env.QODER_HOME;
  const json = value => typeof value === 'string' ? value : JSON.stringify(value);
  function raw(args, input, expected = 0) {
    const result = spawnSync(process.execPath, args, { env, cwd: home, encoding: 'utf8', input: json(input), timeout: 20000 });
    assert.equal(result.status, expected, String(result.error || result.stderr || result.stdout));
    if (expected) {
      assert.equal(result.stdout, '');
      return result.stderr;
    }
    return result.stdout;
  }
  function run(args, input, expected = 0) {
    const text = raw(args, input, expected);
    return expected ? text : JSON.parse(text);
  }
  function record(value, expected, command = cli) {
    const file = path.join(home, 'input.json');
    fs.writeFileSync(file, json(value));
    return run([command, 'record', '--input', file], undefined, expected);
  }
  const compare = (trial, expected) => run([cli, 'compare'], trial, expected);
  const scan = () => run([scanner, '--json']).candidates.find(row => row.title === 'routing');
  return { home, journal, raw, run, record, compare, scan, env };
}

function trial(task = 't1', control = 'pass') {
  const common = { task, suite: 's1' };
  return {
    version: 1, scope: 'repo', cue: 'routing',
    baseline: { ...common, evidence: task + '-base', checks: { hit: 'fail', control: 'pass' } },
    candidates: [{ ...common, kind: 'domain', id: 'fix', evidence: task + '-fix', checks: { hit: 'pass', control } }],
  };
}

function observed(input) {
  return {
    type: 'observation', topic: input.cue, scope: input.scope, summary: 'fixture', explicit: false, verified: true,
    evidence: { task_id: input.baseline.task, source: 'local-validation', detail: 'private-fixture' }, trial: input,
  };
}

function feedback(task, session = 'a') {
  return {
    type: 'observation', topic: 'routing', scope: 'repo', summary: 'fixture', explicit: false,
    evidence: { task_id: task, session_id: session, source: 'user', detail: 'private-fixture' },
  };
}

test('installed evolution entrypoints isolate coexisting clients, including pause, retraction and explicit roots', t => {
  const f = fixture(t);
  function install(side, tier) {
    const client = path.join(f.home, side);
    const entry = path.join(client, tier, 'self-evolution/scripts/evolution.js');
    fs.mkdirSync(path.dirname(entry), { recursive: true });
    fs.mkdirSync(path.join(client, 'scripts'), { recursive: true });
    fs.copyFileSync(path.resolve(__dirname, '../scripts/client-root.js'), path.join(client, 'scripts/client-root.js'));
    fs.copyFileSync(cli, entry);
    fs.copyFileSync(path.join(path.dirname(cli), 'compare-probes.cjs'), path.join(path.dirname(entry), 'compare-probes.cjs'));
    fs.copyFileSync(harnessCore, path.join(path.dirname(entry), 'harness-evolve.cjs'));
    return entry;
  }
  const global = install('.qoder', 'skills');
  const cn = install('.qoder-cn', 'skills-library');
  f.run([cn, 'pause']);
  assert.equal(fs.existsSync(f.journal), false, 'CN pause wrote the global journal');
  assert.equal(f.run([global, 'status']).enabled, true);
  f.run([cn, 'compare'], trial(), 2);
  assert.equal(f.run([global, 'compare'], trial()).selected, 'fix');
  f.run([cn, 'resume']);
  const first = f.record(observed(trial()), 0, cn);
  assert.equal(f.run([cn, 'compare'], trial('t2')).probes[0].priorTasks, 1);
  assert.equal(f.run([global, 'compare'], trial('t2')).probes[0].priorTasks, 0);
  f.record({ ...feedback('t3'), type: 'rejection', explicit: true, retract: first.id }, 0, cn);
  assert.equal(f.run([cn, 'compare'], trial('t4')).decision, 'keep-base');
  assert.equal(f.run([global, 'compare'], trial('t4')).selected, 'fix');
  assert.equal(f.run([cn, 'compare', '--root', f.journal], trial('t4')).selected, 'fix');
  const shared = path.join(f.home, '.qoder-cn', 'skills');
  fs.symlinkSync(path.join(f.home, '.qoder', 'skills'), shared, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(f.run([path.join(shared, 'self-evolution/scripts/evolution.js'), 'status']).record_count, 2);
  const custom = install('custom-root', 'skills-library');
  fs.writeFileSync(path.join(f.home, 'custom-root', 'package-activation.json'), '{"schema":1,"ready":true}');
  f.run([custom, 'pause']);
  assert.equal(f.run([custom, 'status']).enabled, false);
  assert.equal(f.run([global, 'status']).enabled, true);
  assert.equal(f.run([cn, 'status']).enabled, true);
  assert.equal(f.run([cli, 'status']).record_count, 0, 'source invocation defaults to the global side');
  f.env.QODER_HOME = path.join(f.home, '.qoder-cn');
  assert.equal(f.run([cli, 'status']).record_count, 2);
  assert.equal(f.run([global, 'status']).record_count, 2);
  assert.equal(f.run([global, 'status', '--root', f.journal]).record_count, 0);
});

function sharedScripts(t) {
  const f = fixture(t);
  const intl = path.join(f.home, '.qoder');
  const cn = path.join(f.home, '.qoder-cn');
  const target = path.join(intl, 'scripts');
  fs.mkdirSync(target);
  fs.mkdirSync(cn);
  const files = [
    'client-root.js', 'evolution-candidates.cjs', 'evolution-capture.cjs', 'evolution-signal-core.js',
    'hook-crash-guard.js', 'parallel-context-redact.cjs', 'carrier-preflight.cjs',
    'stop-gate.js', 'stop-gate-text.js', 'kickoff-core.cjs', 'capability-roots.cjs', 'build-skills-index.cjs', 'skill-metadata.cjs',
  ];
  for (const file of files) fs.copyFileSync(path.join(path.dirname(scanner), file), path.join(target, file));
  const scripts = path.join(cn, 'scripts');
  fs.symlinkSync(target, scripts, process.platform === 'win32' ? 'junction' : 'dir');
  delete f.env.EVOLUTION_CAPTURE_STATE_DIR;
  delete f.env.STOP_GATE_STATE_DIR;
  f.env.HOOK_CRASH_LOG = path.join(f.home, 'hook-crashes.log');
  return { ...f, intl, cn, capture: path.join(scripts, 'evolution-capture.cjs'), scripts };
}

function discoveryFixture(t) {
  const f = sharedScripts(t);
  delete f.env.QODER_SHARE_CATALOG;
  for (const file of [
    'capability-advisor.cjs', 'pkg-catalog.cjs', 'package-dependencies.cjs', 'archive-entries.cjs',
    'pkg-catalog-score.cjs', 'pack-share-extras.cjs', 'skill-description.cjs', 'rules-reminder.js',
    'goal-candidate-core.js', 'verification-trigger-core.js', 'skill-load.cjs', 'skill-usage.cjs', 'tier-skills.cjs',
  ]) fs.copyFileSync(path.join(path.dirname(scanner), file), path.join(f.scripts, file));
  const skill = path.join(f.cn, 'skills-library/self-evolution');
  fs.mkdirSync(skill, { recursive: true });
  fs.copyFileSync(path.resolve(path.dirname(cli), '../SKILL.md'), path.join(skill, 'SKILL.md'));
  return f;
}

test('installed skill-load and usage reporting find and record only the invoking self-evolution skill', t => {
  const f = discoveryFixture(t);
  const load = path.join(f.scripts, 'skill-load.cjs');
  const report = [path.join(f.scripts, 'skill-usage.cjs'), 'report', '--json'];
  const output = f.raw([load, '--record', 'self-evolution']);
  assert.ok(output.includes('.qoder-cn/skills-library/self-evolution/SKILL.md'));
  assert.equal(f.run(report).skills[0].skill, 'self-evolution');
  assert.equal(f.run([...report, '--client-root', f.intl]).skills.length, 0);
  assert.equal(fs.existsSync(path.join(f.intl, 'skills-usage.jsonl')), false);
});

test('installed discovery and tier commands keep indexes and catalog registration on the invoking client', t => {
  const f = discoveryFixture(t);
  fs.writeFileSync(path.join(f.home, 'catalog.json'), '{"schema":1,"entries":[]}');
  f.raw([path.join(f.scripts, 'pkg-catalog.cjs'), 'register', f.home]);
  f.raw([path.join(f.scripts, 'build-skills-index.cjs')]);
  for (const name of ['share-package.json', 'skills-index.json', 'SKILLS.md']) {
    assert.equal(fs.existsSync(path.join(f.intl, name)), false, 'unexpected global ' + name);
    assert.equal(fs.existsSync(path.join(f.cn, name)), true, 'missing CN ' + name);
  }
  const preview = f.raw([path.join(f.scripts, 'tier-skills.cjs'), '--promote', 'self-evolution']);
  assert.match(preview, /self-evolution -> core/);
  assert.equal(fs.existsSync(path.join(f.cn, 'skills/self-evolution')), false);
});

test('installed self-evolution discovery uses the invoking client for direct CLI and reminder calls', t => {
  const f = discoveryFixture(t);
  const prompt = '请使用 self-evolution 做同题对照复盘';
  const advisor = [path.join(f.scripts, 'capability-advisor.cjs'), '--prompt', prompt, '--json'];
  assert.equal(f.run(advisor).items[0]?.id, 'skill:self-evolution');
  assert.equal(f.run([...advisor, '--client-root', f.intl]).items.length, 0);
  const event = { hook_event_name: 'UserPromptSubmit', prompt, session_id: 'cn-entry', cwd: f.home };
  const reminder = f.run([path.join(f.scripts, 'rules-reminder.js')], event);
  assert.match(reminder.hookSpecificOutput.additionalContext, /当前任务能力建议/);
  assert.equal(fs.existsSync(path.join(f.intl, 'tmp')), false);
});

test('self-evolution refusals also suppress local discovery without a registered catalog', t => {
  const f = discoveryFixture(t);
  const hook = path.join(f.scripts, 'rules-reminder.js');
  const event = { hook_event_name: 'UserPromptSubmit', session_id: 'cn-decline', cwd: f.home };
  for (const prompt of ['不要使用自进化', 'Do not use self-evolution，做同题对照复盘']) {
    const reminder = f.run([hook], { ...event, prompt });
    assert.doesNotMatch(reminder.hookSpecificOutput.additionalContext, /- self-evolution（|已明确指定 self-evolution/, prompt);
  }
  const next = f.run([hook], { ...event, prompt: '现在请做同题对照复盘' });
  assert.match(next.hookSpecificOutput.additionalContext, /self-evolution（AUTO_LOAD）/);
});

test('self-evolution refusals skip Stop capture and old suggestions for the current turn only', t => {
  const f = sharedScripts(t);
  const gate = path.join(f.scripts, 'stop-gate.js');
  const transcript = path.join(f.home, 'turn.jsonl');
  const event = { hook_event_name: 'Stop', session_id: 'decline-01', transcript_path: transcript, cwd: f.home };
  const pending = path.join(f.cn, 'tmp/evolution-capture/pending-decline-.json');
  fs.mkdirSync(path.dirname(pending), { recursive: true });
  const previous = JSON.stringify({ at: new Date(), items: [{ topic: 'routing', carriers: ['skill'] }] });
  fs.writeFileSync(pending, previous);
  function runStop(content) {
    fs.writeFileSync(transcript, JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');
    f.raw([f.capture], event);
    return f.raw([gate], event);
  }
  for (const prompt of ['不要使用自进化', 'Do not use self-evolution']) {
    assert.equal(runStop(prompt + '，以后一律用简体中文回复'), '');
    assert.equal(f.run([f.capture, '--report', '--json']).records, 0);
    assert.equal(fs.readFileSync(pending, 'utf8'), previous);
  }
  const next = runStop('以后一律用简体中文回复');
  assert.match(next, /R19-evolution-suggestion-not-asked/);
  assert.match(next, /routing/);
  assert.ok(f.run([f.capture, '--report', '--json']).records > 0);
});

test('installed candidate report and preflight use the invoking side of a shared scripts directory', t => {
  const f = sharedScripts(t);
  const report = path.join(f.scripts, 'evolution-candidates.cjs');
  f.raw([report, '--write']);
  assert.equal(fs.existsSync(f.journal), false, 'CN --write wrote the global report');
  const dir = path.join(f.cn, 'evolution/candidates');
  assert.equal(fs.readdirSync(dir).filter(name => name.endsWith('.json')).length, 1);
  assert.equal(f.run([report, '--json']).root, f.cn);
  fs.mkdirSync(path.join(f.cn, 'rules'));
  fs.writeFileSync(path.join(f.cn, 'rules/cn-example.md'), 'fixture');
  const check = [path.join(f.scripts, 'carrier-preflight.cjs'), '--type', 'rule', '--name', 'routing', '--json'];
  assert.equal(f.run(check).counts.rule, 1);
  assert.equal(f.run([...check, '--client-root', f.intl]).counts.rule, 0);
  const custom = path.join(f.home, 'custom');
  fs.mkdirSync(custom);
  fs.writeFileSync(path.join(custom, 'package-activation.json'), '{"schema":1,"ready":true}');
  fs.symlinkSync(f.scripts, path.join(custom, 'scripts'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(f.run([path.join(custom, 'scripts/evolution-candidates.cjs'), '--json']).root, custom);
  f.env.QODER_HOME = f.intl;
  assert.equal(f.run([report, '--json']).root, f.intl);
});

test('installed capture honors the invoking pause and decline without writing the other client', t => {
  const f = sharedScripts(t);
  fs.mkdirSync(path.join(f.cn, 'evolution'));
  fs.writeFileSync(path.join(f.cn, 'evolution/control.json'), '{"enabled":false}');
  f.raw([f.capture], { hook_event_name: 'Stop', session_id: 'case-001' });
  f.raw([f.capture, '--decline', 'routing']);
  assert.equal(fs.existsSync(f.journal), false, 'CN --decline wrote the global journal');
  assert.equal(fs.existsSync(path.join(f.intl, 'tmp')), false);
  assert.match(fs.readFileSync(path.join(f.cn, 'tmp/evolution-capture/heartbeat.log'), 'utf8'), /SKIP_PAUSED/);
  const status = f.run([f.capture, '--report', '--json']);
  assert.equal(status.declined, 1);
  assert.equal(status.capture.reason, 'PAUSED');
  f.env.QODER_HOME = f.intl;
  assert.equal(f.run([f.capture, '--report', '--json']).declined, 0);
});

test('capture and candidate health agree on corrupt, paused and BOM-prefixed controls', t => {
  const f = fixture(t);
  const capture = path.resolve(__dirname, '../scripts/evolution-capture.cjs');
  const control = path.join(f.journal, 'control.json');
  const transcript = path.join(f.home, 'input.jsonl');
  fs.writeFileSync(transcript, JSON.stringify({ type: 'user', message: { role: 'user', content: '以后都要先跑测试' } }) + '\n');
  fs.mkdirSync(f.journal);
  for (const [raw, status, reason] of [
    ['{"enabled":false,"enabl\\u0065d":true}', 'invalid', 'CONTROL_INVALID'],
    ['{"enabled":true,"metadata":{"key":0,"key":1}}', 'invalid', 'CONTROL_INVALID'],
    ['{"enabled":true,"constructor":{}}', 'invalid', 'CONTROL_INVALID'],
    ['{"enabled":"false"}', 'invalid', 'CONTROL_INVALID'],
    ['\uFEFF{"enabled":false}', 'paused', 'PAUSED'],
    ['\uFEFF{"enabled":true}', 'enabled', undefined],
  ]) {
    fs.writeFileSync(control, raw);
    f.raw([capture], { hook_event_name: 'Stop', session_id: 'test', transcript_path: transcript });
    assert.equal(f.run([scanner, '--json']).captureHealth.control.status, status);
    assert.equal(f.run([capture, '--report', '--json']).capture.reason, reason);
    assert.equal(fs.existsSync(path.join(f.journal, 'inbox.jsonl')), !reason);
    assert.equal(fs.readFileSync(control, 'utf8'), raw);
  }
});

test('installed Stop gate consumes only its own pending suggestion and gives a client-specific decline command', t => {
  const f = sharedScripts(t);
  const session = 'gate-001';
  const dir = path.join(f.cn, 'tmp/evolution-capture');
  fs.mkdirSync(dir, { recursive: true });
  const pending = path.join(dir, 'pending-' + session + '.json');
  fs.writeFileSync(pending, JSON.stringify({ at: new Date(), items: [{ topic: 'routing', carriers: ['skill'] }] }));
  const payload = { hook_event_name: 'Stop', session_id: session, cwd: f.home, last_assistant_message: '已完成。' };
  const gate = path.join(f.scripts, 'stop-gate.js');
  const control = path.join(f.cn, 'evolution/control.json');
  fs.mkdirSync(path.dirname(control));
  for (const state of ['{"enabled":false}', 'broken', '{"enabled":"false"}']) {
    fs.writeFileSync(control, state);
    assert.equal(f.raw([gate], payload), '', 'paused or invalid control must suppress old pending suggestions');
    assert.equal(fs.readFileSync(control, 'utf8'), state);
  }
  fs.writeFileSync(control, '{"enabled":true}');
  const blocked = f.raw([gate], payload);
  assert.match(blocked, /--decline/);
  assert.doesNotMatch(blocked, /~\/\.qoder\//);
  assert.equal(fs.existsSync(path.join(f.intl, 'tmp')), false);
  assert.equal(f.raw([path.join(f.intl, 'scripts/stop-gate.js')], payload), '');
  f.raw([f.capture, '--decline', 'routing']);
  assert.equal(fs.existsSync(pending), false);
  assert.equal(f.raw([gate], payload), '');
  assert.equal(fs.existsSync(f.env.HOOK_CRASH_LOG), false);
});

test('comparison is read-only even on first use, malformed input and pause', t => {
  const f = fixture(t, '.qoder-cn');
  assert.equal(f.compare(trial()).selected, 'fix');
  assert.equal(f.compare(trial('t1', 'unknown')).decision, 'keep-base');
  assert.equal(f.compare(trial('t1', 'fail')).decision, 'keep-base');
  f.compare({ ...trial(), history: [] }, 2);
  f.compare(JSON.stringify(trial()).replace('"control":"pass"', '"control":"fail","contr\\u006fl":"pass"'), 2);
  f.run([cli, 'compare', '--apply'], trial(), 2);
  assert.equal(fs.existsSync(f.journal), false);
  f.run([cli, 'pause']);
  const state = path.join(f.journal, 'control.json');
  const before = fs.readFileSync(state);
  f.compare(trial(), 2);
  f.record(observed(trial()), 2);
  assert.deepEqual(fs.readFileSync(state), before);
  assert.deepEqual(fs.readdirSync(path.join(f.journal, 'records')), []);
  assert.equal(fs.existsSync(path.join(f.home, '.qoder')), false);
  f.run([cli, 'resume']);
  assert.equal(f.compare(trial()).selected, 'fix');
});

test('a distinct retest must preserve the combined gains and the control', t => {
  const f = fixture(t);
  const input = trial();
  const [a] = input.candidates;
  input.baseline.checks.other = 'fail';
  a.checks.other = 'fail';
  const b = { ...a, id: 'other', kind: 'general', evidence: 'b', checks: { hit: 'fail', other: 'pass', control: 'pass' } };
  input.candidates.push(b);
  assert.equal(f.compare(input).decision, 'probe-composition');
  input.composition = {
    id: 'both', task: 't1', suite: 's1', evidence: 'b', from: ['fix', 'other'],
    checks: { hit: 'pass', other: 'pass', control: 'pass' },
  };
  f.compare(input, 2);
  input.composition.evidence = 'fresh';
  assert.equal(f.compare(input).decision, 'review-composition');
  input.composition.checks.control = 'fail';
  assert.equal(f.compare(input).decision, 'keep-base');
});

test('only reviewed local records contribute, retries do not multiply support, and retractions target one operation', t => {
  const f = fixture(t);
  const data = observed(trial());
  f.record({ ...data, verified: false }, 2);
  f.record({ ...data, evidence: { ...data.evidence, source: 'memory' } }, 2);
  f.record({ ...data, evidence: { ...data.evidence, task_id: 'other' } }, 2);
  f.record({ ...data, selected: 'fix' }, 2);
  f.record({ ...data, trial: { ...trial(), history: [] } }, 2);
  f.record(JSON.stringify(data).replace('"verified":true', '"verified":false,"verified":true'), 2);
  const first = f.record(data);
  assert.equal(first.selected, 'fix');
  assert.equal(f.record(data).independent, false);
  assert.equal(f.compare(trial()).probes[0].priorTasks, 0);
  const next = f.compare(trial('t2'));
  assert.equal(next.probes[0].priorTasks, 1);
  assert.ok(!JSON.stringify(next).includes('private-fixture'));
  assert.equal(f.scan().kind, 'observe');
  const rejection = { ...feedback('t3'), type: 'rejection', explicit: true, retract: first.id };
  f.record({ ...rejection, scope: 'other' }, 2);
  f.record({ ...rejection, explicit: false }, 2);
  f.record(rejection);
  assert.equal(f.scan().kind, 'rejected');
  assert.equal(f.compare(trial('t4')).decision, 'keep-base');
  const different = trial('t4');
  different.candidates[0].id = 'alternative';
  assert.equal(f.compare(different).selected, 'alternative');
  assert.equal(f.compare({ ...trial('t4'), scope: 'other' }).selected, 'fix');
});

test('a stale regression still wins over 64 newer positive samples, without revealing old scope paths', t => {
  const f = fixture(t);
  const scope = 'project:local/private';
  const alias = 'ref-' + createHash('sha256').update(scope).digest('hex').slice(0, 12);
  const counter = f.record({ ...observed({ ...trial('t0', 'fail'), scope: alias }), scope });
  assert.equal(counter.selected, null);
  const dir = path.join(f.journal, 'records');
  const file = path.join(dir, counter.id + '.json');
  const old = JSON.parse(fs.readFileSync(file, 'utf8'));
  old.created_at = '2020-01-01T00:00:00.000Z';
  fs.writeFileSync(file, JSON.stringify(old));
  for (let i = 1; i <= 65; i++) {
    const row = { ...observed({ ...trial('task-' + i), scope: alias }), scope, selected: 'fix',
      id: 'row-' + i, created_at: new Date().toISOString() };
    fs.writeFileSync(path.join(dir, row.id + '.json'), JSON.stringify(row));
  }
  const current = { ...trial('fresh'), scope: alias };
  const result = f.compare(current);
  assert.equal(result.decision, 'keep-base');
  assert.equal(result.probes[0].blocked, true);
  assert.ok(!JSON.stringify(result).includes(scope));
  current.baseline.suite = current.candidates[0].suite = 'other';
  assert.equal(f.compare(current).selected, 'fix');
});

test('legacy feedback retains its original scope, and one retried task cannot create the second session', t => {
  const f = fixture(t);
  for (const task of ['t1', 't2', 't3']) f.record(feedback(task));
  f.record(feedback('t1', 'retry'));
  assert.equal(f.run([cli, 'status']).groups[0].qualified_session_count, 1);
  assert.equal(f.scan().kind, 'observe');
  f.record(feedback('t4', 'b'));
  assert.equal(f.scan().kind, 'promote-local');
  f.record({ ...feedback('t5'), type: 'rejection', explicit: true });
  assert.equal(f.compare(trial('t6')).decision, 'keep-base');
  assert.equal(f.compare({ ...trial('t6'), cue: 'other' }).selected, 'fix');
});

function installSide(home, side, tier = 'skills-library') {
  const client = path.join(home, side);
  const entry = path.join(client, tier, 'self-evolution/scripts/evolution.js');
  fs.mkdirSync(path.dirname(entry), { recursive: true });
  fs.mkdirSync(path.join(client, 'scripts'), { recursive: true });
  fs.copyFileSync(path.resolve(__dirname, '../scripts/client-root.js'), path.join(client, 'scripts/client-root.js'));
  fs.copyFileSync(cli, entry);
  fs.copyFileSync(path.join(path.dirname(cli), 'compare-probes.cjs'), path.join(path.dirname(entry), 'compare-probes.cjs'));
  fs.copyFileSync(harnessCore, path.join(path.dirname(entry), 'harness-evolve.cjs'));
  return { client, entry };
}

test('harness-evolve.cjs --selftest passes offline without side effects', () => {
  const result = spawnSync(process.execPath, [harnessCore, '--selftest'], { encoding: 'utf8', timeout: 20000 });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /PASS harness-evolve\.cjs --selftest \(checks=6\)/);
});

test('recursion never selects kept-base outputs and validates all stage and budget flags', t => {
  const f = fixture(t);
  const { evaluateRecursion } = require(harnessCore);
  const checks = { wrap: 'pass', ctrl: 'pass' };
  const candidate = { id: 'c1', kind: 'domain', evidence: 'e1', checks };
  const final = { id: 'f1', evidence: 'e2', checks, keptBase: true };
  const common = {
    version: 1, k: 1, scope: 'repo', cue: 'table', task: 't1', suite: 's1',
    baseline: { evidence: 'b0', checks: { wrap: 'fail', ctrl: 'pass' } },
  };
  const input = { ...common, mode: 'agg', candidates: [candidate], finals: [final] };
  const mixed = f.run([cli, 'recursion'], input);
  assert.equal(mixed.decision, 'review-candidate');
  assert.equal(mixed.selected, 'c1');
  assert.deepEqual(mixed.keptBase, ['f1']);
  const kept = evaluateRecursion({ ...input, candidates: [{ ...candidate, keptBase: true }] });
  assert.equal(kept.decision, 'keep-base');
  assert.equal(kept.selected, null);
  const seq = { ...common, mode: 'seq', rounds: [{ round: 1, candidates: [candidate], checkpoint: final }] };
  assert.equal(evaluateRecursion(seq).finalCheckpoint, 'base');
  assert.equal(evaluateRecursion({ ...input, strictBudget: true }).ledger.reason, 'missing-ledger');
  for (const invalid of [
    { ...input, strictBudget: 'true' },
    { ...input, ledger: { rollouts: [], sessions: [], strictBudget: 1 } },
    { ...input, candidates: [{ ...candidate, executionFailed: 'false' }] },
    { ...input, finals: [{ ...final, keptBase: 0 }] },
    { ...seq, rounds: [{ ...seq.rounds[0], checkpoint: { ...final, fellBack: null } }] },
  ]) assert.throws(() => evaluateRecursion(invalid), /invalid-boolean/);
});

test('evolution.js reflect, blind-select and recursion are read-only, enforce pause and reject symlink roots', t => {
  const f = fixture(t, '.qoder-cn');
  const { entry: cn } = installSide(f.home, '.qoder-cn', 'skills-library');
  const cnJournal = path.join(f.home, '.qoder-cn', 'evolution');

  const confoundedReflect = {
    version: 1, scope: 'repo', cue: 'table', suite: 's1', task: 't1', adoptedLabel: 'agg1',
    edits: [{ component: 'skill', candidates: ['agg1'], change: 'edited skill and rule', observed: 'passed', verdict: 'helped', changedComponentsCount: 2 }],
    experience: { component: 'skill', cue: 'table wrap', lesson: 'add check-table skill', evidence: 'agg1 passed', confidence: 'medium' },
  };
  const rBlocked = f.run([cn, 'reflect'], confoundedReflect);
  assert.equal(rBlocked.status, 'NO_ENTRY');
  assert.equal(rBlocked.edits[0].verdict, 'confounded');

  const leakReflect = {
    version: 1, scope: 'repo', cue: 'table', suite: 's1', task: 't1', adoptedLabel: 'agg1',
    edits: [{ component: 'skill', candidates: ['agg1'], change: 'added skill check', observed: 'passed', verdict: 'helped' }],
    experience: { component: 'skill', cue: 'table wrap', lesson: 'check wrap', evidence: 'saw "pass_rate": 0.95', confidence: 'high' },
  };
  const rLeak = f.run([cn, 'reflect'], leakReflect);
  assert.equal(rLeak.status, 'NO_ENTRY');
  assert.equal(rLeak.reason, 'leakage-tripwire-blocked');

  const cleanReflect = {
    version: 1, scope: 'repo', cue: 'table', suite: 's1', task: 't1', adoptedLabel: 'agg1',
    edits: [{ component: 'skill', candidates: ['agg1'], change: 'added skill check', observed: 'wrap passed', verdict: 'helped' }],
    experience: { component: 'skill', cue: 'table wrap', lesson: 'add table wrap verification step', evidence: 'agg1 fixed wrap without control regression', confidence: 'high' },
  };
  const rOk = f.run([cn, 'reflect'], cleanReflect);
  assert.equal(rOk.status, 'ACCEPTED_CANDIDATE');
  assert.match(rOk.markdown, /Transferable lesson/);

  const blindInput = {
    version: 1, task: 't1', k: 2, mode: 'parallel',
    candidates: [
      { label: 'base', ok: true, delivered: true, summary: 'baseline' },
      { label: 'agg1', ok: true, delivered: true, summary: 'candidate one' },
      { label: 'agg2', ok: true, delivered: true, executionFailed: true, summary: 'crashed' },
    ],
  };
  const bs1 = f.run([cn, 'blind-select'], blindInput);
  const bs2 = f.run([cn, 'blind-select'], blindInput);
  assert.deepEqual(bs1.idMap, bs2.idMap, 'SHA-1 blind selection must be deterministic');
  assert.equal(bs1.decision, 'ready-for-blind-review');
  assert.equal(bs1.dropped.length, 1);
  assert.equal(bs1.dropped[0].reason, 'execution-failed');

  const validPick = Object.keys(bs1.idMap).find(k => bs1.idMap[k] === 'agg1');
  const bsSelected = f.run([cn, 'blind-select'], { ...blindInput, choice: { id: validPick, why: 'cleaner output' } });
  assert.equal(bsSelected.ok, true);
  assert.equal(bsSelected.gradable, true);
  assert.equal(bsSelected.chosenLabel, 'agg1');

  const bsFallback = f.run([cn, 'blind-select'], { ...blindInput, choice: { id: 'ZZ' } });
  assert.equal(bsFallback.ok, false);
  assert.equal(bsFallback.gradable, false);
  assert.equal(bsFallback.fallback, true);
  assert.equal(bsFallback.decision, 'neutral-fallback');
  assert.equal(bsFallback.chosenLabel, 'base');

  const seqInput = {
    version: 1, mode: 'seq', k: 2, scope: 'repo', cue: 'table', task: 't1', suite: 's1',
    baseline: { evidence: 'b0', checks: { wrap: 'fail', align: 'fail', ctrl: 'pass' } },
    rounds: [
      {
        round: 1,
        candidates: [{ id: 'inv1', kind: 'general', evidence: 'e1', checks: { wrap: 'pass', align: 'fail', ctrl: 'pass' } }],
        checkpoint: { id: 'c1', evidence: 'c1e', checks: { wrap: 'pass', align: 'fail', ctrl: 'pass' } },
      },
      {
        round: 2,
        candidates: [{ id: 'dom2', kind: 'domain', evidence: 'e2', checks: { wrap: 'fail', align: 'pass', ctrl: 'pass' } }],
        checkpoint: { id: 'c2', evidence: 'c2e', checks: { wrap: 'fail', align: 'pass', ctrl: 'pass' } },
      },
    ],
  };
  const seqRes = f.run([cn, 'recursion'], seqInput);
  assert.equal(seqRes.mode, 'sequential');
  assert.equal(seqRes.decision, 'restore-checkpoint');
  assert.equal(seqRes.selected, 'c1');

  const aggPartial = {
    version: 1, mode: 'agg', k: 1, scope: 'repo', cue: 'table', task: 't1', suite: 's1',
    baseline: { evidence: 'b0', checks: { wrap: 'fail', ctrl: 'pass' } },
    candidates: [
      { id: 'c1', kind: 'domain', evidence: 'e1', checks: { wrap: 'pass', ctrl: 'pass' }, executionFailed: true },
    ],
  };
  const aggRes = f.run([cn, 'recursion'], aggPartial);
  assert.equal(aggRes.mode, 'parallel');
  assert.equal(aggRes.status, 'partial');
  assert.equal(aggRes.decision, 'partial-execution-failed');
  assert.deepEqual(aggRes.executionFailed, ['c1']);

  const dupLedger = {
    ...aggPartial,
    candidates: [{ id: 'c1', kind: 'domain', evidence: 'e1', checks: { wrap: 'pass', ctrl: 'pass' } }],
    ledger: { rollouts: ['r1', 'r1'], sessions: ['s1'] },
  };
  f.run([cn, 'recursion'], dupLedger, 2);

  assert.equal(fs.existsSync(cnJournal), false, 'read-only Harness2 subcommands must not create evolution/ or .lock');

  const realDir = path.join(f.home, 'real-journal');
  const linkDir = path.join(f.home, 'link-journal');
  fs.mkdirSync(realDir, { recursive: true });
  fs.symlinkSync(realDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir');
  f.run([cn, 'reflect', '--root', linkDir], cleanReflect, 2);
  f.run([cn, 'blind-select', '--root', linkDir], blindInput, 2);
  f.run([cn, 'recursion', '--root', linkDir], seqInput, 2);
  f.run([cn, 'library-index', '--root', linkDir], undefined, 2);
  f.run([cn, 'surface-audit', '--client', '--root', linkDir], undefined, 2);

  f.run([cn, 'pause']);
  f.run([cn, 'reflect'], cleanReflect, 2);
  f.run([cn, 'recursion'], seqInput, 2);
  assert.equal(f.run([cn, 'blind-select'], blindInput).decision, 'ready-for-blind-review');
  f.run([cn, 'resume']);
  assert.equal(f.run([cn, 'reflect'], cleanReflect).status, 'ACCEPTED_CANDIDATE');
  assert.equal(f.run([cn, 'recursion'], seqInput).decision, 'restore-checkpoint');
});

test('evolution.js surface-audit supports stdin and --client bounded Qoder snapshots with symlink rejection', t => {
  const f = fixture(t);
  const { client: cnClient, entry: cn } = installSide(f.home, '.qoder-cn', 'skills-library');
  installSide(f.home, '.qoder', 'skills-library');

  const stdinPayload = {
    version: 1,
    surface: { name: 'stdin-pack', alwaysOn: ['AGENTS.md'], alwaysOnMax: 4000, skillDir: 'skills', hooksFile: 'settings.json', hookEvents: ['Stop'] },
    tree: {
      'AGENTS.md': 'Use check-demo when validating demos.',
      'skills/check-demo/SKILL.md': '---\nname: check-demo\ndescription: Demo check.\n---\nBody.',
      'settings.json': JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node check.cjs' }] }] } }),
    },
  };
  const stdinOk = f.run([cn, 'surface-audit'], stdinPayload);
  assert.equal(stdinOk.ok, true);
  assert.equal(stdinOk.census.skills, 1);
  assert.equal(fs.existsSync(path.join(cnClient, 'evolution')), false);

  fs.writeFileSync(path.join(cnClient, 'AGENTS.md'), '# Qoder CN\nAlways route to good-skill when needed.\n');
  fs.mkdirSync(path.join(cnClient, 'rules'), { recursive: true });
  for (let i = 1; i <= 18; i++) {
    const id = String(i).padStart(2, '0');
    fs.writeFileSync(path.join(cnClient, 'rules', `r${id}.md`), `# Rule ${id}\nClean rule text.\n`);
  }
  fs.mkdirSync(path.join(cnClient, 'skills', 'good-skill'), { recursive: true });
  fs.writeFileSync(path.join(cnClient, 'skills', 'good-skill', 'SKILL.md'), '---\nname: good-skill\ndescription: Triggered skill.\n---\nBody.\n');
  fs.mkdirSync(path.join(cnClient, 'skills', 'orphan-skill'), { recursive: true });
  fs.writeFileSync(path.join(cnClient, 'skills', 'orphan-skill', 'SKILL.md'), '---\nname: orphan-skill\ndescription: Untriggered skill.\n---\nBody.\n');
  fs.writeFileSync(path.join(cnClient, 'settings.json'), JSON.stringify({
    hooks: {
      SessionStart: [{ hooks: [{ type: 'command', command: 'node start.cjs' }] }],
      UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'node prompt.cjs' }] }],
      PreToolUse: [{ hooks: [{ type: 'command', command: 'node pre.cjs' }] }],
      PostToolUse: [{ hooks: [{ type: 'command', command: 'node post.cjs' }] }],
      Stop: [{ hooks: [{ type: 'command', command: 'node stop.cjs' }] }],
      PreCompact: [{ hooks: [{ type: 'command', command: 'node precompact.cjs' }] }],
      PostCompact: [{ hooks: [{ type: 'command', command: 'node postcompact.cjs' }] }],
    },
  }));

  const audited = f.run([cn, 'surface-audit', '--client']);
  assert.equal(audited.surface, 'qoder-client');
  assert.equal(audited.clientRoot, cnClient);
  assert.equal(audited.census.hooks, 1);
  assert.equal(audited.census.skills, 2);
  assert.deepEqual(audited.offSurface, []);
  assert.deepEqual(audited.untriggeredSkills, ['orphan-skill']);
  assert.equal(audited.leakage.ok, true);
  assert.equal(audited.snapshot.truncated.rules, 2);
  assert.ok(audited.warnings.some(w => /truncated to 16/.test(w)));
  assert.equal(fs.existsSync(path.join(cnClient, 'evolution')), false, 'surface-audit --client must remain read-only');

  fs.writeFileSync(path.join(cnClient, 'rules', 'r01.md'), 'Leaked "pass_rate": 0.99\n');
  const leaked = f.run([cn, 'surface-audit', '--client']);
  assert.equal(leaked.leakage.ok, false);
  assert.ok(leaked.leakage.findingCount >= 1);
  fs.writeFileSync(path.join(cnClient, 'rules', 'r01.md'), '# Rule 01\nClean rule text.\n');

  const outsideDir = path.join(f.home, 'outside-skill');
  fs.mkdirSync(outsideDir, { recursive: true });
  fs.writeFileSync(path.join(outsideDir, 'SKILL.md'), '---\nname: sym-skill\ndescription: Sym.\n---\n');
  fs.symlinkSync(outsideDir, path.join(cnClient, 'skills', 'sym-skill'), process.platform === 'win32' ? 'junction' : 'dir');
  f.run([cn, 'surface-audit', '--client'], undefined, 2);
});

test('evolution.js library-index enforces prefix-causal retain, retraction suspension and dual-client isolation', t => {
  const f = fixture(t);
  const { client: globalClient, entry: globalCli } = installSide(f.home, '.qoder', 'skills-library');
  const { client: cnClient, entry: cnCli } = installSide(f.home, '.qoder-cn', 'skills-library');

  const emptyIdx = f.run([cnCli, 'library-index', '--scope', 'repo', '--domain', 'routing']);
  assert.equal(emptyIdx.activeCount, 0);
  assert.equal(emptyIdx.suspendedCount, 0);
  assert.equal(fs.existsSync(path.join(cnClient, 'evolution')), false, 'library-index must not create evolution/ on empty client');

  const r1 = f.record(observed(trial('t1')), 0, cnCli);
  const r2 = f.record({
    type: 'observation', topic: 'routing', scope: 'repo',
    summary: 'verified local non-trial routing checklist',
    explicit: false, verified: true,
    evidence: { task_id: 't2', source: 'local-validation', detail: 'checked locally' },
  }, 0, cnCli);
  f.record(feedback('t3'), 0, cnCli);
  f.record(observed({ ...trial('t4'), scope: 'other' }), 0, cnCli);

  const prefixIdx = f.run([cnCli, 'library-index', '--scope', 'repo', '--domain', 'routing', '--current-task', 't2']);
  assert.equal(prefixIdx.activeCount, 1);
  assert.equal(prefixIdx.activeEntries[0].task, 't1');
  assert.ok(prefixIdx.excludedFutureTasks.includes('t2'));

  const fullCn = f.run([cnCli, 'library-index', '--scope', 'repo', '--domain', 'routing']);
  assert.equal(fullCn.activeCount, 2);
  assert.equal(fullCn.suspendedCount, 0);
  assert.match(fullCn.indexMarkdown, /# Library — routing/);
  assert.match(fullCn.indexMarkdown, /### `t1`/);
  assert.match(fullCn.indexMarkdown, /### `t2`/);

  const globalIdx = f.run([globalCli, 'library-index', '--scope', 'repo', '--domain', 'routing']);
  assert.equal(globalIdx.activeCount, 0);
  assert.equal(fs.existsSync(path.join(globalClient, 'evolution')), false);

  f.record({ ...feedback('t5'), type: 'rejection', explicit: true, retract: r1.id }, 0, cnCli);
  const afterRetract = f.run([cnCli, 'library-index', '--scope', 'repo', '--domain', 'routing']);
  assert.equal(afterRetract.activeCount, 1);
  assert.equal(afterRetract.suspendedCount, 1);
  assert.equal(afterRetract.suspendedEntries[0].task, 't1');
  assert.equal(afterRetract.suspendedEntries[0].outcome, 'retracted');
  assert.equal(afterRetract.activeEntries[0].task, 't2');
  assert.equal(afterRetract.activeEntries[0].id, r2.id);
  assert.match(afterRetract.indexMarkdown, /Suspended \/ Counterexamples \(DO NOT REUSE\)/);
});

test('checkpoint, commit and rollback allow rules/*.md and skills-library/ while rejecting .system, non-md rules, symlinks and escapes', t => {
  const f = fixture(t);
  const { client: cnClient, entry: cnCli } = installSide(f.home, '.qoder-cn', 'skills-library');

  const ruleFile = path.join(cnClient, 'rules', 'custom-rule.md');
  const libSkillFile = path.join(cnClient, 'skills-library', 'demo-skill', 'SKILL.md');
  fs.mkdirSync(path.dirname(ruleFile), { recursive: true });
  fs.mkdirSync(path.dirname(libSkillFile), { recursive: true });
  fs.writeFileSync(ruleFile, '# Rule v1\n');
  fs.writeFileSync(libSkillFile, '---\nname: demo-skill\ndescription: v1\n---\n');

  const cpInput = path.join(f.home, 'cp.json');
  fs.writeFileSync(cpInput, JSON.stringify({ scope: 'global', reason: 'test rules and skills-library', paths: [ruleFile, libSkillFile] }));
  const cp = f.run([cnCli, 'checkpoint', '--input', cpInput]);
  assert.equal(cp.state, 'checkpointed');
  assert.equal(cp.files, 2);

  fs.writeFileSync(ruleFile, '# Rule v2\n');
  fs.writeFileSync(libSkillFile, '---\nname: demo-skill\ndescription: v2\n---\n');
  const committed = f.run([cnCli, 'commit', '--id', cp.id, '--validation', 'verified v2']);
  assert.equal(committed.state, 'committed');

  const preview = f.run([cnCli, 'rollback', '--id', cp.id]);
  assert.equal(preview.can_apply, true);
  const rolled = f.run([cnCli, 'rollback', '--id', cp.id, '--apply']);
  assert.equal(rolled.state, 'rolled-back');
  assert.equal(fs.readFileSync(ruleFile, 'utf8'), '# Rule v1\n');
  assert.equal(fs.readFileSync(libSkillFile, 'utf8'), '---\nname: demo-skill\ndescription: v1\n---\n');

  // Custom CLIENT_ROOT with package-activation.json
  const { client: customClient, entry: customCli } = installSide(f.home, 'custom-client', 'skills-library');
  fs.writeFileSync(path.join(customClient, 'package-activation.json'), '{"schema":1,"ready":true}');
  const customRule = path.join(customClient, 'rules', 'team.md');
  const customSkill = path.join(customClient, 'skills-library', 'custom-s', 'SKILL.md');
  fs.mkdirSync(path.dirname(customRule), { recursive: true });
  fs.mkdirSync(path.dirname(customSkill), { recursive: true });
  fs.writeFileSync(customRule, '# Custom v1\n');
  fs.writeFileSync(customSkill, '---\nname: custom-s\ndescription: v1\n---\n');
  fs.writeFileSync(cpInput, JSON.stringify({ scope: 'global', reason: 'custom client', paths: [customRule, customSkill] }));
  const customCp = f.run([customCli, 'checkpoint', '--input', cpInput]);
  assert.equal(customCp.files, 2);

  // Negative cases: .system, non-.md under rules/, symlinks, path escape, unactivated custom dir
  const systemSkill = path.join(cnClient, 'skills-library', '.system', 'locked.md');
  const systemRule = path.join(cnClient, 'rules', '.system', 'locked.md');
  const nonMdRule = path.join(cnClient, 'rules', 'evil.js');
  const outsideFile = path.join(f.home, 'outside.md');
  const escapePath = path.join(cnClient, 'rules', '..', '..', 'outside.md');
  const symTarget = path.join(f.home, 'sym-target');
  const symSkillDir = path.join(cnClient, 'skills-library', 'linked-skill');
  const unactivated = path.join(f.home, 'plain-dir', 'rules', 'a.md');
  for (const p of [systemSkill, systemRule, nonMdRule, outsideFile, path.join(symTarget, 'SKILL.md'), unactivated]) {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, 'fixture\n');
  }
  fs.symlinkSync(symTarget, symSkillDir, process.platform === 'win32' ? 'junction' : 'dir');

  for (const forbidden of [systemSkill, systemRule, nonMdRule, outsideFile, escapePath, path.join(symSkillDir, 'SKILL.md')]) {
    fs.writeFileSync(cpInput, JSON.stringify({ scope: 'global', reason: 'must reject', paths: [forbidden] }));
    f.run([cnCli, 'checkpoint', '--input', cpInput], undefined, 2);
  }
  const plainEnv = { ...f.env, QODER_HOME: path.join(f.home, 'plain-dir') };
  fs.writeFileSync(cpInput, JSON.stringify({ scope: 'global', reason: 'unactivated', paths: [unactivated] }));
  const unactRes = spawnSync(process.execPath, [cli, 'checkpoint', '--input', cpInput], { env: plainEnv, encoding: 'utf8', timeout: 20000 });
  assert.equal(unactRes.status, 2);
});

test('evolution-candidates.cjs annotates INV/DOM dimensions, leverHint and read-only captureHealth', t => {
  const f = fixture(t, '.qoder-cn');
  const client = path.join(f.home, '.qoder-cn');
  const outDir = path.join(f.home, 'cand-out');
  const nowIso = new Date(Date.now() - 3600000).toISOString();

  fs.mkdirSync(path.join(client, 'tmp', 'stop-gate'), { recursive: true });
  fs.writeFileSync(path.join(client, 'tmp', 'stop-gate', 'violations.log'), `${nowIso}|R3-ui-claim-without-evidence|sess=s1|hash=1|len=10\n`);
  fs.mkdirSync(path.join(client, 'memory'), { recursive: true });
  fs.writeFileSync(path.join(client, 'memory', 'feedback-domain-style.md'), '---\nname: feedback-domain-style\ndescription: Domain coding convention\nmetadata:\n  type: feedback\n---\nDetailed enough domain body text for check.\n');
  fs.mkdirSync(path.join(client, 'evolution'), { recursive: true });
  fs.writeFileSync(path.join(client, 'evolution', 'inbox.jsonl'), [
    JSON.stringify({ schema: 1, kind: 'capability-gap', family: 'problem', topic: 'capability-gap:missing-cli', carriers: ['mcp', 'skill', 'script'], source: 'stop-hook', excerpt: 'missing cli', evidence: { occurrences: 1 }, at: nowIso, session: 's1', task: 'd1' }),
    JSON.stringify({ schema: 1, kind: 'repeated-failure', family: 'problem', topic: 'repeated-failure:build-err', carriers: ['skill', 'hook', 'memory'], source: 'stop-hook', excerpt: 'build failed twice', evidence: { occurrences: 2 }, at: nowIso, session: 's1', task: 'd1' }),
    JSON.stringify({ schema: 1, kind: 'long-term-preference', family: 'preference', topic: 'long-term-preference:concise-chinese', carriers: ['memory', 'rules', 'agents'], source: 'stop-hook', excerpt: 'prefer concise chinese', evidence: {}, at: nowIso, session: 's1', task: 'd1' }),
  ].join('\n') + '\n');
  fs.writeFileSync(path.join(client, 'evolution', 'control.json'), '{"enabled":true}\n');
  fs.mkdirSync(path.join(client, 'tmp', 'evolution-capture'), { recursive: true });
  fs.writeFileSync(path.join(client, 'tmp', 'evolution-capture', 'heartbeat.log'), `${nowIso} CAPTURE written=3 pending=1\n`);

  const healthy = f.run([scanner, '--days', '30', '--json']);
  assert.equal(healthy.captureHealth.ok, true);
  assert.equal(healthy.captureHealth.status, 'healthy');
  assert.equal(healthy.captureHealth.control.valid, true);
  assert.equal(healthy.captureHealth.control.enabled, true);
  assert.equal(healthy.captureHealth.heartbeat.status, 'ok');
  assert.match(healthy.captureHealth.heartbeat.lastLine, /CAPTURE written=3/);
  assert.ok(Number.isFinite(Date.parse(healthy.captureHealth.heartbeat.mtime)));

  const byId = id => healthy.candidates.find(c => c.id === id);
  assert.equal(byId('violation:R3-ui-claim-without-evidence').dimension, 'INV');
  assert.equal(byId('inbox:capability-gap:missing-cli').dimension, 'INV');
  assert.equal(byId('inbox:repeated-failure:build-err').dimension, 'INV');
  assert.equal(byId('inbox:long-term-preference:concise-chinese').dimension, 'DOM');
  assert.equal(byId('feedback:feedback-domain-style.md').dimension, 'DOM');
  for (const c of healthy.candidates) {
    assert.ok(['INV', 'DOM'].includes(c.dimension));
    assert.match(c.leverHint, /skill > script > hook > always-on-rules/);
  }

  f.raw([scanner, '--days', '30', '--write', '--out', outDir]);
  const mdFile = fs.readdirSync(outDir).find(n => n.endsWith('.md'));
  const mdText = fs.readFileSync(path.join(outDir, mdFile), 'utf8');
  assert.match(mdText, /## 采集链路健康（captureHealth）/);
  assert.match(mdText, /\| INV \|/);
  assert.match(mdText, /\| DOM \|/);

  // Corrupted control.json must be flagged and NEVER mutated
  const controlPath = path.join(client, 'evolution', 'control.json');
  const corruptedRaw = '{"enabled":"not-boolean"}';
  fs.writeFileSync(controlPath, corruptedRaw);
  const broken = f.run([scanner, '--days', '30', '--json']);
  assert.equal(broken.captureHealth.ok, false);
  assert.equal(broken.captureHealth.status, 'control-invalid');
  assert.equal(broken.captureHealth.control.valid, false);
  assert.ok(broken.warnings.some(w => /control\.json/.test(w)));
  assert.equal(fs.readFileSync(controlPath, 'utf8'), corruptedRaw, 'captureHealth must never mutate control.json');
});

test('adversarial regressions: strict client checkpoint isolation, case-dedup, activation spoof and top-level rules only', t => {
  const f = fixture(t);
  const { client: globalClient } = installSide(f.home, '.qoder', 'skills-library');
  const { client: cnClient, entry: cnCli } = installSide(f.home, '.qoder-cn', 'skills-library');

  const globalAgents = path.join(globalClient, 'AGENTS.md');
  const globalRule = path.join(globalClient, 'rules', 'intl.md');
  fs.mkdirSync(path.dirname(globalRule), { recursive: true });
  fs.writeFileSync(globalAgents, '# Global AGENTS\n');
  fs.writeFileSync(globalRule, '# Global Rule\n');

  const cpInput = path.join(f.home, 'adv-cp.json');
  // Cross-client denial: .qoder-cn MUST NOT checkpoint $HOME/.qoder files
  for (const target of [globalAgents, globalRule]) {
    fs.writeFileSync(cpInput, JSON.stringify({ scope: 'global', reason: 'cross-client attempt', paths: [target] }));
    f.run([cnCli, 'checkpoint', '--input', cpInput], undefined, 2);
  }

  // QODER_HOME sandbox MUST NOT checkpoint $HOME/.qoder files
  const sandbox = path.join(f.home, 'sandbox-client');
  fs.mkdirSync(sandbox, { recursive: true });
  fs.writeFileSync(path.join(sandbox, 'package-activation.json'), '{"schema":1,"ready":true}');
  const sandboxEnv = { ...f.env, QODER_HOME: sandbox };
  fs.writeFileSync(cpInput, JSON.stringify({ scope: 'global', reason: 'sandbox cross-client', paths: [globalAgents] }));
  const sbCross = spawnSync(process.execPath, [cli, 'checkpoint', '--input', cpInput], { env: sandboxEnv, encoding: 'utf8', timeout: 20000 });
  assert.equal(sbCross.status, 2);

  // Directory spoof for package-activation.json MUST be rejected
  const spoofClient = path.join(f.home, 'spoof-client');
  const spoofRule = path.join(spoofClient, 'rules', 'a.md');
  fs.mkdirSync(path.join(spoofClient, 'package-activation.json'), { recursive: true });
  fs.mkdirSync(path.dirname(spoofRule), { recursive: true });
  fs.writeFileSync(spoofRule, '# Spoof\n');
  fs.writeFileSync(cpInput, JSON.stringify({ scope: 'global', reason: 'dir spoof', paths: [spoofRule] }));
  const spoofRes = spawnSync(process.execPath, [cli, 'checkpoint', '--input', cpInput], {
    env: { ...f.env, QODER_HOME: spoofClient }, encoding: 'utf8', timeout: 20000,
  });
  assert.equal(spoofRes.status, 2);

  // Top-level rules/*.md only: reject nested rules/a/b.md and hidden rules/.md
  const nestedRule = path.join(cnClient, 'rules', 'a', 'b.md');
  const dotMdRule = path.join(cnClient, 'rules', '.md');
  fs.mkdirSync(path.dirname(nestedRule), { recursive: true });
  fs.writeFileSync(nestedRule, '# Nested\n');
  fs.writeFileSync(dotMdRule, '# Hidden\n');
  for (const forbidden of [nestedRule, dotMdRule]) {
    fs.writeFileSync(cpInput, JSON.stringify({ scope: 'global', reason: 'bad rule path', paths: [forbidden] }));
    f.run([cnCli, 'checkpoint', '--input', cpInput], undefined, 2);
  }

  // Case-duplicate paths on win32 MUST be rejected
  if (process.platform === 'win32') {
    const caseRule = path.join(cnClient, 'rules', 'case.md');
    const upperRule = path.join(cnClient, 'rules', 'CASE.md');
    fs.writeFileSync(caseRule, '# Case test\n');
    fs.writeFileSync(cpInput, JSON.stringify({ scope: 'global', reason: 'case dup', paths: [caseRule, upperRule] }));
    f.run([cnCli, 'checkpoint', '--input', cpInput], undefined, 2);
  }
});

test('adversarial regressions: surface-audit --client real scripts, missing root, subdir.md quota and symlink fail-closed', t => {
  const f = fixture(t);
  const { client: cnClient, entry: cnCli } = installSide(f.home, '.qoder-cn', 'skills-library');

  // Missing --root MUST fail closed
  f.run([cnCli, 'surface-audit', '--client', '--root', path.join(f.home, 'does-not-exist')], undefined, 2);

  // Real scripts + subdir.md/ inside rules/ must not consume 16-file quota or cause danglingScripts false positives
  fs.writeFileSync(path.join(cnClient, 'AGENTS.md'), '# Agents\nUse demo-skill. Run node scripts/real-tool.cjs.\n');
  fs.mkdirSync(path.join(cnClient, 'rules', 'subdir.md'), { recursive: true });
  for (let i = 1; i <= 16; i++) {
    fs.writeFileSync(path.join(cnClient, 'rules', `r${String(i).padStart(2, '0')}.md`), `# Rule ${i}\n`);
  }
  fs.mkdirSync(path.join(cnClient, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(cnClient, 'scripts', 'real-tool.cjs'), 'console.log("ok");\n');
  fs.mkdirSync(path.join(cnClient, 'skills', 'demo-skill', 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(cnClient, 'skills', 'demo-skill', 'SKILL.md'),
    '---\nname: demo-skill\ndescription: Demo.\n---\nRun node skills/demo-skill/scripts/local-tool.cjs\n');
  fs.writeFileSync(path.join(cnClient, 'skills', 'demo-skill', 'scripts', 'local-tool.cjs'), 'console.log("ok");\n');

  const okAudit = f.run([cnCli, 'surface-audit', '--client']);
  assert.equal(okAudit.ok, true, JSON.stringify(okAudit.errors));
  assert.deepEqual(okAudit.danglingScripts, []);
  assert.equal(okAudit.snapshot.truncated.rules, 0);

  // Truly missing script MUST still be flagged as dangling
  fs.appendFileSync(path.join(cnClient, 'AGENTS.md'), '\nRun node scripts/truly-missing.cjs\n');
  const danglingAudit = f.run([cnCli, 'surface-audit', '--client']);
  assert.equal(danglingAudit.ok, false);
  assert.ok(danglingAudit.danglingScripts.some(d => d.ref === 'scripts/truly-missing.cjs'));

  // Empty symlink records/ dir and dangling control.json symlink MUST fail closed
  const emptyTarget = path.join(f.home, 'empty-records-target');
  fs.mkdirSync(emptyTarget, { recursive: true });
  const evoDir = path.join(cnClient, 'evolution');
  fs.mkdirSync(evoDir, { recursive: true });
  fs.symlinkSync(emptyTarget, path.join(evoDir, 'records'), process.platform === 'win32' ? 'junction' : 'dir');
  f.run([cnCli, 'library-index'], undefined, 2);
  f.run([cnCli, 'compare'], trial('t1'), 2);
  fs.rmSync(path.join(evoDir, 'records'), { recursive: true, force: true });

  const deadTarget = path.join(f.home, 'dead-control-target');
  fs.mkdirSync(deadTarget, { recursive: true });
  const deadLink = path.join(evoDir, 'control.json');
  fs.symlinkSync(deadTarget, deadLink, process.platform === 'win32' ? 'junction' : 'dir');
  fs.rmSync(deadTarget, { recursive: true, force: true });
  f.run([cnCli, 'reflect'], {
    version: 1, scope: 'repo', cue: 'c', suite: 's', task: 't', adoptedLabel: 'a',
    edits: [{ component: 'skill', candidates: ['a'], change: 'c', observed: 'o', verdict: 'helped' }],
  }, 2);
  f.run([cnCli, 'compare'], trial('t1'), 2);
});

test('adversarial regressions: library-index cross-domain cutoff, future retraction isolation, same-task leakage and sanitized stdin errors', t => {
  const f = fixture(t);
  const { client: cnClient, entry: cnCli } = installSide(f.home, '.qoder-cn', 'skills-library');

  const r1 = f.record(observed(trial('t1')), 0, cnCli);
  // Out-of-domain task t2 happens chronologically AFTER t1 and BEFORE t3/t4
  const r2 = f.record({
    type: 'observation', topic: 'other-domain', scope: 'other-scope', summary: 'cross-domain marker',
    explicit: false, verified: true, evidence: { task_id: 't2', source: 'local-validation', detail: 'ok' },
  }, 0, cnCli);
  const t3Trial = trial('t3');
  t3Trial.candidates[0].id = 'fix2';
  const r3 = f.record(observed(t3Trial), 0, cnCli);
  const r4 = f.record({ ...feedback('t4'), type: 'rejection', explicit: true, retract: r1.id }, 0, cnCli);

  // Pin deterministic ascending timestamps so ordering does not depend on sub-millisecond clock resolution
  const recDir = path.join(cnClient, 'evolution', 'records');
  const times = [
    [r1.id, '2026-12-01T00:00:00.000Z'],
    [r2.id, '2026-12-02T00:00:00.000Z'],
    [r3.id, '2026-12-03T00:00:00.000Z'],
    [r4.id, '2026-12-04T00:00:00.000Z'],
  ];
  for (const [id, ts] of times) {
    const file = path.join(recDir, id + '.json');
    const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
    obj.created_at = ts;
    fs.writeFileSync(file, JSON.stringify(obj));
  }

  // At t2 (out-of-domain), neither future same-domain t3 nor future retraction t4 may leak backward
  const atT2 = f.run([cnCli, 'library-index', '--scope', 'repo', '--domain', 'routing', '--current-task', 't2']);
  assert.equal(atT2.activeCount, 1);
  assert.equal(atT2.suspendedCount, 0);
  assert.equal(atT2.activeEntries[0].task, 't1');
  assert.ok(atT2.excludedFutureTasks.includes('t3'));

  // At present (no cutoff), r4 retracts r1 while r3 stays active
  const atNow = f.run([cnCli, 'library-index', '--scope', 'repo', '--domain', 'routing']);
  assert.equal(atNow.activeCount, 1);
  assert.equal(atNow.suspendedCount, 1);
  assert.equal(atNow.suspendedEntries[0].task, 't1');
  assert.equal(atNow.activeEntries[0].task, 't3');

  // Same-task multi-entry leakage MUST be caught (first entry leaked, second entry clean)
  const harness = require(harnessCore);
  assert.throws(() => harness.buildLibraryIndex({
    version: 1, domain: 'routing',
    entries: [
      { task: 't-same', id: 'op1', adoptedLabel: 'c1', component: 'skill', cue: 'leak', lesson: 'saw "pass_rate": 0.99', evidence: 'ev1', confidence: 'high' },
      { task: 't-same', id: 'op2', adoptedLabel: 'c2', component: 'skill', cue: 'clean', lesson: 'normal lesson', evidence: 'ev2', confidence: 'high' },
    ],
  }), /library-leakage-detected/);

  // Malformed JSON stdin with secret text MUST return invalid-input without echoing secret
  const secretToken = 'SUPER_SECRET_LEAK_TOKEN_999';
  const badJson = `{"secret": "${secretToken}", broken`;
  for (const sub of ['reflect', 'blind-select', 'recursion', 'surface-audit']) {
    const stderr = f.run([cnCli, sub], badJson, 2);
    assert.match(stderr, /invalid-input/);
    assert.ok(!stderr.includes(secretToken), `${sub} echoed secret in SyntaxError stderr`);
  }
});

test('adversarial regressions: evolution-candidates duplicate-key/empty/symlink captureHealth and cheapest lever hints', t => {
  const f = fixture(t, '.qoder-cn');
  const client = path.join(f.home, '.qoder-cn');
  const nowIso = new Date(Date.now() - 3600000).toISOString();

  fs.mkdirSync(path.join(client, 'evolution', 'records'), { recursive: true });
  fs.mkdirSync(path.join(client, 'tmp', 'evolution-capture'), { recursive: true });
  fs.writeFileSync(path.join(client, 'evolution', 'inbox.jsonl'),
    JSON.stringify({ schema: 1, kind: 'repeated-failure', family: 'problem', topic: 'repeated-failure:flaky-step', carriers: ['skill', 'hook', 'memory'], source: 'stop-hook', excerpt: 'step failed twice', evidence: { occurrences: 2 }, at: nowIso, session: 's1', task: 'd1' }) + '\n');
  fs.writeFileSync(path.join(client, 'evolution', 'records', 'gap.json'), JSON.stringify({
    topic: 'missing-cli-helper', scope: 'global', type: 'capability-gap', created_at: nowIso, verified: false,
    evidence: { task_id: 't1', session_id: 's1', source: 'user' },
  }));

  // Duplicate key control.json MUST be rejected as control-invalid without mutation
  const controlPath = path.join(client, 'evolution', 'control.json');
  const dupRaw = '{"enabled":false,"enabled":true}';
  fs.writeFileSync(controlPath, dupRaw);
  const dupRes = f.run([scanner, '--days', '30', '--json']);
  assert.equal(dupRes.captureHealth.ok, false);
  assert.equal(dupRes.captureHealth.status, 'control-invalid');
  assert.equal(dupRes.captureHealth.control.valid, false);
  assert.equal(fs.readFileSync(controlPath, 'utf8'), dupRaw);

  // Cheapest lever hints: repeated-failure -> skill, record capability-gap -> script
  const repCand = dupRes.candidates.find(c => c.id === 'inbox:repeated-failure:flaky-step');
  const gapRec = dupRes.candidates.find(c => c.id === 'record:missing-cli-helper');
  assert.equal(repCand.dimension, 'INV');
  assert.match(repCand.leverHint, /^skill \(order: skill > script > hook > always-on-rules\)$/);
  assert.equal(gapRec.dimension, 'INV');
  assert.match(gapRec.leverHint, /^script \(order: skill > script > hook > always-on-rules\)$/);

  // Empty heartbeat.log MUST report heartbeat-empty (distinct from missing)
  fs.writeFileSync(controlPath, '{"enabled":true}\n');
  const hbPath = path.join(client, 'tmp', 'evolution-capture', 'heartbeat.log');
  fs.writeFileSync(hbPath, '');
  const emptyHb = f.run([scanner, '--days', '30', '--json']);
  assert.equal(emptyHb.captureHealth.ok, false);
  assert.equal(emptyHb.captureHealth.status, 'heartbeat-empty');
  assert.equal(emptyHb.captureHealth.heartbeat.status, 'empty');

  // Symlink parent dir for heartbeat.log MUST report heartbeat-invalid
  fs.rmSync(path.join(client, 'tmp', 'evolution-capture'), { recursive: true, force: true });
  const fakeHbDir = path.join(f.home, 'fake-hb-dir');
  fs.mkdirSync(fakeHbDir, { recursive: true });
  fs.writeFileSync(path.join(fakeHbDir, 'heartbeat.log'), `${nowIso} CAPTURE written=1\n`);
  fs.symlinkSync(fakeHbDir, path.join(client, 'tmp', 'evolution-capture'), process.platform === 'win32' ? 'junction' : 'dir');
  const symHb = f.run([scanner, '--days', '30', '--json']);
  assert.equal(symHb.captureHealth.ok, false);
  assert.equal(symHb.captureHealth.status, 'heartbeat-invalid');
  assert.equal(symHb.captureHealth.heartbeat.status, 'invalid');

  // Dangling symlink control.json MUST report control-invalid
  fs.rmSync(controlPath, { force: true });
  const deadTarget = path.join(f.home, 'dead-ctrl');
  fs.mkdirSync(deadTarget, { recursive: true });
  fs.symlinkSync(deadTarget, controlPath, process.platform === 'win32' ? 'junction' : 'dir');
  fs.rmSync(deadTarget, { recursive: true, force: true });
  const symCtrl = f.run([scanner, '--days', '30', '--json']);
  assert.equal(symCtrl.captureHealth.ok, false);
  assert.equal(symCtrl.captureHealth.status, 'control-invalid');
  assert.equal(symCtrl.captureHealth.control.valid, false);
});
