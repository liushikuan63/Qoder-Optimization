#!/usr/bin/env node
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const root = path.resolve(__dirname, '..');

function fail(message) {
  console.error('ERROR ' + message);
  process.exit(2);
}

const argv = process.argv.slice(2);
const valueOf = (flag) => {
  const index = argv.indexOf(flag);
  return index >= 0 ? argv[index + 1] : undefined;
};

// Release gate stays strict: a red segment still exits 1. SUITE_CONCURRENCY only
// changes how many test files run at once; smoke-runner defaults to serial on its own.
const concurrency = Number(valueOf('--concurrency') || process.env.SUITE_CONCURRENCY || '4');
if (!Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 16) {
  fail('invalid concurrency (--concurrency or SUITE_CONCURRENCY): expected an integer between 1 and 16');
}
const ALL_SEGMENTS = ['global', 'skill', 'contracts'];
let segments = ALL_SEGMENTS;
const segmentsArg = valueOf('--segments');
if (segmentsArg !== undefined) {
  segments = String(segmentsArg).split(',').map((value) => value.trim()).filter(Boolean);
  const unknown = segments.filter((value) => !ALL_SEGMENTS.includes(value));
  if (!segments.length || unknown.length) {
    fail('invalid --segments: expected a comma list of ' + ALL_SEGMENTS.join(',') + (unknown.length ? ' (unknown: ' + unknown.join(',') + ')' : ''));
  }
}

const homeParent = process.env.RELEASE_TEST_HOME_PARENT || os.homedir();
if (process.env.RELEASE_TEST_HOME_PARENT && !fs.existsSync(homeParent)) {
  fail('RELEASE_TEST_HOME_PARENT does not exist: ' + homeParent);
}
if (segments.includes('global')) {
  const deps = [
    { dir: path.join(root, 'scripts/convention-runtime/node_modules'), command: 'npm ci --prefix scripts/convention-runtime --ignore-scripts' },
    { dir: path.join(root, 'skills/office-docs/node_modules'), command: 'npm ci --prefix skills/office-docs --ignore-scripts' },
  ];
  const missing = deps.filter((dep) => !fs.existsSync(dep.dir));
  if (missing.length) {
    console.error('DEPENDENCY_MISSING: global self-tests need these directories; run from the repo root:');
    for (const dep of missing) console.error('  ' + dep.command);
    process.exit(2);
  }
}
const dirty = [];
if (fs.existsSync(path.join(root, 'node_modules'))) dirty.push('node_modules/');
let bakCount = 0;
for (const dir of [root, path.join(root, 'scripts'), path.join(root, 'skills'), path.join(root, 'skills-library')]) {
  if (!fs.existsSync(dir)) continue;
  try {
    bakCount += fs.readdirSync(dir).filter((name) => /\.bak/i.test(name) && fs.statSync(path.join(dir, name)).isFile()).length;
  } catch {}
}
if (bakCount) dirty.push(bakCount + ' *.bak');
if (dirty.length) {
  console.log('NOTICE dirty tree (' + dirty.join(', ') + '); hashing tests get slower and may differ from a clean checkout — prefer a clean worktree for release-gate runs');
}

