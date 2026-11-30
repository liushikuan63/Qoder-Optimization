#!/usr/bin/env node
/**
 * 多 schema 数据回迁模板（Node pg 直连）
 *
 * 用法：
 *   node migration-template.cjs --help
 *   node migration-template.cjs --dry-run              # 默认，只打印 SQL 不执行
 *   node migration-template.cjs --execute              # 实际执行（需明确授权）
 *
 * 环境变量：
 *   PG_HOST, PG_PORT, PG_DATABASE, PG_USER, PG_PASSWORD
 *
 * 安全边界：
 *   - 默认 dry-run，不修改数据
 *   - 必须显式修改 TABLES 白名单（不要用通配符）
 *   - 凭据从环境变量读取，不硬编码
 *   - 逐表事务，逐表计数
 *   - 列交集：只迁移源表和目标表都有的列
 *   - 序列同步：对每个有 serial/identity 的列调用 setval
 *
 * 使用前必须：
 *   1. 按实际表白名单修改 TABLES
 *   2. 在副本环境验证
 *   3. 取得用户明确授权
 */

const { Client } = require('pg');

const ARGS = process.argv.slice(2);
const DRY_RUN = !ARGS.includes('--execute');

if (ARGS.includes('--help') || ARGS.includes('-h')) {
  console.log(`
用法：
  node migration-template.cjs --help           显示帮助
  node migration-template.cjs --dry-run        只打印 SQL（默认）
  node migration-template.cjs --execute        实际执行

环境变量：
  PG_HOST       数据库主机（默认 127.0.0.1）
  PG_PORT       端口（默认 5432）
  PG_DATABASE   数据库名
  PG_USER       用户名
  PG_PASSWORD   密码

示例：
  PG_HOST=<数据库主机> PG_DATABASE=legacy_schema PG_USER=postgres \\
  node migration-template.cjs --dry-run
`);
  process.exit(0);
}

// ============================================================================
// 配置区：必须按实际情况修改
// ============================================================================

const SOURCE_SCHEMA = 'MonitorApp';
const TARGET_SCHEMA = 'legacy_schema';

// 表白名单：只迁移这些表
const TABLES = [
  // { name: 't_endpoint', pk: 'id', uniqueKey: null, timeColumn: 'last_heartbeat', timeWindowDays: null },
  // { name: 't_alarm_log', pk: 'id', uniqueKey: null, timeColumn: 'create_time', timeWindowDays: 30 },
  // { name: 't_topo_layout', pk: 'id', uniqueKey: ['user_id', 'topo_key'], timeColumn: null, timeWindowDays: null },
  // { name: 't_metric_data', pk: 'id', uniqueKey: null, timeColumn: 'collect_time', timeWindowDays: 7 },
];

if (TABLES.length === 0) {
  console.error('错误：TABLES 白名单为空，请先修改脚本中的 TABLES 配置');
  process.exit(1);
}

// ============================================================================
// 主流程
// ============================================================================

async function main() {
  const client = new Client({
    host: process.env.PG_HOST || '127.0.0.1',
    port: parseInt(process.env.PG_PORT || '5432'),
    database: process.env.PG_DATABASE,
    user: process.env.PG_USER,
    password: process.env.PG_PASSWORD,
  });

  await client.connect();
  console.log(`已连接 ${client.host}:${client.port}/${client.database}`);
  console.log(`模式：${DRY_RUN ? 'DRY-RUN（不执行）' : 'EXECUTE'}`);
  console.log(`源 schema：${SOURCE_SCHEMA} → 目标 schema：${TARGET_SCHEMA}`);
  console.log(`表数量：${TABLES.length}\n`);

  for (const table of TABLES) {
    await migrateTable(client, table);
  }

  await client.end();
  console.log('\n完成');
}

async function migrateTable(client, table) {
  const { name, pk, uniqueKey, timeColumn, timeWindowDays } = table;
  console.log(`\n========== ${name} ==========`);

  // 1. 取列交集
  const columns = await getColumnIntersection(client, name);
  if (columns.length === 0) {
    console.log('  跳过：无共同列');
    return;
  }
  console.log(`  共同列：${columns.join(', ')}`);

  // 2. 构建 UPSERT SQL
  const conflictKey = uniqueKey || [pk];
  const conflictColumns = conflictKey.join(', ');
  const updateColumns = columns.filter(c => !conflictKey.includes(c));

  let whereClause = '';
  if (timeColumn && timeWindowDays) {
    whereClause = `WHERE ${timeColumn} >= NOW() - INTERVAL '${timeWindowDays} days'`;
  }

  const insertSQL = `
INSERT INTO ${TARGET_SCHEMA}.${name} (${columns.join(', ')})
SELECT ${columns.join(', ')}
  FROM ${SOURCE_SCHEMA}.${name}
  ${whereClause}
ON CONFLICT (${conflictColumns}) DO UPDATE SET
  ${updateColumns.map(c => `${c} = EXCLUDED.${c}`).join(',\n  ')}
`.trim();

  console.log(`  SQL：\n${insertSQL}`);

  if (DRY_RUN) {
    const countSQL = `SELECT COUNT(*) FROM ${SOURCE_SCHEMA}.${name} ${whereClause}`;
    const res = await client.query(countSQL);
    console.log(`  源表行数：${res.rows[0].count}`);
    return;
  }

  // 3. 执行迁移
  const res = await client.query(insertSQL);
  console.log(`  迁移行数：${res.rowCount}`);

  // 4. 同步序列
  if (pk) {
    await syncSequence(client, name, pk);
  }
}

async function getColumnIntersection(client, tableName) {
  const sql = `
SELECT s.column_name
  FROM information_schema.columns s
  JOIN information_schema.columns t
    ON s.column_name = t.column_name
 WHERE s.table_schema = $1
   AND s.table_name = $2
   AND t.table_schema = $3
   AND t.table_name = $4
 ORDER BY s.ordinal_position
`;
  const res = await client.query(sql, [SOURCE_SCHEMA, tableName, TARGET_SCHEMA, tableName]);
  return res.rows.map(r => r.column_name);
}

async function syncSequence(client, tableName, columnName) {
  try {
    const seqRes = await client.query(
      `SELECT pg_get_serial_sequence($1, $2) AS seq`,
      [`${TARGET_SCHEMA}.${tableName}`, columnName]
    );
    if (!seqRes.rows[0].seq) {
      console.log(`  序列同步：跳过（无序列）`);
      return;
    }

    const seqName = seqRes.rows[0].seq;
    const maxRes = await client.query(
      `SELECT MAX(${columnName}) AS max_id FROM ${TARGET_SCHEMA}.${tableName}`
    );
    const maxId = maxRes.rows[0].max_id;

    if (maxId === null) {
      console.log(`  序列同步：跳过（表为空）`);
      return;
    }

    const setvalSQL = `SELECT setval('${seqName}', ${maxId})`;
    console.log(`  序列同步：${setvalSQL}`);

    if (!DRY_RUN) {
      await client.query(setvalSQL);
    }
  } catch (err) {
    console.log(`  序列同步：失败（${err.message}）`);
  }
}

main().catch(err => {
  console.error('致命错误：', err.message);
  process.exit(1);
});
