/**
 * 把 db/schema.sql 套到 DATABASE_URL 指向的資料庫。可以重複執行（全部是 if not exists）。
 *
 *   npm run db:schema
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { connectionConfig } from '../lib/db';

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error('缺少 DATABASE_URL');
    process.exit(2);
  }
  const sql = readFileSync(fileURLToPath(new URL('../db/schema.sql', import.meta.url)), 'utf8');
  const client = new Client(connectionConfig(connectionString));
  await client.connect();
  try {
    await client.query(sql);
    const { rows } = await client.query<{ table_name: string }>(
      `select table_name from information_schema.tables
       where table_schema = current_schema() and table_name in ('ledgers', 'members', 'entries', 'webhook_events')
       order by table_name`,
    );
    console.log(`完成。目前有這些資料表：${rows.map((row) => row.table_name).join('、')}`);
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error('套用失敗：', error instanceof Error ? error.message : error);
  process.exit(1);
});
