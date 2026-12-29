'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const repo = path.resolve(__dirname, '..');
const script = path.join(repo, 'skills/electron-app-stuck-spinner-triage/references/electron-asar-code-forensics/scripts/asar-peek.cjs');

function fixture(t, body = 'function probe(value){return value}\nMARK\n') {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'asar-peek-cli-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'bundle.asar');
  fs.writeFileSync(file, body, 'utf8');
  return file;
}

function run(args) {
  return spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8',
    timeout: 15000,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
    shell: false,
  });
}

function execArgs(file, call = 'probe()') {
  return ['exec', file, '--name', 'probe', '--as', 'probe', '--call', call];
}

function gitForWindowsUtilityPath() {
  if (process.platform !== 'win32') return process.env.PATH;

  const pathEntries = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const entry of pathEntries) {
    if (path.basename(entry).toLowerCase() !== 'cmd' || !fs.existsSync(path.join(entry, 'git.exe'))) continue;
    const root = path.resolve(entry, '..');
    const bashDirectory = path.join(root, 'bin');
    const grepDirectory = path.join(root, 'usr', 'bin');
    if (fs.existsSync(path.join(bashDirectory, 'bash.exe')) && fs.existsSync(path.join(grepDirectory, 'grep.exe'))) {
      return [bashDirectory, grepDirectory, process.env.PATH].filter(Boolean).join(path.delimiter);
    }
  }
  return process.env.PATH;
}

test('asar-peek selftest bounds high-frequency results and removes its temporary fixture', () => {
  const result = spawnSync(process.execPath, [script, '--selftest'], {
    encoding: 'utf8',
    timeout: 60000,
    env: { ...process.env, PATH: gitForWindowsUtilityPath() },
  });

  assert.equal(result.error, undefined, result.error && result.error.message);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /PASS  high-frequency literal counts all hits while --max 1 retains one context/);
  const counts = result.stdout.match(/SELFTEST pass=(\d+) fail=(\d+) no-run=(\d+)/);
  assert.ok(counts, result.stdout);
  const passLines = result.stdout.split(/\r?\n/).filter((line) => line.startsWith('PASS  '));
  const noRunLines = result.stdout.split(/\r?\n/).filter((line) => line.startsWith('NO-RUN  '));
  const msysOnlyCase = 'grep driven without a shell exits 2 -- counted as NOT RUN, never as zero hits';
  assert.equal(Number(counts[1]), passLines.length, result.stdout);
  assert.equal(new Set(passLines).size, passLines.length, 'selftest labels should be unique');
  assert.equal(Number(counts[2]), 0, result.stdout);
  const expectedNoRun = process.platform === 'win32' ? 0 : 1;
  assert.equal(Number(counts[3]), expectedNoRun, result.stdout);
  assert.equal(noRunLines.length, expectedNoRun, result.stdout);
  assert.doesNotMatch(result.stdout, /^FAIL  /m);
  for (const label of [
    'find counts every occurrence incl. same-line repeats (3)',
    'high-frequency literal counts all hits while --max 1 retains one context',
    'find rejects invalid --max instead of removing its output bound',
    'find rejects invalid or excessive context windows',
    'find rejects excessive retained result counts',
    'absent literal exits 1 -- the judge can fail',
    'find searches UTF-8 Chinese and single/double escaped JS forms with readable context',
    'grep -c counts LINES(2) != grep -o counts OCCURRENCES(3)',
    'fixed-width grep context: exit 1 (真无匹配) not 2, and 0 lines',
    msysOnlyCase,
    'fn --name yields a runnable function (pick x=1 q=2)',
    'fn grabs arrow body (mk(1)=2)',
    'nested braces close only at the OUTER function end (no early slice)',
    'fn from mid-body offset is UNBALANCED, not silent garbage',
    'exec runs shipped code and prints RESULT',
    'exec reports the shipped throw as EVIDENCE (exit 0, THREW=BOOMED1)',
    'exec --must-pass turns that throw red (assertion is wired)',
    'exec --must-throw turns a clean return red (both directions bite)',
    'missing dep shows as THREW at call time, not a silent pass',
    'same call passes once the dep is supplied (deps-file wires up)',
    'repeated --deps-file joins safely; a glued deps file is caught as COMPILE=ERR',
    'printable strips NUL and keeps newline markers',
    'find --out writes full windows and keeps stdout short',
    'find --out writes decoded Unicode context as UTF-8',
  ]) {
    if (label === msysOnlyCase && process.platform !== 'win32') {
      assert.ok(noRunLines.includes('NO-RUN  ' + label), 'expected platform-scoped NO-RUN for ' + label);
    } else {
      assert.ok(passLines.includes('PASS  ' + label), 'missing selftest coverage ' + label);
    }
  }

  const scratch = result.stdout.match(/^scratch=(.+) removed=true$/m);
  assert.ok(scratch, result.stdout);
  assert.equal(fs.existsSync(scratch[1]), false, 'selftest scratch directory should be gone');
});

