import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { gunzipSync } from 'node:zlib';
import { createStaticHandler, resolveLocalFile } from './local-static.mjs';

async function fixture(t, options = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'taste-static-'));
  const root = path.join(base, 'root');
  const sibling = path.join(base, 'root-sibling');
  fs.mkdirSync(root); fs.mkdirSync(sibling);
  fs.writeFileSync(path.join(root, 'index.html'), 'inside');
  fs.writeFileSync(path.join(sibling, 'sentinel.txt'), 'outside synthetic');
  const server = http.createServer(createStaticHandler(root, options));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(base, { recursive: true, force: true });
  });
  const request = (url, method = 'GET', headers = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: server.address().port, path: url, method, headers }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    req.on('error', reject); req.end();
  });
  return { root, sibling, request };
}

test('malformed paths and unsupported methods do not terminate the server', async t => {
  const { request } = await fixture(t, { mime: { '.html': 'text/html; charset=utf-8' } });
  for (const bad of ['/%', '/%C3%28', '/%00']) assert.equal((await request(bad)).status, 400, bad);
  assert.equal((await request('/index.html', 'POST')).status, 405);
  const good = await request('/');
  assert.equal(good.status, 200); assert.equal(good.body.toString(), 'inside');
  assert.equal(good.headers['content-type'], 'text/html; charset=utf-8');
  const head = await request('/', 'HEAD');
  assert.equal(head.status, 200); assert.equal(head.body.length, 0); assert.equal(head.headers['content-length'], '6');
  assert.equal((await request('/absent')).status, 404);
});

test('lexical traversal and physical directory links cannot leave the selected root', async t => {
  const { root, sibling, request } = await fixture(t);
  for (const url of ['/%2e%2e%2froot-sibling/sentinel.txt', '/..%5croot-sibling%5csentinel.txt']) {
    assert.equal((await request(url)).status, 403, url);
  }
  fs.symlinkSync(sibling, path.join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal((await request('/linked/sentinel.txt')).status, 403);
  assert.throws(() => resolveLocalFile(root, '/linked/sentinel.txt'), { status: 403 });
  const internal = path.join(root, 'nested'); fs.mkdirSync(internal);
  fs.writeFileSync(path.join(internal, 'index.html'), 'nested');
  fs.symlinkSync(internal, path.join(root, 'inside-link'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal((await request('/inside-link/')).body.toString(), 'nested');
  assert.equal((await request('/index.html')).status, 200);
});

test('Unicode names, directory indexes and gzip preserve current file bytes', async t => {
  const { root, request } = await fixture(t, { gzip: new Set(['.html']) });
  fs.writeFileSync(path.join(root, '中文 # %.html'), 'special');
  assert.equal((await request('/' + encodeURIComponent('中文 # %.html') + '?x=1')).body.toString(), 'special');
  const zipped = await request('/', 'GET', { 'accept-encoding': 'gzip' });
  assert.equal(zipped.headers['content-encoding'], 'gzip');
  assert.equal(gunzipSync(zipped.body).toString(), 'inside');
  fs.writeFileSync(path.join(root, 'index.html'), 'changed since capture');
  assert.equal(gunzipSync((await request('/', 'GET', { 'accept-encoding': 'gzip' })).body).toString(), 'changed since capture');
  const plain = await request('/', 'GET', { 'accept-encoding': 'gzip;q=0, br' });
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.equal(plain.body.toString(), 'changed since capture');
});
