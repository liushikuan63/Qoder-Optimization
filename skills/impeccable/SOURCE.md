# Impeccable 来源与本地适配

- 上游仓库：https://github.com/pbakaus/impeccable
- 固定来源提交：`8dac6ae7e020c43ab10ce9b41939f6fd42627b96`。本地 `reference/live.md` 与 `reference/live-setup.md` 已引用该提交；本目录的 LICENSE、NOTICE.md 从该提交的根目录原文恢复。
- 技能版本：本地 `SKILL.md` 声明 `4.9.2`。同一上游提交的 `package.json` 声明 CLI 版本 `4.0.1`；两者是不同组件的版本，不应互换。
- 本地引入提交：`9fa909c06e0b3d63ef80c7c62453d9d575e655c2`（Qoder-Optimization，`feat(skills): intake impeccable and design-taste-frontend`）。该提交记录引入 Impeccable 4.9.2 / Apache-2.0、缩短技能描述以符合 300 字符契约，以及从 frontend-design-ui-ux 添加交叉引用。
- 本地适配：中文触发描述；Qoder 技能路径和命令入口；按本地技能包布局分发。保留上游适用的 Apache-2.0 正文、Paul Bakaus 版权声明与 NOTICE.md；本地后续修改应在对应文件保留明显说明。
- Windows 启动器适配（2026-11-29）：`scripts/impeccable.cmd` 显式关闭继承的延迟展开，保留路径和参数中的 `!`；最终 PATH 批处理执行直接转交控制，避免 `call` 再次展开 URL 中的 `%20`；引擎探测要求同一行的准确 `impeccable-engine <version>` 双字段握手，保留既有版本与 SHA256 校验。`scripts/launcher-windows.test.js` 在真实 Windows `cmd.exe`、`certutil` 中使用隔离的惰性模拟 exe/cmd 验证参数、回退、调用方返回和校验拒绝；没有下载或安装正式引擎，不代表真实引擎业务功能或下载服务已验收。调用方自己的批处理 `call` 展开规则仍由调用方处理。
- NOTICE.md 适用于随包提供的 `reference/ios.md` 与 `reference/android.md`，保留其来源 `ehmo/platform-design-skills`、MIT 与作者 ehmo。
- 证据边界：固定提交用于本次许可证和 NOTICE 恢复，并可由既有参考链接追溯；未据此声称整个本地技能目录与该上游提交逐文件相同。

原文链接：

- https://github.com/pbakaus/impeccable/blob/8dac6ae7e020c43ab10ce9b41939f6fd42627b96/LICENSE
- https://github.com/pbakaus/impeccable/blob/8dac6ae7e020c43ab10ce9b41939f6fd42627b96/NOTICE.md
- https://github.com/pbakaus/impeccable/blob/8dac6ae7e020c43ab10ce9b41939f6fd42627b96/package.json
