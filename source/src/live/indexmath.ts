// INDEX TOKENS: one token that stands for a basket of LUMA-chain assets. Pure maths: seeding, NAV, backing, drift, rebalance plans, quotes, costs, and the compact definition stored on the ledger.
export interface Comp { key: string; sym: string; w: number; price: number | null }
export interface Def { v: 1; c: [string, string, number][]; b: number; h: number; m: number; r: number; f: number; va: string; p0: number }
const EPS = 1e-9;
export const LIMITS = { minComps: 2, maxComps: 8, minW: 1, maxW: 90, bandMin: 1, bandMax: 50, feeMax: 5, mgmtMax: 5 };
export function validate(comps: Comp[], o: { band: number; mintFee: number; redeemFee: number; mgmt: number; supply: number; startPrice: number }): string {
  if (comps.length < LIMITS.minComps) return `An index needs at least ${LIMITS.minComps} assets.`;
  if (comps.length > LIMITS.maxComps) return `An index can hold up to ${LIMITS.maxComps} assets.`;
  if (new Set(comps.map(c => c.key)).size !== comps.length) return 'Each asset can appear only once.';
  for (const c of comps) { if (!c.key) return 'Pick an asset for every row.'; if (!(c.w >= LIMITS.minW && c.w <= LIMITS.maxW)) return `${c.sym || 'An asset'} needs a weight between ${LIMITS.minW}% and ${LIMITS.maxW}%.`; if (!(c.price != null && c.price > 0)) return `${c.sym} has no price yet, so its value cannot be counted. Pick an asset with a market.`; }
  const sum = comps.reduce((a, c) => a + c.w, 0); if (Math.abs(sum - 100) > 0.01) return `Weights add up to ${sum.toFixed(2)}%. They must add up to 100%.`;
  if (!(o.supply > 0)) return 'Enter how many index tokens to start with.'; if (!(o.startPrice > 0)) return 'Enter the starting price of one index token.';
  if (!(o.band >= LIMITS.bandMin && o.band <= LIMITS.bandMax)) return `The rebalance band must be between ${LIMITS.bandMin}% and ${LIMITS.bandMax}%.`;
  for (const [n, v, mx] of [['Mint fee', o.mintFee, LIMITS.feeMax], ['Redeem fee', o.redeemFee, LIMITS.feeMax], ['Yearly management fee', o.mgmt, LIMITS.mgmtMax]] as const) if (!(v >= 0 && v <= mx)) return `${n} must be between 0% and ${mx}%.`;
  return '';
}
/** What the basket must hold to back `supply` index tokens at the starting price. */
export function seedPlan(supply: number, startPrice: number, comps: Comp[]) {
  const value = supply * startPrice;
  return { value, rows: comps.map(c => { const v = value * c.w / 100; return { key: c.key, sym: c.sym, w: c.w, price: c.price, value: v, amount: c.price && c.price > 0 ? v / c.price : 0 }; }) };
}
/** How much more of each asset you need, and what the vault wallet must hold to exist and trust the tokens. */
export function shortfall(rows: { key: string; amount: number }[], have: Record<string, number>, reserveNative: number) {
  const native = rows.find(r => r.key === 'native');
  return { rows: rows.map(r => { const h = have[r.key] ?? 0, need = r.key === 'native' ? r.amount + reserveNative : r.amount; return { key: r.key, need, have: h, short: Math.max(0, need - h) }; }), reserveNative, nativeNeed: (native ? native.amount : 0) + reserveNative };
}
/** Funds the vault wallet needs for itself: the account reserve, one trust line per non-LUMA asset, plus a little for fees. */
export const vaultReserve = (nonNative: number, base: number, inc: number, feeRoom = 1) => base + inc * nonNative + feeRoom;
/** Value of the vault now, per token, and each asset's share against target. */
export function nav(vault: Record<string, number>, prices: Record<string, number | null>, outstanding: number, comps: { key: string; w: number }[]) {
  const rows = comps.map(c => { const q = vault[c.key] ?? 0, p = prices[c.key] ?? null; return { key: c.key, qty: q, value: p != null ? q * p : null, target: c.w }; });
  const priced = rows.every(r => r.value != null), total = rows.reduce((a, r) => a + (r.value ?? 0), 0);
  return { total, perToken: outstanding > EPS && priced ? total / outstanding : null, priced, rows: rows.map(r => ({ ...r, now: priced && total > EPS && r.value != null ? r.value / total * 100 : null })) };
}
export const backing = (perToken: number | null, startPrice: number): number | null => (perToken != null && startPrice > 0 ? perToken / startPrice * 100 : null);
export function drift(rows: { key: string; now: number | null; target: number }[]) { const d = rows.map(r => ({ key: r.key, target: r.target, now: r.now, pts: r.now == null ? null : r.now - r.target })); return { rows: d, max: Math.max(0, ...d.map(x => Math.abs(x.pts ?? 0))) }; }
/** Trades that bring every asset back to target, only when the biggest drift is at or past the band. Tiny trades are skipped. */
export function rebalancePlan(total: number, rows: { key: string; value: number | null; target: number }[], band: number, minTradeValue = 0) {
  const d = drift(rows.map(r => ({ key: r.key, now: total > EPS && r.value != null ? r.value / total * 100 : null, target: r.target })));
  if (d.max < band) return { needed: false, max: d.max, trades: [] as { key: string; side: 'sell' | 'buy'; value: number }[] };
  const trades = rows.map(r => ({ key: r.key, delta: total * r.target / 100 - (r.value ?? 0) })).filter(t => Math.abs(t.delta) >= Math.max(minTradeValue, EPS)).map(t => ({ key: t.key, side: (t.delta < 0 ? 'sell' : 'buy') as 'sell' | 'buy', value: Math.abs(t.delta) }));
  return { needed: trades.length > 0, max: d.max, trades };
}
/** Mint: you put in basket value for the tokens plus the fee. Redeem: you hand tokens in and get basket value minus the fee. */
export const mintQuote = (units: number, perToken: number, feePct: number) => { const v = units * perToken, fee = v * feePct / 100; return { value: v, fee, pay: v + fee }; };
export const redeemQuote = (units: number, perToken: number, feePct: number) => { const v = units * perToken, fee = v * feePct / 100; return { value: v, fee, get: v - fee }; };
/** Yearly running cost for the manager: trading to rebalance, plus the management fee earned. */
export function costEstimate(total: number, o: { turnoverPctYear: number; swapFeePct: number; impactPct: number; mgmtPct: number }) { const traded = total * o.turnoverPctYear / 100, cost = traded * (o.swapFeePct + o.impactPct) / 100, fee = total * o.mgmtPct / 100; return { traded, cost, fee, net: fee - cost }; }

