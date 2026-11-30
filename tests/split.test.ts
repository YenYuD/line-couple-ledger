import { describe, expect, it } from 'vitest';
import { allShares, computeShares, halfShares, rescaleShares, type ExplicitSplit } from '@/lib/split';

const A = 'A';
const B = 'B';

/** A 傳訊息；payer 預設也是 A。 */
function shares(amount: number, split: ExplicitSplit, payerId = A) {
  return computeShares({ amount, payerId, senderId: A, otherId: B, split });
}

function total(result: ReturnType<typeof shares>): number {
  if (!result.ok) throw new Error('expected ok');
  return Object.values(result.shares).reduce((sum, n) => sum + n, 0);
}

describe('分攤換算：規格書的範例表', () => {
  it('晚餐 480，A 付，對半 → A 240、B 240', () => {
    expect(shares(480, { type: 'half' })).toEqual({ ok: true, shares: { A: 240, B: 240 } });
  });
  it('電影 600，A 請客 → A 600', () => {
    expect(shares(600, { type: 'sender_all' })).toEqual({ ok: true, shares: { A: 600 } });
  });
  it('幫 B 買耳機 1200，A 付 → B 1200', () => {
    expect(shares(1200, { type: 'other_all' })).toEqual({ ok: true, shares: { B: 1200 } });
  });
  it('房租 20000，A 付，B 出七成 → A 6000、B 14000', () => {
    expect(shares(20000, { type: 'ratio', sender_ratio: 0.3 })).toEqual({
      ok: true,
      shares: { A: 6000, B: 14000 },
    });
  });
  it('午餐 480，我 280 他 200', () => {
    expect(shares(480, { type: 'amounts', sender_amount: 280, other_amount: 200 })).toEqual({
      ok: true,
      shares: { A: 280, B: 200 },
    });
  });
});

describe('對半', () => {
  it('奇數金額時多出的 1 元算付款人的', () => {
    expect(halfShares(481, A, B)).toEqual({ A: 241, B: 240 });
    expect(halfShares(481, B, A)).toEqual({ B: 241, A: 240 });
  });
  it('付款人是另一人時，多出的 1 元仍然算付款人', () => {
    expect(shares(99, { type: 'half' }, B)).toEqual({ ok: true, shares: { B: 50, A: 49 } });
  });
  it('1 元對半：全部算付款人', () => {
    expect(halfShares(1, A, B)).toEqual({ A: 1 });
  });
});

describe('請客與代墊', () => {
  it('另一人付錢、傳訊者全額負擔', () => {
    expect(shares(300, { type: 'sender_all' }, B)).toEqual({ ok: true, shares: { A: 300 } });
  });
  it('allShares 只有一個鍵', () => {
    expect(allShares(B, 2000)).toEqual({ B: 2000 });
  });
});

describe('按比例', () => {
  it('四捨五入到整數，合計一定等於總額', () => {
    for (const amount of [1, 7, 99, 100, 101, 333, 1350, 9999, 20000]) {
      for (const ratio of [0, 0.1, 0.3, 1 / 3, 0.5, 0.6, 0.7, 0.99, 1]) {
        for (const payerId of [A, B]) {
          const result = shares(amount, { type: 'ratio', sender_ratio: ratio }, payerId);
          expect(result.ok).toBe(true);
          expect(total(result)).toBe(amount);
        }
      }
    }
  });
  it('一般情況四捨五入：100 元我出三分之一 → 33／67', () => {
    expect(shares(100, { type: 'ratio', sender_ratio: 1 / 3 })).toEqual({ ok: true, shares: { A: 33, B: 67 } });
  });
  it('剛好差 0.5 元時，那 1 元算付款人的', () => {
    // 5 元各半 = 2.5／2.5
    expect(shares(5, { type: 'ratio', sender_ratio: 0.5 }, A)).toEqual({ ok: true, shares: { A: 3, B: 2 } });
    expect(shares(5, { type: 'ratio', sender_ratio: 0.5 }, B)).toEqual({ ok: true, shares: { B: 3, A: 2 } });
  });
  it('浮點誤差不影響結果：1350 元我出六成 → 810／540', () => {
    expect(shares(1350, { type: 'ratio', sender_ratio: 0.6 })).toEqual({ ok: true, shares: { A: 810, B: 540 } });
  });
  it('比例是 0 或 1 時只剩一個人負擔', () => {
    expect(shares(500, { type: 'ratio', sender_ratio: 1 })).toEqual({ ok: true, shares: { A: 500 } });
    expect(shares(500, { type: 'ratio', sender_ratio: 0 })).toEqual({ ok: true, shares: { B: 500 } });
  });
  it('比例超出 0 到 1 視為無效', () => {
    expect(shares(500, { type: 'ratio', sender_ratio: 1.2 })).toEqual({ ok: false, reason: 'invalid' });
    expect(shares(500, { type: 'ratio', sender_ratio: -0.1 })).toEqual({ ok: false, reason: 'invalid' });
    expect(shares(500, { type: 'ratio', sender_ratio: Number.NaN })).toEqual({ ok: false, reason: 'invalid' });
  });
});

