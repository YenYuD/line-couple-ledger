/**
 * 請 LINE 檢查每種卡片的格式是否合法。只做檢查，不會送出任何訊息。
 * 需要 LINE_CHANNEL_ACCESS_TOKEN；會連到真的 LINE，所以不在 `npm test` 裡。
 *
 *   npm run validate:cards
 */
import { messagingApi } from '@line/bot-sdk';
import { toLineMessages } from '../lib/reply';
import { sampleCards } from './sample-cards';

async function main() {
  const channelAccessToken = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  if (!channelAccessToken) {
    console.error('缺少 LINE_CHANNEL_ACCESS_TOKEN');
    process.exit(2);
  }
  const client = new messagingApi.MessagingApiClient({ channelAccessToken });
  let failed = 0;
  for (const [name, card] of Object.entries(sampleCards)) {
    try {
      await client.validateReply({ messages: toLineMessages([card]) });
      console.log(`✓ ${name}`);
    } catch (error) {
      failed += 1;
      const body = (error as { body?: string }).body;
      console.log(`✗ ${name}\n    ${body ?? (error instanceof Error ? error.message : String(error))}`);
    }
  }
  process.exit(failed > 0 ? 1 : 0);
}

void main();
