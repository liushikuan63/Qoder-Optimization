#!/usr/bin/env node
'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { inflateSync, crc32 } = require('node:zlib');

const DEFAULT_BREAKPOINTS = [375, 768, 1024, 1440];
const DEFAULT_HEIGHT = 900;
const MAX_PIXELS = 64 * 1024 * 1024;
const MAX_PNG_BYTES = 128 * 1024 * 1024;

function parseArgs(args, env = process.env) {
  const result = { url: null, breakpoints: DEFAULT_BREAKPOINTS, isBefore: false, outputDir: './snapshots',
    browser: env.RESPONSIVE_BROWSER || null, height: DEFAULT_HEIGHT, timeout: 30000, waitFor: null };
  const value = (i, flag) => {
    const item = args[i];
    if (!item || item.startsWith('--')) throw new Error(`Missing ${flag} value.`);
    return item;
  };
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flag === '--breakpoints') {
      const values = args[++i]?.split(',');
      if (!values || values.length > 16 || values.some(v => !/^\d+$/.test(v.trim()) || Number(v) < 1 || Number(v) > 8192)) {
        throw new Error('Invalid --breakpoints: use 1–16 integer widths from 1 to 8192.');
      }
      result.breakpoints = [...new Set(values.map(Number))];
    } else if (flag === '--before') result.isBefore = true;
    else if (['--output', '--browser', '--wait-for'].includes(flag)) {
      result[{ '--output': 'outputDir', '--browser': 'browser', '--wait-for': 'waitFor' }[flag]] = value(++i, flag);
    } else if (['--height', '--timeout'].includes(flag)) {
      const item = value(++i, flag), max = flag === '--height' ? 8192 : 120000;
      if (!/^\d+$/.test(item) || Number(item) < (flag === '--height' ? 1 : 100) || Number(item) > max) {
        throw new Error(`Invalid ${flag}: use an integer from ${flag === '--height' ? 1 : 100} to ${max}.`);
      }
      result[flag.slice(2)] = Number(item);
    } else if (!result.url && !flag.startsWith('--')) result.url = flag;
    else throw new Error(`Unknown argument: ${flag}`);
  }
  if (result.url) {
    let parsed;
    try { parsed = new URL(result.url); } catch { throw new Error('Provide an absolute http:// or https:// URL.'); }
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Only http:// and https:// URLs are supported.');
  }
  return result;
}

