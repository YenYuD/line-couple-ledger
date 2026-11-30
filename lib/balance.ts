/**
 * 差額計算。純函式，不碰資料庫。
 * 支出與還款用同一條公式：付款人的淨額加上 amount，shares 裡每個人的淨額減去他的分攤。
 */
import type { Shares } from './split';

export type BalanceEntry = {
  /** 沒填視為支出。 */
  kind?: 'expense' | 'repayment';
  status: 'pending' | 'confirmed' | 'deleted';
  payerId: string;
  amount: number;
  shares: Shares | null;
};

/** 每個人的淨額。正數代表多付，負數代表少付。只算 confirmed 的記錄。 */
export function computeNets(entries: BalanceEntry[]): Record<string, number> {
  const nets: Record<string, number> = {};
  for (const entry of entries) {
    if (entry.status !== 'confirmed' || !entry.shares) continue;
    nets[entry.payerId] = (nets[entry.payerId] ?? 0) + entry.amount;
    for (const [userId, share] of Object.entries(entry.shares)) {
      nets[userId] = (nets[userId] ?? 0) - share;
    }
  }
  return nets;
}

export type Balance =
  | { settled: true }
  | { settled: false; aheadId: string; behindId: string; amount: number };

/** 兩人帳本的差額：誰多付、多付多少。behind 轉 amount 給 ahead 就結清。 */
export function summarizeBalance(nets: Record<string, number>, memberIds: [string, string]): Balance {
  const [a, b] = memberIds;
  const netA = nets[a] ?? 0;
  if (netA === 0) return { settled: true };
  return netA > 0
    ? { settled: false, aheadId: a, behindId: b, amount: netA }
    : { settled: false, aheadId: b, behindId: a, amount: -netA };
}

export type SharedSummary = { total: number; count: number; paid: Record<string, number> };

/**
 * 共同支出的摘要：總額、筆數、每個人各付了多少。給結算卡的比例條用，不影響差額。
 * 只算已確認的支出；還款不算，付款人自己全額負擔的個人花費也不算。
 */
export function summarizeShared(entries: BalanceEntry[]): SharedSummary {
  const summary: SharedSummary = { total: 0, count: 0, paid: {} };
  for (const entry of entries) {
    if (entry.status !== 'confirmed' || !entry.shares || (entry.kind ?? 'expense') !== 'expense') continue;
    if ((entry.shares[entry.payerId] ?? 0) === entry.amount) continue;
    summary.total += entry.amount;
    summary.count += 1;
    summary.paid[entry.payerId] = (summary.paid[entry.payerId] ?? 0) + entry.amount;
  }
  return summary;
}
