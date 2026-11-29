import type { Db } from './db';
import type { LineApi, LineEvent } from './line';
import { text, type OutMessage } from './reply';

export type HandlerDeps = {
  db: Db;
  line: LineApi;
  now: () => Date;
};

/** M0：群組裡的文字訊息原文回覆。 */
export async function handleEvent(event: LineEvent, _deps: HandlerDeps): Promise<OutMessage[]> {
  if (event.type === 'message' && event.message?.type === 'text' && event.message.text) {
    return [text(event.message.text)];
  }
  return [];
}