function captureScreenshot(url, width, outputName, run = spawnSync, options = {}) {
  const { height = DEFAULT_HEIGHT, timeout = 30000, waitFor = null } = options;
  const script = `
    const page = await browser.newPage();
    try {
      let documentResponse, revision = 0, navigating = false;
      const frame = page.mainFrame();
      page.on('request', request => { if (request.isNavigationRequest() && request.frame() === frame) { navigating = true; revision++; } });
      page.on('response', response => { if (response.request().isNavigationRequest() && response.frame() === frame) documentResponse = response; });
      page.on('framenavigated', current => { if (current === frame) { navigating = false; revision++; } });
      await page.setViewportSize({ width: ${width}, height: ${height} });
      const response = await page.goto(${JSON.stringify(url)}, { waitUntil: "domcontentloaded", timeout: ${timeout} });
      if (response && response.status() >= 400) throw new Error('HTTP ' + response.status());
      documentResponse ||= response;
      ${waitFor ? `await page.waitForSelector(${JSON.stringify(waitFor)}, { state: 'visible', timeout: ${timeout} });` : ''}
      if (!documentResponse || navigating) throw new Error('Navigation has no settled HTTP document response.');
      if (documentResponse.status() >= 400) throw new Error('HTTP ' + documentResponse.status());
      const captureRevision = revision, captureUrl = page.url();
      const buf = await page.screenshot({ fullPage: true, timeout: ${timeout} });
      if (navigating || revision !== captureRevision || page.url() !== captureUrl) throw new Error('Document changed during screenshot; retry a stable ready state.');
      console.log(await saveScreenshot(buf, ${JSON.stringify(outputName)}));
    } finally {
      await page.close();
    }
  `;
  // Only the fixed command crosses cmd.exe; all URL, selector and path data is stdin.
  const windows = process.platform === 'win32';
  const result = run(windows ? 'cmd.exe' : 'dev-browser', windows ? ['/d', '/s', '/c', 'dev-browser --headless'] : ['--headless'], {
    input: script, encoding: 'utf8', timeout, windowsHide: true,
  });
  if (result.error) throw new Error(`Unable to run dev-browser: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`dev-browser failed (${result.status ?? result.signal}): ${(result.stderr || '').trim()}`);
  const savedPath = (result.stdout || '').trim().split(/\r?\n/).pop();
  if (!savedPath) throw new Error('dev-browser returned no screenshot path.');
  return savedPath;
}

// A PNG signature or IHDR alone is insufficient: verify every chunk, compressed stream,
// scanline length/filter and requested dimensions before publishing an image as evidence.
function validatePng(buffer, { width: expectedWidth, minHeight = 1, height: expectedHeight } = {}) {
  const fail = message => { throw new Error(`Invalid PNG: ${message}`); };
  if (!Buffer.isBuffer(buffer) || buffer.length > MAX_PNG_BYTES || buffer.length < 45 || !buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) fail('signature or file size');
  let offset = 8, header, ended = false, sawData = false, dataEnded = false, palette = false;
  const compressed = [];
  while (offset < buffer.length) {
    if (offset + 12 > buffer.length) fail('truncated chunk');
    const length = buffer.readUInt32BE(offset), end = offset + length + 12;
    if (end > buffer.length) fail('truncated chunk data');
    const type = buffer.toString('ascii', offset + 4, offset + 8), data = buffer.subarray(offset + 8, end - 4);
    if (!/^[A-Za-z]{4}$/.test(type) || crc32(buffer.subarray(offset + 4, end - 4)) !== buffer.readUInt32BE(end - 4)) fail('chunk CRC or type');
    if (!header && type !== 'IHDR') fail('IHDR must be first');
    if (type === 'IHDR') {
      if (header || length !== 13) fail('invalid IHDR');
      const width = data.readUInt32BE(0), height = data.readUInt32BE(4), depth = data[8], color = data[9];
      const allowed = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
      if (!width || !height || height > 32000 || width * height > MAX_PIXELS || !allowed[color]?.includes(depth) || data[10] || data[11] || data[12] > 1) fail('unsupported or excessive dimensions/encoding');
      if (expectedWidth !== undefined && width !== expectedWidth) fail(`width ${width}, expected ${expectedWidth}`);
      if (height < minHeight || (expectedHeight !== undefined && height !== expectedHeight)) fail(`height ${height}, expected ${expectedHeight ?? `at least ${minHeight}`}`);
      header = { width, height, depth, color, interlaced: data[12] };
    } else if (type === 'PLTE') {
      if (sawData || palette || !length || length % 3 || length > 768 || [0, 4].includes(header.color)) fail('invalid palette');
      if (header.color === 3 && length / 3 > 2 ** header.depth) fail('palette exceeds bit depth');
      palette = true;
    } else if (type === 'IDAT') {
      if (dataEnded || (header.color === 3 && !palette)) fail('invalid IDAT sequence');
      sawData = true; compressed.push(data);
    } else if (type === 'IEND') {
      if (length || !sawData || end !== buffer.length) fail('invalid or trailing IEND');
      ended = true;
    } else if (type[0] === type[0].toUpperCase()) fail(`unknown critical chunk ${type}`);
    if (sawData && type !== 'IDAT') dataEnded = true;
    offset = end;
  }
  if (!ended) fail('missing IEND');
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[header.color];
  const passes = header.interlaced ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
  const rows = passes.map(([x, y, dx, dy]) => {
    const w = Math.max(0, Math.ceil((header.width - x) / dx)), h = Math.max(0, Math.ceil((header.height - y) / dy));
    return { bytes: Math.ceil(w * channels * header.depth / 8) + 1, count: w ? h : 0 };
  });
  const size = rows.reduce((sum, row) => sum + row.bytes * row.count, 0);
  let decoded;
  const encoded = Buffer.concat(compressed);
  try {
    const result = inflateSync(encoded, { maxOutputLength: size + 1, info: true });
    if (result.engine.bytesWritten !== encoded.length) fail('trailing compressed data');
    decoded = result.buffer;
  }
  catch { fail('invalid compressed image data'); }
  if (decoded.length !== size) fail('incorrect decompressed image length');
  let rowOffset = 0;
  for (const row of rows) for (let y = 0; y < row.count; y++) {
    if (decoded[rowOffset] > 4) fail('invalid scanline filter');
    rowOffset += row.bytes;
  }
  return { width: header.width, height: header.height };
}

const digest = buffer => createHash('sha256').update(buffer).digest('hex');
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
function reportHtml(title, message, panels = '') {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>body{margin:24px;background:#111;color:#eee;font:16px system-ui}main{display:flex;gap:24px;overflow:auto}section{flex:none}img{display:block;max-width:none;border:1px solid #777}p{max-width:80ch;overflow-wrap:anywhere}</style><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p><main>${panels}</main></html>`;
}
function imageHtml(file, label) {
  return `<section><h2>${escapeHtml(label)}</h2><img alt="${escapeHtml(label)}" src="data:image/png;base64,${fs.readFileSync(file).toString('base64')}"></section>`;
}
function writeAtomic(file, data) {
  const pending = `${file}.${randomUUID()}.tmp`;
  try { fs.writeFileSync(pending, data); fs.renameSync(pending, file); }
  finally { if (fs.existsSync(pending)) fs.unlinkSync(pending); }
}
function readPng(file, dimensions) {
  if (!fs.statSync(file).isFile() || fs.statSync(file).size > MAX_PNG_BYTES) throw new Error('Screenshot is not a bounded regular file.');
  const buffer = fs.readFileSync(file);
  return { buffer, dimensions: validatePng(buffer, dimensions) };
}
function archivePrevious(targetDir, runId) {
  const names = ['manifest.json', 'composite.html', 'comparison.html'].filter(name => fs.existsSync(path.join(targetDir, name)));
  if (!names.length) return undefined;
  const dir = path.join('history', runId);
  fs.mkdirSync(path.join(targetDir, dir), { recursive: true });
  for (const name of names) fs.copyFileSync(path.join(targetDir, name), path.join(targetDir, dir, name));
  return dir;
}
function compareBaseline(outputDir, settings, captures) {
  const root = path.join(outputDir, 'before');
  if (!fs.existsSync(root)) return { status: 'absent', message: 'No baseline was supplied.', panels: '' };
  try {
    const baseline = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
    if (baseline.schema !== 1 || baseline.status !== 'complete' || !Array.isArray(baseline.captures)) throw new Error('Baseline is not a completed manifest capture.');
    if (JSON.stringify(baseline.settings) !== JSON.stringify(settings)) return { status: 'incompatible', message: 'Baseline URL or capture settings differ. Capture a matching --before run.', panels: '' };
    const before = new Map();
    for (const width of settings.breakpoints) {
      const entry = baseline.captures.find(item => item.width === width && item.status === 'captured');
      if (!entry || typeof entry.file !== 'string' || !entry.sha256) throw new Error(`Baseline is missing ${width}px evidence.`);
      const file = fs.realpathSync(path.resolve(root, entry.file));
      const relative = path.relative(fs.realpathSync(root), file);
      if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('Baseline path leaves its evidence directory.');
      const { buffer } = readPng(file, { width, minHeight: settings.height, height: entry.png?.height });
      if (digest(buffer) !== entry.sha256) throw new Error(`Baseline ${width}px digest changed.`);
      before.set(width, file);
    }
    return { status: 'matched', runId: baseline.runId, message: 'Same target and capture settings; inspect the images for visual changes.',
      panels: captures.filter(item => item.status === 'captured').map(item => `<section><h2>${item.width}px</h2><div style="display:flex;gap:12px">${imageHtml(before.get(item.width), 'BEFORE')}${imageHtml(path.join(outputDir, item.file), 'AFTER')}</div></section>`).join('') };
  } catch (error) { return { status: 'invalid', message: `Baseline cannot be verified: ${error.message}`, panels: '' }; }
}

async function main(args, capture) {
  const options = parseArgs(args);
  const { url, breakpoints, isBefore, outputDir, browser, height, timeout, waitFor } = options;
  if (!url) {
    console.log('Responsive Snapshot\nUsage: node snapshot.js <http(s)-url> [--browser <Chrome-or-Edge-executable>] [--height 900] [--wait-for <selector>] [--timeout 30000] [--breakpoints 375,768,1024,1440] [--before] [--output ./snapshots]\nDefault: dev-browser provider. RESPONSIVE_BROWSER can select the native browser.');
    return 0;
  }
  if (typeof crc32 !== 'function') throw new Error('PNG validation requires Node.js 22.2+ (project runtime: Node.js 24).');
  const targetDir = path.resolve(isBefore ? path.join(outputDir, 'before') : outputDir);
  fs.mkdirSync(targetDir, { recursive: true });
  const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
  const runDir = path.join(targetDir, 'runs', runId);
  fs.mkdirSync(runDir, { recursive: true });
  const settings = { url: new URL(url).href, breakpoints, height, waitFor, timeout, provider: browser ? 'chromium' : 'dev-browser',
    browser: browser ? path.resolve(browser) : null, deviceScaleFactor: 1, mobile: false, fullPage: true };
  const manifest = { schema: 1, runId, startedAt: new Date().toISOString(), status: 'running', settings, captures: [],
    archivedPrevious: archivePrevious(targetDir, runId), comparison: { status: 'pending' } };
  const publish = (composite, comparison) => {
    for (const dir of [runDir, targetDir]) {
      writeAtomic(path.join(dir, 'composite.html'), composite);
      writeAtomic(path.join(dir, 'comparison.html'), comparison);
      writeAtomic(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    }
  };
  publish(reportHtml('Responsive Snapshots', `Capture running: ${runId}. No previous images are shown.`), reportHtml('Responsive Comparison', 'This run has not produced a comparison.'));
  console.log(`Capturing ${breakpoints.length} breakpoints for ${url}...\nOutput: ${runDir}`);
  const captureOne = capture || (browser
    ? (target, width) => require('./capture-chromium.js').captureChromium({ url: target, width, height, browser, waitFor, timeout })
    : (target, width, name) => captureScreenshot(target, width, name, spawnSync, options));
  for (const width of breakpoints) {
    process.stdout.write(`  ${width}px... `);
    try {
      const result = await captureOne(url, width, `snapshot-${width}.png`, options);
      const buffer = typeof result === 'string' ? readPng(result, { width, minHeight: height }).buffer : result.buffer;
      const dimensions = validatePng(buffer, { width, minHeight: height, height: result?.metadata?.captureHeight });
      const file = path.join('runs', runId, `snapshot-${width}.png`);
      writeAtomic(path.join(targetDir, file), buffer);
      manifest.captures.push({ width, status: 'captured', file, png: dimensions, sha256: digest(buffer), ...(result?.metadata ? { metadata: result.metadata } : {}) });
      console.log('done');
    } catch (error) {
      manifest.captures.push({ width, status: 'failed', error: error.message, ...(error.captureMetadata ? { metadata: error.captureMetadata } : {}) });
      console.log(`failed: ${error.message}`);
      if (error.code === 'ABORT_ERR') break;
    }
  }
  const good = manifest.captures.filter(item => item.status === 'captured'), failed = breakpoints.length - good.length;
  manifest.status = failed ? (good.length ? 'partial' : 'failed') : 'complete';
  const comparison = isBefore ? { status: 'baseline', message: 'Baseline capture; no comparison requested.', panels: '' }
    : failed === breakpoints.length ? { status: 'unavailable', message: 'No images were captured in this run.', panels: '' }
      : compareBaseline(path.resolve(outputDir), settings, manifest.captures);
  const { panels, ...comparisonInfo } = comparison;
  manifest.comparison = comparisonInfo;
  manifest.finishedAt = new Date().toISOString();
  publish(reportHtml('Responsive Snapshots', `${manifest.status}: ${good.length}/${breakpoints.length} requested captures. Run ${runId}.`,
    good.map(item => imageHtml(path.join(targetDir, item.file), `${item.width}px`)).join('')),
  reportHtml('Responsive Comparison', comparison.message, panels));
  const comparisonFailed = ['invalid', 'incompatible'].includes(comparison.status);
  console.log(`\nComposite: ${path.join(targetDir, 'composite.html')}\nManifest: ${path.join(targetDir, 'manifest.json')}`);
  if (comparisonFailed) console.error(comparison.message);
  console.log(failed ? `\nIncomplete: ${failed} requested breakpoint(s) failed; successful captures are retained.` : comparisonFailed ? '\nIncomplete: baseline comparison failed; new captures are retained.' : '\nDone!');
  return failed || comparisonFailed ? 1 : 0;
}

module.exports = { parseArgs, captureScreenshot, validatePng, main };
if (require.main === module) main(process.argv.slice(2)).then(code => { process.exitCode = code; }).catch(error => { console.error(`Error: ${error.message}`); process.exitCode = 1; });
