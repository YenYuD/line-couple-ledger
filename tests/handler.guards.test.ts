import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { handleEvent } from '@/lib/handler';
import { MSG, toLineMessages } from '@/lib/reply';
import { processWebhook } from '@/lib/webhook';
import { BOB, createScenario, EMILY, joinEvent, parsed, sign, TEST_SECRET, textEvent, texts, type Scenario } from './helpers';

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

describe('一則訊息裡每行各一筆', () => {
  beforeEach(async () => {
    await s.bothSayHi();
    await s.tap('setting:default_split:half');
  });

  it('群組：每行各記一筆，各回一張卡片，原始訊息存的是那一行', async () => {
    const before = s.parser.calls.length;
    const reply = await s.send(BOB, '飲料 65\n晚餐 480');
    expect(reply).toHaveLength(2);
    expect(await s.entries()).toMatchObject([
      { amount: 65, item: '飲料', payer_id: BOB, raw_text: '飲料 65', status: 'confirmed' },
      { amount: 480, item: '晚餐', payer_id: BOB, raw_text: '晚餐 480', status: 'confirmed' },
    ]);
    expect(s.parser.calls.slice(before).map((c) => c.text)).toEqual(['飲料 65', '晚餐 480']);
  });

  it('每次都問分法時，兩筆都變成待確認', async () => {
    await s.tap('setting:default_split:ask');
    await s.send(EMILY, '飲料 65\n\n晚餐 480');
    expect(await s.entries()).toMatchObject([{ status: 'pending' }, { status: 'pending' }]);
  });

  it('第二行不是支出（在講分法）時，整則當一句話', async () => {
    s.parser.table['晚餐 480\n我 300 他 180'] = parsed({
      intent: 'expense', amount: 480, item: '晚餐', category: '餐飲', payer: 'sender', split: { type: 'amounts', sender_amount: 300, other_amount: 180 },
    });
    await s.send(EMILY, '晚餐 480\n我 300 他 180');
    expect(await s.entries()).toMatchObject([{ amount: 480, shares: { [EMILY]: 300, [BOB]: 180 } }]);
  });

  it('有一行沒有數字時不拆', async () => {
    const before = s.parser.calls.length;
    await s.send(EMILY, '晚餐 480\n好飽');
    expect(s.parser.calls.slice(before).map((c) => c.text)).toEqual(['晚餐 480\n好飽']);
  });

  it('個人帳本也可以一次記多筆', async () => {
    expect(await s.dm(EMILY, '飲料 65\n晚餐 480')).toHaveLength(2);
    expect(await s.entries(EMILY)).toMatchObject([{ amount: 65 }, { amount: 480 }]);
  });

  it('其中一行 LLM 失敗時整則都不記', async () => {
    s.parser.broken = true;
    expect(texts(await s.send(EMILY, '飲料 65\n晚餐 480'))).toEqual([MSG.llmDown]);
    expect(await s.entries()).toEqual([]);
  });
});

describe('月報卡片的排版', () => {
  it('只有一週有花費時不畫每週長條；兩週以上才畫，並寫上金額', async () => {
    await s.dm(EMILY, '晚餐 480');
    const oneWeek = JSON.stringify(toLineMessages(await s.dm(EMILY, '報表')));
    expect(oneWeek).toContain('各分類');
    expect(oneWeek).not.toContain('每週花費');

    s.parser.table['月初的房租 9000'] = parsed({ intent: 'expense', amount: 9000, item: '房租', category: '居住', payer: 'sender', date: '2026-11-03' });
    await s.dm(EMILY, '月初的房租 9000');
    const twoWeeks = JSON.stringify(toLineMessages(await s.dm(EMILY, '報表')));
    for (const piece of ['各分類', '每週花費', '第 1 週', '"9,000"', '"480"']) expect(twoWeeks).toContain(piece);
    expect(twoWeeks.indexOf('各分類')).toBeLessThan(twoWeeks.indexOf('每週花費'));
  });
});

