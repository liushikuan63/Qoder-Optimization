'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const RUNNER = path.join(__dirname, 'run-tests.js');

function fixture(t, mode, baseline = []) {
  const parent = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(parent, 'qo-suite-contract-'));
  t.after(() => {
    const relative = path.relative(parent, dir);
    assert.ok(relative.startsWith('qo-suite-contract-') && !relative.includes(path.sep));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const put = (name, body = '') => {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  };
  put('.github/run-tests.js', fs.readFileSync(RUNNER));
  put('.github/test-timeouts.cjs', fs.readFileSync(path.join(__dirname, 'test-timeouts.cjs')));
  put('.github/suite-baseline.json', JSON.stringify({ entries: baseline }));
  put('scripts/hook-crash-guard.js');
  put('scripts/client-root.js');
  put('scripts/alpha.test.js');
  put('scripts/beta.test.js');
  for (const name of ['scripts/convention-runtime/node_modules', 'skills/office-docs/node_modules', 'home-parent', 'temp']) {
    fs.mkdirSync(path.join(dir, name), { recursive: true });
  }
  const smokeRunner = 'skills/global-config-smoke-runner/scripts/smoke-runner.cjs';
  if (mode.startsWith('real-')) {
    put(smokeRunner, fs.readFileSync(path.join(__dirname, '..', smokeRunner)));
    put('scripts/mcp-toggle.test.js');
    put('scripts/ignored.bak.test.js', 'process.exit(77)');
    if (mode === 'real-retry') {
      put('scripts/alpha.test.js', `
        const fs = require('node:fs');
        const marker = require('node:path').join(require('node:os').tmpdir(), 'attempted');
        if (!fs.existsSync(marker)) {
          fs.writeFileSync(marker, '1');
          process.exit(1);
        }
      `);
    }
  } else put(smokeRunner, `
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const mode = ${JSON.stringify(mode)};
    const retry = process.argv.includes('--only');
    if (mode === 'missing-directory') process.exit(0);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qoder-smoke-20261210T000000-'));
    if (mode === 'missing-summary' || (retry && mode === 'retry-missing-summary')) process.exit(0);
    if (mode === 'invalid-json') {
      fs.writeFileSync(path.join(dir, 'summary.json'), '{');
      process.exit(0);
    }
    const firstRed = mode.startsWith('retry-') || mode === 'baseline-red' || mode === 'red-exit-zero';
    let results = [{ name: 'alpha.test.js', exit: firstRed && !retry ? 1 : 0, ms: 1, log: '' }];
    if (!retry) results.push({ name: 'beta.test.js', exit: 0, ms: 1, log: '' });
    if (retry && mode === 'retry-extra-result') results.push({ name: 'beta.test.js', exit: 0, ms: 1, log: '' });
    if (mode === 'empty-results') results = [];
    if (mode === 'skipped-result') results[0].exit = 'SKIP';
    if (mode === 'unknown-state') results[0].exit = 'PASSED';
    if (mode === 'missing-state') delete results[0].exit;
    if (mode === 'duplicate-results') results[1].name = results[0].name;
    if (mode === 'omitted-result') results.pop();
    for (const item of results) {
      item.timeoutMs = 240000;
      item.advisory = false;
    }
    if (mode === 'unexpected-advisory') results[0].advisory = true;
    if (mode === 'item-timeout-mismatch') results[0].timeoutMs = 120000;
    const red = results.filter(item => typeof item.exit === 'number' && item.exit !== 0).length;
    const summary = {
      stamp: '20261210T000000',
      scripts: path.join(process.cwd(), mode === 'scripts-mismatch' ? 'wrong-scripts' : 'scripts'),
      timeoutMs: mode === 'timeout-mismatch' ? 239999 : 240000,
      concurrency: mode === 'concurrency-mismatch' ? 3 : (retry ? 1 : 2),
      total: mode === 'count-mismatch' ? results.length + 1 : results.length,
      green: results.filter(item => item.exit === 0).length,
      red,
      skip: 0,
      advisory: mode === 'unexpected-advisory' ? 1 : 0,
      results,
    };
    fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(summary));
    if (mode === 'multiple-directories') {
      const extra = fs.mkdtempSync(path.join(os.tmpdir(), 'qoder-smoke-fixture-'));
      fs.writeFileSync(path.join(extra, 'summary.json'), JSON.stringify(summary));
    }
    const exitCode = mode === 'green-exit-one' ? 1 : (mode === 'red-exit-zero' ? 0 : (red ? 1 : 0));
    process.exit(exitCode);
  `);
  return () => {
    const concurrency = mode === 'real-serial' ? '1' : '2';
    const result = spawnSync(process.execPath, [path.join(dir, '.github/run-tests.js'), '--segments', 'global', '--concurrency', concurrency], {
      cwd: dir,
      env: { ...process.env, HOME: path.join(dir, 'home-parent'), USERPROFILE: path.join(dir, 'home-parent'), TEMP: path.join(dir, 'temp'), TMP: path.join(dir, 'temp'), TMPDIR: path.join(dir, 'temp'), RELEASE_TEST_HOME_PARENT: path.join(dir, 'home-parent') },
      encoding: 'utf8',
      timeout: 60000,
      windowsHide: true,
    });
    assert.equal(result.error, undefined);
    const output = result.stdout + result.stderr;
    const logDir = /^TEST_LOGS (.+)$/m.exec(result.stdout)?.[1].trim();
    const summary = logDir ? JSON.parse(fs.readFileSync(path.join(logDir, 'suite-summary.json'), 'utf8')) : null;
    return { ...result, output, summary };
  };
}

test('global gate accepts a complete nonempty green summary', t => {
  const result = fixture(t, 'green')();
  assert.equal(result.status, 0, result.output);
  assert.equal(result.summary.durations[0].reds, 0);
});

test('real serial smoke runner accepts the MCP override and skips backup files', t => {
  const result = fixture(t, 'real-serial')();
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /SUMMARY total=3 green=3 red=0/);
  assert.deepEqual(result.summary.summaryErrors, []);
});

