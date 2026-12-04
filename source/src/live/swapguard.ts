// Swap Guard: read-only checks shown under the swap estimate, plus a local receipt book. Nothing here moves money.
import * as DP from './dexpro.ts';
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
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

/** 16. When a single-venue route is clearly better than another single-venue route, say which venue and by how much. */
export function venueGap(routes: { out: number; hops: string[] }[]): string {
  const one = routes.filter(r => r.hops.length === 1 && r.out > 0), best = one.slice().sort((a, b) => b.out - a.out)[0], worst = one.slice().sort((a, b) => a.out - b.out)[0];
  if (!best || !worst || best === worst || best.hops[0] === worst.hops[0]) return '';
  const g = (best.out / worst.out - 1) * 100; return g >= 0.3 ? `${best.hops[0]} pays ${f(g, 2)}% more than ${worst.hops[0]} right now. The two venues disagree, so waiting a few seconds may change the best route.` : '';
}
/** 49. What changed since your last swap in this pair. */
export function sinceLast(last: { paid: number; got: number } | undefined, nowRate: number, toSym: string, fromSym: string): string {
  if (!last || !(last.paid > 0) || !(nowRate > 0)) return '';
  const was = last.got / last.paid, ch = (nowRate / was - 1) * 100;
  return `Last time you got ${f(was, 6)} ${toSym} per ${fromSym}. Now it is ${f(nowRate, 6)} (${ch >= 0 ? '+' : ''}${f(ch, 2)}%).`;
}
/** 46. Rough result at other sizes, assuming price impact grows in line with size. Marked approximate on screen. */
export function sizeTable(x: number, out: number, impactPct: number): { mult: number; amt: number; get: number; impact: number }[] {
  if (!(x > 0 && out > 0)) return [];
  const rate0 = out / x / (1 - impactPct / 100 || 1); // rate with no impact
  return [0.5, 1, 2, 4].map(m => { const imp = impactPct * m; return { mult: m, amt: x * m, impact: imp, get: x * m * rate0 * (1 - Math.min(99, imp) / 100) }; });
}
/** 38. Daily spending limit across swaps made on this device. */
export const spentToday = (rs: { t: number; usd?: number }[], now = Date.now()) => rs.filter(r => now - r.t < 864e5).reduce((a, r) => a + (r.usd || 0), 0);
export const LIMIT_KEY = 'luma.swap.dailyLimitUsd';
export const dailyLimit = (): number => { try { const n = Number(localStorage.getItem(LIMIT_KEY)); return n > 0 ? n : 0; } catch { return 0; } };
export const setDailyLimit = (n: number) => { try { n > 0 ? localStorage.setItem(LIMIT_KEY, String(n)) : localStorage.removeItem(LIMIT_KEY); } catch { /* storage unavailable */ } };
export const limitCheck = (rs: { t: number; usd?: number }[], usd: number, limit: number): string => (limit > 0 && usd > 0 && spentToday(rs) + usd > limit ? `This would take you over your daily swap limit of $${f(limit, 0)} (already swapped about $${f(spentToday(rs), 0)} today). Raise the limit in Swap Guard if this is intended.` : '');

