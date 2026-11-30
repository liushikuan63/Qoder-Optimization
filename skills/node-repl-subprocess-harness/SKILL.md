---
name: node-repl-subprocess-harness
description: "Qoder 沙箱 Bash 起不了子进程时，用 mcp__node-repl__node_repl 做真实验收：REPL 里 process/require 均 undefined（只能 await import），nodeRepl 是内置全局、tmpDir 已是目录本身；夹具建在 tmpDir 子目录、GBK/CRLF 用 Buffer.from(s,'latin1')、spawnSync 用解释器绝对路径+最小 env+utf8、断言只认 .status/.stdout/.stderr、变异前后核 md5。触发词：验收脚本退出码、夹具测试、node_repl 验收、子进程受限。"
---

# node_repl 子进程验收 harness

## Overview

沙箱 Bash 起不了子进程时，在 `mcp__node-repl__node_repl` 里搭「夹具 → 运行 → 断言 → 变异 → 清理」验收管线，产出可失败的退出码证据。典型场景：验收脚本判据（夹具用例、退出码红绿、变异验证）。

REPL 环境本身的基础坑（`nodeRepl` 是内置全局、tmpDir 结构、`process`/`require` 禁用、模块只能 `await import`）已并入本文末「合并自 node-repl-isolated-subprocess-harness」一节，本技能不再外指。

## 自带脚本与 .mjs 扩展名

`scripts/repl-boot.mjs` 是整段粘贴进 REPL 的启动 cell——包含 harness 对象定义、plan() 门、normalize、清理等全部基础设施。用 `.mjs` 而非 `.js`：强制 ESM 解释，顶层 `await import(...)` 不依赖任何 `package.json` 的 `type` 字段；同时向读者表明动态导入不是变通方案而是此处的正常加载机制。错误模式表见 `references/failure-modes.md`（14 条已验证的踩坑记录）。

## 固定管线（六步，全部在 REPL cell 里跑）

### 1. 建夹具目录

```js
const fs = await import('node:fs');
const cr = await import('node:crypto');
const cp = await import('node:child_process');
const DIR = nodeRepl.tmpDir + '/credtest-<用途后缀>';
fs.mkdirSync(DIR, { recursive: true });
nodeRepl.write('READY ' + DIR);
```

一个验收批次一个独立子目录；`nodeRepl.tmpDir` 已是 node-repl-XXXX 目录本身，不要在它下面再拼一层重名路径。

### 2. 写夹具（字节级）

中文 / GBK / CRLF 用例一律按字节写，不走字符串直写：

```js
fs.writeFileSync(DIR + '/dup-clean.yml', Buffer.from('\xC4\xE3\xBA\xC3\r\npassword: x\r\n', 'latin1'));
```

`latin1` 是字节直通写法——把目标字节序列写成 `'\xNN'` 形式的字符串再交给 `Buffer.from(s, 'latin1')`，GBK 双字节与 `\r\n` 都能原样落盘；用 utf8 字符串直写 GBK 用例会变成替换字符，判红用例就废了。

### 3. 定义执行器（var + 换新名）

REPL 顶层 `function` 声明跨 cell 持久，重贴必报 `SyntaxError: Identifier 'run' has already been declared`。执行器一律 `var` + 独立名：

```js
var execF1 = function(args) {
  const r = cp.spawnSync(NODE, [SCRIPT, ...args],
    { cwd: DIR, env: ENV, encoding: 'utf8', shell: false });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || ''),
           err: r.error ? String(r.error) : null };
};
```

- 每次重定义就换后缀（execF1 → execF2）。
- 返回对象里的 `out` 是**自己发明的字段**；spawnSync 真正有的只有 `.status / .signal / .output / .stdout / .stderr / .error`。下游把它当原生字段读 `.out.split(...)` 就是 `TypeError: Cannot read properties of undefined (reading 'split')`——包装字段名与原生字段名分开看。

### 4. plan() 门 + 运行与断言

运行前先用 `plan()` 注册每个用例的期望退出码——这是「定义了什么」和「实际跑了什么」之间的门：

```js
harness.plan('dup-clean', 1);    // 期望退出码 1
harness.plan('dup-missing', 0);  // 期望退出码 0
```

`plan()` 的作用：`run()` 执行时自动从 plan 里查 `expected` 挂到结果上；`report()` 会分别报 UNPLANNED（跑了但没注册）和 MISMATCH（期望与实际不符）。没过 plan() 门的用例在报告里一目了然，防止"加了 run 但忘了断言"的静默漂移。

运行与断言：

- 解释器用绝对路径（`spawnSync` 不吃 PATH 解析），本机 `D:/software/node24/node.exe`；换机器先探测 node 安装路径再复跑。
- `env` 显式传最小对象，不传则子进程起不来或行为漂移：`{ SystemRoot: 'C:\\Windows', PATH: 'D:\\software\\node24;C:\\Windows\\system32' }`。
- `encoding: 'utf8'` 读子进程 stdout——夹具按字节写的 GBK 无所谓，**输出必须 utf8 解码**；包装函数第一版设 latin1 时中文断言全失配。
- 断言读 `.code`（即 `r.status`）与解码后的 stdout 文本。
- **.cmd / .bat 脚本**须设 `shell: true` 并在 env 里传 `COMSPEC` + `PATHEXT`（`harness.shellEnv` 已含）；不设则 `spawnSync` 找不到 `cmd.exe`，报 `ENOENT`。直接调 `.exe` 不需要 shell，用 `harness.env` 即可。

