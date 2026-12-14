#!/usr/bin/env node
// Stop 门禁：把 AGENTS.md 中最易被无视的四条提示词规则做成每轮强制拦截。
// 判据来源：最后一条助手文本 + 本轮工具调用记录（transcript）。
// fail-open：任何异常一律静默放行，绝不因为门禁本身出问题而卡住会话。
'use strict';
if (process.argv[2] !== '--report') require('./hook-crash-guard.js').install('stop-gate');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { clientRoot } = require('./client-root.js');
const CLIENT_ROOT = clientRoot();
const crypto = require('crypto');
const { stripQuoted } = require('./stop-gate-text.js');

const HOME = process.env.HOME || process.env.USERPROFILE || os.homedir();
const STATE_DIR = process.env.STOP_GATE_STATE_DIR || path.join(CLIENT_ROOT, 'tmp', 'stop-gate');
const LEDGER = path.join(STATE_DIR, 'violations.log');
const CONFIG = path.join(CLIENT_ROOT, 'stop-gate.json');
const MAX_BLOCKS_PER_RULE = Number(process.env.STOP_GATE_MAX || 2);
const MAX_BLOCKS_PER_SESSION = Number(process.env.STOP_GATE_SESSION_MAX || 3);
// 上限按**滑动时间窗**算，不按"每会话累计"：
// 本机的一次"会话"可以横跨几十个回合、好几天，累计上限一打满，门禁对剩下的回合**全部静默放行** ——
// 「声明下一步却没开工」连过好几轮都没被拦，就是这么来的（2026-09-19 实测：R1b 只在当天早期响过）。
// 窗口内的重复命中仍被压住（防死循环），隔一段时间再犯照样拦。
const BLOCK_WINDOW_MS = Number(process.env.STOP_GATE_WINDOW_MS || 30 * 60 * 1000);
const TAIL_BYTES = Number(process.env.STOP_GATE_TAIL || 2 * 1024 * 1024);

/** 时间窗内的命中时刻。旧状态里的纯数字计数**不参与判定** —— 那正是"打满一次就永久失效"的旧口径。 */
function recentHits(list, now) {
  const arr = Array.isArray(list) ? list : [];
  return arr.filter((t) => typeof t === 'number' && now - t < BLOCK_WINDOW_MS);
}

function readStdin() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch (e) {
    const chunks = [];
    const buf = Buffer.alloc(65536);
    try {
      let r;
      while ((r = fs.readSync(0, buf, 0, buf.length, null)) > 0) chunks.push(Buffer.from(buf.subarray(0, r)));
    } catch (e2) {}
    return Buffer.concat(chunks).toString('utf8');
  }
}

function diag(obj) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.writeFileSync(path.join(STATE_DIR, 'last-invocation.json'), JSON.stringify(obj));
  } catch (e) {}
}

// 拦截台账：追加式，一行一条，只落规则号与文本哈希（不落原文，避免把凭据/内网信息带进日志）
function ledger(ruleId, session, text) {
  try {
    const hash = crypto.createHash('sha1').update(text).digest('hex').slice(0, 8);
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.appendFileSync(
      LEDGER,
      `${new Date().toISOString()}|${ruleId}|sess=${session.slice(0, 8)}|hash=${hash}|len=${text.length}\n`,
    );
  } catch (e) {}
}

// node stop-gate.js --report [天数]：按规则汇总近 N 天命中次数
function report() {
  const days = Number(process.argv[3] || 7);
  const since = Date.now() - days * 86400000;
  const counts = {};
  let rows = 0;
  let total = 0;
  try {
    for (const line of fs.readFileSync(LEDGER, 'utf8').split('\n')) {
      const [ts, rule] = line.split('|');
      if (!ts || !rule) continue;
      total++;
      if (Date.parse(ts) >= since) {
        counts[rule] = (counts[rule] || 0) + 1;
        rows++;
      }
    }
  } catch (e) {
    console.log(`台账不存在：${LEDGER}\n说明：门禁启用后还没拦到过任何一次（不是脚本坏了）。`);
    return;
  }
  console.log(`台账 ${LEDGER}\n累计 ${total} 条；近 ${days} 天 ${rows} 条：`);
  const list = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  if (!list.length) console.log('  （近 ' + days + ' 天零命中）');
  for (const [rule, c] of list) console.log(`  ${String(c).padStart(3)}  ${rule}`);
}

function json(p) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    return {};
  }
}

// 只读工具结果的明确信封字段；非零退出不因宿主未设置 is_error 而变成成功证据。
function toolFailed(value, depth = 0) {
  if (depth > 8 || value == null) return false;
  if (typeof value === 'string') { try { return toolFailed(JSON.parse(value), depth + 1); } catch { return false; } }
  if (Array.isArray(value)) return value.some(item => toolFailed(item, depth + 1));
  if (typeof value !== 'object') return false;
  if (value.is_error === true || value.isError === true || value.success === false || value.cancelled === true || value.canceled === true
    || (typeof value.error === 'string' && value.error)) return true;
  for (const key of ['exitCode', 'exit_code', 'exit_status']) {
    const code = value[key];
    if ((typeof code === 'number' || (typeof code === 'string' && /^-?\d+$/.test(code))) && Number(code) !== 0) return true;
  }
  return ['result', 'response', 'tool_response', 'content', 'text'].some(key => toolFailed(value[key], depth + 1));
}

// transcript 只取尾部，解析出：最后一条助手文本 + 最后一条真实用户文本 + 最近一轮的工具调用
// 运行中插话的识别口径只有一份（evolution-signal-core.js 的 queuedUserTextOf），这里懒加载 + 缓存：
// 核缺失时退回"只认 role=user"的旧行为（fail-open，不因缺件而崩，也不另抄一份判据）。
let queuedTextReader;
function queuedUserText(entry) {
  if (queuedTextReader === undefined) {
    try { queuedTextReader = require('./evolution-signal-core.js').queuedUserTextOf || null; } catch (e) { queuedTextReader = null; }
  }
  return queuedTextReader ? queuedTextReader(entry) : '';
}

