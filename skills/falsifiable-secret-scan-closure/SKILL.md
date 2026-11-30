---
name: falsifiable-secret-scan-closure
description: 代码/配置中的凭据（密码、token、密钥）扫描与可失败关闭判定。确保"无泄露"结论有可验证证据，而非仅"扫描器没报错"。当用户说「检查密码泄露」「扫描秘密」「确认无凭据暴露」「代码里有密码吗」或提交/PR 前安全检查时触发。与 security-scan（云扫描）互补，侧重本地、可失败判据、关闭纪律。触发词：秘密扫描、凭据检查、密码泄露、secret scan、代码检查、可失败关闭。不适用于：云扫描（→security-scan）、运行时凭据验证（→db-credential-auth-lock-safety）。
---

# 秘密扫描可失败关闭

## 概述

对代码/配置中的硬编码凭据执行本地扫描，并提供**可失败的关闭判定**——确保"无泄露"结论有独立验证证据，而非仅依赖扫描器退出码。

## 核心纪律

1. **扫描必须覆盖全部分区**：源码、配置文件、脚本、文档示例、测试数据
2. **每条断言必须能失败**：负对照（注入已知秘密→必须检出）+ 正对照（干净文件→必须无报）
3. **未验证必须标注**：跳过某类文件时显式说明原因和范围

## 流程

### 1. 执行扫描

```bash
node ~/.qoder/skills/falsifiable-secret-scan-closure/scripts/secret-scan.cjs <目标目录>
```

输出 JSON 格式结果，包含：
- `findings[]`：检出的可疑项（文件、行号、模式、严重度）
- `coverage`：扫描覆盖率（文件类型、排除项）
- `scanTime`：扫描耗时

### 2. 验证扫描结果

```bash
node ~/.qoder/skills/falsifiable-secret-scan-closure/scripts/verify-scan-result.cjs <扫描结果.json>
```

执行可失败判据：
- **负对照**：在临时目录注入已知秘密模式，重扫必须 100% 检出
- **覆盖率检查**：断言扫描了所有应检文件类型（.js/.ts/.java/.py/.yml/.json/.env/.sh 等）
- **排除项审计**：列出被排除的文件/目录，确认排除合理

输出验证报告：
- `negativeControlPassed`：负对照是否通过
- `coverageAdequate`：覆盖率是否充分
- `exclusionsReviewed`：排除项是否已审阅
- `canClose`：是否可关闭（全部通过才能判"无泄露"）

### 3. 关闭判定

仅当以下条件**全部满足**时，可判定"未发现凭据泄露"：

参见 `references/closure-checklist.md` 获取完整清单。

## 资源

- `scripts/secret-scan.cjs` — 本地秘密扫描脚本
- `scripts/verify-scan-result.cjs` — 扫描结果验证脚本
- `references/secret-patterns.md` — 常见凭据模式清单（正则 + 示例）
- `references/closure-checklist.md` — 关闭判定清单

## 与现有技能的关系

- **security-scan**：Qoder 官方云扫描，适合全面扫描；本技能侧重本地、可失败判据
- **falsifiable-partition-assertions**：分区断言纪律的源头；本技能继承其"期望值独立来源、逐分区全覆盖、负对照必红"原则
- **verify-before-claim**：验证纪律的源头；本技能继承其"每条断言必须能失败、未验证必须标注"原则
- **db-credential-auth-lock-safety**：运行时凭据验证；本技能只管静态代码扫描

## 典型场景

**场景 1：用户说"帮我检查代码里有没有密码"**
1. 运行 `secret-scan.cjs` 扫描目标目录
2. 运行 `verify-scan-result.cjs` 验证扫描结果
3. 若 `canClose=true`，报告"未发现凭据泄露，验证通过"
4. 若 `canClose=false`，列出未通过项并建议修复

**场景 2：提交/PR 前安全检查**
1. 扫描本次改动涉及的文件
2. 验证扫描结果
3. 将验证报告作为提交证据

**场景 3：发现可疑项**
1. 查看 `findings[]` 中的具体文件和行号
2. 人工确认是否为真实凭据（排除误报）
3. 若为真实凭据，立即修复（移至环境变量/凭据管理器）
4. 修复后重扫并验证
