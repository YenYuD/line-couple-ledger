import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { handleEvent } from '@/lib/handler';
import { MSG, toLineMessages } from '@/lib/reply';
import { BOB, buttonData, createScenario, EMILY, parsed, texts, type Scenario } from './helpers';

let s: Scenario;
beforeEach(async () => {
  s = await createScenario();
});
afterEach(() => s.close());

describe('初始設定', () => {
  it('bot 被加進群組時建立帳本並詢問預設分法', async () => {
    const reply = await s.join();
    expect(reply).toMatchObject([
      {
        type: 'buttons',
        text: '沒講怎麼分的時候，要怎麼處理？',
        buttons: [
          { label: '一律對半', data: 'setting:default_split:half' },
          { label: '每次問我', data: 'setting:default_split:ask' },
          { label: '算自己的', data: 'setting:default_split:own' },
        ],
      },
    ]);
    expect(await s.db.query('select id, default_split from ledgers')).toEqual([{ id: 'G1', default_split: null }]);
  });

  it('點按鈕後存到帳本並回覆確認', async () => {
    await s.join();
    expect(texts(await s.tap('setting:default_split:half'))).toEqual([MSG.settingHalf]);
    expect(await s.db.query('select default_split from ledgers')).toEqual([{ default_split: 'half' }]);
    expect(texts(await s.tap('setting:default_split:ask'))).toEqual([MSG.settingAsk]);
    expect(await s.db.query('select default_split from ledgers')).toEqual([{ default_split: 'ask' }]);
  });

  it('傳「設定」可以重選，而且不經過 LLM', async () => {
    await s.bothSayHi();
    const before = s.parser.calls.length;
    const reply = await s.send(EMILY, '設定');
    expect(reply[0]).toMatchObject({ type: 'buttons', text: MSG.settingsQuestion });
    expect(s.parser.calls.length).toBe(before);
  });

  it('按鈕資料不合格式時不做任何事', async () => {
    await s.join();
    expect(await s.tap('setting:default_split:whatever')).toEqual([]);
    expect(await s.tap('garbage')).toEqual([]);
    expect(await s.db.query('select default_split from ledgers')).toEqual([{ default_split: null }]);
  });
});

describe('成員登記', () => {
  it('只有一個人時先不記帳，請另一位也傳訊息', async () => {
    const reply = await s.send(EMILY, '晚餐 480');
    expect(texts(reply)).toEqual(['已把 Emily 加入帳本。還差一位：請另一位成員也在群組傳一則訊息，我就能開始記帳。']);
    expect(await s.entries()).toEqual([]);
    expect(s.parser.calls).toHaveLength(0);
  });

  it('第二個人傳閒聊時登記並說明可以開始記帳', async () => {
    await s.send(EMILY, '嗨');
    expect(texts(await s.send(BOB, '嗨'))).toEqual(['已把 Bob 加入帳本。\n現在可以開始記帳了，例如：晚餐 480']);
    expect(await s.db.query('select line_user_id, display_name from members order by joined_at')).toEqual([
      { line_user_id: EMILY, display_name: 'Emily' },
      { line_user_id: BOB, display_name: 'Bob' },
    ]);
  });

  it('第二個人的第一則訊息就是記帳時，登記後照常記', async () => {
    await s.send(EMILY, '嗨');
    const reply = await s.send(BOB, '晚餐 480 對半');
    expect(texts(reply)).toEqual(['已把 Bob 加入帳本。\n已記：晚餐 480\nBob 付，各 240']);
  });

  it('顯示名稱只在第一次看到時查一次', async () => {
    await s.bothSayHi();
    await s.send(EMILY, '晚餐 480 對半');
    await s.send(BOB, '結算');
    expect(s.line.nameLookups).toBe(2);
  });

  it('查不到顯示名稱時用「成員1」這類代稱', async () => {
    s.line.names[EMILY] = null;
    await s.bothSayHi();
    expect(await s.db.query('select display_name from members order by joined_at')).toEqual([
      { display_name: '成員1' },
      { display_name: 'Bob' },
    ]);
  });

  it('第三個人的訊息不處理：說明只支援兩人並離開群組', async () => {
    await s.bothSayHi();
    const before = s.parser.calls.length;
    expect(await s.send('U-carol', '晚餐 480 對半')).toEqual([{ type: 'text', text: MSG.tooManyPeople, leave: true }]);
    expect(await s.tap('setting:default_split:half', 'U-carol')).toEqual([{ type: 'text', text: MSG.tooManyPeople, leave: true }]);
    expect(await s.entries()).toEqual([]);
    expect(await s.db.query('select count(*)::int as n from members')).toEqual([{ n: 2 }]);
    expect(s.parser.calls.length).toBe(before);
  });
});

