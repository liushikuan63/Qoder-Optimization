# 项目约定的本地接口与边界

在当前客户端核对脚本、授权与依赖。规则版随工作流提供入口，完整版用 `pkg-catalog.cjs install script:convention-session.cjs` 预演，确认后加 `--apply`。两版在安装目录的 `scripts/convention-runtime` 按锁文件执行 `npm ci --ignore-scripts`，禁止复制 `node_modules`、自动联网安装或启用。

## 约定与授权

[convention-core.cjs](../../../scripts/convention-core.cjs) 的 `resolve(request, authority)` 接收 `schema: 1`、绝对 `projectRoot`、`taskId`、`sessionId`、`mode`、`snapshotMode`、`files`、`applicability` 与 `rules`。工作树和索引按项目相对路径、原始字节 SHA-256 固定来源，包含 BOM。规则仅声明维度、范围、值与检查 ID，禁执行内嵌命令。

获准宿主提供 `authority`，核实真实来源与批准，绑定任务、会话、工作树和范围。仓库声明及示例不能授权。读取 `decisions`、`requiredCheckIds`、`ready`、`packageDigest`，`ready: false` 时补证或澄清。

## [convention-session.cjs](../../../scripts/convention-session.cjs)

1. `prepare(bundle, {requestMessageId, checks})` 每项给 `id`、`phase`、`level`、`input` 和独立 `expectationRef`。
2. `questions()` 生成范围和验证方式的原生问题。`select()` 绑定本轮真实问答快照及宿主授权解析器，`run()` 执行选中检查。
3. `auditReceipt()` 只读核对内容与环境。命令的真实路径、字节、声明的 `inputs` 即使未列入业务文件，变化也使旧回执失效。

国际化须提供 `sourceRoots` 与 `catalog`（语言、默认语言、命名空间、资源路径），覆盖全部约定绑定文件。按词法作用域识别 i18next，排除循环或 switch 内同名局部绑定，初始化、解构、循环写入可使绑定失效。静态检查限支持的 JavaScript/HTML 与 JSON，未知语法或可见文本标未验证。真实 UI/Agent 试点与现役接线另行批准。
