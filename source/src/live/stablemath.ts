// Stablecoins made on the LUMA chain: pure rules and maths (no network). Each coin has a peg (USD per unit), a first backing that must be LUMA or USD, a reserve ratio, fees, and a vault.
export type Mode = 'burn' | 'escrow';
export interface SDef { v: 1; p: number; b: 'LUMA' | 'USD'; r: number; mf: number; rf: number; m: Mode; va: string; e0: number; x?: string[] }
export const LIMITS = { ratioMin: 100, ratioMax: 300, feeMax: 5, pegMin: 0.000001, pegMax: 1e9 };
const ADDR = /^[rT][1-9A-HJ-NP-Za-km-z]{24,34}$|^L[1-9A-HJ-NP-Za-km-z]{24,40}$/;
export function validate(d: Partial<SDef> & { sym?: string }): string[] {
  const e: string[] = [], L = LIMITS;
  if (d.sym !== undefined && (['XRP', 'LUMA', 'USD', 'RLUSD'].includes(d.sym.toUpperCase()) || !/^[A-Za-z0-9]{3,20}$/.test(d.sym))) e.push('Choose another symbol: 3 to 20 letters or digits, and not a built-in coin.');
  if (d.p !== 1) e.push('Every stablecoin is pegged to exactly 1 US dollar, the same way USD is.');
  if (d.b !== 'LUMA' && d.b !== 'USD') e.push('The first backing must be LUMA or USD. Other assets can be added after it is in place.');
  if (!(d.r! >= L.ratioMin && d.r! <= L.ratioMax)) e.push(`The reserve ratio must be between ${L.ratioMin}% and ${L.ratioMax}%.`);
  for (const [k, n] of [['mint fee', d.mf], ['redeem fee', d.rf]] as const) if (!(n! >= 0 && n! <= L.feeMax)) e.push(`The ${n === undefined ? k : k} must be between 0% and ${L.feeMax}%.`);
  if (d.m !== 'burn' && d.m !== 'escrow') e.push('Choose how the backing is kept: burned or held in escrow.');
  if (d.m === 'burn' && d.b !== 'LUMA') e.push('Burn backing only works with LUMA. Use escrow for USD.');
  if (!(d.e0! > 0)) e.push('The first backing deposit must be above zero.');
  return e;
}
// how much of the backing asset is needed for `units` of the coin. px = USD price of one backing unit (LUMA price, or 1 for USD)
export const backingFor = (units: number, peg: number, ratio: number, px: number) => (px > 0 ? (units * peg * ratio) / 100 / px : NaN);
// most coins the first deposit can stand behind
export const maxUnits = (deposit: number, peg: number, ratio: number, px: number) => (peg > 0 && ratio > 0 ? (deposit * px * 100) / (peg * ratio) : 0);
export const mintQuote = (units: number, peg: number, px: number, feePct: number) => { const base = (units * peg) / px, fee = (base * feePct) / 100; return { pay: base + fee, fee, base }; };
export const redeemQuote = (units: number, peg: number, px: number, feePct: number) => { const base = (units * peg) / px, fee = (base * feePct) / 100; return { get: base - fee, fee, base }; };
// coverage = vault value / value owed. Null when nothing is outstanding.
export const coverage = (vaultBacking: number, px: number, outstanding: number, peg: number) => (outstanding > 0 ? ((vaultBacking * px) / (outstanding * peg)) * 100 : null);
export const status = (cov: number | null, ratio: number) => (cov == null ? 'idle' : cov >= ratio ? 'full' : cov >= 100 ? 'thin' : 'short');
// moving the vault toward a mix of LUMA and USD (target LUMA share in percent); values in USD
export function rebalance(lumaUsd: number, usdUsd: number, targetLumaPct: number, tolPct = 5) {
  const tot = lumaUsd + usdUsd; if (!(tot > 0)) return { needed: false, side: '', value: 0, nowPct: 0 };
  const now = (lumaUsd / tot) * 100, diff = now - targetLumaPct;
  return Math.abs(diff) < tolPct ? { needed: false, side: '', value: 0, nowPct: now } : { needed: true, side: diff > 0 ? 'sell LUMA for USD' : 'sell USD for LUMA', value: (Math.abs(diff) / 100) * tot, nowPct: now };
}
// cost of setting the coin up: the creation fee, reserves for the issuer and vault, and the first backing
export const setupCost = (o: { feeUsd: number; deposit: number; px: number; reserveEach: number; lumaUsd: number }) => ({ feeUsd: o.feeUsd, backingUsd: o.deposit * o.px, reservesLuma: o.reserveEach * 2, reservesUsd: o.reserveEach * 2 * o.lumaUsd, totalUsd: o.feeUsd + o.deposit * o.px + o.reserveEach * 2 * o.lumaUsd });
export const encodeDef = (d: SDef): string => { const s = JSON.stringify(d); if (new TextEncoder().encode(s).length > 800) throw new Error('Stablecoin definition too large'); return s; };
export function decodeDef(s: string): SDef | null {
  try {
    const j = JSON.parse(s); if (!j || j.v !== 1 || typeof j.va !== 'string' || !ADDR.test(j.va)) return null;
    const d: SDef = { v: 1, p: +j.p, b: j.b, r: +j.r, mf: +j.mf, rf: +j.rf, m: j.m, va: j.va, e0: +j.e0 };
    return validate(d).length ? null : d;
  } catch { return null; }
}
