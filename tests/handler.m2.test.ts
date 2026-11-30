import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MSG } from '@/lib/reply';
import { BOB, buttonData, createScenario, EMILY, parsed, texts, type Scenario } from './helpers';

let s: Scenario;
beforeEach(async () => {
  s = await createScenario();
  await s.bothSayHi();
});
afterEach(() => s.close());

const expense = (amount: number, item: string) =>
  parsed({ intent: 'expense', amount, item, payer: 'sender', split: { type: 'half' } });

describe('還款', () => {
  it('付款人是傳訊者、收款人是另一人，回覆顯示差額', async () => {
    s.parser.table['旅費 2480 對半'] = expense(2480, '旅費');
    await s.send(BOB, '旅費 2480 對半'); // Bob 多付 1,240
    expect(texts(await s.send(EMILY, '還款 2000'))).toEqual(['已記：Emily 還款 2,000。目前差額：Emily 多付 760']);
    expect((await s.entries()).at(-1)).toMatchObject({
      kind: 'repayment',
      status: 'confirmed',
      payer_id: EMILY,
      amount: 2000,
      shares: { [BOB]: 2000 },
      item: null,
      created_by: EMILY,
    });
  });

  it('部分還款後差額減少', async () => {
    s.parser.table['旅費 2480 對半'] = expense(2480, '旅費');
    await s.send(BOB, '旅費 2480 對半');
    expect(texts(await s.send(EMILY, '我轉給他 2000'))).toEqual(['已記：Emily 還款 2,000。目前差額：Emily 多付 760']);
    expect(texts(await s.send(EMILY, '結算'))).toEqual(['結算：Emily 多付 760。Bob 轉 760 給 Emily 即可結清']);
  });

  it('剛好還清', async () => {
    s.parser.table['旅費 1000 對半'] = expense(1000, '旅費');
    await s.send(BOB, '旅費 1000 對半'); // Bob 多付 500
    expect(texts(await s.send(BOB, '他還我 500'))).toEqual(['已記：Emily 還款 500。目前差額：0，已結清']);
    expect(texts(await s.send(BOB, '結算'))).toEqual(['結算：目前沒有差額，不用轉帳']);
  });

  it('「他還我 500」：付款人是另一人，收款人是傳訊者', async () => {
    await s.send(EMILY, '他還我 500');
    expect((await s.entries()).at(-1)).toMatchObject({ payer_id: BOB, shares: { [EMILY]: 500 }, created_by: EMILY });
  });
});

describe('已還清：金額由程式算', () => {
  beforeEach(async () => {
    await s.bothSayHi();
    await s.tap('setting:default_split:half');
  });

  it('不管誰傳，都記成少付的人把差額還給多付的人', async () => {
    await s.send(EMILY, '晚餐 480'); // Emily 付，Bob 欠 240
    expect(texts(await s.send(EMILY, '已還清'))).toEqual(['已記：Bob 還款 240。目前差額：0，已結清']);
    expect(texts(await s.send(BOB, '結算'))).toEqual(['結算：目前沒有差額，不用轉帳']);
    await s.send(EMILY, '飲料 65'); // Bob 欠 32
    expect(texts(await s.send(BOB, '已結清'))).toEqual(['已記：Bob 還款 32。目前差額：0，已結清']);
  });

  it('沒有差額時不寫入', async () => {
    expect(texts(await s.send(EMILY, '已還清'))).toEqual([MSG.alreadySettled]);
    expect(await s.entries()).toEqual([]);
  });

  it('記錯可以用「刪掉上一筆」復原', async () => {
    await s.send(EMILY, '晚餐 480');
    await s.send(BOB, '已還清');
    expect(texts(await s.send(EMILY, '刪掉上一筆'))).toEqual(['已刪除：Bob 還款 240']);
    expect(texts(await s.send(EMILY, '結算'))[0]).toContain('Bob 轉 240 給 Emily');
  });
});