test('exec uses a dedicated child for source, dependencies and call evaluation', (t) => {
  const file = fixture(t, 'function probe(){return {dependency,call:{pid:process.pid,ppid:process.ppid},execArgv:process.execArgv}}\n');
  const deps = path.join(path.dirname(file), 'deps.js');
  fs.writeFileSync(deps, 'const dependency={pid:process.pid,ppid:process.ppid};\n', 'utf8');
  const result = run([...execArgs(file), '--deps-file', deps, '--must-pass']);
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const match = result.stdout.match(/^RESULT=(.+)$/m);
  assert.ok(match, result.stdout);
  const value = JSON.parse(match[1]);
  assert.ok(value.execArgv.includes('--max-old-space-size=128'), JSON.stringify(value.execArgv));
  for (const execution of [value.dependency, value.call]) {
    assert.notEqual(execution.pid, result.pid, 'source ran in the CLI process');
    assert.equal(execution.ppid, result.pid, 'worker should be a direct child of the CLI');
  }
});

test('exec retains local pure-function calls, repeated dependencies and argument bytes', (t) => {
  const file = fixture(t, 'function probe(value){return {value,total:base+increment(2)}}\n');
  const depsA = path.join(path.dirname(file), 'base.js');
  const depsB = path.join(path.dirname(file), 'increment.js');
  fs.writeFileSync(depsA, '// ' + 'long local dependency '.repeat(3000) + '\nconst base=3;', 'utf8');
  fs.writeFileSync(depsB, 'function increment(value){return value+1}', 'utf8');
  const input = '$(no-shell); & | `literal` "quotes" \\path';
  const result = run([...execArgs(file, 'probe(' + JSON.stringify(input) + ')'),
    '--deps-file', depsA, '--deps-file', depsB, '--must-pass']);
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.ok(result.stdout.includes('RESULT=' + JSON.stringify({ value: input, total: 6 })), result.stdout);
});

test('fn and exec reject invalid offsets before scanning', (t) => {
  const file = fixture(t, 'function probe(){return 1}\n');
  const invalidOffsets = ['-1', '-Infinity', 'Infinity', 'NaN', '1.5', String(fs.statSync(file).size), '9007199254740992'];

  for (const command of ['fn', 'exec']) {
    for (const offset of invalidOffsets) {
      const args = command === 'fn'
        ? ['fn', file, '--offset', offset]
        : ['exec', file, '--offset', offset, '--as', 'probe', '--call', 'probe()'];
      const result = run(args);
      assert.equal(result.error, undefined, result.error && result.error.message);
      assert.equal(result.status, 2, result.stdout + result.stderr);
      assert.match(result.stdout, /ERROR --offset must be a non-negative safe integer smaller than the source size/);
      assert.doesNotMatch(result.stdout, /UNBALANCED|COMPILE=OK|RESULT=|THREW=/);
    }
  }

  const validFn = run(['fn', file, '--offset', '0']);
  assert.equal(validFn.status, 0, validFn.stdout + validFn.stderr);
  const validExec = run(['exec', file, '--offset', '0', '--as', 'probe', '--call', 'probe()', '--must-pass']);
  assert.equal(validExec.status, 0, validExec.stdout + validExec.stderr);
  assert.match(validExec.stdout, /RESULT=1/);
});

