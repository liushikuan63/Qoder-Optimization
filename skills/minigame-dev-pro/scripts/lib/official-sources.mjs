// 事实注册表和文档探活共用来源，限定为公开 HTTPS 标准端口。
const hosts = new Set([
  'developers.weixin.qq.com', 'developer.open-douyin.com', 'microapp.bytedance.com',
  'partner.open-douyin.com', 'www.nppa.gov.cn', 'www.cac.gov.cn', 'www.samr.gov.cn',
  'mapservice.bnimd.cn', 'q.qq.com', 'open.kuaishou.com', 'opendocs.alipay.com',
  'smartprogram.baidu.com', 'open.taobao.com', 'quickapp.cn', 'www.gov.cn', 'gk.mnr.gov.cn',
]);

export function isOfficialSource(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port && hosts.has(u.hostname);
  } catch {
    return false;
  }
}