describe('刪除上一筆', () => {
  it('把最近一筆標為已刪除，資料還在，回覆不顯示差額', async () => {
    await s.send(EMILY, '晚餐 480 對半');
    expect(texts(await s.send(EMILY, '刪掉上一筆'))).toEqual(['已刪除：晚餐 480']);
    expect(await s.entries()).toMatchObject([{ status: 'deleted', amount: 480, raw_text: '晚餐 480 對半' }]);
    expect(texts(await s.send(EMILY, '結算'))).toEqual(['結算：目前沒有差額，不用轉帳']);
  });

  it('上一筆是整本帳最近一筆，不分是誰記的', async () => {
    await s.send(EMILY, '晚餐 480 對半');
    await s.send(BOB, '電影 600 我請');
    expect(texts(await s.send(EMILY, '剛剛那筆不算'))).toEqual(['已刪除：電影 600']);
    expect((await s.entries()).map((e) => e.status)).toEqual(['confirmed', 'deleted']);
  });

  it('指名項目的刪除：跟上一筆對得上才刪', async () => {
    await s.send(EMILY, '@Bob 買了股票 50萬元 他自己的');
    expect(texts(await s.send(EMILY, '刪掉相機那筆開銷'))).toEqual([
      '上一筆是「股票 500,000」，不是「相機」。我只能刪上一筆，確定要刪的話請傳「刪掉上一筆」',
    ]);
    expect(await s.entries()).toMatchObject([{ status: 'confirmed' }]);
    expect(texts(await s.send(EMILY, '刪掉股票支出'))).toEqual(['已刪除：股票 500,000']);
    expect(await s.entries()).toMatchObject([{ status: 'deleted' }]);
  });

  it('連續刪兩次會往前刪', async () => {
    await s.send(EMILY, '晚餐 480 對半');
    await s.send(BOB, '電影 600 我請');
    await s.send(EMILY, '刪掉上一筆');
    expect(texts(await s.send(EMILY, '刪掉上一筆'))).toEqual(['已刪除：晚餐 480']);
    expect(texts(await s.send(EMILY, '刪掉上一筆'))).toEqual([MSG.nothingToDelete]);
  });

  it('可以刪還款', async () => {
    await s.send(EMILY, '還款 2000');
    expect(texts(await s.send(EMILY, '刪掉上一筆'))).toEqual(['已刪除：Emily 還款 2,000']);
    expect(texts(await s.send(EMILY, '結算'))).toEqual(['結算：目前沒有差額，不用轉帳']);
  });

  it('可以刪還沒選分法的記錄，刪了就不再提醒', async () => {
    await s.send(EMILY, '晚餐 480');
    expect(texts(await s.send(EMILY, '刪掉上一筆'))).toEqual(['已刪除：晚餐 480']);
    expect(texts(await s.send(EMILY, '結算'))).toEqual(['結算：目前沒有差額，不用轉帳']);
  });

  it('已刪除的記錄再點分法按鈕不會復活', async () => {
    const ask = await s.send(EMILY, '晚餐 480');
    await s.send(EMILY, '刪掉上一筆');
    expect(texts(await s.tap(buttonData(ask, '對半')))).toEqual(['這筆已經刪除了：晚餐 480']);
    expect(await s.entries()).toMatchObject([{ status: 'deleted', shares: null }]);
  });

  it('正在等自訂分法的記錄被刪掉後，下一則分法訊息不會套用到它', async () => {
    const ask = await s.send(EMILY, '晚餐 480');
    await s.tap(buttonData(ask, '自訂'));
    await s.send(EMILY, '刪掉上一筆');
    expect(texts(await s.send(EMILY, '我 300 他 180'))).toEqual([MSG.noPending]);
  });
});

