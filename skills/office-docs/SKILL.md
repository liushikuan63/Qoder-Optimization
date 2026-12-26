---
name: office-docs
description: "不依赖 Python 用 Node 读写 Excel（xlsx/csv）与 Word（docx）：读表格转 markdown/JSON、按规格生成工作簿、改既有单元格、抽取正文表格、生成 Word、往 docx 模板插表（解包改 XML 保样式）。触发词：Word、docx、Excel、xlsx、CSV、读取 Word、生成 Excel、docx-surgery、模板插表。不用于：DLP 加密文档 → encrypted-office-visual-inspection；PPT → pptx-offline-extraction。"

---

# office-docs

使用 Node.js 读写 XLSX 和 DOCX，支持导入 CSV。命令从当前 `SKILL.md` 所在的 `office-docs` 目录执行，输入输出可用绝对路径。插件版在已安装的 `qo-office` 中定位该目录，客户端技能可从常驻目录或按需库加载。

## 安装与自测

```bash
npm ci --ignore-scripts
npm test
```

依赖安装到当前技能目录，按 `package-lock.json` 使用配置的 npm 源。升级时如锁文件变化，请重新安装。`npm test` 运行三个工具的自测和命令行回归，包括空行定位、长编号、16 万行 CSV、文档顺序、跨格式替换及错误输入。

## 命令用法

```bash
node scripts/office.js read-xlsx  <file.xlsx|file.csv> [--sheet <名>] [--json]
                                   [--range A1:C10] [--limit N] [--list-sheets] [--formulas]
node scripts/office.js write-xlsx <spec.json> -o <输出.xlsx>
node scripts/office.js set-xlsx   <文件.xlsx> <工作表> <单元格> <值>
node scripts/office.js read-docx  <文件.docx> [--json]
node scripts/office.js write-docx <spec.json> -o <输出.docx>
node scripts/office.js write-docx --md <md文件|-> -o <输出.docx>
```

退出码 `0` 成功 / `1` 运行失败 / `2` 用法或前置错误（文件不存在、spec 不是合法 JSON、缺依赖、文件头不是 zip 等）。

### read-xlsx

默认输出 **markdown 表格**（第一行当表头），`--json` 输出结构化结果：

```json
[{ "name": "数据", "rowCount": 3, "colCount": 3, "rows": [["名称","数量","启用"],["甲",12,true],["丙",null,"文本"]] }]
```

大表先用 `--list-sheets` 或 `--limit 3` 确认结构，再取目标范围。

| 参数 | 作用 | 典型场景 |
|---|---|---|
| `--list-sheets` | 仅输出 `工作表名 / 行数 / 列数`，仍需加载文件 | 第一步摸底，"这张表里有几张表、多大" |
| `--limit N` | 每表最多输出 N 行（含表头），`0` 表示不限，截断时标注余量 | 看前几行样例就够时 |
| `--range A1:C10` | 只读该矩形范围（1-based 闭区间） | 已知要哪块数据，或配合 `--limit` 分页翻 |
| `--formulas` | 单元格有公式时输出公式原文（`=SUM(...)`），否则输出缓存值 | 核对算法而不是抄结果 |

`--sheet <名>` 限定单表。CSV 文件表名取不带扩展名的文件名，首行当表头，前导零编号和无法安全转为数值的字段按文本保留。范围与截断均按原行号计算，空行占位，CSV 引号内换行属于同一条记录。

### write-xlsx 的 spec

```json
{ "sheets": [
  { "name": "数据",
    "columns": ["名称", "数量", "启用"],
    "rows": [ ["甲", 12, true], ["乙", 3.5, false] ] }
] }
```

`columns` 作为表头并加粗；列宽按内容估算（中文字符按双宽），上限 60。数字/布尔/字符串/null 都按原类型写入。

每张表还可选：

| 字段 | 作用 |
|---|---|
| `"csv": "data.csv"` | 数据从 CSV 读（首行当表头，省掉手写 rows） |
| `"widths": [10, 20]` | 显式列宽（覆盖自适应；该列不设就仍自适应） |
| `"freeze": true \| "A2" \| {"row":1,"col":0}` | 冻结窗格（`true` = 冻结首行） |
| `"numFmt": [null, "#,##0.00"]` | 按列设数字格式（第 1 列 null 表示不设） |
| `"headerBold": false` | 表头不加粗 |

### set-xlsx（改既有工作簿的一个格）

`set-xlsx` 按工作表名和地址修改一个单元格。值 `=` 开头按公式、普通数字按数值、前导零编号和超出安全精度的数字按文本，改完**就地保存**并打印改动前后：

```bash
node scripts/office.js set-xlsx 报表.xlsx 数据 B2 99
# 已改 数据!B2: 12 → "99"（报表.xlsx 已保存）
```

### read-docx

