import { messagingApi } from '@line/bot-sdk';
import { toLineMessages, type OutMessage } from './reply';

/** webhook 事件裡我們會用到的欄位。LINE 的欄位不保證都在，所以全部當作可能缺少。 */
export type LineSource = {
  type: 'user' | 'group' | 'room' | string;
  userId?: string;
  groupId?: string;
  roomId?: string;
};

export type LineEvent = {
  type: string;
  webhookEventId?: string;
  replyToken?: string;
  source?: LineSource;
  message?: { type: string; text?: string };
  postback?: { data?: string };
};

/** handler 需要的 LINE 能力。測試時換成假的實作，不會打到真的 LINE。 */
export interface LineApi {
  /** 取得群組成員的顯示名稱；拿不到時回 null。 */
  getGroupMemberName(groupId: string, userId: string): Promise<string | null>;
  /** 取得加了好友的使用者的顯示名稱（一對一聊天用）；拿不到時回 null。 */
  getUserName(userId: string): Promise<string | null>;
  /** 群組人數（不含 bot 自己）；拿不到時回 null。 */
  getGroupMemberCount(groupId: string): Promise<number | null>;
  /** 離開群組或多人聊天室。 */
  leave(kind: 'group' | 'room', id: string): Promise<void>;
  /** 用 reply token 回覆。token 只能用一次，所以同一事件的訊息要一次送完（最多 5 則）。 */
  reply(replyToken: string, messages: OutMessage[]): Promise<void>;
}

export function createLineApi(channelAccessToken: string): LineApi {
  const client = new messagingApi.MessagingApiClient({ channelAccessToken });
  return {
    async getGroupMemberName(groupId, userId) {
      try {
        // GET /v2/bot/group/{groupId}/member/{userId}：對方沒加 bot 好友也拿得到。
        const profile = await client.getGroupMemberProfile(groupId, userId);
        return profile.displayName || null;
      } catch (error) {
        console.error('取得群組成員名稱失敗', error);
        return null;
      }
    },
    async getUserName(userId) {
      try {
        // GET /v2/bot/profile/{userId}：對方要加了 bot 好友。
        const profile = await client.getProfile(userId);
        return profile.displayName || null;
      } catch (error) {
        console.error('取得使用者名稱失敗', error);
        return null;
      }
    },
    async getGroupMemberCount(groupId) {
      try {
        // GET /v2/bot/group/{groupId}/members/count：回傳的人數不含官方帳號自己。
        const { count } = await client.getGroupMemberCount(groupId);
        return typeof count === 'number' ? count : null;
      } catch (error) {
        console.error('取得群組人數失敗', error);
        return null;
      }
    },
    async leave(kind, id) {
      if (kind === 'group') await client.leaveGroup(id);
      else await client.leaveRoom(id);
    },
    async reply(replyToken, messages) {
      if (messages.length === 0) return;
      await client.replyMessage({ replyToken, messages: toLineMessages(messages.slice(0, 5)) });
    },
  };
}
