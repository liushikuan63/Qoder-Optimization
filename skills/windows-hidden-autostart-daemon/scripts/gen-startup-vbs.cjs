#!/usr/bin/env node
// 生成 Windows 隐藏窗口 + 退出重拉 的 VBS 守护脚本（不写 Startup、不启进程）。
// 用法: node gen-startup-vbs.cjs --node <node绝对路径> --script <目标js绝对路径> --out <输出目录> [--name Label] [--interval 10] [--selftest]
// 退出码: 0=成功/自测通过 2=参数或路径非法 3=写盘失败
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const args = process.argv.slice(2);
const arg = (n, d = '') => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const has = (n) => args.includes('--' + n);
const die = (m, code = 2) => { console.error('ERROR ' + m); process.exit(code); };

function vbsLiteral(value) {
  return '"' + String(value).replace(/"/g, '""') + '"';
}

function render(o) {
  const interval = Math.trunc(Number(o.intervalSec));
  if (!(interval >= 1 && interval <= 600)) throw new Error('interval 必须是 1..600 秒，收到：' + o.intervalSec);
  if (!path.isAbsolute(o.nodePath)) throw new Error('--node 必须是绝对路径：' + o.nodePath);
  if (!path.isAbsolute(o.scriptPath)) throw new Error('--script 必须是绝对路径：' + o.scriptPath);
  if (!/\.(js|cjs|mjs)$/i.test(o.scriptPath)) throw new Error('--script 必须是 .js/.cjs/.mjs：' + o.scriptPath);
  const lines = [
    'Option Explicit',
    'Dim sh, nodeExe, targetJs, workdir, cmd, intervalMs',
    'Set sh = CreateObject("WScript.Shell")',
    'nodeExe = ' + vbsLiteral(o.nodePath),
    'targetJs = ' + vbsLiteral(o.scriptPath),
    'workdir = ' + vbsLiteral(o.workdir || path.dirname(o.scriptPath)),
    'intervalMs = ' + (interval * 1000),
    'cmd = Chr(34) & nodeExe & Chr(34) & " " & Chr(34) & targetJs & Chr(34)',
    'sh.CurrentDirectory = workdir',
    'Do',
    '  sh.Run cmd, 0, True',
    '  WScript.Sleep intervalMs',
    'Loop',
  ];
  return lines.join('\r\n') + '\r\n';
}

function forbiddenOut(dir) {
  const d = path.resolve(dir).toLowerCase().replace(/[\\/]/g, '/');
  if (d.includes('/start menu/programs/startup')) return '输出目录不得是 Startup（复制进 Startup 需单独批准，由第 3 步做）';
  if (d.startsWith('c:/windows') || d.includes('/program files')) return '输出目录不得是系统目录：' + dir;
  return null;
}

function mustThrow(fn, label) {
  let threw = false;
  try { fn(); } catch (e) { threw = true; if (!/必须是|必须|1\.\.600/.test(e.message)) throw e; }
  if (!threw) throw new Error('自测负对照失效：' + label + ' 未被拒绝');
}

function selftest() {
  const root = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'vbs-selftest-'));
  try {
    const spaced = 'D:\\Program Files\\demo\\server with space.cjs';
    const quoted = 'D:\\odd\\"name".js';
    const text = render({ nodePath: 'C:\\Program Files\\nodejs\\node.exe', scriptPath: spaced, intervalSec: 10 });
    const crlf = (text.match(/\r\n/g) || []).length;
    if (crlf === 0 || text.split('\n').length !== crlf + 1) throw new Error('自测：必须全 CRLF 行尾');
    if (!text.includes('D:\\Program Files\\demo\\server with space.cjs')) throw new Error('自测：反斜杠路径必须原样保留');
    if (!text.includes('Chr(34) & nodeExe')) throw new Error('自测：命令必须用 Chr(34) 包引号');
    if (!text.includes('sh.Run cmd, 0, True')) throw new Error('自测：必须隐藏窗口且阻塞等待退出');
    if (!text.includes('intervalMs = 10000')) throw new Error('自测：间隔换算错误');
    const q = render({ nodePath: 'C:\\n\\node.exe', scriptPath: quoted, intervalSec: 5 });
    if (!q.includes('"D:\\odd\\""name"".js"')) throw new Error('自测：内嵌双引号必须成对加倍');
    mustThrow(() => render({ nodePath: 'node', scriptPath: 'a.js', intervalSec: 5 }), '相对 node 路径');
    mustThrow(() => render({ nodePath: 'C:\\n\\node.exe', scriptPath: 'a.txt', intervalSec: 5 }), '非 js 目标');
    mustThrow(() => render({ nodePath: 'C:\\n\\node.exe', scriptPath: 'D:\\a.js', intervalSec: 0 }), '越界间隔');
    if (!forbiddenOut(path.join(process.env.APPDATA || 'C:\\Users\\x\\AppData\\Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup'))) throw new Error('自测负对照失效：Startup 输出未被拒绝');
    if (!forbiddenOut('C:\\Windows\\Temp')) throw new Error('自测负对照失效：系统目录输出未被拒绝');
    if (forbiddenOut(root)) throw new Error('自测误报：临时目录被判为禁用');
    const out = path.join(root, 'LabelA.vbs');
    fs.writeFileSync(out, text);
    if ((fs.readFileSync(out, 'latin1').match(/\r\n/g) || []).length !== crlf) throw new Error('自测：落盘后行尾丢失');
    console.log('SELFTEST_PASS positives=6 negatives=5 out=' + root);
    process.exit(0);
  } catch (e) {
    die('SELFTEST_FAIL ' + (e.message || String(e)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

if (has('selftest')) selftest();
const nodePath = arg('node'), scriptPath = arg('script'), out = arg('out');
if (!nodePath || !scriptPath || !out) die('缺参数：--node/--script/--out 必填（--selftest 可自证）');
const blocked = forbiddenOut(out);
if (blocked) die(blocked);
const label = arg('name', 'LocalDaemon').replace(/[^A-Za-z0-9_-]/g, '') || 'LocalDaemon';
const intervalSec = arg('interval', '10');
let text;
try {
  text = render({ nodePath, scriptPath, intervalSec });
} catch (e) {
  die(e.message || String(e));
}
let dir;
try {
  dir = path.resolve(out);
  fs.mkdirSync(dir, { recursive: true });
} catch (e) {
  die('输出目录不可用：' + e.message, 3);
}
const target = path.join(dir, label + '.vbs');
try {
  fs.writeFileSync(target, text, { flag: 'wx' });
} catch (e) {
  if (e.code === 'EEXIST') die('已存在同名 VBS，不覆盖：' + target, 3);
  die('写盘失败：' + e.message, 3);
}
console.log('VBS_OK ' + target + ' bytes=' + Buffer.byteLength(text) + ' interval=' + intervalSec + 's（未复制进 Startup、未启动进程）');
