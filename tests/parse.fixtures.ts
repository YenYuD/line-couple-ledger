/**
 * 解析測試訊息集：每則訊息與期望的解析結果。
 *
 * 兩個用途：
 * 1. 自動測試裡當作「假的 LLM」的答案表（tests/helpers.ts 的 createFakeParser）。
 * 2. `npm run eval:parse` 用真的模型跑一次，檢查 prompt 或模型有沒有退步。
 *    改 prompt、換模型，或試用時發現解析錯誤，就把那則訊息加進來重跑。
 *
 * 所有期望值都以 FIXTURE_TODAY 為「今天」，傳訊者叫 FIXTURE_SENDER_NAME，另一位成員叫 FIXTURE_OTHER_NAME。
 */
import type { Parsed } from '@/lib/parse';

/** 2026-11-30 是星期一。 */
export const FIXTURE_TODAY = '2026-11-30';
export const FIXTURE_OTHER_NAME = 'Bob';
export const FIXTURE_SENDER_NAME = 'Emily 小瑜';

export type Fixture = { text: string; expected: Parsed; note?: string };

const none = { type: 'unspecified' } as const;

function expense(
  amount: number,
  item: string,
  category: Parsed['category'],
  rest: Partial<Pick<Parsed, 'payer' | 'split' | 'date'>> = {},
): Parsed {
  return { intent: 'expense', amount, item, category, payer: 'sender', split: none, date: null, ...rest };
}

function simple(intent: Parsed['intent'], rest: Partial<Parsed> = {}): Parsed {
  return { intent, amount: null, item: null, category: null, payer: null, split: none, date: null, ...rest };
}