describe('指定金額', () => {
  it('加起來不等於總額時回報 amounts_mismatch', () => {
    expect(shares(480, { type: 'amounts', sender_amount: 300, other_amount: 200 })).toEqual({
      ok: false,
      reason: 'amounts_mismatch',
    });
  });
  it('「我／他」跟著講分法的人走，不是跟著付款人', () => {
    // B 付的 480；A 說「我 300 他 180」→ A 300、B 180
    expect(shares(480, { type: 'amounts', sender_amount: 300, other_amount: 180 }, B)).toEqual({
      ok: true,
      shares: { A: 300, B: 180 },
    });
  });
  it('負數或小數視為無效', () => {
    expect(shares(480, { type: 'amounts', sender_amount: -20, other_amount: 500 })).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(shares(480, { type: 'amounts', sender_amount: 240.5, other_amount: 239.5 })).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });
  it('其中一人是 0 時只留一個鍵', () => {
    expect(shares(480, { type: 'amounts', sender_amount: 0, other_amount: 480 })).toEqual({
      ok: true,
      shares: { B: 480 },
    });
  });
});

describe('無效的輸入', () => {
  it('金額不是正整數', () => {
    expect(shares(0, { type: 'half' })).toEqual({ ok: false, reason: 'invalid' });
    expect(shares(-5, { type: 'half' })).toEqual({ ok: false, reason: 'invalid' });
    expect(shares(10.5, { type: 'half' })).toEqual({ ok: false, reason: 'invalid' });
  });
  it('付款人不是這兩個人', () => {
    expect(shares(100, { type: 'half' }, 'C')).toEqual({ ok: false, reason: 'invalid' });
  });
});

describe('修改金額時依原分法重算', () => {
  const rescale = (oldAmount: number, newAmount: number, old: Record<string, number>) =>
    rescaleShares({ oldAmount, newAmount, shares: old, payerId: A, nonPayerId: B });

  it('對半 480 → 520：各 260', () => {
    expect(rescale(480, 520, { A: 240, B: 240 })).toEqual({ A: 260, B: 260 });
  });
  it('奇數對半 481 → 520：重新對半，不是照 241:240 的比例', () => {
    expect(rescale(481, 520, { A: 241, B: 240 })).toEqual({ A: 260, B: 260 });
  });
  it('對半 480 → 481：多出的 1 元算付款人', () => {
    expect(rescale(480, 481, { A: 240, B: 240 })).toEqual({ A: 241, B: 240 });
  });
  it('一人全額：仍是那個人全額', () => {
    expect(rescale(1200, 1500, { B: 1200 })).toEqual({ B: 1500 });
    expect(rescale(600, 650, { A: 600 })).toEqual({ A: 650 });
  });
  it('其他分法維持原比例：三七分 20000 → 25000', () => {
    expect(rescale(20000, 25000, { A: 6000, B: 14000 })).toEqual({ A: 7500, B: 17500 });
  });
  it('重算後合計一定等於新金額', () => {
    for (const next of [1, 2, 99, 100, 777, 12345]) {
      const result = rescale(480, next, { A: 280, B: 200 });
      expect(Object.values(result).reduce((sum, n) => sum + n, 0)).toBe(next);
    }
  });
});
