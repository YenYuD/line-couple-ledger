/**
 * 分攤換算：把「怎麼分」換成每個人該負擔的金額。
 * 全部是純函式，不碰資料庫、不碰 LINE。金額一律是新台幣整數元。
 */

/** { "<line_user_id>": 金額 }。只列出負擔金額大於 0 的人，合計等於該筆金額。 */
export type Shares = Record<string, number>;

/** 已經講明的分法，以「傳訊者／另一人」表示（跟 LLM 的輸出一致）。 */
export type ExplicitSplit =
  | { type: 'half' }
  | { type: 'sender_all' }
  | { type: 'other_all' }
  | { type: 'ratio'; sender_ratio: number }
  | { type: 'amounts'; sender_amount: number; other_amount: number };

export type ShareResult =
  | { ok: true; shares: Shares }
  | { ok: false; reason: 'amounts_mismatch' | 'invalid' };

function isPositiveInt(n: number): boolean {
  return Number.isInteger(n) && n > 0;
}

/** 四捨五入到整數，但剛好 .5 時捨去。用在「非付款人」身上，多出的 1 元就落在付款人。 */
function roundHalfDown(x: number): number {
  const clean = Math.round(x * 1e6) / 1e6; // 消掉 0.1 + 0.2 這類浮點誤差
  const floor = Math.floor(clean);
  return clean - floor > 0.5 ? floor + 1 : floor;
}

/** 兩人分一筆錢：先定出非付款人的金額，剩下的都算付款人的。 */
function twoWay(amount: number, payerId: string, nonPayerId: string, nonPayerShare: number): Shares {
  const shares: Shares = {};
  const payerShare = amount - nonPayerShare;
  if (payerShare > 0) shares[payerId] = payerShare;
  if (nonPayerShare > 0) shares[nonPayerId] = nonPayerShare;
  return shares;
}

/** 對半。奇數金額時多出的 1 元算付款人的。 */
export function halfShares(amount: number, payerId: string, nonPayerId: string): Shares {
  return twoWay(amount, payerId, nonPayerId, Math.floor(amount / 2));
}

/** 一個人全額負擔（請客、純代墊、還款的收款人）。 */
export function allShares(userId: string, amount: number): Shares {
  return { [userId]: amount };
}

/**
 * 依分法算出每個人的負擔金額。
 * senderId／otherId 是「講這個分法的那則訊息」的傳訊者與另一人；付款人可以是其中任何一位。
 */
export function computeShares(args: {
  amount: number;
  payerId: string;
  senderId: string;
  otherId: string;
  split: ExplicitSplit;
}): ShareResult {
  const { amount, payerId, senderId, otherId, split } = args;
  if (!isPositiveInt(amount) || senderId === otherId) return { ok: false, reason: 'invalid' };
  if (payerId !== senderId && payerId !== otherId) return { ok: false, reason: 'invalid' };
  const nonPayerId = payerId === senderId ? otherId : senderId;

  switch (split.type) {
    case 'half':
      return { ok: true, shares: halfShares(amount, payerId, nonPayerId) };
    case 'sender_all':
      return { ok: true, shares: allShares(senderId, amount) };
    case 'other_all':
      return { ok: true, shares: allShares(otherId, amount) };
    case 'ratio': {
      const ratio = split.sender_ratio;
      if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1) return { ok: false, reason: 'invalid' };
      const nonPayerRatio = nonPayerId === senderId ? ratio : 1 - ratio;
      const nonPayerShare = roundHalfDown(amount * nonPayerRatio);
      return { ok: true, shares: twoWay(amount, payerId, nonPayerId, nonPayerShare) };
    }
    case 'amounts': {
      const { sender_amount: s, other_amount: o } = split;
      if (!Number.isInteger(s) || !Number.isInteger(o) || s < 0 || o < 0) {
        return { ok: false, reason: 'invalid' };
      }
      if (s + o !== amount) return { ok: false, reason: 'amounts_mismatch' };
      const nonPayerShare = nonPayerId === senderId ? s : o;
      return { ok: true, shares: twoWay(amount, payerId, nonPayerId, nonPayerShare) };
    }
  }
}

function sameShares(a: Shares, b: Shares): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) if ((a[key] ?? 0) !== (b[key] ?? 0)) return false;
  return true;
}

/**
 * 修改金額時，依原本的分法重算分攤。
 * 資料庫只存金額不存分法，所以從舊的分攤反推：
 * 一人全額 → 仍是那個人全額；跟對半的結果一樣 → 用新金額重新對半；其他 → 維持原比例。
 */
export function rescaleShares(args: {
  oldAmount: number;
  newAmount: number;
  shares: Shares;
  payerId: string;
  nonPayerId: string;
}): Shares {
  const { oldAmount, newAmount, shares, payerId, nonPayerId } = args;
  const holders = Object.entries(shares).filter(([, value]) => value > 0);
  if (holders.length === 1 && holders[0]) return allShares(holders[0][0], newAmount);
  if (sameShares(shares, halfShares(oldAmount, payerId, nonPayerId))) {
    return halfShares(newAmount, payerId, nonPayerId);
  }
  const nonPayerShare = roundHalfDown((newAmount * (shares[nonPayerId] ?? 0)) / oldAmount);
  return twoWay(newAmount, payerId, nonPayerId, nonPayerShare);
}