抽 `word/document.xml` 里的**段落与表格**，默认输出纯文本（表格转 markdown），`--json` 输出块列表：

```json
[ { "type": "paragraph", "text": "季度报告" },
  { "type": "table", "rows": [["区域","金额"],["华东","1200"]] } ]
```

### write-docx 的 spec

```json
{ "blocks": [
  { "type": "heading", "level": 1, "text": "季度报告" },
  { "type": "paragraph", "text": "正文。" },
  { "type": "paragraph", "text": "红色加粗居中", "bold": true, "align": "center", "color": "FF0000", "size": 14 },
  { "type": "paragraph", "text": "斜体下划线", "italic": true, "underline": true },
  { "type": "bullet", "text": "第一条" },
  { "type": "table", "rows": [["区域","金额"],["华东","1200"]] },
  { "type": "image", "path": "图.png", "width": 480 },
  { "type": "pagebreak" }
] }
```

- `level` 支持 1–3；`align: "center"` 居中；`table` 每个单元格是字符串。
- 文字样式：`bold` / `italic` / `underline` / `size`（**单位磅**）/ `color`（十六进制，可带 `#`）。
- `image`：支持 png / jpg / gif / bmp；`width` 是**最大宽度**（像素，默认 600），小图不放大、大图等比缩到上限；按文件头自动读原始尺寸。
- `pagebreak`：分页符。

### write-docx --md（Markdown 直接转 Word）

手上是 md、要交的是 Word 时用这条，省掉手写 spec：`#`–`####` → 三级标题（四级并入三级），`-`/`*` → 无序列表，`1.` → 有序列表（真编号，不是文本前缀），`| a | b |` 表格 → Word 表格（首行加粗），`![说明](图片路径 "宽度")` → 插图（宽度可省），其余按段落。`-` 表示从 stdin 读：

```bash
node scripts/office.js write-docx --md 周报.md -o 周报.docx
```

图片相对路径先按 Markdown 所在目录解析，再尝试命令工作目录。粗体、链接和代码块按普通文本写入。

## 改既有 DOCX

`scripts/docx-surgery.js` 支持替换、解包、回包、结构校验和修订检查，详见 [命令与边界](CAPABILITIES.md)。主题排版、目录和配色见 [样式指南](STYLES.md)。

## 往既有 docx 模板插入新表格（保模板样式）

保留既有样式时，在模板副本上操作。

1. **解包**：`node scripts/docx-surgery.js unpack 模板.docx ./tmpl_unzip`
2. **抄骨架**：在 `tmpl_unzip/word/document.xml` 里挑一张结构最接近的既有表当「样式基准」，把这些行级值抄成生成脚本的常量——`tblPr`（tblW / tblInd / 边框 / tblLayout）、`tblGrid` 列宽、`trHeight`、`tcW`、`gridSpan`、`shd fill`（表头 / 分组分隔行底色）、`vAlign`。
3. **程序化生成**：写一次性生成脚本（放 `<临时目录>/`）：`esc/run/para/cell/row` 小助手 + 每种「行型」一个构造函数（标题行 / 说明行 / 表头行 / 分组分隔行 / 数据行）；单元格段落可按列带格式（如长文本列用 `<w:jc w:val="left"/>` 左对齐）。
4. **拼接**：在 document.xml 里定位**最后一个 `</w:tbl>`**，其后插入「空段落 + 新表」。两个硬要求：
   - 相邻两个 `<w:tbl>` 会被 Word 并成一张表，**必须夹一个空段落**分隔；
   - 空段落写成 `<w:p><w:pPr><w:rPr><w:rFonts w:hint="eastAsia"/></w:rPr></w:pPr></w:p>`，可按模板调整字体。
5. **回包 + 校验**：`node scripts/docx-surgery.js pack ./tmpl_unzip 输出.docx` → `node scripts/docx-surgery.js validate 输出.docx`
6. **回读断言（必须能失败）**：读回输出 docx 的 `word/document.xml`，断言——表总数、新表行数、逐行 `tc` 数（按行型：标题 1 / 说明 2 / 表头 6 / 分隔 1 / 数据 6）、`gridSpan` 与 `shd fill` 取值、邻表文本口令（确认没误伤其他表）；任一不符退出非零。**别把「能打开」当验收**。

## 格式与验收

- 读取标准 OOXML 文件。旧版 `.xls`、`.doc` 请先转换为 `.xlsx`、`.docx`。如果提示文件头异常，请先核对格式、保护状态和完整性。
- Excel 公式默认返回保存时的缓存值，缺缓存时为 `null`。`--formulas` 返回公式原文。合并单元格按 ExcelJS 的单元格值读取。
- `read-docx` 按正文顺序读取段落和表格，文本保持字符串类型。页眉、页脚、批注和复杂修订另需专门处理。
- 生成文件后核对关键字段、顺序与数据类型，版式和分页在目标办公软件中核验。交付时给出路径与大小。
