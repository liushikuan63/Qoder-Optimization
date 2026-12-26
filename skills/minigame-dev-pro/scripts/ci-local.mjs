/**
 * 本地轻量 CI 等价物（自研，1.1.0 新增）
 *
 * 职责：对标头部 CI Pipeline 思想，但**只做本地脚本、不建 GitHub Actions 服务器**。
 *       在提交/构建前跑一遍：① 全量 .mjs 语法检查；② 运行确定性质量闸门（不含需联网的 link-audit）。
 *       任一失败即 exit 1，作为本地 pre-commit / 构建校验等价物。
 *
 * 边界（human-in-the-loop）：
 *  - 只跑确定性、可离线执行的检查；link-audit（官方链接探活）需联网，交 CI 服务器或人工，本地不阻断。
 *  - 不替代平台官方面审/构建；真正的 Cocos/微信构建与运行依赖用户本地已装编辑器/CLI（缺失则降级提示）。
 *
 * 0 外部依赖。
 */

import { readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { outputSuccess, outputError, parseArgs, printHelp } from './lib/output-formatter.mjs';

const VERSION = '1.1.0';
const HELP = `本地轻量 CI 等价物（${VERSION}）

用法:
  node scripts/ci-local.mjs [--project <路径> --platform <wechat|douyin>] [--json]

可选:
  --project <path>   对项目跑 QA、数值、无障碍、本地化、资产及发行闸门
  --platform <name>  项目模式必填，支持 wechat 或 douyin
  --virtual-payment  已确认开通抖音虚拟支付，按扩容预算检查分包
  --json             输出 JSON
  --help             显示本帮助

退出码:
  0  无硬失败（warn / skip 单独列出，不计入通过）
  1  任一检查失败`;

const SKILL_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// 前八项只检查技能自身，后六项在项目模式返回结构化判定。
const SKILL_GATES = [
  'consistency-check', 'internal-consistency', 'freshness-gate', 'sensitive-word-gate',
  'ad-law-gate', 'ip-compliance-check', 'map-territory-check', 'scaffold-smoke',
];
const PROJECT_GATES = [
  'qa-gate', 'balance-gate', 'accessibility-gate', 'i18n-gate', 'asset-gate', 'release-gate',
];

function syntaxCheckAll() {
  const bad = [];
  for (const dir of ['scripts', 'scripts/lib', 'tests']) {
    for (const name of readdirSync(join(SKILL_ROOT, dir))) {
      if (!name.endsWith('.mjs')) continue;
      const file = join(dir, name);
      try {
        execFileSync(process.execPath, ['--check', join(SKILL_ROOT, file)], { stdio: 'pipe' });
      } catch (error) {
        bad.push(file + ': ' + (error.stderr || error.message).toString().split('\n')[0]);
      }
    }
  }
  return bad;
}

function runGate(name, project, args) {
  const argv = [join(SKILL_ROOT, 'tests', name + '.mjs')];
  if (project) {
    argv.push('--project', project, '--json');
    if (name === 'qa-gate') {
      argv.push('--platform', args.platform);
      if (args['virtual-payment'] === true) argv.push('--virtual-payment');
    }
  }
  try {
    const output = execFileSync(process.execPath, argv, { encoding: 'utf8', windowsHide: true, stdio: 'pipe' });
    if (!project) return 'pass';
    const result = JSON.parse(output);
    if (result.mode !== 'project' || result.ok !== true) return 'fail';
    return ['pass', 'warn', 'skip'].includes(result.gate) ? result.gate : 'fail';
  } catch {
    return 'fail';
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) printHelp(HELP);
  const json = !!args.json;
  if (args.project !== undefined && (typeof args.project !== 'string' || !args.project.trim())) {
    outputError('--project 需要一个目录', {}, json);
  }
  const project = args.project && resolve(args.project);
  if (project && !statSync(project, { throwIfNoEntry: false })?.isDirectory()) {
    outputError('--project 目录不存在: ' + project, {}, json);
  }
  if (project && !['wechat', 'douyin'].includes(args.platform)) {
    outputError('项目模式须指定 --platform wechat 或 --platform douyin', {}, json);
  }

  const syntaxErrors = syntaxCheckAll();
  const results = { pass: [], warn: [], skip: [], fail: [] };
  for (const name of SKILL_GATES) results[runGate(name)].push(name);
  for (const name of PROJECT_GATES) results[runGate(name, project, args)].push(name);
  const summary = {
    tool: 'ci-local',
    version: VERSION,
    syntax: { checked: syntaxErrors.length === 0, errors: syntaxErrors },
    gates: {
      total: SKILL_GATES.length + PROJECT_GATES.length,
      passed: results.pass.length,
      warned: results.warn,
      skipped: results.skip,
      failed: results.fail,
    },
    projectMode: !!project,
    platform: project ? args.platform : undefined,
  };
  if (syntaxErrors.length || results.fail.length) {
    outputError('本地 CI 校验未通过', {
      ...summary, syntaxErrors, failedGates: results.fail,
      hint: [...syntaxErrors, ...results.fail].join('、'),
    }, json);
  }
  const note = results.warn.length || results.skip.length
    ? '存在警告或跳过项，请查看 gates.warned 与 gates.skipped。'
    : '离线检查通过。联网探活、官方面审及构建需单独验证。';
  outputSuccess({ ...summary, note }, json);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main();
