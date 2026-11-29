import type { messagingApi } from '@line/bot-sdk';

/**
 * bot 要回的訊息，用跟 LINE 格式無關的簡單結構表示。
 * handler 與測試都只看這個結構；轉成 LINE 訊息物件集中在 toLineMessages。
 */
export type OutButton = { label: string; data: string };
export type OutMessage =
  | { type: 'text'; text: string }
  | { type: 'buttons'; text: string; buttons: OutButton[] };

export const text = (t: string): OutMessage => ({ type: 'text', text: t });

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
