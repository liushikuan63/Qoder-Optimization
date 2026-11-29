import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILL = path.join(REPO, 'skills', 'design-taste-frontend');
const CHROME = process.env.DESIGN_ASSETS_BROWSER || process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(file => fs.existsSync(file));

function launch(script, args, timeout = 60000) {
  return new Promise(resolve => {
    let stdout = '', stderr = '', spawnError = null, timedOut = false;
    const child = spawn(process.execPath, [script, ...args], {
      cwd: REPO,
      env: { ...process.env, CHROME_PATH: CHROME, CHROME },
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.once('error', error => { spawnError = error; });
    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === 'win32' && child.pid) {
        const killed = spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 5000 });
        if (killed.error || killed.status !== 0) { try { child.kill('SIGKILL'); } catch { /* already gone */ } }
      } else if (child.pid) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* already gone */ } }
      }
    }, timeout);
    child.once('close', (status, signal) => {
      clearTimeout(timer);
      const result = { status: timedOut ? null : status, signal, error: timedOut ? { code: 'ETIMEDOUT' } : spawnError, stdout, stderr };
      if (process.env.DESIGN_CLI_TEST_TRACE === '1') {
        const label = `${path.basename(script)} ${args[0] || ''} ${args[1] || ''}`.trim();
        console.error(`[design-cli-test] ${label}: status=${result.status} signal=${result.signal || ''} error=${result.error?.code || ''}`);
        if (stdout) console.error(`[design-cli-test] stdout: ${stdout.trim().slice(-800)}`);
        if (stderr) console.error(`[design-cli-test] stderr: ${stderr.trim().slice(-800)}`);
      }
      resolve(result);
    });
  });
}

function writeHtml(file, html) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html);
}

