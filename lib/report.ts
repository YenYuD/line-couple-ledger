/**
 * 月報：某個月花了多少、每週多少、各分類多少。純函式，不碰資料庫。
 * 只算已確認的支出；還款、待確認、已刪除都不算。
 */
import type { Shares } from './split';

export type ReportEntry = {
  kind: 'expense' | 'repayment';
  status: 'pending' | 'confirmed' | 'deleted';
  payerId: string;
  amount: number;
  category: string | null;
  shares: Shares | null;
  occurredOn: string; // YYYY-MM-DD
};

export type MonthReport = {
  /** YYYY-MM */
  month: string;
  total: number;
  count: number;
  /** 第 1～4 週：1–7 日、8–14 日、15–21 日、22 日到月底。 */
  weeks: [number, number, number, number];
  /** 金額大的在前；同額時照名稱排，結果才固定。 */
  categories: { name: string; amount: number }[];
};

/**
 * sharedOnly：兩人帳本用。付款人自己全額負擔的個人花費不算（跟結算卡的比例條一致）。
 */
export function monthReport(entries: ReportEntry[], month: string, options: { sharedOnly?: boolean } = {}): MonthReport {
  const weeks: MonthReport['weeks'] = [0, 0, 0, 0];
  const byCategory = new Map<string, number>();
  let total = 0;
  let count = 0;
  for (const entry of entries) {
    if (entry.kind !== 'expense' || entry.status !== 'confirmed') continue;
    if (!entry.occurredOn.startsWith(`${month}-`)) continue;
    if (options.sharedOnly && (entry.shares?.[entry.payerId] ?? 0) === entry.amount) continue;
    const day = Number(entry.occurredOn.slice(8, 10));
    const week = Math.min(3, Math.floor((day - 1) / 7)) as 0 | 1 | 2 | 3;
    weeks[week] += entry.amount;
    const name = entry.category ?? '其他';
    byCategory.set(name, (byCategory.get(name) ?? 0) + entry.amount);
    total += entry.amount;
    count += 1;
  }
  const categories = [...byCategory.entries()]
    .map(([name, amount]) => ({ name, amount }))
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, 'zh-Hant'));
  return { month, total, count, weeks, categories };
}

/** 一句話的觀察：「餐飲佔 49%，第 4 週花最多」。沒有記錄時是空字串。 */
export function reportInsight(report: MonthReport): string {
  const top = report.categories[0];
  if (!top || report.total === 0) return '';
  const parts = [`${top.name}佔 ${Math.round((top.amount / report.total) * 100)}%`];
  const max = Math.max(...report.weeks);
  const busiest = report.weeks.indexOf(max);
  // 只有一週有花費時，「花最多」沒有意義。
  if (report.weeks.filter((amount) => amount > 0).length > 1) parts.push(`第 ${busiest + 1} 週花最多`);
  return parts.join('，');
}

/** 「2026-11」→ 11 */
export function monthNumber(month: string): number {
  return Number(month.slice(5, 7));
}
