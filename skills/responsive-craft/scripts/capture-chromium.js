'use strict';

// No browser package or persistent user session: this adapter owns one headless process,
// temporary profile and random loopback debugger for the duration of one capture.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

async function captureChromium({ browser, url, width, height = 900, waitFor = null, timeout = 30000 }) {
  if (typeof WebSocket !== 'function' || typeof fetch !== 'function') throw new Error('Native capture requires Node.js 22 or newer (project runtime: Node.js 24).');
  if (!browser || !fs.statSync(browser).isFile()) throw new Error('--browser must name an installed Chrome/Edge executable.');
  if (!['http:', 'https:'].includes(new URL(url).protocol)) throw new Error('Native capture accepts only http(s) URLs.');
  if (![width, height].every(value => Number.isInteger(value) && value >= 1 && value <= 8192) || !Number.isInteger(timeout) || timeout < 100 || timeout > 120000) throw new Error('Invalid viewport or timeout.');
  const profileDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'responsive-chromium-'));
  const child = spawn(path.resolve(browser), ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--disable-features=OptimizationHints,MediaRouter',
    '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', `--user-data-dir=${profileDirectory}`, 'about:blank'],
  { windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'ignore', 'pipe'] });
  const closed = () => child.exitCode !== null || child.signalCode !== null || !child.pid;
  // An error while signalling a live browser is not confirmation of its exit.
  const waitForExit = ms => new Promise(resolve => {
    if (closed()) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      child.removeListener('exit', done);
      resolve();
    }
    child.once('exit', done);
  });
  const metadata = { browserPid: child.pid, profileDirectory, browserClosed: false, profileRemoved: false, pageErrors: [] };
  let socket, command, failure, interrupted, sequence = 0;
  const deadline = Date.now() + timeout, pending = new Map(), lifecycle = [], documents = [];
  const remaining = phase => {
    if (interrupted) throw interrupted;
    const ms = deadline - Date.now();
    if (ms <= 0) throw new Error(`Capture timed out after ${timeout}ms (${phase}).`);
    return ms;
  };
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const rejectPending = error => {
    for (const request of pending.values()) { clearTimeout(request.timer); request.reject(error); }
    pending.clear();
  };
  const abort = () => {
    interrupted = new Error('Capture interrupted.'); interrupted.code = 'ABORT_ERR';
    rejectPending(interrupted);
    socket?.close();
    // Releasing startup/navigation also ensures the normal finally cleanup can run.
    if (child.exitCode === null && child.signalCode === null) child.kill();
  };
  process.once('SIGINT', abort); process.once('SIGTERM', abort);
  try {
    const endpoint = await new Promise((resolve, reject) => {
      let output = '';
      const timer = setTimeout(() => { cleanup(); reject(new Error('Chromium startup timed out.')); }, remaining('startup'));
      const cleanup = () => { clearTimeout(timer); child.stderr.removeListener('data', onData); child.removeListener('error', onError); child.removeListener('exit', onExit); };
      const onData = chunk => {
        output = (output + chunk).slice(-65536);
        const match = output.match(/DevTools listening on (ws:\/\/\S+)/);
        if (match) { cleanup(); child.stderr.resume(); resolve(match[1]); }
      };
      const onError = error => { cleanup(); reject(error); };
      const onExit = code => { cleanup(); reject(new Error(`Chromium exited before connection (${code}). ${output.trim().slice(-1000)}`)); };
      child.stderr.on('data', onData); child.once('error', onError); child.once('exit', onExit);
    });
    const debuggerUrl = new URL(endpoint);
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(debuggerUrl.hostname)) throw new Error('Chromium debugger did not use loopback.');
    const targetsResponse = await fetch(`http://127.0.0.1:${debuggerUrl.port}/json/list`, { signal: AbortSignal.timeout(remaining('debugger discovery')) });
    if (!targetsResponse.ok) throw new Error(`Debugger discovery failed (${targetsResponse.status}).`);
    const target = (await targetsResponse.json()).find(item => item.type === 'page');
    if (!target?.webSocketDebuggerUrl) throw new Error('Chromium did not create a page target.');
    socket = new WebSocket(target.webSocketDebuggerUrl);
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const request = pending.get(message.id);
        if (!request) return;
        clearTimeout(request.timer); pending.delete(message.id);
        if (message.error) request.reject(new Error(`${request.method}: ${message.error.message}`)); else request.resolve(message.result);
      } else if (message.method === 'Page.lifecycleEvent') {
        lifecycle.push(message.params); if (lifecycle.length > 100) lifecycle.shift();
      } else if (message.method === 'Network.responseReceived' && message.params.type === 'Document') {
        documents.push(message.params); if (documents.length > 50) documents.shift();
      } else if (message.method === 'Runtime.exceptionThrown' && metadata.pageErrors.length < 20) {
        const details = message.params.exceptionDetails;
        metadata.pageErrors.push(String(details.exception?.description || details.text).slice(0, 2000));
      }
    });
    socket.addEventListener('close', () => rejectPending(new Error('Chromium connection closed.')));
    socket.addEventListener('error', () => rejectPending(new Error('Chromium connection failed.')));
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { cleanup(); reject(new Error('Chromium connection timed out.')); }, remaining('connection'));
      const cleanup = () => { clearTimeout(timer); socket.removeEventListener('open', onOpen); socket.removeEventListener('error', onError); };
      const onOpen = () => { cleanup(); resolve(); }, onError = () => { cleanup(); reject(new Error('Unable to connect to Chromium.')); };
      socket.addEventListener('open', onOpen, { once: true }); socket.addEventListener('error', onError, { once: true });
    });
    command = (method, params = {}, cleanupTimeout) => new Promise((resolve, reject) => {
      const budget = cleanupTimeout ?? Math.min(10000, remaining(method));
      if (socket.readyState !== WebSocket.OPEN) return reject(new Error('Chromium connection is not open.'));
      const id = ++sequence;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timed out (${method}).`)); }, budget);
      pending.set(id, { resolve, reject, timer, method });
      try { socket.send(JSON.stringify({ id, method, params })); }
      catch (error) { clearTimeout(timer); pending.delete(id); reject(error); }
    });
    const evaluate = async expression => {
      const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    };
    const until = async (condition, phase) => {
      try {
        while (!await condition()) await sleep(Math.min(40, remaining(phase)));
      } catch (error) {
        if (/timed out/i.test(error.message)) error.message = `Capture timed out after ${timeout}ms (${phase}).`;
        throw error;
      }
    };
    await command('Page.enable'); await command('Network.enable'); await command('Runtime.enable');
    await command('Page.setLifecycleEventsEnabled', { enabled: true });
    await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    const version = await command('Browser.getVersion'); metadata.browserVersion = version.product;
    const navigation = await command('Page.navigate', { url });
    if (navigation.errorText || navigation.isDownload) throw new Error(`Navigation failed: ${navigation.errorText || 'response is a download'}`);
    await until(() => lifecycle.some(event => event.loaderId === navigation.loaderId && event.name === 'DOMContentLoaded'), 'DOMContentLoaded');
    const currentDocument = async () => {
      const { frameTree: { frame } } = await command('Page.getFrameTree');
      const response = documents.findLast(item => item.frameId === frame.id && item.loaderId === frame.loaderId)?.response;
      if (!response) throw new Error('Navigation did not provide a verifiable HTTP document response.');
      Object.assign(metadata, { httpStatus: response.status, finalUrl: frame.url + (frame.urlFragment || ''), loaderId: frame.loaderId });
      if (response.status >= 400) throw new Error(`HTTP ${response.status} for ${response.url}`);
      return frame;
    };
    const sameDocument = (a, b) => a.id === b.id && a.loaderId === b.loaderId && a.url === b.url && a.urlFragment === b.urlFragment;
    for (;;) {
      const document = await currentDocument();
      try {
        await until(() => lifecycle.some(event => event.loaderId === document.loaderId && event.name === 'DOMContentLoaded'), 'DOMContentLoaded');
        if (waitFor) {
          await until(() => evaluate(`(() => { const element = document.querySelector(${JSON.stringify(waitFor)}); if (!element) return false; const rect = element.getBoundingClientRect(), style = getComputedStyle(element); return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.visibility !== 'collapse' && style.display !== 'none'; })()`), `selector ${waitFor}`);
        }
        // Explicit readiness works with SSE. Do not force lazy content or sticky state.
        await evaluate('(async () => { if (document.fonts) await document.fonts.ready; await Promise.all(Array.from(document.images).filter(image => image.loading !== "lazy").map(image => image.decode().catch(() => {}))); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); })()');
      } catch (error) {
        // A client redirect can destroy an evaluation context. Re-check the new document
        // within the original deadline; syntax errors in an unchanged page still fail.
        if (!interrupted && Date.now() < deadline && !sameDocument(document, await currentDocument())) continue;
        throw error;
      }
      if (!sameDocument(document, await currentDocument())) continue;
      const metrics = await command('Page.getLayoutMetrics');
      const captureHeight = Math.ceil(Math.max(height, metrics.cssContentSize.height));
      if (captureHeight > 32000 || width * captureHeight > 64 * 1024 * 1024) throw new Error('Page exceeds the capture limit (32000px high / 64 megapixels).');
      const screenshot = await command('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: true,
        clip: { x: 0, y: 0, width, height: captureHeight, scale: 1 } });
      if (!sameDocument(document, await currentDocument())) throw new Error('Document changed during screenshot; retry a stable ready state.');
      Object.assign(metadata, { viewportWidth: width, viewportHeight: height, captureHeight, contentWidth: metrics.cssContentSize.width, contentHeight: metrics.cssContentSize.height });
      return { buffer: Buffer.from(screenshot.data, 'base64'), metadata };
    }
  } catch (error) {
    failure = error;
    error.captureMetadata = metadata;
    throw error;
  } finally {
    process.removeListener('SIGINT', abort); process.removeListener('SIGTERM', abort);
    try {
      if (command) await command('Browser.close', {}, 1000).catch(() => {});
      socket?.close(); rejectPending(new Error('Capture ended.'));
      await waitForExit(2500);
      if (!closed()) {
        let stopError;
        if (process.platform === 'win32') {
          const stopped = spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 5000 });
          stopError = stopped.error;
        } else {
          try { process.kill(-child.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
        }
        await waitForExit(3000);
        if (!closed() && stopError) throw stopError;
      }
      metadata.browserClosed = closed();
      if (!metadata.browserClosed) throw new Error('Capture browser did not exit.');
      fs.rmSync(profileDirectory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      metadata.profileRemoved = !fs.existsSync(profileDirectory);
    } catch (error) {
      if (failure) failure.message += ` Cleanup failed: ${error.message}`;
      else throw error;
    }
  }
}

module.exports = { captureChromium };