for (const mode of [
  'missing-directory', 'missing-summary', 'invalid-json', 'empty-results', 'skipped-result',
  'count-mismatch', 'unknown-state', 'missing-state', 'duplicate-results', 'omitted-result',
  'multiple-directories', 'scripts-mismatch', 'timeout-mismatch', 'concurrency-mismatch',
  'green-exit-one', 'red-exit-zero', 'unexpected-advisory', 'item-timeout-mismatch',
]) {
  test('global gate rejects ' + mode + ' when the summary contract is invalid', t => {
    const result = fixture(t, mode)();
    assert.notEqual(result.status, 0, result.output);
    assert.match(result.output, /SUMMARY_CONTRACT_ERROR/);
    assert.ok(result.summary.summaryErrors.length > 0);
  });
}

test('a verified real serial retry preserves the first failure and the public retriedOk protocol', t => {
  const result = fixture(t, 'real-retry')();
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /retried=alpha\.test\.js/);
  assert.deepEqual(result.summary.durations[0].retriedOk, ['alpha.test.js']);
  assert.deepEqual(result.summary.reds.new, []);
  assert.deepEqual(result.summary.flakyRetried.map(item => item.test), ['alpha.test.js']);
  assert.deepEqual(result.summary.serialRetries, [{
    segment: 'global',
    test: 'alpha.test.js',
    runnerStatus: 0,
    summaryValid: true,
    resultStatuses: [0],
  }]);
});

test('serial retry must provide its own valid summary', t => {
  const result = fixture(t, 'retry-missing-summary')();
  assert.equal(result.summary.serialRetries[0].runnerStatus, 0);
  assert.equal(result.summary.serialRetries[0].summaryValid, false);
  assert.deepEqual(result.summary.durations[0].retriedOk, []);
  assert.notEqual(result.status, 0, result.output);
  assert.match(result.output, /SUMMARY_CONTRACT_ERROR retry:alpha\.test\.js/);
  assert.equal(result.summary.flakyRetried.length, 0);
  assert.ok(result.summary.summaryErrors.some(item => item.invocation === 'retry:alpha.test.js'));
});

test('serial retry rejects summaries containing results outside the selected test', t => {
  const result = fixture(t, 'retry-extra-result')();
  assert.notEqual(result.status, 0, result.output);
  assert.match(result.output, /SUMMARY_CONTRACT_ERROR retry:alpha\.test\.js/);
  assert.equal(result.summary.flakyRetried.length, 0);
});

test('baseline classification still retains nonzero gate status', t => {
  const result = fixture(t, 'baseline-red', [{ segment: 'global', test: 'alpha.test.js' }])();
  assert.notEqual(result.status, 0, result.output);
  assert.match(result.output, /RED_BASELINE global alpha\.test\.js/);
  assert.doesNotMatch(result.output, /SERIAL_RETRY/);
});
