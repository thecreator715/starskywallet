// Swap Guard: read-only checks shown under the swap estimate, plus a local receipt book. Nothing here moves money.
import * as DP from './dexpro.ts';
const f = (n: number, d = 2) => (Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: d }) : '–');
export interface In { x: number; out: number; impactPct: number; vsMarketPct: number | null; vsNextBestPct: number | null; hops: string[]; feeUsd: number | null; fromSym: string; toSym: string }

/** 1. Is this price fair? Uses the market price and the next-best route; the worst signal decides. */
export function fairPrice(i: In): { level: 'ok' | 'warn' | 'bad'; text: string } {
  const gap = i.vsMarketPct;
  if (gap != null && gap < -5) return { level: 'bad', text: `You would get ${f(-gap, 1)}% less than the market price. Try a smaller amount or another route.` };
  if (gap != null && gap < -1.5) return { level: 'warn', text: `${f(-gap, 1)}% below the market price. Normal for a thin market, but check the route.` };
  if (i.vsNextBestPct != null && i.vsNextBestPct < -0.5) return { level: 'warn', text: `Another route pays ${f(-i.vsNextBestPct, 2)}% more. Pick it in the list below.` };
  return { level: 'ok', text: gap == null ? 'No market price to compare, so only the routes were compared. This is the best of them.' : 'In line with the market price, and the best route found.' };
}
/** 3. How easy is it for someone to move the price against you before your swap lands. Bigger price impact means an easier target. */
export function sandwichRisk(impactPct: number): { level: 'low' | 'medium' | 'high'; text: string } {
  if (impactPct < 0.3) return { level: 'low', text: 'Your swap barely moves the price, so there is little to gain from trading ahead of you.' };
  if (impactPct < 1) return { level: 'medium', text: 'Your swap moves the price a little. Keep the slippage setting tight.' };
  return { level: 'high', text: 'Your swap moves the price a lot. Split it into slices and use a tight slippage limit.' };
}
/** 5. How many slices keep each one under a target price impact (impact grows about in line with size). */
export function slices(x: number, impactPct: number, targetPct = 0.5, maxN = 20): { n: number; each: number; eachImpact: number } {
  if (!(x > 0) || !(impactPct > 0)) return { n: 1, each: x, eachImpact: impactPct };
  const n = Math.max(1, Math.min(maxN, Math.ceil(impactPct / targetPct)));
  return { n, each: x / n, eachImpact: impactPct / n };
}
/** 2. Quote lock: true when the fresh quote is worse than the one you saw by more than the lock. */
export const quoteMoved = (shown: number, fresh: number, lockPct: number): boolean => shown > 0 && (shown - fresh) / shown * 100 > lockPct;
/** 6. The route in plain words. */
export function why(i: In): string {
  const path = i.hops.length ? i.hops.join(' then ') : 'the best available venue';
  return `You pay ${f(i.x, 6)} ${i.fromSym} and the network fills it through ${path}. Each step takes a small fee, and the price moves ${f(i.impactPct, 2)}% as your order uses up the liquidity. You get about ${f(i.out, 6)} ${i.toSym}${i.feeUsd != null ? `, and the network fee is about $${f(i.feeUsd, 4)}` : ''}.`;
}
/** 7. Is the token you are buying risky? Looks at lookalike names and the issuer's flags. */
export function tokenScreen(name: string, known: string[], issuerFlags: number | null): string[] {
  const w: string[] = [];
  const twins = DP.lookalike(name, known); if (twins.length) w.push(`The name looks like ${twins.slice(0, 2).join(' or ')}. Check the issuer address.`);
  if (issuerFlags != null) { const r = DP.readFlags(issuerFlags); if (issuerFlags & 0x80000000) w.push('The issuer can claw tokens back from holders.'); if (issuerFlags & 0x00400000) w.push('All of this issuer’s tokens are frozen right now.'); if (!(issuerFlags & 0x00200000) && r.length >= 0) w.push('The issuer can still freeze holders.'); if (issuerFlags & 0x00040000) w.push('Holders need the issuer’s approval.'); }
  return w;
}
/** 10. Warn about a leftover too small to use. */
export const dustLeft = (balance: number, x: number, usdPerUnit: number | null, minUsd = 1): string => { const left = balance - x; return left > 0 && usdPerUnit != null && left * usdPerUnit < minUsd ? `This leaves about $${f(left * usdPerUnit, 2)} of ${'this token'} behind, too small to use. Consider swapping all of it.` : ''; };

// 8. Receipts, kept on this device.
export interface Receipt { t: number; from: string; to: string; paid: number; got: number; hash: string; route: string }
const KEY = 'luma.swap.receipts';
export const receipts = (): Receipt[] => { try { const a = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
export function addReceipt(r: Receipt) { try { localStorage.setItem(KEY, JSON.stringify([r, ...receipts()].slice(0, 200))); } catch { /* storage unavailable */ } }
export const receiptCsv = (rs: Receipt[]) => DP.csv(['time', 'paid_token', 'paid', 'received_token', 'received', 'route', 'transaction'], rs.map(r => [new Date(r.t).toISOString(), r.from, r.paid, r.to, r.got, r.route, r.hash]));

const col = (l: string) => (l === 'ok' || l === 'low' ? 'up' : l === 'warn' || l === 'medium' ? '' : 'dn');
export function card(i: In, warns: string[], recent: Receipt[]): string {
  const fp = fairPrice(i), sr = sandwichRisk(i.impactPct), sl = slices(i.x, i.impactPct);
  const row = (k: string, v: string, c = '') => `<div class="r"><span>${k}</span><b class="${c}">${v}</b></div>`;
  return `<details class="swguard" style="margin:.8rem 0" open><summary style="font-weight:800;cursor:pointer">Swap Guard</summary>
    <div class="sest">${row('Fair price', fp.level === 'ok' ? 'Looks fair' : fp.level === 'warn' ? 'Check' : 'Poor price', col(fp.level))}<div class="mut" style="font-size:.78rem;margin:-.2rem 0 .4rem">${fp.text}</div>
    ${row('Trade-ahead risk', sr.level, col(sr.level))}<div class="mut" style="font-size:.78rem;margin:-.2rem 0 .4rem">${sr.text}</div>
    ${sl.n > 1 ? row('Suggested slices', `${sl.n} swaps of about ${f(sl.each, 4)} ${i.fromSym}`) + `<div class="mut" style="font-size:.78rem;margin:-.2rem 0 .4rem">Each would move the price about ${f(sl.eachImpact, 2)}%. Do them a few minutes apart.</div>` : ''}
    ${warns.map(w => `<div class="swerr">${w}</div>`).join('')}
    <div class="mut" style="font-size:.8rem;margin:.4rem 0"><b>Why this price:</b> ${why(i)}</div>
    ${recent.length ? `<div class="mut" style="font-size:.78rem"><b>Your last swaps</b><br>${recent.slice(0, 3).map(r => `${new Date(r.t).toLocaleString()}: ${f(r.paid, 4)} ${r.from} → ${f(r.got, 4)} ${r.to}`).join('<br>')}<br><button class="sm ghost" onclick="window.sw.csv()">Download all as CSV</button></div>` : ''}</div></details>`;
}