### 5. 变异验证（证明判据会失败）

- patch 前后对被测脚本做 md5 基线，确认被改的只是变异副本、本体未动：

```js
var md5 = function(p) { return cr.createHash('md5').update(fs.readFileSync(p)).digest('hex'); };
var realMd5Before = md5(SCRIPT);  // 变异副本另存 MUT，不动本体
```

- 把判红断言摘掉（如改成 `if (false) risks.push(...)`）后同一夹具必须不再判红——不再红的变异才算断言有效，恒绿是假绿。

### 6. 清理复验

```js
fs.rmSync(DIR, { recursive: true, force: true });
var left = fs.existsSync(DIR) ? fs.readdirSync(DIR) : 'GONE';
nodeRepl.write('cleanup=' + left);
```

`rmSync` 不报错不算数——必须用 `existsSync` 复验目录消失（期望打印 `GONE`），并扫一遍 `nodeRepl.tmpDir` 确认无本批次残留。

## 本机环境参数

- NODE：`D:/software/node24/node.exe`（本机绝对路径；其他环境先探测）
- ENV：`{ SystemRoot, PATH }` 最小集，PATH 至少含 node 所在目录与 `C:\Windows\system32`
- 合成测试值前缀：`Zz9-FAKE-*`，禁止真实凭据或生产库

```js
var NODE = 'D:/software/node24/node.exe';
var ENV = { SystemRoot: 'C:\\Windows', PATH: 'D:\\software\\node24;C:\\Windows\\system32' };
```

## 可失败判据写法

每个用例一行：夹具名 + 完整命令行 + 期望退出码 + 实际退出码；红绿对照与变异验证都要给（断言口径纪律见 `verify-before-claim` / `falsifiable-partition-assertions`）。stdout 零泄露：测试值是合成串也要脱敏——被测脚本的输出只允许长度 / 结构 / sha256(12) 指纹，不打印值本身。

---

## 合并自 node-repl-isolated-subprocess-harness（2026-10-22 收敛，能力全量并入）

# Node REPL 隔离子进程 harness

## Overview

当 `Bash` 工具能跑但**起不了子进程**（或拿不到本轮独占的退出码）时，改用 `mcp__node-repl__node_repl` 在持久 REPL 里 `spawnSync` 真实命令，把「构建 / 脚本 / 夹具 / 断言」全部跑成能失败的退出码，而不是靠读代码宣布通过。本技能只管**执行管道**，不管断言该怎么设计。

## 何时用

- 要拿真实退出码 / stdout 做验收，而 `Bash` 侧子进程不可用或被沙箱拦
- 要在同一次 REPL 会话里分步搭夹具、跑被测脚本、复跑同一套断言
- 夹具需要**精确字节**（CRLF、GBK、无尾换行），或子进程输出含中文需要正确解码
- 需要把子进程环境收敛成最小集，避免继承整份用户环境（含凭据类变量）

不适用：改已存在技能自带脚本的取证改造走 `skill-bundled-script-falsifiable-fix`；判据本身怎么设计走 `verify-before-claim` / `falsifiable-partition-assertions`；文本被 shell 吃掉走 `safe-text-editing`；`Bash` 正常可用时不必启用本技能；**不得用本 harness 绕开平台对某个通道的强制权限确认**——那个门要求用户回复时，就停下来要回复。

## 三条反直觉事实（均为本机实测取值，非推测）

| 事实 | 实测证据 | 后果 |
|---|---|---|
| `nodeRepl` 已被 REPL 占用，键为 `cwd / homeDir / tmpDir / write / emitImage / getHeapStatus / signal` | `Object.keys(nodeRepl)` 实测返回上述 7 项 | 自建同名对象会覆盖 `write`，之后**表达式结果与输出全拿不到**（不是报错，是静默失聪） |
| `nodeRepl.tmpDir` 就是 `node-repl-*` 目录**本身** | 实测 `D:\Temp\qoder-node-repl\node-repl-JQ1DUB`，`os.tmpdir()` 为 `D:\Temp` | 再 `path.join(tmpDir, 'node-repl-JQ1DUB')` → `ENOENT: no such file or directory, scandir ...` |
| 普通表达式的结果**不会**回传，必须显式输出 | `nodeRepl.write(...)` 与 `console.log(...)` 都能出现在返回的 `output` 里 | 只写 `JSON.stringify(x)` 结尾 → 拿到空输出，误判成"没数据" |

## 步骤

