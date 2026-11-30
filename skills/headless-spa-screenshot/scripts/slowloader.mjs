#!/usr/bin/env node
import http from 'node:http';

const USAGE = `Usage: node slowloader.mjs [options]

Options:
  --port <1-65535>   listen port (default 8099)
  --delay <ms>       delay before serving slow.js, 1-60000 (default 8000)
  --path </slow.js>  URL path that is delayed (default /slow.js)
  --host <addr>      listen address (default 127.0.0.1)
  -h, --help         show this help

All other paths return 404. The script prints SLOWLOADER_READY when listening.`;

function fail(message) {
  console.error(`SLOWLOADER_ERROR ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const opts = { host: '127.0.0.1', port: 8099, delay: 8000, path: '/slow.js' };
  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i];
    if (raw === '--help' || raw === '-h') {
      console.log(USAGE);
      process.exit(0);
    }
    if (!raw.startsWith('--')) fail(`unknown argument: ${raw}`);
    const eq = raw.indexOf('=');
    const key = eq >= 0 ? raw.slice(2, eq) : raw.slice(2);
    const value = eq >= 0 ? raw.slice(eq + 1) : argv[(i += 1)];
    if (!['host', 'port', 'delay', 'path'].includes(key)) fail(`unknown option: --${key}`);
    if (value === undefined) fail(`missing value for --${key}`);
    opts[key] = value;
  }

  const port = Number(opts.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) fail(`invalid --port: ${opts.port}`);
  const delay = Number(opts.delay);
  if (!Number.isInteger(delay) || delay < 1 || delay > 60000) {
    fail(`invalid --delay: ${opts.delay} (expected 1-60000 ms)`);
  }
  if (!opts.path.startsWith('/')) fail(`invalid --path: ${opts.path} (must start with /)`);
  if (!['127.0.0.1', 'localhost'].includes(opts.host)) {
    console.warn(`SLOWLOADER_WARN host=${opts.host} is not loopback; prefer 127.0.0.1`);
  }

  opts.port = port;
  opts.delay = delay;
  return opts;
}

const opts = parseArgs(process.argv.slice(2));

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://${opts.host}:${opts.port}`);
  if (url.pathname !== opts.path) {
    console.log(`SLOWLOADER_404 path=${url.pathname} at=${new Date().toISOString()}`);
    res.writeHead(404, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end('not found');
    return;
  }

  const hitAt = Date.now();
  console.log(`SLOWLOADER_HIT path=${url.pathname} delay_ms=${opts.delay} at=${new Date().toISOString()}`);

  const timer = setTimeout(() => {
    if (res.writableEnded || res.destroyed) return;
    res.writeHead(200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    });
    res.end('/* slowloader */\n');
    console.log(`SLOWLOADER_SERVED path=${url.pathname} elapsed_ms=${Date.now() - hitAt}`);
  }, opts.delay);

  res.on('close', () => {
    if (!res.writableEnded) {
      clearTimeout(timer);
      console.log(`SLOWLOADER_ABORTED path=${url.pathname} elapsed_ms=${Date.now() - hitAt}`);
    }
  });
});

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') fail(`port ${opts.port} is already in use`);
  fail(err && err.message ? err.message : String(err));
});

server.listen(opts.port, opts.host, () => {
  console.log(`SLOWLOADER_READY url=http://${opts.host}:${opts.port}${opts.path} delay_ms=${opts.delay}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log(`SLOWLOADER_STOP signal=${signal}`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
  });
}
