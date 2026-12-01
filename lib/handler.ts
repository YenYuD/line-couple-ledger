/**
 * 一個 webhook 事件進來，決定要做什麼、回什麼。
 * 這裡不直接寫 SQL（都透過 lib/ledger.ts），也不算錢（lib/split.ts、lib/balance.ts）。
 */
import { computeNets, summarizeBalance, summarizeShared } from './balance';
import { isValidYmd, taipeiToday } from './dates';
import { categoryEntries, entriesFor, monthReport } from './report';
import type { Db } from './db';
import {
  addMember,
  applyShares,
  ensureLedger,
  getAwaitingCustomEntry,
  getEntry,
  getLastEntry,
  getMembers,
  insertEntry,
  listConfirmedEntries,
  listPendingEntries,
  markDeleted,
  MAX_MEMBERS,
  setAwaitingCustom,
  setDefaultSplit,
  updateAmount,
  type Entry,
  type Ledger,
  type Member,
} from './ledger';
import type { LineApi, LineEvent } from './line';
import { CHAT, normalizeParsed, ParseTimeoutError, type Parsed, type Parser } from './parse';
import {
  amountsMismatch,
  balanceMessage,
  deleteQuestion,
  entryMessage,
  personalEntryMessage,
  reportDetailText,
  reportMessage,
  editedText,
  entryTitle,
  mentionedEntryIds,
  MSG,
  pendingReminder,
  repaymentText,
  settingsQuestion,
  splitQuestion,
  text,
  type OutMessage,
} from './reply';
import { allShares, computeShares, halfShares, rescaleShares } from './split';

export type HandlerDeps = {
  db: Db;
  line: LineApi;
  parser: Parser;
  now: () => Date;
};

/** 超過這個長度的訊息不送去解析：記帳訊息不會這麼長，也避免貼上長文時白花 LLM 費用。 */
const MAX_TEXT_LENGTH = 300;

/** 處理一則文字訊息時共用的資料。 */
type Ctx = {
  deps: HandlerDeps;
  ledger: Ledger;
  members: Member[];
  sender: Member;
  other: Member;
  today: string;
  rawText: string;
};

export async function handleEvent(event: LineEvent, deps: HandlerDeps): Promise<OutMessage[]> {
  const source = event.source;
  if (source?.type === 'user' && source.userId) return handlePersonalEvent(event, source.userId, deps);
  if (source?.type !== 'group' || !source.groupId) {
    // 多人聊天室（room）等其他來源：回覆使用說明後離開，不建立帳本。
    const speaks = event.type === 'message' || event.type === 'follow' || event.type === 'join';
    if (!speaks) return [];
    return [source?.type === 'room' ? { type: 'text', text: MSG.outsideGroup, leave: true } : text(MSG.outsideGroup)];
  }
  const ledgerId = source.groupId;

  switch (event.type) {
    case 'join':
      if (await isCrowded(deps, ledgerId)) return [LEAVE];
      await ensureLedger(deps.db, ledgerId);
      return [settingsQuestion()];
    case 'memberJoined':
      // 兩人群組後來又加了人。
      return (await isCrowded(deps, ledgerId)) ? [LEAVE] : [];
    case 'message':
      if (event.message?.type !== 'text' || !event.message.text) return [];
      return handleText(deps, ledgerId, source.userId, event.message.text);
    case 'postback':
      return handlePostback(deps, ledgerId, source.userId, event.postback?.data ?? '');
    default:
      return [];
  }
}

// ── 多人群組保護 ────────────────────────────────────────
// 這本帳只支援兩個人。群組超過兩人時說明一次就離開，不讓每則訊息都送去 LLM。

const LEAVE: OutMessage = { type: 'text', text: MSG.tooManyPeople, leave: true };

/** 群組人數（不含 bot）超過兩人。查不到人數時當作沒有超過，照常運作。 */
async function isCrowded(deps: HandlerDeps, groupId: string): Promise<boolean> {
  const count = await deps.line.getGroupMemberCount(groupId);
  return count !== null && count > MAX_MEMBERS;
}