export const fixtures: Fixture[] = [
  // 記帳時機
  { text: '晚餐 480', expected: expense(480, '晚餐', '餐飲'), note: '沒講分法：一定要是 unspecified' },
  { text: '昨天的計程車 250', expected: expense(250, '計程車', '交通', { date: '2026-11-29' }) },
  { text: '他剛付了停車費 100', expected: expense(100, '停車費', '交通', { payer: 'other' }) },
  { text: 'Bob 付的咖啡 150', expected: expense(150, '咖啡', '餐飲', { payer: 'other' }), note: '用名字指另一人' },
  { text: '上週五看電影 700 AA', expected: expense(700, '電影', '娛樂', { split: { type: 'half' }, date: '2026-11-27' }) },

  // 分法
  { text: '晚餐 480 對半', expected: expense(480, '晚餐', '餐飲', { split: { type: 'half' } }) },
  { text: '電影 600 我請', expected: expense(600, '電影', '娛樂', { split: { type: 'sender_all' } }) },
  {
    text: '房租 20000 我付 他出七成',
    expected: expense(20000, '房租', '居住', { split: { type: 'ratio', sender_ratio: 0.3 } }),
  },
  {
    text: '全聯 1350 我出六成',
    expected: expense(1350, '全聯', '日用品', { split: { type: 'ratio', sender_ratio: 0.6 } }),
  },
  {
    text: '午餐 480 我 280 他 200',
    expected: expense(480, '午餐', '餐飲', { split: { type: 'amounts', sender_amount: 280, other_amount: 200 } }),
  },
  { text: '幫他買耳機 1200', expected: expense(1200, '耳機', '日用品', { split: { type: 'other_all' } }) },
  { text: '高鐵 2980 算他的', expected: expense(2980, '高鐵', '交通', { split: { type: 'other_all' } }) },
  {
    text: '@Bob 買了股票 50萬元',
    expected: expense(500000, '股票', '其他', { payer: 'other' }),
    note: '只說了誰付錢：分法仍是 unspecified，不猜成個人花費',
  },
  {
    text: '阿寶買相機 花了30000',
    expected: expense(30000, '相機', '其他', { payer: 'other' }),
    note: '不認得的暱稱當作另一人',
  },
  { text: '我買了球鞋 3200', expected: expense(3200, '球鞋', '日用品') },
  { text: '午餐 120 自己的', expected: expense(120, '午餐', '餐飲', { split: { type: 'sender_all' } }), note: '個人花費要明講' },
  { text: '早上uber $221 我自己付', expected: expense(221, 'Uber', '交通', { split: { type: 'sender_all' } }), note: '「自己付」是個人花費' },
  { text: '計程車 300 自費', expected: expense(300, '計程車', '交通', { split: { type: 'sender_all' } }) },
  { text: '他的午餐 150 他自己付', expected: expense(150, '午餐', '餐飲', { payer: 'other', split: { type: 'other_all' } }) },
  { text: '晚餐 900 我付', expected: expense(900, '晚餐', '餐飲'), note: '「我付」只說誰付錢，不是個人花費' },
  { text: '小瑜付的早餐 85', expected: expense(85, '早餐', '餐飲'), note: '用名字稱呼自己' },
  { text: '個人 咖啡 90', expected: expense(90, '咖啡', '餐飲', { split: { type: 'sender_all' } }) },
  {
    text: '@Bob 買了股票 50萬元 他自己的',
    expected: expense(500000, '股票', '其他', { payer: 'other', split: { type: 'other_all' } }),
  },
  { text: '他買了晚餐 300 對半', expected: expense(300, '晚餐', '餐飲', { payer: 'other', split: { type: 'half' } }), note: '有講分法就照講的' },
  { text: '飲料 65', expected: expense(65, '飲料', '餐飲'), note: '沒講分法：一定要是 unspecified' },

  // 修正
  { text: '刪掉上一筆', expected: simple('delete_last') },
  { text: '剛剛那筆不算', expected: simple('delete_last') },
  { text: '刪掉相機那筆開銷', expected: simple('delete_last', { item: '相機' }), note: '指名項目' },
  { text: '刪掉股票支出', expected: simple('delete_last', { item: '股票' }) },
  { text: '上一筆改成 520', expected: simple('edit_last', { amount: 520 }) },

  // 結算與還款
  { text: '結算', expected: simple('balance') },
  { text: '現在誰欠誰', expected: simple('balance') },
  { text: '報表', expected: simple('report'), note: '沒指定月份：date 是 null，代表這個月' },
  { text: '這個月花了多少', expected: simple('report') },
  { text: '上個月花多少', expected: simple('report', { date: '2026-10-01' }), note: '指定月份：那個月的 1 號' },
  { text: '還款 2000', expected: simple('repayment', { amount: 2000, payer: 'sender' }) },
  { text: '我轉給他 2000', expected: simple('repayment', { amount: 2000, payer: 'sender' }) },
  { text: '已還清', expected: simple('settle_all'), note: '金額由程式從差額算' },
  { text: '已結清', expected: simple('settle_all') },
  {
    text: 'Emily 小瑜 轉了 45000 給 Bob',
    expected: simple('repayment', { amount: 45000, payer: 'sender' }),
    note: '用名字稱呼自己',
  },
  { text: 'Bob 轉了 300 給 Emily', expected: simple('repayment', { amount: 300, payer: 'other' }), note: '名字只寫一部分' },
  { text: '他還我 500', expected: simple('repayment', { amount: 500, payer: 'other' }) },

  // 只講分法
  { text: '對半', expected: simple('split_answer', { split: { type: 'half' } }) },
  {
    text: '我 300 他 180',
    expected: simple('split_answer', { split: { type: 'amounts', sender_amount: 300, other_amount: 180 } }),
  },

  // 看不懂
  { text: '今天好累', expected: simple('chat'), note: '閒聊：bot 不回覆' },
  { text: '哈哈哈哈', expected: simple('chat') },
  { text: '今天天氣真好', expected: simple('chat') },
  { text: '這個機器人是誰做的', expected: simple('chat') },
  { text: '有', expected: simple('chat') },
  { text: 'ok', expected: simple('chat') },
  { text: '清空所有紀錄', expected: simple('unknown'), note: '想操作帳本但做不到' },
  { text: '晚餐', expected: simple('unknown'), note: '支出沒有金額' },
];
