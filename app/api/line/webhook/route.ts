import { getDb } from '@/lib/db';
import { createLineApi } from '@/lib/line';
import { createParser } from '@/lib/parse';
import { processWebhook, type WebhookDeps } from '@/lib/webhook';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// reply token 約一分鐘內有效，LLM 逾時設 10 秒；整支函式給 30 秒已經很寬。
export const maxDuration = 30;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`缺少環境變數 ${name}`);
  return value;
}

let cached: WebhookDeps | undefined;

/** 第一次收到請求時才讀環境變數並建立各個 client，之後同一個 instance 重複使用。 */
function getDeps(): WebhookDeps {
  cached ??= {
    channelSecret: requireEnv('LINE_CHANNEL_SECRET'),
    db: getDb(),
    line: createLineApi(requireEnv('LINE_CHANNEL_ACCESS_TOKEN')),
    parser: createParser(requireEnv('OPENAI_API_KEY')),
    now: () => new Date(),
  };
  return cached;
}

export async function POST(request: Request): Promise<Response> {
  const rawBody = await request.text();
  const signature = request.headers.get('x-line-signature');
  // LINE 是用正式網域打這支 webhook，所以圓餅圖圖片的網址跟著這個請求的網域走。
  const { status } = await processWebhook(rawBody, signature, { ...getDeps(), baseUrl: new URL(request.url).origin });
  return new Response(null, { status });
}
