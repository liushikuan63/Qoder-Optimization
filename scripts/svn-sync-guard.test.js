'use strict';
// svn-sync-guard.js 正负自测。运行：node svn-sync-guard.test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const GUARD = path.join(__dirname, 'svn-sync-guard.js');
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'svnsync-'));
const STATE = path.join(SANDBOX, 'state');
const CFG = path.join(SANDBOX, 'cfg.json');
const WC = path.join(SANDBOX, 'wc');
const OUTSIDE = path.join(SANDBOX, 'plain');
fs.mkdirSync(path.join(WC, '.svn'), { recursive: true });
fs.mkdirSync(path.join(WC, 'src'), { recursive: true });
fs.writeFileSync(path.join(WC, 'src', 'a.ts'), 'x');
fs.mkdirSync(OUTSIDE, { recursive: true });
fs.writeFileSync(path.join(OUTSIDE, 'b.ts'), 'y');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('PASS  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (extra ? ' <- ' + extra : '')); }
}

function run(payload) {
  const env = Object.assign({}, process.env, {
    SVN_SYNC_GUARD_STATE_DIR: STATE,
    SVN_SYNC_GUARD_CONFIG: CFG,
  });
  const r = spawnSync(process.execPath, [GUARD], { input: JSON.stringify(payload), encoding: 'utf8', env });
  const out = String(r.stdout || '').trim();
  let json = null;
  try { json = JSON.parse(out); } catch (e) {}
  const denied = !!(json && (json.decision === 'block' || (json.hookSpecificOutput && json.hookSpecificOutput.permissionDecision === 'deny')));
  return { code: r.status, out, json, denied };
}
const pre = (sess, tool, ti) => run({ hook_event_name: 'PreToolUse', session_id: sess, tool_name: tool, tool_input: ti, cwd: WC });
const post = (sess, cmd, resp) => run({ hook_event_name: 'PostToolUse', session_id: sess, tool_name: 'Bash', tool_input: { command: cmd }, tool_response: resp, cwd: WC });

// 1. 未检查过远端就 commit → 拦截
ok('T1 无检查直接 svn commit 被拦', pre('s1', 'Bash', { command: 'svn commit -m "x" fronted/a.ts' }).denied);
ok('T2 svn ci 同样被拦', pre('s1', 'Bash', { command: 'svn ci -m x' }).denied);
ok('T3 非 commit 的 svn status 不受影响', !pre('s1', 'Bash', { command: 'svn status' }).denied);
ok('T4 非 svn 的 git 命令不受影响', !pre('s1', 'Bash', { command: 'git status' }).denied);
ok('T5 无检查修改工作副本文件被拦', pre('s1', 'Edit', { file_path: path.join(WC, 'src', 'a.ts') }).denied);
ok('T6 工作副本之外的文件不被拦', !pre('s1', 'Edit', { file_path: path.join(OUTSIDE, 'b.ts') }).denied);

// 2. status -u 显示远端有更新 → 仍拦（必须先合并）
post('s2', 'svn status -u', '        *    41541   fronted/a.ts\n?       tmp.txt\nStatus against revision:  41924\n');
ok('T7 status -u 有 * → commit 被拦', pre('s2', 'Bash', { command: 'svn commit -m x' }).denied);
ok('T8 status -u 有 * → 修改也被拦', pre('s2', 'Edit', { file_path: path.join(WC, 'src', 'a.ts') }).denied);

// 3. svn update 成功 → 放行
post('s2', 'svn update', 'U    fronted/a.ts\nUpdated to revision 41924.\n');
ok('T9 update 成功后 commit 放行', !pre('s2', 'Bash', { command: 'svn commit -m x' }).denied);
ok('T10 提交后再次 commit 需要重新检查 → 被拦', pre('s2', 'Bash', { command: 'svn commit -m x' }).denied);
post('s2', 'svn status -u', 'Status against revision:  41924\n');
ok('T11 重新 status -u 干净后 commit 放行', !pre('s2', 'Bash', { command: 'svn commit -m x' }).denied);
ok('T12 clean 状态下修改工作副本文件放行', !pre('s2', 'Edit', { file_path: path.join(WC, 'src', 'a.ts') }).denied);

// 4. update 冲突 → 不放行；再 update 成功 → 放行
post('s3', 'svn update', 'C    fronted/a.ts\nSummary of conflicts:\n  Text conflicts: 1\n');
ok('T13 update 有冲突 → commit 被拦', pre('s3', 'Bash', { command: 'svn commit -m x' }).denied);
post('s3', 'svn update', 'At revision 41924.\n');
ok('T14 冲突解决后 update 成功 → commit 放行', !pre('s3', 'Bash', { command: 'svn commit -m x' }).denied);

