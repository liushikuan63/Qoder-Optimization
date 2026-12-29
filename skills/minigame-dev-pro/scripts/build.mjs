/**
 * 本地构建 / 出包闭环（自研，1.0.7 新增）
 *
 * 职责：把已 scaffold 的小游戏项目构建为可上传的平台包，并做包体预算审计。
 *
 * 设计边界（严格，避免表面功能 / 弄虚作假）：
 *  - 原生小游戏（engine=native）：分发物即源码目录本身，本脚本在离线环境下真实"组装包"——
 *    将项目文件（排除 node_modules/.git 等）复制到输出目录，产出可直接被微信开发者工具上传的包。
 *    此路径不依赖任何外部 CLI，可在沙箱内真实跑通。
 *  - Cocos / Laya 引擎项目：必须经引擎 CLI 产出 game.js，本脚本检测引擎 CLI；缺失时
 *    **优雅降级**（built:false + 安装提示），绝不伪造一次"成功构建"。
 *  - 微信开发者工具 CLI：负责 preview/upload，不是"编译"。原生包组装无需它；引擎构建产物的
 *    上传由 qa-gate / 上传环节处理。因此 build 本身只在引擎构建路径里依赖引擎 CLI。
 *  - 包体预算：从 references/data/platforms.json 按平台读取，供构建、分析与就绪度检查共用。
 *  - 预算超标的处置：build 如实报告 preflight.budget.status='over' 并写入 warnings，**不**自行 exit 1；
 *    硬失败由 tests/qa-gate.mjs 负责（构建与闸门职责分离，避免双重所有权）。
 *  - CLI 缺失 / 引擎 CLI 缺失：降级为 built:false + installHint，exit 0（不中断链路）。
 *  - 项目结构非法 / 真实构建命令失败：outputError exit 1（这是真错误，不是降级）。
 *
 * 依赖：仅 node 内置模块（fs / path / os / child_process）。0 外部依赖。
 */

import { existsSync, lstatSync, readdirSync, mkdirSync, copyFileSync, readFileSync, realpathSync,
  mkdtempSync, renameSync, rmdirSync, rmSync } from 'node:fs';
