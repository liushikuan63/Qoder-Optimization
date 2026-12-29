---
name: "senior-devops"
description: "DevOps：CI/CD、基础设施自动化、容器化与云平台（AWS/GCP/Azure）。触发词：CI 流水线、容器化、Kubernetes、Terraform、云平台、基础设施自动化。不用于：本机 Windows 脚本与 cmd 工具 → verify-windows-cmd-tool；GitHub Actions 成本 → audit-ci-cost-levers。"
---

# DevOps 工具与操作边界

在本技能目录用 Python 3.8+ 运行。三项工具均支持 `--json` 向标准输出写入单个 JSON 对象，`--output <文件>` 保存结果，两项可同时使用。自动化调用先检查退出码，再核对结果与生成文件。

## CI/CD 流水线

```bash
python scripts/pipeline_generator.py ./app --platform=github --stages=build,test,security --json
```

为已有的 Node、Python、Go 或其他项目生成 GitHub Actions 或 CircleCI 配置。核对运行时、依赖安装、任务顺序和发布权限。启用 `deploy` 前检查镜像推送设置并替换示例部署命令。[平台、阶段与验收](references/cicd_pipeline_guide.md)

## Terraform 模块

```bash
python scripts/terraform_scaffolder.py ./infra --provider=aws --module=ecs-service --verbose --json
```

支持 AWS ECS、GCP 上的 Kubernetes 工作负载与 Azure AKS。生成路径为 `<target>/modules/<module>/`。Terraform 可用时依次执行格式检查或格式化、初始化与验证。实际变更前，在根工程核对远端状态、输入、权限和执行计划。[模块配对、检查结果与重试](references/infrastructure_as_code.md)

## Kubernetes 发布与回滚

```bash
python scripts/deployment_manager.py deploy --env=staging --image=app:1.2.3 --strategy=blue-green --slot=green --health-check-url=https://green.example.com/healthz --json
python scripts/deployment_manager.py analyze --env=staging
python scripts/deployment_manager.py rollback --env=staging --app=app --to-version=1.2.2
```

生成滚动或蓝绿发布清单及操作命令，支持本地清单汇总。脚本将集群操作留给执行人审查。核对实际 Namespace、目标槽位、探针地址和 Service 选择器，回滚时选择镜像标签或上一 ReplicaSet。[流量切换、故障处理与回滚](references/deployment_strategies.md)

## 方案选择

- 流水线将测试过的 Git 提交、构建镜像和部署清单一一对应。核对推送与部署使用同一仓库和镜像摘要，保留上次可用版本以及回滚后的业务健康检查结果。
- 单云可减少运维和网络复杂度。合规、数据驻留、跨云服务或既有机房要求混合部署时，按环境隔离状态、权限及回滚范围。
- 多云基础设施可选 Terraform 或 OpenTofu，偏好通用编程语言的团队可评估 Pulumi。依赖云平台特有的编排能力时，可选 CloudFormation 或 Bicep。本技能的自动检查调用 `terraform`。

## 离线回归

```bash
python -B scripts/test_devops.py -v
```

回归使用临时目录和模拟的 Terraform 检查，覆盖配置生成、检查失败、Service 切换顺序与回滚命令。线上流水线、云资源及集群状态需在对应环境另行验收。
