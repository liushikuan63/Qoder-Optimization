# 计划、任务卡与存量改造

## 5. 计划：plan.md ≤60 行 + tasks.md 一卡一验收

**plan.md**（短生命周期快照，获批即用，不长期维护）：

```markdown
# 计划：<功能>（对应 spec UC1–UC3）
## 改动集合
- 必改（≤5）：path/a.ts、path/b.tsx …
- 可能受影响（≤3）：…
## 方案
- 首选：…；回退：…；两者代价：…
## 技术栈与依赖
- 小项目只列新增依赖；大项目写版本矩阵与禁用项
## 验证
- `pnpm typecheck && pnpm test --filter api`
## 回滚
- `git revert <sha>` / 关开关 / 恢复迁移
## 风险
- 共享状态 / 并发 / 迁移 / 缓存
```

**tasks.md**（300–700 字一张，一次只交一张）：

```markdown
## T-03：创建订单幂等校验
### 只做
- 依据 Idempotency-Key 返回既有 order_id；仅覆盖 POST /orders
### 明确不做
- 不计费、不发通知、不清理旧 key
### 入口
`apps/api/src/orders/create.ts:42-88`
### 验证
- `pnpm --filter api test create-order`
- 同一 key 连续两次调用返回同一 order_id
```

获批后清理规划上下文或新开会话（如 Claude Code 的 `showClearContextOnPlanAccept`），仅带 `AGENTS.md + spec + plan + tasks`。新依赖、数据库、鉴权边界、公共 API 变更须获授权。跨会话状态写 `PROGRESS.md`，决策写 `docs/adr/` 或 `DECISIONS.md`，台账只追加必要条目，阶段末压缩。

## 5.5 存量改造

有旧菜单、列表、流程、数据或兼容要求时，spec 标 `改造: 存量`，先实测。

- 用 `| 旧功能 | 现状 | 本包怎么处理 | 回归 |` 逐项标保留、改造或下线。查菜单 key/顺序/选中态、列与按钮显示条件、旧表单保存、工作流动作、导出字段和新旧状态交叠。
- 对照需求源与实现列设计偏差和须产品知道的取舍。Word 自动编号冲突查权威源和 `numbering.xml`，一格多条 bullet 可共用编号，禁止按行倒推。

功能批次后固定一张**兼容回归批**（标题含「兼容回归」），用例取自旧入口清单：菜单可达与选中态、列表按钮只增不减、旧流程走通、终态 / 归档锁定（含绕过前端直调写接口的负例）、DDL 增列后旧 CRUD 不报错、新旧动作不重复不冲突。

按 `legacy-entry-compat-regression` 取盘点与断言模板。回归未过时禁止承诺旧能力完整。

## 6. spec-kit 阶段门：按风险启用，不做全套仪式

| 命令 | 职责 | 何时用 |
|---|---|---|
| `/constitution` | 稳定原则（测试、迁移、禁止直写 SQL…） | 项目已有稳定原则时跳过；有了 AGENTS.md 可并入 |
| `/specify` | 只写用户可见行为与验收（what/why） | **唯一强制**：进入 `/plan` 之前必须有 |
| `/clarify` | 消解实质歧义 | 歧义会改变实现或验收时才用 |
| `/plan` | 技术栈、架构、模块边界 | specify 之后 |
| `/checklist` / `/analyze` | 质量门：契约/计划/任务一致性 | 发布前或高风险时；小需求不跑 |
| `/tasks` | 拆成原子任务，一项一次验证 | 实施前 |
| `/implement` | 一次一个任务 | 逐任务 |
| `/converge` | 代码是否仍符合 spec/plan/tasks | 收尾；缺口补成新任务，**只补任务，不直接改代码/规范** |

五阶段详见 `vibe-coding-workflow`。