/** LLM 壞掉時用來判斷要不要回覆：有數字或像指令的才回，閒聊不吵人。 */
function looksLikeCommand(message: string): boolean {
  return /[0-9０-９]|結算|結清|還清|還款|報表|刪|改成|多少|差額|設定/.test(message);
}

// ── 一則訊息裡有好幾筆 ──────────────────────────────────

const MAX_LINES = 5; // LINE 一次最多回 5 則訊息

type ParsedLine = { parsed: Parsed; rawText: string };

/**
 * 把訊息交給 LLM。一則訊息裡每行各一筆支出（「早餐 35⏎晚餐 260」）時，每行各解析一次，回傳多筆。
 * 只有在每一行都帶數字、而且每一行單獨看都是支出時才拆；其他情況整則當一句話（例如第二行是在講分法）。
 */
async function parseMessage(
  deps: HandlerDeps,
  rawText: string,
  rest: { today: string; otherName: string; senderName: string },
): Promise<ParsedLine[]> {
  const lines = rawText.split('\n').map((line) => line.trim()).filter(Boolean);
  if (lines.length >= 2 && lines.length <= MAX_LINES && lines.every((line) => /[0-9０-９]/.test(line))) {
    const each = await Promise.all(
      lines.map(async (line) => ({ parsed: normalizeParsed(await deps.parser.parse({ text: line, ...rest })), rawText: line })),
    );
    if (each.every((one) => one.parsed.intent === 'expense' && one.parsed.amount !== null)) return each;
  }
  return [{ parsed: normalizeParsed(await deps.parser.parse({ text: rawText, ...rest })), rawText }];
}

// ── 一對一聊天：個人帳本 ────────────────────────────────
// 帳本的 id 就是使用者自己的 userId，成員只有他一個人。每一筆都是自己付、算自己的，
// 所以沒有分法、結算和還款；能做的是記一筆、刪改上一筆、看月報。

async function handlePersonalEvent(event: LineEvent, userId: string, deps: HandlerDeps): Promise<OutMessage[]> {
  const ledgerId = userId;
  if (event.type === 'follow') return [text(MSG.personalWelcome)];

  if (event.type === 'postback') {
    const report = await reportByButton(deps, ledgerId, await getMembers(deps.db, ledgerId), event.postback?.data ?? '', 'personal');
    if (report) return report;
    const remove = DELETE.exec(event.postback?.data ?? '');
    if (!remove?.[1]) return [];
    const members = await getMembers(deps.db, ledgerId);
    return deleteByButton(deps, ledgerId, members, remove[1], remove[2] === 'yes');
  }

  if (event.type !== 'message' || event.message?.type !== 'text' || !event.message.text) return [];
  const ledger = await ensureLedger(deps.db, ledgerId);
  let members = await getMembers(deps.db, ledgerId);
  if (members.length === 0) {
    const displayName = (await deps.line.getUserName(userId))?.trim() || '我';
    await addMember(deps.db, ledgerId, { userId, displayName }, deps.now());
    members = await getMembers(deps.db, ledgerId);
  }
  const sender = members.find((m) => m.userId === userId);
  if (!sender) return [text(MSG.noSender)];

  const rawText = event.message.text.trim();
  const today = taipeiToday(deps.now());
  let parsedLines: ParsedLine[] = [{ parsed: CHAT, rawText }];
  if (rawText.length <= MAX_TEXT_LENGTH) {
    try {
      // 個人帳本沒有「對方」；名字只是讓 prompt 完整。
      parsedLines = await parseMessage(deps, rawText, { today, otherName: '對方', senderName: sender.displayName });
    } catch (error) {
      if (error instanceof ParseTimeoutError) return [text(MSG.timeout)];
      // 額度用完、服務中斷等：不是使用者重傳就會好的問題，閒聊不回覆。
      console.error('LLM 呼叫失敗', error);
      return looksLikeCommand(rawText) ? [text(MSG.llmDown)] : [];
    }
  }

  const replies: OutMessage[] = [];
  for (const line of parsedLines) {
    const ctx: Ctx = { deps, ledger, members, sender, other: sender, today, rawText: line.rawText };
    replies.push(...(await handlePersonalParsed(ctx, line.parsed)));
  }
  return replies;
}

