/**
 * 帳本的資料存取。這個檔案是唯一會查 ledgers／members／entries 的地方，
 * 每個函式的第二個參數都是 ledgerId，每一句 SQL 都帶 ledger_id 條件：
 * 這是帳本之間的隔離邊界。
 */
import type { Db } from './db';
import type { Shares } from './split';

export type DefaultSplit = 'half' | 'ask' | 'own';
export type Ledger = { id: string; defaultSplit: DefaultSplit | null };
export type Member = { userId: string; displayName: string };

export type EntryKind = 'expense' | 'repayment';
export type EntryStatus = 'pending' | 'confirmed' | 'deleted';
export type Entry = {
  id: string;
  kind: EntryKind;
  status: EntryStatus;
  awaitingCustomSplit: boolean;
  payerId: string;
  amount: number;
  item: string | null;
  category: string | null;
  shares: Shares | null;
  occurredOn: string; // YYYY-MM-DD
  rawText: string;
  createdBy: string;
};

export const MAX_MEMBERS = 2;

type EntryRow = {
  id: string;
  kind: EntryKind;
  status: EntryStatus;
  awaiting_custom_split: boolean;
  payer_id: string;
  amount: number;
  item: string | null;
  category: string | null;
  shares: Shares | string | null;
  occurred_on: string;
  raw_text: string;
  created_by: string;
};

const ENTRY_COLUMNS = `id, kind, status, awaiting_custom_split, payer_id, amount, item, category,
  shares, occurred_on::text as occurred_on, raw_text, created_by`;