const home = fs.mkdtempSync(path.join(homeParent, '.qo-release-home-'));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qo-release-tests-'));
const env = {};
// These explicit test settings select browser/evidence and writable fixture paths;
// client configuration and credentials still stay outside the child environment.
for (const key of ['PATH', 'Path', 'SYSTEMROOT', 'SystemRoot', 'WINDIR', 'COMSPEC', 'ComSpec', 'PATHEXT', 'LANG', 'LC_ALL', 'DESIGN_ASSETS_BROWSER', 'DESIGN_ASSETS_EVIDENCE', 'QODER_MAINTENANCE_TEST_TEMP']) {
  if (process.env[key]) env[key] = process.env[key];
}
Object.assign(env, {
  HOME: home, USERPROFILE: home, TEMP: temp, TMP: temp, TMPDIR: temp,
  APPDATA: path.join(home, 'AppData/Roaming'), LOCALAPPDATA: path.join(home, 'AppData/Local'),
  SMOKE_SCRIPTS_DIR: path.join(root, 'scripts'),
});
for (const dir of [env.APPDATA, env.LOCALAPPDATA, path.join(home, '.qoder/scripts')]) fs.mkdirSync(dir, { recursive: true });
for (const name of ['hook-crash-guard.js', 'client-root.js']) fs.copyFileSync(path.join(root, 'scripts', name), path.join(home, '.qoder/scripts', name));
// 平台脚本自测已由 global self-tests（smoke-runner --tests-only 枚举 scripts/*.test.js）覆盖，
// 这里只补它查不到的一类：技能自带工具的自测。只取第一方 skills/*/scripts/，不进 node_modules。
function firstPartyTests(dir, extensions) {
  const absolute = path.join(root, dir);
  if (!fs.existsSync(absolute)) return [];
  return fs.readdirSync(absolute).filter((file) => extensions.some((ext) => file.endsWith(ext))).sort()
    .map((file) => path.join(absolute, file));
}
function skillToolTests() {
  const out = [];
  for (const skill of fs.readdirSync(path.join(root, 'skills')).sort()) {
    const dir = path.join(root, 'skills', skill, 'scripts');
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;
    for (const file of fs.readdirSync(dir).sort()) {
      if (/\.test\.(js|mjs|cjs)$/.test(file)) out.push(path.join(dir, file));
    }
  }
  return out;
}
// 4 逻辑核上 4 路已把每个测试文件的子进程一起抢核；契约段收一半并发并放宽单测预算吸收膨胀。
const contractsConcurrency = Math.min(concurrency, 3);
// 技能工具段保持串行：fail-streak-guard.test.js 与 fail-streak-merge-mutation.test.js 按设计
// 共享同一个“真实”台账目录做逐字节比对，并发会互相污染（2026-12-09 A/B 实测新增 3 红）。
const skillRunner = ['--test', '--test-timeout=180000', '--test-concurrency=1'];
const { CONTRACT_TEST_TIMEOUT_MS } = require('./test-timeouts.cjs');
const contractsRunner = ['--test', '--test-timeout=' + CONTRACT_TEST_TIMEOUT_MS, '--test-concurrency=' + contractsConcurrency];
// Windows ACL 子进程在并行负载下会显著变慢，本地和 CI 使用同一完整预算避免中途终止。
const GLOBAL_TEST_TIMEOUT_MS = 240000;
const MCP_TOGGLE_TIMEOUT_MS = 360000;
// 真实 Chromium 契约（design-assets / design-cli-navigation）与并行池分开跑：浏览器用例在
// 3 路争用下会互相拖垮（2026-12-09 实测 design-assets 两个子测试假红），单跑约 3-4 分钟。
const BROWSER_CONTRACT_FILES = new Set(['design-assets.test.js', 'design-cli-navigation.test.js']);
const contractFiles = firstPartyTests('.github', ['.test.js']);
const browserContracts = contractFiles.filter((file) => BROWSER_CONTRACT_FILES.has(path.basename(file)));
const parallelContracts = contractFiles.filter((file) => !BROWSER_CONTRACT_FILES.has(path.basename(file)));
const browserRunner = ['--test', '--test-timeout=240000', '--test-concurrency=1'];
const CHECKS = {
  global: [['global self-tests', [path.join(root, 'skills/global-config-smoke-runner/scripts/smoke-runner.cjs'), '--tests-only', '--concurrency', String(concurrency), '--timeout-ms', String(GLOBAL_TEST_TIMEOUT_MS), '--timeout-for', 'mcp-toggle.test.js=' + MCP_TOGGLE_TIMEOUT_MS]]],
  skill: [['skill tool self-tests', [...skillRunner, ...skillToolTests()]]],
  contracts: [
    ['contracts browser (serial)', [...browserRunner, ...browserContracts]],
    ['release, suggestion, scan and tiering contracts', [...contractsRunner, ...parallelContracts]],
  ],
};