test('fn and exec preserve UTF-8 literals while offsets remain byte-based', (t) => {
  const file = fixture(t, 'function probe(value){return value === "登录成功"}\n');
  const extracted = path.join(path.dirname(file), 'extracted.js');
  const fnResult = run(['fn', file, '--name', 'probe', '--out', extracted]);
  assert.equal(fnResult.status, 0, fnResult.stdout + fnResult.stderr);
  assert.ok(fs.readFileSync(extracted, 'utf8').includes('登录成功'));

  const execResult = run([...execArgs(file, 'probe("登录成功")'), '--must-pass']);
  assert.equal(execResult.status, 0, execResult.stdout + execResult.stderr);
  assert.match(execResult.stdout, /RESULT=true/);

  const deps = path.join(path.dirname(file), 'unicode-deps.js');
  fs.writeFileSync(deps, 'function describe(value){return "你好 "+value}\n', 'utf8');
  const depFile = fixture(t, 'function probe(value){return describe(value)}\n');
  const depPath = path.join(path.dirname(depFile), 'unicode-deps.js');
  fs.writeFileSync(depPath, fs.readFileSync(deps));
  const depResult = run([...execArgs(depFile, 'probe("世界")'), '--deps-file', depPath, '--must-pass']);
  assert.equal(depResult.status, 0, depResult.stdout + depResult.stderr);
  assert.ok(depResult.stdout.includes('RESULT=".. .."'), depResult.stdout);
});

test('result serialization failures stay distinct from application throws', (t) => {
  const cases = [
    ['BigInt', 'function probe(){return 1n}\n'],
    ['cyclic value', 'function probe(){const value={};value.self=value;return value}\n'],
    ['throwing toJSON', 'function probe(){return {toJSON(){throw new Error("ENCODE_BANG")}}}\n'],
  ];

  for (const [label, body] of cases) {
    const file = fixture(t, body);
    const result = run([...execArgs(file), '--must-throw']);
    assert.equal(result.error, undefined, result.error && result.error.message);
    assert.equal(result.status, 1, label + ': ' + result.stdout + result.stderr);
    assert.match(result.stdout, /^RESULT_ENCODING=ERROR /m, label + ': ' + result.stdout);
    assert.doesNotMatch(result.stdout, /^THREW=/m, label + ': serialization was reported as a function throw');
    assert.doesNotMatch(result.stdout, /ASSERTION FAILED: expected a throw/);
  }
});

test('find rejects an oversized input before loading it', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'asar-peek-size-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'oversized.asar');
  fs.writeFileSync(file, '');
  fs.truncateSync(file, 128 * 1024 * 1024 + 1);

  const result = run(['find', file, 'MARK']);
  assert.equal(result.error, undefined, result.error && result.error.message);
  assert.equal(result.status, 2, result.stdout + result.stderr);
  assert.match(result.stdout, /ERROR input read failed: input exceeds the 128 MiB read limit/);
  assert.doesNotMatch(result.stdout, /hits=|printed=/);
});

for (const execution of ['call', 'dependency']) {
  test('exec bounds a non-terminating ' + execution + ' with its own timeout', (t) => {
    const file = fixture(t, execution === 'call' ? 'function probe(){while(true){}}\n' : undefined);
    const args = execArgs(file);
    if (execution === 'dependency') {
      const deps = path.join(path.dirname(file), 'loop.js');
      fs.writeFileSync(deps, 'while(true){}', 'utf8');
      args.push('--deps-file', deps);
    }
    const result = run(args);
    assert.equal(result.error, undefined, 'the outer test timeout should remain unused');
    assert.equal(result.status, 1);
    assert.match(result.stdout, /EXEC=ERROR timeout after 5000 ms/);
    assert.doesNotMatch(result.stdout, /COMPILE=OK|^RESULT=|^THREW=/m);
  });
}