// The definition stored on the issuer account (a ledger memo has a 1,000-byte limit, so it is kept small).
export function encodeDef(d: Def): { json: string; err: string } {
  const json = JSON.stringify(d); const bytes = new TextEncoder().encode(json).length;
  return bytes > 800 ? { json: '', err: 'The index definition is too large to store. Use fewer assets or shorter symbols.' } : { json, err: '' };
}
export function decodeDef(text: string): Def | null {
  try {
    const j = JSON.parse(text); if (!j || j.v !== 1 || !Array.isArray(j.c) || j.c.length < LIMITS.minComps || j.c.length > LIMITS.maxComps) return null;
    const c: [string, string, number][] = []; for (const x of j.c) { if (!Array.isArray(x) || typeof x[0] !== 'string' || typeof x[1] !== 'string' || !(x[2] >= LIMITS.minW && x[2] <= LIMITS.maxW) || x[0].length > 40 || x[1].length > 40) return null; c.push([x[0], x[1], Number(x[2])]); }
    if (Math.abs(c.reduce((a, x) => a + x[2], 0) - 100) > 0.05) return null;
    const n = (v: any, lo: number, hi: number) => (Number(v) >= lo && Number(v) <= hi ? Number(v) : null);
    const b = n(j.b, LIMITS.bandMin, LIMITS.bandMax), h = n(j.h, 0, 720), m = n(j.m, 0, LIMITS.feeMax), r = n(j.r, 0, LIMITS.feeMax), f = n(j.f, 0, LIMITS.mgmtMax), p0 = n(j.p0, 1e-12, 1e12);
    if (b == null || h == null || m == null || r == null || f == null || p0 == null || typeof j.va !== 'string' || !/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/.test(j.va)) return null;
    return { v: 1, c, b, h, m, r, f, va: j.va, p0 };
  } catch { return null; }
}
