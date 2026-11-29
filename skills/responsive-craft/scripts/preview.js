#!/usr/bin/env node

const { execFile, spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const SCRIPTS_DIR = __dirname;
const SERVE_SCRIPT = path.join(SCRIPTS_DIR, 'serve-static.js');

function parseArgs(args) {
  let target = null;
  let breakpoints = null;
  let sizes = null;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--breakpoints' || args[i] === '--sizes') {
      const option = args[i];
      const value = args[++i];
      const values = value?.split(',');
      const validDimension = dimension => Number.isInteger(dimension) && dimension >= 1 && dimension <= 8192;
      const valid = values && values.length <= 16 && values.every(item => {
        const match = item.trim().match(option === '--sizes' ? /^(\d+)\s*[xX*]\s*(\d+)$/ : /^(\d+)$/);
        return match && match.slice(1).every(dimension => validDimension(Number(dimension)));
      });
      if (!valid) {
        console.error(`Error: Invalid ${option}; provide 1–16 viewports with dimensions from 1 to 8192.`);
        process.exit(1);
      }
      if (option === '--breakpoints') breakpoints = value;
      else sizes = value;
    } else if (args[i].startsWith('--') || target) {
      console.error(`Error: Unexpected argument: ${args[i]}`);
      process.exit(1);
    } else {
      target = args[i];
    }
  }

  return { target, breakpoints, sizes };
}

function isUrl(str) {
  return /^https?:\/\//i.test(str);
}

function openInBrowser(url) {
  if (process.env.RESPONSIVE_PREVIEW_NO_OPEN === '1') {
    console.log(`Open manually: ${url}`);
    return;
  }
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
    : ['xdg-open', [url]];
  execFile(cmd, args, (err) => {
    if (err) console.error(`Could not open browser: ${err.message}`);
  });
}

function buildPreviewUrl(port, targetUrl, breakpoints, sizes) {
  const params = new URLSearchParams();
  params.set('url', targetUrl);
  if (breakpoints) params.set('breakpoints', breakpoints);
  if (sizes) params.set('sizes', sizes);
  return `http://127.0.0.1:${port}/__responsive_preview__?${params.toString()}`;
}

function startServer(serveDir, onReady) {
  const portArg = process.env.RESPONSIVE_PREVIEW_PORT || '8787';
  const server = spawn(process.execPath, [SERVE_SCRIPT, serveDir, portArg, '--preview'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let output = '';
  let ready = false;

  const startupTimeout = setTimeout(() => {
    if (!ready) {
      console.error('Server failed to start within 10 seconds.');
      server.kill();
      process.exit(1);
    }
  }, 10000);

  server.stdout.on('data', (data) => {
    const text = data.toString();
    output += text;
    process.stdout.write(text);

    if (!ready) {
      const match = output.match(/SERVING_PORT:(\d+)/);
      if (match) {
        ready = true;
        clearTimeout(startupTimeout);
        onReady(parseInt(match[1], 10));
      }
    }
  });

  server.stderr.on('data', (data) => {
    process.stderr.write(data);
  });

  server.on('error', (err) => {
    clearTimeout(startupTimeout);
    console.error(`Could not start preview server: ${err.message}`);
    process.exitCode = 1;
  });
  server.on('close', (code) => {
    clearTimeout(startupTimeout);
    if (code !== 0) {
      console.error(`Server exited with code ${code}`);
      process.exitCode = 1;
    }
  });

  function cleanup() {
    server.kill();
    process.exit(0);
  }

  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);

  return server;
}

// Main
const { target, breakpoints, sizes } = parseArgs(process.argv.slice(2));

if (!target) {
  console.log(`
Responsive Preview — See all breakpoints at once

Usage:
  node preview.js <url>              Preview a running dev server
  node preview.js <path>             Preview a static HTML file
  node preview.js <url> --breakpoints 320,768,1920
  node preview.js <url> --sizes 1366x768,1280x720   Height-aware (short-screen) frames

Examples:
  node preview.js http://localhost:3000
  node preview.js ./index.html
  node preview.js http://localhost:5173 --breakpoints 375,768,1024,1440,1920
  node preview.js http://localhost:5173 --sizes 1366x768,1280x720,1920x1080
  `);
  process.exit(0);
}

if (isUrl(target)) {
  // Dev server already running — serve preview.html from a temp directory
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'responsive-preview-'));
  console.log(`Launching responsive preview for ${target}...\n`);

  // Clean up temp dir on exit
  process.on('exit', () => {
    try { fs.rmSync(tmpDir, { recursive: true }); } catch {}
  });

  startServer(tmpDir, (port) => {
    const previewUrl = buildPreviewUrl(port, target, breakpoints, sizes);
    console.log(`\nPreview: ${previewUrl}\n`);
    openInBrowser(previewUrl);
  });
} else {
  // Static file — serve the target directory with preview.html alongside it
  const resolvedPath = path.resolve(target);

  if (!fs.existsSync(resolvedPath)) {
    console.error(`Error: Path does not exist: ${resolvedPath}`);
    process.exit(1);
  }

  const stat = fs.statSync(resolvedPath);
  const serveDir = stat.isDirectory() ? resolvedPath : path.dirname(resolvedPath);
  const fileName = stat.isDirectory() ? 'index.html' : path.basename(resolvedPath);

  console.log(`Launching responsive preview for ${resolvedPath}...\n`);

  startServer(serveDir, (port) => {
    const targetUrl = `http://127.0.0.1:${port}/${encodeURIComponent(fileName)}`;
    const previewUrl = buildPreviewUrl(port, targetUrl, breakpoints, sizes);
    console.log(`\nPreview: ${previewUrl}\n`);
    openInBrowser(previewUrl);
  });
}
