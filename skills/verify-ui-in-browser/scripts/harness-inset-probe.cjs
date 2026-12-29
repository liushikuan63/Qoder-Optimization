/* 四向内缩量测 harness（通用版；由真实前端验收实测校准而来，不是凭空调）
 *
 * 两个入口，用途不同，别混：
 *  - probeSource(options) → 一段**自包含**的 async 函数源码字符串，直接当 browser-use evaluate_script 的
 *    function 参数（或 page.evaluate）。浏览器侧必须用它：Function.prototype.toString() 拿不到闭包里的
 *    选项常量，把 buildProbe 的返回值序列化进浏览器会得到一份引用未定义变量的废码。
 *  - buildProbe(options) → Node 侧/单元测试用的同逻辑函数（签名同样 (vw, vh)）。
 * 负对照：`options.probeCss` 传一段 CSS，harness 把它注入被测 iframe（记录 `probeCssApplied`），用来证明
 * 同一条判据在样式被改坏时确实变红；带该标记的量测件**不得**当交付证据（判据脚本会在摘要里点名）。
 * 每批路由数按「settle+recheck+最坏 loadTimeout」预算，别超单次浏览器调用的墙钟上限（browser-use 约 15s）：
 *  warmed 页面每路由 ≈2.5s 可 3–4 个；冷编译 dev server 每批 1–2 个。输出 JSON 直接喂 scripts/assert-edge-gutter.cjs。
 *
 * 量测阈值、过渡残留、超时和负对照见 references/edge-gutter-layout-checklist.md。
 */

const { measureFrame, frameSource } = require('./harness-frame.cjs');

const DEFAULTS = {
  pathPrefix: '',
  mainSelector: '.app-main',
  excludeSelector: '.el-table,.el-menu,.el-scrollbar__bar,.el-drawer,.el-dialog,.el-popper',
  blockSelector: '.el-card,.el-alert,.el-tabs,.filter-form',
  readySelector: '.el-table__row,.el-card,.el-form-item,.el-descriptions__label',
  settle: 1800,
  recheck: 700,
  loadTimeout: 9000,
  clearTransitionResidue: true,
  probeCss: '',
  blockInset: 1,
  routes: [],
};

function normalize(options) {
  const o = Object.assign({}, DEFAULTS, options || {});
  if (!o.base) throw new Error('probe: base 必填');
  if (!Array.isArray(o.routes) || !o.routes.length || o.routes.some(rt => typeof rt !== 'string' || !rt.trim())) {
    throw new Error('probe: routes 需要非空路由数组');
  }
  if (!Number.isFinite(o.blockInset) || o.blockInset < 0) throw new Error('probe: blockInset 需要非负有限数值');
  return o;
}

async function runInsetProbe(o, vw, vh) {
  const blockInset = o.blockInset ?? 1;
  const measure = (doc, win, visible) => {
    const am = doc.querySelector(o.mainSelector);
    if (!visible(am)) return null;
    const ab = am.getBoundingClientRect();
    const res = { blockInset, tn: 0, tx: { L: null, R: null, T: null, B: null }, wl: '', wr: '', bn: 0, bx: { L: null, R: null }, bh: [] };
    const w = doc.createTreeWalker(am, 4);
    let n;
    while ((n = w.nextNode())) {
      const e = n.parentElement;
      if (!n.textContent.trim() || !visible(e) || e.closest(o.excludeSelector)) continue;
      const rg = doc.createRange();
      rg.selectNodeContents(n);
      for (const b of Array.from(rg.getClientRects())) {
        if (b.width < 2 || b.height < 2) continue;
        if (b.left < ab.left - 1 || b.right > ab.right + 1 || b.top < ab.top - 1 || b.bottom > ab.bottom + 1) continue;
        res.tn++;
        const L = Math.round((b.left - ab.left) * 10) / 10, R = Math.round((ab.right - b.right) * 10) / 10;
        const T = Math.round((b.top - ab.top) * 10) / 10, B = Math.round((ab.bottom - b.bottom) * 10) / 10;
        if (res.tx.L === null || L < res.tx.L) { res.tx.L = L; res.wl = (e.textContent || '').trim().slice(0, 18); }
        if (res.tx.R === null || R < res.tx.R) { res.tx.R = R; res.wr = (e.textContent || '').trim().slice(0, 18); }
        if (res.tx.T === null || T < res.tx.T) res.tx.T = T;
        if (res.tx.B === null || B < res.tx.B) res.tx.B = B;
      }
    }
    for (const el of Array.from(am.querySelectorAll(o.blockSelector))) {
      if (!visible(el)) continue;
      const cs = win.getComputedStyle(el);
      if (parseFloat(cs.paddingLeft) >= 12 || parseFloat(cs.paddingRight) >= 12) continue; // 靠 padding 内缩的块不算贴边
      const b = el.getBoundingClientRect();
      if (b.width < 40 || b.height <= 0 || b.bottom < ab.top || b.top > ab.bottom) continue;
      if (b.left < ab.left - 1 || b.right > ab.right + 1) continue; // 超出容器的块由溢出判据检查
      res.bn++;
      const L = Math.round(b.left - ab.left), R = Math.round(ab.right - b.right);
      res.bx.L = res.bx.L === null ? L : Math.min(res.bx.L, L);
      res.bx.R = res.bx.R === null ? R : Math.min(res.bx.R, R);
      if (L <= blockInset) res.bh.push((el.className || '').split(' ')[0] + ' L' + L);
      else if (R <= blockInset) res.bh.push((el.className || '').split(' ')[0] + ' R' + R);
    }
    return res;
  };

  const routes = [];
  for (const rt of o.routes) {
    const { first, second, flags } = await measureFrame(o, rt, vw, vh, measure);
    const rec = { ...flags, ...second };
    if (!flags.timeout) {
      if (!second) rec.noAppMain = true;
      else if (!first || first.tn !== second.tn || first.bn !== second.bn || first.bh.length !== second.bh.length ||
          ['L', 'R', 'T', 'B'].some(key => Math.abs(first.tx[key] - second.tx[key]) > 2) ||
          ['L', 'R'].some(key => Math.abs(first.bx[key] - second.bx[key]) > 2)) {
        rec.unstable = { first: first?.tx, second: second.tx, bh1: first?.bh, bh2: second.bh };
      }
    }
    routes.push(rec);
  }
  return JSON.stringify({ viewport: vw + 'x' + vh, routes });
}

function buildProbe(options) {
  const o = normalize(options);
  return (vw, vh) => runInsetProbe(o, vw, vh);
}

function probeSource(options) {
  const o = normalize(options);
  return frameSource(runInsetProbe, o, o.vw, o.vh);
}

module.exports = { buildProbe, probeSource, runInsetProbe, normalize };