describe('沒講分法：帳本設為「算自己的」', () => {
  beforeEach(async () => {
    await s.bothSayHi();
    expect(texts(await s.tap('setting:default_split:own'))).toEqual([MSG.settingOwn]);
  });

  it('直接記成付款人自己全額負擔，不影響結算，可以改分法', async () => {
    const reply = await s.send(EMILY, '晚餐 480');
    expect(texts(reply)).toEqual(['已記：晚餐 480\nEmily 付，算 Emily 的']);
    expect(reply).toMatchObject([{ buttons: [{ label: '改分法' }, { label: '刪除' }] }]);
    expect(await s.entries()).toMatchObject([{ status: 'confirmed', payer_id: EMILY, shares: { [EMILY]: 480 } }]);
    expect(texts(await s.send(EMILY, '結算'))[0]).toContain('目前沒有差額');
  });

  it('幫對方記（他付的）：算他自己的', async () => {
    await s.send(EMILY, '他剛付了停車費 100');
    expect(await s.entries()).toMatchObject([{ payer_id: BOB, shares: { [BOB]: 100 } }]);
  });

  it('有講分法時照講的分', async () => {
    await s.send(EMILY, '晚餐 480 對半');
    expect(await s.entries()).toMatchObject([{ shares: { [EMILY]: 240, [BOB]: 240 } }]);
  });

  it('月報：算自己的那筆只算進自己花的，不算共同開銷', async () => {
    await s.send(EMILY, '飲料 65');
    await s.send(EMILY, '晚餐 480 對半');
    expect(texts(await s.send(EMILY, '報表'))[0]).toContain('Emily 花了 305、Bob 花了 240\n共同開銷 480');
  });
});

describe('月報卡：點名字看個人的分類', () => {
  type ReportReply = { card?: { rows?: { label: string; data?: string }[]; hint?: string } };
  const rowData = (reply: unknown[], label: string) => (reply[0] as ReportReply).card?.rows?.find((r) => r.label === label)?.data ?? '';

  beforeEach(async () => {
    await s.bothSayHi();
    await s.tap('setting:default_split:half');
    await s.send(EMILY, '晚餐 480'); // 對半
    await s.send(EMILY, '午餐 120 自己的'); // Emily 自己的
    await s.send(BOB, '幫他買耳機 1200'); // Bob 付、算 Emily 的
    await s.send(BOB, '昨天的計程車 250'); // 對半，11/29
  });

  it('點名字：回一張那個人自己負擔的分類卡', async () => {
    const report = await s.send(EMILY, '報表');
    const mine = await s.tap(rowData(report, 'Emily 花了'));
    expect(texts(mine)).toEqual(['11 月 Emily 的花費：1,685（4 筆）\n日用品 1,200、餐飲 360、交通 125\n日用品佔 71%']);
    expect(mine).toMatchObject([{ card: { kind: 'report', title: '11 月 Emily 的花費', total: 1685 } }]);
    // 個人的卡片上沒有可以再點的東西。
    expect((mine[0] as ReportReply).card?.rows).toBeUndefined();
    expect((mine[0] as ReportReply).card?.hint).toBeUndefined();
    expect(JSON.stringify(toLineMessages(mine))).not.toContain('postback');

    const his = await s.tap(rowData(report, 'Bob 花了'));
    expect(texts(his)).toEqual(['11 月 Bob 的花費：365（2 筆）\n餐飲 240、交通 125\n餐飲佔 66%']);
  });

  it('有對外網址時，個人的分類卡附圓餅圖與圖例；網址只帶比例', async () => {
    s.deps.baseUrl = 'https://ledger.example.com';
    const report = await s.send(EMILY, '報表');
    // 總表不畫圓餅圖。
    expect(JSON.stringify(toLineMessages(report))).not.toContain('/api/pie');
    const mine = await s.tap(rowData(report, 'Emily 花了'));
    expect(mine).toMatchObject([{ card: { pie: 'https://ledger.example.com/api/pie?p=712,214,74' } }]);
    const json = JSON.stringify(toLineMessages(mine));
    for (const piece of ['"type":"image"', '71%', '21%', '7%', 'NT$1,200']) expect(json).toContain(piece);
    for (const secret of [EMILY, '1685', '1200"']) expect(String((mine[0] as { card?: { pie?: string } }).card?.pie)).not.toContain(secret);
  });

  it('對外網址不是 https 時不附圖', async () => {
    s.deps.baseUrl = 'http://localhost:3000';
    const mine = await s.tap(rowData(await s.send(EMILY, '報表'), 'Emily 花了'));
    expect(JSON.stringify(toLineMessages(mine))).not.toContain('"type":"image"');
  });

  it('只有名字那兩列可以點；卡片上有提示', async () => {
    const report = await s.send(EMILY, '報表');
    expect(rowData(report, '共同開銷')).toBe('');
    const json = JSON.stringify(toLineMessages(report));
    expect(json).toContain('點名字看個人的分類');
    expect(json).toContain(`report:2026-11:who:${EMILY}`);
    expect(json.match(/"type":"postback"/g)).toHaveLength(2);
  });

  it('不認得的人不回覆；個人帳本的月報沒有可以點的列', async () => {
    expect(await s.tap('report:2026-11:who:U-nobody')).toEqual([]);
    await s.dm(EMILY, '晚餐 480');
    expect(JSON.stringify(toLineMessages(await s.dm(EMILY, '報表')))).not.toContain('postback');
  });
});