1. **一次探针确认 Bash 不可用**（只试一次，不在两个通道间反复试）：让 `Bash` 跑一条需要子进程的命令并回显退出码；拿不到就切 REPL。
2. **贴 boot**：把 `scripts/repl-boot.mjs` 全文作为一个 cell 送出，得到全局 `harness`。该文件幂等，重复粘贴不会重开临时目录。
3. **夹具**：文本走 `harness.writeUtf8`，精确字节走 `harness.writeBytes` / `writeLatin1`。
4. **跑被测命令**：`harness.run(exe, args, opts)` 或 `harness.runNode(src)`，用返回的 `code / out` 写断言。
5. **打印验收**：`harness.emit(JSON.stringify(harness.report(), null, 1))`。
6. **清理并复验**：`harness.cleanup()` 返回残留清单，断言等于 `[]`。

## 六条硬规则

| # | 坑 | 现象 | 做法 |
|---|---|---|---|
| 1 | 抢占 `nodeRepl` 这个名字 | 后续 cell 输出凭空消失 | harness 对象一律用别的名字（boot 脚本用 `harness`）；要临时目录就 `harness.mkTmp()`，别动内置 `tmpDir` |
| 2 | 再拼一层临时目录 | `ENOENT ... scandir '...\node-repl-XXXX'` | 路径只在一个地方拼；列残留直接 `fs.readdirSync(harness.tmpDir)` |
| 3 | 顶层 `const` / `function` | `SyntaxError: Identifier 'x' has already been declared` | 全部 `var` 或换新名；boot 写成幂等（`typeof harness === 'object' && harness.tmpDir` 即复用） |
| 4 | 以为有 `require` / `process` | `require` 与 `process` 的 `typeof` 实测都是 `undefined` | 内置模块用 `await import('node:fs')`；子进程要什么环境变量就**手搓进 env 对象**，别读 `process.env` |
| 5 | 读 `r.out` | `TypeError: Cannot read properties of undefined (reading 'split')` | `spawnSync` 只有 `status/signal/output/stdout/stderr`；用 boot 的 `normalize()` 换成 `{code,stdout,stderr,out,failed}` |
| 6 | 编码口径混用 | 中文断言假失败 / 字节数对不上 | 写：精确字节走 `latin1` 或 `Buffer`；读：子进程 `stdout` 走 `utf8`。两端不要同一口径一把梭 |

## 字节与编码

`writeLatin1(name, s)` 把**每个字符写成一个字节**，码点 > 0xFF 的字符被静默截断。所以：

- 要放 GBK 双字节（如「中」= `D6 0D`）→ 用 `writeBytes(name, [0xd6, 0x0d])`，别用 `writeLatin1('中')`。
- 要精确的 `\r\n` / 无尾换行 → `writeBytes` 或 `writeLatin1` 都行（都是 `<=0xFF` 的单字节）。
- 子进程输出解码：`harness.run` 已按 `utf8` 取 `stdout`；若被测程序输出 GBK，`utf8` 会乱码，先 `run` 拿 Buffer 再 `new TextDecoder('gbk').decode(buf)`。别把"输出乱码"当成"程序没输出"。

## 隔离与解释器

- `env` 只放 `SystemRoot` 与 `PATH`（boot 默认）。需要 `.cmd` / `.bat` / shell 内建命令时传 `{ shell: true }`，boot 会补 `COMSPEC / ComSpec / PATHEXT`。
- 解释器写绝对路径。**不要用「裸命令名能不能跑」推断绝对路径可用**：实测同一 env 下绝对路径 `node.exe` 起得来，而 `where node` 返回 1——两者查表口径不同。
- 子进程 `cwd` 默认落在 harness 临时目录，避免把中间产物写进项目树。

## 可失败验收模板

```js
harness.resetAsserts();
var ok = harness.runNode('process.exit(0)');
var bad = harness.runNode('process.exit(3)');
var noExe = harness.run('D:/nope/node.exe', ['-e', 'x']);
harness.assert('exit0 拿到 0', ok.code === 0, ok.code);
harness.assert('exit3 拿到 3（判据能失败，不是恒 0）', bad.code === 3, bad.code);
harness.assert('不存在的 exe 必判红', noExe.failed && noExe.error.indexOf('ENOENT') === 0, noExe.error);
harness.assert('结果对象确有 out', typeof ok.out === 'string');
harness.emit(JSON.stringify(harness.report()));
```

`report()` 在零断言时返回 `NO-ASSERTIONS`（不返回 GREEN）——"跑了一遍但没断"必须判不出来。红/绿之外还要有**负对照必红**那一格（上例第三条），否则无法区分 harness 本身失效与被测对象有问题。

## 机器相关默认值

`scripts/repl-boot.mjs` 顶部 `NODE_EXE_CANDIDATES` / `PATH_DIRS` 是本机口径（`D:/software/node24/node.exe`，实测存在；`os.tmpdir()` 落在 `D:\Temp`）。换机器时先跑 `harness.emit(JSON.stringify(harness.probe()))`；两个候选都不存在时 boot 直接抛错，绝不静默改用 PATH 查找。

## Resources

- `scripts/repl-boot.mjs`：boot cell，提供 `harness.run / runNode / writeUtf8 / writeBytes / writeLatin1 / readUtf8 / readLatin1 / hexdump / assert / report / mkTmp / listTmp / cleanup / probeNode / emit`。`node --check` 通过（因此后缀用 `.mjs`，顶层 `await` 才不被当语法错误）。
