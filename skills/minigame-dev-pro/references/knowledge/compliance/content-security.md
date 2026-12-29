---
title: 内容安全与敏感词（L3）
last_updated: 2026-09-03
last_verified: 2026-09-03
verify_cycle: 30d
next_verify: 2026-10-03
primary_source: 微信小游戏与抖音小游戏服务端内容安全接口文档
platform: national
---

# 内容安全与敏感词（L3）

> 根据业务是否允许自定义昵称、头像、聊天、评论、图片或音频等内容，确定审核对象和展示前的处理流程。

## 一、本地词库预检

`references/data/sensitive-words.json` 将示例词分为政治、色情、暴力、宗教、民族、地域歧视、赌博七类。项目可用 `scripts/sensitive-word-scan.mjs` 辅助预检，定期更新例词并结合语境复核命中项。线上内容审核另查目标平台与类目要求。

## 二、小游戏服务端接口

- **微信（SP-017）**：文本用 `gameMsgSecCheck`，图片用 `gamesecurity.mediaCheck`。异步校验图片或音频可使用 `mediaCheckAsync`。按接口分别核对权限、媒体类型和结果字段。[文本](https://developers.weixin.qq.com/minigame/dev/api-backend/wxa-sec-check/api_gamemsgseccheck.html) · [图片](https://developers.weixin.qq.com/minigame/dev/api-backend/wxa-sec-check/api_gamesecurity.mediacheck.html) · [异步多媒体](https://developers.weixin.qq.com/minigame/dev/api-backend/wxa-sec-check/api_mediacheckasync.html)
- **抖音（SP-018）**：文本用 `POST /api/v2/tags/text/antidirt`，图片用 `POST /api/v2/tags/image`。按文档分别核对请求格式和返回标签。[文本](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/server/content-safety/content-safety-check) · [图片](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/server/content-safety/image-detection)

## 三、审核和发布

1. 由服务端调用选定接口，按最小必要原则处理用户信息。为每次内容修改生成独立版本号，记录审核任务与版本的关联。
2. 审核中、请求失败、回调缺失或风险待定时保留待审状态。收到可验证的放行结论后再展示对应版本，忽略重复、过期及其他版本的结果。保留复核和申诉路径。
3. 对接测试覆盖正常、驳回、超时、任务重复和修改后旧结果迟到。`scripts/compliance-scan.mjs` 的 RULE-013 用于查找静态线索，另存脱敏的服务端接入与运行证据。

## 四、地图素材

涉及公开地图时，先核对地图类型、来源、授权和图式，按 [地图内容与版权检查](copyright-ip.md) 人工复核最终展示。
