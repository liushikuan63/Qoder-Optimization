'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { inflateSync } = require('node:zlib');
const { validatePng } = require('./snapshot.js');

const explicitBrowser = process.env.DESIGN_ASSETS_BROWSER;
const browser = explicitBrowser || (process.platform === 'win32'
  ? ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe']
  : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'])
  .find(file => fs.existsSync(file));

function pixels(buffer) {
  let at = 8, channels, width, height; const blocks = [];
  while (at < buffer.length) {
    const size = buffer.readUInt32BE(at), type = buffer.toString('ascii', at + 4, at + 8), data = buffer.subarray(at + 8, at + 8 + size);
    if (type === 'IHDR') { width = data.readUInt32BE(); height = data.readUInt32BE(4); assert.equal(data[8], 8); channels = { 2: 3, 6: 4 }[data[9]]; assert.ok(channels); assert.equal(data[12], 0); }
    if (type === 'IDAT') blocks.push(data);
    at += size + 12;
  }
  const raw = inflateSync(Buffer.concat(blocks)), stride = width * channels, out = Buffer.alloc(stride * height);
  const paeth = (a, b, c) => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
  for (let y = 0; y < height; y++) for (let x = 0; x < stride; x++) {
    const index = y * stride + x, a = x >= channels ? out[index - channels] : 0, b = y ? out[index - stride] : 0, c = y && x >= channels ? out[index - stride - channels] : 0;
    const filter = raw[y * (stride + 1)], value = raw[y * (stride + 1) + 1 + x];
    out[index] = (value + [0, a, b, Math.floor((a + b) / 2), paeth(a, b, c)][filter]) & 255;
  }
  return (x, y) => [...out.subarray((y * width + x) * channels, (y * width + x) * channels + 3)];
}

function cli(args, timeout = 20000) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, 'snapshot.js'), ...args], { windowsHide: true, env: { ...process.env, RESPONSIVE_BROWSER: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; }); child.stderr.on('data', chunk => { stderr += chunk; });
    const timer = setTimeout(() => { child.kill(); reject(new Error(`Snapshot CLI exceeded ${timeout}ms: ${stdout}\n${stderr}`)); }, timeout);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}

test('capture waits for delayed browser exit before removing its profile', async t => {
  const processes = require('node:child_process');
  const { PassThrough } = require('node:stream');
  const child = new (require('node:events').EventEmitter)();
  Object.assign(child, { pid: 99999999, exitCode: null, signalCode: null, stderr: new PassThrough() });
  t.mock.method(processes, 'spawn', () => {
    setImmediate(() => child.stderr.write('DevTools listening on ws://invalid.example/fixture\n'));
    return child;
  });
  t.mock.method(processes, 'spawnSync', () => ({ status: 0 }));
  t.mock.method(process, 'kill', () => true);
  const timer = setTimeout(() => {
    child.exitCode = 0;
    child.emit('exit', 0);
  }, 1750);
  t.after(() => clearTimeout(timer));
  const { captureChromium } = require('./capture-chromium.js');
  await assert.rejects(captureChromium({ browser: process.execPath, url: 'http://localhost/', width: 375 }), error => {
    assert.match(error.message, /did not use loopback/);
    const metadata = error.captureMetadata;
    assert.equal(metadata.browserClosed, true, error.message);
    assert.equal(metadata.profileRemoved, true);
    assert.equal(fs.existsSync(metadata.profileDirectory), false);
    return true;
  });
});

