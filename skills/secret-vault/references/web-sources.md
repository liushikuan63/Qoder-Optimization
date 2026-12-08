# 同类方案与设计取舍（2026-12-08 检索）

只作证据与参考，不代表本技能依赖这些外部工具。

| 方案 | 机制 | 与本技能的关系 |
|---|---|---|
| 1Password CLI `op run` / `op inject` | 模板/环境变量在运行时解析为秘密，明文不落配置文件 | 同模式：占位符在**执行侧**解析；本技能不依赖外部服务，密钥在本机 |
| Mozilla SOPS `exec-env` | 解密结果只进进程环境，不在目录留明文文件 | 同原则：不生成明文临时文件；本技能还支持命令文本内嵌占位符 |
| Infisical CLI `run` | 托管式秘密服务 + 运行时注入 | 需要服务端与网络；本技能定位是单机、离线、零依赖 |

来源：

- 1Password CLI: https://developer.1password.com/docs/cli/secrets-template-syntax/ ，https://releases.1password.com/developers/cli/
- SOPS: https://getsops.io/docs/ ，https://github.com/getsops/sops
- Infisical（对比参考）: https://infisical.com/blog/mozilla-sops ，https://infisical.com/blog/aws-secrets-manager-complete-guide

结论：采用“本机加密 K-V + `{{vault:name}}` 占位符 + exec 时回填 + PreToolUse 拦截读取/PostToolUse 泄露提醒”的自包含实现；不引入外部账号、网络或第三方二进制，符合分享包“不分发凭据与私人服务”的边界。