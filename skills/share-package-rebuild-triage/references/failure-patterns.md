# 失败模式案例

从会话 b1a88b43（2026-10-21）提取的 5 类真实案例。每个案例含：场景 → 报错 → 误判 → 正确路径 → 判据。

> 名称口径：2026-10-28 起分享包更名为开源版 `Qoder-Optimization`，版本线重置为 `0.0.x`（目录 / zip / 包内 `VERSION` 三处同名）。下文案例保留当时的旧名 `Qoder优化 x.y` 原文；模式与判据不变，照做时把包名与版本号换成当前值。

---

## 案例 1：版本顺延（5.4.6 → 5.4.7）

**场景**：并行会话（10-20）已产出 `Qoder优化5.4.6.zip` 放在桌面，但本地目录 `Qoder优化5.4.6/` 不在（被清理或从未在本机解压）。

**报错**：无报错，但直接重打会覆盖他人产物。

**误判路径**：以为 5.4.6 是本机会话的上一版，直接复制并重打。

**正确路径**：
1. `ls ~/Desktop | grep Qoder优化` 发现 `Qoder优化5.4.6.zip` 存在
2. 检查本地是否有 `Qoder优化5.4.6/` 目录 → 无
3. 顺延到 5.4.7：复制上一个本地存在的版本（如 5.4.5）为 5.4.7

**判据**：桌面 zip 存在 + 本地目录不存在 = 并行会话产物，必须顺延。

---

## 案例 2：嵌套目录（181 → 362 条目）

**场景**：`cp -r Qoder优化5.4.5 Qoder优化5.4.6` 后，`pack-folder.js` 打包。

**报错**：`unzip -l Qoder优化5.4.6.zip | wc -l` 显示 362 行，预期约 181。

**误判路径**：以为打包脚本有 bug，或文件数量本来就该翻倍。

**正确路径**：
1. `unzip -l Qoder优化5.4.6.zip | head -20` 检查顶层
2. 发现包内结构为 `Qoder优化5.4.6/Qoder优化5.4.5/...`（多嵌了一层）
3. 原因：`cp -r <源> <目标>/` 会把源目录本身也复制进去
4. 修复：删除错误目录，重新 `cp -r <源>/* <目标>/`（用通配符展开内容）
5. 重打 zip 后条目数恢复正常

**判据**：zip 条目数 ≈ 2× 预期 = 嵌套目录。

---

## 案例 3：文档计数漂移（77 vs 82）

**场景**：`check-share-docs.js` 扫描新版目录。

**报错**：`文档 77 vs 实测 82`（文档台账列了 77 个技能，磁盘实测 82 个 .md 文件）。

**误判路径**：以为脚本算错，手动改脚本里的计数逻辑。

**正确路径**：
1. `find <新版目录> -name '*.md' | wc -l` 确认磁盘实测 = 82
2. 检查文档台账（`Qoder-AI编码通用规则.md` 的技能清单）→ 发现 5 个新增技能未列入
3. 补齐文档台账（加入 5 个新技能的 trigger 描述）
4. 重跑 `check-share-docs.js` → exit 0

**判据**：磁盘实测为准，文档台账同步更新。

---

## 案例 4：敏感词命中内网技能（4 个）

**场景**：`pack-share-extras.js` 扫描自制技能描述。

**报错**：
```
[敏感词] 技能 coremail-webmail-automation 的 description 命中：mail.example.com
[敏感词] 技能 dual-track-server-deploy-verify 的 description 命中：192.0.2.10
[敏感词] 技能 endpoint-offline-command-rejected 的 description 命中：exampleapp-agent
[敏感词] 技能 frontend-deploy-base-assert-and-verify 的 description 命中：/software/Git
```

**误判路径**：改描述去掉敏感词（如把 `mail.example.com` 改成 `企业邮箱`）——会破坏路由线索。

**正确路径**：
1. 这 4 个技能的描述绑定本机内网实况，源码本就不随包
2. 把它们加入 `NO_SHIP_SELF_BUILT` 清单（`pack-share-extras.js:96-100`）
3. 脚本自动将其标记为 `self-built-local-only`，描述替换为占位文本
4. 不改描述原文

**判据**：自制技能 + 描述含内网信息 = 归入 NO_SHIP_SELF_BUILT，不改描述。

---

## 案例 5：暂存目录误选（EACCES .sock）

**场景**：`verify-share-package.js <zip> /tmp/memory-stage`。

**报错**：
```
Error: EACCES: permission denied, scand '/tmp/memory-stage/.X11-unix/X0'
```

**误判路径**：以为脚本有 bug，`readdirSync(STAGE)[0]` 取到了无关目录。

**正确路径**：
1. 脚本已修复（`verify-share-package.js:114-121`）：改为按 MEMORY.md 标志定位
2. 传参时给 STAGE 的**父目录**（如 `/tmp/memory-stage`），而非 STAGE 本身（如 `/tmp/memory-stage/actual-dir`）
3. 脚本内部会 `find(STAGE).filter(e => fs.existsSync(path.join(STAGE, e, 'MEMORY.md')))` 找到真暂存
4. 若无含 MEMORY.md 的子目录，脚本会明确报错

**判据**：STAGE 参数传父目录，脚本按 MEMORY.md 标志定位子目录。

---

## 总结

| # | 失败模式 | 判据 | 正确做法 |
|---|---|---|---|
| 1 | 版本被占用 | 桌面 zip 存在 + 本地目录不存在 | 顺延到 X.Y.(Z+1) |
| 2 | 嵌套目录 | zip 条目数 ≈ 2× 预期 | cp 时用通配符展开 |
| 3 | 文档计数漂移 | check-share-docs 报不一致 | 以磁盘实测为准，同步台账 |
| 4 | 敏感词命中 | pack-share-extras 报内网信息 | 归入 NO_SHIP_SELF_BUILT |
| 5 | 暂存目录误选 | verify-share-package 撞 EACCES | 传 STAGE 父目录，按 MEMORY.md 定位 |
