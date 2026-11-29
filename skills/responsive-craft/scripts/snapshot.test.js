'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { deflateSync, crc32 } = require('node:zlib');
const { parseArgs, captureScreenshot, validatePng, main } = require('./snapshot.js');

function png(width, height) {
  const chunk = (type, data) => {
    const out = Buffer.alloc(data.length + 12);
    out.writeUInt32BE(data.length); out.write(type, 4); data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  const rows = Buffer.alloc((width * 3 + 1) * height, 255);
  for (let y = 0; y < height; y++) rows[y * (width * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

function readManifest(root) { return JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')); }

function captureFixture(root, height = 900) {
  return (_url, width) => {
    const file = path.join(root, `fixture-${width}.png`);
    fs.writeFileSync(file, png(width, height));
    return file;
  };
}

test('snapshot rejects malformed widths and non-web URLs instead of silently discarding them', () => {
  for (const value of ['', '0', '-10', '375oops', '375,', '8193', Array(17).fill('375').join(',')]) {
    assert.throws(() => parseArgs(['https://example.test', '--breakpoints', value]), /Invalid --breakpoints/);
  }
  assert.throws(() => parseArgs(['https://example.test', '--breakpoints']), /Invalid --breakpoints/);
  assert.throws(() => parseArgs(['https://example.test', '--output']), /Missing --output/);
  assert.throws(() => parseArgs(['file:///private/page.html']), /Only http/);
  assert.throws(() => parseArgs(['https://example.test', '--unknown']), /Unknown argument/);
  assert.deepEqual(parseArgs(['https://example.test', '--breakpoints', '375,375,768']).breakpoints, [375, 768]);
});

test('provider receives URL and output names via stdin and closes the page on navigation failure', async () => {
  const url = 'https://example.test/?q="quoted"&x=$(whoami)&ticks=`literal`';
  const outputName = 'shot 中文 & %.png';
  let input;
  assert.equal(captureScreenshot(url, 375, outputName, (command, args, options) => {
    assert.equal(args.includes(url), false);
    assert.equal(args.includes(outputName), false);
    assert.equal(options.shell, undefined);
    assert.equal(options.windowsHide, true);
    input = options.input;
    assert.ok(!args.join(' ').includes('<<'));
    return { status: 0, stdout: 'provider log\r\nC:/temp/shot 中文 & %.png\r\n' };
  }), 'C:/temp/shot 中文 & %.png');
  let closed = 0;
  const page = {
    mainFrame() { return this; }, on() {},
    async setViewportSize(size) { assert.equal(size.width, 375); assert.equal(size.height, 900); },
    async goto(actual) { assert.equal(actual, url); throw new Error('navigation failed'); },
    async close() { closed++; },
  };
  await assert.rejects(vm.runInNewContext(`(async () => { ${input} })()`, { browser: { async newPage() { return page; } } }), /navigation failed/);
  assert.equal(closed, 1);
  assert.throws(() => captureScreenshot(url, 375, outputName, () => ({ error: new Error('ENOENT') })), /ENOENT/);
  assert.throws(() => captureScreenshot(url, 375, outputName, () => ({ status: 1, stderr: 'provider failed' })), /provider failed/);
  assert.throws(() => captureScreenshot(url, 375, outputName, () => ({ status: 0, stdout: '' })), /no screenshot path/);
});

test('legacy provider checks HTTP errors and waits for visible readiness without network idle', async () => {
  let script, closed = 0;
  const getScript = options => captureScreenshot('https://example.test', 375, 'shot.png', (_command, _args, run) => {
    script = run.input; return { status: 0, stdout: 'shot.png' };
  }, options);
  const page = {
    mainFrame() { return this; }, on() {},
    async setViewportSize(size) { assert.equal(size.height, 600); },
    async goto(_url, options) { assert.equal(options.waitUntil, 'domcontentloaded'); return { status: () => 503 }; },
    async close() { closed++; },
  };
  getScript({ height: 600, timeout: 1200, waitFor: '[data-ready="yes"]' });
  await assert.rejects(vm.runInNewContext(`(async () => { ${script} })()`, { browser: { async newPage() { return page; } } }), /HTTP 503/);
  page.goto = async () => ({ status: () => 200 });
  page.waitForSelector = async (selector, options) => { assert.equal(selector, '[data-ready="yes"]'); assert.equal(options.state, 'visible'); assert.equal(options.timeout, 1200); throw new Error('selector timed out'); };
  await assert.rejects(vm.runInNewContext(`(async () => { ${script} })()`, { browser: { async newPage() { return page; } } }), /selector timed out/);
  assert.equal(closed, 2);
});

test('legacy provider refuses a client redirect to an HTTP error or a document change during capture', async () => {
  let script, finalStatus = 404, changeDuringCapture = false, closed = 0;
  captureScreenshot('https://example.test/start', 375, 'shot.png', (_command, _args, options) => {
    script = options.input; return { status: 0, stdout: 'shot.png' };
  }, { waitFor: '#ready' });
  const listeners = {}, frame = {}, request = { isNavigationRequest: () => true, frame: () => frame };
  const response = status => ({ status: () => status, request: () => request, frame: () => frame });
  const emitNavigation = status => {
    listeners.request?.(request); listeners.response?.(response(status)); listeners.framenavigated?.(frame);
  };
  const page = {
    on(event, handler) { listeners[event] = handler; }, mainFrame: () => frame, url: () => 'https://example.test/final',
    async setViewportSize() {}, async goto() { emitNavigation(200); return response(200); },
    async waitForSelector() { emitNavigation(finalStatus); },
    async screenshot() { if (changeDuringCapture) emitNavigation(200); return png(375, 900); },
    async close() { closed++; },
  };
  const run = () => vm.runInNewContext(`(async () => { ${script} })()`, { browser: { async newPage() { return page; } }, saveScreenshot: async () => 'shot.png', console: { log() {} } });
  await assert.rejects(run(), /HTTP 404/);
  finalStatus = 200; changeDuringCapture = true;
  await assert.rejects(run(), /Document changed during screenshot/);
  changeDuringCapture = false;
  await run(); assert.equal(closed, 3);
});

test('native options preserve shell-like data and enforce finite capture bounds', () => {
  const result = parseArgs(['https://example.test/path', '--browser', 'C:/Chrome 中文 &/chrome.exe', '--height', '600', '--timeout', '1200', '--wait-for', '[data-ready="a&b"]'], {});
  assert.equal(result.browser, 'C:/Chrome 中文 &/chrome.exe');
  assert.equal(result.height, 600); assert.equal(result.timeout, 1200); assert.equal(result.waitFor, '[data-ready="a&b"]');
  assert.equal(parseArgs(['https://example.test'], { RESPONSIVE_BROWSER: '/opt/chrome' }).browser, '/opt/chrome');
  for (const [flag, value] of [['--height', '0'], ['--height', '8193'], ['--height', '100px'], ['--timeout', '0'], ['--timeout', '120001'], ['--wait-for', ''], ['--browser', '']]) {
    assert.throws(() => parseArgs(['https://example.test', flag, value], {}), /Invalid|Missing/);
  }
});

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'snapshot-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test('real CLI invocation uses portable stdin with a local provider fixture and signals partial capture failure', t => {
  const root = fixture(t);
  const provider = path.join(root, 'provider.cjs');
  fs.writeFileSync(provider, `
    const fs = require('node:fs');
    const path = require('node:path');
    const { deflateSync, crc32 } = require('node:zlib');
    ${png.toString()}
    const source = fs.readFileSync(0, 'utf8');
    let width;
    const browser = { async newPage() { return {
      mainFrame() { return this; }, on() {}, url() { return 'https://example.test/fixture'; },
      async setViewportSize(size) { width = size.width; },
      async goto(url) { fs.appendFileSync(path.join(__dirname, 'urls.jsonl'), JSON.stringify(url) + '\\n'); return { status: () => 200 }; },
      async screenshot() {
        if (String(width) === process.env.FIXTURE_FAIL_WIDTH) throw new Error('fixture capture failed');
        return png(width, 900);
      },
      async close() { fs.appendFileSync(path.join(__dirname, 'closed.txt'), 'closed\\n'); }
    }; } };
    async function saveScreenshot(buffer, name) { const file = path.join(__dirname, name); fs.writeFileSync(file, buffer); return file; }
    eval('(async () => {' + source + '})()').catch(error => { console.error(error.message); process.exitCode = 1; });
  `);
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(root, 'dev-browser.cmd'), `@echo off\r\n"${process.execPath}" "${provider}" %*\r\n`);
  } else {
    fs.writeFileSync(path.join(root, 'dev-browser'), `#!${process.execPath}\nrequire(${JSON.stringify(provider)});\n`, { mode: 0o755 });
  }
  const output = path.join(root, 'shots 中文 & space');
  const url = 'https://example.test/?q="quoted"&x=$(whoami)&ticks=`literal`';
  const args = [path.join(__dirname, 'snapshot.js'), url, '--output', output, '--breakpoints', '375,768'];
  const env = { ...process.env, RESPONSIVE_BROWSER: '', PATH: root + path.delimiter + process.env.PATH, FIXTURE_FAIL_WIDTH: '768' };
  const partial = spawnSync(process.execPath, args, { encoding: 'utf8', env, timeout: 30000, windowsHide: true });
  assert.equal(partial.status, 1, partial.stdout + partial.stderr);
  assert.match(partial.stdout, /Incomplete: 1/);
  assert.doesNotMatch(partial.stdout, /Done!/);
  const manifest = readManifest(output);
  assert.equal(manifest.status, 'partial');
  assert.equal(fs.existsSync(path.join(output, manifest.captures[0].file)), true);
  assert.equal(manifest.captures[1].status, 'failed');
  const composite = fs.readFileSync(path.join(output, 'composite.html'), 'utf8');
  assert.match(composite, /375px/);
  assert.doesNotMatch(composite, /768px/);
  assert.deepEqual(fs.readFileSync(path.join(root, 'urls.jsonl'), 'utf8').trim().split('\n').map(JSON.parse), [url, url]);
  assert.equal(fs.readFileSync(path.join(root, 'closed.txt'), 'utf8').trim().split('\n').length, 2);
  const complete = spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...env, FIXTURE_FAIL_WIDTH: '' }, timeout: 30000, windowsHide: true });
  assert.equal(complete.status, 0, complete.stdout + complete.stderr);
  assert.match(complete.stdout, /Done!/);
  assert.match(fs.readFileSync(path.join(output, 'composite.html'), 'utf8'), /768px/);
});

