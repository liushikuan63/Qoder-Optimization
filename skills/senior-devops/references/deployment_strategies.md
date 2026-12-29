# Kubernetes 发布与回滚

从技能目录运行。生成器只读写本地文件。`runbook` 中的命令供核对后作为一个独立的 Bash 脚本按顺序运行。使用生成时的工作目录，确认集群上下文、命名空间、镜像和当前流量槽位。

```bash
python scripts/deployment_manager.py deploy --env=staging --image=app:1.2.3 --strategy=rolling --health-check-url=https://app.example.com/healthz
python scripts/deployment_manager.py deploy --env=staging --image=app:1.2.4 --strategy=blue-green --slot=green --health-check-url=https://green.example.com/healthz --output-dir=./preview --json
python scripts/deployment_manager.py analyze --env=staging --output-dir=./preview --json
```

- 默认目录为 `deploy/<env>/`，`--app` 默认取镜像末段的仓库名，`--replicas` 默认 3。核对容器名 `app`、端口 8080、探针路径和 Service 的 80 → 8080 映射。`analyze` 及别名 `--analyze` 汇总本地 Deployment 文件。
- 滚动发布先应用 `deployment.yaml`，等待 rollout 成功后应用 `service.yaml`。提供 URL 时再做 HTTP 检查，失败时尝试撤销本次 rollout、等待恢复并返回失败。
- 蓝绿发布将 `--slot` 指向空闲槽位，默认 blue。先应用对应的 `deployment-<slot>.yaml`，等待 rollout 成功。若传入 URL，应直达候选槽位。检查失败终止脚本。最后应用 `service.yaml` 将流量切至该槽位。省略 URL 时只以 rollout 为切换门槛。
- 同目录重新生成会更新目标清单及生成器管理的 Service 选择器。保留多个待执行版本时分别指定 `--output-dir`。遇到手工修改过的 Service 时程序会报错，请在独立目录生成并比对。

## 回滚与验收

```bash
python scripts/deployment_manager.py rollback --env=staging --app=app --repository=ghcr.io/org/app --to-version=1.2.2
python scripts/deployment_manager.py rollback --env=staging --app=app --undo
```

两条命令按需选一。`--to-version` 指定镜像标签，`--repository` 默认取应用名。`--undo` 恢复上一 ReplicaSet。蓝绿回切应先确认原槽位健康，再恢复 Service 的原选择器。实际执行后核对 Deployment 的可用副本数、Service 选中的 Pod 和业务入口响应。
