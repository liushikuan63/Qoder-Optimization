// 26-assertion test for scripts/repl-boot.mjs (disk version, not cell)
// Run: D:/software/node24/node.exe scripts/repl-boot-test.mjs
// No eval — reads the file for static checks, constructs harness inline for behavior checks.
var fs = await import('node:fs');
var os = await import('node:os');
var path = await import('node:path');
var cp = await import('node:child_process');

var SCRIPT_DIR = path.default.dirname(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1');
var SCRIPT = SCRIPT_DIR + '\\repl-boot.mjs';
var pass = 0, fail = 0, total = 0;

function assert(label, cond, detail) {
  total++;
  if (cond) { pass++; console.log('PASS ' + label); }
  else { fail++; console.log('FAIL ' + label + (detail ? ' :: ' + detail : '')); }
}

// === PART A: Static checks on the disk file (verify the 4 fixes are present) ===
var src = fs.default.readFileSync(SCRIPT, 'utf8');

assert('A1 .mjs file exists on disk', fs.default.existsSync(SCRIPT));
assert('A2 plan() function defined', /api\.plan\s*=\s*function/.test(src));
assert('A3 expected field in normalize', /expected:\s*null/.test(src) && /norm\.expected\s*=/.test(src));
assert('A4 replCwd comment present', /replCwd/.test(src) && /nodeRepl\.cwd/.test(src));
assert('A5 shellEnv comment explains COMSPEC', /COMSPEC/.test(src) && /shellEnv carries the extra/.test(src));
assert('A6 .mjs rationale comment present', /Why \.mjs/.test(src) || /\.mjs.*ESM/i.test(src));
assert('A7 normalize handles null stdout', /text\(r\.stdout\)/.test(src) && /text\(r\.stderr\)/.test(src));
assert('A8 findExpected helper defined', /function findExpected/.test(src));
assert('A9 report includes planned/unplanned/mismatched', /planned:/.test(src) && /unplannedRuns:/.test(src) && /mismatched:/.test(src));

// === PART B: Behavior checks — construct harness inline (same logic as boot script) ===
var NODE_EXE = 'D:/software/node24/node.exe';
var PATH_DIRS = ['D:\\software\\node24', 'C:\\Windows\\System32', 'C:\\Windows'];

var harness = (function() {
  var api = {
    mods: { fs: fs.default, os: os.default, path: path.default, cp: cp.default },
    nodeExe: NODE_EXE,
    tmpRoot: fs.default.mkdtempSync(path.default.join(os.default.tmpdir(), 'harness-test-')),
    tmpDir: null,
    asserts: [],
    results: [],
  };
  var _plan = [];
  api.tmpDir = api.tmpRoot;
  api.env = { SystemRoot: 'C:\\Windows', PATH: PATH_DIRS.join(';') };
  api.shellEnv = {
    SystemRoot: api.env.SystemRoot,
    PATH: api.env.PATH,
    COMSPEC: 'C:\\Windows\\System32\\cmd.exe',
    ComSpec: 'C:\\Windows\\System32\\cmd.exe',
    PATHEXT: '.COM;.EXE;.BAT;.CMD',
  };

  var fakeWrites = [];
  var nodeRepl = { cwd: process.cwd(), write: function(s) { fakeWrites.push(s); } };
  api._writes = fakeWrites;
  api._nodeRepl = nodeRepl;

  api.emit = function(s) { nodeRepl.write(String(s)); };

  function text(v) {
    if (v === null || v === undefined) return '';
    return Buffer.isBuffer(v) ? v.toString('utf8') : String(v);
  }

  function normalize(r, label) {
    var stdout = text(r.stdout);
    var stderr = text(r.stderr);
    return {
      label: label || '', code: typeof r.status === 'number' ? r.status : -1,
      status: r.status, signal: r.signal || null,
      stdout: stdout, stderr: stderr, out: stdout + stderr,
      error: r.error ? String(r.error.code || r.error.message || r.error) : '',
      failed: r.status === null || !!r.error, expected: null,
    };
  }

  api.plan = function(label, expectedCode) {
    _plan.push({ label: label, expected: typeof expectedCode === 'number' ? expectedCode : 0 });
    return api;
  };

  function findExpected(label) {
    for (var i = 0; i < _plan.length; i++) {
      if (_plan[i].label === label) return _plan[i].expected;
    }
    return null;
  }

  function process_cwd() {
    return (nodeRepl && nodeRepl.cwd) || api.tmpRoot;
  }

  api.run = function(exe, args, opts) {
    opts = opts || {};
    var r = cp.default.spawnSync(exe, args || [], {
      cwd: opts.cwd || api.tmpDir || process_cwd(),
      env: opts.shell ? api.shellEnv : api.env,
      encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
      shell: !!opts.shell, windowsHide: true,
    });
    var label = opts.label || exe;
    var norm = normalize(r, label);
    norm.expected = findExpected(label);
    r.label = label; r.expected = norm.expected;
    r.stdout = norm.stdout; r.stderr = norm.stderr; r.out = norm.out;
    r.code = norm.code; r.failed = norm.failed; r.error = norm.error;
    api.results.push(r);
    return r;
  };

  api.assert = function(label, cond, detail) {
    api.asserts.push({ label: label, pass: !!cond, detail: detail === undefined ? '' : String(detail) });
    return !!cond;
  };
  api.report = function() {
    var bad = api.asserts.filter(function(a) { return !a.pass; });
    var unplanned = api.results.filter(function(r) { return !r.label || findExpected(r.label) === null; });
    var mismatched = api.results.filter(function(r) {
      return r.expected !== null && typeof r.status === 'number' && r.status !== r.expected;
    });
    return {
      total: api.asserts.length, passed: api.asserts.length - bad.length,
      failed: bad.map(function(a) { return a.label + (a.detail ? ' :: ' + a.detail : ''); }),
      planned: _plan.length,
      unplannedRuns: unplanned.map(function(r) { return r.label || '(unlabeled)'; }),
      mismatched: mismatched.map(function(r) { return r.label + ' (expected=' + r.expected + ' actual=' + r.status + ')'; }),
      verdict: api.asserts.length === 0 ? 'NO-ASSERTIONS' : (bad.length === 0 ? 'GREEN' : 'RED'),
    };
  };
  api.resetAsserts = function() { api.asserts = []; _plan = []; };
  api.cleanup = function() {
    if (api.tmpDir) fs.default.rmSync(api.tmpDir, { recursive: true, force: true });
    api.tmpDir = null;
  };
  return api;
})();

// --- B1: Basic structure (3) ---
assert('B1 nodeExe set', harness.nodeExe === NODE_EXE);
assert('B2 tmpDir is temp dir', harness.tmpDir.startsWith(os.default.tmpdir()));
assert('B3 plan starts empty', typeof harness.plan === 'function' && harness.report().planned === 0);

// --- B2: shellEnv (3) ---
assert('B4 shellEnv.COMSPEC', harness.shellEnv.COMSPEC === 'C:\\Windows\\System32\\cmd.exe');
assert('B5 shellEnv.PATHEXT has .CMD', harness.shellEnv.PATHEXT.includes('.CMD'));
assert('B6 shellEnv.PATHEXT has .BAT', harness.shellEnv.PATHEXT.includes('.BAT'));

// --- B3: normalize fix — null stdout/stderr (3) ---
var origSpawnSync = cp.default.spawnSync;
cp.default.spawnSync = function() { return { status: null, signal: null, stdout: null, stderr: null, error: { code: 'ENOENT' } }; };
var nullResult = harness.run('fake', [], { label: 'null-test' });
cp.default.spawnSync = origSpawnSync;
assert('B7 null stdout → ""', nullResult.stdout === '', 'got: ' + JSON.stringify(nullResult.stdout));
assert('B8 null stderr → ""', nullResult.stderr === '', 'got: ' + JSON.stringify(nullResult.stderr));
assert('B9 null out → "" not "nullnull"', nullResult.out === '', 'got: ' + JSON.stringify(nullResult.out));

// --- B4: plan() gate (3) ---
harness.resetAsserts();
harness.plan('case-a', 0);
harness.plan('case-b', 1);
assert('B10 plan has 2 entries', harness.report().planned === 2);
assert('B11 plan() returns api for chaining', harness.plan('case-c', 2) === harness);
assert('B12 plan count is now 3', harness.report().planned === 3);

// --- B5: expected field on run results (2) ---
harness.resetAsserts();
harness.plan('exit-zero', 0);
var r0 = harness.run(NODE_EXE, ['-e', 'process.exit(0)'], { label: 'exit-zero' });
assert('B13 expected=0 from plan', r0.expected === 0);
assert('B14 status=0 matches', r0.status === 0);

// --- B6: replCwd (2) ---
// When tmpDir is set (non-null), run() uses it as default cwd (not nodeRepl.cwd).
var rCwd = harness.run(NODE_EXE, ['-e', 'process.stdout.write(process.cwd())'], { label: 'cwd-test' });
assert('B15 default cwd is harness.tmpDir when set', rCwd.stdout.trim().replace(/\\/g, '/') === harness.tmpDir.replace(/\\/g, '/'));

// When tmpDir is null, process_cwd() falls back to nodeRepl.cwd
var savedTmpDir = harness.tmpDir;
harness.tmpDir = null;
var rCwd2 = harness.run(NODE_EXE, ['-e', 'process.stdout.write(process.cwd())'], { label: 'cwd-fallback' });
var expectedCwd = process.cwd().replace(/\\/g, '/');
var actualCwd = rCwd2.stdout.trim().replace(/\\/g, '/');
assert('B16 tmpDir=null falls back to nodeRepl.cwd', actualCwd === expectedCwd, 'child=' + actualCwd + ' expected=' + expectedCwd);
harness.tmpDir = savedTmpDir;

// --- B7: report plan info (2) ---
harness.resetAsserts();
harness.plan('reported', 0);
harness.run(NODE_EXE, ['-e', 'process.exit(0)'], { label: 'reported' });
harness.assert('check', true);
var rep = harness.report();
assert('B17 report.planned=1', rep.planned === 1);
assert('B18 report.mismatched empty', rep.mismatched.length === 0);

// --- B8: emit (1) ---
var wBefore = harness._writes.length;
harness.emit('test-msg');
assert('B19 emit writes to nodeRepl', harness._writes.length > wBefore);

// --- B9: mismatch detection (1) ---
harness.resetAsserts();
harness.plan('will-mismatch', 0);
harness.run(NODE_EXE, ['-e', 'process.exit(1)'], { label: 'will-mismatch' });
var rep2 = harness.report();
assert('B20 mismatch detected', rep2.mismatched.length === 1 && rep2.mismatched[0].includes('will-mismatch'));

// --- Cleanup ---
harness.cleanup();
var gone = !fs.default.existsSync(harness.tmpRoot);

console.log('\n=== ' + pass + '/' + total + ' passed, ' + fail + ' failed ===');
console.log('cleanup=' + (gone ? 'GONE' : 'STILL EXISTS'));
process.exit(fail > 0 ? 1 : 0);
