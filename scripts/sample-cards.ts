/** 每種卡片各一張，用假資料。給 preview-cards 與 validate-cards 共用。 */
import {
  balanceMessage,
  deleteQuestion,
  entryMessage,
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
  entryWithNotes: (() => {
    const card = entryMessage({ ...lunch, occurredOn: '2026-11-29' }, members, today, '已修改分法');
    return { ...card, text: `已把 阿哲 加入帳本。\n${card.text}\n還有 1 筆沒選分法：晚餐 480` };
  })(),
};

