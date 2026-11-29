#!/usr/bin/env node

const http = require('http');
const fs = require('fs');
const path = require('path');

const MIME_TYPES = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp4': 'video/mp4',
  '.webp': 'image/webp',
  '.webm': 'video/webm',
};

const LIVE_RELOAD_SCRIPT = `
<script>
(function() {
  // One connection per preview shell: HTTP/1.1 browsers otherwise exhaust their
  // same-origin connection pool before later iframe documents can load.
  try { if (window.top !== window && window.top.__responsivePreviewOwner) return; } catch (_) {}
  var source = null;
  function connect() {
    if (source) return;
    source = new EventSource('/__reload');
    source.onmessage = function(event) { if (event.data === 'reload') location.reload(); };
  }
  window.addEventListener('pagehide', function() {
    if (source) source.close();
    source = null;
  });
  window.addEventListener('pageshow', connect);
  connect();
})();
</script>
`;

const requestedRoot = path.resolve(process.argv[2] || '.');
const startPort = Number(process.argv[3] ?? 8787);
const previewEnabled = process.argv[4] === '--preview';
const previewFile = path.join(__dirname, 'preview.html');

if (!fs.existsSync(requestedRoot) || !fs.statSync(requestedRoot).isDirectory()) {
  console.error(`Error: Not a directory: ${requestedRoot}`);
  process.exit(1);
}
if (!Number.isInteger(startPort) || startPort < 0 || startPort > 65535) {
  console.error('Error: Port must be an integer from 0 to 65535.');
  process.exit(1);
}
const rootDir = fs.realpathSync(requestedRoot);
const isWithinRoot = file => {
  const relative = path.relative(rootDir, file);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};

// Track SSE clients for live reload
const reloadClients = [];

// Watch for file changes
let debounceTimer;
fs.watch(rootDir, { recursive: true }, () => {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    reloadClients.forEach(res => {
      try { res.write('data: reload\n\n'); } catch {
        // Remove dead client on write failure
        const idx = reloadClients.indexOf(res);
        if (idx !== -1) reloadClients.splice(idx, 1);
      }
    });
  }, 150);
});

function serve(port) {
  const server = http.createServer((req, res) => {
    if (!/^(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(req.headers.host || '')) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    // SSE endpoint for live reload
    if (req.url === '/__reload') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.write(': connected\n\n');
      reloadClients.push(res);
      req.on('close', () => {
        const idx = reloadClients.indexOf(res);
        if (idx !== -1) reloadClients.splice(idx, 1);
      });
      return;
    }

    let pathname;
    try {
      pathname = decodeURIComponent((req.url || '/').split('?')[0]);
      if (pathname.includes('\0')) throw new URIError('NUL in path');
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    const isPreview = previewEnabled && pathname === '/__responsive_preview__';
    let filePath = isPreview ? previewFile : path.resolve(rootDir, pathname.replace(/^\/+/, ''));
    if (!isPreview && !isWithinRoot(filePath)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    try {
      if (fs.statSync(filePath).isDirectory()) filePath = path.join(filePath, 'index.html');
      filePath = fs.realpathSync(filePath);
      if (!isPreview && !isWithinRoot(filePath)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }

    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end(`404 Not Found: ${req.url}`);
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';

      // Inject live reload script into HTML files
      if (ext === '.html') {
        const html = data.toString() + LIVE_RELOAD_SCRIPT;
        res.writeHead(200, { 'Content-Type': contentType });
        res.end(req.method === 'HEAD' ? undefined : html);
      } else {
        res.writeHead(200, { 'Content-Type': contentType });
        res.end(req.method === 'HEAD' ? undefined : data);
      }
    });
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE' && port < 65535) {
      serve(port + 1);
    } else {
      console.error(`Server error: ${err.message}`);
      process.exit(1);
    }
  });

  server.listen(port, '127.0.0.1', () => {
    const actualPort = server.address().port;
    console.log(`SERVING_PORT:${actualPort}`);
    console.log(`Serving ${rootDir} at http://127.0.0.1:${actualPort}`);
    console.log('Live reload enabled — file changes trigger browser refresh');
  });
}

serve(startPort);