async function handlePersonalParsed(ctx: Ctx, parsed: Parsed): Promise<OutMessage[]> {
  const { deps, today, rawText } = ctx;
  const userId = ctx.sender.userId;
  const ledgerId = ctx.ledger.id;
  switch (parsed.intent) {
    case 'expense': {
      if (parsed.amount === null) return [text(MSG.personalHelp)];
      // 不管句子裡說誰付、怎麼分，個人帳本的每一筆都是自己的。
      const entry = await insertEntry(deps.db, ledgerId, {
        kind: 'expense',
        status: 'confirmed',
        payerId: userId,
        amount: parsed.amount,
        item: parsed.item,
        category: parsed.category ?? '其他',
        shares: allShares(userId, parsed.amount),
        occurredOn: parsed.date ?? today,
        rawText,
        createdBy: userId,
        createdAt: deps.now(),
      });
      return [personalEntryMessage(entry, today)];
    }
    case 'report':
      return showReport(ctx, parsed, 'personal');
    case 'delete_last':
      return deleteLast(ctx, parsed);
    case 'edit_last':
      return editLast(ctx, parsed);
    case 'balance':
    case 'settle_all':
    case 'repayment':
    case 'split_answer':
      return [text(MSG.personalNoSplit)];
    default:
      // 一對一聊天裡每句話都是對 bot 說的，所以閒聊也回一句怎麼用。
      return [text(MSG.personalHelp)];
  }
}

// ── 月報 ────────────────────────────────────────────────

async function showReport(ctx: Ctx, parsed: Parsed, scope: 'shared' | 'personal'): Promise<OutMessage[]> {
  // 沒指定月份就是這個月；有指定時 LLM 會給那個月的某一天。
  const month = (parsed.date && isValidYmd(parsed.date) ? parsed.date : ctx.today).slice(0, 7);
  const entries = await listConfirmedEntries(ctx.deps.db, ctx.ledger.id);
  return [reportMessage(monthReport(entries, month), scope === 'shared' ? ctx.members : null)];
}

const REPORT_WHO = /^report:(\d{4}-\d{2}):who:(.+)$/;
const REPORT_CATEGORY = /^report:(\d{4}-\d{2}):cat:([^:]+)(?::(.+))?$/;

/**
 * 月報卡上的點擊：點名字看那個人自己的分類，點分類看明細。
 * scope 是 personal 時（一對一的個人帳本）明細不寫誰付、怎麼分。不是月報的按鈕回 null。
 */
async function reportByButton(
  deps: HandlerDeps,
  ledgerId: string,
  members: Member[],
  data: string,
  scope: 'shared' | 'personal',
): Promise<OutMessage[] | null> {
  const who = REPORT_WHO.exec(data);
  if (who?.[1] && who[2]) {
    const person = members.find((m) => m.userId === who[2]);
    if (!person) return [];
    const entries = entriesFor(await listConfirmedEntries(deps.db, ledgerId), person.userId);
    return [reportMessage(monthReport(entries, who[1]), members, person)];
  }
  const category = REPORT_CATEGORY.exec(data);
  if (category?.[1] && category[2]) {
    const person = category[3] ? members.find((m) => m.userId === category[3]) : undefined;
    if (category[3] && !person) return [];
    const all = await listConfirmedEntries(deps.db, ledgerId);
    // 看某個人的明細時：只留他有分攤的記錄，但保留原本的金額與分攤，才能註明總額。
    const mine = person ? all.filter((entry) => (entry.shares?.[person.userId] ?? 0) > 0) : all;
    const entries = categoryEntries(mine, category[1], category[2]);
    return [text(reportDetailText(category[1], category[2], entries, scope === 'shared' ? members : null, person))];
  }
  return null;
}

// ── 成員登記 ────────────────────────────────────────────

type Registration = { status: 'member' | 'joined' | 'full'; members: Member[] };

