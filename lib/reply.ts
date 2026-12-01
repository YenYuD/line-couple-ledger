import type { messagingApi } from '@line/bot-sdk';
import type { Balance, SharedSummary } from './balance';
import { monthDay } from './dates';
import { monthNumber, reportInsight, type MonthReport } from './report';

/**
 * bot 要回的訊息，用跟 LINE 格式無關的簡單結構表示。
 * handler 與測試都只看這個結構；轉成 LINE 訊息物件集中在 toLineMessages。
 *
 * text 永遠是完整的純文字版本（通知預覽與測試都看它）。
 * 有 card 時，LINE 上顯示成卡片；card 只是同一份內容的排版資料。
 */
export type OutButton = { label: string; data: string };
export type Card =
  /** 記下或改過的一筆：狀態、項目、金額、幾列「標籤／內容」。 */
  | { kind: 'entry'; status: string; item: string; amount: number; rows: { label: string; value: string }[]; baseText: string }
  /** 問一個問題，下面接按鈕。 */
  | { kind: 'question'; title: string; body?: string; baseText: string }
  /** 結算。settled 時沒有 transfer。 */
  | {
      kind: 'settle';
      subtitle: string;
      paid: { name: string; amount: number }[];
      transfer?: { from: string; to: string; amount: number };
      baseText: string;
    }
  /** 月報：總額、每週長條、各分類橫條。 */
  | ReportCard;
export type ReportCard = {
  kind: 'report';
  title: string;
  total: number;
  /** 兩人帳本：每個人花了多少、共同開銷多少。有這個就不顯示大大的總額。 */
  rows?: { label: string; amount: number; data?: string }[];
  weeks: number[];
  /** data：點這一列時送出的 postback（看明細）。 */
  categories: { name: string; amount: number; data?: string }[];
  /** 提示哪裡可以點。 */
  hint?: string;
  note: string;
  baseText: string;
};
export type OutMessage =
  /** about：這則回覆正在談的那筆記錄的 id（用來避免待確認提醒重複提到同一筆）。 */
  /** leave：回覆送出後，bot 離開這個群組或聊天室（由 webhook 執行）。 */
  | { type: 'text'; text: string; about?: string; leave?: true }
  | { type: 'buttons'; text: string; buttons: OutButton[]; card?: Card };

export const text = (t: string, about?: string): OutMessage =>
  about ? { type: 'text', text: t, about } : { type: 'text', text: t };

const LABEL_MAX = 20;
const ALT_TEXT_MAX = 400;

