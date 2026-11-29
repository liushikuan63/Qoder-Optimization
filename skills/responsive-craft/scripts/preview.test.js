'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'responsive-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'site');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><body>Preview fixture</body>');
  return { dir, root };
}

function launch(t, args, env = {}) {
  const child = spawn(process.execPath, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  const pids = new Set();
  child.stdout.on('data', data => {
    output += data;
    for (const match of output.matchAll(/PREVIEW_CHILD:(\d+)/g)) pids.add(Number(match[1]));
  });
  child.stderr.on('data', data => { output += data; });
  t.after(async () => {
    for (const pid of pids) { try { process.kill(pid); } catch {} }
    if (child.exitCode !== null || child.signalCode !== null) return;
    await new Promise(resolve => { child.once('exit', resolve); child.kill(); });
  });
  return {
    child,
    wait(pattern) {
      return new Promise((resolve, reject) => {
        const check = () => {
          const match = output.match(pattern);
          if (match) finish(null, match);
        };
        const exit = code => finish(new Error(`Preview exited (${code}): ${output}`));
        const timer = setTimeout(() => finish(new Error(`Preview startup timed out: ${output}`)), 10000);
        const finish = (err, match) => {
          clearTimeout(timer);
          child.stdout.off('data', check);
          child.off('exit', exit);
          err ? reject(err) : resolve(match);
        };
        child.stdout.on('data', check);
        child.once('exit', exit);
        check();
      });
    },
  };
}

function request(port, route, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: route, ...options }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', data => { body += data; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.setTimeout(1500, () => req.destroy(new Error('Request timed out')));
    req.end();
  });
}

async function server(t, root) {
  const process = launch(t, [path.join(__dirname, 'serve-static.js'), root, '0', '--preview']);
  return Number((await process.wait(/SERVING_PORT:(\d+)/))[1]);
}

test('serves preview in memory and rejects unsafe paths without crashing', async t => {
  const { dir, root } = fixture(t);
  fs.writeFileSync(path.join(dir, 'private.txt'), 'private fixture');
  fs.writeFileSync(path.join(root, '_responsive-preview.html'), '<body>Project-owned file</body>');
  const port = await server(t, root);
  const index = await request(port, '/');
  assert.equal(index.status, 200);
  assert.match(index.body, /Preview fixture/);
  assert.match(index.body, /EventSource/);
  assert.equal(index.headers['access-control-allow-origin'], undefined);
  assert.match((await request(port, '/__responsive_preview__')).body, /Responsive Preview/);
  assert.match((await request(port, '/_responsive-preview.html')).body, /Project-owned file/);
  assert.equal((await request(port, '/missing.html')).status, 404);
  assert.equal((await request(port, '/%2e%2e/private.txt')).status, 403);
  assert.equal((await request(port, '/%E0%A4%A')).status, 400);
  assert.equal((await request(port, '/%00')).status, 400);
  assert.equal((await request(port, '/', { method: 'POST' })).status, 405);
  assert.equal((await request(port, '/', { method: 'HEAD' })).body, '');
  assert.equal((await request(port, '/')).status, 200);
});

