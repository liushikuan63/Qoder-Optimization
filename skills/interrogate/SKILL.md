---
name: interrogate
description: 对抗式评审 diff 或设计：按正确性/安全/性能/复现视角派只读子代理，每条结论必须用命令与输出证明，未验证的丢弃；只报告不修复。触发词：对抗评审、找盲点、撕一下、review this diff。不用于 OCR CLI 委托（用 open-code-review-delegate）或功能验收（用 verify-before-claim）。
metadata:
  source: adapted from cursor/plugins pstack (MIT)
---

# Interrogate —— 用证据把改动撕开

对抗评审。对手尝试破坏一个改动或设计；**只有被一次真实运行证明的结论才保留**。只报告，不修复。

## 边界

- 不用于：OCR CLI 委托评审（用 `open-code-review-delegate`）；功能/部署验收（用 `verify-before-claim`）；注释去留（用 `comment-review`）。
- 不声称多模型。默认只读子代理；需要写复现脚本时放 `D:/tmp/<session>/`。需要 worktree 写隔离时，按本机并行规则另行取得写并行 opt-in。
- 不改被测代码；不改仓库文件（一次性复现脚本与夹具除外，且必须在汇报里列出）。

## 输入

- 范围：用户点名的文件/PR/分支；未点名时用当前分支相对 merge base 的 diff，包含工作区改动：
  `git merge-base HEAD origin/main` → `git diff <base>...HEAD` 加 `git diff`。
- 意图：从用户消息、提交、PR 描述复述「这次改动要让什么成立」。意图不清先问，不猜。

## 步骤

1. **定范围与意图**：列文件清单与意图一句话；大改动按文件分批。
2. **派对手（2–4 个，只读）**：每个视角一个子代理——正确性、安全、性能、复现。给每个对手同一份范围、意图与下面的 brief：

   > 尝试破坏这个改动。每条发现必须用一次真实运行证明：失败测试、复现脚本，或显示错误行为的命令输出。给标题、完整命令、实际输出，以及意图要求的输出。没跑过的不要报；风格、命名、结构问题不要报。允许「没有发现」。

3. **复核**：自己重跑每条命令；输出显示失败且确实违背意图才保留；其余丢弃；同一根因合并。
4. **输出**：
   - Intent：意图复述
   - Findings：每条含 命令 / 实际输出 / 如何违背意图 / 哪些对手发现
   - Dropped：每个对手丢弃数与原因
   - 无发现时写 `no verified findings`

## 判据

- 每条 finding 都能被第三方按命令复跑；
- 没跑过的结论一律不出现；
- 不把「看起来危险」当发现。
