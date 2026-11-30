# 原生 Node fetch 的只读正文核验

仅在调用者已经确认 URL 是本轮获准的公开官方文档时使用；示例不是公开性或访问授权的判定器。无认证头、无 Cookie、无写盘，TLS 使用宿主默认验证。内存执行环境不可用时不自行创建临时脚本。

`needle` 是从独立定位结果得到的标题或正文片段，不从响应自身倒推。HTML 裁剪不执行脚本，也不保证复杂页面的完整语义；判别物缺失须返回失败。

```js
async function readPublicDocument(url, needle) {
  const target = new URL(url);
  if (target.protocol !== 'https:' || target.username || target.password) throw new Error('INVALID_PUBLIC_URL');
  if (typeof needle !== 'string' || !needle.trim()) throw new Error('MISSING_EXPECTED_CONTENT');
  const response = await fetch(target, {
    redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(25000),
  });
  if (response.status === 401 || response.status === 403) throw new Error('AUTH_REQUIRED');
  if (response.status >= 300 && response.status < 400) throw new Error('REDIRECT_RECHECK_REQUIRED');
  if (response.status !== 200) throw new Error('HTTP_' + response.status);
  const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!['text/html', 'text/plain'].includes(contentType)) throw new Error('UNEXPECTED_CONTENT_TYPE');
  if (!response.body) throw new Error('EMPTY_BODY');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    bytes += part.value.byteLength;
    if (bytes > 2 * 1024 * 1024) {
      await reader.cancel();
      throw new Error('BODY_TOO_LARGE');
    }
    text += decoder.decode(part.value, { stream: true });
  }
  text += decoder.decode();
  if (!text.trim()) throw new Error('EMPTY_BODY');
  if (contentType === 'text/html') {
    text = text.replace(/<(script|style|nav|header|footer)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&');
  }
  text = text.replace(/\s+/g, ' ').trim();
  const index = text.toLowerCase().indexOf(needle.toLowerCase());
  if (index < 0) throw new Error('BODY_MISMATCH');
  const start = Math.max(0, index - 120);
  return {
    url: target.origin + target.pathname, status: response.status, contentType, bytes,
    excerpt: text.slice(start, start + 1500), fetchedAt: new Date().toISOString(),
  };
}
```

在支持已授权 Node 内存执行的工具中调用 `await readPublicDocument(confirmedUrl, expectedText)`；只输出返回对象，不打印整页。URL 参数不写入输出。拒绝结果不得通过删掉正文断言、改预期、放宽认证或关闭 TLS 来变绿。