function toEntry(row: EntryRow): Entry {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    awaitingCustomSplit: row.awaiting_custom_split,
    payerId: row.payer_id,
    amount: Number(row.amount),
    item: row.item,
    category: row.category,
    shares: typeof row.shares === 'string' ? (JSON.parse(row.shares) as Shares) : row.shares,
    occurredOn: row.occurred_on,
    rawText: row.raw_text,
    createdBy: row.created_by,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** postback 帶來的 entry id 是外部輸入，先確認格式再拿去查。 */
export function isEntryId(value: string): boolean {
  return UUID.test(value);
}

// ── 帳本 ────────────────────────────────────────────────

/** 取得帳本；不存在就建立（一個群組一本帳）。 */
export async function ensureLedger(db: Db, ledgerId: string): Promise<Ledger> {
  await db.query('insert into ledgers (id) values ($1) on conflict (id) do nothing', [ledgerId]);
  const rows = await db.query<{ id: string; default_split: DefaultSplit | null }>(
    'select id, default_split from ledgers where id = $1',
    [ledgerId],
  );
  const row = rows[0];
  if (!row) throw new Error('帳本建立失敗');
  return { id: row.id, defaultSplit: row.default_split };
}

export async function setDefaultSplit(db: Db, ledgerId: string, value: DefaultSplit): Promise<void> {
  await db.query('update ledgers set default_split = $2 where id = $1', [ledgerId, value]);
}

// ── 成員 ────────────────────────────────────────────────

export async function getMembers(db: Db, ledgerId: string): Promise<Member[]> {
  const rows = await db.query<{ line_user_id: string; display_name: string }>(
    'select line_user_id, display_name from members where ledger_id = $1 order by joined_at, line_user_id',
    [ledgerId],
  );
  return rows.map((row) => ({ userId: row.line_user_id, displayName: row.display_name }));
}

/** 加入成員。帳本已滿（兩人）時不會寫入，回傳 false。 */
export async function addMember(
  db: Db,
  ledgerId: string,
  member: Member,
  joinedAt: Date,
): Promise<boolean> {
  const rows = await db.query(
    `insert into members (ledger_id, line_user_id, display_name, joined_at)
     select $1, $2, $3, $4
     where (select count(*) from members where ledger_id = $1) < $5
     on conflict (ledger_id, line_user_id) do nothing
     returning line_user_id`,
    [ledgerId, member.userId, member.displayName, joinedAt.toISOString(), MAX_MEMBERS],
  );
  return rows.length > 0;
}

// ── 記錄 ────────────────────────────────────────────────

export type NewEntry = {
  kind: EntryKind;
  status: 'pending' | 'confirmed';
  payerId: string;
  amount: number;
  item: string | null;
  category: string | null;
  shares: Shares | null;
  occurredOn: string;
  rawText: string;
  createdBy: string;
  createdAt: Date;
};

export async function insertEntry(db: Db, ledgerId: string, entry: NewEntry): Promise<Entry> {
  const rows = await db.query<EntryRow>(
    `insert into entries
       (ledger_id, kind, status, payer_id, amount, item, category, shares, occurred_on, raw_text, created_by, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::date, $10, $11, $12)
     returning ${ENTRY_COLUMNS}`,
    [
      ledgerId,
      entry.kind,
      entry.status,
      entry.payerId,
      entry.amount,
      entry.item,
      entry.category,
      entry.shares ? JSON.stringify(entry.shares) : null,
      entry.occurredOn,
      entry.rawText,
      entry.createdBy,
      entry.createdAt.toISOString(),
    ],
  );
  const row = rows[0];
  if (!row) throw new Error('記錄寫入失敗');
  return toEntry(row);
}

export async function getEntry(db: Db, ledgerId: string, entryId: string): Promise<Entry | null> {
  if (!isEntryId(entryId)) return null;
  const rows = await db.query<EntryRow>(
    `select ${ENTRY_COLUMNS} from entries where ledger_id = $1 and id = $2`,
    [ledgerId, entryId],
  );
  return rows[0] ? toEntry(rows[0]) : null;
}

/** 這本帳最近一筆沒被刪除的記錄（不分是誰記的，含待確認）。 */
export async function getLastEntry(db: Db, ledgerId: string): Promise<Entry | null> {
  const rows = await db.query<EntryRow>(
    `select ${ENTRY_COLUMNS} from entries
     where ledger_id = $1 and status <> 'deleted'
     order by created_at desc, id desc limit 1`,
    [ledgerId],
  );
  return rows[0] ? toEntry(rows[0]) : null;
}

/** 計算差額用：這本帳所有已確認的記錄。 */
export async function listConfirmedEntries(db: Db, ledgerId: string): Promise<Entry[]> {
  const rows = await db.query<EntryRow>(
    `select ${ENTRY_COLUMNS} from entries
     where ledger_id = $1 and status = 'confirmed' order by created_at, id`,
    [ledgerId],
  );
  return rows.map(toEntry);
}

/** 還沒選分法的記錄，舊的在前。 */
export async function listPendingEntries(db: Db, ledgerId: string): Promise<Entry[]> {
  const rows = await db.query<EntryRow>(
    `select ${ENTRY_COLUMNS} from entries
     where ledger_id = $1 and status = 'pending' order by created_at, id`,
    [ledgerId],
  );
  return rows.map(toEntry);
}

/** 正在等使用者輸入自訂分法的那一筆。 */
export async function getAwaitingCustomEntry(db: Db, ledgerId: string): Promise<Entry | null> {
  const rows = await db.query<EntryRow>(
    `select ${ENTRY_COLUMNS} from entries
     where ledger_id = $1 and awaiting_custom_split and status <> 'deleted'
     order by created_at desc, id desc limit 1`,
    [ledgerId],
  );
  return rows[0] ? toEntry(rows[0]) : null;
}

/** 把某一筆設成「等自訂分法」，同一本帳同時只會有一筆。 */
export async function setAwaitingCustom(db: Db, ledgerId: string, entryId: string): Promise<void> {
  await db.query(
    `update entries set awaiting_custom_split = (id = $2)
     where ledger_id = $1 and (awaiting_custom_split or id = $2)`,
    [ledgerId, entryId],
  );
}

/** 定下分法：寫入分攤金額並改為已確認。已刪除的記錄不會被改。 */
export async function applyShares(
  db: Db,
  ledgerId: string,
  entryId: string,
  shares: Shares,
): Promise<Entry | null> {
  const rows = await db.query<EntryRow>(
    `update entries set shares = $3::jsonb, status = 'confirmed', awaiting_custom_split = false
     where ledger_id = $1 and id = $2 and status <> 'deleted'
     returning ${ENTRY_COLUMNS}`,
    [ledgerId, entryId, JSON.stringify(shares)],
  );
  return rows[0] ? toEntry(rows[0]) : null;
}

/** 刪除一律用狀態標記，不真的刪資料。 */
export async function markDeleted(db: Db, ledgerId: string, entryId: string): Promise<void> {
  await db.query(
    `update entries set status = 'deleted', awaiting_custom_split = false
     where ledger_id = $1 and id = $2`,
    [ledgerId, entryId],
  );
}

export async function updateAmount(
  db: Db,
  ledgerId: string,
  entryId: string,
  amount: number,
  shares: Shares | null,
): Promise<Entry | null> {
  const rows = await db.query<EntryRow>(
    `update entries set amount = $3, shares = $4::jsonb
     where ledger_id = $1 and id = $2 and status <> 'deleted'
     returning ${ENTRY_COLUMNS}`,
    [ledgerId, entryId, amount, shares ? JSON.stringify(shares) : null],
  );
  return rows[0] ? toEntry(rows[0]) : null;
}
