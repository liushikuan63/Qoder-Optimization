/* 列表页布局量测 harness（通用版）：量「列表可视高度 / 外层面板高度 / 分页条底边 / 主容器底边 / 真实横向溢出」
 *
 * 两个入口，用途不同，别混：
 *  - probeSource(options) → **自包含**的零参 async 函数源码字符串，直接当 browser-use evaluate_script 的
 *    function 参数（路由、视口、选择器都已内联）。浏览器侧必须用它：toString() 序列化闭包会丢掉选项常量。
 *  - buildProbe(options) → Node 侧/单元测试用的同逻辑函数，签名 (rt, vw, vh)。
 * 输出 JSON 直接喂 scripts/assert-layout-collapse.cjs。
 *
 * 量测阈值、过渡残留、超时和负对照见 references/edge-gutter-layout-checklist.md。
 */

const { measureFrame, frameSource } = require('./harness-frame.cjs');

const DEFAULTS = {
  pathPrefix: '',
  mainSelector: '.app-main',
  listSelector: '.el-table',
  paneSelector: '.el-table__body-wrapper',
  paginationSelector: '.el-pagination',
  scrollSelector: '.el-table__body-wrapper .el-scrollbar__wrap',
  alertSelector: '.el-alert',
  errorToastSelector: '.el-message--error,.el-notification--error',
  emptyTextSelector: '.el-table__empty-text',
  settle: 1800,
  recheck: 700,
  loadTimeout: 9000,
  clearTransitionResidue: true,
  probeCss: '',
};

function normalize(options) {
  const o = Object.assign({}, DEFAULTS, options || {});
  if (!o.base) throw new Error('probe: base 必填');
  return o;
}

async function runLayoutProbe(o, rt, vw, vh) {
  const read = (doc, win, visible) => {
    const am = doc.querySelector(o.mainSelector);
    if (!visible(am)) return null;
    const list = doc.querySelector(o.listSelector);
    const pane = doc.querySelector(o.paneSelector);
    const pager = doc.querySelector(o.paginationSelector);
    const height = el => visible(el) ? Math.round(el.getBoundingClientRect().height) : 0;
    const rec = {
      size: vw + 'x' + vh, viewport: { width: vw, height: vh },
      listHeight: height(list), paneHeight: pane ? height(pane) : null,
      paginationBottom: height(pager) ? Math.round(pager.getBoundingClientRect().bottom) : null,
      containerBottom: Math.round(am.getBoundingClientRect().bottom),
      // A body wrapper inside a table can be shorter than the table including its header.
      paneIsAncestor: !!(list && pane?.contains(list))
    };
    const sc = doc.querySelector(o.scrollSelector);
    if (!visible(sc) || !sc.clientWidth || !sc.clientHeight) {
      rec.hOverflowUnusable = '缺少可见滚动容器 ' + o.scrollSelector;
    } else {
      const ovx = win.getComputedStyle(sc).overflowX;
      if (ovx === 'auto' || ovx === 'scroll') {
        rec.hOverflowPx = sc.scrollWidth - sc.clientWidth;
        rec.hOverflowContainer = o.scrollSelector;
      } else rec.hOverflowUnusable = o.scrollSelector + ' overflow-x=' + ovx + '（改为真实滚动容器）';
    }
    const alerts = [...doc.querySelectorAll(o.alertSelector)].filter(visible);
    rec.alertCount = alerts.length;
    rec.errorToastCount = [...doc.querySelectorAll(o.errorToastSelector)].filter(visible).length;
    if (alerts.length) {
      const messages = alerts.map(el => (el.innerText || el.getAttribute('aria-label') || '').trim());
      rec.alertHeight = alerts.reduce((max, el) => Math.max(max, height(el)), 0);
      rec.alertText = messages.join(' / ').slice(0, 60);
      rec.gateAlert = messages.every(Boolean);
    }
    const et = doc.querySelector(o.emptyTextSelector);
    if (et) rec.emptyText = (et.textContent || '').trim().slice(0, 60);
    return rec;
  };

  const { flags, first, second } = await measureFrame(o, rt, vw, vh, read);
  if (flags.timeout) return JSON.stringify(flags);
  if (!second) return JSON.stringify({ ...flags, noMain: true });
  const axes = ['listHeight', 'paneHeight', 'paginationBottom', 'containerBottom', 'hOverflowPx'];
  if (!first || axes.some(key => first[key] !== second[key] &&
      (!Number.isFinite(first[key]) || !Number.isFinite(second[key]) || Math.abs(first[key] - second[key]) > 2))) {
    flags.unstable = { first, second };
  }
  return JSON.stringify({ ...flags, ...second });
}

function buildProbe(options) {
  const o = normalize(options);
  return (rt, vw, vh) => runLayoutProbe(o, rt, vw, vh);
}

function probeSource(options) {
  const o = normalize(options);
  if (typeof o.rt !== 'string' || !o.rt.trim()) throw new Error('probeSource: 需要 rt');
  return frameSource(runLayoutProbe, o, o.rt, o.vw, o.vh);
}

module.exports = { buildProbe, probeSource, runLayoutProbe, normalize };
