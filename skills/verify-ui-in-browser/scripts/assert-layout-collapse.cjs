#!/usr/bin/env node
// 列表页布局塌陷判据（通用版）：主体列表区被压扁 / 分页条下方死白 / 分页条贴底 / 窄屏横向溢出超同类基线 / 错误态不可解释。
// 消费 harness-layout-probe.cjs 产出的量测 JSON。阈值全部可用参数覆盖；横向溢出必须来自**真实滚动容器**
// （组件库里 overflow-x:hidden 的外层恒为 0，量它＝假绿）。
// usage: assert-layout-collapse.cjs <measure.json> [--min-list 200] [--gap-min 8] [--gap-max 20] [--dead-max 40]
//        [--wide-px 1300] [--overflow-wide 0] [--overflow-narrow 200] [--max-alert 90] [--no-gate-check]
const { readLayoutInput, validViewport, finiteMetric, isRecord } = require('./measurement-contract.cjs');
const { file, measure, limits } = readLayoutInput({
  'min-list': 200, 'gap-min': 8, 'gap-max': 20, 'dead-max': 40, 'wide-px': 1300,
  'overflow-wide': 0, 'overflow-narrow': 200, 'max-alert': 90, 'no-gate-check': false
});
const { 'min-list': MIN_LIST, 'gap-min': GAP_MIN, 'gap-max': GAP_MAX, 'dead-max': DEAD_MAX } = limits;
if (GAP_MIN > GAP_MAX) {
  console.error('INPUT_ERROR --gap-min must be <= --gap-max');
  process.exit(2);
}
const arr = Array.isArray(measure) ? measure : [measure];
if (!arr.length || !arr.every(isRecord)) {
  console.error('FAIL: expected at least one layout sample and no empty records');
  process.exit(1);
}

const R = { checks: [], fail: 0 };
const chk = (name, ok, detail) => { R.checks.push({ name, ok, detail }); if (!ok) R.fail++; };

for (const m of arr) {
  const vp = m.viewport || {};
  const label = `${m.size || (vp.width + 'x' + vp.height)}${m.build ? '#' + m.build : ''}${m.rt ? '@' + m.rt : ''}`;
  if (m.timeout || m.noMain) {
    // 超时/缺主容器＝没有可信读数，判红而不是让下面的阈值各报一次「null 不达标」
    chk(`${label} pageLoadedMeasured`, false, m.timeout
      ? 'iframe 加载超时（dev 冷编译或慢接口）→ 无有效读数，预热后重测'
      : '未找到主容器 → 无有效读数');
    continue;
  }
  if (m.transitionStuck || m.transitionResidue) {
    chk(`${label} transitionSettled`, false, m.transitionStuck
      ? `清理后仍有 ${m.transitionStuck} 个过渡类残留（rAF 被节流）→ 高度/底边量的是过渡态，不是终态`
      : `残留 ${m.transitionResidue} 个过渡类且本轮未启用清理 → 高度/底边读数不可信`);
    continue;
  }
  if (!validViewport(vp) || m.unstable) {
    chk(`${label} measurementStable`, false, m.unstable ? JSON.stringify(m.unstable) : '视口宽高缺失或无效');
    continue;
  }
  chk(`${label} transitionSettled`, true, m.residueCleared
    ? `已清理 ${m.residueCleared} 个过渡类残留（host=${m.hostVisibility || '?'}）`
    : `无过渡类残留（host=${m.hostVisibility || '?'}）`);
  const list = m.listHeight ?? m.tableHeight, pane = m.paneHeight ?? m.panelHeight;
  const pagBottom = m.paginationBottom ?? m.pagerBottom, boxBottom = m.containerBottom ?? m.pageFillBottom;
  chk(`${label} listHeight>=${MIN_LIST}`, finiteMetric(list, 1) && list >= MIN_LIST, `listHeight=${list}`);
  if (m.paneIsAncestor) {
    chk(`${label} paneHeight>=listHeight`, finiteMetric(pane, 1) && finiteMetric(list, 1) && pane >= list,
      `pane=${pane} list=${list}（pane 是 list 的祖先→面板不该比表格矮，否则表格被裁）`);
  } else {
    chk(`${label} paneHeight>=${MIN_LIST}`, pane == null || (finiteMetric(pane, 1) && pane >= MIN_LIST),
      `pane=${pane}（paneSelector 不是 listSelector 的祖先，只能按下限判塌陷；要判裁切请指向外层面板）`);
  }
  const gap = finiteMetric(boxBottom, 1) && finiteMetric(pagBottom, 1) ? boxBottom - pagBottom : null;
  chk(`${label} paginationGutter ${GAP_MIN}..${GAP_MAX}`, gap != null && gap >= GAP_MIN && gap <= GAP_MAX,
    `gap=${gap} pag=${pagBottom} container=${boxBottom}（贴底＝${gap === 0 ? '贴边缺陷' : '见阈值'}，过大＝死白）`);
  chk(`${label} deadSpaceVsViewport<=${DEAD_MAX}`, finiteMetric(pagBottom, 1) && Math.abs(vp.height - pagBottom) <= DEAD_MAX,
    `dead=${finiteMetric(pagBottom, 1) ? vp.height - pagBottom : 'n/a'}`);
  const lim = vp.width >= limits['wide-px'] ? limits['overflow-wide'] : limits['overflow-narrow'];
  chk(`${label} hOverflowPx<=${lim}`, !m.hOverflowUnusable && finiteMetric(m.hOverflowPx) && m.hOverflowPx <= lim,
    m.hOverflowUnusable || `hOverflow=${m.hOverflowPx} container=${m.hOverflowContainer || '未标注（须为真实滚动容器）'}`);
  if (!limits['no-gate-check']) {
    const { alertCount = 0, errorToastCount = 0 } = m;
    const validCounts = [alertCount, errorToastCount].every(n => Number.isSafeInteger(n) && n >= 0);
    const explained = m.gateAlert === true || m.emptyTextSaysGate === true || m.errorExplained === true;
    // 判据语义（本轮实跑纠正）：只在「界面确有错误态信号」时要求可解释；真实空集显示空表是正确的
    chk(`${label} errorStateExplained`, validCounts && (alertCount + errorToastCount === 0 || explained),
      `alert=${m.alertCount} errorToast=${m.errorToastCount} explained=${explained} emptyText=${JSON.stringify(m.emptyText || '')}（有错误信号却不解释＝假绿；空表无信号不是缺陷）`);
    const alertMax = limits['max-alert'];
    chk(`${label} alertCompact<=${alertMax}`, m.alertHeight == null || (finiteMetric(m.alertHeight) && m.alertHeight <= alertMax), `alertHeight=${m.alertHeight}`);
  }
}

for (const c of R.checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}  (${c.detail})`);
const injected = arr.filter((m) => m.probeCssApplied).length;
if (injected) console.log(`!! ${injected} 条记录带 probeCssApplied（注入过的负对照轮）——这一轮的 PASS 不能作为交付证据`);
console.log(`\n${R.fail ? 'FAIL' : 'PASS'} ${R.checks.length - R.fail}/${R.checks.length} checks, ${arr.length} sample(s) -> ${file}`);
process.exit(R.fail ? 1 : 0);