for (const stream of ['stdout', 'stderr']) {
  test('exec rejects excess worker ' + stream + ' output', (t) => {
    const file = fixture(t, 'function probe(){for(let i=0;i<2048;i++){process.' + stream + '.write("x".repeat(1024))}return 1}\n');
    const result = run(execArgs(file));
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /EXEC=ERROR output limit exceeded/);
    assert.doesNotMatch(result.stdout, /COMPILE=OK|^RESULT=|^THREW=/m);
    assert.ok(result.stdout.length < 2000, 'truncated worker output should stay out of the CLI report');
  });
}

test('exec also caps the structured result stream', (t) => {
  const file = fixture(t, 'function probe(){return "x".repeat(2*1024*1024)}\n');
  const result = run(execArgs(file));
  assert.equal(result.error, undefined);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /EXEC=ERROR output limit exceeded/);
  assert.doesNotMatch(result.stdout, /COMPILE=OK|^RESULT=|^THREW=/m);
});

for (const expression of ['process.exit(0)', 'process.exit(7)', 'process.kill(process.pid,"SIGKILL")']) {
  test('exec reports incomplete worker execution for ' + expression, (t) => {
    const file = fixture(t, 'function probe(){' + expression + '}\n');
    const result = run(execArgs(file));
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /EXEC=ERROR/);
    assert.doesNotMatch(result.stdout, /COMPILE=OK|^RESULT=|^THREW=/m);
  });
}

for (const [name, limit] of [['max', 100], ['ctx', 4096]]) {
  for (const value of ['NaN', 'Infinity', '-1', '1.5', '9007199254740992', String(limit + 1), '', ' ']) {
    test('find rejects --' + name + ' ' + JSON.stringify(value), (t) => {
      const file = fixture(t);
      const result = run(['find', file, 'MARK', '--' + name, value]);
      assert.equal(result.error, undefined);
      assert.equal(result.status, 2, result.stdout + result.stderr);
      assert.match(result.stdout, new RegExp('ERROR --' + name + ' must be a non-negative safe integer <= ' + limit));
      assert.doesNotMatch(result.stdout, /hits=|printed=/);
    });
  }
  test('find rejects a missing --' + name + ' value', (t) => {
    const file = fixture(t);
    const result = run(['find', file, 'MARK', '--' + name]);
    assert.equal(result.error, undefined);
    assert.equal(result.status, 2, result.stdout + result.stderr);
  });
}

test('find accepts inclusive hard limits and zero context or retained results', (t) => {
  const file = fixture(t, 'MARK;MARK;MARK');
  const bounded = run(['find', file, 'MARK', '--ctx', '4096', '--max', '100']);
  assert.equal(bounded.error, undefined);
  assert.equal(bounded.status, 0, bounded.stdout + bounded.stderr);
  assert.match(bounded.stdout, /printed=3 of 3/);
  const zero = run(['find', file, 'MARK', '--ctx', '0', '--max', '0']);
  assert.equal(zero.error, undefined);
  assert.equal(zero.status, 0, zero.stdout + zero.stderr);
  assert.match(zero.stdout, /hits=3/);
  assert.match(zero.stdout, /printed=0 of 3/);
  assert.doesNotMatch(zero.stdout, /^--- offset /m);
});

test('exec help and skill documents state the inherited authority and resource boundaries', () => {
  const result = run(['--help']);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /trusted.*source/i);
  assert.match(result.stdout, /same user permissions/i);
  assert.match(result.stdout, /5000 ms/);
  assert.match(result.stdout, /1048576 bytes/);
  assert.match(result.stdout, /V8 old-space.*128 MiB/);
  assert.match(result.stdout, /Input limit: 128 MiB per command/);
  assert.doesNotMatch(result.stdout, /read-only forensics/);
  const skillFiles = [
    path.join(repo, 'skills/electron-app-stuck-spinner-triage/SKILL.md'),
    path.join(repo, 'skills/electron-app-stuck-spinner-triage/references/electron-asar-code-forensics/SKILL.md'),
  ];
  for (const file of skillFiles) {
    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, /子进程/);
    assert.match(text, /用户权限/);
    assert.match(text, /环境/);
    assert.match(text, /可信/);
    assert.match(text, /5000/);
    assert.match(text, /V8 old-space/);
    assert.doesNotMatch(text, /不注入凭据也不联网/);
  }
});
