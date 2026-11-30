#!/usr/bin/env node
/**
 * 多 schema 数据回迁模板（Node pg 直连）
 * 
 * 使用前提：
 * 1. 已确认目标 schema 与源 schema
 * 2. 已取得用户授权执行数据写入
 * 3. 已备份配置文件与数据库
 * 4. 已修改下方 TABLE_CONFIG 白名单
 * 
 * 环境变量：
 * - PGHOST, PGPORT, PGDATABASE, PGUSER, PGPASSWORD（必需）
 * - TARGET_SCHEMA（目标 schema，必需）
 * - SOURCE_SCHEMA（源 schema，必需）
 * - APPLY=1（执行写入；默认 dry-run 只打印 SQL）
 * 
 * 运行：
 *   node migration-template.cjs
 *   APPLY=1 node migration-template.cjs
 */

const { Client } = require('pg');

const TARGET_SCHEMA = process.env.TARGET_SCHEMA;
const SOURCE_SCHEMA = process.env.SOURCE_SCHEMA;
const APPLY = process.env.APPLY === '1';

if (!TARGET_SCHEMA || !SOURCE_SCHEMA) {
  console.error('ERROR: TARGET_SCHEMA and SOURCE_SCHEMA env vars required');
  process.exit(1);
}

if (!APPLY) {
  console.log('=== DRY RUN MODE (set APPLY=1 to execute) ===\n');
}

// 表白名单：只迁移业务需要的同名表
// 每表配置：primaryKey（主键列）、uniqueKey（业务唯一键，可选）、conflict（冲突处理列，可选）
const TABLE_CONFIG = {
  // 示例：
  // t_topo_layout: {
  //   primaryKey: ['id'],
  //   uniqueKey: ['user_id', 'topo_key'],  // 业务唯一键
  //   conflict: 'user_id, topo_key',       // ON CONFLICT 目标列
  //   update: ['layout_data', 'update_time'],  // DO UPDATE 列
  //   where: "collect_time > '2026-10-15'",    // 大表时间窗过滤
  // },
};

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

