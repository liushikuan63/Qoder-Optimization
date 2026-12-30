# 证据类型、真实协议样本与只读审计入口

> 本文件由 `verify-before-claim/SKILL.md` 按需引用：多证据类型或复杂交付时读；主文件保留触发与主路径。

### 证据类型不是线性高低等级

| 类型 | 能支持什么 | 不能据此证明 |
|---|---|---|
| static | 文本契约、静态结构或具体自测断言成立 | 模型独立理解、真实用户问答、生产装载 |
| simulation | 独立情景推演中的预期与反例 | 用户真实答复、真实系统操作已发生 |
| runtime | 原输入经实际入口得到的交互/运行结果 | 未覆盖环境、所有模型或所有输入都正确 |
| artifact | 最终交付物内容、哈希及与已验源的对应 | 功能正确或服务正在运行 |

检查能力时先审读检查器是否真正驱动入口；自拟夹具编辑只证明文件操作，模拟问题没有实际提问/答复记录就不能报真实问答通过。模型/API排错同样先核对真实请求、响应和协议，每个假设用隔离变量对照；不从状态码单独推断凭据、客户端或额度原因，不自动改连接配置。

### 真实协议样本到真实入口

- 先只读核对已授权真实样本的字段类型、来源身份及任务/会话作用域，再冻结脱敏的最小样本构造隔离夹具，最后驱动真实入口；不要用夹具自己假定的结构证明协议兼容。
- 正例须产生非零有效记录，且来源、作用域和内容符合独立期望；零采集、刚初始化的空集合或仅退出 0 均不足以证明成功。
- 负例分别覆盖错误来源、跨会话或跨任务输入、无匹配查询；确认正常样本仍能通过，不能靠一律拒绝得到假绿。
- 隔离测试绿而真实入口零产出时，先检查协议结构漂移。日志限量输出并保留真正的退出码；产品特有字段和采集实现留在按需领域技能，不全局固化。

### 只读证据审计入口

复杂交付或涉及多个证据类型时，将本轮实际记录整理为报告并使用下列审计；小而可逆的任务仍按原验证强度配比，不强制造报告。缺少原始记录时先补采或标未验证，不编造材料凑通过。

`node ~/.qoder/scripts/evidence-audit.cjs <report.json> [--json]`

脚本只读取报告目录内的声明记录，不执行报告里的命令、不连外部服务、不自动修改规则。单次只审一份报告，多传路径报参数错误；最多100个检查项，每个JSON不超过2MiB，默认只显示前20个问题，完整结果可用 --json。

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

- 先独立确定 expect，再实际执行并保存正负记录；SHA256用于冻结记录，不是功能正确的期望值。记录必须有 `schema:1`、runId、cwd、level、termination、exitCode、stdout、stderr；termination 区分 completed/skipped/timeout/crashed。
- `requirements` 把用户需求映射到检查：每条需求至少一个 checkId，被引用的检查必须存在；需求对应检查全部未验证 → INCOMPLETE，全部排除 → PARTIAL（无其它通过项时仍为 INCOMPLETE），任一判红 → FAIL。没有映射的需求同样判红（等于假装检查过）。
- 声明 `lastChangeAt` 后，每条证据记录必须带 `finishedAt`（ISO 时间）且不早于它；早于最后一轮改动或缺少时间戳都不能算通过。时间戳由采集者声明，只用于排除"改了之后没复跑"，不证明真实先后。
- requiredLevel 与记录 level 必须对应；不能用 static/simulation/artifact 记录证明 runtime。日志中的level标签仍由采集者声明，必须人工核对来源。
- status 为 unverified/hypothesis 时给 reason，返回 INCOMPLETE；excluded 必须有 reason，单独列出且不算通过；有已接受项和排除项时返回 PARTIAL（退出1），全空/全排除为 INCOMPLETE，均不能宣布全绿。
- PASS/退出0仅表示本报告每项证据要求与所给记录一致；正负预期必须交叉核对，若一套预期也匹配另一组记录即拒绝，不能仅因日志时间戳不同判对照有效。缺证、对照失效、输出不符、哈希或轮次变化返回1，坏报告/参数返回2。
- 审计不证明记录未被伪造、预期独立、验收范围完整、排除项有授权依据、因果归因正确或模型普适；这些仍须核对原请求、真实入口、用户答复和实际运行。
- 自测：`node ~/.qoder/scripts/evidence-audit.test.js`。流程可跨任务复用，技术栈特有探针留在各领域技能；不新建第二份验证总纲。