import { join, dirname, basename, isAbsolute, resolve, relative, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { platform as osPlatform, homedir } from 'node:os';
import { spawn, execSync } from 'node:child_process';

import { detectProject, listFiles, PACKAGE_EXCLUDES } from './lib/project-detector.mjs';
import { outputSuccess, outputError, parseArgs, printHelp } from './lib/output-formatter.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SKILL_ROOT = resolve(__dirname, '..');
const PLATFORMS_JSON = join(SKILL_ROOT, 'references', 'data', 'platforms.json');

const SUPPORTED_PLATFORMS = ['wechat', 'douyin'];

const HELP = `小游戏本地构建 / 出包闭环

用法:
  node scripts/build.mjs --platform <wechat|douyin> --project <项目路径> [选项]

必填:
  --platform <name>     目标平台：wechat | douyin（其他平台预算未核实，后续版本再补）
  --project <path>      已 scaffold 的小游戏项目目录（需含 game.json + game.js）

可选:
  --engine <name>       指定引擎：cocos | laya | native | auto（默认 auto=推断）
  --out <dir>           项目外全新或空目录，默认 <项目名>-build-<platform>，占用时自动增加后缀
  --virtual-payment     已确认开通抖音虚拟支付，按扩容预算检查分包
  --cli <path>          指定引擎 CLI 路径（覆盖自动探测）
  --json                输出 JSON 结构化结果
  --help                显示本帮助

退出码:
  0  命令正常完成（可能 built:false 降级，详见输出）
  1  项目结构非法 / 真实构建命令失败（真错误）

说明:
  原生小游戏离线即可组装包（built:true）；Cocos/Laya 需引擎 CLI，缺失则降级提示。`;

// ---- 主流程 ----

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) printHelp(HELP);

  const platform = args.platform;
  const projectPath = args.project;
  const engineArg = args.engine || 'auto';
  const json = !!args.json;
  const cliOverride = args.cli || null;

  // 1) 参数校验
  if (!platform) {
    outputError('缺少必填参数 --platform（wechat|douyin）', { hint: 'node scripts/build.mjs --platform wechat --project <路径>' }, json);
  }
  if (!SUPPORTED_PLATFORMS.includes(platform)) {
    // 诚实：拒绝为预算未核实的平台猜测包体上限
    outputError(
      `当前仅支持 wechat/douyin 构建；平台 "${platform}" 的包体预算在 platforms.json 中为 pending-verify，禁止猜测上限。`,
      { hint: '请使用 --platform wechat 或 --platform douyin；多平台矩阵待后续版本补充' },
      json,
    );
  }
  if (!projectPath) {
    outputError('缺少必填参数 --project <项目路径>', { hint: 'node scripts/build.mjs --platform wechat --project <路径>' }, json);
  }
  const absProject = resolve(projectPath);
  if (!existsSync(absProject)) {
    outputError(`项目路径不存在: ${absProject}`, {}, json);
  }

  // 2) 加载平台预算
  const platforms = loadPlatforms();
  const pmeta = platforms[platform];
  if (!pmeta || !pmeta.packageLimitMB || typeof pmeta.packageLimitMB !== 'object') {
    outputError(
      `平台 "${platform}" 的 packageLimitMB 在 platforms.json 中未核实（pending-verify），无法执行包体预算审计。`,
      { hint: '待补全该平台官方包体上限核实后再构建' },
      json,
    );
  }
  const budget = pmeta.packageLimitMB;
  const globalObject = pmeta.globalObject || null;

  // 3) 结构检测
  const detection = detectProject(absProject);
  if (!detection.valid || detection.type !== 'minigame') {
    outputError(
      '项目结构不合法，无法构建：' + (detection.errors.length ? detection.errors.join('；') : `检测到类型=${detection.type}（需 minigame）`),
      { type: detection.type, info: detection.info },
      json,
    );
  }

  // 4) 引擎判定
  let engine = engineArg === 'auto' ? detection.info.engine : engineArg;
  if (!['cocos', 'laya', 'native'].includes(engine)) {
    // 无法判定引擎：原生小游戏也能组装包，降级为 native 处理（诚实标注 confidence=low）
    engine = 'native';
  }
  const engineVersion = engineArg === 'auto' ? detection.info.engineVersion : null;

  // 5) 包体预算审计（静态，不依赖 CLI）
  const budgetReport = auditBudget(absProject, detection, budget, platform, args['virtual-payment']);

  // 6) 构建 / 组装
  let outDir = args.out ? resolve(args.out) : resolve(dirname(absProject), `${basename(absProject)}-build-${platform}`);
  if (!args.out && existsSync(outDir)) outDir += '-' + randomUUID();
  try {
    validateOutput(absProject, outDir);
  } catch (error) {
    outputError(error.message, {}, json);
  }
  const buildResult = await performBuild({
    platform, engine, absProject, outDir, cliOverride, json,
  });

  // 7) 汇总输出
  const warnings = [];
  if (budgetReport.status !== 'ok') {
    warnings.push(`包体超预算：${budgetReport.summary}`);
  }
  if (!buildResult.built) {
    warnings.push(buildResult.message || '未产出平台包（降级）');
  }

  outputSuccess({
    platform,
    globalObject,
    engine,
    engineVersion,
    engineConfidence: detection.info.engineConfidence,
    built: buildResult.built,
    cliFound: buildResult.cliFound,
    cliPath: buildResult.cliPath || null,
    outputDir: buildResult.built ? outDir : null,
    method: buildResult.method || null,
    preflight: {
      structureValid: true,
      budget: budgetReport,
    },
    warnings,
    installHint: buildResult.installHint || null,
  }, json);
}

// ---- 平台预算加载 ----

export function loadPlatforms() {
  try {
    const raw = JSON.parse(readFileSync(PLATFORMS_JSON, 'utf-8'));
    return raw.platforms || {};
  } catch (e) {
    outputError(`读取 platforms.json 失败: ${e.message}`, { path: PLATFORMS_JSON }, false);
  }
}

// ---- 包体预算审计 ----

