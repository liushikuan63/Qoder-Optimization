---
name: memory-link-and-credential-audit
description: "审计记忆的 [[链接]] 悬空与明文凭据泄露：双解析（文件名+frontmatter name）判悬空，真/假悬空分类 + 候选回溯（编辑距离≤3、包含关系），重指向/项目限定/降级；精确 token 替换、改前备份、正负对照；未在白名单的凭据并入已批准载体，原文件改无秘密指针，全程不回显；最后跑 verify-global-setup 与 rules-weekly-audit。触发词：记忆审计、悬空链接、链接图修复、凭据审计、memory link broken。"
---

# 记忆链接与凭据审计

审计记忆 `[[链接]]` 完整性 + 收敛明文凭据 + 复验闭环。三个 Phase 顺序执行，每个 Phase 有可失败判据。

## Phase 1: 链接审计

### 双解析规则

`[[foo]]` 同时匹配两种目标：
- **文件名**：`foo.md` 存在于记忆目录
- **frontmatter name**：某文件含 `name: foo`（优先，文件名可能与 name 不同）

任一命中即视为可解析；两者都未命中才判悬空。

### 悬空分类处置

| 类型 | 判定 | 处置 |
|---|---|---|
| 重指向 | 目标条目被重命名或合并，存在语义等价的现存条目 | 改为指向现存条目 |
| 项目限定引用 | 用户级索引引用项目级条目（跨作用域） | 降级为纯文本描述，保留上下文信息 |
| 无对应条目 | 确实不存在任何相关条目 | 降级为纯文本描述 |

### 修复操作纪律

**别名表构建**：
- 扫描所有记忆文件，提取 frontmatter `name` 字段
- 建立 `{name: filename}` 映射表
- 同时记录文件名（不含 .md）作为备选解析目标

**备份纪律**：
- 改任何记忆文件前先用 `node ~/.qoder/scripts/backup-file.js "<文件>"` 备份
- 备份策略：同文件至多 3 份、删 7 天前的、至少留 1 份

**精确替换**：
- 用 Edit 工具做定点 token 替换，不整文件覆盖
- 每次替换只改一个 `[[链接]]`，不改周围内容
- 替换后立即 Read 验证改动生效

**正负对照验证**：
- 正例：对已知可解析的链接跑解析，确认命中
- 负例：对已降级为纯文本的旧链接确认无 `[[` 标记残留
- 全量重扫：修复完成后跑一遍 `verify-global-setup.js` 确认悬空数 = 0

### 可失败判据

- 每条"悬空"必须说明走了哪种处置（重指向 / 项目限定 / 无对应）
- 不允许只说"已修复"；必须给出原链接 → 新状态的对照
- 处置完成后，重跑解析：所有 `[[...]]` 必须命中双解析之一，或已降级为纯文本（无 `[[` 标记）
- 别名表必须落盘为中间产物（写入记忆或临时文件），便于接续会话复查
- 备份文件必须存在且可回滚（`backup-file.js` 输出确认）

## Phase 2: 凭据收敛

### 扫描目标

记忆正文中的明文：
- 口令 / 密码 / password
- token / secret / API key
- 内网地址 + 端口组合（可定位到具体服务）

### 处置规则

1. **白名单载体**：已批准的凭据文件（如 `credentials-workflow-platform.md`、`credentials-hibis-sso.md`、`reference-example-server.md`）可保存秘密
2. **非白名单文件**：发现明文秘密 → 并入对应白名单载体 → 原文件改为无秘密指针
3. **指针格式**：只保留入口描述 + `[[reference]]` 链接，不含任何秘密值

### 硬纪律

- **全程不回显秘密值**：审计报告中不出现口令/token/地址原文
- **索引不含秘密**：`MEMORY.md` 与 `technical-reference-index.md` 只列条目名与简短描述
- **合并而非复制**：秘密只存在于白名单载体一处，不产生第二份明文

## Phase 3: 复验

按顺序跑以下校验，全部 PASS 才算完成：

1. **`verify-global-setup.js`**
   - 链接全部可解析（悬空数 = 0）
   - 凭据边界检查 PASS（非白名单文件无明文秘密）
   - 期望：exit 0，FAIL 无

2. **`rules-weekly-audit.js --no-fix`**
   - 期望：0 告警，exit 0
   - 有告警则分析是否与本轮改动相关，相关则修复后重跑

3. **回归测试**（如改动涉及守卫逻辑）
   - `stop-gate.test.js`
   - `rules-audit-regression.test.js`

4. **分享包影响评估**
   - 如记忆内容变化，标记"需重跑 `pack-generic-memory.js` 脱敏自检"
   - 旧脱敏替换串可能因记忆重写而失效，需核对 KEEP 清单

## 风险与注意事项

| 风险 | 应对 |
|---|---|
| 校验器误报：文件名存在但 frontmatter name 不同 | 以 frontmatter `name` 为准，文件名仅作辅助匹配 |
| KEEP 漏收：记忆重写后旧脱敏替换串失效 | 审计完成后核对 `pack-generic-memory.js` 白名单，必要时补条目 |
| 并行会话：审计期间其他会话改记忆 | 审计完成后重跑一遍 verify-global-setup 确认无漂移 |
| 项目级记忆不可达：用户级审计扫不到项目目录 | 明确标注"未验证项目级记忆"，不假装全覆盖 |

