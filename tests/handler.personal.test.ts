/**
 * 一對一聊天的個人帳本，以及兩種帳本的月報。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MSG, toLineMessages } from '@/lib/reply';
import { BOB, buttonData, createScenario, EMILY, parsed, texts, type Scenario } from './helpers';

let s: Scenario;
beforeEach(async () => {
  s = await createScenario();
});
afterEach(() => s.close());

describe('個人帳本（一對一聊天）', () => {
  it('加好友時說明怎麼用，不建立帳本', async () => {
    expect(texts(await s.follow(EMILY))).toEqual([MSG.personalWelcome]);
    expect(await s.db.query('select id from ledgers')).toEqual([]);
  });

  it('第一則訊息就能記帳：帳本是自己的 userId，成員只有自己', async () => {
    const reply = await s.dm(EMILY, '晚餐 480');
    expect(texts(reply)).toEqual(['已記：晚餐 480']);
    expect(await s.db.query('select id from ledgers')).toEqual([{ id: EMILY }]);
    expect(await s.db.query('select ledger_id, line_user_id, display_name from members')).toEqual([
      { ledger_id: EMILY, line_user_id: EMILY, display_name: 'Emily' },
    ]);
    expect(await s.entries(EMILY)).toMatchObject([
      { status: 'confirmed', payer_id: EMILY, amount: 480, category: '餐飲', shares: { [EMILY]: 480 } },
    ]);
  });

  it('卡片上有分類，只有「刪除」按鈕，沒有「改分法」', async () => {
    const reply = await s.dm(EMILY, '昨天的計程車 250');
    expect(reply).toMatchObject([
      {
        text: '已記：計程車 250（11/29）',
        card: {
          kind: 'entry',
          rows: [
            { label: '分類', value: '交通' },
            { label: '日期', value: '11/29' },
          ],
        },
      },
    ]);
    const json = JSON.stringify(toLineMessages(reply));
    expect(json).toContain('刪除');
    expect(json).not.toContain('改分法');
  });

  it('不管句子裡說誰付、怎麼分，都記成自己的', async () => {
    await s.dm(EMILY, '幫他買耳機 1200');
    await s.dm(EMILY, '他剛付了停車費 100');
    expect((await s.entries(EMILY)).map((e) => [e.payer_id, e.shares])).toEqual([
      [EMILY, { [EMILY]: 1200 }],
      [EMILY, { [EMILY]: 100 }],
    ]);
  });

  it('刪掉上一筆、改上一筆的金額', async () => {
    await s.dm(EMILY, '晚餐 480');
    expect(texts(await s.dm(EMILY, '上一筆改成 520'))).toEqual(['已修改：晚餐 480 → 520，算 Emily 的']);
    expect(await s.entries(EMILY)).toMatchObject([{ amount: 520, shares: { [EMILY]: 520 } }]);
    expect(texts(await s.dm(EMILY, '刪掉上一筆'))).toEqual(['已刪除：晚餐 520']);
    expect(await s.entries(EMILY)).toMatchObject([{ status: 'deleted' }]);
  });

  it('點卡片上的「刪除」：先問、確定才刪', async () => {
    const reply = await s.dm(EMILY, '晚餐 480');
    const ask = await s.dmTap(EMILY, buttonData(reply, '刪除'));
    expect(texts(ask)).toEqual(['要刪除「晚餐 480」嗎？']);
    expect(texts(await s.dmTap(EMILY, buttonData(ask, '確定刪除')))).toEqual(['已刪除：晚餐 480']);
    expect(await s.entries(EMILY)).toMatchObject([{ status: 'deleted' }]);
  });

  it('結算、還款、分法在個人帳本不適用', async () => {
    for (const message of ['結算', '還款 2000', '已還清', '對半']) {
      expect(texts(await s.dm(EMILY, message))).toEqual([MSG.personalNoSplit]);
    }
    expect(await s.entries(EMILY)).toEqual([]);
  });

  it('看不懂或閒聊時回一句怎麼用', async () => {
    expect(texts(await s.dm(EMILY, '今天好累'))).toEqual([MSG.personalHelp]);
    expect(texts(await s.dm(EMILY, '怪訊息'))).toEqual([MSG.personalHelp]);
    expect(texts(await s.dm(EMILY, '晚餐'))).toEqual([MSG.personalHelp]);
  });

  it('LLM 逾時：回覆請再傳一次', async () => {
    expect(texts(await s.dm(EMILY, '__timeout__'))).toEqual([MSG.timeout]);
  });

  it('LLM 收到的仍然只有文字、日期與顯示名稱', async () => {
    await s.dm(EMILY, '晚餐 480');
    expect(s.parser.calls.at(-1)).toEqual({ text: '晚餐 480', today: '2026-11-30', otherName: '對方', senderName: 'Emily' });
    expect(JSON.stringify(s.parser.calls)).not.toContain(EMILY);
  });

  it('拿不到顯示名稱時用「我」', async () => {
    s.line.names[EMILY] = null;
    await s.dm(EMILY, '晚餐 480');
    expect(await s.db.query('select display_name from members')).toEqual([{ display_name: '我' }]);
  });
});

describe('個人帳本與群組帳本互不相干', () => {
  it('兩個人的個人帳本彼此看不到', async () => {
    await s.dm(EMILY, '晚餐 480');
    await s.dm(BOB, '飲料 65');
    expect(texts(await s.dm(BOB, '刪掉上一筆'))).toEqual(['已刪除：飲料 65']);
    expect(texts(await s.dm(BOB, '刪掉上一筆'))).toEqual([MSG.nothingToDelete]);
    expect(await s.entries(EMILY)).toMatchObject([{ status: 'confirmed', amount: 480 }]);
    expect(await s.entries(BOB)).toMatchObject([{ status: 'deleted', amount: 65 }]);
  });

  it('別人的刪除按鈕在自己的聊天室無效', async () => {
    const reply = await s.dm(EMILY, '晚餐 480');
    const data = buttonData(reply, '刪除').replace(':ask', ':yes');
    expect(texts(await s.dmTap(BOB, data))).toEqual([MSG.entryNotFound]);
    expect(await s.entries(EMILY)).toMatchObject([{ status: 'confirmed' }]);
  });

  it('個人帳本的記錄不影響群組的結算與月報，反過來也是', async () => {
    await s.bothSayHi();
    await s.tap('setting:default_split:half');
    await s.send(EMILY, '晚餐 480');
    await s.dm(EMILY, '昨天的計程車 250');
    expect(texts(await s.send(EMILY, '結算'))).toEqual(['結算：Emily 多付 240。Bob 轉 240 給 Emily 即可結清']);
    expect(texts(await s.send(EMILY, '報表'))[0]).toContain('11 月報表（1 筆）\nEmily 花了 240、Bob 花了 240\n共同開銷 480');
    expect(texts(await s.dm(EMILY, '報表'))[0]).toContain('11 月個人花費：250（1 筆）');
  });
});

describe('月報', () => {
  it('個人帳本：總額、分類、一句觀察', async () => {
    s.parser.table['月初的房租 9000'] = parsed({ intent: 'expense', amount: 9000, item: '房租', category: '居住', payer: 'sender', date: '2026-11-03' });
    await s.dm(EMILY, '月初的房租 9000');
    await s.dm(EMILY, '晚餐 480');
    await s.dm(EMILY, '飲料 65');
    await s.dm(EMILY, '昨天的計程車 250');
    const reply = await s.dm(EMILY, '這個月花了多少');
    expect(texts(reply)).toEqual(['11 月個人花費：9,795（4 筆）\n居住 9,000、餐飲 545、交通 250\n居住佔 92%，第 1 週花最多']);
    expect(reply).toMatchObject([
      { buttons: [], card: { kind: 'report', title: '11 月個人花費', total: 9795, weeks: [9000, 0, 0, 795] } },
    ]);
    const json = JSON.stringify(toLineMessages(reply));
    for (const piece of ['NT$9,795', '第 1 週', '第 4 週', '居住', 'NT$545']) expect(json).toContain(piece);
  });

  it('沒有記錄的月份', async () => {
    await s.dm(EMILY, '晚餐 480');
    expect(texts(await s.dm(EMILY, '上個月花多少'))).toEqual(['10 月個人花費：還沒有記錄']);
  });

  it('指定月份：上個月的記錄', async () => {
    s.parser.table['上個月的機票 12000'] = parsed({ intent: 'expense', amount: 12000, item: '機票', category: '旅遊', payer: 'sender', date: '2026-10-12' });
    await s.dm(EMILY, '上個月的機票 12000');
    expect(texts(await s.dm(EMILY, '上個月花多少'))).toEqual(['10 月個人花費：12,000（1 筆）\n旅遊 12,000\n旅遊佔 100%']);
    expect(texts(await s.dm(EMILY, '報表'))).toEqual(['11 月個人花費：還沒有記錄']);
  });

  it('跨月之後「報表」看的是新的月份', async () => {
    await s.dm(EMILY, '晚餐 480');
    s.setNow('2026-12-01T04:00:00Z');
    expect(texts(await s.dm(EMILY, '報表'))).toEqual(['12 月個人花費：還沒有記錄']);
  });

  it('群組：每個人花了多少、共同開銷、各分類；還款和還沒選分法的不算', async () => {
    await s.bothSayHi();
    await s.send(EMILY, '晚餐 480 對半');
    await s.send(BOB, '幫他買耳機 1200'); // Bob 付、算 Emily 的：是共同帳
    await s.send(EMILY, '午餐 120 自己的'); // Emily 的個人花費
    await s.send(EMILY, '還款 2000');
    await s.send(EMILY, '飲料 65'); // 還沒選分法
    const reply = await s.send(BOB, '報表');
    expect(texts(reply)[0]).toContain(
      '11 月報表（3 筆）\nEmily 花了 1,560、Bob 花了 240\n共同開銷 1,680\n各分類：日用品 1,200、餐飲 600\n日用品佔 67%',
    );
    expect(reply[0]).toMatchObject({
      card: {
        kind: 'report',
        title: '11 月報表',
        rows: [
          { label: 'Emily 花了', amount: 1560 },
          { label: 'Bob 花了', amount: 240 },
          { label: '共同開銷', amount: 1680 },
        ],
      },
    });
    const json = JSON.stringify(toLineMessages(reply));
    for (const piece of ['Emily 花了', 'NT$1,560', '共同開銷', 'NT$1,680', '各分類']) expect(json).toContain(piece);
  });

  it('LLM 給了不存在的日期時當作這個月', async () => {
    s.parser.table['怪報表'] = { ...parsed({ intent: 'report' }), date: '2026-10-01' };
    await s.dm(EMILY, '晚餐 480');
    expect(texts(await s.dm(EMILY, '怪報表'))).toEqual(['10 月個人花費：還沒有記錄']);
  });
});