export function auditBudget(projectPath, detection, budget, platform, virtualPayment = false) {
  const files = listFiles(projectPath, [], PACKAGE_EXCLUDES, true);
  const subpackages = detection.info.subpackages || [];
  const split = subpackages.length > 0;
  const expanded = platform === 'douyin' && split && virtualPayment === true;
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  const checks = [];
  const mb = bytes => +(bytes / 1024 / 1024).toFixed(2);
  function check(scope, bytes, limitMB, extra = {}) {
    if (!Number.isFinite(limitMB) || limitMB <= 0) throw new Error('缺少有效平台限额：' + scope);
    // 显示值可四舍五入，判定须精确到字节。
    return { scope, bytes, mb: mb(bytes), limitMB, over: bytes > limitMB * 1024 * 1024, ...extra };
  }

  let mainBytes = totalBytes;
  for (const sub of subpackages) {
    const root = (sub.root || sub.name).replace(/\/+$/, '');
    const contents = files.filter(f => f.relPath.startsWith(root + '/'));
    const bytes = contents.reduce((sum, file) => sum + file.size, 0);
    mainBytes -= bytes;
    const meta = { root, name: sub.name, fileCount: contents.length, independent: sub.independent === true };
    if (platform === 'wechat') {
      const limit = meta.independent ? budget.independentSub : budget.total;
      checks.push(check('sub:' + root, bytes, limit, meta));
    } else {
      const limit = expanded ? budget.singleSubWithVp : budget.singleSub;
      checks.push(check('sub:' + root, bytes, limit, { ...meta, limitVpMB: budget.singleSubWithVp }));
    }
  }
  // 抖音非分包只有整包上限。分包时主包、合计和单分包分别检查。
  if (platform === 'douyin' && !split) {
    checks.unshift(check('nonSubTotal', totalBytes, budget.nonSubTotal));
  } else {
    let totalLimit = budget.total;
    if (platform === 'douyin') totalLimit = expanded ? budget.subTotalWithVp : budget.subTotal;
    checks.unshift(check('main', mainBytes, budget.main), check('total', totalBytes, totalLimit));
  }
  const over = checks.filter(c => c.over);
  const status = over.length ? (over[0].scope === 'main' ? 'over-main' : 'over-total') : 'ok';
  const summary = over.length
    ? over.map(c => `${c.scope}=${c.bytes} 字节 > 上限${c.limitMB}MB`).join('；')
    : '全部在预算内';
  return { platform, mainMB: mb(mainBytes), totalMB: mb(totalBytes), limit: budget, expanded, checks, status, summary };
}

// ---- 构建 / 组装 ----

async function performBuild({ platform, engine, absProject, outDir, cliOverride, json }) {
  if (engine === 'native') {
    // 原生小游戏：分发物即源码，离线组装包
    try {
      assemblePackage(absProject, outDir);
      return { built: true, cliFound: true, cliPath: null, method: 'package-assembly', message: null, installHint: null };
    } catch (e) {
      outputError(`包组装失败: ${e.message}`, {}, json);
    }
  }

  // Cocos / Laya：需引擎 CLI
  const cli = findEngineCli(engine, cliOverride);
  if (!cli.found) {
    return {
      built: false,
      cliFound: false,
      cliPath: null,
      method: null,
      message: `未找到 ${engine} 引擎 CLI，无法产出 game.js 构建物。`,
      installHint: cli.error,
    };
  }
  // 引擎 CLI 存在：调用其构建命令，产出到 outDir
  const r = await runEngineBuild(engine, platform, absProject, outDir, cli.cliPath);
  if (!r.ok) {
    outputError(`引擎构建失败: ${r.error}`, { stdout: r.stdout?.slice(0, 800), stderr: r.stderr?.slice(0, 800) }, json);
  }
  return { built: true, cliFound: true, cliPath: cli.cliPath, method: `engine-build:${engine}`, message: null, installHint: null };
}

function overlaps(a, b) {
  const rel = relative(a, b);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
}

// 还原现存祖先的实际路径，避免通过目录联接把输出写回项目内部。
function validateOutput(projectPath, outDir) {
  let parent = outDir;
  while (!existsSync(parent)) {
    if (dirname(parent) === parent) throw new Error('输出路径不可访问：' + outDir);
    parent = dirname(parent);
  }
  const target = resolve(realpathSync(parent), relative(parent, outDir));
  const source = realpathSync(projectPath);
  if (overlaps(source, target) || overlaps(target, source)) {
    throw new Error('输出目录不得与源项目重叠，请指定独立的 --out');
  }
  if (existsSync(outDir) && (!lstatSync(outDir).isDirectory() || readdirSync(outDir).length)) {
    throw new Error('输出位置已占用，请使用全新或空的 --out 目录');
  }
}