// 19 + 22. Swap rules: they only ever ASK you when due. Nothing is signed or sent without the normal review screen.
export interface Rule { id: string; kind: 'when' | 'every'; from: string; to: string; fromSym: string; toSym: string; amount: number; dir: 'above' | 'below'; price: number; everyMin: number; last: number; on: boolean }
const RK = 'luma.swap.rules';
export const rules = (): Rule[] => { try { const a = JSON.parse(localStorage.getItem(RK) || '[]'); return Array.isArray(a) ? a.filter(ruleOk) : []; } catch { return []; } };
export const saveRules = (r: Rule[]) => { try { localStorage.setItem(RK, JSON.stringify(r.slice(0, 5))); } catch { /* storage unavailable */ } };
export const ruleOk = (r: any): boolean => !!r && typeof r.id === 'string' && (r.kind === 'when' || r.kind === 'every') && typeof r.from === 'string' && typeof r.to === 'string' && r.amount > 0 && isFinite(r.amount);
/** Is the rule due? 'when': the rate (tokens you get per token you pay) crosses your price. 'every': the time since the last run passed, and the rate is not worse than your price cap if one is set. */
export function ruleDue(r: Rule, rate: number, now = Date.now()): boolean {
  if (!r.on || !(rate > 0)) return false;
  if (r.kind === 'when') return r.dir === 'above' ? rate >= r.price : rate <= r.price;
  const gap = now - r.last >= r.everyMin * 60000; return gap && (!(r.price > 0) || (r.dir === 'above' ? rate >= r.price : rate <= r.price));
}
export const ruleText = (r: Rule) => (r.kind === 'when' ? `Ask me to swap ${r.amount} ${r.fromSym} to ${r.toSym} when you get ${r.dir === 'above' ? 'at least' : 'at most'} ${r.price} per ${r.fromSym}` : `Ask me every ${r.everyMin} min to swap ${r.amount} ${r.fromSym} to ${r.toSym}${r.price > 0 ? ' (only ' + (r.dir === 'above' ? 'at least ' : 'at most ') + r.price + ' per ' + r.fromSym + ')' : ''}`);
// 39. Cooling-off for large swaps: the first try is held, and the swap opens after the wait.
const CK = 'luma.swap.cool';
export const coolCfg = (): { usd: number; hours: number } => { try { const o = JSON.parse(localStorage.getItem(CK) || '{}'); return { usd: Number(o.usd) > 0 ? Number(o.usd) : 0, hours: Number(o.hours) > 0 ? Math.min(72, Number(o.hours)) : 1 }; } catch { return { usd: 0, hours: 1 }; } };
export const setCool = (usd: number, hours: number) => { try { usd > 0 ? localStorage.setItem(CK, JSON.stringify({ usd, hours })) : localStorage.removeItem(CK); } catch { /* storage unavailable */ } };
const PK = 'luma.swap.pending';
/** Returns '' when the swap may go ahead, or a message when it must wait. */
export function coolCheck(key: string, usd: number, now = Date.now()): string {
  const c = coolCfg(); if (!(c.usd > 0) || usd <= c.usd) return '';
  let p: Record<string, number> = {}; try { p = JSON.parse(localStorage.getItem(PK) || '{}') || {}; } catch { p = {}; }
  if (p[key] == null) { p[key] = now + c.hours * 3600e3; try { localStorage.setItem(PK, JSON.stringify(p)); } catch { /* storage unavailable */ } return `Large swap (over $${f(c.usd, 0)}). It is held for ${f(c.hours, 1)} hour${c.hours === 1 ? '' : 's'} as a safety pause. Try again after ${new Date(p[key]).toLocaleTimeString()}.`; }
  if (now < p[key]) return `Still in the safety pause until ${new Date(p[key]).toLocaleTimeString()}.`;
  delete p[key]; try { localStorage.setItem(PK, JSON.stringify(p)); } catch { /* storage unavailable */ } return '';
}
// 43. Allow-list: only these tokens may be bought. Empty means no restriction.
const AK = 'luma.swap.allow';
export const allowList = (): string[] => { try { const a = JSON.parse(localStorage.getItem(AK) || '[]'); return Array.isArray(a) ? a.filter((x: any) => typeof x === 'string') : []; } catch { return []; } };
export const setAllow = (csv: string) => { const a = [...new Set(csv.split(/[,\s]+/).map(x => x.trim().toUpperCase()).filter(Boolean))].slice(0, 50); try { a.length ? localStorage.setItem(AK, JSON.stringify(a)) : localStorage.removeItem(AK); } catch { /* storage unavailable */ } };
export const allowCheck = (sym: string, list: string[]): string => (list.length && !list.includes(sym.toUpperCase()) ? `${sym} is not on your allowed-token list.` : '');

