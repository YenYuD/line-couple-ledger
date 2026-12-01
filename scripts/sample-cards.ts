/** 每種卡片各一張，用假資料。給 preview-cards 與 validate-cards 共用。 */
import {
  balanceMessage,
  deleteQuestion,
  entryMessage,
  personalEntryMessage,
  reportMessage,
  settingsQuestion,
  splitQuestion,
  type OutMessage,
} from '../lib/reply';

const members = [
  { userId: 'U-a', displayName: '小雨' },
  { userId: 'U-b', displayName: '阿哲' },
];
const today = '2026-11-30';
const lunch = {
  id: 'e1',
  kind: 'expense' as const,
  payerId: 'U-a',
  amount: 180,
  item: '午餐',
  shares: { 'U-a': 90, 'U-b': 90 },
  occurredOn: today,
};
const dinner = { ...lunch, id: 'e2', amount: 480, item: '晚餐', shares: null };

export const sampleCards: Record<string, OutMessage> = {
  entry: entryMessage(lunch, members, today),
  ask: splitQuestion(dinner, members),
  settings: settingsQuestion(),
  settle: balanceMessage(
    { settled: false, aheadId: 'U-a', behindId: 'U-b', amount: 540 },
    { total: 5400, count: 12, paid: { 'U-a': 3240, 'U-b': 2160 } },
    members,
  ),
  settled: balanceMessage({ settled: true }, { total: 5400, count: 12, paid: { 'U-a': 2700, 'U-b': 2700 } }, members),
  delete: deleteQuestion(lunch, members),
  report: reportMessage(
    {
      month: '2026-11',
      total: 12860,
      count: 31,
      spent: { 'U-a': 6800, 'U-b': 6060 },
      shared: 11200,
      weeks: [2900, 3460, 2800, 3700],
      categories: [
        { name: '餐飲', amount: 6240 },
        { name: '日用品', amount: 2980 },
        { name: '娛樂', amount: 2100 },
        { name: '交通', amount: 1540 },
      ],
    },
    members,
  ),
  reportOneWeek: reportMessage(
    { month: '2026-11', total: 120, count: 1, spent: { 'U-a': 120 }, shared: 0, weeks: [0, 0, 0, 120], categories: [{ name: '餐飲', amount: 120 }] },
    null,
  ),
  reportPerson: reportMessage(
    {
      month: '2026-11',
      total: 6800,
      count: 18,
      spent: { 'U-a': 6800 },
      shared: 0,
      weeks: [1500, 1800, 1400, 2100],
      categories: [
        { name: '餐飲', amount: 3400 },
        { name: '日用品', amount: 1700 },
        { name: '娛樂', amount: 1100 },
        { name: '交通', amount: 600 },
      ],
    },
    members,
    members[0],
    'https://example.com',
  ),
  reportEmpty: reportMessage({ month: '2026-11', total: 0, count: 0, spent: {}, shared: 0, weeks: [0, 0, 0, 0], categories: [] }, null),
  personalEntry: personalEntryMessage({ ...lunch, category: '餐飲', occurredOn: '2026-11-29' }, today),
  entryWithNotes: (() => {
    const card = entryMessage({ ...lunch, occurredOn: '2026-11-29' }, members, today, '已修改分法');
    return { ...card, text: `已把 阿哲 加入帳本。\n${card.text}\n還有 1 筆沒選分法：晚餐 480` };
  })(),
};

