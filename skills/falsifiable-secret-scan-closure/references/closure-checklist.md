# 关闭判定清单

仅当以下**全部条件**满足时，可判定"未发现凭据泄露"并关闭扫描任务。

## 硬性条件（必须全部通过）

### 1. 负对照通过 ✓
- **判据**: 在临时目录注入 2 个已知秘密（密码 + API Key），重扫必须 100% 检出
- **验证命令**: `node verify-scan-result.cjs <扫描结果.json>` 输出 `negativeControlPassed: true`
- **失败处理**: 若负对照失败，说明扫描脚本本身有问题，不能信任"无发现"结论

### 2. 覆盖率充分 ✓
- **判据**: 
  - 扫描了所有应检文件类型（.js/.ts/.java/.py/.yml/.json/.env/.sh 等）
  - 扫描文件数 / 总文件数 > 50%（排除的二进制文件不算）
- **验证命令**: `verify-scan-result.cjs` 输出 `coverageAdequate: true`
- **失败处理**: 若覆盖率不足，补充缺失的文件类型或调整排除规则

### 3. 排除项已审阅 ✓
- **判据**: 列出所有被排除的目录/文件，确认排除合理（无遗漏关键目录）
- **验证命令**: `verify-scan-result.cjs` 输出 `exclusionsReviewed: true`
- **失败处理**: 若发现不合理排除（如排除了 `src/`），调整排除规则后重扫

### 4. 无高危/严重发现 ✓
- **判据**: `findings[]` 中无 `severity: critical` 或 `severity: high` 的项
- **验证命令**: 扫描脚本退出码为 0（无高危发现）
- **失败处理**: 若有高危发现，必须修复后重扫

## 软性条件（建议满足，不满足时需显式标注）

### 5. 中危发现已人工确认
- **判据**: `severity: medium` 的发现已人工确认为误报或已修复
- **标注方式**: 在报告中列出每个中危发现的处理结果

### 6. 扫描范围覆盖关键目录
- **判据**: 扫描了 `src/`、`config/`、`deploy/`、`scripts/` 等关键目录
- **标注方式**: 在报告中列出扫描的关键目录清单

### 7. 扫描时间合理
- **判据**: 扫描耗时 < 5 分钟（大仓库可放宽到 10 分钟）
- **标注方式**: 在报告中记录扫描耗时

## 关闭判定输出格式

```json
{
  "canClose": true,
  "negativeControlPassed": true,
  "coverageAdequate": true,
  "exclusionsReviewed": true,
  "findingsCount": 0,
  "scanTime": 1234,
  "details": {
    "negativeControl": { "passed": true, "expected": 2, "actual": 2 },
    "coverageCheck": { "adequate": true, "ratio": "85.3%" },
    "exclusionAudit": { "reviewed": true, "excludedDirs": 8 }
  }
}
```

## 不可关闭的情形

以下任一情形出现时，**禁止**判定"未发现凭据泄露"：

1. ❌ 负对照失败（扫描脚本本身不可信）
2. ❌ 覆盖率不足（缺少关键文件类型）
3. ❌ 排除项不合理（遗漏关键目录）
4. ❌ 存在高危/严重发现（未修复）
5. ❌ 扫描脚本执行失败（退出码非 0 且非"有发现"的 1）

## 关闭后的动作

判定可关闭后：

1. **记录证据**: 将 `verify-scan-result.cjs` 的输出保存为扫描报告
2. **通知相关方**: 若是提交/PR 前检查，将报告附在提交说明中
3. **归档**: 将扫描报告保存到项目的 `docs/security/` 目录（可选）

## 与 verify-before-claim 的关系

本清单继承 `verify-before-claim` 技能的核心纪律：

- **每条断言必须能失败**: 负对照就是"让断言失败"的机制
- **未验证必须标注**: 软性条件不满足时显式标注原因
- **退出码入判据**: 扫描脚本的退出码是判据的一部分