const MAX_CAPTURE = 64 * 1024 * 1024;
function runSegment(name, args) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, args, { cwd: root, env, windowsHide: true });
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (status, error) => {
      if (settled) return;
      settled = true;
      resolve({ name, status, error, ms: Date.now() - started, stdout, stderr });
    };
    child.stdout.on('data', (chunk) => { process.stdout.write(chunk); if (stdout.length < MAX_CAPTURE) stdout += chunk; });
    child.stderr.on('data', (chunk) => { process.stderr.write(chunk); if (stderr.length < MAX_CAPTURE) stderr += chunk; });
    child.on('error', (error) => finish(null, error));
    child.on('close', (code) => finish(code, null));
  });
}

// 复跑只用于判定当前门禁，保留首红和复跑证据。显式长预算项不重复消耗预算。
const EXPLICIT_BUDGETS = new Set(['mcp-toggle.test.js']);
async function retrySerially(name, summaryErrors) {
  console.log('SERIAL_RETRY global ' + name);
  const result = await runSmoke('retry:' + name, [path.join(root, 'skills/global-config-smoke-runner/scripts/smoke-runner.cjs'), '--tests-only', '--only', name, '--concurrency', '1', '--timeout-ms', String(GLOBAL_TEST_TIMEOUT_MS)], summaryErrors, name);
  if (result.status !== 0 && (result.stdout || result.stderr)) {
    console.error('SERIAL_RETRY_FAILED ' + name + '\n' + String(result.stdout || '').slice(-4000) + String(result.stderr || '').slice(-2000));
  }
  return result;
}

function parseNodeTestOutput(text) {
  const reds = [];
  const slowest = [];
  for (const line of text.split(/\r?\n/)) {
    const spec = line.match(/^\s*(✔|✖)\s+(.+?)\s+\((\d+(?:\.\d+)?)ms\)\s*$/);
    if (spec) {
      slowest.push({ name: spec[2], ms: Number(spec[3]) });
      if (spec[1] === '✖') reds.push(spec[2]);
      continue;
    }
    // TAP fallback in case the reporter changes or output is piped.
    const tap = line.match(/^not ok \d+ - (.+?)(?:\s+#.*)?$/);
    if (tap) reds.push(tap[1]);
  }
  return { reds, slowest };
}

function smokeDirs(tempDir) {
  return new Set(fs.readdirSync(tempDir).filter((dir) => dir.startsWith('qoder-smoke-')));
}

// Match smoke-runner's --tests-only discovery and case-insensitive --only filter.
// Take the inventory before running tests so an omitted file cannot vanish from both sets.
function expectedSmokeNames(only) {
  const scripts = env.SMOKE_SCRIPTS_DIR;
  return fs.readdirSync(scripts).filter(name =>
    /\.test\.js$/.test(name) && !/\.bak/i.test(name)
    && (!only || name.toLowerCase().includes(only.toLowerCase()))
    && fs.statSync(path.join(scripts, name)).isFile());
}

function readSmokeSummary(before, expected, only, status) {
  const fresh = [...smokeDirs(temp)].filter(dir => !before.has(dir));
  if (fresh.length !== 1) throw new Error('expected one new smoke directory, found ' + fresh.length);
  const dir = path.join(temp, fresh[0]);
  const file = path.join(dir, 'summary.json');
  const output = fs.lstatSync(dir);
  if (!output.isDirectory() || output.isSymbolicLink()) throw new Error('invalid smoke directory');
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16 * 1024 * 1024) throw new Error('invalid summary file');
  const summary = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!summary || typeof summary.stamp !== 'string' || !/^\d{8}T\d{6}$/.test(summary.stamp)
    || !fresh[0].startsWith('qoder-smoke-' + summary.stamp + '-')) throw new Error('invalid smoke stamp');
  if (summary.scripts !== env.SMOKE_SCRIPTS_DIR || summary.timeoutMs !== GLOBAL_TEST_TIMEOUT_MS
    || summary.concurrency !== (only ? 1 : concurrency)) throw new Error('unexpected smoke invocation settings');
  if (!Array.isArray(summary.results) || !summary.results.length || summary.results.length !== expected.length
    || summary.total !== expected.length) throw new Error('invalid smoke result count');
  const remaining = new Set(expected);
  let red = 0;
  for (const item of summary.results) {
    if (!item || !remaining.delete(item.name)) throw new Error('unexpected or duplicate smoke result');
    const budget = !only && item.name === 'mcp-toggle.test.js' ? MCP_TOGGLE_TIMEOUT_MS : GLOBAL_TEST_TIMEOUT_MS;
    if (item.timeoutMs !== budget || (item.advisory !== undefined && item.advisory !== false)) {
      throw new Error('invalid test settings for ' + item.name);
    }
    if (item.exit === 0) continue;
    if (!Number.isSafeInteger(item.exit) && !['TIMEOUT', 'CRASH', 'MISSING'].includes(item.exit)) {
      throw new Error('invalid test exit for ' + item.name);
    }
    red++;
  }
  if (summary.red !== red || summary.green !== summary.total - red || summary.skip !== 0 || summary.advisory !== 0) {
    throw new Error('inconsistent smoke result counts');
  }
  if (status !== (red ? 1 : 0)) throw new Error('runner exit does not match smoke results');
  return summary.results;
}

