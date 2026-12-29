# Qoder 领域插件选装指南

“已经改好了。”看到这句话，我经常还想问一句，**那我现在打开自己手上这个版本，能看见什么变化？**

比如一个订单页面一直在转圈。做前端的人想知道哪段脚本没加载，负责上线的人想知道请求到了哪台机器，接手项目的人可能连上次查到哪儿都得重新翻。把三个人要用的东西一次装齐，轮到自己时，还得先挑一遍。所以我把分享包里能独立用的部分拆开了。

我会先挑一个最近反复碰到的问题，拿手上的项目试一次。等碰到下一个具体问题，再加一个。已经选好可以[直接看安装和更新](#安装和更新)。

**以前装过完整分享包？** 从[已有分享包怎么换成插件](#已有分享包怎么换成插件)开始。旧文件先留着，安装器会用它们核对你改过哪些内容。

| 手头的事 | 我会先装 | 什么时候再加一个 |
|---|---|---|
| 接手别人做了一半的需求 | `qo-continuity` 找到停在哪儿 | 还拿不准要改到什么程度，加 `qo-planning` |
| 做一页前端 | `qo-frontend` 把操作走通 | 要比对改版前后的画面，加 `qo-design` |
| 给 Java 服务加接口 | `qo-java` 改服务 | 要给别人联调，加 `qo-api`。读写结果对不上，再看 `qo-data` |
| 做微信小游戏 | `qo-wechat` 调试小程序和小游戏 | 想知道玩家第几天开始卡关，加 `qo-game-design` |
| 准备交付 | `qo-testing` 检查测试能不能抓到错误 | 要看用户端的结果，加 `qo-acceptance`。要交接整个项目，再看 `qo-readiness` |
| 只想把一堆数据交给同事 | `qo-office` 做成能筛选、能核算的表格 | 整理现成数据，单装这一个就够了 |

标有「手记」的段落来自技能里记录的排查经历，其余是按常见问题写的示例。引用框里是我会怎么问，换成你的项目、文件和目标就能试。插件给 Qoder 提供做事的方法和随包工具。能跑到哪一步，取决于手上的代码、数据、运行环境和你允许它做的事。

## 把事情说清楚，接着往下做

### qo-planning · “把导出去掉”，要删到哪儿？

我说的可能只是先把按钮藏起来。要是把接口也删了，第二天定时出报表的人才会发现。碰到这种话，我希望 Qoder 先查谁还在用，剩下那个必须由我拍板的问题，再来问我。

> /qo-planning:clarify 订单页的导出先去掉。查一下还有谁在调用，帮我把这句话说清楚，先别改代码。

你会拿到一段能交给开发的需求，点明动哪个入口、保留哪些调用、改完怎么验。要把整个流程谈透，可以再用 `/qo-planning:grill-me`。[需求拆解](../skills/deliver-prd/SKILL.md)

### qo-engineering · 改一行，谁会跟着受影响？

把“等待付款”改成“待支付”，看上去是改四个字。我更关心的是，有没有人把这几个字当成了程序判断的条件。导出表、旧客户端和下游报表都值得翻一下。

> 我准备改订单状态的显示文案。沿着这个字段查到接口、存储和报表，标出哪里按文字判断，哪里用状态码。

看评审结果时，可以顺着文件位置逐个确认哪些地方只改显示，哪些要兼容旧值，以及哪几个入口要补测。[改动影响排查](../skills/blast-radius/SKILL.md)

### qo-continuity · 昨天做到哪儿了？

换个聊天，最耗时间的是重新分辨“已经做了”和“说过要做”。尤其上一轮说测试通过了，磁盘上还有半份改动时，我想先知道那次测试跑的是哪一份。

> 接着昨天的导入任务。用我提供的交接记录、工作区和测试日志对一下，告诉我哪一步可以接着做。

你会看到上次的结论分别能对应到哪些文件、版本和运行记录。如果只找到旧版本的测试，下一步就很具体了，先在当前版本补跑那一项。[接续状态核对](../skills/continuation-state-audit/SKILL.md)

## 测过了，交给别人真的能用吗？

### qo-testing · 少写一章，测试居然还全过了

假如检查器从文档里读出九个标题，再检查这九个标题在不在，漏掉的第十章就永远查不出来。我喜欢在写完测试后故意弄坏一处，看看它到底会不会报错。

> 按需求里的十章做一份独立清单。在临时副本里删掉第六章，跑一次检查，再用完整版本跑一次。

理想的结果很容易认，少一章时点名第六章、返回失败，完整时通过。两次都通过，就知道该修哪条断言了。[漏章的反例](../skills/falsifiable-partition-assertions/SKILL.md)

### qo-acceptance · 鼠标松开了，东西落下去了吗？

把图标拖进内嵌地图，日志里有 `drop`，接口也回了 200。可我关心的是，地图上到底多没多出那个点。这一步在跨窗口、跨框架拖放时尤其容易漏。

> 从左边拖一个标记到右边的地图。记下落点和新增对象，刷新后再找它。顺手试一次拖到地图外面。

浏览器可用时，可以对照操作前后的画面、对象数量和保存结果，看出问题出在拖动、落点还是保存。需要查库时再为验收代理配置 `dbhub`。[跨帧拖放](../skills/cross-frame-drag-drop-verification/SKILL.md)

### qo-readiness · 明天换个人值班，他敢按这份文档上线吗？

导入五千行，第两千行出错。前面写进去的还在吗？值班同事再点一次会不会重复？如果交付文档里只写了“支持批量导入”，最后还是得把开发叫回来。

> 拿订单导入做一次交接演练。查中断、重试和回滚，有现成测试就跑，把缺的步骤写进交接文档。

能查到的行为会带上代码或测试出处，没条件演练的地方会写明缺什么。下一个人能照着复查，也能看出上线前还欠哪几项。[生产就绪清单](../skills/production-readiness-audit/references/checklist.md)

## 页面做出来以后

### qo-frontend · 用鼠标没事，按几下 Tab 就迷路了

做弹窗的时候，我会把鼠标放到一边。要是按第三下 Tab 就跑到了弹窗背后，或者关闭后又得从页头一路按回来，表单再好看也很难用。

> 用键盘走一遍新增地址，从打开弹窗、填错手机号，到改正、保存和关闭。再试一次按 Esc 退出。

可以拿到一条可复现的操作顺序，看到焦点在哪一步跑偏、错误提示有没有关联到输入框，以及改完以后焦点回到了哪儿。[键盘和焦点检查](../skills/local-frontend-a11y/SKILL.md)

### qo-design · 两张截图看着差不多，为什么新版得多滚一屏？

我看改版图，习惯先找最常点的那个按钮。大显示器上它还在原处，换成矮一点的笔记本，标题换了两行，按钮就被挤到了屏幕外。

> 打开同一笔订单，用相同的数据和缩放，对比新旧两版在 1366×768 和 1440×900 下的首屏。帮我找出是哪一块把确认按钮挤下去了。

有可运行的旧版和新版，就能留下成对截图和具体的布局差异。调小间距后，用原来的窗口尺寸再看一次，能直接判断有没有少滚那一屏。[视觉比对](../skills/visual-parity/SKILL.md)

## 写服务，做联调

### qo-api · 接口文档里这个“必填”，谁定的？

**手记。** 我曾经把一个编辑接口写成了 GET，回头读页面里的调用代码，发现人家发的是 POST。查一个 Umi 项目时，光一条搜索结果就有几十 KB，原来 `appData.json` 里嵌了整份源码。现在我会先找到页面真正调用的函数，再追到服务端。比如手机号旁边画了颗星，真把这个字段省掉，服务端会拦吗？

> 整理创建订单接口。帮我查手机号省略、传空串、格式不对时分别会怎样，把依据和请求示例放在一起。

联调的人能直接查到请求怎么写、校验在哪一行、出错时返回什么。代码里找不到的约束会留给双方确认。[手记出处与文档检查方法](../skills/api-doc-from-code-evidence/SKILL.md)

### qo-java · 日志里那句 Started，是哪次启动留下的？

**手记。** 有一次换完 JAR，在日志里一搜，`Started` 明明白白写在那儿。再看服务状态，`failed`，`MainPID=0`。进程早就没了。原来日志一直往后追加，搜到的是上一次启动留下的记录。现在我会先记下换包时间，只看那之后新写进去的几行。

> 测试环境刚换了 JAR。核对包、进程和这次启动时间之后的日志，再访问一个业务接口和一个故意写错的地址。

这样就能把上传的包、现在跑的进程和接口响应对上。连故意写错的地址也返回同一页内容的话，就得再查查请求去了哪儿。[手记出处和另外两次误判](../skills/fatjar-redeploy-verification/references/pitfalls.md)

### qo-node · 换台电脑，npm ci 怎么还在找公司内网？

明明改了 npm 的下载源，安装时还是连到原来的地址。我会先翻 `package-lock.json` 里的 `resolved`。要是里面写死了下载地址，删掉整个锁文件反而很难说清这次到底升级了多少依赖。

> 查一下哪些公开包还指向旧源。在临时副本里只改这些下载地址，试跑 npm ci，核对版本和完整性字段。

你会看到受影响的包、实际安装结果，以及还得走原私有源的依赖。回到团队仓库时也能说清楚改了哪几行。[锁文件修复](../skills/npm-lock-registry-repair/SKILL.md)

### qo-python · 一个请求在等文件，怎么连健康检查都慢了？

给函数写上 `async def` 很容易。里面有一步同步读文件或等外部服务，其他请求也可能跟着等。我会先拿一个快请求陪它跑，看看慢的那一步到底影响了谁。

> FastAPI 导入报表时，同时请求健康检查。沿调用链找可能阻塞的操作，改完用同一份报表再测。

可以对照两次请求的时间线，定位哪段调用卡住了并发处理，再用同样的输入验证改动。[异步调用](../skills/async-python-patterns/SKILL.md)

### qo-rust · 前端测试过了，桌面端点保存还是报错

我会先问，那条测试真的调到了 Rust 吗？前端模拟一个成功返回很方便，代价是参数名拼错、文件写失败、错误传不回来，都可能碰不到。

> 走一遍 Tauri 的保存命令，核对前端传参和 Rust 收到的值。在临时目录试一次正常保存，再试一个无效路径。

结果能落在三个地方，命令有没有收到参数、磁盘上写出了什么、失败后用户看到了什么。缺桌面环境时也能分清哪些只跑到了 Rust 单测。[Rust 与桌面桥接](../skills/local-rust-engineering/SKILL.md)

## 明明成功了，数据去哪儿了？

### qo-data · 页面能查到，打开数据库却一条都没有

碰到同名表，我会忍住先补几条数据的冲动。一个库里好几个 schema 都有 `orders`，页面读的、定时任务写的、我在工具里打开的，恰好可能是三张不同的表。

> 拿这笔订单号查一下。从页面请求追到查询语句和实际连接，再看写入走的哪条路。先只读。

可以把读写各自用的库、schema、表名和配置来源摆到一起。如果还有一段查不到，至少知道该去找哪一份配置，省得往错误的表里补数据。[多 schema 排查](../skills/multischema-data-routing-recovery/SKILL.md)

### qo-messaging · 发送十条，页面只收到八条

如果只看两边各有几条，重发一条、漏掉一条，总数刚好还能对上。我想知道的是，那十条消息里，究竟哪一条走到了哪一步。

> 这是十个预期消息 ID。按发送记录、消费记录和页面收到的事件逐个核对，重复的也列出来。

你会拿到逐条对照。比如第七条发过两次，第九条只查到发送记录，消费端那段日志刚好缺了。这时可以有针对性地补查，先别给所有消息重发一遍。[消息投递核对](../skills/mq-delivery-truth-verification/SKILL.md)

## 发布和排障

### qo-devops · 先别发，这台机器上真有我们的服务吗？

**手记。** 有次按印象选好了应用服务器，一查，上面连目标进程都没有。沿着反向代理往下走，才找到真正跑服务的那台机器。还有一次，数据库连接名和实际连到的主机正好对反了。从那以后，发版前我最想先看一眼请求实际走的路。

> 从用户访问的域名开始，沿代理查到监听进程，再核对服务读的数据库配置。先把这几处对应起来。

在有只读权限的环境里，可以画出一条从入口到进程、再到数据库的路径。拿着它去对发布计划，就知道哪台负责转发，哪台才该换包。[手记出处与核对步骤](../skills/target-host-verification/SKILL.md)

### qo-troubleshooting · 首页返回 200，为什么还在转圈？

浏览器拿到了首页，接下来还要下载脚本、恢复登录、拉第一屏数据。如果主脚本压根没加载，写在脚本里的报错提示也没机会出现。盯着服务端那条 200 很容易把这一段漏过去。

> 在浏览器里从登录走到卡住的页面。按顺序列出最后一个成功的动作、最早出错或一直没回来的请求，以及此时屏幕上有什么。

你可以把浏览器画面和请求记录对上。比如 HTML 正常、主脚本 404，就先查发布目录和缓存。脚本已经运行，首个业务请求还在等待，就顺着那条请求往下找。[页面加载排查](../skills/spa-loading-hang-triage/SKILL.md)

### qo-desktop · 提示下载完成，重开还是老版本

更新器说下载完了，桌面快捷方式打开的却可能是另一份安装。我会先把这次更新的时间记下来，免得把上周的失败日志和今天的下载拼成同一次故障。

> 对齐这次检查更新、下载和安装的记录，再看看快捷方式指向哪里，当前跑的程序文件和“关于”页各是什么版本。

能分辨问题出在没收到推送、下载中断、安装失败，还是启动了旧副本。重试之后，照着同一组路径和版本就能复核。[桌面更新排查](../skills/desktop-update-push-triage/SKILL.md)

## 小程序、游戏和日常办公

### qo-wechat · 云函数已经返回了，用户怎么还等不到客服回复？

我在开发工具里看见一段正确的回复文字，很容易顺手就把这件事划掉。可在小程序客服场景，函数返回了什么，和聊天窗口有没有真的收到消息，中间还隔着一次发送。

> 查一下测试小程序的客服消息，从事件进云函数到发送回复，哪一步有记录？有测试账号时，再从手机上看一次。

可以核对事件绑定、云环境、实际发送调用和接收结果。只有云函数日志时，也能讲清楚还差哪一步真机验证。[小程序消息处理](../skills/miniprogram-development/SKILL.md)

### qo-game-design · 头一天连升三级，为什么升到五级要等到第四天？

看到玩家卡住，我第一反应是多发点金币。可要是只有第五次升级特别贵，多发金币又会让前面几级过得更快。我宁愿先算一张小表。

> 从零级、零金币开始，每天领 100 金币，前五次升级分别花 20、30、40、60、200。允许结余，够钱就升，逐日列出余额和等级。只把最后一次花费调成 150，再算一次。

按每天开头领钱、够钱就升级来算，前三天总共拿到 300。原方案还差 50，改完第三天刚好够。拿这张表就能讨论，值不值得把这一天的等待留给玩家。[成长和消耗模型](../skills/game-numeric-design/SKILL.md)

### qo-office · 数字看着都对，同事一筛选就露馅了

交一份销售表，我会试着做两件事，按日期排个序，再改一笔金额看看合计跟不跟着变。日期写成文本，百分比后面手拼一个符号，乍一看都挺像那么回事，拿去算就麻烦了。

> 把这三笔销售额做成 Excel，12 月 3 日 120 元、12 月 1 日 100 元、12 月 2 日 150 元。按日期升序排列，用公式算合计和每天比前一天涨跌了多少，第一天的涨跌幅留空。冻结表头，加上筛选。

拿到表后，打开来把 3 日那笔 120 改成 180。合计应该从 370 变成 430，最后一天也应该从跌 20% 变成涨 20%。两处都跟着变，同事下次改数字就省心了。[Excel 导出示例](../skills/excel-export/SKILL.md)

## 安装和更新

### 第一次装，先选平时常做的事

只想用通用规则和它直接用到的工具，我会下载文件名以 `-rules.zip` 结尾的规则版，整套安装。想自己挑领域，就用完整版 `Qoder-Optimization-<版本>.zip`。里面备齐了 21 个插件，以后想多装一个，重新打开安装器就行。

Windows 双击 `install.cmd`，其他系统在解压目录运行 `node scripts/install-package.cjs`。首次打开完整版，安装器在本机读取目标客户端的 `skills-usage.jsonl`，按近 90 天的记录推荐使用最多的三个领域，列出次数和常用技能。比如最近我常改 Java 接口，推荐里有 `qo-java` 和 `qo-api`。回车就采纳，想顺手装数据库工具，可以输入 `+qo-data`。

新电脑上还没记过使用习惯，我会看菜单选一件常做的事。输入 `1` 就选 Java、接口和数据库，输入 `2,qo-office` 就选页面开发组合，再加办公插件。输入 `list` 能看所有插件，直接输入名称也行。想先试试基础工作流就填 `none`。最后看一遍安装清单，确认后才会写入客户端。

**下次安装直接回车**，沿用这个客户端仍启用的选择。输入 `qo-python` 就多装一个，输入 `all` 可补齐全部领域。即使之前的插件都卸载了，回车也会保留空选择。中途用规则版更新，回到完整版仍能接着选。

### 已有分享包怎么换成插件

我最担心的是，今天把接口文档的技能装成插件，明天更新分享包，同一份技能又回到按需库。再改一次提示词，我就得猜 Qoder 这回读的是哪份。现在我会让安装器接手这件事。比如先把接口相关的 4 个技能交给 `qo-api`，其他领域照常更新。

先留着上一次解压的包，安装器要用它认出你改过的文件。运行 `qodercli --version` 确认命令可用。Windows 可以双击新版完整版的 `install.cmd`，看清目标客户端后输入 `qo-api`，或者输入 `all`。看到安装计划后，再决定是否确认。

同时装了国内版和国际版，我会在**新版分享包根目录**打开 PowerShell，先指定原来用的客户端目录。以下示例用 `.qoder`。国内版请把第一行改成 `$client = Join-Path $env:USERPROFILE '.qoder-cn'`，自定义位置直接写绝对路径。后面每一步都用同一个 `$client`。macOS 或 Linux 在终端用 `client="$HOME/.qoder"` 设置目录即可。

```powershell
$client = Join-Path $env:USERPROFILE '.qoder'
node scripts/install-package.cjs --client-root "$client" --plugins qo-api --dry-run
node scripts/install-package.cjs --client-root "$client" --plugins qo-api --yes
```

`--dry-run` 会列出插件负责哪些入口、准备归档哪些旧文件。核对客户端目录和清单后再执行带 `--yes` 的命令。想同时选几个就写 `--plugins qo-java,qo-data,qo-api`，想把全部 21 个领域都交给插件就写 `--plugins all`。首次非交互运行完整版时，省略 `--plugins` 默认全选，以后沿用已有选择。`--plugins none` 表示本次不新增插件。规则依赖会随工作流安装，旧版已有的本地技能继续按原层级维护，其他未选领域留在包里。

安装器会先在临时目录里调用 Qoder 安装插件，核对版本、登记和文件，再把用户级插件接入当前客户端。核对通过的旧副本移入事务备份，输出末尾会给出目录。其中 `transaction.json` 的 `backups` 列出了原路径和备份路径。全局规则、Hook 和宿主所需脚本继续由分享包维护。选了 `qo-planning`，原来的两个命令改用 `/qo-planning:clarify` 和 `/qo-planning:grill-me`。

**以后更新**时，换到新包目录照常执行第一行即可。后两行用来核对上次接续记录和 Qoder 当前的启用状态。在 Qoder 里执行 `/plugins reload` 或开一个新会话，再试上面的例子。

```powershell
node scripts/install-package.cjs --client-root "$client" --yes
node scripts/install-package.cjs --client-root "$client" --status
qodercli --config-dir "$client" plugin list
```

比如 `qo-api@local` 正在启用时，技能检索会找到插件里的接口文档技能。下次全量更新会沿用这个来源。**想换回原来的用法**，先停用该插件，再做一次全量更新。这个例子会补回 4 个本地技能。卸载后也一样。插件名以刚才查到的完整名称为准。

```powershell
qodercli --config-dir "$client" plugin disable --scope user qo-api@local
node scripts/install-package.cjs --client-root "$client" --yes
```

有几种情况值得看一眼预演结果。

- 看见 `PLUGIN_HELD` 时，先看列出的路径。比如我改过一份 Java 技能，或往目录里放了自己的示例，安装器会把这组旧入口留给我核对，其他能接续的组可以继续。旧包换过位置，可以加 `--previous-catalog "旧包目录/catalog.json"` 指向原来的可信版本。
- 已经手动装过插件时，安装器只认当前客户端里启用、来源和内容可核验的用户级插件。项目级 `--scope local` 只在那个项目有效。看到 `PLUGIN_PROJECT_ONLY`，其他项目还要用的全局副本会保留。要统一切到用户级，先在原项目移除那一项项目登记，再按上面的方法接续。
- `qo-api@local` 里的 `@local` 表示插件来自本地目录。看它装给谁用，要看 `scope`。通过分享包接续的是 `user`。项目单独设置的开关仍对该项目生效。
- 安装器会尊重你手动停用的开关。想重新交给插件时，用 `qodercli --config-dir "$client" plugin enable --scope user qo-api@local`，再全量更新。如果已卸载，就重新运行带 `--plugins qo-api` 的两步。以上流程在 Windows、Qoder CLI 1.1.65 和 Node.js 24.19 上验证。

### 只更新一个已接续的插件

比如接口文档工具修了一个问题，我只需要下载新版本的 `qo-api.zip` 和 `qo-api.zip.sha256`，放在同一目录。用之前解压的完整版运行下面两行，把路径换成实际下载位置。

```powershell
node scripts/install-package.cjs --client-root "$client" --update-plugin "$env:USERPROFILE/Downloads/qo-api.zip" --dry-run
node scripts/install-package.cjs --client-root "$client" --update-plugin "$env:USERPROFILE/Downloads/qo-api.zip" --yes
```

安装器会核对插件名、版本和入口元数据。有同名的 `.sha256` 时，安装器还会比对 ZIP 的 SHA-256。自行构建的 ZIP 可先对照输出目录中的 `SHA256SUMS` 核验。这个方式适用于完整版接续的用户级本地插件。单独升级后，再运行旧完整版也会保留较新的插件。技能、命令或代理有增删、改名时，需要换新版完整版做迁移。插件和分享包各自计版本，查看插件版本以插件清单为准。

安装或升级 `qo-office` 后，使用 `office-docs` 前先在当前插件的 `skills/office-docs` 目录运行 `npm ci --ignore-scripts`。安装器核对插件内容时会跳过该目录下运行时生成的 `node_modules/`，继续核对 `package-lock.json` 和其他随包文件。

已经给 `qo-design` 装过建站素材时，单独升级请用带素材的插件 ZIP。完整版更新时若看到 `PLUGIN_ASSETS_KEPT`，安装器会沿用已核验的插件和素材。提示中的插件版本低于随包版本时，把同版 `*-design-assets.zip` 合并到新版分享包，再运行 `node scripts/install-package.cjs --plugins qo-design --dry-run`。首次补装同版素材会显示 `PLUGIN_ASSETS_ADD`。确认后将 `--dry-run` 换成 `--yes`。

### 收到了市场 ZIP

把 `qoder-optimization-plugins-<版本>.zip` 解压到一个方便长期保留的目录。找到里面和 `README.md` 同级的 `.qoder-plugin/marketplace.json`。在**要使用插件的项目目录**打开终端，登记这个市场。命令以 Qoder CLI 1.1.65 为例，`--scope local` 只给当前项目的自己使用。

```sh
qodercli plugin marketplace add --scope local "<解压后含 .qoder-plugin 的目录绝对路径>"
qodercli plugin list --available
```

比如维护一个 Java 订单服务，按需执行下面一行或两行。把插件名换成上面任意标题中的 `qo-…` 即可。

```sh
qodercli plugin install --scope local qo-java@qoder-optimization
qodercli plugin install --scope local qo-data@qoder-optimization
qodercli plugin list
qodercli skills list
qodercli agents list
```

在项目里开一次新会话，选一段上面的示例试。装了 `qo-planning`，可以直接输入 `/qo-planning:clarify` 或 `/qo-planning:grill-me`。其他技能可以在 `skills list` 里按插件名查，比如 `qo-java:java-quality`。

更新时，把新版市场完整解压到原登记路径，确保清单和插件目录来自同一版。先更新市场，再更新需要的插件。

```sh
qodercli plugin marketplace update qoder-optimization
qodercli plugin update --scope local qo-java@qoder-optimization
```

想把某一项撤掉并保留插件数据，单独执行 `qodercli plugin uninstall --scope local --keep-data qo-java`。[Qoder CLI 插件指南](https://docs.qoder.com/cli/plugins)

### 收到了单个插件 ZIP

用命令行时，把 `qo-java.zip` 解压到单独的 `qo-java` 目录。在目标项目中运行下面两行，路径指向解压后含 `.qoder-plugin/plugin.json` 的目录。每个 ZIP 根目录的 `README.md` 都有例子、技能清单和依赖说明。

```sh
qodercli plugin install --scope local "<插件目录的绝对路径>"
qodercli skills list
```

支持本地导入 Qoder 插件的客户端也可以直接选择 ZIP。保留原文件名，升级时导入版本号更高的同名包。

### 想自己搭一套分享给别人

在含有 `plugins/build.cjs` 的分享包根目录使用 Node.js 24.16+。先看清单，再从下面三种打包方式里选一种，输出路径填一个新目录。

```sh
node plugins/build.cjs --list
node plugins/build.cjs --out ../qo-backend qo-java qo-data qo-api
node plugins/build.cjs --out ../qo-all
node plugins/build.cjs --out ../qo-visual --with-design-assets qo-design
```

- 直接发市场 ZIP，收件人可以自己挑。也可以只发 `zips/` 中某个插件。`SHA256SUMS` 列出每个 ZIP 的 SHA-256。自己用时可以直接登记输出的 `marketplace/` 目录。
- 设计包默认包含指导和检查工具。最后一条命令还会带上建站素材，先将同版本 `*-design-assets.zip` 合并到分享包，或在含完整素材的源码副本中运行。
- 办公插件里的 `office-docs` 需要在插件的 `skills/office-docs` 目录执行 `npm ci --ignore-scripts`。`excel-export` 需要 Python 3.9+ 和 `xlsxwriter`。浏览器、微信开发者工具和数据库连接按具体任务准备。
- 想使用全局规则、自动触发的 Hook、会话记忆和客户端维护命令，请走[主安装器](../README-安装说明.md)。[领域清单](domains.json)里的 `installer` 列出了随主安装器提供的技能和命令。

## 其他可选的第三方插件

插件来源是 Qoder 官方市场 / 随客户端捆绑，**本包不转发其源码**；按名字在市场里搜装即可。
本机实况与建议（"本机禁用"的都是踩过坑或与自研机制重复的）：

| 插件 | 建议 | 用途 / 理由 |
|---|---|---|
| `design-review@qoder-marketplace` | 推荐 | 前端设计质量：无障碍 / 响应式 / 设计债 / DESIGN.md 审查 / 视觉回归 等 10 个子技能 |
| `open-code-review@qoder-marketplace` | 推荐 | 代码评审：`ocr` CLI 驱动的行级评审意见 |
| `postman@qoder-marketplace` | 推荐 | API 工作流：集合 / 环境 / mock / 规格 与 200+ 工具 |
| `qoder-cloud-agents@qoder-marketplace` | 推荐 | 云端 Agent：会话、模板、定时任务与执行结果 |
| `computer-use@qoder-bundler` | 可选 | 桌面 GUI 自动化（点击 / 输入 / 截图）；不用可关 |
| `Presentations@qoder-marketplace` | 可选 | PPTX 读写与生成（有演示需求的装） |
| `qoder-context@qoderapp-bundler` | 随客户端 | 上下文增强，随 Qoder 提供 |
| `qoder-create-plugin@qoder-bundler` | 可选 | 要自己写插件时装，否则可关 |
| `gitlab@qoder-marketplace` | 本机禁用 | 内网 GitLab 无 MCP 端点（探测 /api/v4/mcp 404，需 GitLab 18.3+），装了也用不起来 |
| `security-scan@qoder-bundler` | 按需 | 安全扫描；不进日常路径时关掉省一份工具面 |
| `cloud-agents@qoder-marketplace` | 本机禁用 | 旧名插件，已被 qoder-cloud-agents 取代（同名同能力两份会互相抢） |
| `better-harness@qoder-bundler` | 本机禁用 | 与本机自研规则强制层（hooks + 门禁脚本）职责重复 |

## 在 settings.json 里怎么写

```json
{
  "enabledPlugins": {
    "design-review@qoder-marketplace": true,
    "open-code-review@qoder-marketplace": true,
    "postman@qoder-marketplace": true,
    "qoder-cloud-agents@qoder-marketplace": true,
    "computer-use@qoder-bundler": true,
    "gitlab@qoder-marketplace": false,
    "security-scan@qoder-bundler": false,
    "cloud-agents@qoder-marketplace": false,
    "better-harness@qoder-bundler": false
  }
}
```

改完**重开客户端**才全部生效（插件与 MCP 都在启动时读取）。

## 与 MCP 的分工

- 插件 = 能力包（技能 / 子智能体 / 命令 / 可附带的 MCP 声明）；
- MCP = 具体连接（数据库 / 文档 / 浏览器 / 桌面驱动），配置见 `mcp/mcpServers.example.json` 与 `mcp/README-mcp.md`。
- 两者都遵循同一条纪律：**先查已装的，同域不装第二个**；装之前扫一遍是否夹带越权指令（要求外发数据 / 改配置 / 读凭据 / 跳过确认）。