// 8. Receipts, kept on this device.
export interface Receipt { usd?: number; t: number; from: string; to: string; paid: number; got: number; hash: string; route: string }
const KEY = 'luma.swap.receipts';
export const receipts = (): Receipt[] => { try { const a = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
export function addReceipt(r: Receipt) { try { localStorage.setItem(KEY, JSON.stringify([r, ...receipts()].slice(0, 200))); } catch { /* storage unavailable */ } }
export const receiptCsv = (rs: Receipt[]) => DP.csv(['time', 'paid_token', 'paid', 'paid_value_usd_at_swap', 'received_token', 'received', 'route', 'transaction'], rs.map(r => [new Date(r.t).toISOString(), r.from, r.paid, r.usd ?? '', r.to, r.got, r.route, r.hash]));

const col = (l: string) => (l === 'ok' || l === 'low' ? 'up' : l === 'warn' || l === 'medium' ? '' : 'dn');
export function rulesHtml(due: string[], cur: { from: string; to: string }): string {
  const cs = coolCfg(), rl = rules();
  return `<details class="swguard" style="margin:.6rem 0"><summary style="font-weight:800;cursor:pointer">Swap rules and limits</summary><div class="sest" style="font-size:.82rem">
    ${due.map(t => `<div class="swmsg">${t}</div>`).join('')}
    <div class="mut">Rules only ask you. They never send anything on their own, and only run while this page is open. When one is due, the swap opens in the normal review screen.</div>
    <div class="row" style="gap:.4rem;flex-wrap:wrap;margin:.4rem 0"><select id="sg_k"><option value="when">When the rate reaches</option><option value="every">Every</option></select><select id="sg_d"><option value="above">at least</option><option value="below">at most</option></select><input id="sg_p" type="number" step="any" placeholder="rate" style="width:6rem"><input id="sg_e" type="number" placeholder="minutes" style="width:6rem"><input id="sg_a" type="number" step="any" placeholder="amount of ${esc(cur.from)}" style="width:8rem"><button class="sm" onclick="window.sw.addRule()">Add rule for ${esc(cur.from)} to ${esc(cur.to)}</button></div>
    ${rl.map(r => `<div style="display:flex;gap:.5rem;align-items:center;justify-content:space-between"><span>${esc(ruleText(r))}</span><span><button class="sm ghost" onclick="window.sw.useRule('${esc(r.id)}')">Open</button> <button class="sm ghost" onclick="window.sw.delRule('${esc(r.id)}')">Remove</button></span></div>`).join('') || '<div class="mut">No rules yet.</div>'}
    <div style="margin-top:.6rem">Hold swaps over <input id="sg_cu" type="number" min="0" value="${cs.usd || ''}" placeholder="off" style="width:5rem"> USD for <input id="sg_ch" type="number" min="1" value="${cs.hours}" style="width:3.5rem"> hours <button class="sm ghost" onclick="window.sw.cool()">Save</button></div>
    <div style="margin-top:.4rem">Only allow buying these tokens (symbols, comma separated, empty for any): <input id="sg_al" value="${esc(allowList().join(', '))}" style="width:14rem"> <button class="sm ghost" onclick="window.sw.allow()">Save</button></div></div></details>`;
}
export interface Extra { venue: string; since: string; limitUsd: number }
export function card(i: In, warns: string[], recent: Receipt[], ex: Extra = { venue: '', since: '', limitUsd: 0 }): string {
  const fp = fairPrice(i), sr = sandwichRisk(i.impactPct), sl = slices(i.x, i.impactPct);
  const row = (k: string, v: string, c = '') => `<div class="r"><span>${k}</span><b class="${c}">${v}</b></div>`;
  return `<details class="swguard" style="margin:.8rem 0" open><summary style="font-weight:800;cursor:pointer">Swap Guard</summary>
    <div class="sest">${row('Fair price', fp.level === 'ok' ? 'Looks fair' : fp.level === 'warn' ? 'Check' : 'Poor price', col(fp.level))}<div class="mut" style="font-size:.78rem;margin:-.2rem 0 .4rem">${fp.text}</div>
    ${row('Trade-ahead risk', sr.level, col(sr.level))}<div class="mut" style="font-size:.78rem;margin:-.2rem 0 .4rem">${sr.text}</div>
    ${sl.n > 1 ? row('Suggested slices', `${sl.n} swaps of about ${f(sl.each, 4)} ${i.fromSym}`) + `<div class="mut" style="font-size:.78rem;margin:-.2rem 0 .4rem">Each would move the price about ${f(sl.eachImpact, 2)}%. Do them a few minutes apart.</div>` : ''}
    ${warns.map(w => `<div class="swerr">${w}</div>`).join('')}
    ${ex.venue ? `<div class="mut" style="font-size:.78rem;margin:.3rem 0"><b>Venues:</b> ${ex.venue}</div>` : ''}${ex.since ? `<div class="mut" style="font-size:.78rem;margin:.3rem 0"><b>Since your last swap:</b> ${ex.since}</div>` : ''}
    <div class="mut" style="font-size:.78rem;margin:.3rem 0"><b>At other sizes (approximate):</b> ${sizeTable(i.x, i.out, i.impactPct).map(r => `${f(r.amt, 4)} → ${f(r.get, 4)} ${i.toSym} (${f(r.impact, 2)}% impact)`).join(' · ')}</div>
    <div class="mut" style="font-size:.78rem;margin:.3rem 0">Daily swap limit: <input id="sg_lim" type="number" min="0" placeholder="none" value="${ex.limitUsd || ''}" style="width:6rem" onchange="window.sw.limit(this.value)"> USD <span>(set 0 or empty to turn off; spent today is counted on this device)</span></div>
    <div class="mut" style="font-size:.8rem;margin:.4rem 0"><b>Why this price:</b> ${why(i)}</div>
    ${recent.length ? `<div class="mut" style="font-size:.78rem"><b>Your last swaps</b><br>${recent.slice(0, 3).map(r => `${new Date(r.t).toLocaleString()}: ${f(r.paid, 4)} ${r.from} → ${f(r.got, 4)} ${r.to}`).join('<br>')}<br><button class="sm ghost" onclick="window.sw.csv()">Download all as CSV</button></div>` : ''}</div></details>`;
}
