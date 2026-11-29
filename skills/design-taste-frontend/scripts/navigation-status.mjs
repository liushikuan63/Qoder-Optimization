// A screenshot or performance report is only useful when it belongs to the
// final main document, rather than a Chrome error page or an HTTP error body.
export function createMainDocumentGuard({ send, subscribe, sessionId, timeoutMs = 20000 }) {
  let mainFrameId = null;
  const responses = new Map();
  const failures = new Map();
  const requestLoaders = new Map();
  const internalBlankLoaders = new Set();

  subscribe(message => {
    if (message.sessionId !== sessionId) return;
    const p = message.params || {};
    if (message.method === 'Network.requestWillBeSent' && p.type === 'Document' && p.frameId === mainFrameId && p.loaderId) {
      requestLoaders.set(p.requestId, p.loaderId);
    } else if (message.method === 'Network.responseReceived' && p.type === 'Document' && p.frameId === mainFrameId && p.loaderId) {
      responses.set(p.loaderId, {
        status: Number(p.response.status),
        url: p.response.url || p.documentURL || '',
        statusText: p.response.statusText || '',
      });
    } else if (message.method === 'Network.loadingFailed') {
      const loaderId = requestLoaders.get(p.requestId);
      if (loaderId) failures.set(loaderId, p.errorText || 'document request failed');
    }
  });

  async function frame() {
    const result = await send('Page.getFrameTree');
    const current = result?.frameTree?.frame;
    if (!current?.id) throw new Error('could not read the main frame after navigation');
    if (mainFrameId && current.id !== mainFrameId) throw new Error('main frame changed during capture');
    mainFrameId ||= current.id;
    return current;
  }

  async function responseFor(loaderId, url) {
    if (!loaderId) throw new Error(`navigation to ${url} did not create a document loader`);
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      if (failures.has(loaderId)) throw new Error(`navigation to ${url} failed: ${failures.get(loaderId)}`);
      const response = responses.get(loaderId);
      if (response) {
        if (!(response.status === 304 || (response.status >= 200 && response.status < 300))) {
          throw new Error(`navigation to ${response.url || url} returned HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`);
        }
        return response;
      }
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error(`navigation to ${url} did not receive a main-document response within ${timeoutMs} ms`);
  }

  return {
    async enable() {
      await send('Network.enable');
      await frame();
    },
    async navigate(url) {
      const result = await send('Page.navigate', { url });
      if (result?.errorText) throw new Error(`navigation to ${url} failed: ${result.errorText}`);
      const current = await frame();
      const loaderId = result?.loaderId || current.loaderId;
      await responseFor(loaderId, url);
      return this.assertCurrent();
    },
    async navigateAboutBlank() {
      const url = 'about:blank';
      const result = await send('Page.navigate', { url });
      if (result?.errorText) throw new Error(`navigation to ${url} failed: ${result.errorText}`);
      const until = Date.now() + timeoutMs;
      while (Date.now() < until) {
        const current = await frame();
        if (current.url === url && current.loaderId && (!result?.loaderId || current.loaderId === result.loaderId)) {
          internalBlankLoaders.add(current.loaderId);
          return { frameId: current.id, loaderId: current.loaderId, url, status: null };
        }
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      throw new Error(`navigation to ${url} did not commit within ${timeoutMs} ms`);
    },
    async assertCurrent() {
      const current = await frame();
      if (current.url.startsWith('chrome-error://')) throw new Error(`navigation failed: Chrome displayed ${current.url}`);
      if (internalBlankLoaders.has(current.loaderId)) {
        return { frameId: current.id, loaderId: current.loaderId, url: current.url, status: null };
      }
      const response = await responseFor(current.loaderId, current.url);
      return { frameId: current.id, loaderId: current.loaderId, url: current.url, status: response.status };
    },
    async assertUnchanged(previous) {
      const current = await this.assertCurrent();
      if (current.frameId !== previous.frameId || current.loaderId !== previous.loaderId) {
        throw new Error(`main document changed during capture (${previous.url} → ${current.url})`);
      }
      return current;
    },
  };
}
