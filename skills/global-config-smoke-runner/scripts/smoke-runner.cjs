#!/usr/bin/env node
'use strict';
// Read-only smoke runner: enumerate *.test.js + four checkers, print name + exit code, keep logs.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const HOME = process.env.HOME || process.env.USERPROFILE || os.homedir();
const argv = process.argv.slice(2);
const stop = (message) => { console.error('ERROR ' + message); process.exit(2); };
const hasFlag = (flag) => argv.includes(flag);
const valueOf = (flag, fallback) => {
  const i = argv.indexOf(flag);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const clientRootIndex = argv.indexOf('--client-root');
if (clientRootIndex >= 0 && argv.lastIndexOf('--client-root') !== clientRootIndex) stop('duplicate --client-root');
const clientRootValue = clientRootIndex >= 0 ? argv[clientRootIndex + 1] : (process.env.QODER_HOME || path.join(HOME, '.qoder'));
if (!clientRootValue || clientRootValue.startsWith('--')) stop('missing --client-root value');
const CLIENT_ROOT = path.resolve(clientRootValue);
const CN_ROOT = path.join(path.dirname(CLIENT_ROOT), path.basename(CLIENT_ROOT).toLowerCase() === '.qoder-cn' ? '.qoder' : '.qoder-cn');
const SCRIPTS = process.env.SMOKE_SCRIPTS_DIR
  ? path.resolve(process.env.SMOKE_SCRIPTS_DIR)
  : path.join(CLIENT_ROOT, 'scripts');
const ONLY = String(valueOf('--only', '')).toLowerCase();
const TESTS_ONLY = hasFlag('--tests-only');
const TIMEOUT_MS = Number(valueOf('--timeout-ms', '180000'));
const CONCURRENCY = Number(valueOf('--concurrency', '1'));

if (!fs.existsSync(SCRIPTS)) stop('scripts dir not found: ' + SCRIPTS);
if (!Number.isFinite(TIMEOUT_MS) || TIMEOUT_MS < 1000) stop('invalid --timeout-ms');
if (!Number.isSafeInteger(CONCURRENCY) || CONCURRENCY < 1 || CONCURRENCY > 64) stop('invalid --concurrency: expected an integer between 1 and 64');

const testFiles = fs.readdirSync(SCRIPTS)
  .filter((f) => {
    if (!/\.test\.js$/.test(f) || /\.bak/i.test(f)) return false;
    try {
      return fs.statSync(path.join(SCRIPTS, f)).isFile();
    } catch (e) {
      return false;
    }
  })
  .sort((a, b) => a.localeCompare(b));

const CHECKERS = [
  { name: 'skills-doctor', file: 'skills-doctor.cjs', needsCn: true, advisory: false },
  { name: 'skill-collisions', file: 'skill-collisions.cjs', needsCn: true, advisory: true },
  { name: 'config-doctor', file: 'config-doctor.cjs', needsCn: true, advisory: false },
  { name: 'rules-weekly-audit', file: 'rules-weekly-audit.js', needsCn: false, advisory: false },
];

const items = testFiles.map((f) => ({ name: f, file: path.join(SCRIPTS, f), advisory: false }));
if (!TESTS_ONLY) {
  for (const c of CHECKERS) {
    if (c.needsCn && !fs.existsSync(CN_ROOT)) {
      items.push({ name: c.name, skip: 'single-client' });
      continue;
    }
    const file = path.join(SCRIPTS, c.file);
    if (!fs.existsSync(file)) {
      items.push({ name: c.name, missing: file });
      continue;
    }
    items.push({ name: c.name, file, checker: true, advisory: c.advisory, args: c.name === 'rules-weekly-audit' ? ['--no-fix'] : [] });
  }
}

const selected = ONLY ? items.filter((i) => i.name.toLowerCase().includes(ONLY)) : items;
if (!selected.length) stop('no smoke items matched' + (ONLY ? ' --only ' + ONLY : ''));

const timeoutOverrides = new Map();
for (let i = 0; i < argv.length; i++) {
  if (argv[i] !== '--timeout-for') continue;
  const match = /^([^/\\=]+\.test\.js)=(\d+)$/.exec(argv[++i] || '');
  const timeoutMs = match ? Number(match[2]) : NaN;
  if (!match || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1000) stop('invalid --timeout-for: expected <test-file>=<milliseconds> (>= 1000)');
  const name = match[1];
  if (timeoutOverrides.has(name)) stop('duplicate --timeout-for: ' + name);
  if (!testFiles.includes(name) || !selected.some(item => item.name === name)) stop('unknown or unselected test for --timeout-for: ' + name);
  timeoutOverrides.set(name, timeoutMs);
}

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '');
const LOGDIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qoder-smoke-' + stamp + '-'));
const safe = (s) => s.replace(/[^A-Za-z0-9_.-]+/g, '_');

const MAX_OUTPUT = 20 * 1024 * 1024;

