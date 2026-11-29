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

function buildDeps(): WebhookDeps {
  return {
    channelSecret: requireEnv('LINE_CHANNEL_SECRET'),
    db: getDb(),
    line: createLineApi(requireEnv('LINE_CHANNEL_ACCESS_TOKEN')),
    parser: createParser(requireEnv('OPENAI_API_KEY')),
    now: () => new Date(),
  };
}

export async function POST(request: Request): Promise<Response> {
  const rawBody = await request.text();
  const signature = request.headers.get('x-line-signature');
  const { status } = await processWebhook(rawBody, signature, buildDeps());
  return new Response(null, { status });
}
