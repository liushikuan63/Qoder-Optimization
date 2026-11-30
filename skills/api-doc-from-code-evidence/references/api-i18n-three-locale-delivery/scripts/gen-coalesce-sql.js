#!/usr/bin/env node
/**
 * gen-coalesce-sql.js — 生成三语国际化 SQL 片段
 *
 * 子命令：
 *   alter       生成 ALTER TABLE ADD COLUMN 语句
 *   coalesce    生成 COALESCE 回退链表达式
 *   update-case 生成批量 UPDATE CASE 语句
 *
 * 用法：
 *   node gen-coalesce-sql.js alter <table> <base_col> <type> [--lang zh,en,am]
 *   node gen-coalesce-sql.js coalesce <base_col> [--lang zh,en,am] [--fallback en] [--base-col <original_col>]
 *   node gen-coalesce-sql.js update-case <table> <base_col> <id_col> --data <json_file> [--lang zh,en,am] [--batch 500]
 *
 * 示例：
 *   node gen-coalesce-sql.js alter nlv_vioaction_local wfms "varchar(500)" --lang zh,en,am
 *   node gen-coalesce-sql.js coalesce wfms --lang zh,en,am --fallback en --base-col wfms
 *   node gen-coalesce-sql.js update-case nlv_vioaction_local wfms id --data i18n-data.json
 */

const fs = require('fs');
const path = require('path');

function parseArgs(argv) {
  const args = argv.slice(2);
  const command = args[0];
  const positional = [];
  const flags = {};
  for (let i = 1; i < args.length; i++) {
    if (args[i].startsWith('--')) {
      const key = args[i].slice(2);
      flags[key] = args[i + 1];
      i++;
    } else {
      positional.push(args[i]);
    }
  }
  return { command, positional, flags };
}

function cmdAlter(positional, flags) {
  const [table, baseCol, type] = positional;
  if (!table || !baseCol || !type) {
    console.error('用法: alter <table> <base_col> <type> [--lang zh,en,am]');
    process.exit(1);
  }
  const langs = (flags.lang || 'zh,en,am').split(',');
  const lines = [];
  lines.push(`-- DDL: 为 ${table}.${baseCol} 添加多语言列`);
  lines.push(`-- 回滚: DROP COLUMN ${baseCol}_<lang>`);
  lines.push('');
  for (const lang of langs) {
    const colName = `${baseCol}_${lang}`;
    lines.push(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${colName} ${type};`);
  }
  console.log(lines.join('\n'));
}

function cmdCoalesce(positional, flags) {
  const baseCol = positional[0];
  if (!baseCol) {
    console.error('用法: coalesce <base_col> [--lang zh,en,am] [--fallback en] [--base-col <original>]');
    process.exit(1);
  }
  const langs = (flags.lang || 'zh,en,am').split(',');
  const fallback = (flags.fallback || 'en').split(',');
  const originalCol = flags['base-col'] || baseCol;

  const langMap = { zh: 'zh_CN', en: 'en_US', am: 'am_ET' };

  const lines = [];
  lines.push(`-- COALESCE 回退链: ${baseCol}_<lang> → ${fallback.map(f => baseCol + '_' + f).join(' → ')} → ${originalCol}`);
  lines.push('-- 英文是保底，不是中文');
  lines.push('');

  for (const lang of langs) {
    const fullLang = langMap[lang] || lang;
    let chain;
    if (lang === 'en') {
      // English: try English first, then original
      chain = [`${baseCol}_en`, originalCol];
    } else {
      // Other languages: try this language, then English fallback, then original
      chain = [`${baseCol}_${lang}`, ...fallback.map(f => `${baseCol}_${f}`), originalCol];
    }
    const deduped = [...new Set(chain)];
    lines.push(`-- lang=${fullLang}`);
    lines.push(`COALESCE(${deduped.join(', ')})`);
    lines.push('');
  }
  console.log(lines.join('\n').trimEnd());
}

function cmdUpdateCase(positional, flags) {
  const [table, baseCol, idCol] = positional;
  const dataFile = flags.data;
  if (!table || !baseCol || !idCol || !dataFile) {
    console.error('用法: update-case <table> <base_col> <id_col> --data <json_file> [--lang zh,en,am] [--batch 500]');
    process.exit(1);
  }
  const langs = (flags.lang || 'zh,en,am').split(',');
  const batchSize = parseInt(flags.batch || '500', 10);

  let data;
  try {
    const raw = fs.readFileSync(dataFile, 'utf8');
    data = JSON.parse(raw);
  } catch (e) {
    console.error(`读取数据文件失败: ${dataFile} — ${e.message}`);
    process.exit(1);
  }

  const ids = Object.keys(data);
  const lines = [];
  lines.push(`-- 批量 UPDATE: ${table}`);
  lines.push(`-- 记录数: ${ids.length}，分 ${Math.ceil(ids.length / batchSize)} 批（每批 ${batchSize} 条）`);
  lines.push(`-- 机器翻译未经母语者校核`);
  lines.push('');

  for (const lang of langs) {
    const targetCol = `${baseCol}_${lang}`;
    for (let i = 0; i < ids.length; i += batchSize) {
      const batchIds = ids.slice(i, i + batchSize);
      lines.push(`-- ${targetCol} 批次 ${Math.floor(i / batchSize) + 1}`);
      lines.push(`UPDATE ${table}`);
      lines.push(`SET ${targetCol} = CASE ${idCol}`);
      for (const id of batchIds) {
        const val = data[id][lang];
        if (val !== undefined && val !== null) {
          const escaped = String(val).replace(/'/g, "''");
          lines.push(`  WHEN '${id}' THEN '${escaped}'`);
        }
      }
      lines.push(`  ELSE ${targetCol}`);
      lines.push(`END`);
      lines.push(`WHERE ${idCol} IN (${batchIds.map(id => `'${id}'`).join(', ')});`);
      lines.push('');
    }
  }
  console.log(lines.join('\n').trimEnd());
}

const { command, positional, flags } = parseArgs(process.argv);

switch (command) {
  case 'alter':
    cmdAlter(positional, flags);
    break;
  case 'coalesce':
    cmdCoalesce(positional, flags);
    break;
  case 'update-case':
    cmdUpdateCase(positional, flags);
    break;
  default:
    console.error(`未知子命令: ${command}`);
    console.error('可用: alter, coalesce, update-case');
    process.exit(1);
}
