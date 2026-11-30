/**
 * 印出每種卡片的 Flex Message JSON，貼到 LINE 的 Flex Message Simulator 預覽版面：
 * https://developers.line.biz/flex-simulator/
 *
 *   npm run preview:cards            # 列出所有卡片
 *   npm run preview:cards -- settle  # 只印一張（entry、ask、settings、settle、settled、delete、entryWithNotes）
 */
import { toLineMessages } from '../lib/reply';
import { sampleCards as cards } from './sample-cards';

const only = process.argv[2];
for (const [name, card] of Object.entries(cards)) {
  if (only && only !== name) continue;
  const [message] = toLineMessages([card]);
  if (message?.type !== 'flex') continue;
  console.log(`\n===== ${name} =====`);
  console.log(JSON.stringify(message.contents, null, 2));
}
