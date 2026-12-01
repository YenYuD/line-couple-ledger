import { describe, expect, it } from 'vitest';
import { parsePieParts, PIE_COLORS, pieParts, pieSlices, pieUrl } from '@/lib/pie';

describe('圓餅圖的比例', () => {
  it('千分比加起來一定是 1000', () => {
    expect(pieParts([1, 1, 1])).toEqual([334, 333, 333]);
    expect(pieParts([3400, 1700, 1100, 600])).toEqual([500, 250, 162, 88]);
    for (const amounts of [[7, 11, 13], [1, 999999], [33, 33, 33, 1]]) {
      expect(pieParts(amounts).reduce((sum, part) => sum + part, 0)).toBe(1000);
    }
  });

  it('只有一項是 1000；0 的項目拿掉；全部是 0 回空的', () => {
    expect(pieParts([480])).toEqual([1000]);
    expect(pieParts([100, 0, 100])).toEqual([500, 500]);
    expect(pieParts([0, 0])).toEqual([]);
    expect(pieParts([])).toEqual([]);
  });

  it('超過七項時，後面的併進第七項', () => {
    const parts = pieParts([10, 10, 10, 10, 10, 10, 10, 10, 20]);
    expect(parts).toHaveLength(PIE_COLORS.length);
    expect(parts[6]).toBe(400);
  });
});

describe('圓餅圖的網址', () => {
  it('只帶比例，不帶金額', () => {
    expect(pieUrl('https://example.com', [3400, 1700, 1100, 600])).toBe('https://example.com/api/pie?p=500,250,162,88');
    expect(pieUrl('https://example.com', [0])).toBeNull();
  });

  it('讀回比例；格式不對回 null', () => {
    expect(parsePieParts('500,250,162,88')).toEqual([500, 250, 162, 88]);
    expect(parsePieParts('1000')).toEqual([1000]);
    for (const bad of [null, '', '1,2', '500,500,1', 'abc', '500;500', '-1,1001', '125,125,125,125,125,125,125,125', '1000,']) {
      expect(parsePieParts(bad)).toBeNull();
    }
  });
});

describe('扇形', () => {
  it('每個不是 0 的比例一塊，顏色照順序', () => {
    const slices = pieSlices([500, 0, 500], 100, 100, 90);
    expect(slices.map((slice) => slice.color)).toEqual([PIE_COLORS[0], PIE_COLORS[2]]);
    // 第一塊從 12 點鐘畫到 6 點鐘。
    expect(slices[0]?.d).toBe('M 100 100 L 100.00 10.00 A 90 90 0 0 1 100.00 190.00 Z');
  });

  it('超過一半的那塊用大弧；100% 畫成完整的圓', () => {
    expect(pieSlices([750, 250], 100, 100, 90)[0]?.d).toContain('A 90 90 0 1 1');
    const full = pieSlices([1000], 100, 100, 90);
    expect(full).toHaveLength(1);
    expect(full[0]?.d.match(/A /g)).toHaveLength(2);
  });
});
