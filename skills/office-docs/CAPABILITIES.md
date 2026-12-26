# 办公工具选择与验证

先按 [安装与自测](SKILL.md#安装与自测) 准备依赖。以下命令在当前 `office-docs` 技能目录中执行。

| 任务 | 工具 | 验证 |
|---|---|---|
| 读取、生成表格，按地址修改单元格 | `node scripts/office.js` 的 `read-xlsx`、`write-xlsx` 和 `set-xlsx` | 回读表名、行列数、公式与编号 |
| 读取 DOCX 或从 JSON、Markdown 新建 DOCX | `node scripts/office.js read-docx` 或 `write-docx` | 回读段落和表格，在办公软件中核对图片位置 |
| 按主题排版，从图片提取配色 | `node scripts/office-styles.js` 的 `render` 和 `extract-theme` | 参见 [样式指南](STYLES.md) |
| 修改 DOCX 模板、替换文字、检查修订 | `node scripts/docx-surgery.js` | 结构校验、内容回读、目标软件审阅 |
| 从结构化数据导出带筛选、类型列和合计的工作簿 | 同属 `qo-office` 的 `excel-export`，需要 Python 3 和 `xlsxwriter` | 按该技能说明检查筛选、格式、合计 |

## 修改既有 DOCX

```bash
# 看文档内部（改完再回包；XML 原样写出，不动命名空间声明）
node scripts/docx-surgery.js unpack 合同.docx ./unpacked
node scripts/docx-surgery.js pack   ./unpacked 合同-改.docx
# 文本替换：Word 会把一句话拆进多个 <w:r>，本命令按段落聚合后再替换
node scripts/docx-surgery.js replace 合同.docx 合同-v2.docx --find "三十日内" --replace "十五个工作日内"
node scripts/docx-surgery.js validate 合同-v2.docx          # 要件齐全 + 全部 XML 可解析
node scripts/docx-surgery.js changes  合同.docx             # 数修订标记、列作者
node scripts/docx-surgery.js changes  合同.docx --accept 合同-定稿.docx   # 接受修订
```

- `replace` 查找正文、页眉和页脚的连续文本，跨格式替换沿用首个命中片段的格式。段落边界、换行与制表符会中断匹配。零匹配退出 `1`。
- `validate` 检查 `[Content_Types].xml`、`word/document.xml` 存在及 XML 和关系文件的语法。OOXML 语义、字体与分页要在目标应用中复查。
- `changes --accept` 处理正文中的简单插入和删除修订。嵌套修订、批注和复杂格式请在 Word 中审阅，另存副本并核对改动。