describe('修改上一筆', () => {
  it('改金額，分攤依原分法重算，回覆不顯示差額', async () => {
    await s.send(EMILY, '晚餐 480 對半');
    expect(texts(await s.send(EMILY, '上一筆改成 520'))).toEqual(['已修改：晚餐 480 → 520，各 260']);
    expect(await s.entries()).toMatchObject([{ amount: 520, shares: { [EMILY]: 260, [BOB]: 260 }, status: 'confirmed' }]);
    expect(texts(await s.send(BOB, '結算'))).toEqual(['結算：Emily 多付 260。Bob 轉 260 給 Emily 即可結清']);
  });

  it('請客與代墊：仍是同一個人全額', async () => {
    await s.send(EMILY, '幫他買耳機 1200');
    expect(texts(await s.send(EMILY, '上一筆改成 520'))).toEqual(['已修改：耳機 1,200 → 520，算 Bob 的']);
    expect((await s.entries())[0]?.shares).toEqual({ [BOB]: 520 });
  });

  it('按比例的記錄維持原比例', async () => {
    await s.send(EMILY, '房租 20000 我付 他出七成');
    s.parser.table['上一筆改成 25000'] = parsed({ intent: 'edit_last', amount: 25000 });
    expect(texts(await s.send(EMILY, '上一筆改成 25000'))).toEqual(['已修改：房租 20,000 → 25,000，Emily 7,500、Bob 17,500']);
  });

  it('還沒選分法的記錄只改金額，按鈕之後照新金額算', async () => {
    const ask = await s.send(EMILY, '晚餐 480');
    expect(texts(await s.send(EMILY, '上一筆改成 520'))).toEqual(['已修改：晚餐 480 → 520']);
    expect(await s.entries()).toMatchObject([{ amount: 520, shares: null, status: 'pending' }]);
    expect(texts(await s.tap(buttonData(ask, '對半')))).toEqual(['已記：晚餐 520\nEmily 付，各 260']);
  });

  it('可以改還款的金額', async () => {
    await s.send(EMILY, '還款 2000');
    expect(texts(await s.send(EMILY, '上一筆改成 520'))).toEqual(['已修改：Emily 還款 2,000 → 520']);
    expect((await s.entries())[0]).toMatchObject({ amount: 520, shares: { [BOB]: 520 } });
  });

  it('沒有記錄時', async () => {
    expect(texts(await s.send(EMILY, '上一筆改成 520'))).toEqual([MSG.nothingToEdit]);
  });

  it('不會改到已刪除的記錄', async () => {
    await s.send(EMILY, '晚餐 480 對半');
    await s.send(EMILY, '刪掉上一筆');
    expect(texts(await s.send(EMILY, '上一筆改成 520'))).toEqual([MSG.nothingToEdit]);
    expect(await s.entries()).toMatchObject([{ amount: 480, status: 'deleted' }]);
  });
});