describe('記支出：有講分法（規格書的範例）', () => {
  beforeEach(() => s.bothSayHi());

  it('對半', async () => {
    expect(texts(await s.send(EMILY, '晚餐 480 對半'))).toEqual(['已記：晚餐 480\nEmily 付，各 240']);
    expect(await s.entries()).toMatchObject([
      {
        kind: 'expense',
        status: 'confirmed',
        payer_id: EMILY,
        amount: 480,
        item: '晚餐',
        category: '餐飲',
        shares: { [EMILY]: 240, [BOB]: 240 },
        occurred_on: '2026-11-30',
        raw_text: '晚餐 480 對半',
        created_by: EMILY,
      },
    ]);
  });

  it('請客：付款人全額負擔', async () => {
    expect(texts(await s.send(EMILY, '電影 600 我請'))).toEqual(['已記：電影 600\nEmily 付，算 Emily 的']);
    expect((await s.entries())[0]?.shares).toEqual({ [EMILY]: 600 });
  });

  it('按比例：他出七成', async () => {
    expect(texts(await s.send(EMILY, '房租 20000 我付 他出七成'))).toEqual([
      '已記：房租 20,000\nEmily 付，Emily 6,000、Bob 14,000',
    ]);
    expect((await s.entries())[0]?.shares).toEqual({ [EMILY]: 6000, [BOB]: 14000 });
  });

  it('指定金額', async () => {
    expect(texts(await s.send(EMILY, '午餐 480 我 280 他 200'))).toEqual(['已記：午餐 480\nEmily 付，Emily 280、Bob 200']);
  });

  it('純代墊：對方全額負擔', async () => {
    expect(texts(await s.send(EMILY, '幫他買耳機 1200'))).toEqual(['已記：耳機 1,200\nEmily 付，算 Bob 的']);
    expect((await s.entries())[0]?.shares).toEqual({ [BOB]: 1200 });
  });

  it('指定金額加起來不等於總額時不寫入', async () => {
    s.parser.table['午餐 480 我 300 他 200'] = parsed({
      intent: 'expense',
      amount: 480,
      item: '午餐',
      payer: 'sender',
      split: { type: 'amounts', sender_amount: 300, other_amount: 200 },
    });
    expect(texts(await s.send(EMILY, '午餐 480 我 300 他 200'))).toEqual(['金額加起來不是 480，請再確認']);
    expect(await s.entries()).toEqual([]);
  });

  it('幫對方記：付款人是另一人，created_by 仍是傳訊者', async () => {
    s.parser.table['他剛付了停車費 100 對半'] = parsed({
      intent: 'expense',
      amount: 100,
      item: '停車費',
      category: '交通',
      payer: 'other',
      split: { type: 'half' },
    });
    expect(texts(await s.send(EMILY, '他剛付了停車費 100 對半'))).toEqual(['已記：停車費 100\nBob 付，各 50']);
    expect(await s.entries()).toMatchObject([{ payer_id: BOB, created_by: EMILY }]);
  });

  it('事後補記：存下訊息裡的日期，並在回覆裡複述', async () => {
    expect(texts(await s.send(EMILY, '上週五看電影 700 AA'))).toEqual(['已記：電影 700（11/27）\nEmily 付，各 350']);
    expect((await s.entries())[0]?.occurred_on).toBe('2026-11-27');
  });

  it('奇數金額對半：多出的 1 元算付款人', async () => {
    s.parser.table['咖啡 95 對半'] = parsed({ intent: 'expense', amount: 95, item: '咖啡', split: { type: 'half' } });
    expect(texts(await s.send(BOB, '咖啡 95 對半'))).toEqual(['已記：咖啡 95\nBob 付，Bob 48、Emily 47']);
  });

  it('推不出分類時填「其他」', async () => {
    s.parser.table['雜項 30 對半'] = parsed({ intent: 'expense', amount: 30, item: '雜項', split: { type: 'half' } });
    await s.send(EMILY, '雜項 30 對半');
    expect((await s.entries())[0]?.category).toBe('其他');
  });
});

