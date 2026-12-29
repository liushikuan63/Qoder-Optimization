# CI/CD 流水线生成与核对

从技能目录执行，项目路径指向已有目录。

```bash
python scripts/pipeline_generator.py ./app --platform=github --stages=build,test,security --json
python scripts/pipeline_generator.py ./app --platform=circleci --stages=build,test --output=ci.json
```

- GitHub Actions 写入 `.github/workflows/ci.yml`，CircleCI 写入 `.circleci/config.yml`。已有文件默认拒绝覆盖，确认差异后可用 `--force`。
- 默认阶段为 `build,test,deploy`，可加入 `security`。脚本按首次出现的顺序去重，每个任务依赖前一个任务。空列表和未知阶段会失败。
- 检测顺序为 Node、Python、Go、通用模板。Node 的 `npm ci` 需要锁文件。Python 优先安装 `requirements.txt`，仅有 `pyproject.toml` 时使用 `python -m pip install .`。核对项目可安装性以及测试环境中的 Ruff 和 pytest。

验收时对照 JSON 的 `runtime`、`stages` 和 `config_path` 检查生成文件，在相应平台验证 YAML 和依赖顺序。通用命令、CircleCI 安全检查及部署步骤含示例命令，启用前替换。GitHub 的 `deploy` 阶段会在 main 分支尝试推送镜像，启用前核对镜像仓库、登录步骤与写权限。
