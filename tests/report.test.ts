import { describe, expect, it } from 'vitest';
import { monthReport, reportInsight, type ReportEntry } from '@/lib/report';

const A = 'A';
const B = 'B';

function expense(day: string, amount: number, category: string | null, rest: Partial<ReportEntry> = {}): ReportEntry {
  return {
    kind: 'expense',
    status: 'confirmed',
    payerId: A,
    amount,
    category,
    shares: { [A]: amount / 2, [B]: amount / 2 },
    occurredOn: day,
    ...rest,
  };
}

describe('月報', () => {
  it('沒有記錄時全部是 0', () => {
    expect(monthReport([], '2026-11')).toEqual({ month: '2026-11', total: 0, count: 0, spent: {}, shared: 0, weeks: [0, 0, 0, 0], categories: [] });
    expect(reportInsight(monthReport([], '2026-11'))).toBe('');
  });

  it('每週的切法：1–7、8–14、15–21、22 到月底', () => {
    const report = monthReport(
      [
        expense('2026-11-01', 100, '餐飲'),
        expense('2026-11-07', 10, '餐飲'),
        expense('2026-11-08', 200, '餐飲'),
        expense('2026-11-14', 20, '餐飲'),
        expense('2026-11-15', 300, '餐飲'),
        expense('2026-11-21', 30, '餐飲'),
        expense('2026-11-22', 400, '餐飲'),
        expense('2026-11-30', 40, '餐飲'),
      ],
      '2026-11',
    );
    expect(report.weeks).toEqual([110, 220, 330, 440]);
    expect(report.total).toBe(1100);
    expect(report.count).toBe(8);
  });

  it('31 日算在第 4 週', () => {
    expect(monthReport([expense('2026-10-31', 500, '旅遊')], '2026-10').weeks).toEqual([0, 0, 0, 500]);
  });

  it('只算指定的那個月', () => {
    const entries = [expense('2026-10-31', 999, '餐飲'), expense('2026-11-01', 100, '餐飲'), expense('2026-12-01', 999, '餐飲')];
    expect(monthReport(entries, '2026-11').total).toBe(100);
    expect(monthReport(entries, '2026-10').total).toBe(999);
  });

  it('分類加總後由大到小；沒有分類的算「其他」', () => {
    const report = monthReport(
      [
        expense('2026-11-02', 150, '交通'),
        expense('2026-11-03', 480, '餐飲'),
        expense('2026-11-04', 65, '餐飲'),
        expense('2026-11-05', 300, null),
      ],
      '2026-11',
    );
    expect(report.categories).toEqual([
      { name: '餐飲', amount: 545 },
      { name: '其他', amount: 300 },
      { name: '交通', amount: 150 },
    ]);
  });

  it('還款、待確認、已刪除都不算', () => {
    const report = monthReport(
      [
        expense('2026-11-02', 100, '餐飲'),
        expense('2026-11-02', 200, '餐飲', { kind: 'repayment' }),
        expense('2026-11-02', 300, '餐飲', { status: 'pending', shares: null }),
        expense('2026-11-02', 400, '餐飲', { status: 'deleted' }),
      ],
      '2026-11',
    );
    expect(report).toMatchObject({ total: 100, count: 1 });
  });

  it('每個人花了多少＝自己的花費＋共同開銷裡自己分攤的；共同開銷不含付款人自己全額負擔的', () => {
    const entries = [
      expense('2026-11-02', 480, '餐飲'), // 對半：各 240
      expense('2026-11-03', 120, '餐飲', { shares: { [A]: 120 } }), // A 的個人花費
      expense('2026-11-04', 1200, '日用品', { shares: { [B]: 1200 } }), // A 幫 B 買：算共同帳
      expense('2026-11-05', 300, '交通', { payerId: B, shares: { [A]: 200, [B]: 100 } }),
    ];
    const report = monthReport(entries, '2026-11');
    expect(report).toMatchObject({ total: 2100, count: 4, shared: 1980, spent: { [A]: 560, [B]: 1540 } });
    expect((report.spent[A] ?? 0) + (report.spent[B] ?? 0)).toBe(report.total);
    expect(report.categories).toEqual([
      { name: '日用品', amount: 1200 },
      { name: '餐飲', amount: 600 },
      { name: '交通', amount: 300 },
    ]);
  });

  it('個人帳本：全部都是自己花的，沒有共同開銷', () => {
    const entries = [expense('2026-11-03', 120, '餐飲', { shares: { [A]: 120 } })];
    expect(monthReport(entries, '2026-11')).toMatchObject({ total: 120, shared: 0, spent: { [A]: 120 } });
  });
});

describe('月報的一句話觀察', () => {
  it('最大的分類佔多少、哪一週花最多', () => {
    const report = monthReport(
      [expense('2026-11-02', 600, '餐飲'), expense('2026-11-25', 300, '交通'), expense('2026-11-26', 320, '餐飲')],
      '2026-11',
    );
    expect(reportInsight(report)).toBe('餐飲佔 75%，第 4 週花最多');
  });

  it('只有一週有花費時不講哪一週最多', () => {
    expect(reportInsight(monthReport([expense('2026-11-02', 600, '餐飲')], '2026-11'))).toBe('餐飲佔 100%');
  });
});