test('all failed captures replace latest reports and retain the preceding run as evidence', async t => {
  const root = fixture(t);
  const args = ['https://example.test', '--output', root, '--breakpoints', '375'];
  assert.equal(await main(args, captureFixture(root)), 0);
  const oldManifest = readManifest(root);
  const oldImage = fs.readFileSync(path.join(root, oldManifest.captures[0].file));
  assert.equal(await main(args, () => { throw new Error('fixture offline'); }), 1);
  const manifest = readManifest(root);
  assert.notEqual(manifest.runId, oldManifest.runId);
  assert.equal(manifest.status, 'failed');
  assert.match(fs.readFileSync(path.join(root, 'composite.html'), 'utf8'), /failed/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'composite.html'), 'utf8'), /<img/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'comparison.html'), 'utf8'), /<img/);
  assert.deepEqual(fs.readFileSync(path.join(root, oldManifest.captures[0].file)), oldImage);
  assert.equal(fs.existsSync(path.join(root, 'runs', oldManifest.runId, 'composite.html')), true);
});

test('invalid PNG, truncated PNG, corrupted PNG, wrong width and short height cannot pass', async t => {
  const root = fixture(t);
  const good = png(375, 900);
  const corrupt = Buffer.from(good); corrupt[corrupt.length - 1] ^= 1;
  for (const [name, data] of [['text', Buffer.from('not an image')], ['truncated', good.subarray(0, -12)], ['crc', corrupt], ['width', png(1, 900)], ['height', png(375, 1)]]) {
    const file = path.join(root, `${name}.png`); fs.writeFileSync(file, data);
    const status = await main(['https://example.test', '--output', path.join(root, name), '--breakpoints', '375'], () => file);
    assert.equal(status, 1, `${name} must fail`);
  }
});