async function getColumns(client, schema, table) {
  const res = await client.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = $1 AND table_name = $2
     ORDER BY ordinal_position`,
    [schema, table]
  );
  return res.rows.map(r => r.column_name);
}

async function getPrimaryKey(client, schema, table) {
  const res = await client.query(
    `SELECT a.attname AS column_name
     FROM pg_index i
     JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
     WHERE i.indrelid = $1::regclass AND i.indisprimary`,
    [`${schema}.${table}`]
  );
  return res.rows.map(r => r.column_name);
}

async function getSequenceForColumn(client, schema, table, column) {
  try {
    const res = await client.query(
      `SELECT pg_get_serial_sequence($1, $2) AS seq`,
      [`${schema}.${table}`, column]
    );
    return res.rows[0]?.seq || null;
  } catch {
    return null;
  }
}

async function migrateTable(client, tableName, cfg) {
  console.log(`\n--- Migrating ${tableName} ---`);
  
  const targetCols = await getColumns(client, TARGET_SCHEMA, tableName);
  const sourceCols = await getColumns(client, SOURCE_SCHEMA, tableName);
  
  const commonCols = targetCols.filter(c => sourceCols.includes(c));
  const missingInTarget = sourceCols.filter(c => !targetCols.includes(c));
  const missingInSource = targetCols.filter(c => !sourceCols.includes(c));
  
  if (missingInTarget.length > 0) {
    console.log(`  Source-only columns (skipped): ${missingInTarget.join(', ')}`);
  }
  if (missingInSource.length > 0) {
    console.log(`  Target-only columns (will be NULL/default): ${missingInSource.join(', ')}`);
  }
  
  if (commonCols.length === 0) {
    console.log(`  ERROR: No common columns, skipping`);
    return { inserted: 0, updated: 0 };
  }
  
  const colList = commonCols.map(quoteIdent).join(', ');
  
  let conflictClause = '';
  if (cfg.conflict) {
    conflictClause = ` ON CONFLICT (${cfg.conflict}) DO UPDATE SET ${
      (cfg.update || commonCols.filter(c => !cfg.conflict.split(',').map(s => s.trim()).includes(c)))
        .map(c => `${quoteIdent(c)} = EXCLUDED.${quoteIdent(c)}`)
        .join(', ')
    }`;
  } else if (cfg.primaryKey && cfg.primaryKey.length > 0) {
    conflictClause = ` ON CONFLICT (${cfg.primaryKey.map(quoteIdent).join(', ')}) DO UPDATE SET ${
      commonCols.filter(c => !cfg.primaryKey.includes(c))
        .map(c => `${quoteIdent(c)} = EXCLUDED.${quoteIdent(c)}`)
        .join(', ')
    }`;
  }
  
  const whereClause = cfg.where ? ` WHERE ${cfg.where}` : '';
  
  const sql = `INSERT INTO ${quoteIdent(TARGET_SCHEMA)}.${quoteIdent(tableName)} (${colList})
SELECT ${colList} FROM ${quoteIdent(SOURCE_SCHEMA)}.${quoteIdent(tableName)}${whereClause}${conflictClause}`;
  
  console.log(`  SQL:\n${sql}`);
  
  if (!APPLY) {
    const countRes = await client.query(
      `SELECT COUNT(*) AS cnt FROM ${quoteIdent(SOURCE_SCHEMA)}.${quoteIdent(tableName)}${whereClause}`
    );
    console.log(`  Would migrate ${countRes.rows[0].cnt} rows`);
    return { inserted: 0, updated: 0 };
  }
  
  const result = await client.query(sql);
  console.log(`  Migrated ${result.rowCount} rows`);
  
  return { inserted: result.rowCount, updated: 0 };
}

async function syncSequences(client, tableName, cfg) {
  console.log(`\n--- Syncing sequences for ${tableName} ---`);
  
  const cols = await getColumns(client, TARGET_SCHEMA, tableName);
  
  for (const col of cols) {
    const seq = await getSequenceForColumn(client, TARGET_SCHEMA, tableName, col);
    if (!seq) {
      console.log(`  ${col}: no sequence, skipping`);
      continue;
    }
    
    const maxRes = await client.query(
      `SELECT MAX(${quoteIdent(col)}) AS max_val FROM ${quoteIdent(TARGET_SCHEMA)}.${quoteIdent(tableName)}`
    );
    const maxVal = maxRes.rows[0]?.max_val;
    
    if (maxVal === null || maxVal === undefined) {
      console.log(`  ${col}: table empty, skipping`);
      continue;
    }
    
    const sql = `SELECT setval('${seq}', ${maxVal})`;
    console.log(`  ${col}: ${sql}`);
    
    if (APPLY) {
      await client.query(sql);
    }
  }
}

async function main() {
  const client = new Client();
  await client.connect();
  
  console.log(`Connected to ${client.database} as ${client.user}`);
  console.log(`Target: ${TARGET_SCHEMA}, Source: ${SOURCE_SCHEMA}`);
  
  const tables = Object.keys(TABLE_CONFIG);
  if (tables.length === 0) {
    console.error('ERROR: TABLE_CONFIG is empty, nothing to migrate');
    await client.end();
    process.exit(1);
  }
  
  console.log(`\nTables to migrate: ${tables.join(', ')}`);
  
  let totalInserted = 0;
  let totalUpdated = 0;
  
  for (const tableName of tables) {
    const cfg = TABLE_CONFIG[tableName];
    
    try {
      await client.query('BEGIN');
      
      const result = await migrateTable(client, tableName, cfg);
      totalInserted += result.inserted;
      totalUpdated += result.updated;
      
      await syncSequences(client, tableName, cfg);
      
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      console.error(`ERROR migrating ${tableName}: ${err.message}`);
      throw err;
    }
  }
  
  console.log(`\n=== Migration complete ===`);
  console.log(`Total inserted: ${totalInserted}`);
  console.log(`Total updated: ${totalUpdated}`);
  
  await client.end();
}

main().catch(err => {
  console.error('FATAL:', err);
  process.exit(1);
});