/** 第一次看到某個 userId 時取得顯示名稱並登記。帳本已有兩人時不登記第三人。 */
async function registerMember(deps: HandlerDeps, ledgerId: string, userId: string): Promise<Registration> {
  const members = await getMembers(deps.db, ledgerId);
  if (members.some((m) => m.userId === userId)) return { status: 'member', members };
  if (members.length >= MAX_MEMBERS) return { status: 'full', members };

  const fetched = await deps.line.getGroupMemberName(ledgerId, userId);
  const displayName = fetched?.trim() || `成員${members.length + 1}`;
  const added = await addMember(deps.db, ledgerId, { userId, displayName }, deps.now());
  const after = await getMembers(deps.db, ledgerId);
  if (!after.some((m) => m.userId === userId)) return { status: 'full', members: after };
  return { status: added ? 'joined' : 'member', members: after };
}

// ── 文字訊息 ────────────────────────────────────────────

async function handleText(
  deps: HandlerDeps,
  ledgerId: string,
  userId: string | undefined,
  raw: string,
): Promise<OutMessage[]> {
  const ledger = await ensureLedger(deps.db, ledgerId);
  if (!userId) return [text(MSG.noSender)];

  const registration = await registerMember(deps, ledgerId, userId);
  if (registration.status === 'full') return [LEAVE];
  const { members } = registration;
  const sender = members.find((m) => m.userId === userId);
  if (!sender) return [text(MSG.noSender)];
  const joinedNote = registration.status === 'joined' ? `已把 ${sender.displayName} 加入帳本。` : '';

  const rawText = raw.trim();
  // 「設定」由程式直接比對，不經過 LLM。
  if (rawText === '設定') {
    return withReminder(deps, ledgerId, members, withPrefix(joinedNote, [settingsQuestion()]));
  }

  const other = members.find((m) => m.userId !== userId);
  if (!other) {
    // 分帳需要知道另一個人是誰，而 bot 只能在成員傳訊息時認識他。
    return [text(`${joinedNote}還差一位：請另一位成員也在群組傳一則訊息，我就能開始記帳。`)];
  }

  const today = taipeiToday(deps.now());
  // 太長的訊息當作閒聊，不回覆。
  let parsedLines: ParsedLine[] = [{ parsed: CHAT, rawText }];
  if (rawText.length <= MAX_TEXT_LENGTH) {
    try {
      // LLM 只收到訊息文字、今天的日期、兩位成員的顯示名稱。
      parsedLines = await parseMessage(deps, rawText, { today, otherName: other.displayName, senderName: sender.displayName });
    } catch (error) {
      if (error instanceof ParseTimeoutError) return [text(MSG.timeout)];
      console.error('LLM 呼叫失敗', error);
      if (looksLikeCommand(rawText)) return [text(`${joinedNote}${MSG.llmDown}`)];
      return joinedNote ? [text(joinedNote)] : [];
    }
  }

  const messages: OutMessage[] = [];
  for (const line of parsedLines) {
    const ctx: Ctx = { deps, ledger, members, sender, other, today, rawText: line.rawText };
    messages.push(...(await dispatch(ctx, line.parsed, joinedNote)));
  }
  return withReminder(deps, ledgerId, members, withPrefix(joinedNote, messages));
}

async function dispatch(ctx: Ctx, parsed: Parsed, joinedNote: string): Promise<OutMessage[]> {
  switch (parsed.intent) {
    case 'expense':
      return recordExpense(ctx, parsed);
    case 'split_answer':
      return answerSplit(ctx, parsed);
    case 'balance':
      return showBalance(ctx);
    case 'report':
      return showReport(ctx, parsed, 'shared');
    case 'repayment':
      return recordRepayment(ctx, parsed);
    case 'settle_all':
      return settleAll(ctx);
    case 'delete_last':
      return deleteLast(ctx, parsed);
    case 'chat':
      // 閒聊不回覆，群組才不會被「我沒看懂」洗版。剛加入帳本的那一則例外。
      return joinedNote ? [text('現在可以開始記帳了，例如：晚餐 480')] : [];
    case 'edit_last':
      return editLast(ctx, parsed);
    default: {
      const awaiting = await getAwaitingCustomEntry(ctx.deps.db, ctx.ledger.id);
      if (awaiting) {
        return [
          text(
            `我沒看懂。如果是要回答「${entryTitle(awaiting, ctx.members)}」的分法，請用像「我 300 他 180」的說法`,
            awaiting.id,
          ),
        ];
      }
      if (joinedNote) return [text('現在可以開始記帳了，例如：晚餐 480')];
      return [text(MSG.notUnderstood)];
    }
  }
}