function scanTranscript(file, tailBytes) {
  const out = { lastUserText: '', lastAssistantText: '', turnTools: [], lastUserAt: null, lastUserId: null, parsed: 0, exists: false };
  try {
    const st = fs.statSync(file);
    out.exists = true;
    const start = Math.max(0, st.size - tailBytes);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(st.size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    fs.closeSync(fd);
    const lines = buf.toString('utf8').split('\n').filter((x) => x.trim());
    if (start > 0) lines.shift(); // 首行可能被截断
    let toolEventOrder = 0;
    for (const l of lines) {
      let j;
      try {
        j = JSON.parse(l);
      } catch (e) {
        continue;
      }
      const msg = j.message || j;
      // 子代理（sidechain）条目整条不算本轮：与 evolution-capture.cjs / continuity.cjs 同口径。
      // 否则子代理提示词会被当本轮指令（含"只读"就把 taskScope 判成只读），R19 等按 scope 放行的
      // 判据整轮静默失效；它的工具台账也会混进本轮。真实 transcript 未出现该形态，属防御性对齐。
      if (j.isSidechain === true || msg.isSidechain === true) continue;
      const role = msg.role || j.type;
      const c = msg.content;
      if (role === 'user') {
        if (Array.isArray(c)) {
          for (const result of c.filter((x) => x && x.type === 'tool_result')) {
            const tool = out.turnTools.find((x) => x.id && x.id === result.tool_use_id);
            if (tool) {
              tool.finishedOrder = ++toolEventOrder;
              tool.result = result.content;
              const body = typeof result.content === 'string' ? result.content : JSON.stringify(result.content);
              tool.success = !result.is_error && !toolFailed(result.content) && !/"success"\s*:\s*false|"isError"\s*:\s*true|"error"\s*:\s*"[^"\n]+"/.test(body || '');
            }
          }
        }
        const rawText = typeof c === 'string' ? c : Array.isArray(c)
          ? c.filter((x) => x && x.type === 'text').map((x) => x.text || '').join('\n') : '';
        const txt = rawText.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
        const toolReturn = Array.isArray(c) && c.some((x) => x && x.type === 'tool_result');
        // 压缩续接摘要（isCompactSummary）是宿主注入的 user 角色消息，不是本轮指令：
        // 把它当指令会让 taskScope 误判只读，R19 等按 scope 放行的判据整轮静默失效。
        // 与 evolution-capture.cjs 的 userInstructionOf 同族同口径（实测 8 条真实摘要里 1 条会把门禁判成只读）。
        if (txt && !toolReturn && !j.isMeta && !msg.isMeta && !j.isCompactSummary && !msg.isCompactSummary && !/^\[stop-gate\b|^Base directory for this skill:|^Note: The file|^\[SYSTEM NOTIFICATION - NOT USER INPUT\]/.test(txt)) {
          out.lastUserText = txt;
          out.lastUserId = String(j.uuid || msg.uuid || j.messageId || msg.messageId || '') || null;
          out.lastAssistantText = '';
          out.turnTools = [];
          const tsRaw = j.timestamp !== undefined ? j.timestamp : msg.timestamp;
          const ts = typeof tsRaw === 'number' ? tsRaw : (typeof tsRaw === 'string' ? Date.parse(tsRaw) : NaN);
          if (Number.isFinite(ts)) out.lastUserAt = ts;
        }
      } else if (role === 'assistant') {
        if (typeof c === 'string' && c.trim()) out.lastAssistantText = c;
        else if (Array.isArray(c)) {
          const txt = c
            .filter((x) => x && x.type === 'text' && x.text)
            .map((x) => x.text)
            .join('\n');
          if (txt.trim()) out.lastAssistantText = txt;
          for (const x of c) {
            if (x && x.type === 'tool_use') out.turnTools.push({ id: x.id, name: x.name, input: x.input || {}, success: false, startedOrder: ++toolEventOrder });
          }
        }
      } else {
        // 用户在 Agent 运行中插话时，宿主写的是 attachment/queued_command(commandMode=prompt)，
        // 没有 role=user 条目。漏认它 → lastUserText 停在旧指令 → taskScope 与按 scope 放行的判据整轮失真。
        // 同形态的 task-notification 是系统通知，由共享核按 commandMode 排除（负对照见测试）。
        const qtxt = queuedUserText(j);
        if (qtxt) {
          out.lastUserText = qtxt;
          out.lastUserId = String(j.uuid || '') || null;
          out.lastAssistantText = '';
          out.turnTools = [];
          const ts = typeof j.timestamp === 'number' ? j.timestamp : Date.parse(j.timestamp || '');
          if (Number.isFinite(ts)) out.lastUserAt = ts;
        }
      }
      out.parsed++;
    }
  } catch (e) {}
  return out;
}

// 会话体积（MB）。读不到就返回 null —— null 的含义是"判不了"，绝不能变成"超线了"。
function transcriptMb(file) {
  try {
    if (!file) return null;
    return fs.statSync(file).size / 1048576;
  } catch (e) {
    return null;
  }
}

const TAIL_CHARS = Number(process.env.STOP_GATE_TAIL_CHARS || 500);
function tailView(t) {
  return stripQuoted(t).slice(-TAIL_CHARS);
}

// 工作队列：项目根 `.qoder-work-queue.md`。
// 为什么读文件而不是读汇报文字：文字是我自己写的，任何措辞类判据都能换个说法绕过
// （R1b 上线当天就被"要等 X 才能回答"这种不含关键词的写法绕过去一次）。
// 文件是外部状态：有未做完的格子就是没做完，收尾前必须做完或标成"阻塞：理由"。
// 队列探测的结果要留痕：`null` 的含义是"没有队列，放行"，而"hook 报的 cwd 不是项目根"
// 与"这个项目真的没有队列"看起来一模一样 —— 前者是假绿（门禁看不见待办却报一切正常）。
let lastQueueProbe = { found: false, from: null };

// R6c 用的"队列可接续性"检查：R6 只看有没有 `- [ ]`，看不出**队列本身写得没法接手**
// （缺"下一步"、阻塞没写理由、关键入口指向的文件已经不存在）。判据委托给 work-queue-check.js，
// 退出码 1 = 有问题，其余（0 可接续 / 3 没找到文件）都算通过。
// 结果存模块级缓存：`reason` 在命中之后才被调用，不能依赖 test 的局部变量
// （2026-09-30 实测：reason 里引用不存在的 `currentCtx` → 抛错被 fail-open 吞掉 → 坏队列照样放行，接线等于没接）。
let queueResumeCache = null;
function queueApplies(ctx, text) {
  if (ctx.scope.readOnly || ctx.scope.handoffOnly) return false;
  const task = text.match(/^任务ID[:：]\s*(\S+)/m);
  const owner = text.match(/^责任会话[:：]\s*(\S+)/m);
  if (task && ctx.taskId) return task[1] === ctx.taskId;
  const resumed = /(?:按|接续|继续|完成).{0,12}(?:工作队列|队列任务)|按任务包继续/.test(ctx.lastUserText);
  if (resumed) return true;
  if (owner) return owner[1] === ctx.sessionId;
  return false;
}

function queueResumeProblems(ctx) {
  try {
    const dirs = [];
    for (const d of [ctx && ctx.cwd, process.cwd()]) if (d && dirs.indexOf(d) < 0) dirs.push(d);
    let f = null;
    for (const d of dirs) {
      const cand = path.join(d, '.qoder-work-queue.md');
      if (fs.existsSync(cand)) { f = cand; break; }
    }
    if (!f || !queueApplies(ctx, fs.readFileSync(f, 'utf8'))) { queueResumeCache = null; return null; }
    const r = require('child_process').spawnSync(
      process.execPath, [path.join(__dirname, 'work-queue-check.js'), '--file', f],
      { encoding: 'utf8', timeout: 5000 },
    );
    if (r.status !== 1) { queueResumeCache = null; return null; }
    const lines = String(r.stdout || '').split(String.fromCharCode(10)).filter((l) => l.indexOf('[问题]') >= 0);
    queueResumeCache = lines.length ? lines : ['（校验器判红但没给出明细，请直接跑 work-queue-check.js 看）'];
    return queueResumeCache;
  } catch {
    queueResumeCache = null;
    return null; // fail-open：校验器本身出问题不能卡住会话
  }
}

function openQueueItems(ctx) {
  const path = require('path')
  const dirs = [];
  for (const d of [ctx && ctx.cwd, process.cwd()]) {
    if (d && dirs.indexOf(d) < 0) dirs.push(d);
  }
  try {
    let f = null;
    for (const d of dirs) {
      const cand = path.join(d, '.qoder-work-queue.md');
      if (fs.existsSync(cand)) { f = cand; lastQueueProbe = { found: true, from: d }; break; }
    }
    if (f === null) {
      lastQueueProbe = { found: false, from: dirs.join(' | ') || '(没有候选目录)' };
      return null;
    }
    // 本模块没有 CR/NL 常量，就地取：引用未定义标识符会抛错并被下面的 catch 吞掉，
    // 表现是"判据永远返回 null、门禁永远放行"——这正是最坏的假绿，所以这里不依赖外部常量。
    const content = fs.readFileSync(f, 'utf8');
    if (!queueApplies(ctx, content)) return null;
    const text = content.split(String.fromCharCode(13)).join('').split(String.fromCharCode(10));
    // 不用正则：转义在多层脚本里已经被吃掉过一次（`\\s` 变成 `s`，判据于是恒不命中、静默放行）。
    // 前缀匹配足够，且**看得见**——判据失效最坏的样子就是"永远返回空数组还退 0"。
    //
    // `【…持有】` 是 AGENTS.md「撞车就换格子」里既有的约定（`【另一会话 <id> 持有】`），
    // 这里让它**被门承认**：一个 worktree 里三条会话同时写同一份队列时，
    // 别人正在做的格子会一直是 `- [ ]`，门每轮都把它算成"我停手了"——
    // 要么逼我去双写，要么逼我把别人的在途条目改成 `- [~]`（抹掉对方的判断）。两种都是错的。
    // 只认写在**条目首行**、且是 `【…会话…持有】` 形状的标记（与"阻塞要落首行"同一条口径）。
    // 为什么要求方括号里出现"会话"二字：每条队列项都以 `【B26】`、`【本线】` 这类标签开头，
    // 只查"有没有 持有】"会让任何一句提到"持有"的正文都把门关掉（实测差点如此）。
    // 约定写法：`【社交线会话持有 c81ebff+在途】` —— 括号内点名是谁在写、凭据是哪一个提交，
    // 所以判据是"同一个方括号段里同时出现『会话』与『持有』"，不是"持有"紧邻右括号。
    return text.filter((l) => {
      const t = l.trimStart()
      let heldByOther = false;
      let from = 0;
      for (;;) {
        const close = t.indexOf('】', from);
        if (close < 0) break;
        const open = t.lastIndexOf('【', close);
        if (open >= 0) {
          const seg = t.slice(open + 1, close);
          const owner = seg.match(/会话(?:持有)?\s+([A-Za-z0-9_-]+)/);
          if (owner && !seg.includes('本会话') && owner[1] !== ctx.sessionId) { heldByOther = true; break; }
        }
        from = close + 1;
      }
      return !heldByOther && (t.startsWith('- [ ]')
        || (t.startsWith('- [~]') && t.indexOf('阻塞：') < 0 && t.indexOf('阻塞:') < 0))
    })
  } catch (e) {
    // 出错**不能**返回 null：null 的含义是"没有队列，放行"，
    // 于是"门禁自己坏了"会被读成"没有待办"。这里把它变成一条可见的拦停理由。
    lastQueueProbe = { found: false, from: '读取失败：' + String(e && e.message) };
    return ['（队列读取失败，门禁无法判定，先别收尾）' + String(e && e.message)]
  }
}

/**
 * R6b 的判据：**"阻塞"里引用的文件脏态是否还成立**。
 *
 * <p>为什么要有这一条：2026-09-20 同一会话里两次把"能做的格子"写成"等它干净" ——
 * `AppRoot.ts` 早在两小时前就被并行会话提交释放了，而我按两小时前的读数收尾。
 * R6 只查"有没有写阻塞"，查不出"这条阻塞已经过期"，于是每次都要用户再敲一次继续、门禁再拦一次。
 *
 * <p>判据只在**能确定判错代价低**的方向上收：
 * ① 只看引用了仓库内路径的阻塞（`client/` `contract/` `server/` `scripts/` `tools/` `art-src/`）；
 * ② 阻塞文案里若还提到凭据/端口/进程/上游规格这类 git 查不了的条件，**跳过不判**（宁可漏不许误伤 ——
 *    误伤的门禁会被人关掉，比没有门禁更糟，见 README-rule-enforcement）；
 * ③ git 本身跑不动就跳过（fail-open）。
 */
let staleCache = null;
let staleCacheAt = 0;

function staleBlockers(ctx) {
  const now = Date.now();
  if (staleCache !== null && now - staleCacheAt < 5000) return staleCache;
  const path = require('path')
  const { spawnSync } = require('child_process')
  const out = [];
  try {
    let dir = null;
    let file = null;
    for (const d of [ctx && ctx.cwd, process.cwd()]) {
      if (!d) continue;
      const cand = path.join(d, '.qoder-work-queue.md');
      if (fs.existsSync(cand)) { dir = d; file = cand; break; }
    }
    if (file === null) { staleCache = out; staleCacheAt = now; return out; }
    const content = fs.readFileSync(file, 'utf8');
    if (!queueApplies(ctx, content)) return out;
    const lines = content.split(String.fromCharCode(13)).join('').split(String.fromCharCode(10));
    const PREFIXES = ['client/', 'contract/', 'server/', 'scripts/', 'tools/', 'art-src/'];
    // git 查不了的条件：命中就整条不判，避免把"等凭据/等上游"误判成过期
    const NON_FILE = ['凭据', '令牌', 'token', '端口', '上游', '规格', '审核', '真机', '模拟器', '开发者工具', 'mvn'];
    // 按"条目"而不是按"行"取：路径常写在阻塞的下一行（本仓库的队列就是这么组织的），
    // 只看首行会漏掉真正需要复核的那几条。首行仍必须含"阻塞"，与 R6 同一口径。
    const items = [];
    let tracked = null;
    let cur = null;
    for (const raw of lines) {
      const t = raw.trimStart();
      if (t.startsWith('- [') || t.startsWith('## ')) {
        if (cur !== null) items.push(cur);
        cur = t.startsWith('- [~]') ? { head: t, body: raw } : null;
      } else if (cur !== null) {
        cur.body += '\n' + raw;
      }
    }
    if (cur !== null) items.push(cur);

    // 只复核"**声称某个文件正脏着/被人持有**"的阻塞：数据没造出来、要等关卡产出、要等上游规格
    // 这类阻塞与文件脏态无关，拿"路径干净"去判它就是错的判据（会误伤，而误伤的门禁会被人关掉）。
    const DIRTY_CLAIM = ['脏', '持有', '在途', '未提交', '正被', '正在写', '被并发改', '并行会话'];
    for (const item of items) {
      if (item.head.indexOf('阻塞：') < 0 && item.head.indexOf('阻塞:') < 0) continue;
      let dirtyClaimed = false;
      for (const w of DIRTY_CLAIM) if (item.body.indexOf(w) >= 0) { dirtyClaimed = true; break; }
      if (!dirtyClaimed) continue;
      let skip = false;
      for (const w of NON_FILE) if (item.body.indexOf(w) >= 0) { skip = true; break; }
      if (skip) continue;
      const paths = [];
      const bare = [];
      const EXTS = ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json', '.java', '.md', '.sh', '.ps1', '.png'];
      // 手工切分而不是正则：本文件的既有教训是正则转义在多层脚本里被吃掉过一次，
      // 而这里正则坏掉的形态是"取不到路径 ⇒ 永不拦停"，属于最难发现的静默放行。
      const SEP = ' \t``()（）、，,。;；:：|';
      for (const seg of item.body.split(String.fromCharCode(10))) {
        let tok = '';
        const toks = [];
        for (const ch of seg) {
          if (SEP.indexOf(ch) >= 0) { toks.push(tok); tok = ''; } else { tok += ch; }
        }
        toks.push(tok);
        for (let p of toks) {
          while (p.length > 0 && '\'"*'.indexOf(p.charAt(0)) >= 0) p = p.slice(1);
          for (const pre of PREFIXES) {
            if (p.startsWith(pre) && p.indexOf('.') > 0 && paths.indexOf(p) < 0) paths.push(p);
          }
          if (p.indexOf('/') < 0 && p.indexOf('.') > 0) {
            for (const e of EXTS) {
              if (p.endsWith(e) && bare.indexOf(p) < 0) bare.push(p);
            }
          }
        }
      }
      if (paths.length === 0 && bare.length === 0) continue;
      // 每个提到的文件都必须能在版本清单里找到，**找不到就整条不判**。
      // 真实误伤样本：某格写着「阻塞：要动 `CityPanelView.ts`」（它其实正脏着），
      // 而条目里其它带前缀的路径都是干净的 —— 只查带前缀的那些就会得出"阻塞已过期"的空判。
      let unresolvable = false;
      let checked = [];
      if (tracked === null) {
        const r2 = spawnSync('git', ['ls-files'], { cwd: dir, encoding: 'utf8', timeout: 4000 });
        tracked = r2.status === 0 ? r2.stdout.split(String.fromCharCode(10)) : null;
      }
      if (tracked === null) continue;
      for (const p of paths) {
        if (tracked.indexOf(p) < 0) { unresolvable = true; continue; }
        checked.push(p);
      }
      for (const b of bare) {
        let hit = false;
        for (const f of tracked) {
          if (f === b || f.endsWith(String.fromCharCode(47) + b)) {
            hit = true;
            if (checked.indexOf(f) < 0) checked.push(f);
          }
        }
        if (!hit) unresolvable = true;
      }
      if (unresolvable || checked.length === 0) continue;
      const r = spawnSync('git', ['status', '--porcelain', '--'].concat(checked),
        { cwd: dir, encoding: 'utf8', timeout: 4000 });
      if (r.status !== 0) continue;
      // 只要有一个引用文件还脏着就放行（保守）：阻塞可能仍然成立，误伤比漏报更毒
      if ((r.stdout || '').trim() === '') {
        out.push(item.head.slice(0, 110) + ' …  ← 引用的路径全部干净：' + checked.join(', '));
      }
    }
  } catch (e) {
    // 复核器自己坏了就整体放行（不阻塞收尾），但把原因留在缓存里，便于 --report 时看见
    staleCache = [];
    staleCacheAt = now;
    return out;
  }
  staleCache = out;
  staleCacheAt = now;
  return out;
}

function taskScope(userText) {
  const text = userText || '';
  return {
    readOnly: kickoffCore && kickoffCore.isReadOnlyRequest
      ? kickoffCore.isReadOnlyRequest(text)
      : /只读|仅(?:提供|做|作)?(?:审阅|审查|评审|分析|建议)|只(?:给|提供)(?:方案|建议)|不(?:要|得)?(?:修改|写入|改动)任何文件|在(?:更改|修改)任何文件之前|\bread[- ]only\b|\breview only\b|\b(?:do not|don't|never)\s+(?:modify|change|write|edit)\s+(?:any\s+)?files?\b|\bno\s+(?:file\s+)?writes\b|\b(?:without|before)\s+(?:modifying|changing|writing)\s+(?:any\s+)?files?\b/i.test(text),
    handoffOnly: /仅做交接|只(?:做交接|给(?:我)?开工提示词)|我自己新开会话|\bhand[- ]?off only\b|\bonly\s+(?:give|provide)\s+(?:me\s+)?(?:a\s+)?(?:hand[- ]?off|kickoff|startup)\s+prompt\b|\bi(?:'ll| will)\s+open\s+(?:a\s+)?new\s+session\s+myself\b/i.test(text),
    noMemory: /不(?:要|得)?(?:写入|保存|更新|使用|读取|新增|写)记忆|不要记住|\b(?:do not|don't|never)\s+(?:write|save|update|use|read|add)\s+(?:to\s+)?memory\b|\bno\s+memory\s+(?:writes|updates|reads)\b|\b(?:do not|don't)\s+remember\b/i.test(text),
  };
}

function toolName(tool) {
  return (tool.input.toolName || tool.name || '').split('__').pop().replace(/^functions\./, '');
}

// 平台记忆通道（UpdateMemory / node-repl memory_write）写的是结构化存储，不走 Write/Edit，
// 但会镜像成 <客户端>/memory/<slug>.md 与 <客户端>/projects/<cwd-slug>/memory/<slug>.md 并登记进
// MEMORY.md（2026-12-14 实测 projects/D--project-workzone-flow/memory/ 与索引同批 16:01 落盘）。
// 这里只换"谁写的"，不放宽可失败断言：仍要求索引里真有该标题的条目 + 链接文件存在且非空；
// 标题没进索引、镜像文件缺失、回执失败都算无证据（正文写"我记过了"依旧拦）。
function memoryRoots(ctx) {
  const out = [];
  const push = (d) => { if (d && out.indexOf(d) < 0) out.push(d); };
  push(path.join(CLIENT_ROOT, 'memory'));
  const dirs = new Set([ctx && ctx.cwd, process.cwd()].filter(Boolean));
  let projects = [];
  try {
    projects = fs.readdirSync(path.join(CLIENT_ROOT, 'projects'));
  } catch { projects = []; }
  for (const cwd of dirs) {
    const norm = String(cwd).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!norm) continue;
    for (const name of projects) {
      // 宿主出现过两种 slug 写法（D--project-x / D-project-x），按分隔符归一化匹配，不猜规则。
      if (name.toLowerCase().replace(/[^a-z0-9]/g, '') === norm) push(path.join(CLIENT_ROOT, 'projects', name, 'memory'));
    }
  }
  return out;
}

function indexedMemoryLeaf(dir, title) {
  const pending = ['MEMORY.md'];
  const visited = new Set();
  try {
    while (pending.length) {
      const name = pending.shift();
      if (visited.has(name)) continue;
      visited.add(name);
      const index = fs.readFileSync(path.join(dir, name), 'utf8');
      for (const m of index.matchAll(/\[([^\]]+)\]\(([^)\s]+\.md)\)/g)) {
        if (m[1].trim() !== title) continue;
        try {
          const st = fs.statSync(path.join(dir, m[2]));
          if (st.isFile() && st.size > 0) return true;
        } catch { /* 索引指向不存在的叶子：不算证据 */ }
      }
      for (const m of index.matchAll(/\]\(([\w.-]+-index\.md)\)/g)) pending.push(m[1]);
    }
  } catch { return false; }
  return false;
}

