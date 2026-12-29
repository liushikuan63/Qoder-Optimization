# Terraform 模块生成与检查

从技能目录执行，选择一组匹配的云平台和模板。

```bash
python scripts/terraform_scaffolder.py ./infra --provider=aws --module=ecs-service --json
python scripts/terraform_scaffolder.py ./infra --provider=gcp --module=gke-deployment --json
python scripts/terraform_scaffolder.py ./infra --provider=azure --module=aks-service --json
```

在 `infra/modules/<module>/` 核对 `main.tf`、`variables.tf`、`outputs.tf`、`versions.tf`。已有同名文件列入 `files_skipped`，`--force` 会覆盖。AWS 模板需要 ECS 集群和网络参数，GCP 模板通过 Kubernetes provider 使用已有集群，Azure 模板在已有资源组中定义 AKS 集群。

## 验收

1. 检查 `checks.terraform_available`。找不到 Terraform 时，模块文件仍可生成，三个检查都标记为 `skipped`。
2. 已安装 Terraform 时，新目录执行 `fmt`，已有内容的目录执行 `fmt -check`。随后执行 `init -backend=false -input=false` 和 `validate`。初始化可能下载 provider。任一步失败会返回 `status=failed` 和退出码 1，后续步骤标为 `skipped`，生成文件保留供检查。
3. 对照失败步骤的诊断修正格式、provider 版本或模块参数。可在模块目录依次复跑以上三条 Terraform 命令。需要查看实际资源变化时，在配置好 provider 和模块输入的根工程单独执行并审查 `terraform plan`。