function withPrefix(prefix: string, messages: OutMessage[]): OutMessage[] {
  const [first, ...rest] = messages;
  if (!prefix || !first) return messages;
  return [{ ...first, text: `${prefix}\n${first.text}` }, ...rest];
}

/**
 * 還有待確認的記錄時，在回覆最後加一行提醒。
 * 這則回覆本身就在談的那一筆（剛問分法、正在等自訂）不重複提醒。
 */
async function withReminder(
  deps: HandlerDeps,
  ledgerId: string,
  members: Member[],
  messages: OutMessage[],
): Promise<OutMessage[]> {
  const last = messages.at(-1);
  if (!last) return messages;
  const mentioned = mentionedEntryIds(messages);
  const pending = (await listPendingEntries(deps.db, ledgerId)).filter((entry) => !mentioned.has(entry.id));
  const reminder = pendingReminder(pending, members);
  if (!reminder) return messages;
  return [...messages.slice(0, -1), { ...last, text: `${last.text}\n${reminder}` }];
}

// ── 記支出 ──────────────────────────────────────────────

async function recordExpense(ctx: Ctx, parsed: Parsed): Promise<OutMessage[]> {
  const { deps, ledger, members, sender, other, today } = ctx;
  const amount = parsed.amount;
  if (amount === null) return [text(MSG.notUnderstood)];

  const payerId = parsed.payer === 'other' ? other.userId : sender.userId;
  const nonPayerId = payerId === sender.userId ? other.userId : sender.userId;
  const base = {
    kind: 'expense' as const,
    payerId,
    amount,
    item: parsed.item,
    category: parsed.category ?? '其他',
    occurredOn: parsed.date ?? today,
    rawText: ctx.rawText,
    createdBy: sender.userId,
    createdAt: deps.now(),
  };

  if (parsed.split.type === 'unspecified') {
    if (ledger.defaultSplit === 'half') {
      // 帳本設為一律對半：直接記成對半，回覆附「改分法」按鈕。
      const entry = await insertEntry(deps.db, ledger.id, {
        ...base,
        status: 'confirmed',
        shares: halfShares(amount, payerId, nonPayerId),
      });
      return [entryMessage(entry, members, today)];
    }
    if (ledger.defaultSplit === 'own') {
      // 帳本設為算自己的：付款人自己全額負擔，不影響差額。回覆一樣附「改分法」按鈕。
      const entry = await insertEntry(deps.db, ledger.id, {
        ...base,
        status: 'confirmed',
        shares: allShares(payerId, amount),
      });
      return [entryMessage(entry, members, today)];
    }
    // 每次問（或還沒選）：先存成待確認，不計入差額。
    const entry = await insertEntry(deps.db, ledger.id, { ...base, status: 'pending', shares: null });
    return [splitQuestion(entry, members)];
  }

  const result = computeShares({
    amount,
    payerId,
    senderId: sender.userId,
    otherId: other.userId,
    split: parsed.split,
  });
  if (!result.ok) {
    return [text(result.reason === 'amounts_mismatch' ? amountsMismatch(amount) : MSG.notUnderstood)];
  }
  const entry = await insertEntry(deps.db, ledger.id, { ...base, status: 'confirmed', shares: result.shares });
  return [entryMessage(entry, members, today)];
}

// ── 只講了分法：套用到待確認的那一筆 ──────────────────────