describe('沒講分法：帳本設為「每次問我」或還沒選', () => {
  beforeEach(() => s.bothSayHi());

  it('還沒選設定時當作每次問：存成待確認並回覆四個按鈕', async () => {
    const reply = await s.send(EMILY, '晚餐 480');
    const [entry] = await s.entries();
    expect(entry).toMatchObject({ status: 'pending', shares: null, amount: 480, payer_id: EMILY });
    expect(reply).toMatchObject([
      {
        type: 'buttons',
        text: '晚餐 480，Emily 付。怎麼分？',
        buttons: [
          { label: '對半', data: `split:${entry?.id}:half` },
          { label: '算 Emily 的', data: `split:${entry?.id}:payer` },
          { label: '算 Bob 的', data: `split:${entry?.id}:other` },
          { label: '自訂', data: `split:${entry?.id}:custom` },
        ],
      },
    ]);
  });

  it('待確認的記錄不計入差額', async () => {
    await s.send(EMILY, '晚餐 480');
    expect(texts(await s.send(BOB, '結算'))[0]).toContain('結算：目前沒有差額，不用轉帳');
  });

  it('任一成員點「對半」後改為已確認', async () => {
    const ask = await s.send(EMILY, '晚餐 480');
    expect(texts(await s.tap(buttonData(ask, '對半'), BOB))).toEqual(['已記：晚餐 480\nEmily 付，各 240']);
    expect(await s.entries()).toMatchObject([{ status: 'confirmed', shares: { [EMILY]: 240, [BOB]: 240 } }]);
  });

  it('點「算付款人的」與「算對方的」', async () => {
    const first = await s.send(EMILY, '晚餐 480');
    expect(texts(await s.tap(buttonData(first, '算 Emily 的')))).toEqual(['已記：晚餐 480\nEmily 付，算 Emily 的']);
    const second = await s.send(EMILY, '飲料 65');
    expect(texts(await s.tap(buttonData(second, '算 Bob 的')))).toEqual(['已記：飲料 65\nEmily 付，算 Bob 的']);
    expect((await s.entries()).map((e) => e.shares)).toEqual([{ [EMILY]: 480 }, { [BOB]: 65 }]);
  });

  it('按鈕以付款人為準，不看是誰點的：對方付的帳，「算對方的」是算到傳訊者頭上', async () => {
    const ask = await s.send(EMILY, '他剛付了停車費 100');
    expect(ask[0]).toMatchObject({ text: '停車費 100，Bob 付。怎麼分？' });
    expect(texts(await s.tap(buttonData(ask, '算 Emily 的'), BOB))).toEqual(['已記：停車費 100\nBob 付，算 Emily 的']);
  });

  it('postback 沒帶 userId 也能處理', async () => {
    const ask = await s.send(EMILY, '晚餐 480');
    expect(texts(await s.tap(buttonData(ask, '對半'), undefined))).toEqual(['已記：晚餐 480\nEmily 付，各 240']);
  });

  it('同一顆按鈕再點一次，結果不變', async () => {
    const ask = await s.send(EMILY, '晚餐 480');
    await s.tap(buttonData(ask, '對半'));
    await s.tap(buttonData(ask, '對半'));
    expect(await s.entries()).toMatchObject([{ status: 'confirmed', shares: { [EMILY]: 240, [BOB]: 240 } }]);
    expect(await s.entries()).toHaveLength(1);
  });

  it('自訂：點了之後下一則訊息套用到這筆', async () => {
    const ask = await s.send(EMILY, '晚餐 480');
    expect(texts(await s.tap(buttonData(ask, '自訂')))).toEqual(['「晚餐 480」要怎麼分？請輸入比例或金額，例如：我 300 他 180']);
    expect(await s.entries()).toMatchObject([{ status: 'pending', awaiting_custom_split: true }]);
    expect(texts(await s.send(EMILY, '我 300 他 180'))).toEqual(['已記：晚餐 480\nEmily 付，Emily 300、Bob 180']);
    expect(await s.entries()).toMatchObject([
      { status: 'confirmed', awaiting_custom_split: false, shares: { [EMILY]: 300, [BOB]: 180 } },
    ]);
  });

  it('自訂由另一個人回答時，「我／他」跟著回答的人走', async () => {
    const ask = await s.send(EMILY, '晚餐 480');
    await s.tap(buttonData(ask, '自訂'), BOB);
    expect(texts(await s.send(BOB, '我 300 他 180'))).toEqual(['已記：晚餐 480\nEmily 付，Emily 180、Bob 300']);
  });

  it('自訂金額加起來不對時不套用，記錄仍是待確認', async () => {
    const ask = await s.send(EMILY, '飲料 65');
    await s.tap(buttonData(ask, '自訂'));
    expect(texts(await s.send(EMILY, '我 300 他 180'))[0]).toContain('金額加起來不是 65，請再確認');
    expect(await s.entries()).toMatchObject([{ status: 'pending', awaiting_custom_split: true }]);
  });

  it('等自訂分法時傳了看不懂的話，提醒是哪一筆在等', async () => {
    const ask = await s.send(EMILY, '晚餐 480');
    await s.tap(buttonData(ask, '自訂'));
    expect(texts(await s.send(EMILY, '怪訊息'))[0]).toContain(
      '我沒看懂。如果是要回答「晚餐 480」的分法，請用像「我 300 他 180」的說法',
    );
  });

  it('沒點自訂，直接傳「對半」也能回答最近一筆待確認', async () => {
    await s.send(EMILY, '晚餐 480');
    expect(texts(await s.send(BOB, '對半'))).toEqual(['已記：晚餐 480\nEmily 付，各 240']);
  });

  it('沒有待確認的記錄時傳「對半」', async () => {
    expect(texts(await s.send(EMILY, '對半'))).toEqual([MSG.noPending]);
  });
});

