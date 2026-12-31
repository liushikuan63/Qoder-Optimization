# 协议样本与只读证据审计

## 真实协议样本到真实入口

只读核对获准真实样本的字段类型、来源身份与任务/会话范围。冻结最小脱敏样本，隔离驱动真实入口。正例须有非零有效记录，来源、范围、内容与独立预期相符。反测错误来源、跨会话、跨任务和无匹配查询，再复跑正例。若夹具通过而真实入口零产出，先查协议漂移。限量输出并保留退出码，专有字段、采集与探针留在领域技能。

## 只读证据审计入口

复杂或多证据交付先定独立预期再采正负记录，缺证补采或标未验。小型可逆任务按风险选档。

用实际绝对路径替换占位符。主安装器按当前绑定的客户端（`QODER_HOME` 或对应的 `~/.qoder`、`~/.qoder-cn`）定位。缺脚本先用 `/pkg-find evidence-audit` 查询，按授权和预演结果装配，完整版可单项，规则版整套更新。脚本不可用时标未验。

`node "<当前已绑定客户端绝对路径>/scripts/evidence-audit.cjs" "<report.json>" [--json]`

单次只审一份报告，仅读报告目录内的声明记录，禁执行报告命令、外联或自动改规则。最多 100 项，每个 JSON ≤2 MiB，默认显示前 20 个问题，`--json` 看全部。

```json
{
  "schema": 1, "task": "本轮任务", "runId": "本轮唯一标识", "cwd": "本轮工作目录",
  "lastChangeAt": "2026-11-17T10:00:00Z",
  "requirements": [{ "id": "req-1", "text": "用户需求原话或可验收句", "checkIds": ["contract"] }],
  "checks": [{
    "id": "contract", "claim": "具体可失败声明", "status": "verified",
    "requiredLevel": "static", "changedVariable": "仅换成已知缺陷输入",
    "positive": {"file": "positive.json", "sha256": "替换为记录的64位SHA256", "expect": {"exitCode": 0, "stdoutIncludes": ["PASS"]}},
    "negative": {"file": "negative.json", "sha256": "替换为记录的64位SHA256", "expect": {"exitCode": 1, "stdoutIncludes": ["FAIL"]}}
  }]
}
```

- 记录必含 `schema:1`、runId、cwd、level、termination（completed/skipped/timeout/crashed）、exitCode、stdout、stderr。level 与 requiredLevel 对应，static/simulation/artifact 无法证明 runtime。
- 每条 requirements 至少一个实际存在的 checkId。声明 lastChangeAt 后，记录必须有不早于该时间的 ISO finishedAt。SHA256 固定记录，正负预期须交叉互斥，时间戳差异不足为据。
- unverified/hypothesis 附 reason，返回 INCOMPLETE。excluded 须写 reason 并单列。全部排除或全空为 INCOMPLETE，已有接受项且含排除为 PARTIAL。无映射或任一判红为 FAIL。
- PASS 退出 0，仅证明本报告记录满足声明。缺证、部分通过、对照失效、输出不符、哈希或轮次变化退出 1，坏报告或参数退出 2。人工回查请求、答复、入口与原始记录，核实来源和时间、期望独立性、覆盖、排除依据、因果及模型适用范围。
- 自测 `node "<当前已绑定客户端绝对路径>/scripts/evidence-audit.test.js"`。单项安装时先查测试脚本及依赖。