test('PNG validation rejects invalid compressed data, illegal row filters and trailing compressed bytes', () => {
  const original = png(1, 1);
  const replaceData = data => {
    const start = 33, length = original.readUInt32BE(start), next = start + length + 12;
    const chunk = Buffer.alloc(data.length + 12);
    chunk.writeUInt32BE(data.length); chunk.write('IDAT', 4); data.copy(chunk, 8);
    chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
    return Buffer.concat([original.subarray(0, start), chunk, original.subarray(next)]);
  };
  for (const data of [Buffer.from('bad zlib'), deflateSync(Buffer.from([9, 1, 2, 3])), deflateSync(Buffer.from([0, 1, 2])), Buffer.concat([deflateSync(Buffer.from([0, 1, 2, 3])), Buffer.from('trailing')])]) {
    assert.throws(() => validatePng(replaceData(data), { width: 1, height: 1 }), /Invalid PNG/);
  }
});

test('baseline comparison requires matching URL/settings and untampered capture evidence', async t => {
  const root = fixture(t);
  const args = ['https://example.test/a', '--output', root, '--breakpoints', '375'];
  const capture = captureFixture(root);
  assert.equal(await main([...args, '--before'], capture), 0);
  assert.equal(await main(args, capture), 0);
  assert.equal(readManifest(root).comparison.status, 'matched');
  assert.match(fs.readFileSync(path.join(root, 'comparison.html'), 'utf8'), /BEFORE/);
  assert.equal(await main(['https://example.test/b', ...args.slice(1)], capture), 1);
  assert.equal(readManifest(root).comparison.status, 'incompatible');
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'comparison.html'), 'utf8'), /<img/);
  assert.equal(await main([...args, '--height', '800'], capture), 1);
  const baseline = readManifest(path.join(root, 'before'));
  const file = path.join(root, 'before', baseline.captures[0].file);
  fs.writeFileSync(file, png(375, 901));
  assert.equal(await main(args, capture), 1);
  assert.equal(readManifest(root).comparison.status, 'invalid');
});

test('legacy summaries are archived, and unverified legacy baselines are never compared', async t => {
  const root = fixture(t);
  fs.writeFileSync(path.join(root, 'composite.html'), 'old successful evidence');
  fs.writeFileSync(path.join(root, 'snapshot-375.png'), png(375, 900));
  fs.mkdirSync(path.join(root, 'before'));
  fs.writeFileSync(path.join(root, 'before', 'snapshot-375.png'), png(375, 900));
  assert.equal(await main(['https://example.test', '--output', root, '--breakpoints', '375'], captureFixture(root)), 1);
  const manifest = readManifest(root);
  assert.equal(manifest.comparison.status, 'invalid');
  assert.equal(fs.readFileSync(path.join(root, manifest.archivedPrevious, 'composite.html'), 'utf8'), 'old successful evidence');
  assert.equal(fs.existsSync(path.join(root, 'snapshot-375.png')), true);
});