async function answerSplit(ctx: Ctx, parsed: Parsed): Promise<OutMessage[]> {
  const { deps, ledger, members, sender, other, today } = ctx;
  if (parsed.split.type === 'unspecified') return [text(MSG.notUnderstood)];

  // 先找正在等自訂分法的那一筆；沒有的話套用到最近一筆待確認。
  const target =
    (await getAwaitingCustomEntry(deps.db, ledger.id)) ??
    (await listPendingEntries(deps.db, ledger.id)).at(-1);
  if (!target) return [text(MSG.noPending)];

  // 這裡的「我／他」是講分法的這個人，不一定是當初記帳或付款的人。
  const result = computeShares({
    amount: target.amount,
    payerId: target.payerId,
    senderId: sender.userId,
    otherId: other.userId,
    split: parsed.split,
  });
  if (!result.ok) {
    const message = result.reason === 'amounts_mismatch' ? amountsMismatch(target.amount) : MSG.notUnderstood;
    return [text(message, target.id)];
  }
  return [await confirmWithShares(ctx.deps, ledger.id, target, result.shares, members, today)];
}

async function confirmWithShares(
  deps: HandlerDeps,
  ledgerId: string,
  target: Entry,
  shares: Record<string, number>,
  members: Member[],
  today: string,
): Promise<OutMessage> {
  const updated = await applyShares(deps.db, ledgerId, target.id, shares);
  if (!updated) return text(MSG.entryNotFound);
  const lead = target.status === 'confirmed' ? '已修改分法' : '已記';
  return entryMessage(updated, members, today, lead);
}

// ── 結算 ────────────────────────────────────────────────

async function currentBalance(deps: HandlerDeps, ledgerId: string, members: Member[]) {
  const [a, b] = members;
  if (!a || !b) return { settled: true } as const;
  const entries = await listConfirmedEntries(deps.db, ledgerId);
  return summarizeBalance(computeNets(entries), [a.userId, b.userId]);
}

async function showBalance(ctx: Ctx): Promise<OutMessage[]> {
  return [await balanceCard(ctx.deps, ctx.ledger.id, ctx.members)];
}

async function balanceCard(deps: HandlerDeps, ledgerId: string, members: Member[]): Promise<OutMessage> {
  const [a, b] = members;
  const entries = await listConfirmedEntries(deps.db, ledgerId);
  const balance = a && b ? summarizeBalance(computeNets(entries), [a.userId, b.userId]) : ({ settled: true } as const);
  return balanceMessage(balance, summarizeShared(entries), members);
}

// ── 還款 ────────────────────────────────────────────────

async function recordRepayment(ctx: Ctx, parsed: Parsed): Promise<OutMessage[]> {
  const { deps, ledger, members, sender, other, today } = ctx;
  if (parsed.amount === null) return [text(MSG.notUnderstood)];

  // 付款人是付出錢的那一方（預設是傳訊者），收款人是另一人。
  const payer = parsed.payer === 'other' ? other : sender;
  const receiver = payer === sender ? other : sender;
  const entry = await insertEntry(deps.db, ledger.id, {
    kind: 'repayment',
    status: 'confirmed',
    payerId: payer.userId,
    amount: parsed.amount,
    item: null,
    category: null,
    shares: allShares(receiver.userId, parsed.amount),
    occurredOn: parsed.date ?? today,
    rawText: ctx.rawText,
    createdBy: sender.userId,
    createdAt: deps.now(),
  });
  const balance = await currentBalance(deps, ledger.id, members);
  return [text(repaymentText(entry, balance, members, today))];
}

/**
 * 「已還清」：金額由程式從目前差額算出來，記一筆「少付的人還給多付的人」。
 * 誰還誰由帳本決定，跟是誰傳的訊息無關。
 */
async function settleAll(ctx: Ctx): Promise<OutMessage[]> {
  return settle(ctx.deps, ctx.ledger.id, ctx.members, { createdBy: ctx.sender.userId, rawText: ctx.rawText });
}

/**
 * expected：從結算卡的按鈕來的時候，卡片上寫的金額與付款人。
 * 跟現在的差額對不上（之後又記了帳，或已經還過）就不記，改回覆最新的結算。
 */
