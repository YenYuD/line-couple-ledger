/**
 * 圓餅圖用的純函式：把金額換成比例、把比例畫成扇形。不碰資料庫，也不碰 LINE。
 * 圖片網址裡只放比例（千分比），不放金額、分類名稱或任何人的 id；名稱與金額顯示在卡片的圖例上。
 */

/** 第 n 個分類的顏色。分類最多七種。 */
export const PIE_COLORS = ['#2B3467', '#E5574A', '#F9C846', '#1E6B57', '#7C8BD9', '#F2A65A', '#9AA3B2'] as const;
export const PIE_MAX_PARTS = PIE_COLORS.length;

export const pieColor = (index: number): string => PIE_COLORS[index % PIE_COLORS.length] ?? PIE_COLORS[0];

/**
 * 金額 → 千分比，加起來剛好 1000（餘數依小數部分大的先補）。
 * 超過七項時，第七項之後的併進第七項。全部是 0 時回空陣列。
 */
export function pieParts(amounts: number[]): number[] {
  const positive = amounts.filter((amount) => amount > 0);
  const merged = positive.slice(0, PIE_MAX_PARTS);
  const rest = positive.slice(PIE_MAX_PARTS).reduce((sum, amount) => sum + amount, 0);
  if (rest > 0) merged[PIE_MAX_PARTS - 1] = (merged[PIE_MAX_PARTS - 1] ?? 0) + rest;
  const total = merged.reduce((sum, amount) => sum + amount, 0);
  if (total === 0) return [];
  const exact = merged.map((amount) => (amount / total) * 1000);
  const parts = exact.map(Math.floor);
  let missing = 1000 - parts.reduce((sum, part) => sum + part, 0);
  const order = exact.map((value, index) => ({ index, fraction: value - Math.floor(value) })).sort((a, b) => b.fraction - a.fraction);
  for (const { index } of order) {
    if (missing <= 0) break;
    parts[index] = (parts[index] ?? 0) + 1;
    missing -= 1;
  }
  return parts;
}

/** 圓餅圖圖片的網址。沒有東西可以畫時回 null。 */
export function pieUrl(baseUrl: string, amounts: number[]): string | null {
  const parts = pieParts(amounts);
  return parts.length > 0 ? `${baseUrl}/api/pie?p=${parts.join(',')}` : null;
}

/** 讀回網址上的比例。格式不對（不是 1～7 個非負整數、加起來不是 1000）回 null。 */
export function parsePieParts(query: string | null): number[] | null {
  if (!query || !/^\d{1,4}(,\d{1,4}){0,6}$/.test(query)) return null;
  const parts = query.split(',').map(Number);
  return parts.reduce((sum, part) => sum + part, 0) === 1000 ? parts : null;
}

export type PieSlice = { color: string; d: string };

/**
 * 每一塊扇形的 SVG path，從 12 點鐘方向順時針畫。0 的那一塊不畫。
 * 只有一塊（100%）時畫成兩個半圓：SVG 的弧線畫不出完整的一圈。
 */
export function pieSlices(parts: number[], cx: number, cy: number, r: number): PieSlice[] {
  const point = (fraction: number) => {
    const angle = fraction * 2 * Math.PI - Math.PI / 2;
    return `${(cx + r * Math.cos(angle)).toFixed(2)} ${(cy + r * Math.sin(angle)).toFixed(2)}`;
  };
  const slices: PieSlice[] = [];
  let start = 0;
  parts.forEach((part, index) => {
    if (part <= 0) return;
    const end = start + part / 1000;
    const color = pieColor(index);
    if (part >= 1000) {
      slices.push({ color, d: `M ${point(0)} A ${r} ${r} 0 1 1 ${point(0.5)} A ${r} ${r} 0 1 1 ${point(0)} Z` });
    } else {
      const large = end - start > 0.5 ? 1 : 0;
      slices.push({ color, d: `M ${cx} ${cy} L ${point(start)} A ${r} ${r} 0 ${large} 1 ${point(end)} Z` });
    }
    start = end;
  });
  return slices;
}