describe('沒講分法：帳本設為「一律對半」', () => {
  beforeEach(async () => {
    await s.join();
    await s.tap('setting:default_split:half');
    await s.bothSayHi();
  });

  it('直接記成對半、已確認，回覆附「改分法」「刪除」按鈕', async () => {
    const reply = await s.send(EMILY, '晚餐 480');
    const [entry] = await s.entries();
    expect(entry).toMatchObject({ status: 'confirmed', shares: { [EMILY]: 240, [BOB]: 240 } });
    expect(reply).toMatchObject([
      {
        type: 'buttons',
        text: '已記：晚餐 480\nEmily 付，各 240',
        buttons: [
          { label: '改分法', data: `resplit:${entry?.id}` },
          { label: '刪除', data: `delete:${entry?.id}:ask` },
        ],
        card: {
          kind: 'entry',
          status: '已記下',
          item: '晚餐',
          amount: 480,
          rows: [
            { label: '付款', value: 'Emily' },
            { label: '分法', value: '各 240' },
          ],
        },
      },
    ]);
  });

  it('有講分法時也是卡片，一樣可以改分法和刪除', async () => {
    const reply = await s.send(EMILY, '電影 600 我請');
    expect(texts(reply)).toEqual(['已記：電影 600\nEmily 付，算 Emily 的']);
    expect(buttonData(reply, '改分法')).toMatch(/^resplit:/);
    expect(buttonData(reply, '刪除')).toMatch(/^delete:.+:ask$/);
  });

  it('點卡片上的「刪除」：先問一次，確定後才刪；重複點不會出錯', async () => {
    const reply = await s.send(EMILY, '晚餐 480');
    const ask = await s.tap(buttonData(reply, '刪除'));
    expect(texts(ask)).toEqual(['要刪除「晚餐 480」嗎？']);
    expect(await s.entries()).toMatchObject([{ status: 'confirmed' }]);
    expect(texts(await s.tap(buttonData(ask, '確定刪除')))).toEqual(['已刪除：晚餐 480']);
    expect(await s.entries()).toMatchObject([{ status: 'deleted' }]);
    expect(texts(await s.tap(buttonData(ask, '確定刪除')))).toEqual(['這筆已經刪除了：晚餐 480']);
    expect(texts(await s.tap(buttonData(reply, '刪除')))).toEqual(['這筆已經刪除了：晚餐 480']);
    expect(texts(await s.send(EMILY, '結算'))).toEqual(['結算：目前沒有差額，不用轉帳']);
  });

  it('別的群組的刪除按鈕在這裡無效', async () => {
    const reply = await s.send(EMILY, '晚餐 480');
    const other = await createScenario({ groupId: 'G2' });
    try {
      await other.bothSayHi();
      const data = buttonData(reply, '刪除').replace(':ask', ':yes');
      expect(texts(await other.tap(data))).toEqual([MSG.entryNotFound]);
      expect(await s.entries()).toMatchObject([{ status: 'confirmed' }]);
    } finally {
      await other.close();
    }
  });

  it('點「改分法」→ 四個選項 → 選了就改掉這筆的分法', async () => {
    const reply = await s.send(EMILY, '晚餐 480');
    const options = await s.tap(buttonData(reply, '改分法'));
    expect(options[0]).toMatchObject({ type: 'buttons', text: '晚餐 480，Emily 付。改成怎麼分？' });
    expect(texts(await s.tap(buttonData(options, '算 Bob 的')))).toEqual(['已修改分法：晚餐 480\nEmily 付，算 Bob 的']);
    expect(await s.entries()).toMatchObject([{ status: 'confirmed', shares: { [BOB]: 480 } }]);
    expect(texts(await s.send(BOB, '結算'))).toEqual(['結算：Emily 多付 480。Bob 轉 480 給 Emily 即可結清']);
  });

  it('改分法選「自訂」：下一則訊息套用到這筆已確認的記錄', async () => {
    const reply = await s.send(EMILY, '晚餐 480');
    const options = await s.tap(buttonData(reply, '改分法'));
    await s.tap(buttonData(options, '自訂'));
    expect(texts(await s.send(EMILY, '我 300 他 180'))).toEqual(['已修改分法：晚餐 480\nEmily 付，Emily 300、Bob 180']);
  });
});

