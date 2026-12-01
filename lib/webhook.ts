import { validateSignature } from '@line/bot-sdk';
import { markEventReceived, unmarkEvent } from './db';
import { handleEvent, type HandlerDeps } from './handler';
import type { LineEvent } from './line';
import { text } from './reply';

export type WebhookDeps = HandlerDeps & { channelSecret: string };

export const ERROR_REPLY = '出了點問題，請再傳一次';

/**
 * webhook 的全部流程：驗簽 → 逐一事件去重 → 處理 → 用 reply token 回覆。
 * 跟 Next.js 無關，方便直接測試。
 */
export async function processWebhook(
  rawBody: string,
  signature: string | null,
  deps: WebhookDeps,
): Promise<{ status: number }> {
  if (!signature || !validateSignature(rawBody, deps.channelSecret, signature)) {
    return { status: 401 };
  }

  let events: LineEvent[];
  try {
    const body = JSON.parse(rawBody) as { events?: LineEvent[] };
    events = Array.isArray(body.events) ? body.events : [];
  } catch {
    return { status: 400 };
  }

  // 依序處理：同一批事件可能彼此相關（例如連續兩則訊息）。
  for (const event of events) {
    await processEvent(event, deps);
  }
  // 簽章正確就一律回 200。個別事件失敗時已經回覆使用者請他重傳。
  return { status: 200 };
}

async function processEvent(event: LineEvent, deps: WebhookDeps): Promise<void> {
  const eventId = event.webhookEventId;
  try {
    if (eventId && !(await markEventReceived(deps.db, eventId))) return; // LINE 重送，已處理過
  } catch (error) {
    console.error('事件去重失敗', error);
    await replyQuietly(event, deps, ERROR_REPLY);
    return;
  }

  try {
    const messages = await handleEvent(event, deps);
    if (event.replyToken && messages.length > 0) {
      await deps.line.reply(event.replyToken, messages);
    }
    if (messages.some((m) => m.type === 'text' && m.leave)) await leaveQuietly(event, deps);
  } catch (error) {
    console.error('處理事件失敗', { type: event.type, eventId }, error);
    if (eventId) await unmarkEvent(deps.db, eventId).catch(() => {});
    await replyQuietly(event, deps, ERROR_REPLY);
  }
}

/** 離開群組或聊天室。失敗只記 log：回覆已經送出，下一則訊息進來時會再試一次。 */
async function leaveQuietly(event: LineEvent, deps: WebhookDeps): Promise<void> {
  const source = event.source;
  try {
    if (source?.type === 'group' && source.groupId) await deps.line.leave('group', source.groupId);
    else if (source?.type === 'room' && source.roomId) await deps.line.leave('room', source.roomId);
  } catch (error) {
    console.error('離開群組失敗', error);
  }
}

async function replyQuietly(event: LineEvent, deps: WebhookDeps, message: string): Promise<void> {
  if (!event.replyToken) return;
  try {
    await deps.line.reply(event.replyToken, [text(message)]);
  } catch {
    // reply token 可能已經用掉或過期；這裡沒有別的補救方式（第一版不用推播）。
  }
}
