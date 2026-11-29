'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');

// Run the actual Windows launcher against an inert native executable. The mock
// also shadows curl.exe, so an unexpected download branch cannot use the network.
test('Windows launcher preserves arguments and validates controlled native engines', {
  skip: process.platform !== 'win32' ? 'requires Windows cmd.exe and certutil' : false,
  timeout: 60000,
}, async t => {
  const systemRoot = process.env.SystemRoot || process.env.SYSTEMROOT || 'C:\\Windows';
  const compiler = ['Framework64', 'Framework'].map(dir => path.join(systemRoot, 'Microsoft.NET', dir, 'v4.0.30319', 'csc.exe')).find(file => fs.existsSync(file));
  if (!compiler) { t.skip('requires the Windows .NET Framework C# compiler for the inert native fixture'); return; }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'impeccable-windows-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  const systemBin = path.join(systemRoot, 'System32'), cmd = path.join(systemBin, 'cmd.exe');
  const nativeSource = path.join(root, 'engine.cs'), nativeExe = path.join(root, 'engine.exe');
  const runtimeEnv = { SystemRoot: systemRoot, WINDIR: systemRoot, COMSPEC: cmd, PATHEXT: '.COM;.EXE;.BAT;.CMD', PATH: systemBin };
  const compileTemp = path.join(root, 'compiler-temp'); fs.mkdirSync(compileTemp);
  fs.writeFileSync(nativeSource, `using System;
using System.IO;
using System.Text;
using System.Reflection;
using System.Web.Script.Serialization;
class ControlledEngine {
  static int Main(string[] args) {
    Console.OutputEncoding = new UTF8Encoding(false);
    string exe = Assembly.GetExecutingAssembly().Location;
    string dir = Path.GetDirectoryName(exe);
    var json = new JavaScriptSerializer();
    string record = json.Serialize(new { exe = exe, args = args, launcherProbe = Environment.GetEnvironmentVariable("IMPECCABLE_LAUNCHER_PROBE") });
    File.AppendAllText(Environment.GetEnvironmentVariable("QA_ENGINE_LOG"), record + "\\n", new UTF8Encoding(false));
    if (Path.GetFileName(exe).Equals("curl.exe", StringComparison.OrdinalIgnoreCase)) { Console.Error.WriteLine("QA_NETWORK_BLOCKED"); return 86; }
    string[] status = File.ReadAllLines(Path.Combine(dir, "engine-status.txt"));
    if (args.Length == 1 && args[0] == "engine-probe") {
      Console.Write(File.ReadAllText(Path.Combine(dir, "engine-probe.txt")));
      return int.Parse(status[0]);
    }
    Console.WriteLine("QA_ARGS=" + json.Serialize(args));
    return int.Parse(status[1]);
  }
}
`);
  const build = spawnSync(compiler, ['/nologo', '/target:exe', '/r:System.Web.Extensions.dll', `/out:${nativeExe}`, nativeSource], {
    encoding: 'utf8', windowsHide: true, timeout: 30000,
    env: { ...runtimeEnv, TEMP: compileTemp, TMP: compileTemp },
  });
  assert.equal(build.status, 0, String(build.error || '') + build.stdout + build.stderr);
  const binaryHash = createHash('sha256').update(fs.readFileSync(nativeExe)).digest('hex');
  let sequence = 0;
  function put(file, text) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
  function engine(file, { probe = 'impeccable-engine 0.1.25\n', probeExit = 0, runExit = 0 } = {}) {
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.copyFileSync(nativeExe, file);
    put(path.join(path.dirname(file), 'engine-probe.txt'), probe);
    put(path.join(path.dirname(file), 'engine-status.txt'), `${probeExit}\n${runExit}\n`);
  }
  function fixture() {
    const base = path.join(root, `case-${++sequence}`), scripts = path.join(base, 'launch & scripts');
    const home = path.join(base, 'home'), cache = path.join(base, 'cache'), temp = path.join(base, 'temp'), bin = path.join(base, 'path-bin');
    for (const dir of [scripts, home, cache, temp, bin]) fs.mkdirSync(dir, { recursive: true });
    const wrapper = path.join(scripts, 'impeccable.cmd'); fs.copyFileSync(path.join(__dirname, 'impeccable.cmd'), wrapper);
    put(path.join(scripts, 'VERSION'), '0.1.25\n');
    put(path.join(scripts, 'engine-checksums.txt'), '# no matching digest: downloads must be refused\n');
    engine(path.join(bin, 'curl.exe'));
    const env = { ...runtimeEnv, PATH: `${bin};${systemBin}`, HOME: home, USERPROFILE: home, TEMP: temp, TMP: temp, TMPDIR: temp,
      APPDATA: path.join(home, 'AppData/Roaming'), LOCALAPPDATA: path.join(home, 'AppData/Local'),
      IMPECCABLE_HOME: cache, QA_ENGINE_LOG: path.join(base, 'calls.jsonl'), PROCESSOR_ARCHITECTURE: 'AMD64' };
    return { base, scripts, home, cache, temp, bin, wrapper, env };
  }
  function invoke(f, args, { delayed = false, entry = f.wrapper } = {}) {
    // All values are fixture-owned or fixed assertions; keep cmd quoting explicit.
    for (const value of [entry, ...args]) assert.doesNotMatch(value, /["\r\n]/);
    const line = `"${entry}" ${args.map(arg => `"${arg}"`).join(' ')}`;
    const result = spawnSync(cmd, ['/d', delayed ? '/v:on' : '/v:off', '/s', '/c', `"${line}"`], {
      cwd: f.base, env: f.env, encoding: 'utf8', timeout: 10000, windowsHide: true, windowsVerbatimArguments: true,
    });
    assert.ifError(result.error);
    const calls = fs.existsSync(f.env.QA_ENGINE_LOG) ? fs.readFileSync(f.env.QA_ENGINE_LOG, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(JSON.parse) : [];
    assert.equal(calls.filter(call => path.basename(call.exe).toLowerCase() === 'curl.exe').length, 0, 'unexpected download path; local curl fixture blocked network access');
    assert.deepEqual(fs.readdirSync(f.temp), [], 'probe/hash scratch files must be cleaned');
    return { ...result, calls };
  }
  function received(result) {
    const line = result.stdout.split(/\r?\n/).find(value => value.startsWith('QA_ARGS='));
    assert.ok(line, result.stdout + result.stderr);
    return JSON.parse(line.slice('QA_ARGS='.length));
  }
  const payload = ['context', '--target', 'path with spaces/页面 & literal!bang!.html', 'a%20b', 'plain&value'];

  for (const delayed of [false, true]) await t.test(`trusted override preserves special characters with delayed expansion ${delayed ? 'on' : 'off'}`, () => {
    const f = fixture(), exe = path.join(f.base, 'trusted bin & ! literal', 'impeccable.exe');
    engine(exe, { runExit: 23 }); f.env.IMPECCABLE_BIN = exe;
    const result = invoke(f, payload, { delayed });
    assert.equal(result.status, 23, result.stdout + result.stderr);
    assert.deepEqual(received(result), payload); assert.equal(result.calls.length, 1);
  });

  await t.test('matching sibling engine is probed and receives original arguments', () => {
    const f = fixture(); engine(path.join(f.scripts, 'bin/windows-x64/impeccable.exe'));
    const result = invoke(f, payload); assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(received(result), payload); assert.deepEqual(result.calls.map(call => call.args[0]), ['engine-probe', 'context']);
  });

  for (const mode of [{ probe: 'impeccable-engine 0.1.24\n' }, { probeExit: 1 }]) await t.test(`sibling ${mode.probeExit ? 'nonzero probe' : 'wrong version'} falls back to a valid user engine`, () => {
    const f = fixture(); engine(path.join(f.scripts, 'bin/windows-x64/impeccable.exe'), mode);
    const userEngine = path.join(f.home, '.impeccable/bin/impeccable.exe'); engine(userEngine);
    const result = invoke(f, ['context']); assert.equal(result.status, 0, result.stderr);
    assert.equal(result.calls.length, 3); assert.equal(result.calls[2].exe, userEngine);
    assert.match(result.stderr, /reports engine .* but this skill pins 0\.1\.25/);
  });

  await t.test('probe version is read from the same exact engine handshake line', () => {
    const f = fixture(); engine(path.join(f.scripts, 'bin/windows-x64/impeccable.exe'), { probe: 'diagnostic ignored\nimpeccable-engine 0.1.25\n' });
    const result = invoke(f, ['context']); assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.calls.map(call => call.args[0]), ['engine-probe', 'context']);
  });

  for (const probe of ['impeccable-engine-garbage 0.1.25\n', 'impeccable-engine\n', 'impeccable-engine 0.1.25 trailing\n']) await t.test(`reject malformed handshake ${JSON.stringify(probe.trim())}`, () => {
    const f = fixture(); engine(path.join(f.home, '.impeccable/bin/impeccable.exe'), { probe });
    const result = invoke(f, ['context']); assert.equal(result.status, 127, result.stdout + result.stderr);
    assert.equal(result.calls.length, 1); assert.match(result.stderr, /no checksum/);
  });

  await t.test('legacy user CLI is rejected and a PATH executable can run', () => {
    const f = fixture(); engine(path.join(f.home, '.impeccable/bin/impeccable.exe'), { probe: 'Unknown command engine-probe\n', probeExit: 1 });
    const pathEngine = path.join(f.bin, 'impeccable.exe'); engine(pathEngine);
    const result = invoke(f, payload); assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(received(result), payload); assert.equal(result.calls.length, 3); assert.equal(result.calls[2].exe, pathEngine);
  });

  for (const extension of ['cmd', 'bat']) await t.test(`PATH .${extension} preserves percent escapes, punctuation and exit status`, () => {
    const f = fixture(); engine(path.join(f.bin, 'engine.exe'), { runExit: 23 });
    put(path.join(f.bin, `impeccable.${extension}`), '@echo off\r\n"%~dp0engine.exe" %*\r\nexit /b %errorlevel%\r\n');
    const result = invoke(f, payload, { delayed: true }); assert.equal(result.status, 23, result.stderr);
    assert.deepEqual(received(result), payload); assert.equal(result.calls.length, 2);
  });

  await t.test('PATH batch tail chain returns to a calling batch with exit status and no environment leak', () => {
    const f = fixture(); engine(path.join(f.bin, 'engine.exe'), { runExit: 23 });
    put(path.join(f.bin, 'impeccable.cmd'), '@echo off\r\n"%~dp0engine.exe" %*\r\nexit /b %errorlevel%\r\n');
    const caller = path.join(f.base, 'caller.cmd');
    // The parent CALL has its own expansion rules: test return semantics here;
    // exact percent forwarding is separately asserted at the launcher boundary.
    put(caller, `@echo off\r\nsetlocal DisableDelayedExpansion\r\ncall "${f.wrapper}" context "space & !bang!"\r\nset "child_result=%errorlevel%"\r\necho QA_RETURNED:%child_result%\r\nif defined IMPECCABLE_SKILL_DIR echo QA_ENV_LEAK\r\nif defined IMPECCABLE_SELF echo QA_ENV_LEAK\r\nexit /b %child_result%\r\n`);
    const result = invoke(f, [], { entry: caller }); assert.equal(result.status, 23, result.stderr);
    assert.match(result.stdout, /QA_RETURNED:23/); assert.doesNotMatch(result.stdout, /QA_ENV_LEAK/);
    assert.deepEqual(received(result), ['context', 'space & !bang!']);
  });

  await t.test('real certutil verifies a pinned cache and writes a matching stamp', () => {
    const f = fixture(), exe = path.join(f.cache, 'bin/0.1.25/impeccable.exe'); engine(exe);
    put(path.join(f.scripts, 'engine-checksums.txt'), `0.1.25 impeccable-windows-x64.exe ${binaryHash}\n`);
    const result = invoke(f, payload); assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(received(result), payload); assert.equal(result.calls.length, 1);
    assert.equal(fs.readFileSync(exe + '.verified', 'utf8').trim(), `${binaryHash} ${fs.statSync(exe).size}`);
  });

  for (const digest of ['a'.repeat(64), null]) await t.test(`cache with ${digest ? 'wrong' : 'missing'} digest is never executed`, () => {
    const f = fixture(), exe = path.join(f.cache, 'bin/0.1.25/impeccable.exe'); engine(exe);
    if (digest) put(path.join(f.scripts, 'engine-checksums.txt'), `0.1.25 impeccable-windows-x64.exe ${digest}\n`);
    f.env.IMPECCABLE_LAUNCHER_PROBE = '1';
    const result = invoke(f, ['context']); assert.equal(result.status, 127, result.stdout + result.stderr);
    assert.equal(result.calls.length, 0); assert.match(result.stderr, /cannot verify the cached engine/);
    assert.equal(fs.existsSync(exe + '.verified'), false);
  });

  await t.test('missing engine and checksum refuses before any download attempt', () => {
    const result = invoke(fixture(), ['context']); assert.equal(result.status, 127, result.stdout + result.stderr);
    assert.equal(result.calls.length, 0); assert.match(result.stderr, /no checksum/);
  });
});
