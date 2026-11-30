# Qoder Desktop 的归档与压缩验收

## 入口与边界

先按用户记忆 `reference-context-continuity-archive` 定位本机 `continuity.cjs`、档案目录与历史报告，再以绝对路径核对现场。没有该工具时只报告依赖未验证，不安装、不改接线。

本机工具必须显式绑定工作区、真实会话 ID 与任务 ID；未启用时不应采集或回注。技能调用本身不授权 `enable`。共享接续件只取与本任务/会话匹配的行级 `[continuity:begin ...]` / `[continuity:end]` 块，内联说明不算边界。

## 当前命令契约

以下只用于已获准的隔离测试；程序路径、存储目录、工作区和会话 ID 均来自本轮核验，不照搬历史值。

```text
node "<已核验的 continuity.cjs>" enable --store "<隔离档案目录>" --cwd "<隔离工作区>" --session "<真实测试会话ID>" --task "<获准任务ID>"
node "<已核验的 continuity.cjs>" capture --store "<隔离档案目录>" --cwd "<隔离工作区>" --session "<真实测试会话ID>" --transcript "<该会话JSONL>"
node "<已核验的 continuity.cjs>" search --store "<隔离档案目录>" --cwd "<隔离工作区>" --session "<真实测试会话ID>" --query "<判别词>"
node "<已核验的 continuity.cjs>" disable --store "<隔离档案目录>" --cwd "<隔离工作区>" --session "<真实测试会话ID>"
```

`search` 有匹配退出 0，无匹配退出 3；错误参数与损坏输入不能伪装成查到证据。历史接续件检索需显式 `--history`，默认不把已被替代的版本当当前状态。

## 字段与事件核对

- 真实 Desktop 输入中的 `humanInput` 可为对象，而不只是测试辅助函数使用的布尔值；结合 `origin.kind` 与作用域判断，不能仅凭对象存在就接纳工具来源。
- 按实际消息身份去重；原生压缩可能前插摘要并改变 JSONL 偏移。旧记录保留，但来源指纹变化须标注。
- 核对 `PreCompact` 采集回执、`PostCompact` 恢复信号、`SessionStart` 的 `source=compact` 或随后提示的真实回注记录。事件名以当前客户端与接线为准，不假定每个事件都直接支持注入。
- `contextChars>0` 或发送端写日志不证明模型收到内容；还须在接收端 transcript 找到实际注入块，并核对事件时间、会话与源码 SHA-256。
- “压缩上下文”按钮可能因上下文过短禁用。仅在明确批准的隔离会话加载有界无敏感素材，再由获准操作者操作；不修改百分比阈值或状态库。

## 隔离回归与真实压缩

先审读 `continuity.test.cjs` 的全部写入位置，再运行它；只设置 `HOME` / `TEMP` 并不排除脚本内硬编码的临时根。测试必须只写获准隔离目录，不读写现役采集状态。

回归覆盖来源对象、跨任务/会话、共享队列边界、超长行、未完成 UTF-8 行、前插摘要去重、脱敏幂等、污染拒绝和额度耗尽后的历史恢复。模拟 hook 回归不等于点击客户端原生压缩。

历史 `real-compaction-verification.json` 可提供真实事件及探针线索，但必须核对原始接收记录。先前验收通过不代表本轮又做了压缩；报告需注明日期、会话、程序版本与证据类型。

探针只问判别物所在字段，不在问题里给出值。档案 ID 若同时存在于原生摘要或其他保留材料中，就失去排除假绿的作用；答对普通测试事实仍不足以证明回注。
