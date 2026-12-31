# 索引维护与分层路由回归

在绑定客户端根目录操作，分层遵循 AGENTS。`build-skills-index.cjs` 扫描两层 SKILL.md，索引与检索共用扫描，多词匹配也共用。`/skill-load` 与 `/pkg-find` 的询问、安装更新和汇报见[路由命令](route-commands.md)。

- 安装、单项安装或迁移在同一事务更新 `skills-index.json`（name / tier / path / description）和 `SKILLS.md`（每行含层级、触发词/描述和相对路径），失败回滚并保留并发编辑。根目录按客户端选 `~/.qoder` 或 `~/.qoder-cn`。
- 手动改动后显式重建。`node ./scripts/build-skills-index.cjs --check` 过期报 `CATALOG_STALE`、退出 1，重建后退出 0。查询只读现场。
- `pkg-catalog.cjs` 显示可安装（未发现）、可更新（内容不同）、已安装（一致）。用 `pkg-catalog.cjs drift` 批查差异，按能力闭环筛选后再询问。插件/MCP 另由平台验证装载。

## 分层路由隔离回归

在完整版源码根目录用同一夹具测原版与修订版，记录输入、返回、退出码及写入差异。隔离 `HOME`、`USERPROFILE`、`TEMP`、`TMP`、`TMPDIR` 与包目录覆盖变量，禁读写本机配置。

1. `node ./scripts/skill-load.test.js` 检查目录生成、缺失或过期索引下的现场查询，前后路径集与文件哈希相等。
2. 同词干异描述须匹配全部词，包内搜索与 fallback 一致。无关输入退出 3 且无目标，跨层同名退出 2，禁静默选择或覆盖索引。
3. 分辨已存在脚本、未装候选、未核验插件/MCP、失效登记和损坏目录，只给预演入口。
4. `node ./scripts/global-config-smoke.test.js` 验证检查器缺失、非零退出或超时均判红。仅明确不适用时可跳过，单列跳过数。