test('real Chrome CLI tools reject failed final main-document navigations', {
  skip: CHROME ? false : 'Chrome/Edge executable is unavailable; navigation integration coverage needs a browser',
  timeout: 180000,
}, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'design-cli-navigation-'));
  const paths = {
    effects: path.join(SKILL, 'scripts', 'effects.mjs'),
    shoot: path.join(SKILL, 'scripts', 'shoot.mjs'),
  };
  const pages = new Map([
    ['/ok', [200, '<!doctype html><html data-ready="1"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;min-height:1800px;background:#147d38}section{height:360px;padding:20px}</style></head><body><section><h1>ready</h1></section><section>Second screen</section><section>Third screen</section><section>Fourth screen</section><section>Fifth screen</section></body></html>']],
    ['/client-ok', [200, '<!doctype html><html data-ready="1"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;min-height:1800px;background:#147d38}section{height:360px;padding:20px}</style></head><body><section><h1>redirected</h1></section><section>Second screen</section><section>Third screen</section><section>Fourth screen</section><section>Fifth screen</section></body></html>']],
    ['/404', [404, '<!doctype html><html data-ready="1" data-moments-ready="1"><body style="background:#df2530"><h1>404 fixture</h1></body></html>']],
    ['/client404', [404, '<!doctype html><html data-ready="1" data-moments-ready="1"><body style="background:#df2530"><h1>client 404 fixture</h1></body></html>']],
    ['/redirect', [302, '', { location: '/ok' }]],
    ['/client-redirect', [200, '<!doctype html><html data-ready="1"><body><script>setTimeout(()=>location.replace("/client-ok"),250)</script><h1>redirecting</h1></body></html>']],
    ['/delayed-404', [200, '<!doctype html><html data-ready="1"><body><script>setTimeout(()=>location.replace("/client404"),250)</script><h1>redirecting</h1></body></html>']],
  ]);
  const server = http.createServer((req, res) => {
    const [status, body, headers = {}] = pages.get(new URL(req.url, 'http://localhost').pathname) || [404, 'not found'];
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...headers });
    res.end(body);
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const refusedProbe = http.createServer();
  await new Promise((resolve, reject) => { refusedProbe.once('error', reject); refusedProbe.listen(0, '127.0.0.1', resolve); });
  const refused = `http://127.0.0.1:${refusedProbe.address().port}/refused`;
  await new Promise(resolve => refusedProbe.close(resolve));

  try {
    const out = name => path.join(root, `${name}.png`);
    const profile = name => path.join(root, 'profiles', name);
    const effectShot = async (name, url, zoom = false) => launch(paths.effects, ['shot', '--url', url, '--out', out(name), '--profile', profile(name), '--w', '390', '--h', '600', '--wait', '400', ...(zoom ? ['--zoom', '0,0,10,10'] : [])]);
    const effectPerf = async (name, url) => launch(paths.effects, ['perf', '--url', url, '--profile', profile(name), '--w', '390', '--h', '600', '--seconds', '0.2', '--wait', '100']);
    const shoot = async (name, url) => launch(paths.shoot, ['--url', url, '--out', out(name), '--profile', profile(name), '--w', '390', '--h', '600', '--wait', '100', '--no-tiles']);
    const assertFailure = (name, result, forbiddenText = /saved|frames\s*:/i) => {
      assert.notEqual(result.error?.code, 'ETIMEDOUT', `${name} CLI timed out`);
      assert.notEqual(result.status, 0, `${name} must reject the navigation`);
      assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, forbiddenText, `${name} reported a successful artifact or metric`);
      assert.match(`${result.stdout}\n${result.stderr}`, /navigat(?:ion|ed)|HTTP 404|ERR_CONNECTION_REFUSED|net::ERR_/i, `${name} should report why navigation failed`);
      assert.equal(fs.existsSync(out(name)), false, `${name} must not leave a screenshot for a failed navigation`);
    };

    assertFailure('effects-direct-404', await effectShot('effects-direct-404', `${base}/404`));
    assertFailure('effects-delayed-404', await effectShot('effects-delayed-404', `${base}/delayed-404`));
    assertFailure('effects-refused', await effectShot('effects-refused', refused));
    const effectsRedirect = await effectShot('effects-redirect-200', `${base}/redirect`, true);
    assert.equal(effectsRedirect.status, 0, effectsRedirect.stderr);
    assert.match(effectsRedirect.stdout, /saved .*effects-redirect-200\.png/);
    assert.ok(fs.statSync(out('effects-redirect-200')).size > 300);
    assert.ok(fs.statSync(path.join(root, 'effects-redirect-200-zoom.png')).size > 100, 'the zoom crop must continue to work through a committed about:blank document');

    assertFailure('effects-perf-direct-404', await effectPerf('effects-perf-direct-404', `${base}/404`));
    assertFailure('effects-perf-delayed-404', await effectPerf('effects-perf-delayed-404', `${base}/delayed-404`));
    assertFailure('effects-perf-refused', await effectPerf('effects-perf-refused', refused));

    assertFailure('shoot-direct-404', await shoot('shoot-direct-404', `${base}/404`));
    assertFailure('shoot-delayed-404', await shoot('shoot-delayed-404', `${base}/delayed-404`));
    assertFailure('shoot-refused', await shoot('shoot-refused', refused));
    const shootRedirect = await shoot('shoot-redirect-200', `${base}/client-redirect`);
    assert.equal(shootRedirect.status, 0, shootRedirect.stderr);
    assert.match(shootRedirect.stdout, /saved .*shoot-redirect-200\.png/);
    assert.doesNotMatch(shootRedirect.stdout, /WARNING: rows .*drawn hatched red/, 'valid long page should be fully reachable while shooting');
    assert.ok(fs.statSync(out('shoot-redirect-200')).size > 300);

    if (process.env.DESIGN_CLI_TEST_EVIDENCE) {
      const evidence = path.resolve(process.env.DESIGN_CLI_TEST_EVIDENCE);
      fs.mkdirSync(evidence, { recursive: true });
      const outputs = ['effects-redirect-200.png', 'effects-redirect-200-zoom.png', 'shoot-redirect-200.png'];
      const files = outputs.map(name => {
        const source = path.join(root, name), target = path.join(evidence, name);
        fs.copyFileSync(source, target);
        const bytes = fs.readFileSync(target);
        return { name, bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
      });
      fs.writeFileSync(path.join(evidence, 'report.json'), JSON.stringify({ browser: CHROME, fixture: 'local HTTP 302/client redirect to final 200', viewport: '390x600', files }, null, 2) + '\n');
    }

    // moments.mjs owns its local static root, so run the exact script in a tiny
    // disposable skill fixture with only the index files needed by `shoot`.
    const kit = path.join(root, 'tiny-skill');
    fs.mkdirSync(path.join(kit, 'scripts'), { recursive: true });
    fs.mkdirSync(path.join(kit, 'assets', 'moments', '_demo'), { recursive: true });
    fs.mkdirSync(path.join(kit, 'assets', 'effects'), { recursive: true });
    for (const file of ['moments.mjs', 'chrome-profile.mjs', 'local-static.mjs', 'navigation-status.mjs']) {
      fs.copyFileSync(path.join(SKILL, 'scripts', file), path.join(kit, 'scripts', file));
    }
    for (const file of ['assets/moments/index.json', 'assets/effects/pick.js', 'assets/effects/index.json']) {
      fs.copyFileSync(path.join(SKILL, file), path.join(kit, file));
    }
    writeHtml(path.join(kit, 'assets', 'moments', '_demo', '404.html'), '<!doctype html><html data-moments-ready="1"><body><h1>404 fixture</h1></body></html>');
    writeHtml(path.join(kit, 'assets', 'moments', '_demo', 'client-404.html'), '<!doctype html><html data-moments-ready="1"><body><script>setTimeout(()=>location.replace("/assets/moments/_demo/missing.html"),250)</script><h1>redirecting</h1></body></html>');
    const moments = (name, url) => launch(path.join(kit, 'scripts', 'moments.mjs'), ['shoot', '--url', url, '--out', path.join(root, `moments-${name}`), '--profile', profile(`moments-${name}`), '--widths', '390', '--states', 'start', '--port', String(new URL(refused).port)]);
    const badMoment = await moments('direct-404', 'assets/moments/_demo/missing.html');
    assert.notEqual(badMoment.status, 0, 'moments must reject a local static 404');
    assert.match(`${badMoment.stdout}\n${badMoment.stderr}`, /HTTP 404/i);
    assert.equal(fs.existsSync(path.join(root, 'moments-direct-404', 'index.html')), false, 'failed first navigation must not publish an empty contact sheet');
    const delayedMoment = await moments('delayed-404', 'assets/moments/_demo/client-404.html');
    assert.notEqual(delayedMoment.status, 0, 'moments must reject a delayed client-side 404');
    assert.match(`${delayedMoment.stdout}\n${delayedMoment.stderr}`, /HTTP 404/i);

    const captureDirs = [];
    const inspectProfiles = dir => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const target = path.join(dir, entry.name);
        if (entry.isDirectory() && entry.name.startsWith('capture-')) captureDirs.push(target);
        else if (entry.isDirectory()) inspectProfiles(target);
      }
    };
    inspectProfiles(path.join(root, 'profiles'));
    assert.deepEqual(captureDirs, [], 'CLI runs must remove their owned browser profiles before the fixture root is cleaned');
  } finally {
    await new Promise(resolve => server.close(resolve));
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
    catch (error) { console.error(`navigation test fixture retained at ${root}: ${error.message}`); }
  }
});
