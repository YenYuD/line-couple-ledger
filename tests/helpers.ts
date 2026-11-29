import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import type { Db } from '@/lib/db';
import type { LineApi, LineEvent } from '@/lib/line';
import type { OutMessage } from '@/lib/reply';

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
};

/** 假的 LINE：記下所有回覆，顯示名稱從 names 查。 */
export function createFakeLine(names: Record<string, string | null> = {}): FakeLine {
  const fake: FakeLine = {
    replies: [],
    names,
    nameLookups: 0,
    failNextReply: false,
    async getGroupMemberName(_groupId, userId) {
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

export function joinEvent(groupId: string): LineEvent {
  return {
    type: 'join',
    webhookEventId: nextId('evt'),
    replyToken: nextId('rt'),
    source: { type: 'group', groupId },
  };
}