// 5. status -u 干净（无 *）→ 放行修改与提交
post('s4', 'svn status -u', '?       tmp.txt\nStatus against revision:  41924\n');
ok('T15 status -u 干净 → 修改放行', !pre('s4', 'Edit', { file_path: path.join(WC, 'src', 'a.ts') }).denied);
ok('T16 status -u 干净 → commit 放行', !pre('s4', 'Bash', { command: 'svn commit -m x' }).denied);

// 6. 部署类命令也要先检查
ok('T17 deploy 脚本未检查被拦', pre('s5', 'Bash', { command: 'bash D:/tmp/x/deploy-front-32.sh' }).denied);
ok('T18 scp 未检查被拦', pre('s5', 'Bash', { command: 'scp a.tgz root@host:/tmp/' }).denied);
ok('T19 ssh systemctl restart 未检查被拦', pre('s5', 'Bash', { command: 'ssh host "systemctl restart tgs-vms-dao"' }).denied);
ok('T20 ssh 只读命令不误拦', !pre('s5', 'Bash', { command: 'ssh host "tail -n 20 /var/log/app.log"' }).denied);
post('s5', 'svn status -u', 'Status against revision:  41924\n');
ok('T21 检查干净后 deploy 放行', !pre('s5', 'Bash', { command: 'bash D:/tmp/x/deploy-front-32.sh' }).denied);

// 7. 显式跳过 / 状态异常
ok('T22 SVN_SYNC_GUARD_OK=1 显式跳过 commit', !pre('s6', 'Bash', { command: 'SVN_SYNC_GUARD_OK=1 svn commit -m x' }).denied);
post('s6', 'svn status -u', 'svn: E170013: Unable to connect\n');
ok('T23 status -u 报错不算通过 → commit 仍被拦', pre('s6', 'Bash', { command: 'svn commit -m x' }).denied);
post('s7', 'svn update', 'svn: E175013: Access forbidden\n');
ok('T24 update 报错不算通过 → 修改仍被拦', pre('s7', 'Edit', { file_path: path.join(WC, 'src', 'a.ts') }).denied);
ok('T25 输出无 block 时退出码为 0 且无多余 stdout', pre('s1', 'Bash', { command: 'echo hi' }).out === '');

// 8. 配置禁用开关
fs.writeFileSync(CFG, JSON.stringify({ disabled: true }));
ok('T26 disabled 配置可关闭守卫', !pre('s8', 'Bash', { command: 'svn commit -m x' }).denied);
fs.writeFileSync(CFG, JSON.stringify({ disabled: false }));

// 9. PostToolUse 输出静默（只记 state 不干扰）
ok('T27 PostToolUse 不输出 block', post('s9', 'svn update', 'Updated to revision 41924.').out === '');

// 10. 字面量/说明文本里的关键词不能误触发（2026-12-17 实测踩坑：heredoc 提交说明含 svn update → 误置 pendingRemote）
post('s10', 'svn status -u', 'Status against revision:  1\n');
post('s10', 'grep -rl "svn update" D:/x', 'some output with svn update text');
ok('T28 grep 模式里的 svn update 不会把会话打回 pending', !pre('s10', 'Bash', { command: 'svn commit -m y' }).denied);
ok('T29 echo 里的 svn commit 不触发拦截', !pre('s10', 'Bash', { command: 'echo "svn commit -m x"' }).denied);
ok('T30 参数文件名含 deploy 的普通命令不误拦', !pre('s10', 'Bash', { command: 'node pre-tool-dispatcher.js < D:/tmp/smoke-deploy.json' }).denied);
post('s11', 'git commit -m "$(cat <<\'EOF\'\nmerging with svn update when remote is ahead\nSVN_SYNC_GUARD_OK=1\nEOF\n)"', '[main abc] done');
ok('T31 heredoc 正文里的 svn update / SVN_SYNC_GUARD_OK=1 不生效', pre('s11', 'Bash', { command: 'svn commit -m z' }).denied);
post('s12', 'svn commit -m "svn update docs"', 'Updated to revision 5.\n');
ok('T32 commit 说明里的 svn update 不当作 update 成功', pre('s12', 'Bash', { command: 'svn commit -m z' }).denied);
ok('T33 多行引号提交说明里以 deploy/svn 开头的行不误拦', !pre('s13', 'Bash', { command: 'git commit -m "fix\n\ndeploy check. Adds cases.\nsvn commit docs"' }).denied);

console.log('SUMMARY total=' + (pass + fail) + ' pass=' + pass + ' fail=' + fail);
process.exit(fail ? 1 : 0);
