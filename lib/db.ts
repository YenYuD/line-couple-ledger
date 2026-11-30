import { Pool } from 'pg';

/**
 * 專案裡唯一的資料庫介面：送出一句參數化 SQL，拿回資料列。
 * 正式環境用 pg 連 Postgres；測試用 PGlite 實作同一個介面（見 tests/helpers.ts）。
 * 只用標準 Postgres 語法，Supabase 與 Neon 都能接。
 */
export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}

let pool: Pool | undefined;

/**
 * 連線設定。雲端 Postgres 一律走 TLS、本機不用。
 * 連線字串裡的 sslmode 會蓋掉程式給的 ssl 設定，而且不同版本的 pg 解讀不一樣，
 * 所以先把它拿掉，由這裡統一決定。
 */
export function connectionConfig(connectionString: string): { connectionString: string; ssl?: { rejectUnauthorized: boolean } } {
  const isLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(connectionString);
  let cleaned = connectionString;
  try {
    const url = new URL(connectionString);
    url.searchParams.delete('sslmode');
    cleaned = url.toString();
  } catch {
    // 不是 URL 格式就原樣交給 pg。
  }
  return isLocal ? { connectionString: cleaned } : { connectionString: cleaned, ssl: { rejectUnauthorized: false } };
}

/** 以 DATABASE_URL 建立連線池。serverless 環境每個 instance 只留一條連線。 */
export function getDb(): Db {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('缺少環境變數 DATABASE_URL');
    pool = new Pool({
      ...connectionConfig(connectionString),
      max: 1,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5_000,
    });
  }
  const p = pool;
  return {
    async query<T>(sql: string, params: unknown[] = []) {
      // pg 預設用不具名的 prepared statement，可以通過 transaction 模式的連線池（PgBouncer／Supavisor）。
      const result = await p.query(sql, params);
      return result.rows as T[];
    },
  };
}

/**
 * 記下這個 webhook 事件。回傳 false 表示之前已經處理過（LINE 重送）。
 * webhook_events 不屬於任何帳本，所以不放在 lib/ledger.ts。
 */
export async function markEventReceived(db: Db, webhookEventId: string): Promise<boolean> {
  const rows = await db.query(
    'insert into webhook_events (id) values ($1) on conflict (id) do nothing returning id',
    [webhookEventId],
  );
  return rows.length > 0;
}

/** 處理失敗時把事件記錄拿掉，LINE 重送時才有機會重做。 */
export async function unmarkEvent(db: Db, webhookEventId: string): Promise<void> {
  await db.query('delete from webhook_events where id = $1', [webhookEventId]);
}
