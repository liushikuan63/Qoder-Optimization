---
name: windows-hidden-autostart-daemon
description: Windows 上把本地 Node 小程序常驻为「隐藏窗口+退出后自动重拉」的四步流水线：只读取真实 node 路径与端口占用，生成 CRLF 的 VBS（反斜杠与引号由脚本负责），临时件写非系统盘、经批准复制进 Startup，wscript 拉起并 kill 子进程验证重拉；含 bash 引号吃反斜杠、EBUSY、EADDRINUSE 三坑与端口+请求双重验收、停用回退。触发词：Windows 隐藏自启、Startup 常驻、崩溃重拉、wscript 拉起、重复守护抢端口。
---

# Windows 隐藏自启与崩溃重拉守护

## 边界（先确认再动手）

- 写 Startup = 修改当前用户的开机自启，属**独立批准项**；默认只生成并校验 VBS，不复制进 Startup、不拉起进程。用户明确要求"配上自启"才进入第 3–4 步。
- 只针对**本机回环**的本地小程序（`127.0.0.1:<port>`）。生产/核心服务一律不套用本流程。
- Startup 目录只能位于 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup`（随系统盘），落地前如实说明"会在 C 盘新增一个几 KB 的 .vbs"；其余临时件、日志与备份走获准的非系统盘。
- 凭据不进 VBS、脚本与汇报；需要密钥时由被守护程序自己从本机凭据文件读。

## 第 1 步 · 现场取证（只读）

```bash
node -e 'const p=process.env;console.log(JSON.stringify({node:process.execPath,appdata:p.APPDATA,startup:p.APPDATA+"\\Microsoft\\Windows\\Start Menu\\Programs\\Startup"}))'
netstat -ano | grep -i ":<端口>.*LISTENING"          # 先看端口有没有人占
```

- 判据：拿到本轮真实的 `node` 绝对路径与 Startup 目录实际存在性；端口已被占用时先确认是不是旧实例或别的进程，**不要**直接 `taskkill /IM node.exe` 这类宽匹配。
- 停旧实例按端口预览 PID 再精确结束（先列命中清单、挑一条不该命中的做负对照）。

## 第 2 步 · 生成 VBS（用脚本，不手搓、不经 shell）

```bash
node ~/.qoder/skills-library/windows-hidden-autostart-daemon/scripts/gen-startup-vbs.cjs \
  --node "<第1步的真实 node 路径>" --script "<被守护脚本绝对路径>" \
  --out "<获准的非系统盘目录>" --name <Label> --interval 10
```

产物是 `<out>\<Label>.vbs`（CRLF）：`sh.Run cmd, 0, True` 隐藏窗口阻塞运行，退出后 `WScript.Sleep interval*1000` 再拉起。自证：`node ... --selftest`（含路径含空格、含反斜杠、含双引号三种输入的正例与"缺参数必须退出 2"的负对照）。

## 第 3 步 · 复制到 Startup（需本轮明确批准）

用 Node 复制，**不要**在 Git Bash 里用双层引号的手写命令——反斜杠会被 shell 吃掉一层，wscript 弹出错误对话框卡住（实测两次失败）：

```bash
node -e 'const fs=require("node:fs");const os=require("node:os");const path=require("node:path");const src=process.argv[1];const dir=path.join(process.env.APPDATA,"Microsoft","Windows","Start Menu","Programs","Startup");try{fs.copyFileSync(src,path.join(dir,path.basename(src)));console.log("COPY_OK "+path.join(dir,path.basename(src)));}catch(e){console.error("COPY_FAIL "+e.code);process.exit(1);}' "<第2步的 VBS 路径>"
```

- 坑：直接往 Startup 目录写文件可能 `EBUSY`（资源管理器/索引正在持有目录）。解法是**先在别处生成完整文件，再一次性 `copyFileSync`**；仍 `EBUSY` 就换名复制并记录，不做重试轰炸。
- 重复守护：先只读列出 Startup 下同名/同 Label 的既有 `.vbs`，确认归属后再处理，别覆盖别人在途的守护。

## 第 4 步 · 真机验收（判据都要能失败）

```bash
node -e 'const{spawn}=require("node:child_process");const path=require("node:path");const vbs=path.join(process.env.APPDATA,"Microsoft","Windows","Start Menu","Programs","Startup","<Label>.vbs");const c=spawn("wscript.exe",[vbs],{detached:true,stdio:"ignore"});c.unref();console.log("LAUNCHED pid="+c.pid)'
```

1. **正例**：请求 `http://127.0.0.1:<端口>/<健康路径>` 返回预期内容；端口出现在 `LISTENING` 且 PID 是本轮拉起的子 node。
2. **重拉判据**：只杀该子 node 的 PID，等待 ≤ `interval + 2` 秒复验端口与请求都恢复（实测 12 秒窗口内恢复）。杀不到正确 PID 判 FAIL，不算通过。
3. **负对照**：请求一条故意编造的路径必须返回"不存在"形态（与正例不同形），否则说明响应来自别处。
4. **自启判据**：`.vbs` 已落在 Startup 且内容与第 2 步产物逐字节一致（`sha256` 比对）。开机生效属未验证项——**不重启就不声称已验证**，如实标注。

