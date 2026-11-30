# 常见凭据模式清单

本文档列出 `secret-scan.cjs` 检测的凭据模式，与脚本中的 `SECRET_PATTERNS` 数组同步维护。

## 高危模式（severity: high）

### 1. 硬编码密码赋值
- **正则**: `(?:password|passwd|pwd)\s*[=:]\s*['"][^'"]{8,}['"]`
- **示例**:
  ```javascript
  const password = "<EXAMPLE_PASSWORD>";
  db.password = '<EXAMPLE_VALUE>';
  ```
- **修复**: 移至环境变量或凭据管理器

### 2. 硬编码 API Key
- **正则**: `(?:api[_-]?key|apikey)\s*[=:]\s*['"][A-Za-z0-9_\-]{16,}['"]`
- **示例**:
  ```python
  api_key = "sk-<EXAMPLE_KEY>"
  ```
- **修复**: 使用环境变量 `process.env.API_KEY`

### 3. 硬编码 Token
- **正则**: `(?:token|access[_-]?token|auth[_-]?token)\s*[=:]\s*['"][A-Za-z0-9_\-\.]{20,}['"]`
- **示例**:
  ```javascript
  const accessToken = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...";
  ```
- **修复**: 从认证服务动态获取

### 4. 硬编码 Secret
- **正则**: `(?:secret|client[_-]?secret)\s*[=:]\s*['"][^'"]{16,}['"]`
- **示例**:
  ```yaml
  client_secret: "<EXAMPLE_SECRET>"
  ```
- **修复**: 使用密钥管理服务（KMS）

### 5. 含密码的连接字符串
- **正则**: `(?:mongodb|postgres|mysql|redis):\/\/[^:]+:[^@]+@`
- **示例**:
  ```
  mongodb://admin:<EXAMPLE>@localhost:27017/mydb
  ```
- **修复**: 使用环境变量 `process.env.DATABASE_URL`

### 6. .env 文件中的秘密
- **正则**: `^(?:DB_PASSWORD|API_KEY|SECRET_KEY|ACCESS_TOKEN)=.+$`
- **示例**:
  ```
  DB_PASSWORD=SuperSecret123!
  API_KEY=<EXAMPLE_KEY>
  ```
- **注意**: .env 文件应加入 `.gitignore`，不应提交到版本控制

## 严重模式（severity: critical）

### 7. 私钥块
- **正则**: `-----BEGIN (?:RSA |EC |DSA )?PRIVATE KEY-----`
- **示例**:
  ```
  -----BEGIN RSA PRIVATE KEY-----
  MIIEpAIBAAKCAQEA...
  ```
- **修复**: 立即从代码中移除，使用密钥管理服务

### 8. AWS Access Key ID
- **正则**: `AKIA[0-9A-Z]{16}`
- **示例**:
  ```
  AKIAIOSFODNN7EXAMPLE
  ```
- **修复**: 使用 IAM 角色或 AWS Secrets Manager

## 中危模式（severity: medium）

### 9. Base64 编码的秘密
- **正则**: `(?:password|secret|token|key)\s*[=:]\s*['"][A-Za-z0-9+\/]{20,}={0,2}['"]`
- **示例**:
  ```javascript
  const secret = "<EXAMPLE_BASE64>"; // 需人工确认是否为真实凭据
  ```
- **注意**: 可能是误报，需人工确认

## 模式维护

- 新增模式时同步更新 `scripts/secret-scan.cjs` 和本文档
- 定期审查误报率，调整正则表达式的精确度
- 对于特定技术栈（如阿里云、腾讯云），可添加专用模式