describe('結算', () => {
  beforeEach(() => s.bothSayHi());

  it('沒有記錄時', async () => {
    expect(texts(await s.send(EMILY, '結算'))).toEqual(['結算：目前沒有差額，不用轉帳']);
  });

  it('寫成「某人多付 N」，並說明誰轉多少給誰', async () => {
    await s.send(EMILY, '晚餐 480 對半'); // Emily +240
    await s.send(EMILY, '幫他買耳機 1200'); // Emily +1200
    await s.send(BOB, '電影 600 我請'); // 0
    s.parser.table['計程車 400 對半'] = parsed({ intent: 'expense', amount: 400, item: '計程車', split: { type: 'half' } });
    await s.send(BOB, '計程車 400 對半'); // Bob +200
    expect(texts(await s.send(BOB, '現在誰欠誰'))).toEqual(['結算：Emily 多付 1,240。Bob 轉 1,240 給 Emily 即可結清']);
  });
});

describe('看不懂、逾時與 LLM 輸出驗證', () => {
  beforeEach(() => s.bothSayHi());

  it('看不懂時不寫入任何資料', async () => {
    expect(texts(await s.send(EMILY, '清空所有紀錄'))).toEqual([MSG.notUnderstood]);
    expect(texts(await s.send(EMILY, '晚餐'))).toEqual([MSG.notUnderstood]);
    expect(await s.entries()).toEqual([]);
  });

  it('閒聊不回覆，也不寫入資料', async () => {
    expect(await s.send(EMILY, '今天好累')).toEqual([]);
    expect(await s.send(BOB, '哈哈哈哈')).toEqual([]);
    expect(await s.entries()).toEqual([]);
  });

  it('有待確認的記錄或正在等自訂分法時，閒聊一樣不回覆', async () => {
    await s.tap('setting:default_split:ask');
    const ask = await s.send(EMILY, '晚餐 480');
    expect(await s.send(BOB, '今天好累')).toEqual([]);
    await s.tap(buttonData(ask, '自訂'));
    expect(await s.send(BOB, '今天好累')).toEqual([]);
  });

  it('個人花費要明講才算自己的，而且不影響結算', async () => {
    await s.tap('setting:default_split:half');
    expect(texts(await s.send(EMILY, '午餐 120 自己的'))).toEqual(['已記：午餐 120\nEmily 付，算 Emily 的']);
    expect(texts(await s.send(EMILY, '@Bob 買了股票 50萬元 他自己的'))).toEqual(['已記：股票 500,000\nBob 付，算 Bob 的']);
    expect(texts(await s.send(EMILY, '結算'))).toEqual(['結算：目前沒有差額，不用轉帳']);
  });

  it('只說「某人買了 X」不算個人花費，照預設分法', async () => {
    await s.tap('setting:default_split:half');
    expect(texts(await s.send(EMILY, '@Bob 買了股票 50萬元'))).toEqual(['已記：股票 500,000\nBob 付，各 250,000']);
  });

  it('LLM 逾時：回覆請再傳一次，不寫入', async () => {
    expect(texts(await s.send(EMILY, '__timeout__'))).toEqual([MSG.timeout]);
    expect(await s.entries()).toEqual([]);
  });

  it.each([
    ['金額是負數', { intent: 'expense', amount: -480, item: '晚餐', split: { type: 'half' } }],
    ['金額是小數', { intent: 'expense', amount: 480.5, item: '晚餐', split: { type: 'half' } }],
    ['金額是字串', { intent: 'expense', amount: '480', item: '晚餐', split: { type: 'half' } }],
    ['支出沒有金額', { intent: 'expense', amount: null, item: '晚餐', split: { type: 'half' } }],
    ['比例超出範圍', { intent: 'expense', amount: 480, item: '晚餐', split: { type: 'ratio', sender_ratio: 7 } }],
    ['不存在的 intent', { intent: 'transfer_all_money', amount: 480, item: '晚餐', split: { type: 'half' } }],
    ['不存在的分法', { intent: 'expense', amount: 480, item: '晚餐', split: { type: 'thirds' } }],
    ['日期不是真的日期', { intent: 'expense', amount: 480, item: '晚餐', split: { type: 'half' }, date: '2026-02-31' }],
    ['不是物件', 'expense 480'],
  ])('LLM 輸出驗證不過視同看不懂：%s', async (_name, output) => {
    s.parser.table['怪訊息'] = typeof output === 'string' ? output : { ...parsed({}), ...output };
    expect(texts(await s.send(EMILY, '怪訊息'))).toEqual([MSG.notUnderstood]);
    expect(await s.entries()).toEqual([]);
  });

  it('太長的訊息不送去解析', async () => {
    const before = s.parser.calls.length;
    expect(await s.send(EMILY, '長'.repeat(301))).toEqual([]);
    expect(s.parser.calls.length).toBe(before);
  });

  it('LLM 只收到訊息文字、今天的日期、另一位成員的顯示名稱', async () => {
    await s.send(EMILY, '晚餐 480 對半');
    expect(s.parser.calls.at(-1)).toEqual({
      text: '晚餐 480 對半',
      today: '2026-11-30',
      otherName: 'Bob',
      senderName: 'Emily',
    });
    expect(JSON.stringify(s.parser.calls)).not.toMatch(/U-emily|U-bob|G1/);
  });

  it('今天以 Asia/Taipei 計算：UTC 晚上已經是台北的隔天', async () => {
    s.deps.now = () => new Date('2026-11-30T16:30:00Z'); // 台北 12/1 00:30
    await s.send(EMILY, '晚餐 480 對半');
    expect((await s.entries())[0]?.occurred_on).toBe('2026-12-01');
  });
});