async function settle(
  deps: HandlerDeps,
  ledgerId: string,
  members: Member[],
  options: { createdBy?: string; rawText: string; expected?: { amount: number; behindId: string } },
): Promise<OutMessage[]> {
  const today = taipeiToday(deps.now());
  const before = await currentBalance(deps, ledgerId, members);
  const { expected } = options;
  if (expected && (before.settled || before.amount !== expected.amount || before.behindId !== expected.behindId)) {
    const latest = await balanceCard(deps, ledgerId, members);
    return [{ ...latest, text: `差額已經變了，這顆按鈕不再適用。\n${latest.text}` }];
  }
  if (before.settled) return [text(MSG.alreadySettled)];
  const entry = await insertEntry(deps.db, ledgerId, {
    kind: 'repayment',
    status: 'confirmed',
    payerId: before.behindId,
    amount: before.amount,
    item: null,
    category: null,
    shares: allShares(before.aheadId, before.amount),
    occurredOn: today,
    rawText: options.rawText,
    // 按鈕的事件不一定帶 userId；沒有的話記成還款的人。
    createdBy: options.createdBy ?? before.behindId,
    createdAt: deps.now(),
  });
  const after = await currentBalance(deps, ledgerId, members);
  return [text(repaymentText(entry, after, members, today))];
}

// ── 刪除與修改上一筆 ────────────────────────────────────
// 「上一筆」是整本帳最近一筆沒被刪除的記錄，不分是誰記的，支出與還款都算。

async function deleteLast(ctx: Ctx, parsed: Parsed): Promise<OutMessage[]> {
  const { deps, ledger, members } = ctx;
  const last = await getLastEntry(deps.db, ledger.id);
  if (!last) return [text(MSG.nothingToDelete)];
  // 指名了項目（「刪掉股票那筆」）卻跟上一筆對不上時不刪，避免刪錯。
  if (parsed.item && !sameItem(parsed.item, last.item)) {
    return [text(`上一筆是「${entryTitle(last, members)}」，不是「${parsed.item}」。我只能刪上一筆，確定要刪的話請傳「刪掉上一筆」`)];
  }
  await markDeleted(deps.db, ledger.id, last.id);
  return [text(`已刪除：${entryTitle(last, members)}`)];
}

function sameItem(wanted: string, actual: string | null): boolean {
  const a = wanted.trim().toLowerCase();
  const b = (actual ?? '').trim().toLowerCase();
  return a !== '' && b !== '' && (a.includes(b) || b.includes(a));
}

async function editLast(ctx: Ctx, parsed: Parsed): Promise<OutMessage[]> {
  const { deps, ledger, members } = ctx;
  const amount = parsed.amount;
  if (amount === null) return [text(MSG.notUnderstood)];
  const last = await getLastEntry(deps.db, ledger.id);
  if (!last) return [text(MSG.nothingToEdit)];

  // 分攤依原分法重算；還沒選分法的記錄只改金額。
  let shares: Record<string, number> | null = null;
  if (last.shares) {
    const nonPayerId = members.find((m) => m.userId !== last.payerId)?.userId ?? last.payerId;
    shares = rescaleShares({
      oldAmount: last.amount,
      newAmount: amount,
      shares: last.shares,
      payerId: last.payerId,
      nonPayerId,
    });
  }
  const updated = await updateAmount(deps.db, ledger.id, last.id, amount, shares);
  if (!updated) return [text(MSG.nothingToEdit)];
  // 還沒選分法的那筆，回覆已經提到它，就不再重複提醒。
  return [text(editedText(last, updated, members), last.status === 'pending' ? last.id : undefined)];
}