async function runSmoke(name, args, errors, only) {
  let result = { status: null, ms: 0 };
  try {
    const before = smokeDirs(temp);
    const expected = expectedSmokeNames(only);
    if (only && !expected.includes(only)) throw new Error('retry target is missing: ' + only);
    result = await runSegment(name, args);
    result.items = readSmokeSummary(before, expected, only, result.status);
    return result;
  } catch (error) {
    console.error('SUMMARY_CONTRACT_ERROR ' + name + ': ' + error.message);
    errors.push({ invocation: name, runnerStatus: result.status, error: error.message });
    return { ...result, items: [] };
  }
}

function loadBaseline() {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(__dirname, 'suite-baseline.json'), 'utf8'));
    return Array.isArray(parsed.entries) ? parsed.entries : [];
  } catch {
    return [];
  }
}

function unique(items) {
  const seen = new Set();
  return items.filter((item) => (seen.has(item) ? false : (seen.add(item), true)));
}

async function main() {
  let failures = 0;
  const segmentReports = [];
  const slowestAll = [];
  const serialRetries = [];
  const flakyRetried = [];
  const summaryErrors = [];
  const reds = [];
  const baseline = loadBaseline();
  const isBaselined = (segment, test) => baseline.some((entry) => (entry.segment === 'any' || entry.segment === segment) && entry.test === test);
  try {
    console.log('Runtime ' + process.version + '; isolated HOME and temp; no live client configuration inherited; concurrency=' + concurrency + '; segments=' + segments.join(','));
    for (const kind of segments) {
      let status = 0;
      let elapsed = 0;
      let segmentReds = [];
      const retriedOk = [];
      const errorsBefore = summaryErrors.length;
      for (const [name, args] of CHECKS[kind]) {
        const result = kind === 'global' ? await runSmoke(name, args, summaryErrors) : await runSegment(name, args);
        console.log(`${name} EXIT=${result.status === null ? 'TIMEOUT/CRASH' : result.status}`);
        elapsed += result.ms;
        if (result.status !== 0 && status === 0) status = result.status;
        if (kind === 'global') {
          for (const item of result.items) {
            if (typeof item.ms === 'number' && item.ms > 0) slowestAll.push({ name: item.name, ms: item.ms });
            if (item.exit === 0) continue;
            segmentReds.push(item.name);
            if (item.log && !isBaselined(kind, item.name)) {
              try {
                const log = fs.realpathSync(item.log);
                const relative = path.relative(fs.realpathSync(temp), log);
                if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('diagnostic log escaped the isolated directory');
                console.error(`DIAGNOSTIC ${item.name}\n${fs.readFileSync(log, 'utf8').slice(0, 12000)}`);
              } catch (error) { console.error('DIAGNOSTIC_ERROR ' + error.message); }
            }
          }
        } else {
          const parsed = parseNodeTestOutput(result.stdout + '\n' + result.stderr);
          segmentReds.push(...parsed.reds);
          slowestAll.push(...parsed.slowest);
        }
      }
      if (kind === 'global' && concurrency > 1) {
        const candidates = unique(segmentReds).filter((testName) => !isBaselined(kind, testName) && !EXPLICIT_BUDGETS.has(testName)).slice(0, 5);
        for (const candidate of candidates) {
          const retry = await retrySerially(candidate, summaryErrors);
          elapsed += retry.ms;
          serialRetries.push({
            segment: kind,
            test: candidate,
            runnerStatus: retry.status,
            summaryValid: retry.items.length > 0,
            resultStatuses: retry.items.map(item => item.exit),
          });
          if (retry.status === 0 && retry.items.length > 0) {
            retriedOk.push(candidate);
            flakyRetried.push({ segment: kind, test: candidate, state: 'FLAKY_RETRIED', firstStatus: status, retryStatus: retry.status });
            console.log('FLAKY_RETRIED global ' + candidate);
          }
        }
        if (retriedOk.length) segmentReds = segmentReds.filter((testName) => !retriedOk.includes(testName));
      }
      for (const testName of unique(segmentReds)) reds.push({ segment: kind, test: testName });
      // 状态非零但没有红项：只有“全部由串行复跑判绿”时可不算失败；否则按崩溃处理。
      const summaryContractFailures = summaryErrors.length - errorsBefore;
      const unresolved = status !== 0 && (segmentReds.length > 0 || retriedOk.length === 0);
      if (unresolved || summaryContractFailures > 0) failures++;
      segmentReports.push({ segment: kind, name: kind, ms: elapsed, status, reds: unique(segmentReds).length, retriedOk, summaryContractFailures });
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }

  const matched = [];
  const freshReds = [];
  const used = new Set();
  for (const red of reds) {
    const hit = baseline.find((entry) => (entry.segment === 'any' || entry.segment === red.segment) && entry.test === red.test);
    if (hit) {
      matched.push(red);
      used.add(hit);
    } else {
      freshReds.push(red);
    }
  }
  const stale = baseline.filter((entry) => !used.has(entry) && (entry.segment === 'any' || segments.includes(entry.segment)));

  console.log(`RED_SUMMARY baseline=${matched.length} new=${freshReds.length} stale=${stale.length}`);
  for (const red of matched) console.log(`RED_BASELINE ${red.segment} ${red.test}`);
  for (const red of freshReds) console.log(`RED_NEW ${red.segment} ${red.test}`);
  for (const entry of stale) console.log(`BASELINE_STALE ${entry.segment} ${entry.test}`);
  for (const report of segmentReports) console.log(`SUITE_TIMING ${report.segment} ms=${report.ms} status=${report.status === null ? 'TIMEOUT/CRASH' : report.status} reds=${report.reds}${report.retriedOk && report.retriedOk.length ? ' retried=' + report.retriedOk.join(',') : ''}`);
  slowestAll.sort((a, b) => b.ms - a.ms);
  for (const item of slowestAll.slice(0, 10)) console.log(`SLOWEST ${(item.ms / 1000).toFixed(1)}s ${item.name}`);
  try {
    fs.writeFileSync(path.join(temp, 'suite-summary.json'), JSON.stringify({
      stamp: new Date().toISOString(),
      concurrency,
      segments,
      durations: segmentReports,
      reds: { baseline: matched, new: freshReds, stale },
      serialRetries,
      flakyRetried,
      summaryErrors,
      slowest: slowestAll.slice(0, 20),
    }, null, 2) + '\n', 'utf8');
  } catch (error) {
    console.error('SUMMARY_WRITE_ERROR ' + error.message);
    failures++;
  }
  console.log('TEST_LOGS ' + temp);
  process.exitCode = failures ? 1 : 0;
}

main().catch((error) => {
  console.error('ERROR ' + (error && error.stack || error));
  process.exit(2);
});