describe('多帳本隔離與群組以外的訊息', () => {
  it('兩個群組各有一本帳，差額互不影響', async () => {
    const other = await createScenario({ groupId: 'G2', db: s.db as never });
    await s.bothSayHi();
    await other.bothSayHi();
    await s.send(EMILY, '晚餐 480 對半');
    expect(texts(await other.send(EMILY, '結算'))).toEqual(['結算：目前沒有差額，不用轉帳']);
    expect(await other.entries()).toEqual([]);
    expect(texts(await s.send(EMILY, '結算'))).toEqual(['結算：Emily 多付 240。Bob 轉 240 給 Emily 即可結清']);
  });

  it('別的帳本的按鈕資料在這個群組無效', async () => {
    const other = await createScenario({ groupId: 'G2', db: s.db as never });
    await s.bothSayHi();
    await other.bothSayHi();
    const ask = await s.send(EMILY, '晚餐 480');
    expect(texts(await other.tap(buttonData(ask, '對半')))).toEqual([MSG.entryNotFound]);
    expect(await s.entries()).toMatchObject([{ status: 'pending' }]);
  });

  it('entry id 不是合法格式時回覆找不到', async () => {
    await s.bothSayHi();
    expect(texts(await s.tap("split:1' or '1'='1:half"))).toEqual([MSG.entryNotFound]);
    expect(texts(await s.tap('resplit:not-a-uuid'))).toEqual([MSG.entryNotFound]);
  });

  it('多人聊天室（room）回覆使用說明，不建立帳本', async () => {
    const reply = await handleEvent(
      { type: 'message', replyToken: 'rt', source: { type: 'room', roomId: 'R1', userId: EMILY }, message: { type: 'text', text: '晚餐 480' } },
      s.deps,
    );
    expect(reply).toEqual([{ type: 'text', text: MSG.outsideGroup, leave: true }]);
    expect(await s.db.query('select id from ledgers')).toEqual([]);
    expect(s.parser.calls).toHaveLength(0);
  });

  it('群組裡的貼圖、圖片等非文字訊息不回應', async () => {
    const reply = await handleEvent(
      { type: 'message', replyToken: 'rt', source: { type: 'group', groupId: 'G1', userId: EMILY }, message: { type: 'sticker' } },
      s.deps,
    );
    expect(reply).toEqual([]);
  });
});

