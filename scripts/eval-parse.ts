/**
 * 用真的模型跑一次 tests/parse.fixtures.ts，檢查 prompt 或模型有沒有退步。
 * 這支會花 API 費用，所以不在 `npm test` 裡；需要 OPENAI_API_KEY。
 *
 *   npm run eval:parse
 *
 * 嚴格比對：intent、金額、付款人（支出與還款）、分法、日期。
 * 項目名稱與分類只列出差異，不算失敗（「耳機」算日用品還是其他都說得通）。
 */
import { createParser, normalizeParsed, type Parsed } from '../lib/parse';
import { FIXTURE_OTHER_NAME, FIXTURE_SENDER_NAME, FIXTURE_TODAY, fixtures } from '../tests/parse.fixtures';

function strictDiffs(expected: Parsed, actual: Parsed): string[] {
  const diffs: string[] = [];
  const check = (field: string, a: unknown, b: unknown) => {
    if (JSON.stringify(a) !== JSON.stringify(b)) diffs.push(`${field}：期望 ${JSON.stringify(a)}，得到 ${JSON.stringify(b)}`);
  };
  check('intent', expected.intent, actual.intent);
  if (expected.intent !== actual.intent) return diffs;

  const moneyMoves = expected.intent === 'expense' || expected.intent === 'repayment';
  if (moneyMoves || expected.intent === 'edit_last') check('amount', expected.amount, actual.amount);
  if (moneyMoves) {
    check('payer', expected.payer, actual.payer);
    check('date', expected.date, actual.date);
  }
  if (expected.intent === 'delete_last') check('item', expected.item, actual.item);
  // 月報只看是哪個月。
  if (expected.intent === 'report') check('month', expected.date?.slice(0, 7) ?? null, actual.date?.slice(0, 7) ?? null);
  if (expected.intent === 'expense' || expected.intent === 'split_answer') {
    if (expected.split.type === 'ratio' && actual.split.type === 'ratio') {
      const close = Math.abs(expected.split.sender_ratio - actual.split.sender_ratio) < 1e-6;
      if (!close) check('split', expected.split, actual.split);
    } else {
      check('split', expected.split, actual.split);
    }
  }
  return diffs;
}

function softDiffs(expected: Parsed, actual: Parsed): string[] {
  if (expected.intent !== 'expense' || actual.intent !== 'expense') return [];
  const diffs: string[] = [];
  if (expected.item !== actual.item) diffs.push(`item：${expected.item} → ${actual.item}`);
  if (expected.category !== actual.category) diffs.push(`category：${expected.category} → ${actual.category}`);
  return diffs;
}

async function main() {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    console.error('缺少 OPENAI_API_KEY');
    process.exit(2);
  }
  // EVAL_EFFORT=low 可以比較開推理後的結果；預設跟正式環境一樣。
  const effort = process.env.EVAL_EFFORT as 'none' | 'low' | 'medium' | undefined;
  const parser = createParser(apiKey, { effort });
  let failed = 0;
  const latencies: number[] = [];

  for (const fixture of fixtures) {
    const started = Date.now();
    let actual: Parsed;
    try {
      const raw = await parser.parse({ text: fixture.text, today: FIXTURE_TODAY, otherName: FIXTURE_OTHER_NAME, senderName: FIXTURE_SENDER_NAME });
      actual = normalizeParsed(raw);
    } catch (error) {
      failed += 1;
      console.log(`✗ ${fixture.text}\n    呼叫失敗：${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`);
      continue;
    }
    const ms = Date.now() - started;
    latencies.push(ms);

    const strict = strictDiffs(fixture.expected, actual);
    const soft = softDiffs(fixture.expected, actual);
    if (strict.length > 0) failed += 1;
    console.log(`${strict.length > 0 ? '✗' : '✓'} ${fixture.text}  (${ms} ms)`);
    for (const diff of strict) console.log(`    ${diff}`);
    for (const diff of soft) console.log(`    （不算失敗）${diff}`);
  }

  const sorted = [...latencies].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const max = sorted.at(-1) ?? 0;
  console.log(`\n${fixtures.length - failed}／${fixtures.length} 則通過；回應時間中位數 ${median} ms，最慢 ${max} ms`);
  process.exit(failed > 0 ? 1 : 0);
}

void main();
