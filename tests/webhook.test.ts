import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { processWebhook, type WebhookDeps } from '@/lib/webhook';
import { createFakeLine, createFakeParser, createTestDb, sign, TEST_SECRET, textEvent, type FakeLine } from './helpers';

describe('webhook：驗簽與去重', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>;
  let line: FakeLine;
  let deps: WebhookDeps;

  beforeEach(async () => {
    db = await createTestDb();
    line = createFakeLine();
    deps = { db, line, parser: createFakeParser(), channelSecret: TEST_SECRET, now: () => new Date('2026-11-30T04:00:00Z') };
  });
  afterEach(() => db.close());

  it('沒有簽章或簽章不符時回 401，不處理事件', async () => {
    const body = JSON.stringify({ events: [textEvent('G1', 'U1', '哈囉')] });
    expect((await processWebhook(body, null, deps)).status).toBe(401);
    expect((await processWebhook(body, sign(body, 'wrong-secret'), deps)).status).toBe(401);
    expect(line.replies).toHaveLength(0);
  });

  it('LINE 後台按 Verify（空的 events）時回 200', async () => {
    const body = JSON.stringify({ destination: 'x', events: [] });
    expect((await processWebhook(body, sign(body), deps)).status).toBe(200);
  });

  it('簽章正確時處理事件並用 reply token 回覆', async () => {
    const event = textEvent('G1', 'U1', '哈囉');
    const body = JSON.stringify({ events: [event] });
    expect((await processWebhook(body, sign(body), deps)).status).toBe(200);
    expect(line.replies).toHaveLength(1);
    expect(line.replies[0]?.replyToken).toBe(event.replyToken);
  });

  it('同一個 webhookEventId 重送時只處理一次', async () => {
    const body = JSON.stringify({ events: [textEvent('G1', 'U1', '哈囉')] });
    await processWebhook(body, sign(body), deps);
    await processWebhook(body, sign(body), deps);
    expect(line.replies).toHaveLength(1);
  });

  it('回覆失敗時仍回 200，並把事件記錄拿掉讓重送可以重做', async () => {
    const body = JSON.stringify({ events: [textEvent('G1', 'U1', '哈囉')] });
    line.failNextReply = true;
    expect((await processWebhook(body, sign(body), deps)).status).toBe(200);
    expect(await db.query('select id from webhook_events')).toHaveLength(0);
    await processWebhook(body, sign(body), deps);
    expect(await db.query('select id from webhook_events')).toHaveLength(1);
  });
});