function executeItem(item) {
  return new Promise((resolve) => {
    const timeoutMs = timeoutOverrides.get(item.name) ?? TIMEOUT_MS;
    if (item.missing) {
      console.log(item.name + ' EXIT=MISSING');
      return resolve({ name: item.name, exit: 'MISSING', file: item.missing, ms: 0, timeoutMs, log: '' });
    }
    if (item.skip) {
      console.log(item.name + ' SKIP(' + item.skip + ')');
      return resolve({ name: item.name, exit: 'SKIP', kind: item.skip, ms: 0, timeoutMs, log: '' });
    }

    const t0 = Date.now();
    const childEnv = { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' };
    delete childEnv.SMOKE_SCRIPTS_DIR;
    if (item.checker) childEnv.QODER_HOME = CLIENT_ROOT;
    else delete childEnv.QODER_HOME;
    const child = spawn(process.execPath, [item.file, ...(item.args || [])], {
      cwd: SCRIPTS,
      env: childEnv,
      windowsHide: true,
    });
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    let stdout = '';
    let stderr = '';
    let spawnError = null;
    let timedOut = false;
    let overflow = false;
    let settled = false;

    const finish = (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const ms = Date.now() - t0;
      const spawnErrorText = spawnError ? '\n--- spawn error ---\n' + [spawnError.code, spawnError.message].filter(Boolean).join(' ') : '';
      const signalText = signal ? '\n--- signal ---\n' + signal : '';
      const output = stdout + (stderr ? '\n--- stderr ---\n' + stderr : '') + spawnErrorText + signalText;
      const logFile = path.join(LOGDIR, safe(item.name) + '.log');
      fs.writeFileSync(logFile, '# ' + item.name + '\n# exit=' + code + ' ms=' + ms + ' timeoutMs=' + timeoutMs + '\n\n' + output + '\n', 'utf8');

      let exit;
      if (timedOut) exit = 'TIMEOUT';
      else if (code === null || overflow) exit = 'CRASH';
      else exit = code;

      let line = item.name + ' EXIT=' + exit;
      let hits = null;
      if (item.advisory) {
        const m = output.match(/未指认=(\d+)/);
        hits = m ? Number(m[1]) : null;
        line += ' ADVISORY ' + (hits === null ? 'no-verdict' : '未指认=' + hits);
      }
      console.log(line);
      resolve({ name: item.name, exit, ms, timeoutMs, log: logFile, advisory: !!item.advisory, advisoryHits: hits });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);

    const collect = (chunk, target) => {
      if (stdout.length + stderr.length + chunk.length > MAX_OUTPUT) {
        overflow = true;
        child.kill();
        return target;
      }
      return target + chunk;
    };
    child.stdout.on('data', (chunk) => { stdout = collect(chunk, stdout); });
    child.stderr.on('data', (chunk) => { stderr = collect(chunk, stderr); });
    child.on('error', (error) => { spawnError = error; finish(null, null); });
    child.on('close', (code, signal) => finish(code, signal));
  });
}

async function main() {
  const results = new Array(selected.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(CONCURRENCY, selected.length) }, async () => {
    for (let i = next; i < selected.length; i = next) {
      next += 1;
      results[i] = await executeItem(selected[i]);
    }
  });
  await Promise.all(workers);

  const isRed = (r) => r.exit === 'MISSING' || r.exit === 'TIMEOUT' || r.exit === 'CRASH' || (typeof r.exit === 'number' && r.exit !== 0);
  const green = results.filter((r) => r.exit === 0).length;
  const red = results.filter(isRed).length;
  const skip = results.filter((r) => r.exit === 'SKIP').length;
  const advisory = results.filter((r) => r.advisory).length;

  const summary = { stamp, scripts: SCRIPTS, timeoutMs: TIMEOUT_MS, concurrency: CONCURRENCY, total: results.length, green, red, skip, advisory, results };
  fs.writeFileSync(path.join(LOGDIR, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
  const md = [
    '# Global config smoke',
    '',
    '- time: ' + stamp,
    '- scripts: ' + SCRIPTS,
    '- concurrency: ' + CONCURRENCY,
    '- total: ' + results.length,
    '- green: ' + green,
    '- red: ' + red,
    '- skip: ' + skip,
    '- advisory: ' + advisory,
    '',
    '| item | exit | ms | timeoutMs | log |',
    '|---|---|---|---|---|',
    ...results.map((r) => '| ' + r.name + ' | ' + r.exit + ' | ' + r.ms + ' | ' + r.timeoutMs + ' | ' + (r.log || '') + ' |'),
    '',
  ].join('\n');
  fs.writeFileSync(path.join(LOGDIR, 'summary.md'), md, 'utf8');

  console.log('SUMMARY total=' + results.length + ' green=' + green + ' red=' + red + ' skip=' + skip + ' advisory=' + advisory);
  console.log('LOGS ' + LOGDIR);
  process.exit(red ? 1 : 0);
}

main().catch((error) => {
  console.error('ERROR ' + (error && error.stack || error));
  process.exit(2);
});
