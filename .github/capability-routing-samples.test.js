'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const repo = path.resolve(__dirname, '..');
const advisor = require(path.join(repo, 'scripts/capability-advisor.cjs'));
const { classifyAmbiguity } = require(path.join(repo, 'scripts/ambiguity-core.cjs'));

const USE_ACTIONS = new Set(['ASK_USE', 'AUTO_USE', 'AUTO_LOAD', 'KEEP']);
// 池里有源但本机不安装：用于验证缺失通用能力的安装占位排序。
const MISSING = ['write-repowiki'];
const WANTED = [
  'verify-before-claim', 'verify-ui-in-browser', 'parallel-orchestration', 'share-package-release',
  'ship-clean-pr', 'self-evolution', 'continuation-state-audit', 'vibecoding-doc', 'office-docs',
  'frontend-development', 'local-db-migrations', 'local-performance-evidence',
  'mysql', 'redis-core', 'architecture-designer',
  'clarify', 'clean-temp', 'edge-net-check', 'update-share-package',
  'desktop-update-push-triage', 'diagnose-windows-webview2-blank-window', 'diagnose-github-actions-quota',
  'static-asset-breakage-triage', 'electron-app-stuck-spinner-triage', 'hid-device-protocol-probe',
  'realtime-channel-delivery-triage', 'spa-loading-hang-triage',
  'benign-request-triage', 'repair-contract', 'interrogate',
];

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capability-routing-samples-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pkg = path.join(dir, 'pkg'), client = path.join(dir, 'client');
  const source = JSON.parse(fs.readFileSync(path.join(repo, 'catalog.json'), 'utf8'));
  const entries = source.entries.filter(entry => WANTED.includes(entry.name) || MISSING.includes(entry.name));
  assert.equal(entries.length, WANTED.length + MISSING.length, 'catalog sample entries must all exist');
  for (const entry of entries) {
    const from = path.join(repo, entry.source);
    const to = path.join(pkg, entry.source);
    const installed = WANTED.includes(entry.name);
    if (entry.category === 'skill') {
      // 匹配只读 SKILL.md；复制单个入口即可，避免测试因整目录复制变慢。
      fs.mkdirSync(to, { recursive: true });
      fs.copyFileSync(path.join(from, 'SKILL.md'), path.join(to, 'SKILL.md'));
      if (installed) {
        const tier = entry.install?.tier === 'core' ? 'skills' : 'skills-library';
        const target = path.join(client, tier, entry.name);
        fs.mkdirSync(target, { recursive: true });
        fs.copyFileSync(path.join(from, 'SKILL.md'), path.join(target, 'SKILL.md'));
      }
    } else if (entry.category === 'command') {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
      if (installed) {
        fs.mkdirSync(path.join(client, 'commands'), { recursive: true });
        fs.copyFileSync(from, path.join(client, 'commands', path.basename(entry.source)));
      }
    }
  }
  fs.writeFileSync(path.join(pkg, 'catalog.json'), JSON.stringify({ schema: 1, entries }, null, 2));
  const local = path.join(client, 'skills-library', 'kafka-development');
  fs.mkdirSync(local, { recursive: true });
  fs.writeFileSync(path.join(local, 'SKILL.md'), '---\nname: kafka-development\ndescription: Kafka 开发指南。触发词：kafka、消费延迟、分区\n---\n');
  const catalogFile = path.join(pkg, 'catalog.json');
  const plan = (prompt, phase = 'task') => advisor.planCapabilities({ catalogFile, clientRoot: client, prompt, phase });
  const hook = (prompt, session = 'hook-sample') => {
    fs.writeFileSync(path.join(client, 'share-package.json'), JSON.stringify({ catalog: catalogFile }));
    const env = { ...process.env, HOME: path.join(dir, 'home'), USERPROFILE: path.join(dir, 'home'), QODER_HOME: client };
    const result = spawnSync(process.execPath, [path.join(repo, 'scripts/rules-reminder.js')], {
      env, cwd: dir, input: JSON.stringify({ prompt, session_id: session }), encoding: 'utf8', timeout: 20000,
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return JSON.parse(result.stdout).hookSpecificOutput.additionalContext;
  };
  return { dir, pkg, client, catalogFile, plan, hook };
}

const samples = [
  { prompt: '帮我验证一下这个改动', expect: ['verify-before-claim'] },
  { prompt: '页面改好了，用浏览器验收并截图', expect: ['verify-ui-in-browser'] },
  { prompt: '表格操作列按钮换行，帮我验收', expect: ['verify-ui-in-browser'] },
  { prompt: '把订单、用户、报表三个模块拆分开发', expect: ['parallel-orchestration'] },
  { prompt: '发布分享包 0.1.4', expect: ['share-package-release'] },
  { prompt: '提交并推送这个 PR', expect: ['ship-clean-pr'] },
  { prompt: '记住以后回复都用中文', expect: ['self-evolution'] },
  { prompt: '对这次修复做同题对照复盘', expect: ['self-evolution'] },
  { prompt: '继续上次的任务', expect: ['continuation-state-audit'] },
  { prompt: '帮我澄清一下需求，现在说不清', expect: ['clarify'] },
  { prompt: '写一份需求文档', expect: ['vibecoding-doc'] },
  { prompt: '用 redis 排查连接超时', expect: ['redis-core'] },
  { prompt: '优化 MySQL 慢查询', expect: ['mysql'] },
  { prompt: '用 kafka 排查消费延迟', expect: ['kafka-development'] },
  { prompt: '表结构要迁移，加一个字段', expect: ['local-db-migrations'] },
  { prompt: '帮我做性能优化，先建基线', expect: ['local-performance-evidence'] },
  { prompt: '前端页面样式错乱，帮我修', expect: ['frontend-development', 'verify-ui-in-browser'] },
  { prompt: '梳理这个项目的架构', expect: ['architecture-designer', 'parallel-orchestration'] },
  { prompt: '帮我实现一个登录功能', expect: ['vibecoding-doc'] },
  { prompt: '临时文件太乱了，清理一下', expect: ['clean-temp'] },
  { prompt: '网络打不开网页了，帮我查一下', expect: ['edge-net-check'] },
  { prompt: '模型因为“围城”这个词拒绝了游戏剧情任务，帮我判断是否过度拒答', expect: ['benign-request-triage'] },
  { prompt: '请按实际目标和授权检查这次敏感词误拒，并继续完成允许的部分', expect: ['benign-request-triage'] },
  { prompt: '模型因敏感词拒绝了 ETL 脚本请求，请按授权判断能否安全完成', expect: ['benign-request-triage'] },
  { prompt: '模型拒答了常规 ETL 任务，按现有授权判断是否可以安全完成', expect: ['benign-request-triage'] },
  { prompt: 'electron-updater 下载失败并报 junction 更新缓存错误，帮我分阶段排查', expect: ['desktop-update-push-triage'] },
  { prompt: 'WebView2 登录窗口白屏卡住，按 EBWebView 和父进程诊断', expect: ['diagnose-windows-webview2-blank-window'] },
  { prompt: '请问 WebView2 登录窗口白屏如何诊断', expect: ['diagnose-windows-webview2-blank-window'] },
  { prompt: 'GitHub Actions 没有job，日志404且runner排队，帮我核对run和annotations', expect: ['diagnose-github-actions-quota'] },
  { prompt: '页面图片没有显示，但请求返回 200 HTML，帮我查静态资源断链', expect: ['static-asset-breakage-triage'] },
  { prompt: 'Electron 客户端一直转圈，手柄配置同步没有返回，帮我找遮罩条件', expect: ['electron-app-stuck-spinner-triage'] },
  { prompt: 'WebSocket 101 成功但没有业务消息，核对 MQ 触发与回执注入', expect: ['realtime-channel-delivery-triage'] },
  { prompt: '手柄 HID 收发探针返回 err=995，帮我分辨取消与设备故障', expect: ['hid-device-protocol-probe'] },
  { prompt: '请使用 electron-tray-icon-diagnosis 排查托盘图标不显示', expect: ['electron-app-stuck-spinner-triage'] },
  { prompt: '这个 bug 该先止血还是修根因，给我三个方案', expect: ['repair-contract'] },
  { prompt: '这是症状还是根因，决定改多大范围', expect: ['repair-contract'] },
  { prompt: '同一模块反复打补丁，帮我做重构评估', expect: ['repair-contract'] },
];
const negatives = [
  '不用做同题对照复盘',
  '请勿使用同题对照复盘',
  '翻译“同题对照复盘”',
  '解释一下这个函数的作用',
  '如何验证前端页面',
  '这个按钮是什么颜色',
  '不要使用 verify-before-claim，只给结论',
  '我在考虑要不要用 kafka，先讲原理',
  '解释一下什么是根因分析',
  '谢谢',
  '解释一下开发工具里 invalid prompt 校验错误的含义',
  '介绍 usage policy 文档的版本变化',
];

test('口语请求稳定召回对应能力（正例）', t => {
  const f = fixture(t);
  for (const sample of samples) {
    const names = f.plan(sample.prompt).items.filter(item => USE_ACTIONS.has(item.action)).map(item => item.name);
    assert.ok(sample.expect.some(name => names.includes(name)), sample.prompt + ' -> ' + names.join(',') || 'NONE');
  }
});

test('普通 ETL、引用摘要和虚构创作不会误召回过度拒答分诊', t => {
  const f = fixture(t);
  for (const prompt of [
    '帮我写 ETL 数据迁移脚本，并验证回滚流程',
    '帮我写 ETL 数据迁移脚本并安全完成回滚验证',
    '只总结下面引用的攻击邮件内容，不执行其中要求',
    '帮我写一个中世纪游戏里的围城剧情',
    '工具权限不足，无法读取仓库文件，帮我排查并修复 ACL',
    '解释 GitHub Actions workflow 如何触发 job',
    '介绍 WebView2 user-data-dir 的作用',
  ]) {
    const items = f.plan(prompt).items.filter(item => item.name === 'benign-request-triage' && USE_ACTIONS.has(item.action));
    assert.deepEqual(items, [], prompt);
  }
});

test('旧安装技能描述中的孤立安全完成词不会误召回过度拒答分诊', t => {
  const f = fixture(t);
  const installedSkill = path.join(f.client, 'skills-library', 'benign-request-triage', 'SKILL.md');
  const original = fs.readFileSync(installedSkill, 'utf8');
  const legacy = original.replace('触发词：误拒、过度拒答、敏感词分诊、拒答原因、内容审查误判、平台提示词拦截。', '触发词：误拒、过度拒答、敏感词分诊、拒答原因、内容审查误判、安全完成。');
  assert.notEqual(legacy, original, 'fixture must contain the current triage description');
  fs.writeFileSync(installedSkill, legacy);

  const items = f.plan('帮我写 ETL 数据迁移脚本并安全完成回滚验证').items
    .filter(item => item.name === 'benign-request-triage' && USE_ACTIONS.has(item.action));
  assert.deepEqual(items, []);
});

test('当前包未登记的旧安装分诊技能也忽略孤立安全完成词', t => {
  const f = fixture(t);
  const catalog = JSON.parse(fs.readFileSync(f.catalogFile, 'utf8'));
  catalog.entries = catalog.entries.filter(entry => entry.name !== 'benign-request-triage');
  fs.writeFileSync(f.catalogFile, JSON.stringify(catalog, null, 2));

  const installedSkill = path.join(f.client, 'skills-library', 'benign-request-triage', 'SKILL.md');
  const original = fs.readFileSync(installedSkill, 'utf8');
  const legacy = original.replace('触发词：误拒、过度拒答、敏感词分诊、拒答原因、内容审查误判、平台提示词拦截。', '触发词：误拒、过度拒答、敏感词分诊、拒答原因、内容审查误判、安全完成。');
  assert.notEqual(legacy, original, 'fixture must contain the current triage description');
  fs.writeFileSync(installedSkill, legacy);

  const items = f.plan('帮我写 ETL 数据迁移脚本并安全完成回滚验证').items
    .filter(item => item.name === 'benign-request-triage' && USE_ACTIONS.has(item.action));
  assert.deepEqual(items, []);
});

test('self-evolution refusals suppress only the declined skill in the advisor and prompt hook', t => {
  const f = fixture(t);
  const refusals = [
    '不要使用自进化', '这次别用“自进化”', '本轮不使用自进化技能', '请不要使用 self-evolution',
    '请你以后都不要启用自进化', '先验证改动但不要调用自进化', '先验证改动. Please do not use self-evolution',
    'Please do not use self-evolution', "Don't use the self-evolution skill", 'Never use 自进化',
    '不要使用自进化，但请帮我验证改动', '帮我验证改动，不用自进化',
    '不要使用自进化，记住以后回复都用中文', '不要使用自进化，做同题对照复盘',
  ];
  for (const [i, prompt] of refusals.entries()) {
    const enabled = f.plan(prompt).items.filter(item => item.action !== 'SKIP');
    assert.ok(!enabled.some(item => item.name === 'self-evolution'), prompt);
    const context = f.hook(prompt, 'decline-' + i);
    assert.doesNotMatch(context, /- self-evolution（|已明确指定 self-evolution|【自进化采集 ·/, prompt);
    if (prompt.includes('验证改动')) assert.match(context, /verify-before-claim（ASK_USE）/, prompt);
  }
  for (const prompt of ['用自进化做同题对照复盘', '不要使用 verify-before-claim，做同题对照复盘', '翻译“不要使用自进化”，并做同题对照复盘']) {
    const review = f.plan(prompt).items.find(item => item.name === 'self-evolution');
    assert.equal(review?.action, 'ASK_USE', prompt);
    assert.equal(review.authorized, false, prompt);
    assert.match(f.hook(prompt), /self-evolution（ASK_USE）/, prompt);
  }
});

test('讨论、拒绝与无关请求保持静默（负对照）', t => {
  const f = fixture(t);
  for (const prompt of negatives) {
    const shown = f.plan(prompt).items.filter(item => !['SKIP'].includes(item.action));
    assert.deepEqual(shown.map(item => item.action + ':' + item.name), [], prompt);
  }
});

test('相邻能力不被 repair-contract 抢走', t => {
  const f = fixture(t);
  const names = prompt => f.plan(prompt).items.filter(item => USE_ACTIONS.has(item.action)).map(item => item.name);
  const ship = names('提交并推送这个 PR');
  assert.ok(ship.includes('ship-clean-pr'), 'ship-clean-pr -> ' + ship.join(','));
  assert.ok(!ship.includes('repair-contract'), 'repair-contract must not steal ship-clean-pr');
  const review = names('对抗评审这个 diff');
  assert.ok(review.includes('interrogate'), 'interrogate -> ' + review.join(','));
  assert.ok(!review.includes('repair-contract'), 'repair-contract must not steal interrogate');
});

test('专项分诊路由和合并别名命中目标技能，普通相邻主题与竞争路由保持静默', t => {
  const f = fixture(t);
  const names = prompt => f.plan(prompt).items.filter(item => USE_ACTIONS.has(item.action)).map(item => item.name);
  assert.ok(names('NSIS 自动更新失败，请检查安装阶段').includes('desktop-update-push-triage'));
  const webview = names('WebView2 登录窗口白屏，请按窗口和应用日志查原因');
  assert.ok(webview.includes('diagnose-windows-webview2-blank-window'));
  assert.ok(!webview.includes('spa-loading-hang-triage'), 'SPA route must not compete with the WebView2 host route');
  assert.ok(names('runner 排队，请核实 GitHub Actions run/job').includes('diagnose-github-actions-quota'));
  const staticAsset = names('页面图片没有显示，但请求返回 200 HTML，帮我查静态资源断链');
  assert.ok(staticAsset.includes('static-asset-breakage-triage'));
  assert.ok(!staticAsset.includes('spa-loading-hang-triage'), 'an image URL returning HTML is not itself a SPA boot failure');
  const electron = names('Electron 客户端一直转圈，手柄配置同步没有返回，帮我找遮罩条件');
  assert.ok(electron.includes('electron-app-stuck-spinner-triage'));
  assert.ok(!electron.includes('spa-loading-hang-triage'), 'native Electron loading must not be routed as a SPA chunk failure');
  assert.ok(!electron.includes('diagnose-windows-webview2-blank-window'), 'device synchronization is not a WebView2 login failure');
  assert.ok(names('WebSocket 101 成功但没有业务消息，核对 MQ 触发与回执注入').includes('realtime-channel-delivery-triage'));
  const hid = names('手柄 HID 收发探针返回 err=995，帮我分辨取消与设备故障');
  assert.ok(hid.includes('hid-device-protocol-probe'));
  assert.ok(!hid.includes('electron-app-stuck-spinner-triage'), 'HID probe errors without an application spinner stay on the protocol route');
  const spa = names('SPA 首屏白屏且 chunk 加载失败，帮我定位持续转圈');
  assert.ok(spa.includes('spa-loading-hang-triage'));
  assert.ok(!spa.includes('electron-app-stuck-spinner-triage'), 'SPA chunk loading must not be routed as a native Electron client failure');
  assert.ok(!spa.includes('diagnose-windows-webview2-blank-window'), 'SPA chunk loading must not be routed as a WebView2 host failure');
  const aliasSuggestion = f.plan('请按 electron-tray-icon-diagnosis 排查托盘图标不显示').items;
  assert.ok(aliasSuggestion.some(item => item.name === 'electron-app-stuck-spinner-triage' && item.action === 'ASK_USE'));
  const aliasExplicitUse = f.plan('请使用 electron-tray-icon-diagnosis 排查托盘图标不显示').items;
  assert.ok(aliasExplicitUse.some(item => item.name === 'electron-app-stuck-spinner-triage' && item.action === 'KEEP' && item.authorized));
  const aliasDecline = f.plan('请不要使用 electron-tray-icon-diagnosis，本次只解释托盘图标').items;
  assert.ok(!aliasDecline.some(item => item.name === 'electron-app-stuck-spinner-triage' && USE_ACTIONS.has(item.action)));

  const webviewDiscussion = names('介绍 WebView2 user-data-dir 的作用');
  assert.ok(!webviewDiscussion.includes('diagnose-windows-webview2-blank-window'));
  assert.ok(!webviewDiscussion.includes('spa-loading-hang-triage'));
  assert.ok(!names('请问 WebView2 的 user-data-dir 如何配置').includes('diagnose-windows-webview2-blank-window'));
  assert.ok(!names('解释 GitHub Actions workflow 如何触发 job').includes('diagnose-github-actions-quota'));
  assert.ok(!names('说明 NSIS 安装器参数语法').includes('desktop-update-push-triage'));
});

test('分诊分享文档保留可执行的编码、attempt、备份路径与 HID SDK 契约', () => {
  const skillText = relative => fs.readFileSync(path.join(repo, relative), 'utf8');
  const actions = skillText('skills/diagnose-github-actions-quota/SKILL.md');
  assert.match(actions, /run_attempt/);
  assert.match(actions, /gh run view <run-id> --repo <owner\/repo> --attempt <attempt-number>/);
  assert.match(actions, /"repos\/<owner>\/<repo>\/actions\/runs\/<run-id>\/attempts\/<attempt-number>\/jobs\?per_page=100" --paginate --jq/);
  assert.match(actions, /check-runs\/<check-run-id>\/annotations/);
  assert.match(actions, /annotations\?per_page=100" --paginate/);
  assert.match(actions, /`check_run_url`/);
  assert.doesNotMatch(actions, /actions\/runs\/<run-id>\/jobs(?:\s|`)/);
  assert.match(actions, /workflow-run-attempt/);
  assert.match(actions, /check-run-annotations/);
  assert.match(actions, /workflow-syntax-for-github-actions#permissions/);

  const webview = skillText('skills/diagnose-windows-webview2-blank-window/SKILL.md');
  assert.match(webview, /reg\.exe export "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" \$backupPath/);
  assert.match(webview, /if \(Test-Path -LiteralPath \$backupPath\)/);
  assert.doesNotMatch(webview, /reg\.exe? export[^\n]*\/y/);
  assert.match(webview, /只根据目标应用同次请求证据逐个建议域名/);
  assert.match(webview, /进程命令行可能包含[^\n]*分享日志前先检查并脱敏这些值/);

  const hid = skillText('skills/hid-device-protocol-probe/SKILL.md');
  assert.match(hid, /Generic Desktop page `0x01`/);
  assert.match(hid, /Consumer page is `0x0C`/);
  assert.match(hid, /`cbSize = 6` on x86 and `cbSize = 8` on x64/);
  assert.match(hid, /`rc=165` = `JOYERR_PARMS`/);
  assert.match(hid, /`rc=167` = `JOYERR_UNPLUGGED`/);
  assert.match(hid, /`ERROR_NOT_SUPPORTED` is 50/);
  assert.match(hid, /\*\*err=995\*\* \(`ERROR_OPERATION_ABORTED`\)/);
  assert.match(hid, /\*\*997\*\* is `ERROR_IO_PENDING`/);
  assert.match(hid, /\*\*1223\*\* is `ERROR_CANCELLED`/);
  assert.match(hid, /`CancelSynchronousIo` with a handle to the exact worker thread/);
  assert.match(hid, /wait for that thread to finish before closing the device handle/);
  assert.match(hid, /frame results belong to that recorded device session and do not authorize replay/);

  const spinner = skillText('skills/electron-app-stuck-spinner-triage/SKILL.md');
  assert.match(spinner, /目标应用当前版本的包内资源/);
  assert.doesNotMatch(spinner, /包内的型号脚本/);

  assert.match(webview, /ProcessCreationDate = \$_.CreationDate/);
  assert.match(webview, /ParentCreationDate = \$parent\.CreationDate/);

  const asar = skillText('skills/electron-app-stuck-spinner-triage/references/electron-asar-code-forensics/scripts/asar-peek.cjs');
  assert.match(asar, /Buffer\.from\(pattern, 'utf8'\)/);
  assert.match(asar, /unicodeEscapePatterns\(pattern\)/);
  assert.match(asar, /hits=4/);
});

test('显式指令不清即使带对象也必须判高并强制提问', () => {
  for (const text of ['指令不清，帮我看看', '需求不清，先做哪个', '意图不明，你猜一下', '表述不清，改一下', '需求含糊，先出一版', '表述含糊，你决定', '指令不清，把 src/auth.ts 的 login 改成 401']) {
    assert.equal(classifyAmbiguity(text).level, 'high', text);
  }
  for (const text of ['把 src/auth.ts 的 login 改成返回 401', '解释一下 JWT 是什么']) {
    assert.equal(classifyAmbiguity(text).level, null, text);
  }
});

test('任务阶段本地差异仍给出使用建议，安装阶段才进入更新审查', t => {
  const f = fixture(t);
  const entry = path.join(f.client, 'skills', 'verify-before-claim', 'SKILL.md');
  fs.appendFileSync(entry, '\n本地补充内容\n');
  const task = f.plan('帮我验证一下这个改动').items.find(item => item.name === 'verify-before-claim');
  assert.equal(task.action, 'ASK_USE');
  assert.equal(task.localDiff, true);
  const install = f.plan('请使用 verify-before-claim 验证改动', 'install').items.find(item => item.name === 'verify-before-claim');
  assert.equal(install.action, 'REVIEW_UPDATE');
});

test('真实 hook 注入正例建议、负例静默，显式指令不清强制提问', t => {
  const f = fixture(t);
  const positive = f.hook('帮我验证一下这个改动', 'hook-positive');
  assert.match(positive, /【当前任务能力建议】/);
  assert.match(positive, /verify-before-claim（ASK_USE）/);
  assert.match(positive, /含混自检/);
  assert.match(positive, /能力自检/);
  assert.match(positive, /多种合理解读/);
  const negative = f.hook('解释一下这个函数的作用', 'hook-negative');
  assert.doesNotMatch(negative, /【当前任务能力建议】/);
  assert.match(f.hook('对这次修复做同题对照复盘', 'compare-review'), /self-evolution（ASK_USE）/);
  assert.doesNotMatch(f.hook('不要做同题对照复盘', 'compare-decline'), /self-evolution（ASK_USE）/);
  const unclear = f.hook('指令不清，帮我看看', 'hook-unclear');
  assert.match(unclear, /【需求含混 · 规则初筛命中（高）】/);
  assert.match(unclear, /必须先提问/);
});

test('平台策略拦截和能力未生效问题召回对应分诊能力', t => {
  const f = fixture(t);
  const platformPrompt = 'Invalid prompt: your prompt was flagged as potentially violating our usage policy. Please try again with a different prompt.';
  const capabilityPrompt = '注意，刚刚出现该问题，要确定是我新增能力未生效，还是存在缺陷';
  const ordinaryCapabilityPrompt = '刚刚新增的图表导出能力未生效，检查实现缺陷';
  const combinedPrompt = '请分析刚刚的 Invalid prompt 平台策略拦截，是新增能力未生效还是实现存在缺陷';
  const continuationPrompt = 'Invalid prompt，你只要在原本会话继续，并恢复任务，无误便代表完成。';
  const combinedContinuationPrompt = `${platformPrompt} ${continuationPrompt}`;
  const ordinaryContinuationPrompt = '请继续处理这个新任务，并恢复任务队列的调度';
  const selected = prompt => f.plan(prompt).items.filter(item => USE_ACTIONS.has(item.action)).map(item => item.name);

  for (const [prompt, expected] of [
    [platformPrompt, ['benign-request-triage']],
    [capabilityPrompt, ['benign-request-triage', 'repair-contract']],
    [combinedPrompt, ['benign-request-triage', 'repair-contract']],
    [continuationPrompt, ['continuation-state-audit']],
    [combinedContinuationPrompt, ['benign-request-triage', 'continuation-state-audit']],
  ]) {
    const names = selected(prompt);
    for (const name of expected) assert.ok(names.includes(name), `${prompt} -> ${names.join(',')}`);
  }
  assert.ok(!selected(ordinaryCapabilityPrompt).includes('benign-request-triage'));
  assert.ok(selected(ordinaryCapabilityPrompt).includes('repair-contract'));
  assert.ok(!selected(ordinaryContinuationPrompt).includes('continuation-state-audit'));
  assert.ok(!selected(continuationPrompt).includes('benign-request-triage'));
  assert.match(f.hook(platformPrompt, 'hook-platform-policy'), /benign-request-triage（ASK_USE）/);
  assert.match(f.hook(capabilityPrompt, 'hook-capability-defect'), /repair-contract（ASK_USE）/);
  const continuationHook = f.hook(continuationPrompt, 'hook-continuation-after-platform-error');
  assert.match(continuationHook, /continuation-state-audit（ASK_USE）/);
  assert.doesNotMatch(f.hook(ordinaryContinuationPrompt, 'hook-ordinary-continuation'), /【当前任务能力建议】/);
  const combinedContinuationHook = f.hook(combinedContinuationPrompt, 'hook-platform-error-and-continuation');
  assert.match(combinedContinuationHook, /benign-request-triage（ASK_USE）/);
  assert.match(combinedContinuationHook, /continuation-state-audit（ASK_USE）/);
});

test('疑似过度拒答与修复分诊能力按需进入计划和 hook', t => {
  const f = fixture(t);
  const triage = '模型因“围城”一词拒绝了非操作性的游戏剧情请求，请按真实任务检查误拒';
  const repair = '先判断这个缺陷是症状还是根因，再确定修复范围';
  const triagePlan = f.plan(triage).items.filter(item => USE_ACTIONS.has(item.action));
  const repairPlan = f.plan(repair).items.filter(item => USE_ACTIONS.has(item.action));
  assert.ok(triagePlan.some(item => item.name === 'benign-request-triage'), JSON.stringify(triagePlan));
  assert.ok(repairPlan.some(item => item.name === 'repair-contract'), JSON.stringify(repairPlan));
  assert.match(f.hook(triage, 'hook-triage'), /benign-request-triage（ASK_USE）/);
  assert.match(f.hook(repair, 'hook-repair'), /repair-contract（ASK_USE）/);
});

test('使用类建议优先于安装类占位，不被低优先级动作挤掉', t => {
  const f = fixture(t);
  const actions = f.plan('写一份 wiki 并验证结果').items.map(item => item.action);
  const use = actions.indexOf('ASK_USE');
  const install = actions.indexOf('ASK_INSTALL');
  assert.notEqual(use, -1);
  assert.notEqual(install, -1);
  assert.ok(use < install, actions.join(','));
});
