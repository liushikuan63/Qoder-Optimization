import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CHROME_STARTUP_MS } from './chrome-profile.mjs';

const skill = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chrome = [process.env.DESIGN_ASSETS_BROWSER, process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => p && fs.existsSync(p));
const browserTest = { skip: !chrome, timeout: CHROME_STARTUP_MS + 30000 };
const tools = {
  layout: 'assets/layout/check.mjs', backgrounds: 'assets/backgrounds/check.mjs',
  scenes: 'assets/scenes/_demo/shoot.mjs', posters: 'assets/objects/product-render/make-posters.mjs',
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const put = (base, name, text) => { const file = path.join(base, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
const copy = (base, name) => { const file = path.join(base, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.copyFileSync(path.join(skill, name), file); };
const canvas = `const canvas=document.createElement('canvas');canvas.width=64;canvas.height=48;const ctx=canvas.getContext('2d');ctx.fillStyle='rgb(210,35,45)';ctx.fillRect(0,0,64,48);`;

function fixture(kind) {
  const parent = process.env.DESIGN_ASSETS_EVIDENCE ? path.resolve(process.env.DESIGN_ASSETS_EVIDENCE) : os.tmpdir();
  fs.mkdirSync(parent, { recursive: true });
  const base = fs.mkdtempSync(path.join(parent, 'asset-tools-')), root = path.join(base, 'skill');
  copy(root, tools[kind]); copy(root, 'scripts/local-static.mjs'); copy(root, 'scripts/chrome-profile.mjs');
  const profile = path.join(base, 'profile parent');
  put(profile, 'user-settings', 'keep settings'); put(profile, 'DevToolsActivePort', 'keep endpoint');
  let served = root, args, shot;
  if (kind === 'layout') {
    copy(root, 'assets/layout/layout-check.js'); copy(root, 'assets/layout/heroes.json');
    put(root, 'page/index.html', '<!doctype html><html data-ready="1"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;background:rgb(210,35,45)}.wrap{width:280px;margin:auto}section{min-height:240px}</style><main><section><div class="wrap">Fixture</div></section></main></html>');
    served = path.join(root, 'page'); shot = path.join(base, 'shots', 'first-320.png');
    args = ['--url', path.join(served, 'index.html'), '--sizes', '320x240', '--no-stress', '--shots', path.dirname(shot), '--json'];
  } else if (kind === 'backgrounds') {
    put(root, 'assets/backgrounds/index.json', JSON.stringify({ grounds: [{ id: 'plain', textZone: [0, 0, 1, 1] }] }));
    put(root, 'library/palettes.json', JSON.stringify([{ id: 'fixture' }]));
    put(root, 'scripts/start.mjs', `import fs from 'node:fs'; const h=process.argv[process.argv.indexOf('--history')+1];fs.writeFileSync(h,'fixture history');console.log('--p-ink: #000000; --p-muted: #222222;');`);
    put(root, 'assets/backgrounds/check.html', '<!doctype html><style>html,body{margin:0;background:white}.box{width:800px;height:900px;background:white}.pi,.pm{color:black;display:none}</style><div class="box" data-g="plain"><i class="pi"></i><i class="pm"></i></div><script>window.tasteBackgrounds={detect(){}}</script>');
    shot = path.join(base, 'shots', 'fixture-sand.png');
    args = ['--palettes', 'fixture', '--grounds', 'plain', '--lit', 'sand', '--save', path.dirname(shot)];
  } else if (kind === 'scenes') {
    put(root, 'fixture.html', `<!doctype html><script>${canvas}window.__out=canvas.toDataURL('image/png')</script>`);
    shot = path.join(base, 'scene.png'); args = ['make', '--html', '/fixture.html', '--save', shot];
  } else {
    // Keep the maintenance CLI real; a tiny renderer fixture avoids an expensive material build.
    put(root, 'assets/objects/product-render/build.js', 'export function build(spec){return {spec,problems(){return []},fit:{ex:[1,1,1]}}}');
    put(root, 'assets/objects/spec.json', JSON.stringify({ id: 'fixture', parts: [] }));
    put(root, 'assets/objects/product-render/make-posters.html', `<!doctype html><script>${canvas}window.__files={'fixture.png':canvas.toDataURL('image/png')};window.__report=[];window.__manifest=null;document.documentElement.dataset.ready='1'</script>`);
    served = path.join(root, 'assets/objects'); shot = path.join(served, 'fixture.png');
    args = [path.join(served, 'spec.json'), '--timeout', '0.1'];
  }
  put(served, 'health.txt', 'healthy');
  const outside = path.join(base, 'outside'); put(outside, 'secret.txt', 'outside marker');
  fs.symlinkSync(outside, path.join(served, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
  return { base, root, served, profile, shot, args: [...args, '--profile', profile] };
}

// Observe real resources without replacing the server, browser or screenshot implementation.
const observer = `import http from 'node:http';import cp from 'node:child_process';import {syncBuiltinESMExports} from 'node:module';
const create=http.createServer;http.createServer=function(...args){const server=create.apply(this,args);server.on('listening',()=>process.send?.({type:'listen',address:server.address()}));return server};
const spawn=cp.spawn;cp.spawn=function(file,args,options){if(args.some(a=>a.startsWith('--user-data-dir=')))process.send?.({type:'spawn-attempt',args});const child=spawn.call(this,file,args,options);if(args.some(a=>a.startsWith('--user-data-dir=')))child.once('spawn',()=>process.send?.({type:'browser',pid:child.pid,args}));return child};syncBuiltinESMExports();`;
function launch(f, kind, browser = chrome) {
  const child = spawn(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(observer), path.join(f.root, tools[kind]), ...f.args], {
    cwd: f.base, windowsHide: true, env: { ...process.env, CHROME_PATH: browser }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let output = ''; const messages = [];
  child.stdout.on('data', x => { output += x; }); child.stderr.on('data', x => { output += x; }); child.on('message', x => messages.push(x));
  const done = new Promise((resolve, reject) => { child.once('error', reject); child.once('close', (code, signal) => resolve({ code, signal, output, messages })); });
  return { child, done, messages, output: () => output };
}
function kill(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  try { if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); else process.kill(pid, 'SIGKILL'); } catch { /* exited */ }
}
function alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }
async function finish(run, ms = CHROME_STARTUP_MS + 15000) {
  let timer;
  try { return await Promise.race([run.done, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('maintenance CLI timed out\n' + run.output())), ms); })]); }
  finally { clearTimeout(timer); }
}
async function address(run) {
  for (let i = 0; i < 100; i++) { const value = run.messages.find(m => m.type === 'listen'); if (value) return value.address; if (run.child.exitCode !== null) break; await sleep(50); }
  throw new Error('server did not listen\n' + run.output());
}
async function request(port, route) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: route, agent: false }, res => { let body = ''; res.on('data', x => { body += x; }); res.on('end', () => resolve({ status: res.statusCode, body })); });
    req.setTimeout(3000, () => req.destroy(new Error('request timeout'))); req.on('error', reject);
  });
}
function assertPreserved(f, run) {
  assert.equal(fs.readFileSync(path.join(f.profile, 'user-settings'), 'utf8'), 'keep settings');
  assert.equal(fs.readFileSync(path.join(f.profile, 'DevToolsActivePort'), 'utf8'), 'keep endpoint');
  assert.deepEqual(fs.readdirSync(f.profile).sort(), ['DevToolsActivePort', 'user-settings']);
  const browser = run.messages.find(m => m.type === 'browser') || run.messages.find(m => m.type === 'spawn-attempt');
  assert.ok(browser, 'browser launch was observed');
  const profile = browser.args.find(a => a.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);
  assert.notEqual(profile, f.profile); assert.equal(path.dirname(profile), fs.realpathSync(f.profile));
  assert.equal(fs.existsSync(profile), false, 'owned child profile was removed');
  if (browser.pid) assert.equal(alive(browser.pid), false, 'only the launched browser has exited');
}
function assertPNG(file, width, height, rgb) {
  const bytes = fs.readFileSync(file);
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(bytes.readUInt32BE(16), width); assert.equal(bytes.readUInt32BE(20), height);
  const compressed = []; let ended = false;
  for (let offset = 8; offset < bytes.length;) {
    const n = bytes.readUInt32BE(offset), type = bytes.toString('ascii', offset + 4, offset + 8);
    assert.ok(offset + n + 12 <= bytes.length);
    assert.equal(zlib.crc32(bytes.subarray(offset + 4, offset + n + 8)), bytes.readUInt32BE(offset + n + 8));
    if (type === 'IDAT') compressed.push(bytes.subarray(offset + 8, offset + n + 8));
    offset += n + 12; if (type === 'IEND') { ended = true; assert.equal(offset, bytes.length); }
  }
  assert.ok(ended); assert.equal(bytes[24], 8); assert.equal(bytes[28], 0); assert.ok([2, 6].includes(bytes[25]));
  const channels = bytes[25] === 6 ? 4 : 3, pixels = zlib.inflateSync(Buffer.concat(compressed));
  assert.equal(pixels.length, (width * channels + 1) * height);
  // On the first row, the first pixel has no left or previous pixel for any PNG filter.
  assert.ok(pixels[0] <= 4); assert.deepEqual([...pixels.subarray(1, 4)], rgb);
}
function cleanup(f, run) {
  if (run.child.exitCode === null) kill(run.child.pid);
  for (const m of run.messages) if (m.type === 'browser' && alive(m.pid)) kill(m.pid);
  if (!process.env.DESIGN_ASSETS_EVIDENCE) fs.rmSync(f.base, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
}

for (const kind of Object.keys(tools)) {
  test(`${kind}: real CLI serves only its root, survives bad URLs, captures and cleans its child profile`, browserTest, async t => {
    const f = fixture(kind), run = launch(f, kind); t.after(() => cleanup(f, run));
    const endpoint = await address(run); assert.equal(endpoint.address, '127.0.0.1');
    const escape = await request(endpoint.port, '/escape/secret.txt');
    let malformed; try { malformed = await request(endpoint.port, '/%'); } catch (error) { malformed = { error: error.code }; }
    let healthy; try { healthy = await request(endpoint.port, '/health.txt'); } catch (error) { healthy = { error: error.code }; }
    assert.equal(escape.status, 403, JSON.stringify(escape));
    assert.equal(malformed.status, 400, JSON.stringify(malformed));
    assert.deepEqual(healthy, { status: 200, body: 'healthy' });
    const result = await finish(run); assert.ok(kind === 'layout' ? [0, 1].includes(result.code) : result.code === 0, result.output);
    const size = kind === 'layout' ? [320, 240] : kind === 'backgrounds' ? [400, 450] : [64, 48];
    assertPNG(f.shot, ...size, kind === 'backgrounds' ? [255, 255, 255] : [210, 35, 45]); assertPreserved(f, run);
    if (process.env.DESIGN_ASSETS_EVIDENCE) put(f.base, 'report.json', JSON.stringify({ kind, result, endpoint, escape, malformed, healthy, shot: f.shot, size }, null, 2));
  });
  test(`${kind}: a browser spawn error is nonzero and cleans the child without touching its parent`, { timeout: 15000 }, async t => {
    const f = fixture(kind), run = launch(f, kind, f.profile); t.after(() => cleanup(f, run));
    const result = await finish(run, 10000); assert.notEqual(result.code, 0); assert.match(result.output, /spawn|EACCES|EPERM|ENOENT/i);
    assertPreserved(f, run);
  });
  test(`${kind}: HTTP 404 is a navigation failure, never a successful screenshot`, browserTest, async t => {
    const f = fixture(kind); let endpoint;
    if (kind === 'layout') {
      endpoint = http.createServer((req, res) => { res.writeHead(404); res.end('missing fixture'); });
      await new Promise(resolve => endpoint.listen(0, '127.0.0.1', resolve));
      f.args[f.args.indexOf('--url') + 1] = `http://127.0.0.1:${endpoint.address().port}/missing`;
    } else {
      const page = kind === 'backgrounds' ? 'assets/backgrounds/check.html' : kind === 'scenes' ? 'fixture.html' : 'assets/objects/product-render/make-posters.html';
      fs.unlinkSync(path.join(f.root, page));
    }
    const run = launch(f, kind); t.after(() => { endpoint?.close(); endpoint?.closeAllConnections(); cleanup(f, run); });
    const result = await finish(run); assert.notEqual(result.code, 0, result.output); assert.match(result.output, /HTTP 404/);
    assert.equal(fs.existsSync(f.shot), false); assertPreserved(f, run);
  });
}

test('layout: a closed loopback endpoint fails navigation and cleans up', browserTest, async t => {
  const endpoint = http.createServer(); await new Promise(resolve => endpoint.listen(0, '127.0.0.1', resolve));
  const port = endpoint.address().port; await new Promise(resolve => endpoint.close(resolve));
  const f = fixture('layout'); f.args[f.args.indexOf('--url') + 1] = `http://127.0.0.1:${port}/refused`;
  const run = launch(f, 'layout'); t.after(() => cleanup(f, run));
  const result = await finish(run); assert.notEqual(result.code, 0); assert.match(result.output, /Navigation failed: net::ERR_(?:CONNECTION_REFUSED|INVALID_HTTP_RESPONSE|EMPTY_RESPONSE)/);
  assert.equal(fs.existsSync(f.shot), false); assertPreserved(f, run);
});

test('scenes: a scene that never announces readiness fails instead of reporting a probe result', browserTest, async t => {
  const f = fixture('scenes');
  put(f.root, 'assets/scenes/fixture/demo.html', '<!doctype html><section data-big-scene="fixture" style="height:600px">Not ready</section>');
  f.args = ['probe', '--only', 'fixture', '--expr', '42', '--profile', f.profile, '--w', '320'];
  const run = launch(f, 'scenes'); t.after(() => cleanup(f, run));
  const result = await finish(run); assert.notEqual(result.code, 0, result.output); assert.match(result.output, /Scene readiness timed out/);
  assertPreserved(f, run);
});