/** 卡片上的「刪除」：第一次點先問，按「確定刪除」才刪。 */
async function deleteByButton(
  deps: HandlerDeps,
  ledgerId: string,
  members: Member[],
  entryId: string,
  confirmed: boolean,
): Promise<OutMessage[]> {
  const target = await getEntry(deps.db, ledgerId, entryId);
  if (!target) return [text(MSG.entryNotFound)];
  if (target.status === 'deleted') return [text(`這筆已經刪除了：${entryTitle(target, members)}`)];
  if (!confirmed) return [deleteQuestion(target, members)];
  await markDeleted(deps.db, ledgerId, target.id);
  return [text(`已刪除：${entryTitle(target, members)}`)];
}

// ── 按鈕（postback）────────────────────────────────────

const SETTING = /^setting:default_split:(half|ask|own)$/;
const SPLIT = /^split:([^:]+):(half|payer|other|custom)$/;
const RESPLIT = /^resplit:([^:]+)$/;
const DELETE = /^delete:([^:]+):(ask|yes)$/;
const SETTLE = /^settle:(\d+):(.+)$/;

async function handlePostback(
  deps: HandlerDeps,
  ledgerId: string,
  userId: string | undefined,
  data: string,
): Promise<OutMessage[]> {
  await ensureLedger(deps.db, ledgerId);

  // postback 不一定帶 userId，所以按鈕的處理都不依賴「是誰點的」。有帶的話順便登記成員。
  let members: Member[];
  if (userId) {
    const registration = await registerMember(deps, ledgerId, userId);
    if (registration.status === 'full') return [LEAVE];
    members = registration.members;
  } else {
    members = await getMembers(deps.db, ledgerId);
  }

  const setting = SETTING.exec(data);
  if (setting) {
    const value = setting[1] === 'half' ? 'half' : setting[1] === 'own' ? 'own' : 'ask';
    await setDefaultSplit(deps.db, ledgerId, value);
    const confirm = { half: MSG.settingHalf, ask: MSG.settingAsk, own: MSG.settingOwn }[value];
    return withReminder(deps, ledgerId, members, [text(confirm)]);
  }

  const report = await reportByButton(deps, ledgerId, members, data, 'shared');
  if (report) return report;

  const settleMatch = SETTLE.exec(data);
  if (settleMatch) {
    const expected = { amount: Number(settleMatch[1]), behindId: settleMatch[2] ?? '' };
    const messages = await settle(deps, ledgerId, members, { createdBy: userId, rawText: '（按鈕）標記已還款', expected });
    return withReminder(deps, ledgerId, members, messages);
  }

  const remove = DELETE.exec(data);
  if (remove?.[1]) {
    return withReminder(deps, ledgerId, members, await deleteByButton(deps, ledgerId, members, remove[1], remove[2] === 'yes'));
  }

  const split = SPLIT.exec(data);
  const resplit = RESPLIT.exec(data);
  const entryId = split?.[1] ?? resplit?.[1];
  if (!entryId) return [];

  // 用群組的 ledgerId 去查：別的帳本的 entry id 在這裡查不到。
  const entry = await getEntry(deps.db, ledgerId, entryId);
  if (!entry || entry.kind !== 'expense') return [text(MSG.entryNotFound)];
  if (entry.status === 'deleted') return [text(`這筆已經刪除了：${entryTitle(entry, members)}`)];
  const nonPayer = members.find((m) => m.userId !== entry.payerId);
  if (!nonPayer) return [text(MSG.entryNotFound)];

  if (resplit) return withReminder(deps, ledgerId, members, [splitQuestion(entry, members, '改成怎麼分？')]);

  const choice = split?.[2];
  if (choice === 'custom') {
    await setAwaitingCustom(deps.db, ledgerId, entry.id);
    const prompt = text(`「${entryTitle(entry, members)}」要怎麼分？${MSG.customPrompt}`, entry.id);
    return withReminder(deps, ledgerId, members, [prompt]);
  }
  const shares =
    choice === 'half'
      ? halfShares(entry.amount, entry.payerId, nonPayer.userId)
      : allShares(choice === 'payer' ? entry.payerId : nonPayer.userId, entry.amount);
  const today = taipeiToday(deps.now());
  const confirmed = await confirmWithShares(deps, ledgerId, entry, shares, members, today);
  return withReminder(deps, ledgerId, members, [confirmed]);
}