function memoryWritten(ctx) {
  return ctx.turnTools.some((tool) => {
    if (!tool.success) return false;
    const name = toolName(tool);
    if (name === 'UpdateMemory' || name === 'memory_write') {
      if (tool.input.dryRun) return false;
      const action = String(tool.input.action || tool.input.op || '');
      if (action !== 'create' && action !== 'update') return false;
      const title = String(tool.input.title || '').trim();
      if (!title) return false;
      return memoryRoots(ctx).some((dir) => indexedMemoryLeaf(dir, title));
    }
    if (!['Write', 'Edit', 'NotebookEdit'].includes(name)) return false;
    const target = tool.input.file_path || tool.input.notebook_path;
    if (typeof target !== 'string' || path.basename(target) === 'MEMORY.md' || !/[\\/]memory[\\/]/.test(target)) return false;
    try {
      if (!fs.statSync(target).isFile() || fs.statSync(target).size === 0) return false;
      const dir = path.dirname(target);
      const leaf = path.basename(target);
      const pending = ['MEMORY.md'];
      const visited = new Set();
      while (pending.length) {
        const name = pending.shift();
        if (visited.has(name)) continue;
        visited.add(name);
        const index = fs.readFileSync(path.join(dir, name), 'utf8');
        if (index.includes('](' + leaf + ')')) return true;
        for (const m of index.matchAll(/\]\(([\w.-]+-index\.md)\)/g)) pending.push(m[1]);
      }
      return false;
    } catch { return false; }
  });
}

// 自进化载体落盘证据（R18 用）：规则 / 技能 / hook / 命令 / agent / AGENTS / 经验记录 / 记忆。
// 只认执行面：真写盘且文件非空，或真跑过 evolution.js record|commit。
// 命令字符串里提到载体名字不算证据（引用≠动手），写盘失败也不算。
// 强制层脚本住在 <客户端根>/scripts/（settings.json 的 hooks 指向那里），故单列一条**限客户端根**的分支，
// 不把任意项目的 scripts 目录当载体（负对照见测试）。
const CARRIER_TARGET = /[\\/](?:rules|skills|skills-library|hooks|commands|agents|memory)[\\/]|[\\/]AGENTS\.md$|[\\/]evolution[\\/]records[\\/][^\\/]+\.json$|(?:[\\/]|^)\.qoder(?:-cn)?[\\/]scripts[\\/]/i;
function carrierWritten(ctx) {
  return ctx.turnTools.some((tool) => {
    if (!tool.success) return false;
    const name = toolName(tool);
    if (['Write', 'Edit', 'NotebookEdit'].includes(name)) {
      const target = tool.input.file_path || tool.input.notebook_path;
      if (typeof target !== 'string' || !CARRIER_TARGET.test(target)) return false;
      try {
        const st = fs.statSync(target);
        return st.isFile() && st.size > 0;
      } catch { return false; }
    }
    if (name === 'Bash') return /evolution\.js['"]?\s+(?:record|commit)\b/.test(String(tool.input.command || ''));
    return false;
  });
}

function handoffRecorded(ctx) {
  return ctx.turnTools.some((tool) => {
    const file = tool.input.file_path;
    if (!tool.success || !['Write', 'Edit'].includes(toolName(tool)) || typeof file !== 'string' || path.basename(file) !== '.qoder-work-queue.md') return false;
    try {
      const text = fs.readFileSync(file, 'utf8');
      return ['当前状态', '下一步', '阻塞', '关键入口'].every((s) => text.includes(s)) && text.length > 80;
    } catch { return false; }
  });
}

function needsMemory(ctx) {
  if (ctx.scope.readOnly || ctx.scope.handoffOnly || ctx.scope.noMemory) return false;
  if (/未(?:保存|写入).{0,12}记忆|记忆.{0,10}(?:未保存|未写入|失败|无法保存)|(?:无法|未能).{0,8}(?:写入|保存)记忆/.test(ctx.lastAssistantText)
      && /权限|审批|授权/.test(ctx.lastAssistantText)
      && ctx.turnTools.some((tool) => !tool.success && /permission|denied|CONFIRMATION_REQUIRED|TARGET_MISMATCH|权限|拒绝/i.test(JSON.stringify(tool.result || '')))) return false;
  return /(?:请|必须|以后|长期).{0,12}(?:记住|记入记忆|写入记忆|保存.{0,8}偏好)|把.{0,50}(?:写入|保存到|记入)记忆/.test(ctx.lastUserText)
    || /(?:已|已经)(?:将.{0,30})?(?:写入|保存到|记入|更新了?)记忆/.test(ctx.lastAssistantText);
}

function visualEvidence(ctx, text) {
  if (/(?:未|尚未|还未|没有)(?:完成)?比对|(?:截图|比对).{0,8}(?:待补|待做|待验证|未完成)/.test(text)) return false;
  // 只要求"说了比对结论"；"显示正常 / 渲染正确 / 与设计稿一致"同样是结论，不能只认字面的"比对"。
  if (!/比对|对照|符合预期|与预期一致|显示(?:正常|正确)|渲染(?:正常|正确)|与(?:设计稿|原型|预期)一致/.test(text)) return false;
  return ctx.turnTools.some((tool) => {
    if (!tool.success || !/screenshot|get_window_state|get_desktop_state/.test(toolName(tool))) return false;
    const serialized = JSON.stringify(tool.result || '');
    if (/"type"\s*:\s*"image"|data:image\//.test(serialized)) return true;
    const paths = serialized.match(/[A-Za-z]:[^"\n]*?\.(?:png|jpe?g)|\/[^"\n]*?\.(?:png|jpe?g)/gi) || [];
    return paths.some((p) => { try { return fs.statSync(p.replace(/\\\\/g, '\\')).size > 0; } catch { return false; } });
  });
}

// 前端文件扩展名：R3 的"改动面"判据用（本轮真改了这些文件，就不能只凭一句"做完了"收尾）
const UI_FILE = /\.(?:vue|tsx|jsx|svelte|astro|wxml|wxss|wxs|html?|css|scss|sass|less|styl)$/i;
function editedUiFiles(ctx) {
  const out = [];
  for (const tool of ctx.turnTools) {
    if (!tool.success || !['Write', 'Edit', 'NotebookEdit'].includes(toolName(tool))) continue;
    const f = String(tool.input.file_path || tool.input.notebook_path || '');
    if (UI_FILE.test(f) && out.indexOf(f) < 0) out.push(f);
  }
  return out;
}

function ranTestCommand(command, criteria) {
  const head = command.trim().replace(/;\s*([A-Za-z_][A-Za-z0-9_]*)=\$\?;\s*exit\s+(?:"\$\1"|\$\1)\s*$/, '');
  if (head.includes('<<') || head.includes('`') || head.includes('$(')) return false;
  const lexer = /[ \t\r]+|#[^\n]*|\d*[<>]&\d+|\d*(?:>>?|<)|&&|(?:[^\s"';&|<>()[\]{}$`\\]+|"(?:\\.|[^"\\$`])*"|'[^']*')+/gy;
  const statements = [[]];
  let offset = 0;
  while (offset < head.length) {
    lexer.lastIndex = offset;
    const match = lexer.exec(head);
    if (!match) return false;
    offset = lexer.lastIndex;
    const token = match[0];
    if (/^[ \t\r]+$/.test(token) || token.startsWith('#')) continue;
    if (token === '&&') {
      if (!statements.at(-1).length) return false;
      statements.push([]);
    } else statements.at(-1).push(token);
  }
  if (statements.some(statement => !statement.length)) return false;
  const unquote = value => value.replace(/'([^']*)'|"((?:\\.|[^"\\])*)"/g, (_, single, double) => single === undefined ? double.replace(/\\([$`"\\\n])/g, '$1') : single);
  const commands = [];
  const directories = [];
  for (const statement of statements) {
    const words = [];
    for (let i = 0; i < statement.length; i++) {
      const token = statement[i];
      if (/^\d*[<>]&\d+$/.test(token)) continue;
      if (/^\d*(?:>>?|<)$/.test(token)) {
        if (!statement[i + 1] || /^\d*[<>]/.test(statement[i + 1])) return false;
        i++;
      } else words.push(unquote(token));
    }
    let index = words[0] === 'env' ? 1 : 0;
    while (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[index] || '')) index++;
    const executable = (words[index] || '').split(/[\\/]/).pop();
    if (!executable || /^(?:exit|return|exec|eval|trap|source|builtin|command|set|shopt|enable|alias|unalias|break|continue|if|then|for|while|until|case|do|else|fi|done|function|\.|!)$/.test(executable)) return false;
    const args = words.slice(index + 1);
    if (executable === 'cd') directories.push(args);
    commands.push({ executable, args, scope: [directories.slice(), words.slice(words[0] === 'env' ? 1 : 0, index)], program: words[index] });
  }
  const recognized = commands.filter(({ executable, args }) => {
    const separator = args.indexOf('--');
    const options = args.slice(0, separator < 0 ? args.length : separator).map(arg => arg.split('=')[0]);
    if (/^node(?:\.exe)?$/i.test(executable)) {
      if (args[0] === '--test' && options.some(arg => ['--help', '-h', '--version', '-v', '--eval', '-e', '--print', '-p', '--check', '-c'].includes(arg))) return false;
      return args[0] === '--test' || /\.test\.(?:js|cjs|mjs|sh)$/i.test(args[0] || '')
        || /(?:^|[\\/])\.github[\\/]run-tests\.js$/.test(args[0] || '');
    }
    if (options.some(arg => ['--help', '-h', '--version'].includes(arg))) return false;
    if (/^npm(?:\.cmd|\.exe)?$/i.test(executable) && args[0] === 'ci') return false;
    if (/^(?:npm|pnpm|yarn|bun)(?:\.cmd|\.exe)?$/i.test(executable)) return !options.includes('-v') && /^(?:test|build|ci|typecheck|lint|e2e)(?::[A-Za-z0-9_.-]+)?$/.test(args[0] === 'run' ? args[1] || '' : args[0] || '');
    if (/^mvn(?:\.cmd|\.exe)?$/i.test(executable)) return !options.includes('-v') && args.some(arg => /^(?:test|verify|package|install|compile)$/.test(arg));
    if (/^gradlew?(?:\.bat|\.exe)?$/i.test(executable)) return !options.includes('-v') && args.some(arg => /^(?:test|build|check|assemble)$/.test(arg));
    if (/^(?:pytest|tox|phpunit)(?:\.cmd|\.exe)?$/i.test(executable)) return true;
    if (/^(?:vitest|jest|tsc)(?:\.cmd|\.exe)?$/i.test(executable)) return !options.includes('-v');
    if (/^(?:python[0-9.]*|py)(?:\.exe)?$/i.test(executable)) return args[0] === '-m' && args[1] === 'pytest';
    if (/^(?:go|cargo)(?:\.exe)?$/i.test(executable)) return args[0] === 'test';
    if (/^dotnet(?:\.exe)?$/i.test(executable)) return ['test', 'build'].includes(args[0]);
    return /^(?:bash|sh)(?:\.exe)?$/i.test(executable) && /\.test\.sh$/.test(args[0] || '');
  });
  // 复用同一词法识别结果：引号/重定向不产生新判据，参数、目录和显式环境仍区分。
  if (criteria) for (const { scope, program, args } of recognized) {
    criteria.push(JSON.stringify([scope, program, args]));
  }
  return recognized.length > 0;
}
// 文档交付的判据是文档校验器，不是测试/构建。只读审计 + 文档落盘轮跑校验器 exit 0
// 即为有效运行证据（此前被连拦两次，属判据与交付物错配）。
const DOC_VALIDATOR = /\b(?:check-vibecoding-doc\.js|line-refs\.mjs|check-share-docs\.js|share-package-verify\.cjs|skill-reference-integrity\.cjs|validate\.mjs)\b/;
const CODE_FILE = /\.(?:js|cjs|mjs|ts|tsx|jsx|py|go|java|rs|vue|sh|ps1)$/i;
function isCodeEdit(tool) {
  return /^(?:Write|Edit|NotebookEdit)$/.test(toolName(tool))
    && CODE_FILE.test(String((tool.input || {}).file_path || (tool.input || {}).path || ''));
}
function ranGreenThisTurn(ctx) {
  const codeEdits = ctx.turnTools.filter(tool => tool.success && isCodeEdit(tool));
  const lastEditEnd = codeEdits.reduce((end, tool) => Math.max(end, tool.finishedOrder), 0);
  const tests = new Map();
  const documents = new Map();
  for (const tool of ctx.turnTools) {
    if (toolName(tool) !== 'Bash') continue;
    const command = String(tool.input.command || '');
    const criteria = [];
    ranTestCommand(command, criteria);
    // turnTools 按启动顺序收集；最新调用即使失败或尚无结果，也会替换旧成功。
    for (const criterion of criteria) tests.set(JSON.stringify([tool.input.cwd || '', criterion]), tool);
    if (DOC_VALIDATOR.test(command)) documents.set(JSON.stringify([tool.input.cwd || '', command.trim()]), tool);
  }
  // 测试在源码编辑完成前启动，即使回包更晚也不证明最终源码。失败编辑不重置边界。
  const currentSuccess = evidence => [...evidence.values()].some(tool => tool.success
    && tool.finishedOrder > tool.startedOrder && tool.startedOrder > lastEditEnd);
  if (currentSuccess(tests)) return true;
  // 改了源码就必须有测试/构建；只改文档时保留专用校验器分支。
  return codeEdits.length === 0 && currentSuccess(documents);
}

function askedAbout(ctx, pattern) {
  return ctx.turnTools.some((tool) => {
    if (!tool.success || toolName(tool) !== 'AskUserQuestion') return false;
    return pattern.test(JSON.stringify(tool.input || {}));
  });
}

function nextActionPending(ctx) {
  return ctx.turnTools.some((tool) => {
    if (toolName(tool) !== 'Bash') return false;
    const cmd = String(tool.input.command || '');
    // 只认真正把检索脚本当入口执行的调用；grep/测试/node -e 打印源码里的 NEXT_ACTION 字样不算。
    if (!shellSegments(cmd).some(segment => nodeScriptEntry(segment, /^(?:pkg-catalog|skill-load|install-package|capability-advisor)\.cjs$/i))) return false;
    return /NEXT_ACTION:\s*ASK_(?:INSTALL_OR_UPDATE|INSTALL|UPDATE|USE)\b/.test(JSON.stringify(tool.result || ''));
  });
}

