'use strict';
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const cli = path.resolve(__dirname, '../skills/self-evolution/scripts/evolution.js');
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
  function run(args, input, expected = 0) {
    const result = spawnSync(process.execPath, args, { env, cwd: home, encoding: 'utf8', input: json(input), timeout: 20000 });
    assert.equal(result.status, expected, String(result.error || result.stderr || result.stdout));
    if (expected) {
      assert.equal(result.stdout, '');
      return result.stderr;
    }
    return JSON.parse(result.stdout);
  }
  function record(value, expected, command = cli) {
    const file = path.join(home, 'input.json');
    fs.writeFileSync(file, json(value));
    return run([command, 'record', '--input', file], undefined, expected);
  }
  const compare = (trial, expected) => run([cli, 'compare'], trial, expected);
  const scan = () => run([scanner, '--json']).candidates.find(row => row.title === 'routing');
  return { home, journal, run, record, compare, scan, env };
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
