// Shared by local preview/capture tools. The selected root is a physical boundary:
// a similarly prefixed sibling or a directory link must never extend it.
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';

const fail = status => Object.assign(new Error(httpMessage(status)), { status });
const httpMessage = status => ({ 400: 'bad request', 403: 'forbidden', 404: 'not found', 405: 'method not allowed' }[status] || 'file unavailable');
const inside = (root, file) => {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};

export function resolveLocalFile(root, requestUrl) {
  let pathname;
  try { pathname = decodeURIComponent(String(requestUrl).split('?')[0]); }
  catch { throw fail(400); }
  if (!pathname.startsWith('/') || pathname.includes('\0')) throw fail(400);
  // Treat encoded backslashes as separators on every OS, including a Linux test host.
  pathname = pathname.replace(/\\/g, '/');
  const realRoot = fs.realpathSync(root);
  let file = path.resolve(realRoot, '.' + pathname);
  if (!inside(realRoot, file)) throw fail(403);
  file = fs.realpathSync(file);
  if (!inside(realRoot, file)) throw fail(403);
  if (fs.statSync(file).isDirectory()) file = fs.realpathSync(path.join(file, 'index.html'));
  if (!inside(realRoot, file)) throw fail(403);
  const stat = fs.statSync(file);
  if (!stat.isFile()) throw fail(404);
  return { file, stat };
}

export function createStaticHandler(root, { mime = {}, gzip = new Set() } = {}) {
  const realRoot = fs.realpathSync(root);
  if (!fs.statSync(realRoot).isDirectory()) throw new Error('Static root must be a directory');
  return async (req, res) => {
    let handle;
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET, HEAD'); throw fail(405);
      }
      const { file } = resolveLocalFile(realRoot, req.url);
      handle = await fs.promises.open(file, 'r');
      const stat = await handle.stat();
      if (!stat.isFile()) throw fail(404);
      const ext = path.extname(file).toLowerCase();
      const compressed = gzip.has(ext) && String(req.headers['accept-encoding'] || '').split(',').some(value => {
        const [name, ...params] = value.trim().split(';');
        const q = params.find(param => /^\s*q\s*=/.test(param));
        return name === 'gzip' && (q === undefined || Number(q.split('=')[1]) > 0);
      });
      const headers = { 'content-type': mime[ext] || 'application/octet-stream', 'cache-control': 'no-store' };
      if (gzip.has(ext)) headers.vary = 'Accept-Encoding';
      if (compressed) headers['content-encoding'] = 'gzip';
      else headers['content-length'] = stat.size;
      res.writeHead(200, headers);
      if (req.method === 'HEAD') { res.end(); return; }
      const stream = handle.createReadStream();
      handle = null; // stream owns and closes the descriptor, including on a cancelled response.
      if (compressed) await pipeline(stream, createGzip({ level: 6 }), res);
      else await pipeline(stream, res);
    } catch (error) {
      if (res.headersSent) { if (!res.destroyed) res.destroy(); return; }
      const status = error.status || (['ENOENT', 'ENOTDIR'].includes(error.code) ? 404 : ['EACCES', 'EPERM'].includes(error.code) ? 403 : 500);
      res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : httpMessage(status));
    } finally { if (handle) await handle.close().catch(() => {}); }
  };
}