// 先在同一文件系统的临时目录完成复制和结构校验，只清理本次创建的临时目录。
function assemblePackage(projectPath, outDir) {
  mkdirSync(dirname(outDir), { recursive: true });
  const staging = mkdtempSync(join(dirname(outDir), '.minigame-stage-'));
  try {
    for (const file of listFiles(projectPath, [], PACKAGE_EXCLUDES, true)) {
      const dest = join(staging, file.relPath);
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(file.path, dest);
    }
    const assembled = detectProject(staging);
    if (!assembled.valid || assembled.type !== 'minigame') throw new Error('组装结果缺少有效小游戏入口');
    validateOutput(projectPath, outDir);
    if (existsSync(outDir)) rmdirSync(outDir); // 仅空目录允许移除，禁止递归清空旧输出。
    renameSync(staging, outDir);
  } finally {
    if (existsSync(staging)) rmSync(staging, { recursive: true, force: true });
  }
}

// ---- 引擎 CLI 探测 ----

function findEngineCli(engine, override) {
  if (override) {
    if (existsSync(override)) return { found: true, cliPath: override, error: null };
    return { found: false, cliPath: null, error: `指定的引擎 CLI 路径不存在: ${override}` };
  }
  const names = engine === 'cocos'
    ? ['cocos', 'CocosCreator', 'Cocos Creator.exe', 'cocos-console']
    : ['laya', 'LayaAir', 'layacmd', 'layaair'];
  // 1) PATH 探测
  for (const n of names) {
    const p = which(n);
    if (p) return { found: true, cliPath: p, error: null };
  }
  // 2) 常见安装目录
  const dirs = engine === 'cocos'
    ? ['C:\\Program Files\\Cocos Creator', 'C:\\CocosCreator', join(homedir(), 'CocosCreator')]
    : ['C:\\Program Files\\LayaAir', 'C:\\LayaAir', join(homedir(), 'LayaAir')];
  for (const d of dirs) {
    if (existsSync(d)) {
      const exe = engine === 'cocos' ? join(d, 'CocosCreator.exe') : join(d, 'layacmd');
      if (existsSync(exe)) return { found: true, cliPath: exe, error: null };
    }
  }
  return {
    found: false,
    cliPath: null,
    error: `未找到 ${engine} 引擎 CLI（已尝试 PATH 与常见目录）。请安装 Cocos Creator / LayaAir IDE，或用 --cli 指定其可执行文件路径。`,
  };
}

function runEngineBuild(engine, platform, projectPath, outDir, cliPath) {
  return new Promise((resolve) => {
    // 命令形态因引擎/版本而异，这里给出通用封装；真实可用需用户在环境中验证。
    const target = platform === 'wechat' ? 'wechatgame' : platform === 'douyin' ? 'douyin' : platform;
    const args = engine === 'cocos'
      ? ['--project', projectPath, '--build', `platform=${target};debug=false`]
      : ['build', '--project', projectPath, '--platform', target, '--out', outDir];
    let child;
    try {
      child = spawn(cliPath, args, { cwd: projectPath, windowsHide: true, shell: osPlatform() === 'win32' });
    } catch (e) {
      resolve({ ok: false, error: `引擎 CLI 启动失败: ${e.message}`, stdout: '', stderr: '' });
      return;
    }
    let stdout = ''; let stderr = '';
    const timer = setTimeout(() => { try { child.kill('SIGTERM'); } catch (_) {} }, 300000);
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, code, stdout, stderr, error: code === 0 ? null : `引擎 CLI 退出码 ${code}` });
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, error: `引擎 CLI 错误: ${err.message}`, stdout, stderr });
    });
  });
}

// ---- 小工具 ----

function which(name) {
  const isWin = osPlatform() === 'win32';
  const cmd = isWin ? 'where' : 'command';
  const parts = isWin ? ['where', name] : ['command', '-v', name];
  try {
    const out = execSync(cmd + ' ' + parts.slice(1).map((a) => `"${a}"`).join(' '), { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    return out ? out.split(/\r?\n/)[0] : null;
  } catch (_) {
    return null;
  }
}

// 仅当作为 CLI 直接运行时执行；被 qa-gate 等模块 import 时不自动运行
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main().catch((e) => {
    outputError(`build.mjs 未预期错误: ${e.message}`, {}, !!parseArgs().json);
  });
}