test('native Chromium captures real full-page pixels with SSE, enforces failures and cleans its own session', { skip: !browser, timeout: 90000 }, async t => {
  if (explicitBrowser) assert.ok(fs.existsSync(explicitBrowser), 'DESIGN_ASSETS_BROWSER must name an installed executable');
  const parent = process.env.DESIGN_ASSETS_EVIDENCE || os.tmpdir(); fs.mkdirSync(parent, { recursive: true });
  const root = fs.mkdtempSync(path.join(parent, 'responsive-snapshot-'));
  const observations = [];
  let sseOpened = 0, sseClosed = 0;
  const server = http.createServer((req, res) => {
    const route = new URL(req.url, 'http://localhost').pathname;
    if (route === '/sse') { sseOpened++; res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(': connected\n\n'); req.on('close', () => { sseClosed++; }); return; }
    if (route === '/hang') return;
    if (route === '/missing') { res.writeHead(404); return res.end('missing'); }
    if (route === '/late-missing') { res.writeHead(404, { 'content-type': 'text/html' }); return res.end('<h1 id="ready">Final missing page</h1>'); }
    if (route === '/client-404' || route === '/client-200') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(`<script>setTimeout(()=>location.replace('${route === '/client-404' ? '/late-missing' : '/page'}'),120)</script>`); }
    if (route === '/redirect') { res.writeHead(302, { location: '/page' }); return res.end(); }
    if (route === '/page') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(`<!doctype html><meta charset="utf-8"><title>Snapshot 中文</title><style>html,body{margin:0}body{height:1200px;background:white}.top{height:100px;background:rgb(220,40,40)}.bottom{position:absolute;top:1100px;height:100px;width:100%;background:rgb(30,80,200)}</style><div class="top"></div><h1>真实页面 中文</h1><div class="bottom"></div><script>new EventSource('/sse');setTimeout(()=>document.body.dataset.ready='yes',120);</script>`); }
    res.writeHead(500); res.end('unexpected fixture route');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    fs.writeFileSync(path.join(root, 'report.json'), JSON.stringify({ browser, source: __dirname, observations, sseOpened, sseClosed }, null, 2));
    console.log(`SNAPSHOT_EVIDENCE ${root}`);
    if (!process.env.DESIGN_ASSETS_EVIDENCE) fs.rmSync(root, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const output = path.join(root, 'shots 中文 & space');
  const result = await cli([base + '/page?q="quoted"&literal=$(whoami)&tick=`safe`', '--browser', browser, '--height', '600', '--wait-for', '[data-ready="yes"]', '--breakpoints', '375,768', '--output', output, '--timeout', '10000']);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  const manifest = JSON.parse(fs.readFileSync(path.join(output, 'manifest.json'), 'utf8'));
  for (const entry of manifest.captures) {
    const buffer = fs.readFileSync(path.join(output, entry.file));
    assert.deepEqual(validatePng(buffer, { width: entry.width, height: 1200 }), { width: entry.width, height: 1200 });
    const pixel = pixels(buffer);
    assert.deepEqual(pixel(20, 20), [220, 40, 40]); assert.deepEqual(pixel(20, 1190), [30, 80, 200]);
    assert.equal(entry.metadata.httpStatus, 200); assert.equal(entry.metadata.browserClosed, true); assert.equal(entry.metadata.profileRemoved, true);
    assert.equal(fs.existsSync(entry.metadata.profileDirectory), false);
    assert.throws(() => process.kill(entry.metadata.browserPid, 0), /ESRCH/);
    observations.push({ width: entry.width, height: entry.png.height, topPixel: pixel(20, 20), bottomPixel: pixel(20, 1190), metadata: entry.metadata });
  }
  assert.equal(sseOpened, 2); assert.equal(sseClosed, 2);
  for (const [name, route, extra, error] of [
    ['http404', '/missing', [], /HTTP 404/],
    ['client-http404', '/client-404', ['--wait-for', '#ready'], /HTTP 404/],
    ['selector', '/page', ['--wait-for', '.never-present', '--timeout', '2500'], /selector.*timed out|timed out.*selector/i],
    ['invalid-selector', '/page', ['--wait-for', '['], /selector|SyntaxError/i],
    ['navigation-timeout', '/hang', ['--timeout', '2500'], /timed out/i],
    ['refused', 'http://127.0.0.1:1/', [], /navigation.*failed|ERR_UNSAFE_PORT|ERR_CONNECTION_REFUSED/i],
  ]) {
    const folder = path.join(root, name), start = Date.now();
    const failure = await cli([route.startsWith('http') ? route : base + route, '--browser', browser, '--height', '600', '--breakpoints', '375', '--output', folder, ...extra]);
    assert.equal(failure.code, 1, failure.stdout + failure.stderr);
    const failed = JSON.parse(fs.readFileSync(path.join(folder, 'manifest.json'), 'utf8'));
    assert.equal(failed.status, 'failed'); assert.match(failed.captures[0].error, error);
    assert.equal(failed.captures[0].metadata.browserClosed, true, name + ': ' + failed.captures[0].error);
    assert.equal(failed.captures[0].metadata.profileRemoved, true, name + ': ' + failed.captures[0].error);
    assert.equal(fs.existsSync(failed.captures[0].metadata.profileDirectory), false);
    assert.throws(() => process.kill(failed.captures[0].metadata.browserPid, 0), /ESRCH/);
    assert.doesNotMatch(fs.readFileSync(path.join(folder, 'composite.html'), 'utf8'), /<img/);
    observations.push({ case: name, elapsedMs: Date.now() - start, error: failed.captures[0].error, metadata: failed.captures[0].metadata });
  }
  const redirected = await cli([base + '/redirect', '--browser', browser, '--height', '600', '--breakpoints', '375', '--output', path.join(root, 'redirect')]);
  assert.equal(redirected.code, 0, redirected.stdout + redirected.stderr);
  const redirectedManifest = JSON.parse(fs.readFileSync(path.join(root, 'redirect', 'manifest.json'), 'utf8'));
  assert.equal(redirectedManifest.captures[0].metadata.finalUrl, base + '/page');
  const clientRedirect = await cli([base + '/client-200', '--browser', browser, '--height', '600', '--wait-for', '[data-ready="yes"]', '--breakpoints', '375', '--output', path.join(root, 'client-200')]);
  assert.equal(clientRedirect.code, 0, clientRedirect.stdout + clientRedirect.stderr);
  const clientManifest = JSON.parse(fs.readFileSync(path.join(root, 'client-200', 'manifest.json'), 'utf8'));
  assert.equal(clientManifest.captures[0].metadata.finalUrl, base + '/page');
  assert.equal(clientManifest.captures[0].metadata.httpStatus, 200);
});