function shellSegments(command) {
  // 仅在引号外切分；echo/grep 中引用的示例不是已执行的发布入口。
  const text = String(command || '');
  const segments = [];
  let part = '', quote = '', escaped = false;
  const flush = () => { if (part.trim()) segments.push(part.trim()); part = ''; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (escaped) { part += c; escaped = false; continue; }
    if (c === '\\' && quote !== "'") { part += c; escaped = true; continue; }
    if (quote) { part += c; if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'" || c === '`') { quote = c; part += c; continue; }
    if (c === '#' && (!part || /\s$/.test(part))) { while (i < text.length && text[i] !== '\n') i++; flush(); continue; }
    if (c === ';' || c === '\r' || c === '\n') { flush(); continue; }
    if ((c === '&' && text[i + 1] === '&') || (c === '|' && text[i + 1] === '|')) { flush(); i++; continue; }
    part += c;
  }
  if (quote || escaped) return [];
  flush();
  return segments;
}

function stripLeadingAssignments(segment) {
  return segment.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S+)\s+)+/, '');
}

function nodeScriptEntry(segment, filename) {
  // argv 的入口位置决定是否执行脚本；支持 Windows 带空格的完整 Node 路径。
  const words = (stripLeadingAssignments(segment).match(/"(?:\\.|[^"\\])*"|'[^']*'|[^\s]+/g) || [])
    .map(word => /^(?:"[\s\S]*"|'[\s\S]*')$/.test(word) ? word.slice(1, -1) : word);
  const leaf = value => String(value || '').split(/[\\/]/).pop();
  if (!/^node(?:\.exe)?$/i.test(leaf(words[0]))) return false;
  let i = 1;
  for (; i < words.length && words[i].startsWith('-'); i++) {
    const option = words[i].split('=')[0];
    if (words[i] === '--') { i++; break; }
    if (['-e', '--eval', '-p', '--print', '-c', '--check', '--test', '-h', '--help', '-v', '--version', '-i', '--interactive', '--run', '--input-type'].includes(option)
      || /^-[epcihvr].+/.test(option) && !option.startsWith('--')) return false;
    if (['-r', '--require', '--import', '--loader', '--experimental-loader', '-C', '--conditions', '--inspect-port'].includes(option)
      && !words[i].includes('=')) i++;
  }
  return filename.test(leaf(words[i]));
}

function releaseCommandRan(ctx) {
  return ctx.turnTools.some((tool) => {
    if (!tool.success || toolName(tool) !== 'Bash') return false;
    return shellSegments(tool.input.command).some((raw) => {
      const segment = stripLeadingAssignments(raw);
      if (/^(?:gh|gh\.exe)\s+release\s+create\b/i.test(segment)) return true;
      if (/^(?:gh|gh\.exe)\s+workflow\s+run\s+release\.yml\b/i.test(segment)) return true;
      if (/^git(?:\.exe)?\s+push\b/i.test(segment) && /(?:--tags|\bv\d+\.\d+\.\d+\b)/.test(segment)) return true;
      if (nodeScriptEntry(segment, /^publish-release\.js$/i)) return true;
      return false;
    });
  });
}

function mergeCommandRan(ctx) {
  let ran = false, force = false;
  for (const tool of ctx.turnTools) {
    if (!tool.success || toolName(tool) !== 'Bash') continue;
    for (const raw of shellSegments(tool.input.command)) {
      const segment = stripLeadingAssignments(raw);
      if (nodeScriptEntry(segment, /^install-package\.cjs$/i) && /(?:^|\s)--yes\b/.test(segment)) ran = true;
      if (nodeScriptEntry(segment, /^pkg-catalog\.cjs$/i) && /\binstall\b/.test(segment) && /(?:^|\s)--apply\b/.test(segment)) {
        ran = true;
        if (/(?:^|\s)--force\b/.test(segment)) force = true;
      }
      if (/^git(?:\.exe)?\s+merge-file\b/i.test(segment)) { ran = true; force = true; }
    }
  }
  return { ran, force };
}

function mergeSignal(ctx) {
  return ctx.turnTools.some((tool) => {
    const text = JSON.stringify(tool.result || '');
    return /REVIEW_UPDATE|\bUPDATE:\s*[1-9]\d*|\bDRIFT\s+\d+|DRIFT_UNVERIFIED|内容与包内不同|NEXT_ACTION:\s*ASK_UPDATE/.test(text);
  });
}

function mergeReviewMarker(ctx) {
  return ctx.turnTools.some((tool) => /MERGE_REVIEW|ASK_MERGE_DECISION/.test(JSON.stringify(tool.result || '')));
}

function mergeDecisionAsked(ctx) {
  return askedAbout(ctx, /保留本地|采纳包内|手工合并|跳过|逐条.{0,8}(?:合并|决策)|合并方式/);
}

// R6 的兜底：项目没有队列文件时，本轮创建却没关掉的 TaskList 条目同样算"还有能做的格子"。
// 只认**本轮**的创建/关闭计数（跨轮的任务状态不在 transcript 尾部可判，跨轮靠队列）。
function inTurnOpenTasks(ctx) {
  // 只读 / 仅交接的任务不因任务清单收尾（与 R6 队列路径的口径一致）
  if (ctx.scope.readOnly || ctx.scope.handoffOnly) return 0;
  let created = 0;
  let closed = 0;
  for (const tool of ctx.turnTools) {
    const n = toolName(tool);
    // 只看**成功**的调用：创建失败不算待办，关闭失败也不算已完成
    if (n === 'TaskCreate' && tool.success) created++;
    else if (n === 'TaskUpdate' && tool.success && ['completed', 'deleted'].includes(String(tool.input.status || ''))) closed++;
  }
  return Math.max(0, created - closed);
}

let taskFallback = 0;
const AMBIGUITY_DIR = process.env.AMBIGUITY_STATE_DIR || path.join(CLIENT_ROOT, 'tmp', 'ambiguity');
function ambiguitySlug(session) { return String(session || 'unknown').replace(/[^A-Za-z0-9._-]/g, '_'); }
function ambiguityPending(session) {
  try {
    const pending = JSON.parse(fs.readFileSync(path.join(AMBIGUITY_DIR, 'pending-' + ambiguitySlug(session) + '.json'), 'utf8'));
    if (!pending || pending.schema !== 1 || pending.level !== 'high' || typeof pending.decisionId !== 'string' || !pending.decisionId) return null;
    const at = Date.parse(pending.at);
    if (!Number.isFinite(at) || Date.now() - at > 2 * 60 * 60 * 1000) return null;
    return pending;
  } catch { return null; }
}
function ambiguityResolved(session) {
  try {
    const resolved = JSON.parse(fs.readFileSync(path.join(AMBIGUITY_DIR, 'resolved-' + ambiguitySlug(session) + '.json'), 'utf8'));
    return resolved && resolved.schema === 1 ? resolved : null;
  } catch { return null; }
}

let kickoffCore = null;
try { kickoffCore = require('./kickoff-core.cjs'); } catch {}
const KICKOFF_MUTATION = /(?:\bgit(?:\s+-C\s+\S+)?\s+(?:commit|push|merge|rebase|reset|clean|tag|rm|restore|stash\s+(?:push|pop|drop)|checkout\s+--)\b|\b(?:npm|pnpm|yarn)\s+(?:install|i|ci|add|remove|uninstall|publish)\b|\bgh\s+(?:release\s+(?:create|edit|delete)|pr\s+(?:create|merge|close|edit)|issue\s+(?:create|close|edit)|api\b[^\n]*--method\s+(?:POST|PATCH|PUT|DELETE))\b|\bcurl\b[^\n]*(?:-X\s*(?:POST|PUT|PATCH|DELETE)|--data|--form|-d\s)|\bnode\s+[^\n]*--(?:apply|write|fix|deploy|publish)\b|(?:^|[;&|]\s*)(?:rm|rmdir|del|erase|mv|move|cp|copy|ren|mkdir|touch|chmod|chown|ln|tee)\b|(?:^|[;&|]\s*)(?:Set-Content|Add-Content|Out-File|New-Item|Remove-Item|Move-Item|Copy-Item|Rename-Item)\b|(^|[^0-9=<>-])>{1,2}(?!&)\s*[^\s|&])/i;
function promptDigest(text) { return crypto.createHash('sha256').update(String(text || '').trim()).digest('hex'); }
// 安装时选择不常驻开工提示卡：只关闭 R16/R17，不拦截其他规则。
function kickoffEnabled() { try { return !kickoffCore || kickoffCore.kickoffEnforceEnabled(); } catch { return true; } }
// Plan 模式只规划不执行：R16/R17 不生效（写计划文件的 Write/Edit 也不算业务写入），
// plan 批准退出后 permission_mode 回落，门禁自动恢复。
function isPlanMode(ctx) { return String((ctx && ctx.permissionMode) || '').toLowerCase() === 'plan'; }
function kickoffPending(session) { try { return kickoffCore && kickoffCore.readPending(session); } catch { return null; } }
function kickoffConfirmed(session) { try { return kickoffCore && kickoffCore.readConfirmed(session); } catch { return null; } }
// 本机是否有 AskUserQuestion 工具：preference askTool=false 表示无弹窗主机，此时接受"已落账 proceed"作为确认证据（默认 true 不变）。
function hostHasAskTool() { try { return !kickoffCore || !kickoffCore.readPreference || kickoffCore.readPreference().askTool !== false; } catch { return true; } }
// 请求绑定优先按 requestId，其次整段摘要，再用 promptKey（前缀+长度）兜底。
function kickoffMatches(context, ctx, digest) {
  try {
    if (kickoffCore && kickoffCore.matchesRequest) {
      if (kickoffCore.matchesRequest(context, { text: ctx.lastUserText, digest, requestMessageId: ctx.requestMessageId })) return true;
      return false;
    }
  } catch {}
  return context.requestDigest === digest;
}
function kickoffMutation(ctx) {
  return ctx.turnTools.some((tool) => {
    if (!tool.success) return false;
    const name = toolName(tool);
    if (['Write', 'Edit', 'NotebookEdit', 'CreateGoal'].includes(name)) return true;
    if (name !== 'Bash') return false;
    const command = String((tool.input && tool.input.command) || '');
    return command ? KICKOFF_MUTATION.test(command) : false;
  });
}

// R14：任务结束时的"本任务临时文件"探测（2026-11-09）。
// 唯一约定目录 = tmp-sweeper.json 的 canonicalRoot；没有配置时退回默认临时根。
// 只列**本轮用户消息之后**新增/改动的顶层条目（文件或目录），不深挖；拿不到时间戳就放行。
let lastTempProbe = null;
function tempGateProbe(ctx) {
  const since = ctx.lastUserAt;
  if (!since) return [];
  if (lastTempProbe && lastTempProbe.sessionId === ctx.sessionId && lastTempProbe.since === since) return lastTempProbe.entries;
  const sweeper = require('./tmp-sweeper.js');
  const cfg = json(path.join(CLIENT_ROOT, 'tmp-sweeper.json')) || {};
  const ex = sweeper.buildExclude(cfg);
  const roots = [];
  if (typeof cfg.canonicalRoot === 'string' && path.isAbsolute(cfg.canonicalRoot)) roots.push(cfg.canonicalRoot);
  else roots.push(sweeper.defaultRoot());
  const entries = [];
  const deadline = Date.now() + 600;
  for (const root of roots) {
    let list;
    try { list = fs.readdirSync(root, { withFileTypes: true }); } catch (e) { continue; }
    for (const e of list) {
      if (Date.now() > deadline || entries.length >= 10) break;
      const full = path.join(root, e.name);
      if (sweeper.isForbidden(full) || sweeper.isExcluded(full, ex, e.name) || e.isSymbolicLink()) continue;
      let st;
      try { st = fs.statSync(full); } catch (err) { continue; }
      if (st.mtimeMs < since) continue;
      entries.push({ path: full, dir: e.isDirectory() });
    }
  }
  lastTempProbe = { sessionId: ctx.sessionId, since, entries };
  return entries;
}

// R15：使用分享包（安装/合并/发布构建）后必须做一次临时扫描并询问清理范围（2026-11-09）。
// 只认**真实调用**，不认只读提及：`grep -n … scripts/install-package.cjs` 是检查而非包操作，
// 旧正则匹配任何提及，导致只读审计轮被误判为「执行了分享包操作」（实测）。
const SHARE_PKG_OP = /\bnode\b[^\n]*\b(?:install-package|build-release|publish-release|pack-share-extras|pack-folder)\.(?:cjs|js)|(?:unzip|tar\s+(?:-?x|--extract))[^\n]*Qoder-Optimization|Qoder-Optimization[^\n]*\.zip/i;
const READ_ONLY_INSPECT = /^\s*(?:grep|rg|sed|cat|head|tail|ls|awk|wc|find|git\s+(?:diff|show|log|status))\b/;
function sharePackageOp(ctx) {
  return ctx.turnTools.some((x) => {
    if (!(x.success && toolName(x) === 'Bash')) return false;
    const c = String((x.input || {}).command || '');
    if (READ_ONLY_INSPECT.test(c) && !/\bnode\b/.test(c)) return false;
    return SHARE_PKG_OP.test(c);
  });
}
function shareTempScanRan(ctx) {
  return ctx.turnTools.some((x) => x.success && toolName(x) === 'Bash'
    && /tmp-round-scan\.cjs/.test(String((x.input || {}).command || '')));
}
function askText(x) {
  const qs = x && x.input && x.input.questions;
  if (!Array.isArray(qs)) return '';
  return qs.map((q) => {
    if (!q || typeof q !== 'object') return '';
    const opts = Array.isArray(q.options)
      ? q.options.map((o) => (o && typeof o === 'object' ? o.label : o))
      : [];
    return [q.question, q.header, ...opts].filter(Boolean).join(' ');
  }).join(' ');
}
// 只看问题/表头/选项，不看整段 JSON：无关提问里出现"清理"不算已经问过。
function isCleanupAsk(ctx) {
  return ctx.turnTools.some((x) => x.success && toolName(x) === 'AskUserQuestion'
    && /临时|清理|cleanup/i.test(askText(x)));
}
function shareCleanupAsked(ctx) { return isCleanupAsk(ctx); }
function tmpAutoCleanCfg() {
  const cfg = json(path.join(CLIENT_ROOT, 'tmp-sweeper.json')) || {};
  return cfg && cfg.autoClean && typeof cfg.autoClean === 'object' ? cfg.autoClean : {};
}
function autoCleanEnabled() {
  return tmpAutoCleanCfg().enabled === true;
}
// 否定式优先："不要自动清理"不是授权；但"不用问/无需询问，直接清理"仍是授权。
const NEGATED_CLEAN = /(?:不要|别|禁止|暂不|先别|勿|不可|不能|不必|无需|不用)(?!\s*(?:再)?(?:询问|问))[^\n]{0,12}清理/;
const POSITIVE_CLEAN = /(?:授权|允许|同意|可以|直接|不用问|无需询问)[^\n]{0,12}清理|清理[^\n]{0,8}(?:不用问|无需询问)/;
function shareAutoCleanAuthorized(ctx) {
  if (tmpAutoCleanCfg().sharePackage === true) return true;
  const text = ctx.lastUserText || '';
  if (NEGATED_CLEAN.test(text)) return false;
  return POSITIVE_CLEAN.test(text);
}
const ROUND_SINCE_TOLERANCE_MS = 10 * 60 * 1000;
const ROUND_SINCE_MAX_BACKDATE_MS = 7 * 24 * 60 * 60 * 1000;
function commandSince(cmd) {
  const m = /(?:^|\s)--since(?:=|\s+)(?:"([^"]+)"|'([^']+)'|(\d{10,})|([^\s"']+))/.exec(String(cmd || ''));
  if (!m) return null;
  const raw = m[1] || m[2] || m[3] || m[4];
  const t = /^\d{10,}$/.test(raw) ? Number(raw) : Date.parse(raw);
  return Number.isFinite(t) ? t : null;
}
function toolText(result) {
  if (typeof result === 'string') return result;
  if (Array.isArray(result)) return result.map((x) => (typeof x === 'string' ? x : (x && x.text) || '')).join('\n');
  if (result && typeof result === 'object') {
    if (typeof result.content === 'string') return result.content;
    if (Array.isArray(result.content)) return toolText(result.content);
    if (typeof result.stdout === 'string') return result.stdout;
  }
  return '';
}
function toolJson(x) {
  const lines = toolText(x && x.result).split('\n').map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].startsWith('{')) continue;
    try { return JSON.parse(lines[i]); } catch (e) {}
  }
  return null;
}
function normPath(p) {
  try { return path.resolve(String(p)).toLowerCase(); } catch (e) { return String(p).toLowerCase(); }
}
function sinceLooksLikeTurn(since, ctx) {
  const now = Date.now();
  if (since > now + 5000) return false;
  if (since < now - ROUND_SINCE_MAX_BACKDATE_MS) return false;
  if (ctx.lastUserAt && Math.abs(since - ctx.lastUserAt) > ROUND_SINCE_TOLERANCE_MS) return false;
  return true;
}
// 自动清理必须可校验：--apply --json、since 贴近本轮、failed=0，且本轮探测到的条目
// 全部出现在 deleted 或 preserve 中；只看命令文本/散文的"已完成"不再算闭环。
function roundScanResult(x, ctx) {
  const cmd = String((x && x.input && x.input.command) || '');
  if (!/tmp-round-scan\.cjs/.test(cmd) || !/--apply/.test(cmd) || !/--json/.test(cmd)) return null;
  const since = commandSince(cmd);
  if (since === null || !sinceLooksLikeTurn(since, ctx)) return null;
  const res = toolJson(x);
  if (!res || !Array.isArray(res.entries) || !Array.isArray(res.deleted) || !Array.isArray(res.failed)) return null;
  if (res.failed.length) return null;
  const preserve = new Set([...(res.protected || []),
    ...((res.recommended && res.recommended.preserve) || []),
    ...((res.recommended && res.recommended.sessionSkipped) || [])].map(normPath));
  const deleted = new Set(res.deleted.map(normPath));
  const covered = tempGateProbe(ctx).every((e) => deleted.has(normPath(e.path)) || preserve.has(normPath(e.path)));
  return covered ? res : null;
}
function roundScanApply(ctx) {
  return ctx.turnTools.some((x) => x.success && toolName(x) === 'Bash'
    && !/--include-share-package/.test(String((x.input || {}).command || ''))
    && !!roundScanResult(x, ctx));
}
function shareRoundScanApply(ctx) {
  return ctx.turnTools.some((x) => x.success && toolName(x) === 'Bash'
    && /--include-share-package/.test(String((x.input || {}).command || ''))
    && !!roundScanResult(x, ctx));
}
function cleanupReported(text) {
  const t = String(text || '');
  return /(临时产物|清理|删除|保留|cleanup)/i.test(t)
    && (/(?:清理|删除|保留|已删|cleanup)[^\n]{0,24}\d/i.test(t)
      || /(?:无|没有|零)[^\n]{0,12}(?:临时产物|可清条目|新增)/.test(t));
}

// R18 主张词：完成态 + 载体名词，二者同句共现才算"声称已沉淀"。
// 宁窄勿滥：只认载体名词，不认"已记住这个偏好"这类无载体的口头承诺（那属 R8/记忆纪律）。
const SEDIMENT_CLAIM = /已(?:经)?(?:沉淀|固化|落成|记住|写进|写入|记入|落到)[^。；\n]{0,20}?(?:规则|技能|hooks?|AGENTS|agents\.md|记忆|经验|登记簿|载体|rules|skills)|已(?:经)?(?:把|将)[^。；\n]{0,40}?(?:写进|写入|记入|落到|沉淀到|固化到|沉淀为|固化为|落成|沉淀|固化|记到|写到)[^。；\n]{0,16}?(?:规则|技能|hooks?|AGENTS|agents\.md|记忆|经验记录|登记簿|载体|rules|skills)/i;
// 否定/待批准前缀出现在同一小句时不拦（"尚未写入规则"、"待授权后沉淀"）。
const SEDIMENT_NEGATED = /(?:未|尚未|还没|没有|不会|不能|无法|待|需(?:要)?(?:批准|授权)|无权|不(?:打算|准备))[^。；\n]{0,16}?(?:沉淀|固化|落成|写进|写入|记入|记住|落到)/;

// —— R19：收尾自进化建议必须弹窗给用户拍板（2026-11-12 用户明确要求）——
// 采集 hook 只写 pending（它永不拦截），"一定会弹"由本规则保证：命中条件且本轮没有
// **就自进化建议**的 AskUserQuestion 证据就 block 续跑。开工卡 / 清理卡不算已问过建议。
let evolutionSignal = null;
try { evolutionSignal = require('./evolution-signal-core.js'); } catch {}
const CAPTURE_STATE_DIR = process.env.EVOLUTION_CAPTURE_STATE_DIR || path.join(CLIENT_ROOT, 'tmp', 'evolution-capture');
const PENDING_TTL_MS = 24 * 60 * 60 * 1000; // 与 evolution-capture.cjs 同口径：陈年建议作废

function pendingSuggestion(ctx) {
  const session = String(ctx.sessionId || 'unknown').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 8);
  const value = json(path.join(CAPTURE_STATE_DIR, `pending-${session}.json`));
  if (!value || !Array.isArray(value.items) || !value.items.length) return null;
  const at = Date.parse(value.at);
  if (!Number.isFinite(at) || Date.now() - at > PENDING_TTL_MS) return null;
  return value;
}

const CARRIER_LABEL = { memory: '记忆', rules: 'rules 领域规则', agents: 'AGENTS.md', skill: '技能', hook: 'hook 机制', mcp: 'MCP', script: '脚本' };

function suggestionReason(ctx) {
  const pending = pendingSuggestion(ctx) || { items: [] };
  const lines = pending.items.slice(0, 6).map((item) => {
    const carriers = (Array.isArray(item.carriers) ? item.carriers : []).map(c => CARRIER_LABEL[c] || c).join(' → ');
    const times = item.evidence && Number(item.evidence.occurrences) >= 2 ? `（本轮同一错误 ${item.evidence.occurrences} 次）` : '';
    // A34：超窗降级采集的候选范围未知，卡面必须点名，采纳前先人工确认本轮范围。
    const unknown = item.scopeUnknown === true ? '（范围未知·超窗降级采集）' : '';
    return `· ${item.topic}${times}${unknown} → 推荐落点：${carriers || '记忆'}；片段：${String(item.excerpt || '').slice(0, 80)}`;
  });
  const scopeWarning = pending.items.some((item) => item.scopeUnknown === true)
    ? '\n标「范围未知」的候选是读不到本轮用户指令（超出回溯窗口）时降级采集的，只含问题族证据。'
      + '采纳前必须先人工确认本轮范围（是否只读 / 仅交接 / 禁记忆）；确认不了就本轮跳过，不得直接落载体。'
    : '';
  return '本轮自进化采集到值得沉淀的新候选，但没有用 AskUserQuestion 把建议交用户拍板。'
    + '按用户 2026-11-12 的明确要求：每轮收尾要把自进化建议弹窗给出推荐，由用户决定是否新增/更改。\n'
    + lines.join('\n')
    + scopeWarning
    + '\n现在用 AskUserQuestion 弹一张卡（问题正文含「自进化」字样），每条候选给真实备选：'
    + '「采纳并落到推荐载体（推荐）」/「改写后采纳」/「本轮跳过」，并写清收益与代价。'
    + '用户选采纳才动载体：先 carrier-preflight，再备份、最小差异修改、验证、evolution.js record；'
    + '选跳过就运行 `node ~/.qoder/scripts/evolution-capture.cjs --decline <topic>` 登记，同主题不再重复弹。'
    + '候选只是待核对材料（verified 一律 false），不是授权；只读 / 仅交接 / 禁记忆轮不要求弹窗。';
}

// —— R20：断言「不可行 / 做不到 / 需要对方配合」前必须留下三查证据（2026-11-26 用户纠正）——
// 事故：把"审计根修要动日志系统"写成"跨项目、做不到"挂成待外部整改，一次查证都没做；
// 补查后发现目标服务器上该 webapp 的 `WEB-INF/classes/**.class` 就在磁盘上可替换，
// 与本仓已有的补丁式发布同型，只是重启核心服务需要单独批准 —— 那是"待批准"，不是"不可行"。
// 判据已写进 AGENTS「排查纪律」与记忆 feedback-verify-before-diagnose，本条把它做成机制拦截。
// 证据只认工具台账（与 R3/R9/R18 同口径）：正文写"我查过了"不算，得有真的查证调用。
// 三查按**会话**累计：记进本门禁已有的 per-session state（`STATE_DIR/<session>.json` 的 `checks`），
// 不新建平铺配置；带 TTL，几天前的查证不能挡住新一轮定性。
const CHECK_KEYS = ['memory', 'local', 'server'];
const CHECK_TTL_MS = 24 * 60 * 60 * 1000; // 与 R19 pending 同口径

const INFEASIBLE_CLAIM = /不可行|行不通|做不到|做不了|办不到|改不了|实现不了|无从下手|无法(?:完成|实现|落地|改动|替换|部署|推进)|(?:需要?|得)\s*(?:对方|他方|第三方|厂商|现场|甲方|业务方|上游|别的项目)[^。；\n]{0,8}配合|属于(?:外部|第三方|对方|别的?项目)[^。；\n]{0,8}(?:缺陷|问题|改动|整改)|不在我方(?:范围|可控)|只能等(?:对方|现场)|需?另立整改项/;
// 同一小句里的否定/自我纠正不算定性（"并非做不到""把『不可行』当结论不成立"）；引用式已由 stripQuoted 剥掉。
const INFEASIBLE_NEGATED = /(?:并?不|不是|并非|谈不上|算不上|不能算|不该|此前误判|之前写错|原先的判断|修正|推翻)[^。；\n]{0,14}(?:不可行|做不到|办不到|做不了|改不了|无法(?:完成|实现|落地|改动|替换|部署)|配合)|(?:不可行|做不到|办不到)[^。；\n]{0,10}(?:不成立|说法有误|是我判断错)/;
// 如实标注"没查证 + 原因"属诚实降级（改成待核实口径即可），与全局规则「未验证须说明原因」一致。
const HONEST_UNCHECKED = /(?:未|尚未|还没|没有)[^。；\n]{0,6}(?:三查|查证|取证|核验|核实)|(?:三查|查证)[^。；\n]{0,8}(?:未做|没做|待做|待补|未逐条)|(?:标注|写成|记为|改成|标记)[^。；\n]{0,10}(?:未验证|未查证|待核实|待查证)|未验证[^\n]{0,16}(?:原因|因为|由于|：|:)/;
// 只有牵涉"服务器 / 他方系统 / 可部署产物"的定性才要求第③查；纯本机可做的活不额外索要远程探测。
const NEEDS_SERVER_PROBE = /服务器|远端|线上|生产|现场|部署|发布|\bwar\b|WEB-INF|tomcat|日志系统|另一?侧|对方|他方|第三方|厂商|跨项目|另立整改|核心服务|重启|那边的|那边改/;
// 绝对路径口径要同时认 Windows 盘符、UNC、`~/`、`$VAR/` 和 Git Bash 的 `/盘名/…`
// （本机 shell 是 Git Bash：`ls /d/tmp/x` 就是绝对路径实测，只认 `D:\` 会把真实查证判成没查）。
const ABS_PATH_RE = /(?:[A-Za-z]:[\/\\]|\\\\[A-Za-z0-9._-]+\\|~[\/\\]|\$[A-Za-z_]+[\/\\]|(?:^|[\s"'`(])\/[A-Za-z0-9._-]+\/)/;
const LOCAL_PROBE_VERB_RE = /\b(?:ls|ll|stat|test|find|dir|Get-ChildItem|Get-Item|which|where|whereis|file|cat|head|grep|rg|unzip|jar|readelf)\b/;
// 查证对象得是"源码 / 可部署产物 / 服务"，否则 `ls ~/` 这种随手一看也算查过就太松了。
const PROBE_TARGET_RE = /(?:[\\/](?:src|webroot|web-inf\b|webapps?|classes|static|lib|scripts|deploy|target|dist|node_modules|backend|fronted)[\\/]|WEB-INF|\.class\b|\.jar\b|\.war\b|\.(?:java|js|cjs|mjs|ts|tsx|vue|less|css|properties|xml|json)\b|pom\.xml|build\.xml|systemctl|\bservice\b|tomcat|jboss|nginx)/i;
const REMOTE_TRANSPORT_RE = /\b(?:ssh|scp|sftp|pscp|plink|sshpass|winrs|Invoke-Command|Enter-PSSession)\b/;
const REMOTE_PROBE_VERB_RE = /\b(?:ls|ll|stat|test|find|dir|Get-ChildItem|systemctl|service|ps|tasklist|jar|unzip|cat|head|grep)\b/;

// memory 目录的"全目录"形态：路径落在 `…/memory`（目录本身或其下的条目文件）才算；
// 只指主索引 MEMORY.md 不算（用户点名的反例正是"只看 MEMORY.md"）。
// 尾字符不能写死成 `$`：命令里目录后面常跟引号/斜杠/空格（`grep -r x "<root>/memory"`），
// 写成 `(\/|$)` 会把真实的全目录检索判成没查（2026-11-26 自测抓到）。
function isMemoryDirTarget(s) {
  const t = String(s || '').replace(/\\/g, '/');
  const DIR_RE = /[\/~$]memory(?![\w.-])/i;
  if (!DIR_RE.test(t)) return false;
  // 只把 `…/memory/MEMORY.md` 抠掉再判一次：剩下还有 memory 目录引用，才说明是目录级检索；
  // 只剩主索引一个目标 ⇒ 不算（同一条命令里既指目录又指索引的，算目录级）。
  return DIR_RE.test(t.replace(/[\/~$]memory\/MEMORY\.md\b/gi, ' '));
}
// ① 记忆与项目记录：目录级检索（Grep/Glob 的 path 落在 memory 目录，或 Bash 对 memory 目录跑 grep/find）。
//    **空返回也算查过** —— 查不到时按纪律写「记忆无此项」，所以闸门设在"确实全目录检索"，
//    不设"必须有命中"；但只 Read 主索引 MEMORY.md 不算（那正是用户点名的反例）。
function checkMemoryProbe(tool) {
  if (!tool.success) return false;
  const name = toolName(tool);
  if (name === 'Grep' || name === 'Glob') return isMemoryDirTarget(tool.input.path);
  if (name === 'Read') return isMemoryDirTarget(tool.input.file_path);
  if (name === 'Bash') {
    const cmd = String(tool.input.command || '');
    return /\b(?:grep|rg|find|ls|cat|head|Select-String|Get-ChildItem)\b/.test(cmd) && isMemoryDirTarget(cmd);
  }
  return false;
}
// ② 本机源码与产物：**绝对路径**实测代码/产物，且这次探测真的执行完了（工具没报错）。
//    空返回同样是有效查证——"全深度 find 确认本机确无该源码"正是写"本机没有 X"的合法前置。
function checkLocalProbe(tool) {
  if (!tool.success) return false;
  const name = toolName(tool);
  if (name === 'Read') {
    const p = String(tool.input.file_path || '');
    if (!ABS_PATH_RE.test(p) || !PROBE_TARGET_RE.test(p)) return false;
    try { const st = fs.statSync(p); return st.isFile() && st.size > 0; } catch { return false; }
  }
  if (name === 'Glob' || name === 'Grep') {
    const blob = String(tool.input.path || '') + ' ' + String(tool.input.pattern || '') + ' ' + String(tool.input.glob || '');
    return ABS_PATH_RE.test(String(tool.input.path || '')) && PROBE_TARGET_RE.test(blob);
  }
  if (name === 'Bash') {
    const cmd = String(tool.input.command || '');
    return LOCAL_PROBE_VERB_RE.test(cmd) && ABS_PATH_RE.test(cmd) && PROBE_TARGET_RE.test(cmd);
  }
  return false;
}
// ③ 目标服务器：经远程通道真跑过"看服务 / 看可部署产物"的探测（工具没报错）。
//    远端回"No such file"同样算查过——它证的是"该服务器上不存在"，而不是"没查"。
function checkServerProbe(tool) {
  if (!tool.success || toolName(tool) !== 'Bash') return false;
  const cmd = String(tool.input.command || '');
  return REMOTE_TRANSPORT_RE.test(cmd) && REMOTE_PROBE_VERB_RE.test(cmd) && PROBE_TARGET_RE.test(cmd);
}

function checksFromTools(ctx) {
  const found = { memory: false, local: false, server: false };
  for (const tool of ctx.turnTools || []) {
    if (!found.memory && checkMemoryProbe(tool)) found.memory = true;
    if (!found['local'] && checkLocalProbe(tool)) found['local'] = true;
    if (!found.server && checkServerProbe(tool)) found.server = true;
  }
  return found;
}
function freshChecks(state, now) {
  const c = (state && state.checks) || {};
  const out = {};
  for (const k of CHECK_KEYS) {
    const at = Number(c[k]);
    out[k] = Number.isFinite(at) && now - at <= CHECK_TTL_MS;
  }
  return out;
}
function missingChecks(ctx, text) {
  const led = ctx.checkLedger || {};
  const miss = [];
  if (!led.memory) miss.push('memory');
  if (!led['local']) miss.push('local');
  if (NEEDS_SERVER_PROBE.test(text) && !led.server) miss.push('server');
  return miss;
}
function infeasibleReason(ctx) {
  const clean = stripQuoted(ctx.lastAssistantText || '');
  const hit = String((INFEASIBLE_CLAIM.exec(clean) || [''])[0]).slice(0, 24);
  const miss = missingChecks(ctx, clean);
  const lines = [];
  if (miss.includes('memory')) {
    lines.push(' ① 记忆与项目记录：**全目录**检索，只 Read 主索引 MEMORY.md 不算 ——'
      + ' `grep -rin "<关键词>" ~/.qoder/memory ~/.qoder/projects/<本仓>/memory`，或把 Grep 的 `path` 指到 memory 目录；');
  }
  if (miss.includes('local')) {
    lines.push(' ② 本机源码与产物：**绝对路径**实测，不凭印象 —— `ls -la "<绝对路径>"`、'
      + '`find <绝对根> -name "<类名>.class"`，或直接 Read 源文件；查不到＝实测确认不存在，同样算查证，但要把命令与空结果写进汇报。');
  }
  if (miss.includes('server')) {
    lines.push(' ③ 目标服务器上是否存在该服务、其可部署产物是否可替换 ——'
      + ' `ssh <账号>@<主机> "ls -l <webapp 绝对路径>/WEB-INF/classes/<包路径>/<类>.class"`，'
      + '并写清可替换产物与重启影响面（地址与账号从记忆条目取，不进汇报）。');
  }
  return '收尾文本把这件事定性成「' + hit + '」，但本会话没有对应的三查证据记录（缺：'
    + miss.join(' / ') + '）。按 2026-11-26 的长期纠正：**断言不可行前必须三查并留证据**，'
    + '而且「需要批准 / 需要停机 / 需要凭据」不是"不可行"，它们只是待批准那一格，路径本身要查清写进方案。\n'
    + lines.join('\n')
    + '\n现在：按缺项逐条查证（证据＝真实工具调用与返回，正文写"我查过了"不作数），把结论改成'
    + '「已查证：<命令> → <结果>，可行/不可行的具体依据是 X」，或改成「待批准：动作＝…，回滚＝…，判据＝…」；'
    + '确实查不动（无凭据 / 无通道）就显式标注「未三查 + 原因」并说明需要什么条件才能查。'
    + '只读审阅、仅交接，以及权限被平台拒绝后如实上报阻塞的，不受本条约束。';
}

const RULES = [
  {
    id: 'R6-open-work-queue',
    tailOnly: false,
    needsText: false,
    test: (t, ctx) => {
      taskFallback = 0;
      const open = openQueueItems(ctx)
      if (open !== null) return open.length > 0
      // 没有队列文件的会话（临时任务、非项目目录）不能整条空转：
      // 本轮 TaskCreate 了却没 TaskUpdate 关掉的条目，同样说明"还有能做的格子"。
      taskFallback = inTurnOpenTasks(ctx)
      return taskFallback > 0
    },
    reason: () =>
      taskFallback > 0
        ? '本轮用 TaskCreate 建了 ' + taskFallback + ' 个还没关掉的任务条目（没有 completed/deleted 的 TaskUpdate）。按「能进行下一步就不要停」：现在开工，或明确写出被什么外部条件挡住。'
        : '项目根 `.qoder-work-queue.md` 还有未做完的格子（`- [ ]`，或 `- [~]` 但没写"阻塞：理由"）。按全局规则「能进行下一步就不要停」：现在开工做掉，或确实被外部条件挡住时改成 `- [~] … 阻塞：<具体外部条件>` 再收尾。',
  },
  {
    id: 'R6b-blocker-expired',
    tailOnly: false,
    needsText: false,
    test: (t, ctx) => staleBlockers(ctx).length > 0,
    reason: () =>
      '队列里这些格子标了「阻塞」，但**阻塞所引用的文件此刻是干净的**（阻塞已过期）：\n'
      + staleCache.slice(0, 3).map((s) => '  · ' + s).join('\n')
      + '\n按全局规则「能进行下一步就不要停」：现在把它接回来开工；确实仍被挡住就重测后换成新的真实阻塞条件（凭据/进程/上游规格），别拿过期的脏态当理由。',
  },
  {
    id: 'R6c-queue-not-resumable',
    tailOnly: false,
    needsText: false,
    test: (t, ctx) => queueResumeProblems(ctx) !== null,
    reason: () =>
      '队列文件**存在但接手不了**（缺四要素 / 阻塞没写理由 / 关键入口指向的文件已不在）：\n'
      + (queueResumeCache || []).slice(0, 4).map((s) => '  ' + s.trim()).join('\n')
      + '\n按「过程落盘」纪律：把「当前状态 / 下一步 / 阻塞点 / 关键入口」补全（关键入口里指向还没建的东西时标注「待建」），再收尾。检查命令：`node ~/.qoder/scripts/work-queue-check.js`。',
  },
  {
    id: 'R1b-declared-next-step-without-reason',
    tailOnly: true,
    // 声明"下一步做 X"却就此结束回合 = 把下一格的成本转嫁给用户再敲一次"继续"。
    // 放行条件：写明这一格被**裁决或外部条件**挡住。上下文/预算**不是**放行理由——
    //    真装不下就切更小片或交子代理继续，拿耗尽收尾是第四次被点名的原话（2026-09-19）。
    // 判据是"有没有写理由"，不是理由是否充分——写了假理由复盘时照样抓得到。
    test: (t, ctx) =>
      !ctx.scope.readOnly && !ctx.scope.handoffOnly &&
      /下一步|接下来|下一格|下一批/.test(t) &&
      /[^。！？!?]{0,24}(做|出|补|接|按|先|再|重|量|画|生成|推|开工|继续)/.test(t) &&
      !/被.{0,6}(裁决|外部|前置|凭据|条件)(挡住|拦住|卡住)|等(待)?(裁决|回执|审批|外部|数据)|无可(做|继续)|全部(被|依赖)|需要(凭据|口径|拍板)/.test(
        t,
      ),
    reason:
      '按全局规则「能进行下一步就不要停」：汇报里声明了下一步却没做，等于把成本转嫁给用户再敲一次继续。要么现在开工，要么写明这一格此刻为什么做不了。',
  },
  {
    id: 'R1-stop-and-wait',
    tailOnly: true,
    test: (t) =>
      /(要继续[吗呢]|继续吗|继续呢|是否继续|需要我继续|要我继续|要不要我(继续|接着)|继\s*续[^。！？!?\n]{0,14}[吗呢]\s*[？?]|下一步(做|执行)?什么|接下来(做|执行|干)什么|可以继续了吗)/.test(t),
    reason:
      '按全局规则「回合结束前必须过停手检查表」：待办里若还有不依赖裁决、不依赖外部条件的格子，立刻开工，不许用汇报收尾。'
      + '可结束回合的情形按 AGENTS「冲突裁决优先级」的**六项例外**：对外可见 / 不可逆 / 缺只有用户能提供的凭据或对外口径 / 需求缺失到无法定义完成判据 / 同类修复三种不同手段连败 / 触红线须先确认。',
  },
  {
    id: 'R10-next-action-not-asked',
    tailOnly: false,
    needsText: false,
    test: (t, ctx) => nextActionPending(ctx) && !askedAbout(ctx, /(?:安装|更新|升级|技能|脚本|分享包|能力|使用|调用)/)
      && !/(?:不安装|不更新|不使用|本次不用|保持现状|暂不(?:安装|更新|使用)|无需(?:安装|更新|使用)|跳过(?:安装|更新|使用)|已是最新)/.test(ctx.lastUserText),
    reason:
      '本轮工具输出包含 NEXT_ACTION: ASK_INSTALL_OR_UPDATE / ASK_INSTALL / ASK_UPDATE / ASK_USE，但没有对应用户选择记录。'
      + '按分享包纪律：必须用 AskUserQuestion 询问是否安装、更新或使用相关能力（含按需技能与脚本）；已有适用授权不重复询问，未获明确选择不安装、更新或覆盖。',
  },
  {
    id: 'R11-release-deploy-not-asked',
    tailOnly: false,
    needsText: false,
    test: (t, ctx) => releaseCommandRan(ctx) && !askedAbout(ctx, /(?:部署|上线|现役|合并)/)
      && !/(?:暂不部署|不部署|仅发布|只发布|无需部署|保持现状)/.test(ctx.lastUserText)
      && !/(?:发布|Release|release)[^。！？!?；;\n]{0,14}(?:失败|未成功|未完成|回滚)/.test(t),
    reason:
      '本轮执行了发布动作，但没有用 AskUserQuestion 询问是否部署到现役。'
      + '按分享包发布纪律：发布/下载复验通过后必须询问（全量三路合并 / 仅本次缺口 / 暂不部署），并先跑 `pkg-catalog.cjs drift` 把已安装但与包内不同的按需条目一并列出。',
  },
  {
    id: 'R13-merge-without-review',
    tailOnly: false,
    needsText: false,
    test: (t, ctx) => {
      const { ran, force } = mergeCommandRan(ctx);
      if (!ran) return false;
      if (/(?:不用|无需|不必)(?:逐条|审阅|对比)|直接(?:更新|合并|覆盖)|全部采纳|按推荐/.test(ctx.lastUserText)) return false;
      if (!force && !mergeSignal(ctx)) return false;
      return !mergeReviewMarker(ctx) || !mergeDecisionAsked(ctx);
    },
    reason:
      '本轮执行了分享包更新/合并，但没有先逐文件对比文案差异并逐条询问合并方式。'
      + '先运行 `pkg-diff review --inbound <新包> --local <现役> --baseline <旧包>`（merge-inbound-qoder-package 技能内），'
      + '把 `MERGE_DECISIONS` 里的文件用 AskUserQuestion 逐条确认（保留本地 / 采纳包内 / 手工合并 / 跳过）；'
      + '只问“是否部署/是否更新”不算，未获明确选择不得写入。',
  },
  {
    id: 'R2-decision-without-popup',
    tailOnly: true,
    // 2026-10-27 收窄：不是"出现'确认'字样"就拦——只有**真需要用户拍板**的才拦：
    // ① 明确在要求做选择/裁决；或 ② 让用户确认的是高风险动作（部署/推送/删除/覆盖/回滚/停服/改配置）。
    // 命名、文案、颜色这类内部口径不属于"必须弹窗"，按 AGENTS「内部技术口径自行选定合理值」放行。
    test: (t, ctx) =>
      /(待裁决|需要你(拍板|决定|拿主意|定|确认)|待你定|由你定|等你(确认|决定|拍板|回复|定|示下)|请(拍板|确认|决定|选择|告诉我|示意)|你(选|决定|定)(一|哪)?下|以下方案请选|麻烦确认一下方案)/.test(
        t,
      )
      && /(?:拍板|选择|裁决|决定|拿主意|以下方案|方案[一二三AB]|[A-C][)）.、]|(?:^|\n)\s*[1-3][.、)]|等你(?:确认|回复|示下|定)|待你定|由你定|确认[^。！？\n]{0,12}(?:部署|发布|上线|推送|删除|覆盖|回滚|停止|重启|改配置|切流|审批)|(?:部署|发布|上线|推送|删除|覆盖|回滚|停止|重启|改配置|切流|审批)[^。！？\n]{0,12}确认)/.test(t)
      && !ctx.turnTools.some((x) => x.success && toolName(x) === 'AskUserQuestion')
      // 已经把裁决落成动作的（"先按推荐项继续"）不算踢皮球：它既提了问题，也继续推进了
      && !/(?:先按|按)(?:推荐|默认|最优|保守).{0,12}(?:继续|推进|执行)|先做不依赖.{0,20}(?:部分|工作)/.test(t),
    reason:
      '按全局规则「裁决不阻塞任务」：需要拍板时用 AskUserQuestion 弹窗一次问全（**真实备选 ≥2 + 收益/代价 + 推荐项**，不为凑数制造第三项）；'
      + '未答复时：**只读 / 可逆**的部分按推荐项继续并在汇报里点名假设，**写入类**未答复＝未授权、保持不动；然后继续推进不依赖该裁决的部分。',
  },
  {
    id: 'R3-ui-claim-without-evidence',
    test: (t, ctx) => {
      if (ctx.scope.readOnly) return false;
      const claim = /(已完成|全部完成|已修复|已验证|已跑通|全绿|功能正常|显示正确|渲染正确|可以正常使用|没问题|改好了)/;
      const ui = /(页面|界面|前端|组件|小程序|小游戏|UI|样式|渲染|动效|截图|模拟器|真机)/;
      // 先剥引用再判（2026-10-27 修误报：复盘里引用规则原文曾被当成交付主张拦下）
      const clean = stripQuoted(t);
      const claims = clean.split(/[。！？!?；;\n]+/).filter((s) => claim.test(s) && ui.test(s));
      // 改动面驱动：本轮真的改了前端文件时，不需要正文出现界面类词汇，只要有一条交付主张就得拿证据。
      // 旧判据只认"主张词 + 界面词同句"，于是"改动已完成"这种最典型的说法恰好漏检。
      const touchedUi = editedUiFiles(ctx).length > 0;
      const surfaceClaim = touchedUi && claim.test(clean);
      return (claims.length > 0 || surfaceClaim) && !visualEvidence(ctx, t);
    },
    reason:
      '按全局规则「前台改动必须真跑 + 实际截图比对」：只过单测/构建不算验收。补真实运行证据（dev server / 开发者工具 / 模拟器截图路径与比对结论），拿不到就显式写「未做视觉验证 + 原因」。',
  },
  {
    id: 'R9-claim-without-run',
    tailOnly: false,
    // "测试全绿 / 构建通过"是最容易空口说的一句。判据：本轮有没有**成功跑过**测试或构建命令。
    // 不做语义判断，只认工具记录——transcript 里有 Bash 调用的成功记录才算数，正文里写命令不算。
    test: (t, ctx) => {
      if (ctx.scope.readOnly) return false;
      if (!ctx.turnTools.some((x) => toolName(x) === 'Bash')) return false;
      // “无头”等修饰词不是否定；已结束的并列结果不共享否定作用域。
      const clean = stripQuoted(t).replace(/(?:没有|未能|没能|不能|无法|没法|并非|不是|未|没|不)(?:完全|全部|全|都)?是?(?:通过|成功|全绿|全过|没问题)/g,
        (match, offset, source) => {
          const clausePrefix = source.slice(0, offset).split(/[。！？!?；;，,、\n]|(?:通过|成功|全绿|全过|没问题)了?(?:并且|而且|以及|但|且|也|又|和)/).pop();
          const prefix = /(?:没有|未(?:曾)?有|没|无)(?:任何|一)/.test(clausePrefix) ? clausePrefix
            : clausePrefix.replace(/^.*(?<!(?:没有|未能|没能|不能|无法|没法|并非|不是|不会|不可能|未必|[无没非不未])(?:会|能|再(?:次)?|曾(?:经)?|直接|间接|实际|真正|最终|继续)*)(?:导致|造成|使得|因此|所以|故而|因而|于是)/, '');
          const negated = /没有|未能|没能|不能|无法|没法|并非|不是|不会|不可能|未必|[无没](?:一|任何)|未(?:曾)?有|难道|岂|[无没非不未]$/.test(prefix);
          const question = /[吗?？]/.test(source.slice(offset + match.length).split(/[。！!；;，,\n]/)[0]);
          return negated || question ? match : '';
        });
      // 自己已经声明"未运行 / 未验证"的，不算虚假主张
      if (/(?:未|尚未|还没|没有)(?:运行|跑|执行|验证)(?:过)?|无法运行/.test(clean)) return false;
      const claim = /(?:测试|单测|用例|回归|构建|编译|\bbuild\b|\btest\b)[^。！？!?；;\n]{0,14}(?:全绿|全部通过|全过|通过|成功|没问题)|(?:全绿|全部通过|构建成功|编译通过|测试通过)/i;
      if (!claim.test(clean)) return false;
      return !ranGreenThisTurn(ctx);
    },
    reason:
      '按验证纪律「每条断言都要能失败」：正文说的是测试/构建全绿，但本轮没有成功的测试或构建命令记录。'
      + '要么现在真跑一次并把退出码写进汇报，要么把结论改成「未验证 + 原因」（引用的历史结果要写明出处，不能当作本轮证据）。',
  },
  {
    id: 'R4-correction-not-persisted',
    test: (t, ctx) => /(?:以后|长期).{0,40}(?:记住|写入记忆)/.test(ctx.lastUserText) && needsMemory(ctx) && !memoryWritten(ctx),
    reason:
      '本轮明确要求持久保存长期偏好，但未取得成功记录及索引证据；只在当前授权和平台权限范围内完成记录。只读、禁止记忆或仅交接时不要求写入。',
  },
  {
    id: 'R7-session-too-big',
    tailOnly: false,
    needsText: false,
    // 会话体积哨兵。证据（2026-09-19 取证）：本项目 119 MB 与 65.8 MB 两个会话里出现过 9 次
    // 传输层掐断（`Model stream timed out before response headers after 60s` ×3、
    // `The model service rejected this request` ×4、`The request could not be completed` ×2），
    // 而用户看到的正是"任务老中断"。体积越大、单请求 payload 越大，服务端就越可能在 60s 内发不出响应头。
    // 所以体积到线时必须**主动交接**：把接续点落盘（队列/台账），并明说建议开新会话 ——
    // 把"被动被掐断"换成"主动分段"，用户下一次只需说"继续"。
    test: (t, ctx) => {
      const mb = transcriptMb(ctx.transcriptPath);
      ctx.sessionMb = mb;
      return !ctx.scope.readOnly && !ctx.scope.handoffOnly && mb !== null && mb >= Number(process.env.STOP_GATE_SESSION_MB || 25)
        && !handoffRecorded(ctx);
    },
    reason:
      '本会话体积已超过安全线（默认 25MB；实测 119MB/65.8MB 的会话会被传输层按时掐断，' +
      '症状是 Model stream timed out / service rejected）。收尾前必须做完交接三件：' +
      '① 把接续点（做到哪 / 下一步做哪一格 / 关键入口）写进项目根 `.qoder-work-queue.md`；' +
      ' 本轮的工作记录落进台账与 memory/；③ 在回复里给出交接文件路径并明说「建议开新会话继续」。',
  },
  {
    id: 'R8-memory-not-written',
    tailOnly: false,
    needsText: false,
    test: (t, ctx) => needsMemory(ctx) && !memoryWritten(ctx),
    reason:
      '本轮明确要求保存记忆或声称记忆已写入，但缺少成功工具结果、非空目标文件及索引引用。只读审阅、临时纠正和普通重试不强制记忆；被权限拒绝时报告阻塞，不得绕过。',
  },
  {
    id: 'R18-sedimentation-claim-without-evidence',
    // 窄条件：只在"声称已把经验/偏好落成载体"且本轮零载体写入证据时拦。
    // 与 R8 分工：R8 管记忆的成功结果+索引证据，R18 管规则/技能/hook/经验记录这类载体。
    // 采集 hook 写的是候选（inbox），不是载体；"已记录候选"不在本规则的主张词里。
    test: (t, ctx) => {
      if (ctx.scope.readOnly || ctx.scope.handoffOnly || ctx.scope.noMemory) return false;
      const text = ctx.lastAssistantText;
      if (!SEDIMENT_CLAIM.test(text)) return false;
      if (SEDIMENT_NEGATED.test(text)) return false;
      // 权限被拒时如实报告阻塞不算违规（与 needsMemory 同口径）。
      if (/权限|审批|授权|拒绝/.test(text)
        && ctx.turnTools.some((tool) => !tool.success && /permission|denied|CONFIRMATION_REQUIRED|权限|拒绝/i.test(JSON.stringify(tool.result || '')))) return false;
      return !carrierWritten(ctx) && !memoryWritten(ctx);
    },
    reason:
      '本轮声称已把经验/偏好沉淀成载体（规则 / 技能 / hook / AGENTS / 经验记录 / 记忆），但没有本轮成功写入证据。'
      + '自进化采集 hook 写进 inbox 的只是**候选**，不等于载体已落地。'
      + '要么现在按授权真写进最窄载体并给出文件路径与验证结果，要么把结论改成「已记录候选，待授权晋升」/「未沉淀 + 原因」；'
      + '只读、仅交接或禁止记忆时不要求写入，被权限拒绝时如实报告阻塞。',
  },
  {
    id: 'R20-infeasible-claim-without-three-checks',
    // 窄条件：出现"不可行族"定性措辞 + 本会话缺三查证据 + 不是诚实标注 / 自我纠正 / 权限被拒。
    // 与 R3/R9/R18 同族（都拿工具台账当证据），差别是证据窗口按会话累计（见 state.checks）。
    test: (t, ctx) => {
      if (ctx.scope.readOnly || ctx.scope.handoffOnly) return false;
      const clean = stripQuoted(t);
      if (!INFEASIBLE_CLAIM.test(clean)) return false;
      if (INFEASIBLE_NEGATED.test(clean) || HONEST_UNCHECKED.test(clean)) return false;
      // 平台/权限真的拒过（工具结果里有拒绝证据）时如实上报阻塞不算违规 —— 与 needsMemory / R18 同口径。
      if (/(?:权限|审批|授权|批准|拒绝)/.test(clean)
        && ctx.turnTools.some((tool) => !tool.success && /permission|denied|CONFIRMATION_REQUIRED|权限|拒绝/i.test(JSON.stringify(tool.result || '')))) return false;
      return missingChecks(ctx, clean).length > 0;
    },
    reason: (ctx) => infeasibleReason(ctx),
  },
  {
    id: 'R19-evolution-suggestion-not-asked',
    tailOnly: false,
    needsText: false,
    // 窄条件：采集层本轮写下了够格的收尾建议（pending），而本轮没有就自进化建议弹过窗。
    // 与 R10/R11 同构（那两条管能力安装与部署询问），本条管"经验/习惯要不要落成载体"。
    // 上限沿用滑动窗：每规则 30 分钟内最多拦 2 次，超限写 -SUPPRESSED 台账后可见放行。
    test: (t, ctx) => {
      if (ctx.scope.readOnly || ctx.scope.handoffOnly || ctx.scope.noMemory) return false;
      if (!evolutionSignal) return false;
      if (!pendingSuggestion(ctx)) return false;
      return !askedAbout(ctx, evolutionSignal.EVOLUTION_ASK);
    },
    reason: suggestionReason,
  },
  {
    id: 'R5-no-stance-punt',
    tailOnly: true,
    // 窄条件：命中"踢皮球句式"且全文无主张词才拦（宁窄勿滥，避免重蹈 R3 误报）
    test: (t) =>
      /(看你要哪个|您决定|你决定|由你(来)?决?定|由您(来)?决?定|都行|随你|看你(怎么)?(选|定)|看您(怎么)?(选|定)|你(选|挑)一个|您(选|挑)一个|您看着办|你看着办)/.test(t) &&
      !/(结论|建议|推荐|我认为|我的判断|判断(是|：)|下一步(做|就|先|是)|我来(做|选|定)|我(选|挑|决定)|就这么办|采用|决定(用|按|采用)|按.{1,8}(执行|推进|进行))/.test(t),
    reason:
      '按全局规则「回复必须携带主张词」（首要纪律第 7 条）：回复要给出明确结论 / 判断 / 推荐，不把决策悬空或踢回用户——把"看你要哪个 / 您决定"改写为"推荐 X（理由…），备选 Y"。',
  },
  {
    id: 'R12-ambiguity-decision-missing',
    needsText: false,
    // 只对高置信初筛 + 本轮确有写入生效；纯讨论、只读、已弹窗、已有判别记录都放行。
    test: (t, ctx) => {
      if (ctx.scope.readOnly) return false;
      const pending = ambiguityPending(ctx.sessionId);
      if (!pending) return false;
      if (!ctx.turnTools.some((tool) => tool.success && ['Write', 'Edit', 'NotebookEdit'].includes(toolName(tool)))) return false;
      if (ctx.turnTools.some((tool) => tool.success && toolName(tool) === 'AskUserQuestion')) return false;
      const resolved = ambiguityResolved(ctx.sessionId);
      // clear / assumption 已销账就放行；clarify 的 pending 会保留到门禁，必须有弹窗才算闭环。
      return !(resolved && resolved.decisionId === pending.decisionId && resolved.verdict !== 'clarify');
    },
    reason: (ctx) => {
      const pending = ambiguityPending(ctx.sessionId);
      const binding = pending && pending.binding ? pending.binding : '<binding 见注入块>';
      return '本轮规则初筛判为高置信含混，但尚未留下模型判别记录就直接写入了。开工前运行：'
        + 'node ~/.qoder/scripts/ambiguity-core.cjs --decision - --binding ' + binding + ' --json，'
        + 'stdin 传 {"schema":1,"sessionId":"…","decisionId":"…","verdict":"clear|assumption|clarify","reason":"…","sourceRefs":["对象/验收证据"]}；'
        + '判 clear/assumption 至少给 1 条证据，判 clarify 同时用 AskUserQuestion 给 2–4 个备选。纯讨论没有写入时不需要判别。';
    },
  },
  {
    id: 'R16-kickoff-confirmation-missing',
    needsText: false,
    // 除简单纯问答外的任务先确认再写入；当前请求的台账不匹配不拦，避免上一轮 pending 误伤新任务。
    test: (t, ctx) => {
      if (!kickoffEnabled()) return false;
      if (isPlanMode(ctx)) return false;
      if (!kickoffMutation(ctx)) return false;
      // 只读/审阅请求不要求开工卡，但本轮一旦出现写入或副作用命令就拦下。
      if (ctx.scope.readOnly) return true;
      const digest = promptDigest(ctx.lastUserText);
      const confirmed = kickoffConfirmed(ctx.sessionId);
      const current = confirmed && confirmed.context && kickoffMatches(confirmed.context, ctx, digest) ? confirmed : null;
      if (current) {
        if (current.choice === 'cancel') return true;
        if (current.choice === 'proceed') {
          if (!hostHasAskTool()) return false; // 无弹窗主机：卡经文本呈现并获批 + 已落账 proceed 即视为通过
          return !ctx.turnTools.some((x) => x.success && toolName(x) === 'AskUserQuestion');
        }
      }
      const pending = kickoffPending(ctx.sessionId);
      if (!pending || !pending.context || !kickoffMatches(pending.context, ctx, digest)) return false;
      return true;
    },
    reason: (ctx) => {
      if (ctx.scope.readOnly) {
        return '用户要求只读审阅，本轮却出现写入或副作用命令；先说明并取得实施授权（重新走开工确认），不要沿用审阅结论直接改。';
      }
      const digest = promptDigest(ctx.lastUserText);
      const confirmed = kickoffConfirmed(ctx.sessionId);
      const current = confirmed && confirmed.context && kickoffMatches(confirmed.context, ctx, digest) ? confirmed : null;
      if (current && current.choice === 'cancel') {
        return '用户已取消本轮开工确认，不能再写入或执行副作用命令；若用户改主意，重新走开工确认。';
      }
      if (current && current.choice === 'proceed') {
        return '已有 proceed 记录，但本轮没有 AskUserQuestion 弹窗证据；先弹窗让用户确认，再重新 record，才能继续写入/执行。';
      }
      const pending = kickoffPending(ctx.sessionId);
      const binding = pending && pending.context ? pending.context.binding : '<见注入块 KICKOFF_BINDING>';
      return '本轮属于开工确认覆盖的任务，已出现写入/执行动作但没有有效的用户确认。先运行 node ~/.qoder/scripts/kickoff-core.cjs --compose - --binding ' + binding
        + '（stdin 传 {schema:1,context:<KICKOFF_CONTEXT>,card:{...}}），用 AskUserQuestion 确认（简单 1 问；复杂计划/文档/目标/并行 4 问），'
        + '再运行 --record（choice=proceed）落台账后继续。用户选调整则修订重问，选取消则停手；未确认前只做只读调查。';
    },
  },
  {
    id: 'R17-kickoff-card-not-confirmed',
    needsText: false,
    // 允许先只读检查，但同一轮结束前必须出卡并经 AskUserQuestion 确认 + record；未出卡/未落账都不许收尾。
    test: (t, ctx) => {
      if (!kickoffEnabled()) return false;
      if (isPlanMode(ctx)) return false;
      if (ctx.scope.readOnly) return false;
      const digest = promptDigest(ctx.lastUserText);
      if (!digest) return false;
      const pending = kickoffPending(ctx.sessionId);
      if (!pending || !pending.context || !kickoffMatches(pending.context, ctx, digest)) return false;
      const confirmed = kickoffConfirmed(ctx.sessionId);
      const current = confirmed && confirmed.context && kickoffMatches(confirmed.context, ctx, digest) ? confirmed : null;
      if (current && current.choice === 'cancel') return false;
      const asked = ctx.turnTools.some((x) => x.success && toolName(x) === 'AskUserQuestion');
      if (current && current.choice === 'proceed' && (asked || !hostHasAskTool())) return false;
      return true;
    },
    reason: (ctx) => {
      const digest = promptDigest(ctx.lastUserText);
      const confirmed = kickoffConfirmed(ctx.sessionId);
      const current = confirmed && confirmed.context && kickoffMatches(confirmed.context, ctx, digest) ? confirmed : null;
      const pending = kickoffPending(ctx.sessionId);
      const binding = pending && pending.context ? pending.context.binding : '<见注入块 KICKOFF_BINDING>';
      if (current && current.choice === 'proceed') {
        return '已有 proceed 记录，但本轮没有 AskUserQuestion 弹窗证据；先弹窗确认，再重新 record，才能结束本轮。';
      }
      if (current && current.choice === 'adjust') {
        return '上一轮用户选择了“调整”，本轮必须按调整意见修订卡片后重新 compose + AskUserQuestion + record（proceed 或 cancel），不能直接收尾。';
      }
      return '本轮属于开工确认覆盖的任务，但结束前没有完成确认闭环。先运行 node ~/.qoder/scripts/kickoff-core.cjs --compose - --binding ' + binding
        + '（stdin 传 {schema:1,context:<KICKOFF_CONTEXT>,card:{...}}），用 AskUserQuestion 确认（简单 1 问；复杂计划/文档/目标/并行 4 问），'
        + '再运行 --record（choice=proceed|adjust|cancel）落台账后收尾。允许先只读检查，但不能不出卡就结束；未确认不得写入/执行。';
    },
  },
  {
    id: 'R14-temp-artifacts-unhandled',
    needsText: false,
    // 每轮结束必须清理并反馈；本机 autoClean.enabled=true 时按推荐范围自动清理，否则弹窗确认。
    // 分享包轮次交给 R15 的"每轮必问"（或显式授权自动清理），R14 不重复要求。
    test: (t, ctx) => {
      if (ctx.scope.readOnly || ctx.scope.handoffOnly) return false;
      if (sharePackageOp(ctx)) return false;
      const entries = tempGateProbe(ctx);
      if (!entries.length) return false;
      const closed = roundScanApply(ctx) || isCleanupAsk(ctx);
      if (!closed) return true;
      return !cleanupReported(t);
    },
    reason: (ctx) => {
      const entries = tempGateProbe(ctx) || [];
      const shown = entries.slice(0, 6).map((e) => '`' + e.path + '`').join('、');
      const head = '本任务在临时目录产生了 ' + entries.length + (entries.length >= 10 ? '+ 项（只列前 10）' : ' 项') + '：' + shown + '。';
      const sinceIso = ctx.lastUserAt ? new Date(ctx.lastUserAt).toISOString() : '<本轮用户消息时间 ISO>';
      const sessionToken = String(ctx.sessionId || '').replace(/-/g, '').slice(0, 8);
      if (autoCleanEnabled()) {
        return head + '本机已授权按推荐范围自动清理：跑 `node ~/.qoder/scripts/tmp-round-scan.cjs --since "' + sinceIso
          + '" --apply --json`（只删本轮新建条目；仅修改的旧目录、已登记证据、`.keep`、分享包回滚点与受保护项保留）'
          + (sessionToken ? '；并行会话场景加 `--session ' + sessionToken + '`' : '')
          + '。复扫后必须在最终回复里**反馈删除/保留结果**；门禁会校验 JSON 的 deleted/preserve 覆盖与 failed=0。'
          + '本轮涉及分享包时不要用这条路径，交给 R15 的每轮询问（或用户明确授权的自动清理）。';
      }
      return head + '按 AGENTS.md「临时产物按用途处理」：用 AskUserQuestion 给出**本任务临时文件清理范围**——'
        + '推荐＝全部清理本任务产物（以上路径，精确删除）；备选＝仅清截图、仅清日志/脚本、全部保留（写明保留原因）。'
        + '按答复执行并复验，最终回复必须**反馈删除/保留结果**。';
    },
  },
  {
    id: 'R15-share-package-temp-scan-missing',
    needsText: false,
    // 分享包使用后默认每轮结束询问；本轮明确授权（或 autoClean.sharePackage=true）时才可自动清理，
    // 但清理完毕仍必须在最终回复反馈结果。自动清理必须带 --include-share-package。
    test: (t, ctx) => {
      if (ctx.scope.readOnly || ctx.scope.handoffOnly) return false;
      if (!sharePackageOp(ctx)) return false;
      const scanned = shareTempScanRan(ctx);
      if (shareAutoCleanAuthorized(ctx)) {
        if (!scanned || !shareRoundScanApply(ctx)) return true;
        return !cleanupReported(t);
      }
      if (!(scanned && shareCleanupAsked(ctx))) return true;
      return !cleanupReported(t);
    },
    reason: (ctx) => {
      const sinceIso = ctx.lastUserAt ? new Date(ctx.lastUserAt).toISOString() : '<本轮用户消息时间 ISO>';
      if (shareAutoCleanAuthorized(ctx)) {
        return '本轮分享包操作已获自动清理授权。跑 `node ~/.qoder/scripts/tmp-round-scan.cjs --since "' + sinceIso
          + '" --apply --include-share-package --json`（默认移入隔离区，`--no-trash` 才永久删；回滚点、已登记证据与受保护项仍保留）'
          + '，复扫后必须在最终回复里**反馈删除/保留结果**；门禁会校验 JSON 的 deleted/preserve 覆盖与 failed=0。'
          + '未获授权时不要用 `--include-share-package`，必须走 AskUserQuestion。';
      }
      return '本轮执行了分享包操作（安装/合并/发布构建）。分享包默认**每轮结束询问**：先跑 '
        + '`node ~/.qoder/scripts/tmp-round-scan.cjs --since "' + sinceIso + '" --json`（再跑 `tmp-sweeper.js --json` 看超期件），'
        + '把本轮包产物（下载 zip、解压/暂存目录、旧版本副本、日志）用 AskUserQuestion 给清理范围：'
        + '推荐＝全部清理本轮包产物；备选＝保留回滚点与已登记证据目录 / 全部保留。'
        + '按答复执行并复扫，最终回复必须**反馈删除/保留结果**。'
        + '超期清单只作参考（可能来自其他机器或包内配置，与本机不一定一致），如要清理须逐条核对本机存在性、归属与证据引用。'
        + '只有用户本轮明确授权自动清理（或配置 `autoClean.sharePackage=true`）才可跳过询问，改用带 `--include-share-package` 的自动清理（默认隔离区）。';
    },
  },
];

function main() {
  const raw = readStdin();
  let input = {};
  try {
    input = JSON.parse(raw || '{}');
  } catch (e) {
    input = {};
  }
  const event = input.hook_event_name || 'Stop';
  const scan = input.transcript_path ? scanTranscript(input.transcript_path, TAIL_BYTES) : { turnTools: [], lastUserText: '', lastAssistantText: '', lastUserId: null };
  const text = typeof input.last_assistant_message === 'string' && input.last_assistant_message
    ? input.last_assistant_message
    : scan.lastAssistantText;
  const session = String(input.session_id || 'unknown');
  diag({ at: new Date().toISOString(), event, keys: Object.keys(input).sort(), session, permissionMode: String(input.permission_mode || ''), hasText: !!text, textLen: text.length });

  const cfg = json(CONFIG);
  if (cfg.disabled) return;
  if (event !== 'Stop') return;
  // 上一轮被本门禁拦过、这一轮是"续停"：**不再无条件放行**。
  // 原来这里直接 return，等于"被拦一次之后的所有收尾全部免检"——
  // 2026-09-20 那次五格长回合就是这么停住的：R6 在 15:42 拦过，补完五格再收尾时已经免检。
  // 防死循环交给滑动窗上限（30 分钟内每规则最多拦 N 次，超限写 -SUPPRESSED 台账后放行）：
  // 它保证收敛，同时让"放行"这件事始终留痕。
  const secondStop = Boolean(input.stop_hook_active);
  if (secondStop) ledger('SECOND-STOP', session, text);
  // 拿不到可判文字时只跳过"读措辞"的规则，**不**跳过读外部状态的规则：
  // 否则 R6 恰好在本该起作用的情形（我只写一句汇报就收尾、正文里没有任何关键词）下失效。
  const noText = !text;

  const ctx = { turnTools: scan.turnTools, lastUserText: scan.lastUserText || '', lastAssistantText: text,
    cwd: input.cwd || process.cwd(), sessionId: session, taskId: input.task_id || null,
    lastUserAt: scan.lastUserAt || null, requestMessageId: input.request_message_id || scan.lastUserId || null,
    scope: taskScope(scan.lastUserText), transcriptPath: input.transcript_path || null,
    permissionMode: String(input.permission_mode || '') };

  const stateFile = path.join(STATE_DIR, session.replace(/[^A-Za-z0-9._-]/g, '_') + '.json');
  const state = json(stateFile);
  state.rules = state.rules || {};
  state.total = state.total || 0;
  // R20 的会话级三查台账：本轮观察到的查证证据累计进**本门禁已有的** per-session state，
  // 这样"上一回合查过、这一回合才下结论"也算有证据。只在新证据出现时写盘，常规回合零写入。
  const checksNow = Date.now();
  ctx.checkLedger = freshChecks(state, checksNow);
  const foundChecks = checksFromTools(ctx);
  let checksChanged = false;
  for (const k of CHECK_KEYS) {
    if (foundChecks[k] && !ctx.checkLedger[k]) { state.checks = state.checks || {}; state.checks[k] = checksNow; ctx.checkLedger[k] = true; checksChanged = true; }
  }
  if (checksChanged) {
    try {
      fs.mkdirSync(STATE_DIR, { recursive: true });
      fs.writeFileSync(stateFile, JSON.stringify(state));
    } catch (e) {}
  }

  for (const rule of RULES) {
    if (noText && rule.needsText !== false) continue;
    let hit = false;
    try {
      hit = rule.test(rule.tailOnly ? tailView(text) : text, ctx);
    } catch (e) {
      hit = false;
    }
    if (!hit) continue;
    const now = Date.now();
    state.ruleHits = state.ruleHits || {};
    state.hits = recentHits(state.hits, now);
    const ruleHits = recentHits(state.ruleHits[rule.id], now);
    if (ruleHits.length >= MAX_BLOCKS_PER_RULE || state.hits.length >= MAX_BLOCKS_PER_SESSION) {
      // 停用必须**可见**：不落一条台账，事后没人分得清"这一段没违规"和"门禁这一段在放行"
      ledger(rule.id + '-SUPPRESSED', session, text);
      return;
    }
    ledger(rule.id, session, text);
    state.ruleHits[rule.id] = ruleHits.concat([now]);
    state.hits = state.hits.concat([now]);
    // 累计计数只留作汇报与复盘，**不再**参与"是否放行"的判定
    state.rules[rule.id] = (state.rules[rule.id] || 0) + 1;
    state.total = (state.total || 0) + 1;
    state.last = rule.id;
    try {
      fs.mkdirSync(STATE_DIR, { recursive: true });
      fs.writeFileSync(stateFile, JSON.stringify(state));
    } catch (e) {}
    process.stdout.write(
      JSON.stringify({ decision: 'block', reason: `[stop-gate ${rule.id}] ` + (typeof rule.reason === 'function' ? rule.reason(ctx) : rule.reason) }) + '\n',
    );
    return;
  }
}

try {
  if (process.argv[2] === '--report') {
    report();
  } else {
    main();
  }
} catch (e) {
  if (process.argv[2] === '--report') {
    console.error('REPORT_FAILED');
    process.exit(2);
  }
  diag({ at: new Date().toISOString(), error: String(e && e.message) });
}
process.exit(0);