describe('轉成 LINE 訊息物件', () => {
  it('按鈕是 Flex Message 的 postback，不帶 displayText（點了不會多一則訊息）', async () => {
    await s.bothSayHi();
    const ask = await s.send(EMILY, '晚餐 480');
    const [message] = toLineMessages(ask);
    expect(message).toMatchObject({ type: 'flex', altText: '晚餐 480，Emily 付。怎麼分？' });
    const json = JSON.stringify(message);
    expect(json).toContain('"type":"postback"');
    expect(json).not.toContain('displayText');
    expect(json).not.toContain('quickReply');
  });

  it('記帳卡：金額、付款、分法都在卡片上，加入帳本的提示與待確認提醒用小字', async () => {
    await s.bothSayHi();
    await s.send(EMILY, '飲料 65'); // 還沒選分法 → 之後的回覆會帶提醒
    const reply = await s.send(EMILY, '電影 600 我請');
    const [message] = toLineMessages(reply);
    const json = JSON.stringify(message);
    expect(message).toMatchObject({ type: 'flex', altText: '已記：電影 600\nEmily 付，算 Emily 的\n還有 1 筆沒選分法：飲料 65' });
    for (const piece of ['已記下', '電影', 'NT$600', '付款', '算 Emily 的', '還有 1 筆沒選分法：飲料 65', '改分法', '刪除']) {
      expect(json).toContain(piece);
    }
    expect(json).not.toContain('displayText');
  });

  it('結算卡：比例條、誰轉給誰、標記已還款', async () => {
    await s.bothSayHi();
    await s.tap('setting:default_split:half');
    await s.send(EMILY, '晚餐 480');
    await s.send(BOB, '飲料 65');
    await s.send(EMILY, '午餐 120 自己的'); // 個人花費不算進共同支出
    const reply = await s.send(EMILY, '結算');
    expect(reply).toMatchObject([
      {
        text: '結算：Emily 多付 208。Bob 轉 208 給 Emily 即可結清',
        buttons: [{ label: '標記已還款', data: `settle:208:${BOB}` }],
        card: {
          kind: 'settle',
          subtitle: '共同支出 NT$545，共 2 筆',
          paid: [
            { name: 'Emily', amount: 480 },
            { name: 'Bob', amount: 65 },
          ],
          transfer: { from: 'Bob', to: 'Emily', amount: 208 },
        },
      },
    ]);
    const json = JSON.stringify(toLineMessages(reply));
    for (const piece of ['Bob → Emily', 'NT$208', 'Emily 付了 NT$480', '標記已還款']) expect(json).toContain(piece);
  });

  it('結清時的結算卡沒有按鈕', async () => {
    await s.bothSayHi();
    const reply = await s.send(EMILY, '結算');
    expect(reply).toMatchObject([{ buttons: [], card: { kind: 'settle', subtitle: '還沒有共同支出' } }]);
    const json = JSON.stringify(toLineMessages(reply));
    expect(json).toContain('目前沒有差額');
    expect(json).not.toContain('footer');
  });

  it('點「標記已還款」記一筆還款；差額變了之後舊按鈕不生效', async () => {
    await s.bothSayHi();
    await s.tap('setting:default_split:half');
    await s.send(EMILY, '晚餐 480');
    const first = await s.send(EMILY, '結算');
    const data = buttonData(first, '標記已還款');
    expect(texts(await s.tap(data, BOB))).toEqual(['已記：Bob 還款 240。目前差額：0，已結清']);
    // 同一顆按鈕再點一次：已經沒有差額
    expect(texts(await s.tap(data, BOB))[0]).toContain('差額已經變了，這顆按鈕不再適用。');
    await s.send(EMILY, '飲料 65');
    // 舊卡片寫的是 240，現在是 32
    const stale = await s.tap(data, BOB);
    expect(texts(stale)[0]).toContain('差額已經變了');
    expect(texts(stale)[0]).toContain('Bob 轉 32 給 Emily');
    expect((await s.entries()).filter((e) => e.kind === 'repayment')).toHaveLength(1);
  });

  it('按鈕文字超過 20 字時截斷', () => {
    const [message] = toLineMessages([{ type: 'buttons', text: 'x', buttons: [{ label: '很'.repeat(30), data: 'd' }] }]);
    const label = JSON.stringify(message).match(/"label":"([^"]+)"/)?.[1] ?? '';
    expect(label.length).toBe(20);
  });
});
