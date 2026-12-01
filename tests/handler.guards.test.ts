import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { handleEvent } from '@/lib/handler';
import { MSG } from '@/lib/reply';
import { processWebhook } from '@/lib/webhook';
import { BOB, createScenario, EMILY, joinEvent, sign, TEST_SECRET, textEvent, texts, type Scenario } from './helpers';

let s: Scenario;
beforeEach(async () => {
  s = await createScenario();
});
afterEach(() => s.close());

const LEAVE = [{ type: 'text', text: MSG.tooManyPeople, leave: true }];

describe('多人群組保護', () => {
  it('被加進超過兩人的群組：說明一次就離開，不建立帳本', async () => {
    s.line.memberCount = 30;
    expect(await s.join()).toEqual(LEAVE);
    expect(await s.db.query('select id from ledgers')).toEqual([]);
  });

  it('兩人群組照常運作；只有一個人時也可以（另一半還沒進來）', async () => {
    expect(await s.join()).toMatchObject([{ type: 'buttons' }]);
    s.line.memberCount = 1;
    expect(await s.join()).toMatchObject([{ type: 'buttons' }]);
  });

  it('查不到群組人數時照常運作', async () => {
    s.line.memberCount = null;
    expect(await s.join()).toMatchObject([{ type: 'buttons' }]);
  });

  it('兩人群組後來又加了人：離開，但記錄留著', async () => {
    await s.bothSayHi();
    await s.tap('setting:default_split:half');
    await s.send(EMILY, '晚餐 480');
    expect(await handleEvent(joinEvent(s.groupId, 'memberJoined'), s.deps)).toEqual([]);
    s.line.memberCount = 3;
    expect(await handleEvent(joinEvent(s.groupId, 'memberJoined'), s.deps)).toEqual(LEAVE);
    expect(await s.entries()).toMatchObject([{ amount: 480, status: 'confirmed' }]);
  });

  it('webhook：先回覆再離開群組；一般回覆不會離開', async () => {
    const deps = { ...s.deps, channelSecret: TEST_SECRET };
    const hello = JSON.stringify({ events: [textEvent('G1', EMILY, '嗨')] });
    await processWebhook(hello, sign(hello), deps);
    expect(s.line.left).toEqual([]);

    s.line.memberCount = 5;
    const join = JSON.stringify({ events: [joinEvent('G9')] });
    await processWebhook(join, sign(join), deps);
    expect(texts(s.line.replies.at(-1)?.messages ?? [])).toEqual([MSG.tooManyPeople]);
    expect(s.line.left).toEqual(['group:G9']);
  });

  it('webhook：多人聊天室回覆說明後離開', async () => {
    const deps = { ...s.deps, channelSecret: TEST_SECRET };
    const event = { type: 'message', webhookEventId: 'evt-room', replyToken: 'rt-room', source: { type: 'room', roomId: 'R1', userId: EMILY }, message: { type: 'text', text: '晚餐 480' } };
    const body = JSON.stringify({ events: [event] });
    await processWebhook(body, sign(body), deps);
    expect(s.line.left).toEqual(['room:R1']);
  });
});

describe('LLM 壞掉（額度用完、服務中斷）', () => {
  beforeEach(async () => {
    await s.bothSayHi();
    await s.tap('setting:default_split:half');
    s.parser.broken = true;
  });

  it('群組：像記帳或指令的訊息回一句說明，閒聊不回覆', async () => {
    expect(texts(await s.send(EMILY, '午餐 240'))).toEqual([MSG.llmDown]);
    expect(texts(await s.send(BOB, '結算'))).toEqual([MSG.llmDown]);
    expect(await s.send(EMILY, '好累喔')).toEqual([]);
    expect(await s.entries()).toEqual([]);
  });

  it('個人帳本也一樣', async () => {
    expect(texts(await s.dm(EMILY, '午餐 240'))).toEqual([MSG.llmDown]);
    expect(await s.dm(EMILY, '哈囉')).toEqual([]);
  });

  it('「設定」不經過 LLM，照常可用；恢復後照常記帳', async () => {
    expect(await s.send(EMILY, '設定')).toMatchObject([{ type: 'buttons' }]);
    s.parser.broken = false;
    await s.send(EMILY, '晚餐 480');
    expect(await s.entries()).toMatchObject([{ amount: 480 }]);
  });
});