test('does not serve an outside directory through a junction or symlink', async t => {
  const { dir, root } = fixture(t);
  const outside = path.join(dir, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'not public');
  fs.symlinkSync(outside, path.join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  const port = await server(t, root);
  assert.equal((await request(port, '/linked/secret.txt')).status, 403);
});

test('rejects non-loopback Host headers', async t => {
  const { root } = fixture(t);
  const port = await server(t, root);
  assert.equal((await request(port, '/', { headers: { host: `localhost:${port}` } })).status, 200);
  for (const host of [`attacker.example:${port}`, `localhost.attacker.example:${port}`]) {
    assert.equal((await request(port, '/', { headers: { host } })).status, 403);
  }
});

test('binds only to the loopback interface', async t => {
  const { root } = fixture(t);
  const port = await server(t, root);
  const address = Object.values(os.networkInterfaces()).flat().find(value => value && !value['internal'] && value.family === 'IPv4');
  if (!address) return t.skip('No non-loopback IPv4 interface is available');
  await assert.rejects(request(port, '/', { hostname: address.address }));
});

test('launcher preserves existing project files and encodes special filenames', async t => {
  const { root } = fixture(t);
  const sentinel = path.join(root, '_responsive-preview.html');
  const original = '<!doctype html><body>Do not overwrite me</body>';
  fs.writeFileSync(sentinel, original);
  const filename = 'page #1 & 2.html';
  fs.writeFileSync(path.join(root, filename), '<body>Special filename</body>');
  const wrapper = `
    const cp = require('node:child_process');
    const spawn = cp.spawn;
    cp.spawn = (...args) => {
      const child = spawn(...args);
      console.log('PREVIEW_CHILD:' + child.pid);
      return child;
    };
    const [entry, ...args] = process.argv.slice(1);
    process.argv = [process.execPath, entry, ...args];
    require(entry);
  `;
  const launched = launch(t, ['-e', wrapper, path.join(__dirname, 'preview.js'), path.join(root, filename), '--breakpoints', '375,768', '--sizes', '320x568,1366X768'], {
    RESPONSIVE_PREVIEW_NO_OPEN: '1', RESPONSIVE_PREVIEW_PORT: '0',
  });
  const preview = new URL((await launched.wait(/Preview: (http:\/\/\S+)/))[1]);
  assert.equal(preview.searchParams.get('breakpoints'), '375,768');
  assert.equal(preview.searchParams.get('sizes'), '320x568,1366X768');
  const target = new URL(preview.searchParams.get('url'));
  assert.equal(target.pathname, '/' + encodeURIComponent(filename));
  assert.match((await request(Number(target.port), target.pathname)).body, /Special filename/);
  assert.equal(fs.readFileSync(sentinel, 'utf8'), original);
  const closed = new Promise(resolve => launched.child.once('exit', resolve));
  launched.child.kill();
  await closed;
  assert.equal(fs.readFileSync(sentinel, 'utf8'), original);
});

test('appended live reload preserves body-like text inside scripts and comments', async t => {
  const { root } = fixture(t);
  const original = '<!doctype html><body><!-- </body> --><script>window.marker = "</body>";</script></body>';
  fs.writeFileSync(path.join(root, 'index.html'), original);
  const port = await server(t, root);
  const response = await request(port, '/');
  assert.ok(response.body.startsWith(original));
  const scripts = [...response.body.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 2);
  const context = { window: {} };
  vm.runInNewContext(scripts[0][1], context);
  assert.equal(context.window.marker, '</body>');
  assert.match(scripts[1][1], /EventSource/);
});

test('launcher rejects missing, empty and malformed viewport options before starting a server', t => {
  const { root } = fixture(t);
  const entry = path.join(__dirname, 'preview.js');
  const cases = [
    ['--sizes'], ['--sizes', ''], ['--sizes', ' '], ['--sizes', '320x0'],
    ['--sizes', '320x568,invalid'], ['--sizes', '--breakpoints', '375'],
    ['--breakpoints'], ['--breakpoints', ''], ['--breakpoints', '375oops'],
    ['--breakpoints', '8193'], ['--breakpoints', Array(17).fill('375').join(',')],
  ];
  for (const args of cases) {
    const result = spawnSync(process.execPath, [entry, root, ...args], {
      encoding: 'utf8', timeout: 2000,
      env: { ...process.env, RESPONSIVE_PREVIEW_NO_OPEN: '1' },
    });
    assert.equal(result.error, undefined, JSON.stringify(args));
    assert.equal(result.status, 1, JSON.stringify(args));
    assert.match(result.stderr, /Invalid --(?:sizes|breakpoints)/);
    assert.doesNotMatch(result.stdout, /SERVING_PORT:/);
  }
});

test('launcher reports unknown arguments and startup errors while preserving project files', t => {
  const { root } = fixture(t);
  const entry = path.join(__dirname, 'preview.js');
  const sentinel = path.join(root, '_responsive-preview.html');
  fs.writeFileSync(sentinel, 'project-owned content');
  for (const args of [[root, '--size', '390x844'], [root, 'extra-target']]) {
    const result = spawnSync(process.execPath, [entry, ...args], {
      encoding: 'utf8', timeout: 2000,
      env: { ...process.env, RESPONSIVE_PREVIEW_NO_OPEN: '1' },
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Unexpected argument/);
    assert.doesNotMatch(result.stdout, /SERVING_PORT:/);
  }
  const failed = spawnSync(process.execPath, [entry, root], {
    encoding: 'utf8', timeout: 2000,
    env: { ...process.env, RESPONSIVE_PREVIEW_NO_OPEN: '1', RESPONSIVE_PREVIEW_PORT: 'invalid' },
  });
  assert.equal(failed.error, undefined);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /Port must be an integer/);
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'project-owned content');
});