function clip(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

// ── 轉成 LINE 訊息 ──────────────────────────────────────
// 配色取自設計稿：深藍底、米白字，紅與黃代表兩個人。

const C = {
  navy: '#2B3467',
  ink: '#1A2147',
  cream: '#FFF6E5',
  onInk: '#C9CEE6',
  text: '#1F2430',
  muted: '#4A5160',
  line: '#E1E5EC',
  green: '#1E6B57',
  danger: '#B3362A',
  red: '#E5574A',
  yellow: '#F9C846',
} as const;

type Flex = messagingApi.FlexComponent;
type Box = messagingApi.FlexBox;

function nt(amount: number): string {
  return `NT$${fmt(amount)}`;
}

function t(value: string, options: Partial<messagingApi.FlexText> = {}): messagingApi.FlexText {
  return { type: 'text', text: value, wrap: true, color: C.text, size: 'sm', ...options };
}

function postback(button: OutButton): messagingApi.PostbackAction {
  // 不帶 displayText：點了不會在群組多出一則訊息。
  return { type: 'postback', label: clip(button.label, LABEL_MAX), data: button.data };
}

/** 整塊可點的按鈕。第一顆實心，其餘外框；danger 用紅字。 */
function blockButton(button: OutButton, variant: 'solid' | 'outline'): Box {
  const solid = variant === 'solid';
  return {
    type: 'box',
    layout: 'vertical',
    action: postback(button),
    backgroundColor: solid ? C.navy : '#FFFFFF',
    borderColor: C.navy,
    borderWidth: '2px',
    cornerRadius: '12px',
    paddingAll: '12px',
    contents: [
      t(clip(button.label, LABEL_MAX), { align: 'center', weight: 'bold', wrap: false, color: solid ? C.cream : C.navy }),
    ],
  };
}

/** 卡片底部並排的文字按鈕（改分法｜刪除）。 */
function linkRow(buttons: OutButton[]): Box {
  const contents: Flex[] = [];
  buttons.forEach((button, index) => {
    if (index > 0) contents.push({ type: 'separator', color: C.line });
    contents.push({
      type: 'box',
      layout: 'vertical',
      flex: 1,
      action: postback(button),
      paddingAll: '14px',
      contents: [
        t(clip(button.label, LABEL_MAX), {
          align: 'center',
          weight: 'bold',
          wrap: false,
          color: /^delete:/.test(button.data) ? C.danger : C.navy,
        }),
      ],
    });
  });
  return { type: 'box', layout: 'horizontal', paddingAll: '0px', contents };
}

function buttonStack(buttons: OutButton[]): Box {
  return {
    type: 'box',
    layout: 'vertical',
    spacing: 'sm',
    paddingAll: '18px',
    paddingTop: '0px',
    contents: buttons.map((button, index) => blockButton(button, index === 0 ? 'solid' : 'outline')),
  };
}

/** text 裡 baseText 前後多出來的字（加入帳本的提示、待確認提醒），卡片上用小字顯示。 */
function extras(full: string, base: string): { before: string; after: string } {
  const at = full.indexOf(base);
  if (at < 0) return { before: '', after: '' };
  return { before: full.slice(0, at).trim(), after: full.slice(at + base.length).trim() };
}

const BAR_MAX_PX = 56;

/** 讓整個方塊可以點。label 只給不支援的舊版 LINE 與無障礙功能用。 */
function tap(data: string | undefined, label: string): { action?: messagingApi.PostbackAction } {
  return data ? { action: { type: 'postback', label: clip(label, LABEL_MAX), data } } : {};
}

/** 一個分類一列：名稱、金額、佔最大分類多少的橫條。 */
function categoryRow(category: { name: string; amount: number; data?: string }, max: number): Flex {
  return {
    type: 'box',
    layout: 'vertical',
    spacing: 'xs',
    ...tap(category.data, category.name),
    contents: [
      {
        type: 'box',
        layout: 'horizontal',
        contents: [t(category.name, { flex: 1 }), t(nt(category.amount), { align: 'end', flex: 0, wrap: false })],
      },
      {
        type: 'box',
        layout: 'vertical',
        height: '6px',
        backgroundColor: C.line,
        cornerRadius: '3px',
        contents: [
          {
            type: 'box',
            layout: 'vertical',
            height: '6px',
            width: `${Math.max(2, Math.round((category.amount / max) * 100))}%`,
            backgroundColor: C.navy,
            cornerRadius: '3px',
            contents: [],
          },
        ],
      },
    ],
  };
}

/** 四根每週長條，每根上面寫金額；最高的那根用紅色。 */
function weekChart(weeks: number[]): Flex {
  const max = Math.max(...weeks, 1);
  const busiest = weeks.indexOf(Math.max(...weeks));
  return {
    type: 'box',
    layout: 'horizontal',
    spacing: 'md',
    contents: weeks.map(
      (amount, index): Box => ({
        type: 'box',
        layout: 'vertical',
        flex: 1,
        spacing: 'xs',
        contents: [
          {
            type: 'box',
            layout: 'vertical',
            height: `${BAR_MAX_PX + 16}px`,
            justifyContent: 'flex-end',
            spacing: 'xs',
            contents: [
              t(amount > 0 ? fmt(amount) : '–', { size: 'xxs', color: C.muted, align: 'center', wrap: false }),
              {
                type: 'box',
                layout: 'vertical',
                height: `${amount > 0 ? Math.max(4, Math.round((amount / max) * BAR_MAX_PX)) : 2}px`,
                backgroundColor: amount === 0 ? C.line : index === busiest ? C.red : C.navy,
                cornerRadius: '4px',
                contents: [],
              },
            ],
          },
          t(`第 ${index + 1} 週`, { size: 'xxs', color: C.muted, align: 'center', wrap: false }),
        ],
      }),
    ),
  };
}

/**
 * 月報的內容，由上到下：
 * 兩人帳本是每個人花了多少與共同開銷（個人帳本是一個總額）→「各分類」橫條 →「每週花費」長條。
 * 只有一週有花費時不畫每週長條：只有一根，看不出什麼。
 */
function reportBody(card: ReportCard): Flex[] {
  const contents: Flex[] = [t(card.title, { size: 'xs', color: C.muted })];
  if (card.rows && card.total > 0) {
    for (const row of card.rows) {
      contents.push({
        type: 'box',
        layout: 'horizontal',
        alignItems: 'center',
        ...tap(row.data, row.label),
        contents: [
          t(row.label, { flex: 1, color: C.muted }),
          t(nt(row.amount), { size: 'xl', weight: 'bold', align: 'end', flex: 0, wrap: false }),
        ],
      });
    }
  } else {
    contents.push(t(nt(card.total), { size: 'xxl', weight: 'bold', wrap: false }));
  }
  if (card.total === 0) return [...contents, t(card.note, { color: C.muted })];

  contents.push({ type: 'separator', color: C.line });
  contents.push(t('各分類', { size: 'xs', color: C.muted }));
  const maxCategory = Math.max(...card.categories.map((c) => c.amount), 1);
  for (const category of card.categories) contents.push(categoryRow(category, maxCategory));

  if (card.weeks.filter((amount) => amount > 0).length > 1) {
    contents.push({ type: 'separator', color: C.line });
    contents.push(t('每週花費', { size: 'xs', color: C.muted }));
    contents.push(weekChart(card.weeks));
  }
  if (card.note) contents.push(t(card.note, { color: C.muted }));
  if (card.hint) contents.push(t(card.hint, { size: 'xxs', color: C.muted }));
  return contents;
}

function cardBody(card: Card): Flex[] {
  if (card.kind === 'report') return reportBody(card);
  if (card.kind === 'entry') {
    return [
      t(card.status, { size: 'xs', weight: 'bold', color: C.green }),
      {
        type: 'box',
        layout: 'horizontal',
        alignItems: 'flex-end',
        contents: [
          t(card.item, { size: 'lg', weight: 'bold', flex: 1 }),
          t(nt(card.amount), { size: 'xxl', weight: 'bold', align: 'end', wrap: false, flex: 0 }),
        ],
      },
      {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        contents: card.rows.map(
          (row): Box => ({
            type: 'box',
            layout: 'horizontal',
            spacing: 'md',
            contents: [t(row.label, { color: C.muted, flex: 0, wrap: false }), t(row.value, { align: 'end', flex: 1 })],
          }),
        ),
      },
    ];
  }
  if (card.kind === 'question') {
    return [t(card.title, { size: 'md', weight: 'bold' }), ...(card.body ? [t(card.body, { color: C.muted })] : [])];
  }
  const contents: Flex[] = [
    t('結算', { size: 'lg', weight: 'bold' }),
    t(card.subtitle, { size: 'xs', color: C.muted }),
  ];
  const total = card.paid.reduce((sum, p) => sum + p.amount, 0);
  if (total > 0) {
    const colors = [C.red, C.yellow];
    const segments = card.paid
      .map((p, index) => ({ weight: Math.round((p.amount / total) * 100), color: colors[index % 2] ?? C.red }))
      .filter((segment) => segment.weight > 0);
    contents.push({
      type: 'box',
      layout: 'horizontal',
      height: '14px',
      spacing: 'xs',
      contents: segments.map(
        (segment): Box => ({
          type: 'box',
          layout: 'vertical',
          flex: segment.weight,
          backgroundColor: segment.color,
          cornerRadius: '7px',
          contents: [],
        }),
      ),
    });
    card.paid.forEach((p, index) => {
      contents.push({
        type: 'box',
        layout: 'horizontal',
        spacing: 'sm',
        alignItems: 'center',
        contents: [
          {
            type: 'box',
            layout: 'vertical',
            width: '10px',
            height: '10px',
            cornerRadius: '5px',
            flex: 0,
            backgroundColor: colors[index % 2] ?? C.red,
            contents: [],
          },
          t(`${p.name} 付了 ${nt(p.amount)}`, { flex: 1 }),
        ],
      });
    });
  }
  contents.push({
    type: 'box',
    layout: 'vertical',
    backgroundColor: C.ink,
    cornerRadius: '14px',
    paddingAll: '14px',
    spacing: 'xs',
    contents: card.transfer
      ? [
          t(`${card.transfer.from} → ${card.transfer.to}`, { color: C.onInk }),
          t(nt(card.transfer.amount), { size: 'xxl', weight: 'bold', color: C.cream, wrap: false }),
        ]
      : [t('目前沒有差額', { size: 'lg', weight: 'bold', color: C.cream }), t('不用轉帳', { color: C.onInk })],
  });
  return contents;
}

function toFlex(m: Extract<OutMessage, { type: 'buttons' }>): messagingApi.FlexBubble {
  if (!m.card) {
    // 沒有排版資料的按鈕訊息：文字加一排按鈕。
    return {
      type: 'bubble',
      body: { type: 'box', layout: 'vertical', paddingAll: '18px', contents: [t(m.text, { size: 'md' })] },
      footer: buttonStack(m.buttons),
    };
  }
  const { before, after } = extras(m.text, m.card.baseText);
  const body: Flex[] = [
    ...(before ? [t(before, { size: 'xs', color: C.muted })] : []),
    ...cardBody(m.card),
    ...(after ? [t(after, { size: 'xs', color: C.muted })] : []),
  ];
  const bubble: messagingApi.FlexBubble = {
    type: 'bubble',
    body: { type: 'box', layout: 'vertical', spacing: 'md', paddingAll: '18px', contents: body },
  };
  if (m.buttons.length > 0) {
    if (m.card.kind === 'entry') {
      bubble.footer = linkRow(m.buttons);
      bubble.styles = { footer: { separator: true, separatorColor: C.line } };
    } else {
      bubble.footer = buttonStack(m.buttons);
    }
  }
  return bubble;
}

/**
 * 轉成 LINE 訊息物件。
 * 按鈕用 Flex Message 加 postback 動作：會留在聊天記錄裡（quick reply 在群組有新訊息時就消失）。
 */
export function toLineMessages(messages: OutMessage[]): messagingApi.Message[] {
  return messages.map((m): messagingApi.Message => {
    if (m.type === 'text') return { type: 'text', text: m.text };
    return { type: 'flex', altText: clip(m.text, ALT_TEXT_MAX), contents: toFlex(m) };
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
  tooManyPeople:
    '我只能在兩個人的群組記帳，所以先離開這個群組了。之前的記錄都還在：群組恢復成兩個人後再邀請我，就能接著用。\n想記自己的帳，可以加我好友，私訊「午餐 120」。',
  llmDown: 'AI 服務暫時無法使用，這則訊息沒有處理。請稍後再傳一次',
  noSender: '我認不出這則訊息是誰傳的，請更新 LINE 後再試一次',
  outsideGroup:
    '我是記帳君，要在群組裡才能記帳。請建一個群組，把你、另一半和我加進去，然後直接傳「晚餐 480」這樣的訊息。',
  personalWelcome:
    '嗨，我是記帳君。\n在這裡直接傳「午餐 120」就能記你自己的帳，只有你看得到。傳「報表」看這個月花了多少。\n想跟另一半分帳的話，建一個群組把你們兩個和我加進去。',
  personalHelp: '我沒看懂。記一筆請傳「午餐 120」，看這個月的花費請傳「報表」',
  personalNoSplit: '這裡是你的個人帳本，沒有分帳和結算。想看花費請傳「報表」；要跟另一半分帳，請在兩個人的群組裡記',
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
  settingOwn: '已設定：沒講怎麼分的時候，算付款人自己的，不用分。要分的話記帳時直接說，例如「晚餐 480 對半」。想改的話傳「設定」',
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
    card: { kind: 'question', title: MSG.settingsQuestion, body: '之後隨時能改，傳「設定」就可以。', baseText: MSG.settingsQuestion },
    buttons: [
      { label: '一律對半', data: 'setting:default_split:half' },
      { label: '每次問我', data: 'setting:default_split:ask' },
      { label: '算自己的', data: 'setting:default_split:own' },
    ],
  };
}

/** 四個分法按鈕。按鈕文字用顯示名稱，因為兩個人看到的是同一則訊息。 */
export function splitQuestion(entry: EntryLike, members: Person[], question = '怎麼分？'): OutMessage {
  const payer = nameOf(members, entry.payerId);
  const nonPayer = members.find((m) => m.userId !== entry.payerId)?.displayName ?? '對方';
  const baseText = `${entryTitle(entry, members)}，${payer} 付。${question}`;
  return {
    type: 'buttons',
    text: baseText,
    card: { kind: 'question', title: `${entry.item ?? '支出'} ${nt(entry.amount)}`, body: `${payer} 付的。${question}`, baseText },
    buttons: [
      { label: '對半', data: `split:${entry.id}:half` },
      { label: `算 ${clip(payer, 12)} 的`, data: `split:${entry.id}:payer` },
      { label: `算 ${clip(nonPayer, 12)} 的`, data: `split:${entry.id}:other` },
      { label: '自訂', data: `split:${entry.id}:custom` },
    ],
  };
}

/** 個人帳本記下的一筆：沒有分法，只有分類，下面只有「刪除」。 */
export function personalEntryMessage(entry: EntryLike & { category?: string | null }, today: string): OutMessage {
  const date = entry.occurredOn === today ? '' : `（${monthDay(entry.occurredOn)}）`;
  const baseText = `已記：${entry.item ?? '支出'} ${fmt(entry.amount)}${date}`;
  const rows = [{ label: '分類', value: entry.category ?? '其他' }];
  if (entry.occurredOn !== today) rows.push({ label: '日期', value: monthDay(entry.occurredOn) });
  return {
    type: 'buttons',
    text: baseText,
    buttons: [deleteButton(entry.id)],
    card: { kind: 'entry', status: '已記下', item: entry.item ?? '支出', amount: entry.amount, rows, baseText },
  };
}

/**
 * 月報卡。members 是兩人帳本的成員；個人帳本傳 null。
 * 兩人帳本的純文字版本：
 *   11 月報表（8 筆）
 *   小雨 花了 6,800、阿哲 花了 6,060
 *   共同開銷 11,200
 *   各分類：餐飲 6,240、日用品 2,980
 *   餐飲佔 49%，第 4 週花最多
 * 個人帳本：
 *   11 月個人花費：9,795（4 筆）
 *   居住 9,000、餐飲 545
 */
export function reportMessage(report: MonthReport, members: Person[] | null, focus?: Person): OutMessage {
  const m = monthNumber(report.month);
  const title = focus ? `${m} 月 ${focus.displayName} 的花費` : `${m} 月${members ? '報表' : '個人花費'}`;
  if (report.count === 0) {
    const baseText = `${title}：還沒有記錄`;
    return {
      type: 'buttons',
      text: baseText,
      buttons: [],
      card: { kind: 'report', title, total: 0, weeks: report.weeks, categories: [], note: '這個月還沒有記錄', baseText },
    };
  }
  const note = reportInsight(report);
  const categoryText = report.categories.map((c) => `${c.name} ${fmt(c.amount)}`).join('、');
  // 點分類看明細；兩人帳本的總表另外可以點名字，看那個人自己的分類。
  const categories = report.categories.map((c) => ({
    ...c,
    data: `report:${report.month}:cat:${c.name}${focus ? `:${focus.userId}` : ''}`,
  }));
  const rows =
    members && !focus
      ? [
          ...members.map((member) => ({
            label: `${member.displayName} 花了`,
            amount: report.spent[member.userId] ?? 0,
            data: `report:${report.month}:who:${member.userId}`,
          })),
          { label: '共同開銷', amount: report.shared },
        ]
      : undefined;
  const lines = rows
    ? [
        `${title}（${report.count} 筆）`,
        rows.slice(0, -1).map((r) => `${r.label} ${fmt(r.amount)}`).join('、'),
        `共同開銷 ${fmt(report.shared)}`,
        `各分類：${categoryText}`,
        note,
      ]
    : [`${title}：${fmt(report.total)}（${report.count} 筆）`, categoryText, note];
  const baseText = lines.filter(Boolean).join('\n');
  const hint = rows ? '點名字看個人的分類，點分類看明細' : '點分類看明細';
  return {
    type: 'buttons',
    text: baseText,
    buttons: [],
    card: { kind: 'report', title, total: report.total, rows, weeks: report.weeks, categories, hint, note, baseText },
  };
}

const DETAIL_MAX_LINES = 30;

/**
 * 某個分類的明細（純文字）：
 *   12 月餐飲：703（3 筆）
 *   12/1 早餐 35｜Bob 付，算 Bob 的
 *   12/1 晚餐 260｜Bob 付，各 130
 * focus：只看某個人負擔的部分，金額是他的分攤，跟總額不同時在後面註明。
 * 個人帳本（members 是 null）不寫誰付、怎麼分。
 */
export function reportDetailText(
  month: string,
  category: string,
  entries: EntryLike[],
  members: Person[] | null,
  focus?: Person,
): string {
  const title = `${monthNumber(month)} 月${focus ? ` ${focus.displayName} 的` : ''}${category}`;
  if (entries.length === 0) return `${title}：沒有記錄`;
  const amountOf = (entry: EntryLike) => (focus ? (entry.shares?.[focus.userId] ?? 0) : entry.amount);
  const total = entries.reduce((sum, entry) => sum + amountOf(entry), 0);
  const lines = entries.slice(0, DETAIL_MAX_LINES).map((entry) => {
    const head = `${monthDay(entry.occurredOn)} ${entry.item ?? '支出'} ${fmt(amountOf(entry))}`;
    if (focus) return amountOf(entry) === entry.amount ? head : `${head}（總額 ${fmt(entry.amount)}）`;
    return members ? `${head}｜${nameOf(members, entry.payerId)} 付，${sharesText(entry, members)}` : head;
  });
  if (entries.length > DETAIL_MAX_LINES) lines.push(`…還有 ${entries.length - DETAIL_MAX_LINES} 筆`);
  return [`${title}：${fmt(total)}（${entries.length} 筆）`, ...lines].join('\n');
}

export function resplitButton(entryId: string): OutButton {
  return { label: '改分法', data: `resplit:${entryId}` };
}

export function deleteButton(entryId: string): OutButton {
  return { label: '刪除', data: `delete:${entryId}:ask` };
}

/**
 * 記下（或改過分法）的一筆支出，顯示成卡片，下面有「改分法」「刪除」。
 * 純文字版本跟以前一樣是 recordedText。
 */
export function entryMessage(entry: EntryLike, members: Person[], today: string, lead = '已記'): OutMessage {
  const baseText = recordedText(entry, members, today, lead);
  const rows = [
    { label: '付款', value: nameOf(members, entry.payerId) },
    { label: '分法', value: sharesText(entry, members) },
  ];
  if (entry.occurredOn !== today) rows.push({ label: '日期', value: monthDay(entry.occurredOn) });
  return {
    type: 'buttons',
    text: baseText,
    buttons: [resplitButton(entry.id), deleteButton(entry.id)],
    card: { kind: 'entry', status: lead === '已記' ? '已記下' : lead, item: entry.item ?? '支出', amount: entry.amount, rows, baseText },
  };
}

/** 點「刪除」後先問一次，避免誤觸舊卡片上的按鈕。 */
export function deleteQuestion(entry: EntryLike, members: Person[]): OutMessage {
  const baseText = `要刪除「${entryTitle(entry, members)}」嗎？`;
  return {
    type: 'buttons',
    text: baseText,
    card: { kind: 'question', title: baseText, body: '刪除後不會計入結算。', baseText },
    buttons: [{ label: '確定刪除', data: `delete:${entry.id}:yes` }],
  };
}

/**
 * 結算卡：兩個人各付了多少（比例條）、誰轉多少給誰、「標記已還款」。
 * 按鈕的資料帶著金額與付款人：差額之後變了，舊卡片上的按鈕就不會生效。
 */
export function balanceMessage(balance: Balance, shared: SharedSummary, members: Person[]): OutMessage {
  const baseText = balanceText(balance, members);
  const paid = members.map((m) => ({ name: m.displayName, amount: shared.paid[m.userId] ?? 0 }));
  const subtitle = shared.count > 0 ? `共同支出 ${nt(shared.total)}，共 ${shared.count} 筆` : '還沒有共同支出';
  if (balance.settled) {
    return { type: 'buttons', text: baseText, buttons: [], card: { kind: 'settle', subtitle, paid, baseText } };
  }
  return {
    type: 'buttons',
    text: baseText,
    buttons: [{ label: '標記已還款', data: `settle:${balance.amount}:${balance.behindId}` }],
    card: {
      kind: 'settle',
      subtitle,
      paid,
      transfer: { from: nameOf(members, balance.behindId), to: nameOf(members, balance.aheadId), amount: balance.amount },
      baseText,
    },
  };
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
      const match = /^(?:split|resplit|delete):([^:]+)/.exec(button.data);
      if (match?.[1]) ids.add(match[1]);
    }
  }
  return ids;
}
