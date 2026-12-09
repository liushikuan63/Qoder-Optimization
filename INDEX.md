# Qoder-Optimization - 0.3.8

## 分享包索引（按需加装）

共 376 条（全部为 `shipped`，可直接安装）：skill=158 / script=201 / command=14 / agent=3

- 状态：`shipped` 随包可直接装；`external` 只给官方安装方式；`template` 给合并说明。`external` / `template` 仅在收录非随包条目时出现，当前计数为 0。
- 检索结果会标「本地未发现 / 与包内一致 / 内容与包内不同」；出现 `NEXT_ACTION` 时必须先询问用户是否安装/更新，未获明确选择不得写盘。
- 机器可读版：`catalog.json`。文件存在不代表已安装或已装载。
- `design-taste-frontend` 的规则与脚本随核心包提供；`assets/` 由同版本可选 `*-design-assets.zip` 提供，补装步骤见 `README-安装说明.md`。v0.2.8 及以前的已发布包未拆分素材。

```bash
node scripts/pkg-catalog.cjs register <分享包目录>
node scripts/pkg-catalog.cjs search "<关键词>"
node scripts/pkg-catalog.cjs install <id>
node scripts/pkg-catalog.cjs install <id> --apply
node scripts/pkg-catalog.cjs drift
```
