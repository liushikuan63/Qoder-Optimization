# 验证闭环与最终检测审计

## 8. 验证闭环

依次跑 typecheck → lint → 单元/属性 → 契约/集成 → UI 端到端。`IMPLEMENTATION_LOG.md` 记时间、命令、退出码、末 30 行和最小复现。失败时停下相关交付，修复后原命令重跑。自述完成却未过验收时回到上一 checkpoint。保护用户改动，避免顺手重构。UI 文案和样式可用 diff、实跑和截图比对快审，认证、支付、迁移、权限、并发要全量测试与人工复核。

```markdown
## 2026-10-27 T-03
- `pnpm --filter api test create-order` → exit 1
- 失败：第二次同 key 返回 500（期望 201 + 同 order_id）
- 最小复现：两次 POST /orders，body 相同，头 Idempotency-Key: k-1
- 下一步：查 key 写入时序，不宣布完成
```

### 8.1 最终检测审计：交付前必须调用 `production-readiness-audit`

完成计划和任务卡后、交付或上线前（含 B0x），用 `skill-load` 定位该技能。覆盖越权、租户隔离、日志泄密、资金损失、备份恢复与回滚。读其 `human-ownership.md` 核值班、签字与负责人。

1. 按产品筛选清单。不适用写理由，禁止为凑项加功能。只读取证，逐项标 `finding` / `pass` / `not-applicable` / `unverified`，缺证说明缺什么。
2. 严重度降序 → 类别（data-leak → money-loss → outage → other）→ ID 升序，前十条附文件或配置位置与修法。
3. 报告放会话工作目录，按写入授权归档到项目 `docs/`。运行校验器。

```bash
node "<当前已绑定客户端绝对路径>/scripts/readiness-report-check.cjs" "<报告路径>/readiness-report.json" --json
```

0 仅表示结构自洽，人工核严重度和证据。1 表示报告违约（如漏项、无证据结论、未查项带严重度或排序错），修报告后再验。2 表示清单或用法错误。漏项或 finding 无证据的负对照须退出 1。

台账登记报告路径和退出码。未执行写原因（无落地代码、缺授权或环境）。整改逐项批准后重跑验证闭环，在交付汇报逐一给出前十问题的处置与已验、未做、未验状态。
