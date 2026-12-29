'use strict';

// Keep the browser entry point self-contained. Browser bridges serialize code,
// not Node's module closure, so embed both functions and JSON-encoded arguments.
function frameSource(runProbe, options, ...args) {
  if (![options.vw, options.vh].every(size => Number.isFinite(size) && size >= 1)) {
    throw new Error('probeSource: 需要有效视口宽高 vw、vh');
  }
  return `async () => {
    const measureFrame = ${measureFrame};
    return (${runProbe})(...${JSON.stringify([options, ...args])});
  }`;
}

async function measureFrame(o, rt, vw, vh, read) {
  if (![vw, vh].every(size => Number.isFinite(size) && size >= 1)) throw new Error('probe: 视口无效');
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;left:0;top:0;border:0;z-index:-1;opacity:0;pointer-events:none';
  frame.style.width = vw + 'px';
  frame.style.height = vh + 'px';
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const visible = el => {
    if (!el) return false;
    if (el.checkVisibility) return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    const style = el.ownerDocument.defaultView.getComputedStyle(el);
    return el.getClientRects().length > 0 && style.visibility === 'visible' && Number(style.opacity) > 0;
  };

  // In a background tab, throttled animation frames can leave Vue transitions
  // on the route root indefinitely. Record which classes were removed.
  const residue = doc => {
    const hits = [];
    for (const el of doc.querySelectorAll('[class]')) {
      const names = [...el.classList].filter(name => /-(?:enter|leave)(?:-from|-to|-active)?$/.test(name));
      if (names.length) hits.push({ el, names });
    }
    return hits;
  };
  const clear = doc => residue(doc).map(({ el, names }) => {
    el.classList.remove(...names);
    return el.tagName.toLowerCase() + ':' + names.join('+');
  });
  const inject = (doc, css) => {
    const style = doc.createElement('style');
    style.textContent = css;
    (doc.head || doc.documentElement).appendChild(style);
  };

  let finished = false;
  let timer;
  const collect = async () => {
    const doc = frame.contentDocument, win = frame.contentWindow;
    if (!doc) throw new Error('probe: 需要同源 iframe');
    if (o.readySelector) {
      for (let i = 0; i < 12 && !finished; i++) {
        if (doc.querySelector(o.mainSelector) && doc.querySelector(o.readySelector)) break;
        await wait(250);
      }
    }
    if (finished) return;
    const flags = { rt, hostVisibility: doc.visibilityState, residueCleared: 0 };
    if (o.probeCss) {
      inject(doc, o.probeCss);
      flags.probeCssApplied = true;
    }
    if (o.clearTransitionResidue) {
      inject(doc, '*,*::before,*::after{transition:none!important;animation:none!important}');
      const names = clear(doc);
      await wait(120);
      if (finished) return;
      names.push(...clear(doc));
      flags.residueCleared = names.length;
      if (names.length) flags.residueSample = names.slice(0, 3);
    }
    await wait(o.settle);
    if (finished) return;
    const first = read(doc, win, visible);
    await wait(o.recheck);
    if (finished) return;
    const second = read(doc, win, visible);
    const remaining = residue(doc).length;
    if (remaining) flags[o.clearTransitionResidue ? 'transitionStuck' : 'transitionResidue'] = remaining;
    return { flags, first, second };
  };

  // Each route owns one iframe. The deadline covers loading and both reads;
  // late onload callbacks cannot rewrite a timeout or a subsequent route.
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => resolve({ flags: { rt, timeout: true, loadTimeoutMs: o.loadTimeout } }), o.loadTimeout);
      frame.onload = () => {
        frame.onload = null;
        collect().then(resolve, reject);
      };
      frame.src = o.base.replace(/\/$/, '') + o.pathPrefix + rt;
      document.body.appendChild(frame);
    });
  } finally {
    finished = true;
    clearTimeout(timer);
    frame.onload = null;
    frame.remove();
  }
}

module.exports = { frameSource, measureFrame };