## 替换 / 重启被守护的服务（改完代码要真的生效）

「修好了却没生效」几乎都发生在这一段：磁盘已是新版，进程仍是旧版，或两个守护抢同一端口。

1. **先只读枚举，再动手**：列出现有 wscript 与子 node（含命令行与启动时间），并按端口取监听 PID。禁止 `taskkill /IM node.exe`、`pkill -f node` 这类宽匹配——同机还有 CuaDriverServe 等同类守护。
2. **停的顺序是守护在前**：先停 VBS/wscript，再按精确 PID 停 node；反过来会落在重拉窗口内被立刻拉起来。

```bash
pwsh='C:/Program Files/PowerShell/7/pwsh.exe'
"$pwsh" -NoProfile -Command 'Get-CimInstance Win32_Process -Filter "Name=''node.exe'' OR Name=''wscript.exe''" | Select-Object ProcessId,CreationDate,CommandLine | Format-List'
netstat -ano | grep -i ":<端口>.*LISTENING"
"$pwsh" -NoProfile -Command 'Stop-Process -Id <精确PID> -Force'
```

- 坑：Git Bash 里 `cmd /c "taskkill /F /PID x"` 会进交互态静默不执行；改用 pwsh7 的 `Stop-Process`。
- 坑：双引号的 PowerShell 里 `$_.OwningProcess` 会先被 bash 展开成 `\extglob`（拿到空值，随后按空 PID 循环）——整条 `-Command` 用**单引号**包裹，或落 `.ps1` 再跑。
- 坑：后台任务停止工具（TaskStop）只收掉外层，**杀不掉进程树**；残留要按端口取 PID 逐个核对命令行后清理。
3. **重启守护**：`wscript <Startup 里的 VBS>`（第 4 步的拉起命令）。
4. **确认加载的是新代码**：比对服务健康端点回显的版本与磁盘文件 `sha256` 前 12 位；不一致＝仍在跑旧进程，先解决加载再谈逻辑缺陷（判据链见 `verify-before-claim`）。
5. **重复守护接管**：同 Label 被起两次会抢端口，形成"每 interval 秒一个必死进程"的风暴。被守护程序侧应捕 `EADDRINUSE` 保活并按间隔重试绑定，前一实例退出后自动接管；只靠 VBS 重拉不解决风暴。
6. **收尾核对**：旧 PID 不再监听、该端口只有一个新 PID、`LISTENING` 行归属本轮进程；然后走第 4 步的正例/负对照验收。

## 停用与回退

先只读预览 PID、精确结束由守护拉起的 node 与 wscript，再删 `.vbs`（只删本轮自己复制进去的那个文件，不删目录、不用通配）。

```bash
node -e 'const fs=require("node:fs");const path=require("node:path");const f=path.join(process.env.APPDATA,"Microsoft","Windows","Start Menu","Programs","Startup","<Label>.vbs");if(fs.existsSync(f)){fs.unlinkSync(f);console.log("REMOVED "+f);}else console.log("ABSENT "+f)'
```

## 常见坑对照

| 现象 | 根因 | 处置 |
|---|---|---|
| wscript 弹错误对话框卡住 | shell 双层引号把 `\\` 吃成 `\`，路径断裂 | 路径由生成脚本写入，复制/删除都走 Node |
| `EBUSY` 写不进 Startup | 目录被资源管理器/索引短暂占用 | 先异处生成、再 `copyFileSync`；必要时换名 |
| 端口起不来又不断重启 | 两个守护抢同一端口 | `EADDRINUSE` 应保留进程并按间隔重试绑定，而不是退出后被无限重拉 |
| 看起来在跑但不转发 | 守护只证明进程活着 | 必须用端口 + 实际请求双重验收 |
