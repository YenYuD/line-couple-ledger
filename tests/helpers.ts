import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import type { Db } from '@/lib/db';
import { handleEvent, type HandlerDeps } from '@/lib/handler';
import type { LineApi, LineEvent } from '@/lib/line';
import { ParseTimeoutError, UNKNOWN, type ParseInput, type Parsed, type Parser } from '@/lib/parse';
import type { OutMessage } from '@/lib/reply';
import { fixtures } from './parse.fixtures';

const schemaSql = readFileSync(fileURLToPath(new URL('../db/schema.sql', import.meta.url)), 'utf8');

/** 記憶體裡的 Postgres（PGlite），套用跟正式環境同一份 db/schema.sql。 */
export async function createTestDb(): Promise<Db & { close(): Promise<void> }> {
  const pg = new PGlite();
  await pg.exec(schemaSql);
  return {
    async query<T>(sql: string, params: unknown[] = []) {
      const result = await pg.query(sql, params);
      return result.rows as T[];
    },
    close: () => pg.close(),
  };
}

export type FakeLine = LineApi & {
  replies: { replyToken: string; messages: OutMessage[] }[];
  names: Record<string, string | null>;
  nameLookups: number;
  failNextReply: boolean;
  /** 群組人數（不含 bot）；null 模擬查不到。 */
  memberCount: number | null;
  left: string[];
};

/** 假的 LINE：記下所有回覆，顯示名稱從 names 查。 */
export function createFakeLine(names: Record<string, string | null> = {}): FakeLine {
  const fake: FakeLine = {
    replies: [],
    names,
    nameLookups: 0,
    failNextReply: false,
    memberCount: 2,
    left: [],
    async getGroupMemberCount() {
      return fake.memberCount;
    },
    async leave(kind, id) {
      fake.left.push(`${kind}:${id}`);
    },
    async getGroupMemberName(_groupId, userId) {
      fake.nameLookups += 1;
      return fake.names[userId] ?? null;
    },
    async getUserName(userId) {
      fake.nameLookups += 1;
      return fake.names[userId] ?? null;
    },
    async reply(replyToken, messages) {
      if (fake.failNextReply) {
        fake.failNextReply = false;
        throw new Error('reply failed');
      }
      fake.replies.push({ replyToken, messages });
    },
  };
  return fake;
}

export const TEST_SECRET = 'test-channel-secret';

export function sign(rawBody: string, secret = TEST_SECRET): string {
  return createHmac('sha256', secret).update(rawBody).digest('base64');
}

let seq = 0;
const nextId = (prefix: string) => `${prefix}-${++seq}`;

export function textEvent(groupId: string, userId: string, messageText: string): LineEvent {
  return {
    type: 'message',
    webhookEventId: nextId('evt'),
    replyToken: nextId('rt'),
    source: { type: 'group', groupId, userId },
    message: { type: 'text', text: messageText },
  };
}

export function postbackEvent(groupId: string, userId: string | undefined, data: string): LineEvent {
  return {
    type: 'postback',
    webhookEventId: nextId('evt'),
    replyToken: nextId('rt'),
    source: { type: 'group', groupId, userId },
    postback: { data },
  };
}

/** 一對一聊天的事件：文字訊息、按鈕、加好友。 */
export function directEvent(userId: string, payload: { text?: string; data?: string; follow?: boolean }): LineEvent {
  const base = { webhookEventId: nextId('evt'), replyToken: nextId('rt'), source: { type: 'user', userId } };
  if (payload.follow) return { ...base, type: 'follow' };
  if (payload.data !== undefined) return { ...base, type: 'postback', postback: { data: payload.data } };
  return { ...base, type: 'message', message: { type: 'text', text: payload.text ?? '' } };
}

export function joinEvent(groupId: string, type: 'join' | 'memberJoined' = 'join'): LineEvent {
  return {
    type,
    webhookEventId: nextId('evt'),
    replyToken: nextId('rt'),
    source: { type: 'group', groupId },
  };
}

export type FakeParser = Parser & { calls: ParseInput[]; table: Record<string, unknown>; broken: boolean };

/**
 * 假的 LLM：照表回答，表上沒有的一律 unknown。預設的表就是 parse.fixtures.ts。
 * 訊息是「__timeout__」時模擬逾時。
 */
