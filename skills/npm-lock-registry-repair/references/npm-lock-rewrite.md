# 锁文件前缀改写脚本参考

内网地址用占位符；实际使用时从现场配置取值，不写入技能。

## 1. 统计与备份

```bash
cp package-lock.json package-lock.json.bak
sha256sum package-lock.json > package-lock.sha256
grep -c '<internal-registry-prefix>' package-lock.json   # 预期条数
```

## 2. 整体改写前缀

```js
// rewrite-lock.cjs <lock> <from-prefix> <to-prefix>
const fs = require('fs');
const [file, from, to] = process.argv.slice(2);
if (!file || !from || !to) { console.error('usage: rewrite-lock.cjs <lock> <from> <to>'); process.exit(2); }
const raw = fs.readFileSync(file, 'utf8');
const parts = raw.split(from);
const n = parts.length - 1;
if (!n) { console.error('prefix not found: ' + from); process.exit(3); }
fs.writeFileSync(file, parts.join(to));
console.log('replaced=' + n);
```

- `from` 是完整内网仓库前缀（含 `/repository/<repo>/`），不是只到主机名。
- `to` 是公网 registry 前缀（如 `https://registry.npmjs.org/`）。
- 断言 `replaced` 等于第 1 步的计数；不等就停。
- 只改前缀，不动 `integrity` 与版本号。

## 3. 安装与还原

```bash
node rewrite-lock.cjs package-lock.json '<internal-prefix>' 'https://registry.npmjs.org/'
npm ci --registry=https://registry.npmjs.org/ > npm-ci.log 2>&1; echo EXIT=$?
cp package-lock.json.bak package-lock.json
cmp package-lock.json package-lock.json.bak && echo LOCK_IDENTICAL
```

- 旧工具链加 `NODE_OPTIONS=--openssl-legacy-provider`。
- 必要时 `--legacy-peer-deps --ignore-scripts` 并记录。
- 退出码先落日志再看；不要用 `| tail` 吞码。
- 还原后 `git diff -- package-lock.json` 必须为空。

## 4. 复验

- 关键包目录存在（如 `node_modules/webpack`）。
- 构建/启动成功，记录真实 BUILD_EXIT。
- 负对照：原 lock 重试应仍失败，或说明私服已恢复。