# Qoder-Optimization 入包与部署参考

## 包现状（2026-12）

- 仓库：`<repo>`，默认分支 `main`，版本 `v0.3.3`。
- 技能由 `pack-share-extras.cjs` 从 `skills/` 自动发现；catalog 同时收录脚本、命令、agent。
- 入包不要求升版；`VERSION`、catalog、manifest 的版本保持一致。

## 入包命令

```bash
# 1) 复制已脱敏技能
cp -a <local-skill-dir> <repo>/skills/<name>

# 2) 重建元数据（版本用当前 VERSION）
node <repo>/scripts/pack-share-extras.cjs <repo> --version <current> --apply
node <repo>/scripts/pack-share-extras.cjs <repo> --check      # changed=0

# 3) 契约门（秒级，先于全量套件）
node <repo>/scripts/carrier-contract-gate.cjs                 # GREEN
```

- `pack-share-extras` 会写 README、README-安装说明、SKILLS-清单、Qoder-AI编码通用规则、catalog、skills-manifest、INDEX。
- 手写「推荐技能清单」需同步新技能与分组计数；契约门 N1 会比对 catalog 数量与清单数量。
- `skill-trigger-uniqueness` 不接受 `--check`，不要按旧参数调用。
- 敏感扫描用仓库 `scripts/share-secret-scan.cjs`，硬命中/软命中都应为 0。

## 构建与三路部署

```bash
# 构建（完整 40 位 SHA）
node <repo>/.github/build-release.js <tag> <fresh-output-dir> <40-char-sha>

# 安装器 dry-run
node <installer> --catalog <repo>/catalog.json \
  --previous-catalog <baseline-package-dir> \
  --skills-scope base --install skill:<id> --dry-run

# 确认后
node <installer> --catalog <repo>/catalog.json \
  --previous-catalog <baseline-package-dir> \
  --skills-scope base --install skill:<id> --yes
```

- `--previous-catalog` 必须指向含源文件的上一版包目录，不能只给孤立 `catalog.json`。
- `baseReady=false` / `baseBlocked`：diff 现役、基线、新包；只更新已证更旧的 base 文件，先备份；不要用新包 catalog 改写现役 `share-package.json` 指针。
- Windows 产物目录改名 EPERM：换全新输出目录重试，不要杀进程或改权限。
- 只装单技能时用 `--skills-scope base --install skill:<id>`；不带 `--install` 会装整包。
- 保留 CN 侧既有漂移与并行会话改动；AGENTS 双写后核对两侧一致。

## 部署后验证

1. 落位文件字节与包内一致。
2. `node ~/.qoder/scripts/build-skills-index.cjs` 重建索引。
3. `skill-load` 查询首位命中新技能。
4. `capability-advisor` 正例命中、相邻技能负例不被抢。
5. 真实 hook/AGENTS 注入生效（看注入文本，不只看配置）。
6. settings/activation 哈希、实体侧索引、双端 parity。
7. 需要时跑 `skills-doctor` 与 `skill-collisions`。

## git 502 / 推送受限

- 先用 `gh api repos/<owner>/<repo>/commits/main` 读远端 main，判断远端是否前进。
- `git fetch/push` 有限重试；读加速器 `<accelerator>/logs/proxy.log` 的 `ip_blacklisted` / `DIRECT_TIMEOUT` 与健康端点，区分上游窗口与本机代理。
- 不擅自改持久 git 配置、不 force push；需要 FlClash/系统代理兜底时单独取得本轮授权，记录改前快照并在收尾恢复或征得保留同意。
- 等待恢复用有界 Monitor/定时探测，不盲目连推。

## 全量套件归因

- 先记基线；只把与本次 diff 交集内的失败算 RED_NEW。
- 未改动文件的既有红（例如 Chromium 测试 EPERM/profile 残留）单独列，不混入本批结论。
- 构建失败不部署；部署失败不汇报为完成。

## 临时证据

- 用 `tmp-round-scan --mark-evidence --only <精确路径>` 标记本轮证据，避免被清理器删除。
- 清理按当轮约束和用户选择执行；回滚点与已登记证据不自动删。

## 触发样本示例

```bash
# 正例：祈使句
node ~/.qoder/scripts/skill-load.cjs "帮我做重构评估"
node ~/.qoder/scripts/skill-load.cjs "<产品专有问法>"

# 负例：相邻技能
node ~/.qoder/scripts/skill-load.cjs "<相邻技能主题>"
```

- “要不要/是否/讨论”类问句会被 advisor 抑制，不能当触发失败。
- 正例必须命中新技能首位；负例不得让新技能抢走相邻技能。
