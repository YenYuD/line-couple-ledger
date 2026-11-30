import { describe, expect, it } from 'vitest';
import { computeNets, summarizeBalance, summarizeShared, type BalanceEntry } from '@/lib/balance';

const A = 'A';
const B = 'B';

function entry(payerId: string, amount: number, shares: Record<string, number> | null, status: BalanceEntry['status'] = 'confirmed'): BalanceEntry {
  return { status, payerId, amount, shares };
}

const balance = (entries: BalanceEntry[]) => summarizeBalance(computeNets(entries), [A, B]);

describe('差額計算', () => {
  it('沒有記錄時是結清', () => {
    expect(balance([])).toEqual({ settled: true });
  });

  it('A 付 480 對半 → A 多付 240', () => {
    expect(balance([entry(A, 480, { A: 240, B: 240 })])).toEqual({
      settled: false,
      aheadId: A,
      behindId: B,
      amount: 240,
    });
  });

  it('請客不產生差額', () => {
    expect(balance([entry(A, 600, { A: 600 })])).toEqual({ settled: true });
  });

  it('純代墊：A 幫 B 付 1200 → A 多付 1200', () => {
    expect(balance([entry(A, 1200, { B: 1200 })])).toMatchObject({ aheadId: A, amount: 1200 });
  });

  it('規格書的範例表全部加總', () => {
    const entries = [
      entry(A, 480, { A: 240, B: 240 }), // A +240
      entry(A, 600, { A: 600 }), // 0
      entry(A, 1200, { B: 1200 }), // A +1200
      entry(A, 20000, { A: 6000, B: 14000 }), // A +14000
    ];
    expect(computeNets(entries)).toEqual({ A: 15440, B: -15440 });
    expect(balance(entries)).toEqual({ settled: false, aheadId: A, behindId: B, amount: 15440 });
  });

  it('兩人的淨額一正一負、絕對值相同', () => {
    const nets = computeNets([
      entry(A, 481, { A: 241, B: 240 }),
      entry(B, 99, { B: 50, A: 49 }),
      entry(B, 1350, { A: 810, B: 540 }),
      entry(A, 2000, { B: 2000 }),
    ]);
    expect((nets.A ?? 0) + (nets.B ?? 0)).toBe(0);
  });

  it('還款用同一條公式：B 還 A 1000 之後差額減少', () => {
    const entries = [
      entry(A, 2480, { A: 1240, B: 1240 }), // A 多付 1240
      entry(B, 1000, { A: 1000 }), // B 還款 1000 給 A
    ];
    expect(balance(entries)).toMatchObject({ aheadId: A, behindId: B, amount: 240 });
  });

  it('還超過時方向反過來（規格書：還款 2000 之後對方多付 760）', () => {
    const entries = [
      entry(B, 2480, { A: 1240, B: 1240 }), // B 多付 1240
      entry(A, 2000, { B: 2000 }), // A 還款 2000
    ];
    expect(balance(entries)).toEqual({ settled: false, aheadId: A, behindId: B, amount: 760 });
  });

  it('剛好還清就是結清', () => {
    expect(balance([entry(A, 480, { A: 240, B: 240 }), entry(B, 240, { A: 240 })])).toEqual({ settled: true });
  });

  it('待確認與已刪除的記錄不計入', () => {
    const entries = [
      entry(A, 480, { A: 240, B: 240 }),
      entry(A, 9999, null, 'pending'),
      entry(B, 5000, { A: 2500, B: 2500 }, 'deleted'),
    ];
    expect(balance(entries)).toMatchObject({ aheadId: A, amount: 240 });
  });

  it('B 多付時 ahead 是 B', () => {
    expect(balance([entry(B, 300, { A: 300 })])).toEqual({ settled: false, aheadId: B, behindId: A, amount: 300 });
  });
});

describe('共同支出摘要（結算卡的比例條）', () => {
  it('沒有記錄時都是 0', () => {
    expect(summarizeShared([])).toEqual({ total: 0, count: 0, paid: {} });
  });

  it('加總每個人付的共同支出', () => {
    expect(
      summarizeShared([
        entry(A, 480, { A: 240, B: 240 }),
        entry(B, 65, { A: 33, B: 32 }),
        entry(A, 1200, { B: 1200 }), // 幫對方買：是 A 付的
      ]),
    ).toEqual({ total: 1745, count: 3, paid: { A: 1680, B: 65 } });
  });

  it('不算個人花費、還款、待確認與已刪除的記錄', () => {
    expect(
      summarizeShared([
        entry(A, 120, { A: 120 }), // 自己付、算自己的
        { ...entry(B, 500, { A: 500 }), kind: 'repayment' },
        entry(A, 300, null, 'pending'),
        entry(A, 300, { A: 150, B: 150 }, 'deleted'),
        entry(B, 200, { A: 100, B: 100 }),
      ]),
    ).toEqual({ total: 200, count: 1, paid: { B: 200 } });
  });
});