export function createFakeParser(extra: Record<string, unknown> = {}): FakeParser {
  const table: Record<string, unknown> = { ...extra };
  for (const fixture of fixtures) if (!(fixture.text in table)) table[fixture.text] = fixture.expected;
  const fake: FakeParser = {
    calls: [],
    table,
    broken: false,
    async parse(input) {
      fake.calls.push(input);
      if (input.text === '__timeout__') throw new ParseTimeoutError();
      if (fake.broken) throw new Error('429 You have no credits remaining');
      return fake.table[input.text] ?? UNKNOWN;
    },
  };
  return fake;
}

/** 測試裡手寫解析結果用：只填跟預設不同的欄位。 */
export function parsed(partial: Partial<Parsed>): Parsed {
  return { ...UNKNOWN, ...partial };
}

/** 每呼叫一次就前進一秒的時鐘，讓記錄的先後順序在測試裡是確定的。 */
export function createClock(start = '2026-11-30T04:00:00Z'): () => Date {
  let current = new Date(start).getTime();
  return () => {
    current += 1000;
    return new Date(current);
  };
}

// ── 一個群組的測試情境 ──────────────────────────────────


export const EMILY = 'U-emily';
export const BOB = 'U-bob';

export type Scenario = Awaited<ReturnType<typeof createScenario>>;

/** 建一個群組（預設 G1），成員 Emily 與 Bob 的顯示名稱可以從假的 LINE 查到。 */
export async function createScenario(options: { groupId?: string; db?: Awaited<ReturnType<typeof createTestDb>> } = {}) {
  const groupId = options.groupId ?? 'G1';
  const db = options.db ?? (await createTestDb());
  const line = createFakeLine({ [EMILY]: 'Emily', [BOB]: 'Bob' });
  const parser = createFakeParser();
  const deps: HandlerDeps = { db, line, parser, now: createClock() };

  const scenario = {
    groupId,
    db,
    line,
    parser,
    deps,
    /** 成員在群組傳一則文字訊息，回傳 bot 的回覆。 */
    send: (userId: string, messageText: string) => handleEvent(textEvent(groupId, userId, messageText), deps),
    /** 點按鈕。 */
    tap: (data: string, userId: string | undefined = EMILY) => handleEvent(postbackEvent(groupId, userId, data), deps),
    join: () => handleEvent(joinEvent(groupId), deps),
    /** 私訊 bot（個人帳本）。 */
    dm: (userId: string, messageText: string) => handleEvent(directEvent(userId, { text: messageText }), deps),
    dmTap: (userId: string, data: string) => handleEvent(directEvent(userId, { data }), deps),
    follow: (userId: string) => handleEvent(directEvent(userId, { follow: true }), deps),
    /** 把時鐘調到某個時間（之後每次呼叫仍前進一秒）。 */
    setNow(iso: string) {
      deps.now = createClock(iso);
    },
    /** 兩個人各傳一則訊息，完成成員登記。 */
    async bothSayHi() {
      await scenario.send(EMILY, '嗨');
      await scenario.send(BOB, '嗨');
    },
    /** 預設查這個群組的帳本；傳 userId 查那個人的個人帳本。 */
    entries: (ledgerId: string = groupId) =>
      db.query<{
        id: string;
        kind: string;
        status: string;
        payer_id: string;
        amount: number;
        item: string | null;
        category: string | null;
        shares: Record<string, number> | null;
        occurred_on: string;
        raw_text: string;
        created_by: string;
        awaiting_custom_split: boolean;
      }>(
        `select id, kind, status, payer_id, amount, item, category, shares, occurred_on::text as occurred_on,
                raw_text, created_by, awaiting_custom_split
         from entries where ledger_id = $1 order by created_at, id`,
        [ledgerId],
      ),
    close: () => db.close(),
  };
  return scenario;
}

/** 取出回覆裡某顆按鈕的 postback 資料。 */
export function buttonData(messages: OutMessage[], label: string): string {
  for (const message of messages) {
    if (message.type !== 'buttons') continue;
    const button = message.buttons.find((b) => b.label === label);
    if (button) return button.data;
  }
  throw new Error(`找不到按鈕：${label}`);
}

export function texts(messages: OutMessage[]): string[] {
  return messages.map((m) => m.text);
}