test('live reload ignores the handshake and reloads only on a file-change event', async t => {
  const { root } = fixture(t);
  const port = await server(t, root);
  const index = await request(port, '/');
  const injected = index.body.match(/<script>([\s\S]*?)<\/script>/)[1];
  let source;
  let reloads = 0;
  let closes = 0;
  let connections = 0;
  const lifecycle = {};
  const browserWindow = { addEventListener(name, handler) { lifecycle[name] = handler; } };
  browserWindow.top = browserWindow;
  vm.runInNewContext(injected, {
    window: browserWindow,
    EventSource: class { constructor() { source = this; connections++; } close() { closes++; } },
    location: { reload() { reloads++; } },
  });
  source.onerror?.({ type: 'error' });
  assert.equal(closes, 0, 'Transient errors must preserve native EventSource reconnection');
  source.onmessage({ data: 'connected' });
  assert.equal(reloads, 0);
  source.onmessage({ data: 'reload' });
  assert.equal(reloads, 1);
  lifecycle.pagehide();
  assert.equal(closes, 1, 'Page navigation must close the old SSE connection');
  lifecycle.pageshow();
  lifecycle.pageshow();
  assert.equal(connections, 2, 'BFCache restoration reconnects only once');
  lifecycle.pagehide();
  assert.equal(closes, 2);
  vm.runInNewContext(injected, {
    window: { top: { __responsivePreviewOwner: true } },
    EventSource: class { constructor() { throw new Error('Preview child must not open an SSE connection'); } },
  });
  assert.equal((await request(port, '/__reload', { method: 'POST' })).status, 405);
  assert.equal((await request(port, '/__reload', { method: 'HEAD' })).body, '');
  await new Promise((resolve, reject) => {
    let received = '';
    let changed = false;
    const req = http.get({ hostname: '127.0.0.1', port, path: '/__reload' }, res => {
      res.setEncoding('utf8');
      res.on('data', data => {
        received += data;
        if (!changed) {
          if (!received.includes(': connected\n\n')) return;
          changed = true;
          fs.writeFileSync(path.join(root, 'change.txt'), 'trigger reload');
        }
        if (received.includes('data: reload\n\n')) {
          req.destroy();
          resolve();
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(2000, () => req.destroy(new Error('No live-reload event received')));
  });
});

const html = fs.readFileSync(path.join(__dirname, 'preview.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
function params(query) {
  const initialization = script.lastIndexOf('    // Initialize');
  return vm.runInNewContext(script.slice(0, initialization) + '\ngetParams()', {
    URLSearchParams, URL, window: { location: { search: query }, addEventListener() {} },
  });
}

test('scaled slots reclaim layout space and recompute on resize without changing iframe dimensions', () => {
  const frames = [
    { offsetWidth: 322, offsetHeight: 603 },
    { offsetWidth: 770, offsetHeight: 1059 },
    { offsetWidth: 1368, offsetHeight: 803 },
  ].map(size => ({ ...size, dataset: { fixedHeight: 'true' }, style: {}, parentElement: { style: {} } }));
  const container = { clientWidth: 1000, clientHeight: 600 };
  const button = { setAttribute(name, value) { this[name] = value; } };
  let resize;
  const context = vm.createContext({
    window: { addEventListener(type, listener) { if (type === 'resize') resize = listener; } },
    document: {
      querySelectorAll() { return frames; },
      getElementById(id) { return id === 'viewports' ? container : button; },
    },
  });
  vm.runInContext(script.slice(0, script.lastIndexOf('    // Initialize')) + '\ntoggleScale()', context);
  const occupiedWidth = () => frames.reduce((sum, frame) => sum + parseFloat(frame.parentElement.style.width), 64);
  assert.equal(button['aria-pressed'], 'true');
  assert.ok(Math.abs(occupiedWidth() - 1000) < 0.01);
  container.clientWidth = 375;
  resize();
  assert.ok(Math.abs(occupiedWidth() - 375) < 0.01);
  assert.deepEqual(frames.map(frame => frame.offsetWidth), [322, 770, 1368]);
  vm.runInContext('toggleScale()', context);
  assert.equal(button['aria-pressed'], 'false');
  assert.equal(frames[2].parentElement.style.width, '1368px');
  assert.equal(frames[2].style.transform, '');
});

test('viewport parser accepts exact dimensions and reports invalid input instead of silently dropping it', () => {
  assert.equal(params('?sizes=1366x768,1280x720').breakpoints[1].height, 720);
  assert.equal(params('?breakpoints=320,768,1920').breakpoints[2].width, 1920);
  assert.equal(params('').breakpoints.length, 4);
  for (const query of ['?breakpoints=0', '?breakpoints=-1', '?breakpoints=375oops', '?breakpoints=9000', '?sizes=1366x0', '?sizes=1366x768,invalid', '?breakpoints=', '?breakpoints=' + Array(17).fill('375').join(',')]) {
    assert.match(params(query).error, /Invalid viewport sizes/, query);
  }
});
