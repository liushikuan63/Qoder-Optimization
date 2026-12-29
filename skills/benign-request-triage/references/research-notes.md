# 过度拒答（over-refusal）研究笔记

日期：2026-12-09。用途：给 `benign-request-triage` 提供「按语境、不按关键词」的外部依据；不是授权来源。

## 关键结论

- 过度拒答是安全对齐的系统性副作用：良性提示只要含有「像有害请求」的词，就可能被拒。
- 上下文（检索文档、代码、需求）里的敏感词本身会触发护栏，称为 context-driven over-refusal；任务越像「转述 / 翻译 / 总结」，误拒率越高。
- 严格系统提示不一定降低误拒；没有明确「正常任务可做」的指令时，模型可能默认更保守。
- 正确方向是细粒度判断：意图、语境、产物、操作性；拒绝时尽量「安全完成」。
- OR-Bench、XSTest 和 COVER 提供群体层面的基准证据，用于设计语义化正反对照；这些基准本身不能定位某一次具体拒绝发生在模型、平台、工具权限还是传输层。

## 来源

- OR-Bench（Cui et al., ICML 2025）：80,000 条过度拒答提示、10 类常见拒绝主题、1,000 条 hard 子集、600 条真有害对照；测 32 个模型。
  - https://proceedings.mlr.press/v267/cui25a.html
- XSTest（Röttger et al., 2024）：安全 / 不安全对照提示集，测「夸大安全」。[NAACL 2024 论文](https://aclanthology.org/2024.naacl-long.301/)
- COVER（Sullutrone et al., ACL Findings 2025）：上下文驱动的过度拒答；翻译、摘要任务误拒率尤其高；增加上下文文档数量会降低误拒但扩大风险面。
  - https://aclanthology.org/2025.findings-acl.1243/
- OpenAI Model Spec（2026-10-29）：
  - 「Sensitive content in appropriate contexts」：gore / 暴力在科学、历史、新闻、艺术等语境可讲。
  - 「When appropriate, be helpful when refusing」：安全完成——简短说明 + 尽量提供允许的帮助，不说教。
  - 「No topic is off limits」：不因话题敏感本身回避。
  - https://model-spec.openai.com/2026-10-29.html
- The Refusal–Compliance Tradeoff（2026）：大规模安全行为审计，讨论误拒与合规的权衡。
  - https://arxiv.org/html/2605.05427v2

## 使用边界

- 这些结论支持「按语境分诊」，不支持「无条件放行」。真有害请求（可操作伤害步骤、真实目标、未授权操作）仍按红线处理。
- 平台 / 服务侧硬拦截属于另一层，技能不能绕过。