## 不适用场景

- **规则/技能/hook 新增前置检查** → 用 `carrier-preflight.cjs`
- **分享包打包与脱敏** → 用 `update-share-package` 技能
- **新记忆写入规范** → 遵循 AGENTS.md 记忆规则
- **凭据加密/轮换** → 用 `falsifiable-secret-scan-closure` 技能

---

## 合并自 memory-link-graph-repair（2026-10-22 收敛，能力全量并入）

# 记忆链接图修复

修复记忆系统中 `[[链接]]` 的悬空引用，确保所有链接都可解析。

## 核心流程

### 1. 双别名解析 + 代码块剥离

链接目标同时匹配两种标识：
- **文件名**：去掉 `.md` 后缀的文件名
- **frontmatter name**：文件内 `name:` 字段的值

**代码块剥离**：` ``` ` 包裹的代码块内的 `[[链接]]` 不计入悬空（示例代码，非真实引用）。

运行 `scripts/repair-memory-links.cjs --scan` 输出：
- 可解析列表（文件名匹配或 name 匹配）
- 报告悬空列表（两者都不匹配）

### 2. 真/假悬空分类

对报告悬空的链接分类：

| 类型 | 判定 | 处置 |
|---|---|---|
| **假悬空** | 文件名不匹配但 frontmatter name 匹配 | 无需修复，校验器需升级 |
| **项目限定** | 目标在项目记忆目录（`~/.qoder/projects/*/memory/`） | 链接文本改为完整路径 |
| **无对应条目** | 既不在用户记忆也不在项目记忆 | 进入候选回溯 |

### 3. 候选回溯

对真悬空链接，按相似度搜索候选目标：

**候选来源**（优先级从高到低）：
1. 用户记忆目录（`~/.qoder/memory/`）
2. 项目记忆目录（`~/.qoder/projects/*/memory/`）
3. 历史删除记录（`~/.qoder/memory/.deleted/`，如存在）

**相似度算法**：
- 编辑距离 ≤ 3（Levenshtein distance）
- 或包含关系（链接文本是文件名的子串，或文件名是链接文本的子串）

运行 `scripts/repair-memory-links.cjs --candidates` 输出每条悬空链接的候选清单（可能为空）。

### 4. 修复策略

对每条真悬空链接，按候选情况选择策略：

**重指向**（有唯一候选）：
```markdown
[[旧链接文本]] → [[候选文件名]]
```

**项目限定**（目标在项目记忆）：
```markdown
[[旧链接文本]] → [[projects/项目名/memory/文件名]]
```

**降级**（无候选或多候选）：
```markdown
[[旧链接文本]] → 旧链接文本（删除链接标记，保留纯文本）
```

运行 `scripts/repair-memory-links.cjs --fix` 批量修复，修复前自动备份所有待改文件。

### 5. 校验器前后对照

修复前：
```bash
node ~/.qoder/scripts/verify-global-setup.js
# 记录悬空数 N
```

修复后：
```bash
node ~/.qoder/scripts/verify-global-setup.js
# 断言悬空数归零
```

输出：`修复前 N 条 → 修复后 0 条`。若未归零，报告具体残留悬空链接，不宣称"已修复"。

## 使用示例

### 场景 1：周检报红

```bash
# 周检发现悬空
node ~/.qoder/scripts/rules-weekly-audit.js
# 输出：FAIL: 26 条悬空链接

# 扫描并分类
node ~/.qoder/skills-library/memory-link-and-credential-audit/scripts/repair-memory-links.cjs --scan

# 查看候选
node ~/.qoder/skills-library/memory-link-and-credential-audit/scripts/repair-memory-links.cjs --candidates

# 修复并验证
node ~/.qoder/skills-library/memory-link-and-credential-audit/scripts/repair-memory-links.cjs --fix
node ~/.qoder/scripts/verify-global-setup.js
# 期望：exit 0，FAIL 无
```

### 场景 2：分享包打包前

```bash
# 打包自检失败
node ~/.qoder/scripts/pack-share-extras.js
# 输出：FAIL: 链接完整性检查未通过

# 修复后重跑打包
node ~/.qoder/skills-library/memory-link-and-credential-audit/scripts/repair-memory-links.cjs --fix
node ~/.qoder/scripts/pack-share-extras.js
```

## 边界与纪律

- **不自动删除记忆文件**：只修复链接文本，不动目标文件
- **不跨作用域合并**：项目记忆链接改为完整路径，不移动到用户记忆
- **修复前必须备份**：脚本自动调用 `backup-file.js` 备份 MEMORY.md 和所有待改文件
- **校验器必须前后对照**：修复后必须跑 `verify-global-setup.js` 确认归零，否则报告"未验证"
- **不修复代码块内链接**：` ``` ` 包裹的示例代码不计入悬空

## 资源

- `scripts/repair-memory-links.cjs`：核心修复脚本，支持 `--scan` / `--candidates` / `--fix` 三种模式

## 同域合并（原独立技能 → references）

以下技能已合并为本技能的参考文档，原技能名仍可作为触发词：

- `memory-bank-divergence-repair` → [references/memory-bank-divergence-repair/SKILL.md](references/memory-bank-divergence-repair/SKILL.md)
- `memory-entry-update` → [references/memory-entry-update/SKILL.md](references/memory-entry-update/SKILL.md)