describe('待確認提醒', () => {
  it('還有待確認的記錄時，在回覆後面加一行提醒', async () => {
    await s.send(EMILY, '晚餐 480');
    expect(texts(await s.send(BOB, '結算'))).toEqual(['結算：目前沒有差額，不用轉帳\n還有 1 筆沒選分法：晚餐 480']);
    expect(texts(await s.send(BOB, '電影 600 我請'))).toEqual([
      '已記：電影 600\nBob 付，算 Bob 的\n還有 1 筆沒選分法：晚餐 480',
    ]);
    expect(texts(await s.send(BOB, '怪訊息'))).toEqual([`${MSG.notUnderstood}\n還有 1 筆沒選分法：晚餐 480`]);
  });

  it('剛問分法的那一則不重複提醒同一筆，但會提醒更早的', async () => {
    const first = await s.send(EMILY, '晚餐 480');
    expect(texts(first)).toEqual(['晚餐 480，Emily 付。怎麼分？']);
    const second = await s.send(EMILY, '飲料 65');
    expect(texts(second)).toEqual(['飲料 65，Emily 付。怎麼分？\n還有 1 筆沒選分法：晚餐 480']);
    expect(texts(await s.send(BOB, '結算'))[0]).toContain('還有 2 筆沒選分法：晚餐 480、飲料 65');
  });

  it('選完分法後不再提醒', async () => {
    const ask = await s.send(EMILY, '晚餐 480');
    expect(texts(await s.tap(buttonData(ask, '對半')))).toEqual(['已記：晚餐 480\nEmily 付，各 240']);
    expect(texts(await s.send(BOB, '結算'))).toEqual(['結算：Emily 多付 240。Bob 轉 240 給 Emily 即可結清']);
  });

  it('點按鈕的回覆也會提醒其他待確認', async () => {
    const first = await s.send(EMILY, '晚餐 480');
    await s.send(EMILY, '飲料 65');
    expect(texts(await s.tap(buttonData(first, '對半')))).toEqual([
      '已記：晚餐 480\nEmily 付，各 240\n還有 1 筆沒選分法：飲料 65',
    ]);
  });

  it('正在等自訂分法的那一筆，在相關回覆裡不重複提醒', async () => {
    const ask = await s.send(EMILY, '晚餐 480');
    expect(texts(await s.tap(buttonData(ask, '自訂')))).toEqual(['「晚餐 480」要怎麼分？請輸入比例或金額，例如：我 300 他 180']);
    expect(texts(await s.send(EMILY, '怪訊息'))).toEqual([
      '我沒看懂。如果是要回答「晚餐 480」的分法，請用像「我 300 他 180」的說法',
    ]);
  });

  it('超過三筆時只列前三筆', async () => {
    for (const [item, amount] of [['早餐', 80], ['午餐', 120], ['晚餐', 300], ['宵夜', 90]] as const) {
      s.parser.table[`${item} ${amount}`] = parsed({ intent: 'expense', amount, item, payer: 'sender' });
      await s.send(EMILY, `${item} ${amount}`);
    }
    expect(texts(await s.send(BOB, '結算'))[0]).toContain('還有 4 筆沒選分法：早餐 80、午餐 120、晚餐 300 等');
  });

  it('「設定」的回覆也帶提醒', async () => {
    await s.send(EMILY, '晚餐 480');
    expect(texts(await s.send(EMILY, '設定'))).toEqual([`${MSG.settingsQuestion}\n還有 1 筆沒選分法：晚餐 480`]);
  });
});

describe('連續使用一天：差額與手算一致', () => {
  it('混合各種記法、修正與還款', async () => {
    await s.tap('setting:default_split:half');
    const table = s.parser.table;
    table['早餐 135'] = parsed({ intent: 'expense', amount: 135, item: '早餐', category: '餐飲', payer: 'sender' });
    table['計程車 250 他付'] = parsed({ intent: 'expense', amount: 250, item: '計程車', category: '交通', payer: 'other' });
    table['上一筆改成 1400'] = parsed({ intent: 'edit_last', amount: 1400 });
    table['還款 5000'] = parsed({ intent: 'repayment', amount: 5000, payer: 'sender' });

    await s.send(EMILY, '早餐 135'); // 一律對半：Emily 68、Bob 67 → Emily +67
    await s.send(EMILY, '計程車 250 他付'); // Bob 付，各 125 → Bob +125
    await s.send(BOB, '房租 20000 我付 他出七成'); // Bob 付，Bob 6000、Emily 14000 → Bob +14000
    await s.send(EMILY, '幫他買耳機 1200'); // Emily +1200
    await s.send(EMILY, '上一筆改成 1400'); // Emily +1400（取代上一行）
    await s.send(BOB, '電影 600 我請'); // 0
    await s.send(BOB, '晚餐 480'); // 一律對半 → Bob +240
    await s.send(BOB, '刪掉上一筆'); // 取消
    await s.send(EMILY, '午餐 480 我 280 他 200'); // Emily 付 → Emily +200
    // 手算：Emily = 67 + 1400 + 200 = 1667；Bob = 125 + 14000 = 14125；Bob 多付 12458
    expect(texts(await s.send(EMILY, '結算'))).toEqual(['結算：Bob 多付 12,458。Emily 轉 12,458 給 Bob 即可結清']);
    expect(texts(await s.send(EMILY, '還款 5000'))).toEqual(['已記：Emily 還款 5,000。目前差額：Bob 多付 7,458']);
  });
});
