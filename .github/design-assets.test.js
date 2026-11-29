'use strict';
// Real browser regressions; no packages or external services. Set DESIGN_ASSETS_BROWSER to
// a Chromium executable to require a run, and DESIGN_ASSETS_EVIDENCE to keep screenshots.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn, spawnSync } = require('node:child_process');
const assets = path.resolve(__dirname, '../skills/design-taste-frontend/assets');

function findBrowser() {
  if (process.env.DESIGN_ASSETS_BROWSER) {
    assert.ok(fs.existsSync(process.env.DESIGN_ASSETS_BROWSER), 'DESIGN_ASSETS_BROWSER must name an installed executable');
    return process.env.DESIGN_ASSETS_BROWSER;
  }
  const paths = process.platform === 'win32'
    ? ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe']
    : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  return paths.find(file => fs.existsSync(file));
}

const formPage = `<!doctype html><meta charset="utf-8"><title>Local form regression</title>
<form id="form" class="form" data-endpoint="/submit"><label>Name <input id="name" name="name" value="Original" required></label>
<label>Plan <select id="plan" name="plan"><option>Basic</option><option>Team</option></select></label>
<button id="default" name="action" value="send" aria-busy="false">Send</button>
<button id="second" type="submit">Another submit</button><button id="disabled" type="submit" disabled aria-busy="true">Unavailable</button>
<input id="image" type="image" alt="Image submit" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='30' height='30'/%3E">
<p data-form-status></p></form><button id="external" form="form">External submit</button>
<script>window.requests=[];window.pending=[];const originalFetch=window.fetch;window.fetch=(url,options)=>{
if(url!=='/submit')return originalFetch(url,options);
requests.push({url,method:options.method,data:[...options.body.entries()]});
return new Promise(resolve=>pending.push(ok=>resolve(new Response('{}',{status:ok?200:503,headers:{'content-type':'application/json'}}))));
};window.finish=ok=>pending.shift()(ok);</script><script type="module" src="/assets/system.js"></script>`;
const navPage = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Local navigation regression</title><link rel="stylesheet" href="/assets/system.css">
<div id="shell"><header class="nav"><div class="nav__bar wrap"><a href="#main" id="brand" class="nav__logo">Brand</a>
<div class="nav__links"><div class="nav__item"><a class="nav__link" id="nav-first" href="#main">Product</a></div>
<div class="nav__item"><a class="nav__link" id="nav-last" href="#main">Pricing</a></div></div>
<button id="toggle" class="nav__toggle" type="button" aria-label="Menu" aria-expanded="false"></button></div></header>
<button id="sibling">Outside the nav, inside its wrapper</button></div>
<main id="main" style="padding:150px 20px"><h1>Page content</h1><a href="#main" id="outside">Background link</a></main>
<aside id="prior-inert" inert><button>Already unavailable</button></aside><script type="module" src="/assets/system.js"></script>`;
const motionPage = `<!doctype html><meta charset="utf-8"><title>Local motion regression</title>
<link rel="stylesheet" href="/assets/ui/base.css"><style>body{margin:24px;background:#f8fafc;color:#18212c;font:16px system-ui}
.box{position:relative;width:320px;height:110px;margin:16px;border:2px solid #34435b;padding:12px}.dot{width:26px;height:26px;margin-top:12px;background:#0065ff}</style>
<div class="box" data-ui-pause-host><span>Continuous animation</span><div id="normal"><div class="dot"></div></div></div>
<div class="box" data-ui-pause-host data-ui-cycles="2"><span>Two 3-second cycles</span><div id="finite"><div class="dot"></div></div></div>
<div class="box" data-ui-pause-host><span>Manual pause remains paused</span><div id="manual"><div class="dot"></div></div></div>
<script type="module">import {loop} from '/assets/ui/ui.js';window.starts={normal:0,finite:0,manual:0};window.controls={};
for(const id of Object.keys(starts)){const root=document.getElementById(id),dot=root.querySelector('.dot');
controls[id]=loop(root,async api=>{starts[id]++;await api.tween(3000,t=>{dot.style.transform='translateX('+(t*170)+'px)';},t=>t);},
{rest:0,still:()=>{dot.style.transform='translateX(170px)';}});}window.ready=true;</script>`;
const effectsPage = `<!doctype html><meta charset="utf-8"><title>Local effect lifecycle regression</title>
<link rel="stylesheet" href="/assets/ui/base.css"><style>body{margin:24px;background:#f8fafc;color:#18212c;font:16px system-ui}
.box{position:relative;width:320px;height:110px;margin:16px;border:2px solid #34435b;padding:12px}.dot{width:26px;height:26px;margin-top:12px;background:#0065ff}</style>
<div id="ground" class="box" data-ui-pause-host><span>Independent ground</span><div class="dot"></div></div>
<div class="box"><span>Held fragment's inner effect</span><div id="held" data-ui-still><div class="dot" data-fx-mounted></div></div></div>
<script type="module">import {loop,pausable} from '/assets/ui/ui.js';import {lifecycle} from '/assets/effects/fx.js';
const ground=document.querySelector('#ground'),held=document.querySelector('#held'),inner=held.querySelector('.dot');
window.groundFx=lifecycle(ground,{draw:t=>ground.querySelector('.dot').style.transform='translateX('+(t*100)+'px)'});
window.removeGroundPause=pausable(ground,groundFx);
window.heldLoop=loop(held,async api=>{await api.wait(3000);});
window.heldFx=inner.__fx=lifecycle(inner,{draw:t=>inner.style.transform='translateX('+(t*100)+'px)'});heldFx.pause();
document.documentElement.dataset.ready='1';</script>`;

async function browserSession() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qoder-design-assets-'));
  const evidence = process.env.DESIGN_ASSETS_EVIDENCE ? path.resolve(process.env.DESIGN_ASSETS_EVIDENCE) : dir;
  fs.mkdirSync(evidence, { recursive: true });
  const pages = { '/form': formPage, '/nav': navPage, '/motion': motionPage, '/effects': effectsPage };
  const server = http.createServer((req, res) => {
    const key = new URL(req.url, 'http://localhost').pathname;
    if (pages[key]) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages[key]); }
    if (key.startsWith('/assets/')) {
      const file = path.resolve(assets, key.slice(8));
      const rel = path.relative(assets, file);
      if (!rel.startsWith('..') && !path.isAbsolute(rel) && fs.existsSync(file) && fs.statSync(file).isFile()) {
        res.writeHead(200, { 'content-type': file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' });
        return fs.createReadStream(file).pipe(res);
      }
    }
    res.writeHead(404); res.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = spawn(findBrowser(), ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--disable-features=OptimizationHints,MediaRouter',
    '--remote-debugging-port=0', `--user-data-dir=${path.join(dir, 'profile')}`, 'about:blank'],
  { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let socket, sequence = 0, cmd;
  const pending = new Map(), errors = [], observations = {};
  const close = async () => {
    if (cmd) await cmd('Browser.close').catch(() => {});
    if (socket) socket.close();
    for (const request of pending.values()) { clearTimeout(request.timer); request.reject(new Error('Browser closed')); }
    pending.clear();
    if (browser.exitCode === null) await new Promise(resolve => {
      const timer = setTimeout(() => {
        if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(browser.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        else browser.kill();
        resolve();
      }, 3000);
      browser.once('exit', () => { clearTimeout(timer); resolve(); });
    });
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    fs.writeFileSync(path.join(evidence, 'report.json'), JSON.stringify({ source: assets, browser: findBrowser(), browserPid: browser.pid, observations, exceptions: errors }, null, 2));
  };
  try {
    const endpoint = await new Promise((resolve, reject) => {
      let output = '';
      const timer = setTimeout(() => reject(new Error('Chromium startup timed out')), 10000);
      browser.stderr.on('data', chunk => {
        output += chunk;
        const hit = output.match(/DevTools listening on (ws:\/\/\S+)/);
        if (hit) { clearTimeout(timer); resolve(hit[1]); }
      });
      browser.once('error', error => { clearTimeout(timer); reject(error); });
      browser.once('exit', code => { clearTimeout(timer); reject(new Error(`Chromium exited before connection (${code})`)); });
    });
    const targets = await (await fetch(`http://127.0.0.1:${new URL(endpoint).port}/json/list`)).json();
    const page = targets.find(target => target.type === 'page');
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const request = pending.get(message.id);
        if (!request) return;
        pending.delete(message.id); clearTimeout(request.timer);
        if (message.error) request.reject(new Error(JSON.stringify(message.error))); else request.resolve(message.result);
      } else if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails);
    });
    cmd = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timed out: ${method}`)); }, 10000);
      pending.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params }));
    });
    const value = async expression => {
      const result = await cmd('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
      return result.result.value;
    };
    const until = async expression => {
      const deadline = Date.now() + 10000;
      while (!await value(expression)) {
        if (Date.now() >= deadline) throw new Error(`Browser condition timed out: ${expression}`);
        await new Promise(resolve => setTimeout(resolve, 30));
      }
    };
    const media = reduce => cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }] });
    const viewport = width => cmd('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: false });
    const open = async route => {
      await cmd('Page.navigate', { url: base + route });
      await until(route === '/motion' ? 'window.ready === true' : 'document.documentElement.dataset.ready === "1"');
    };
    const key = async (key, shift = false) => {
      const windowsVirtualKeyCode = { Tab: 9, Escape: 27, Enter: 13 }[key];
      for (const type of ['keyDown', 'keyUp']) await cmd('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode,
        modifiers: shift ? 8 : 0, ...(type === 'keyDown' && key === 'Enter' ? { text: '\r', unmodifiedText: '\r' } : {}) });
    };
    const shot = async name => {
      const result = await cmd('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(evidence, `${name}.png`), Buffer.from(result.data, 'base64'));
    };
    await cmd('Page.enable'); await cmd('Runtime.enable'); await viewport(390);
    return { cmd, value, until, media, viewport, open, key, shot, errors, observations, evidence, close };
  } catch (error) { await close(); throw error; }
}

const browser = findBrowser();
test('design assets preserve form, keyboard and motion state in Chromium', {
  skip: !browser ? 'Chromium is not installed; set DESIGN_ASSETS_BROWSER to require browser regressions' :
    !fs.existsSync(path.join(assets, 'system.js')) ? 'Optional design assets are absent' : false,
  timeout: 90000,
}, async t => {
  const b = await browserSession();
  t.after(() => b.close());
  t.diagnostic(`Browser evidence: ${b.evidence}`);
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

  await t.test('one request locks default, alternate, image and external submitters, then restores their state', async () => {
    await b.open('/form');
    const state = await b.value(`(()=>{document.querySelector('#name').value='Submitted';document.querySelector('#default').click();
      document.querySelector('#second').click();document.querySelector('#external').click();document.querySelector('#form').requestSubmit();
      return {requests:requests.length,disabled:['default','second','image','external','disabled'].map(id=>document.getElementById(id).disabled),data:requests[0].data};})()`);
    b.observations.submission = state;
    assert.equal(state.requests, 1); assert.deepEqual(state.disabled, [true, true, true, true, true]);
    assert.ok(state.data.some(([name, value]) => name === 'action' && value === 'send'), 'the activated submitter belongs in the sent data');
    await b.value('finish(true)'); await b.until('!document.querySelector("#default").disabled');
    assert.deepEqual(await b.value(`({value:document.querySelector('#name').value,disabled:document.querySelector('#disabled').disabled,busy:document.querySelector('#default').getAttribute('aria-busy'),oldBusy:document.querySelector('#disabled').getAttribute('aria-busy')})`),
      { value: 'Original', disabled: true, busy: 'false', oldBusy: 'true' });
  });

  await t.test('edits during a pending request survive and failure can be retried', async () => {
    await b.open('/form');
    await b.value(`document.querySelector('#default').click();document.querySelector('#name').value='New unsent words';document.querySelector('#plan').value='Team';finish(true)`);
    await b.until('!document.querySelector("#default").disabled');
    const edited = await b.value(`({name:document.querySelector('#name').value,plan:document.querySelector('#plan').value,status:document.querySelector('[data-form-status]').textContent})`);
    b.observations.edited = edited;
    assert.equal(edited.name, 'New unsent words'); assert.equal(edited.plan, 'Team'); assert.match(edited.status, /not been sent/);
    await b.shot('form-edits-retained');
    await b.value(`document.querySelector('#second').click();finish(false)`); await b.until('!document.querySelector("#second").disabled');
    assert.equal(await b.value('document.querySelector("#name").value'), 'New unsent words');
    assert.match(await b.value('document.querySelector("[data-form-status]").textContent'), /Not sent/);
    await b.value(`document.querySelector('#external').click()`); assert.equal(await b.value('requests.length'), 3);
    await b.value('finish(true)'); await b.until('!document.querySelector("#external").disabled');
  });

  await t.test('mobile full-screen navigation contains Tab and Shift+Tab and restores existing inert state', async () => {
    await b.viewport(390); await b.open('/nav');
    await b.value(`document.querySelector('#toggle').focus();document.querySelector('#toggle').click()`);
    assert.deepEqual(await b.value(`['main','sibling','prior-inert'].map(id=>document.getElementById(id).inert)`), [true, true, true]);
    await b.key('Tab'); assert.equal(await b.value('document.activeElement.id'), 'brand');
    await b.key('Tab', true); assert.equal(await b.value('document.activeElement.id'), 'toggle');
    await b.value(`document.querySelector('#outside').focus()`); assert.equal(await b.value('document.activeElement.id'), 'toggle');
    await b.key('Tab'); await b.key('Tab');
    assert.equal(await b.value('document.activeElement.id'), 'nav-first');
    await b.shot('nav-contained-focus');
    await b.key('Escape');
    const closed = await b.value(`({focus:document.activeElement.id,expanded:document.querySelector('#toggle').getAttribute('aria-expanded'),locked:document.body.classList.contains('nav-locked'),inert:['main','sibling','prior-inert'].map(id=>document.getElementById(id).inert)})`);
    b.observations.navClosed = closed;
    assert.deepEqual(closed, { focus: 'toggle', expanded: 'false', locked: false, inert: [false, false, true] });
    await b.value(`document.body.classList.add('nav-locked');document.querySelector('#toggle').click();document.querySelector('#nav-first').click()`);
    assert.equal(await b.value(`document.body.classList.contains('nav-locked')`), true);
    await b.value(`document.body.classList.remove('nav-locked');document.querySelector('#toggle').click()`);
    await b.viewport(1440); await b.until(`!document.querySelector('.nav').classList.contains('is-open')`);
    assert.equal(await b.value('document.querySelector("#main").inert'), false);
    await b.value('document.querySelector("#outside").focus()'); assert.equal(await b.value('document.activeElement.id'), 'outside');
    await b.viewport(390); assert.equal(await b.value('document.querySelector("#main").inert'), false);
  });

  await t.test('changing reduced motion stops a running tween on its still frame without losing manual pause', async () => {
    await b.viewport(800); await b.media(false); await b.open('/motion'); await b.until('starts.normal > 0 && starts.manual > 0');
    await b.value('controls.manual.pause()'); await b.media(true); await delay(150);
    const sample = () => b.value(`({starts:{...starts},normal:document.querySelector('#normal .dot').style.transform,finite:document.querySelector('#finite .dot').style.transform})`);
    const first = await sample(); await b.shot('reduced-motion-first');
    await b.value('controls.normal.restart()'); await delay(350);
    const second = await sample(); await b.shot('reduced-motion-later');
    b.observations.reduced = { first, second };
    assert.equal(first.normal, 'translateX(170px)'); assert.equal(first.finite, 'translateX(170px)'); assert.deepEqual(second, first);
    await b.media(false); await b.until(`starts.normal > ${first.starts.normal}`); await delay(120);
    assert.equal(await b.value('starts.manual'), first.starts.manual);
    assert.equal(await b.value('document.querySelector("#manual .dot").style.transform'), 'translateX(170px)');
    await b.value('Object.values(controls).forEach(c=>c.destroy())');
  });

  await t.test('an initially reduced loop can resume when the preference clears and stays destroyed afterwards', async () => {
    await b.media(true); await b.open('/motion'); await delay(120);
    assert.equal(await b.value('starts.normal'), 0);
    await b.media(false); await b.until('starts.normal > 0');
    await b.value('Object.values(controls).forEach(c=>c.destroy())');
    const count = await b.value('starts.normal'); await b.media(true); await b.media(false); await delay(150);
    assert.equal(await b.value('starts.normal'), count);
    assert.equal(await b.value('document.querySelectorAll(".loop-pause").length'), 0);
  });

  await t.test('two finite three-second cycles expose a keyboard-operable pause until they finish', async () => {
    await b.media(false); await b.open('/motion'); await b.until('starts.finite > 0');
    const button = `document.querySelector('#finite').parentElement.querySelector('.loop-pause')`;
    assert.equal(await b.value(`!!${button}`), true);
    await b.value(`${button}.focus()`); await b.key('Enter');
    assert.equal(await b.value(`${button}.getAttribute('aria-label')`), 'Play animation');
    const paused = await b.value('starts.finite'); await delay(250);
    assert.equal(await b.value('starts.finite'), paused);
    assert.equal(await b.value(`document.querySelector('#finite .dot').style.transform`), 'translateX(170px)');
    await b.shot('finite-loop-paused'); await b.key('Enter');
    await b.until(`document.querySelector('#finite').classList.contains('is-ui-held')`);
    assert.equal(await b.value(`!!${button}`), false, 'a finished finite loop no longer offers a running-animation pause control');
    b.observations.finite = await b.value(`({starts:starts.finite,held:document.querySelector('#finite').classList.contains('is-ui-held'),transform:document.querySelector('#finite .dot').style.transform})`);
    await b.value('Object.values(controls).forEach(c=>c.destroy())');
  });

  await t.test('an independent effect registered under reduced motion gets a working pause control when motion returns', async () => {
    await b.media(true); await b.open('/effects'); await delay(100);
    await b.media(false); await b.until('groundFx.time > 0.05');
    const button = `document.querySelector('#ground .loop-pause')`;
    assert.equal(await b.value(`!!${button} && !${button}.hidden && getComputedStyle(${button}).display !== 'none'`), true);
    await b.value(`${button}.focus()`); await b.key('Enter');
    const paused = await b.value(`({time:groundFx.time,transform:document.querySelector('#ground .dot').style.transform})`);
    await delay(250);
    assert.deepEqual(await b.value(`({time:groundFx.time,transform:document.querySelector('#ground .dot').style.transform})`), paused);
    b.observations.independentEffect = paused;
    await b.shot('independent-effect-paused');
    await b.value('removeGroundPause();groundFx.destroy();heldLoop.destroy();heldFx.destroy()');
    assert.equal(await b.value(`!!${button}`), false);
  });

  await t.test('clearing reduced motion leaves a held fragment and its actual inner effect still', async () => {
    await b.media(false); await b.open('/effects'); await delay(100);
    await b.media(true); await delay(100); await b.media(false); await delay(100);
    const sample = () => b.value(`({held:document.querySelector('#held').classList.contains('is-ui-held'),time:heldFx.time,transform:document.querySelector('#held .dot').style.transform})`);
    const first = await sample(); await b.shot('held-effect-first'); await delay(250);
    const second = await sample(); await b.shot('held-effect-later');
    b.observations.heldEffect = { first, second };
    assert.equal(first.held, true); assert.deepEqual(second, first);
    await b.value('removeGroundPause();groundFx.destroy();heldLoop.destroy();heldFx.destroy()');
  });
  assert.deepEqual(b.errors, [], 'the real modules must not throw browser exceptions');
});
