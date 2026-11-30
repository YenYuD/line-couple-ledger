import type { messagingApi } from '@line/bot-sdk';
import type { Balance } from './balance';
import { monthDay } from './dates';

/**
 * bot 要回的訊息，用跟 LINE 格式無關的簡單結構表示。
 * handler 與測試都只看這個結構；轉成 LINE 訊息物件集中在 toLineMessages。
 */
export type OutButton = { label: string; data: string };
export type OutMessage =
  /** about：這則回覆正在談的那筆記錄的 id（用來避免待確認提醒重複提到同一筆）。 */
  | { type: 'text'; text: string; about?: string }
  | { type: 'buttons'; text: string; buttons: OutButton[] };

export const text = (t: string, about?: string): OutMessage =>
  about ? { type: 'text', text: t, about } : { type: 'text', text: t };

const LABEL_MAX = 20;
const ALT_TEXT_MAX = 400;

function clip(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

/**
 * 轉成 LINE 訊息物件。
 * 按鈕用 Flex Message 加 postback 動作：會留在聊天記錄裡（quick reply 在群組有新訊息時就消失），
 * 而且不帶 displayText，所以點了不會在群組多出一則訊息。
 */
export function toLineMessages(messages: OutMessage[]): messagingApi.Message[] {
  return messages.map((m): messagingApi.Message => {
    if (m.type === 'text') return { type: 'text', text: m.text };
    return {
      type: 'flex',
      altText: clip(m.text, ALT_TEXT_MAX),
      contents: {
        type: 'bubble',
        body: {
          type: 'box',
          layout: 'vertical',
          contents: [{ type: 'text', text: m.text, wrap: true }],
        },
        footer: {
          type: 'box',
          layout: 'vertical',
          spacing: 'sm',
          contents: m.buttons.map((b) => ({
            type: 'button',
            style: 'secondary',
            height: 'sm',
            action: { type: 'postback', label: clip(b.label, LABEL_MAX), data: b.data },
          })),
        },
      },
    };
  });
}

// ── 回覆文字 ────────────────────────────────────────────
// 這裡只組字串，不查資料庫。需要的資料由 handler 傳進來。

type Person = { userId: string; displayName: string };
type EntryLike = {
  id: string;
  kind: 'expense' | 'repayment';
  payerId: string;
  amount: number;
  item: string | null;
  shares: Record<string, number> | null;
  occurredOn: string;
};

export const MSG = {
  notUnderstood: '我沒看懂，可以再說一次嗎？例如：晚餐 480',
  timeout: '處理逾時，請再傳一次',
  onlyTwo: '這本帳目前只支援兩個人，所以我不會處理第三個人的訊息',
  noSender: '我認不出這則訊息是誰傳的，請更新 LINE 後再試一次',
  outsideGroup:
    '我是分帳君，要在群組裡才能記帳。請建一個群組，把你、另一半和我加進去，然後直接傳「晚餐 480」這樣的訊息。',
  customPrompt: '請輸入比例或金額，例如：我 300 他 180',
  customNotUnderstood: '我沒看懂分法。請輸入比例或金額，例如：我 300 他 180',
  noPending: '目前沒有等待選分法的記錄',
  entryNotFound: '找不到這筆記錄',
  nothingToDelete: '目前沒有可以刪除的記錄',
  alreadySettled: '目前沒有差額，不用還款',
  nothingToEdit: '目前沒有可以修改的記錄',
  settingsQuestion: '沒講怎麼分的時候，要怎麼處理？',
  settingHalf: '已設定：沒講怎麼分的時候，一律對半。想改的話傳「設定」',
  settingAsk: '已設定：沒講怎麼分的時候，每次問你們。想改的話傳「設定」',
} as const;

export function fmt(amount: number): string {
  return amount.toLocaleString('en-US');
}

export function nameOf(members: Person[], userId: string): string {
  return members.find((m) => m.userId === userId)?.displayName ?? '成員';
}

/** 「晚餐 480」或「Emily 還款 2,000」 */
export function entryTitle(entry: EntryLike, members: Person[]): string {
  if (entry.kind === 'repayment') return `${nameOf(members, entry.payerId)} 還款 ${fmt(entry.amount)}`;
  return `${entry.item ?? '支出'} ${fmt(entry.amount)}`;
}

/** 分攤的說法：「各 240」「算 Bob 的」「Emily 6,000、Bob 14,000」。付款人排前面。 */
export function sharesText(entry: EntryLike, members: Person[]): string {
  const holders = Object.entries(entry.shares ?? {})
    .filter(([, value]) => value > 0)
    .sort(([a], [b]) => Number(b === entry.payerId) - Number(a === entry.payerId));
  const [first, second] = holders;
  if (!first) return '';
  if (!second) return `算 ${nameOf(members, first[0])} 的`;
  if (first[1] === second[1]) return `各 ${fmt(first[1])}`;
  return holders.map(([userId, value]) => `${nameOf(members, userId)} ${fmt(value)}`).join('、');
}

/**
 * 記帳成功的兩行：
 *   已記：晚餐 480
 *   Emily 付，各 240
 * 日期不是今天時在第一行後面加上（11/29），讓補記的日期也被複述。
 */
export function recordedText(entry: EntryLike, members: Person[], today: string, lead = '已記'): string {
  const date = entry.occurredOn === today ? '' : `（${monthDay(entry.occurredOn)}）`;
  return `${lead}：${entryTitle(entry, members)}${date}\n${nameOf(members, entry.payerId)} 付，${sharesText(entry, members)}`;
}

export function settingsQuestion(): OutMessage {
  return {
    type: 'buttons',
    text: MSG.settingsQuestion,
    buttons: [
      { label: '一律對半', data: 'setting:default_split:half' },
      { label: '每次問我', data: 'setting:default_split:ask' },
    ],
  };
}

/** 四個分法按鈕。按鈕文字用顯示名稱，因為兩個人看到的是同一則訊息。 */
export function splitQuestion(entry: EntryLike, members: Person[], question = '怎麼分？'): OutMessage {
  const payer = nameOf(members, entry.payerId);
  const nonPayer = members.find((m) => m.userId !== entry.payerId)?.displayName ?? '對方';
  return {
    type: 'buttons',
    text: `${entryTitle(entry, members)}，${payer} 付。${question}`,
    buttons: [
      { label: '對半', data: `split:${entry.id}:half` },
      { label: `算 ${clip(payer, 12)} 的`, data: `split:${entry.id}:payer` },
      { label: `算 ${clip(nonPayer, 12)} 的`, data: `split:${entry.id}:other` },
      { label: '自訂', data: `split:${entry.id}:custom` },
    ],
  };
}

export function resplitButton(entryId: string): OutButton {
  return { label: '改分法', data: `resplit:${entryId}` };
}

export function amountsMismatch(amount: number): string {
  return `金額加起來不是 ${fmt(amount)}，請再確認`;
}

/** 差額一律寫成「某人多付 N」，不用「某人欠某人」。 */
export function balanceText(balance: Balance, members: Person[]): string {
  if (balance.settled) return '結算：目前沒有差額，不用轉帳';
  const ahead = nameOf(members, balance.aheadId);
  const behind = nameOf(members, balance.behindId);
  const amount = fmt(balance.amount);
  return `結算：${ahead} 多付 ${amount}。${behind} 轉 ${amount} 給 ${ahead} 即可結清`;
}

export function differenceText(balance: Balance, members: Person[]): string {
  if (balance.settled) return '目前差額：0，已結清';
  return `目前差額：${nameOf(members, balance.aheadId)} 多付 ${fmt(balance.amount)}`;
}

/** 修改金額的回覆：「已修改：晚餐 480 → 520，各 260」。還沒選分法的記錄沒有後半句。 */
export function editedText(before: EntryLike, after: EntryLike, members: Person[]): string {
  const shares = after.kind === 'expense' ? sharesText(after, members) : '';
  return `已修改：${entryTitle(before, members)} → ${fmt(after.amount)}${shares ? `，${shares}` : ''}`;
}

/** 還款的回覆：「已記：Emily 還款 2,000。目前差額：Bob 多付 760」 */
export function repaymentText(entry: EntryLike, balance: Balance, members: Person[], today: string): string {
  const date = entry.occurredOn === today ? '' : `（${monthDay(entry.occurredOn)}）`;
  return `已記：${entryTitle(entry, members)}${date}。${differenceText(balance, members)}`;
}

const REMINDER_LIST_MAX = 3;

/** 「還有 1 筆沒選分法：晚餐 480」。沒有待確認時回傳空字串。 */
export function pendingReminder(pending: EntryLike[], members: Person[]): string {
  if (pending.length === 0) return '';
  const titles = pending.slice(0, REMINDER_LIST_MAX).map((entry) => entryTitle(entry, members));
  const more = pending.length > REMINDER_LIST_MAX ? ' 等' : '';
  return `還有 ${pending.length} 筆沒選分法：${titles.join('、')}${more}`;
}

/** 這些回覆已經提到的記錄 id（按鈕資料或 about）。 */
export function mentionedEntryIds(messages: OutMessage[]): Set<string> {
  const ids = new Set<string>();
  for (const message of messages) {
    if (message.type === 'text') {
      if (message.about) ids.add(message.about);
      continue;
    }
    for (const button of message.buttons) {
      const match = /^(?:split|resplit):([^:]+)/.exec(button.data);
      if (match?.[1]) ids.add(match[1]);
    }
  }
  return ids;
}
