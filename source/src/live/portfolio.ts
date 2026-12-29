// PORTFOLIO: profit and loss with a real cost basis, rebuilt from this account's own ledger history.
// Method: first-in first-out. A buy is a trade where you gave LUMA and got a token (cost = the LUMA that left, exact from the ledger).
// Cost is counted in LUMA, the one thing every trade on this chain is priced in, so no historical price feed is needed or guessed.
import * as LK from './lkstyle.ts';
import { getBalanceChanges } from 'xrpl';
import { ctx } from './ctx.ts';
import { req } from './chain.ts';
import * as M from './market.ts';
import * as DP from './dexpro.ts';
import * as SHR from './sportsshare.ts';
import * as TS from './tokenshare.ts';
import { akey, esc, fmt, hexName, rippleToMs, short, usd, NATIVE, fromKey } from './util.ts';

// ------------------------------- pure engine -------------------------------
export interface Ev { ms: number; ledger: number; hash: string; ok: boolean; native: number; fee: number; tok: Record<string, number>; type: string }
export interface Lot { qty: number; cost: number | null; ms: number; hash: string; how: 'buy' | 'received' | 'swap' }
export interface Disp { ms: number; hash: string; key: string; qty: number; proceeds: number | null; basis: number | null; gain: number | null; how: 'sale' | 'sent' | 'swap' }
export interface Result { lots: Record<string, Lot[]>; disp: Disp[]; fees: number; nativeIn: number; nativeOut: number; bought: Record<string, number>; events: number; skipped: number }
const EPS = 1e-9;
function consume(lots: Lot[], qty: number): { basis: number | null; unknown: number; used: number } {
  let need = qty, basis = 0, unknown = 0;
  while (need > EPS && lots.length) {
    const l = lots[0], take = Math.min(l.qty, need), part = l.qty > 0 ? take / l.qty : 0;
    if (l.cost == null) unknown += take; else basis += l.cost * part;
    l.qty -= take; if (l.cost != null) l.cost -= l.cost * part; need -= take;
    if (l.qty <= EPS) lots.shift();
  }
  unknown += Math.max(0, need);
  return { basis: unknown > EPS ? null : basis, unknown, used: qty - Math.max(0, need) };
}
/** Run every event in time order and keep the open lots, the disposals and the totals. */
export function build(evs: Ev[]): Result {
  const R: Result = { lots: {}, disp: [], fees: 0, nativeIn: 0, nativeOut: 0, bought: {}, events: 0, skipped: 0 };
  const sorted = evs.slice().sort((a, b) => a.ledger - b.ledger || a.ms - b.ms);
  for (const e of sorted) {
    R.fees += e.fee; R.events++;
    if (!e.ok) { R.skipped++; continue; }
    if (e.native > 0) R.nativeIn += e.native; else R.nativeOut += -e.native;
    const keys = Object.keys(e.tok).filter(k => Math.abs(e.tok[k]) > EPS); if (!keys.length) continue;
    const pos = keys.filter(k => e.tok[k] > 0), neg = keys.filter(k => e.tok[k] < 0);
    const ensure = (k: string) => (R.lots[k] ||= []);
    if (pos.length === 1 && neg.length === 0) {
      const k = pos[0], q = e.tok[k];
      if (e.native < -EPS) { ensure(k).push({ qty: q, cost: -e.native, ms: e.ms, hash: e.hash, how: 'buy' }); R.bought[k] = (R.bought[k] || 0) + -e.native; }
      else ensure(k).push({ qty: q, cost: null, ms: e.ms, hash: e.hash, how: 'received' });
    } else if (neg.length === 1 && pos.length === 0) {
      const k = neg[0], q = -e.tok[k], c = consume(ensure(k), q);
      if (e.native > EPS) R.disp.push({ ms: e.ms, hash: e.hash, key: k, qty: q, proceeds: e.native, basis: c.basis, gain: c.basis == null ? null : e.native - c.basis, how: 'sale' });
      else R.disp.push({ ms: e.ms, hash: e.hash, key: k, qty: q, proceeds: null, basis: c.basis, gain: null, how: 'sent' });
    } else {
      // token for token, or a pool deposit or withdrawal: no LUMA price exists in the ledger for this step, so the cost carries over to what you received
      let basis = 0, unknown = false; for (const k of neg) { const c = consume(ensure(k), -e.tok[k]); if (c.basis == null) unknown = true; else basis += c.basis; R.disp.push({ ms: e.ms, hash: e.hash, key: k, qty: -e.tok[k], proceeds: null, basis: c.basis, gain: null, how: 'swap' }); }
      if (e.native < -EPS) basis += -e.native;
      for (const k of pos) ensure(k).push({ qty: e.tok[k], cost: unknown ? null : basis / pos.length, ms: e.ms, hash: e.hash, how: 'swap' });
    }
  }
  for (const k of Object.keys(R.lots)) R.lots[k] = R.lots[k].filter(l => l.qty > EPS);
  return R;
}
export interface Hold { key: string; bal: number; priceNative: number | null; knownQty: number; unknownQty: number; cost: number; value: number | null; unreal: number | null; unrealPct: number | null; realized: number; unknownSales: number; avg: number | null }
/** Join open lots with what you hold now and today's price (in LUMA per token). */
export function holdings(R: Result, bal: Record<string, number>, price: Record<string, number | null>): Hold[] {
  const keys = new Set([...Object.keys(bal).filter(k => bal[k] > EPS), ...Object.keys(R.lots).filter(k => R.lots[k].length)]);
  return [...keys].map(k => {
    const lots = R.lots[k] || [], b = bal[k] ?? lots.reduce((a, l) => a + l.qty, 0), known = lots.filter(l => l.cost != null), kq = Math.min(b, known.reduce((a, l) => a + l.qty, 0)), cost = known.reduce((a, l) => a + (l.cost as number), 0), p = price[k] ?? null;
    const costUsed = kq < known.reduce((a, l) => a + l.qty, 0) && kq > 0 ? cost * kq / known.reduce((a, l) => a + l.qty, 0) : cost;
    const value = p != null ? b * p : null, kv = p != null ? kq * p : null, ds = R.disp.filter(d => d.key === k);
    return { key: k, bal: b, priceNative: p, knownQty: kq, unknownQty: Math.max(0, b - kq), cost: costUsed, value, unreal: kv != null && kq > EPS ? kv - costUsed : null, unrealPct: kv != null && costUsed > EPS ? (kv / costUsed - 1) * 100 : null, realized: ds.reduce((a, d) => a + (d.gain ?? 0), 0), unknownSales: ds.filter(d => d.how === 'sale' && d.gain == null).length, avg: kq > EPS ? costUsed / kq : null };
  }).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
}
export const coverage = (h: Hold[]): number => { const tot = h.reduce((a, x) => a + (x.value ?? 0), 0), known = h.reduce((a, x) => a + (x.priceNative != null && x.bal > 0 ? (x.key === 'native' ? x.bal : x.knownQty) * x.priceNative : 0), 0); return tot > EPS ? Math.min(100, known / tot * 100) : 100; };
export const realizedCsv = (d: Disp[], name: (k: string) => string): string => DP.csv(['time', 'token', 'quantity', 'kind', 'proceeds_luma', 'cost_basis_luma', 'gain_luma', 'transaction'], d.map(x => [x.ms ? new Date(x.ms).toISOString() : '', name(x.key), x.qty, x.how, x.proceeds ?? '', x.basis ?? '', x.gain ?? '', x.hash]));

// ------------------------------- loading -------------------------------
export function toEvent(x: any, me: string): Ev | null {
  const t = x.tx_json || x.tx || {}, m = x.meta || x.metaData || {}, hash = x.hash || t.hash; if (!hash || !t.TransactionType) return null;
  const ok = m.TransactionResult === 'tesSUCCESS', fee = t.Account === me ? Number(t.Fee || 0) / 1e6 : 0;
  const ev: Ev = { ms: t.date != null ? rippleToMs(t.date) : 0, ledger: Number(x.ledger_index || t.ledger_index || 0), hash, ok, native: 0, fee, tok: {}, type: t.TransactionType };
  if (!ok) return ev;
  try {
    for (const c of getBalanceChanges(m)) {
      if (c.account !== me) continue;
      for (const b of c.balances) { const v = Number(b.value); if (b.currency === 'XRP' && !b.issuer) ev.native += v + fee; else { const k = `${b.currency}|${b.issuer || ''}`; ev.tok[k] = (ev.tok[k] || 0) + v; } }
    }
  } catch { /* leave the event with only its fee */ }
  return ev;
}
const PF: any = { acct: '', evs: [] as Ev[], marker: null as any, done: false, busy: false, err: '', bal: {} as Record<string, number>, price: {} as Record<string, number | null>, usdPerNative: null as number | null, sel: '', loadedAt: 0, pages: 0 };
const $ = (id: string) => document.getElementById(id);
const nameOf = (k: string) => (k === 'native' ? ctx.native() : hexName(k.split('|')[0]));
async function loadMore(all = false) {
  const me = ctx.account(); if (!me || PF.busy) return;
  if (PF.acct !== me) Object.assign(PF, { acct: me, evs: [], marker: null, done: false, err: '', bal: {}, price: {}, sel: '', pages: 0 });
  PF.busy = true; paint();
  try {
    let guard = 0;
    do {
      const r: any = await req('account_tx', { account: me, ledger_index_min: -1, ledger_index_max: -1, limit: 200, ...(PF.marker ? { marker: PF.marker } : {}) });
      const seen = new Set(PF.evs.map((e: Ev) => e.hash)); for (const x of r.transactions || []) { const e = toEvent(x, me); if (e && !seen.has(e.hash)) PF.evs.push(e); }
      PF.marker = r.marker || null; PF.pages++; if (!r.marker) PF.done = true; guard++;
      if (guard % 2 === 0) paint();
    } while (!PF.done && (all || guard < 3) && guard < (all ? 60 : 3));
  } catch (e: any) { PF.err = String(e?.message || e); }
  PF.busy = false; await prices(); paint();
}
async function prices() {
  const me = ctx.account(); if (!me) return;
  try { const r = await ctx.req('account_info', { account: me, ledger_index: 'validated' }); PF.bal = { ...PF.bal, native: Number(r.account_data.Balance) / 1e6 }; } catch { /* keep old */ }
  try { const r = await ctx.req('account_lines', { account: me, limit: 400 }); const b: Record<string, number> = { native: PF.bal.native || 0 }; for (const l of r.lines || []) { const v = Number(l.balance); if (v > 0) b[`${l.currency}|${l.account}`] = v; } PF.bal = b; } catch { /* keep old */ }
  try { const s = await M.snapshot(); PF.usdPerNative = s.usdPerNative; const p: Record<string, number | null> = { native: 1 }; for (const k of Object.keys(PF.bal)) if (k !== 'native') p[k] = s.px.get(k) ?? null; PF.price = p; } catch { /* prices unavailable */ }
  PF.loadedAt = Date.now();
}

// ------------------------------- page -------------------------------
const CSS = `<style>
.pf{--bg:#05070b;--p:#0d121b;--p2:#141b27;--l:#232d3d;--t:#f4f7fb;--m:#8d9bb0;--b:#2f7bff;--b2:#7fb0ff;--g:#34d399;--r:#ff6b7a;color:var(--t);width:100%;max-width:none;padding:1.2rem clamp(.8rem,3vw,2.4rem) 3rem;background:radial-gradient(1200px 500px at 15% -10%,#13306b55,transparent 60%),var(--bg);min-height:100%;box-sizing:border-box}
.pf h2{margin:0;font-size:1.5rem;letter-spacing:.01em}.pf .sub{color:var(--m);font-size:.9rem;margin:.2rem 0 1.2rem}
.pf .hero{display:grid;grid-template-columns:minmax(300px,1.3fr) repeat(auto-fit,minmax(180px,1fr));gap:1rem;align-items:stretch}
.pf .vault{position:relative;border-radius:28px;padding:1.4rem 1.5rem;background:linear-gradient(145deg,#1a3f94,#2f7bff 55%,#7fb0ff);border:1px solid #ffffff40;box-shadow:0 30px 60px #0009,inset 0 1px 0 #ffffff55;overflow:hidden}
.pf .vault:after{content:"";position:absolute;right:-40px;top:-40px;width:200px;height:200px;border-radius:50%;background:radial-gradient(circle,#ffffff30,transparent 70%)}
.pf .vault small{opacity:.85}.pf .vault .big{font-size:clamp(1.8rem,4vw,2.8rem);font-weight:800;margin:.3rem 0}
.pf .st{border-radius:24px;padding:1.1rem 1.2rem;background:linear-gradient(160deg,var(--p2),var(--p));border:1px solid var(--l)}
.pf .st .k{color:var(--m);font-size:.8rem}.pf .st .v{font-size:1.45rem;font-weight:800;margin-top:.25rem}
.pf .up{color:var(--g)}.pf .dn{color:var(--r)}.pf .mut{color:var(--m)}
.pf .card{border-radius:24px;padding:1.1rem 1.2rem;background:linear-gradient(160deg,var(--p2),var(--p));border:1px solid var(--l);margin-top:1rem}
.pf table{width:100%;border-collapse:collapse;font-size:.9rem}.pf th{color:var(--m);font-weight:600;text-align:right;padding:.5rem .6rem;font-size:.75rem}.pf td{padding:.7rem .6rem;text-align:right;border-top:1px solid var(--l)}.pf th:first-child,.pf td:first-child{text-align:left}
.pf tr.hd{cursor:pointer}.pf tr.hd:hover td{background:#ffffff08}
.pf .tag{display:inline-block;padding:.1rem .5rem;border-radius:99px;font-size:.7rem;background:#2f7bff30;color:var(--b2);margin-left:.4rem}.pf .tag.w{background:#ffb02030;color:#ffcf6b}
.pf button{background:var(--b);color:#fff;border:0;border-radius:14px;padding:.55rem 1rem;font-weight:700;cursor:pointer}.pf button.g{background:#ffffff14;color:var(--t)}
.pf .ring{--p:0;width:74px;height:74px;border-radius:50%;background:conic-gradient(#fff calc(var(--p)*1%),#ffffff33 0);display:grid;place-items:center}.pf .ring i{display:grid;place-items:center;width:58px;height:58px;border-radius:50%;background:#1c46a4;font-style:normal;font-weight:800}
@media (prefers-reduced-motion:no-preference){.pf .vault{animation:pfl 6s ease-in-out infinite}@keyframes pfl{50%{transform:translateY(-4px)}}}
@media(max-width:700px){.pf .hide{display:none}.pf{overflow-x:hidden}.pf .hero{grid-template-columns:1fr 1fr}.pf .hero .vault{grid-column:1/-1}.pf .vault{padding:1.1rem}.pf .st{padding:.9rem;min-width:0;overflow:hidden}.pf .st .k{letter-spacing:.02em;text-transform:none}.pf .st .v{font-size:1.15rem;overflow-wrap:anywhere}.pf .card{overflow-x:auto;padding:.9rem}.pf table{font-size:.8rem}.pf td,.pf th{padding:.5rem .35rem}}@media(max-width:380px){.pf .hero{grid-template-columns:1fr}}
</style>`;
export function shell() { return `${CSS}${LK.LK_CSS}<div class="pf lk lk-blue fullpg" id="pf"></div>`; }
const usdTxt = (n: number | null) => (n != null && PF.usdPerNative != null ? usd(n * PF.usdPerNative) : '');
const sg = (n: number | null, d = 4) => (n == null ? '–' : (n >= 0 ? '+' : '') + fmt(n, d));
const cls = (n: number | null) => (n == null ? 'mut' : n >= 0 ? 'up' : 'dn');
function paint() {
  const el = $('pf'); if (!el) return;
  const me = ctx.account(); if (!me) { el.innerHTML = '<h2>Portfolio</h2><div class="sub">Open a wallet to see your profit and loss.</div>'; return; }
  const R = build(PF.evs), H = holdings(R, PF.bal, PF.price), cov = coverage(H), nat = ctx.native();
  const value = H.reduce((a, h) => a + (h.value ?? 0), 0), unreal = H.reduce((a, h) => a + (h.unreal ?? 0), 0), real = R.disp.reduce((a, d) => a + (d.gain ?? 0), 0), cost = H.reduce((a, h) => a + (h.priceNative != null ? h.cost : 0), 0);
  const unk = R.disp.filter(d => d.how === 'sale' && d.gain == null).length;
  const sel = PF.sel && H.find(h => h.key === PF.sel);
  const byVal = H.filter(h => (h.value ?? 0) > 0).sort((x, y) => (y.value ?? 0) - (x.value ?? 0)), pl = H.filter(h => h.unreal != null).sort((x, y) => Math.abs(y.unreal ?? 0) - Math.abs(x.unreal ?? 0)).slice(0, 8);
  let cum = 0; const hist = R.disp.filter(d => d.gain != null && d.ms).sort((x, y) => x.ms - y.ms).map(d => ({ x: new Date(d.ms).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' }), y: (cum += d.gain as number) }));
  const sales = R.disp.filter(d => d.how === 'sale'), nSales = sales.length, wins = sales.filter(d => (d.gain ?? 0) > 0).length, losses = sales.filter(d => (d.gain ?? 0) < 0).length, winRate = wins + losses ? wins / (wins + losses) * 100 : null, best = pl.filter(h => (h.unreal ?? 0) > 0).sort((x, y) => (y.unreal ?? 0) - (x.unreal ?? 0))[0], worst = pl.filter(h => (h.unreal ?? 0) < 0).sort((x, y) => (x.unreal ?? 0) - (y.unreal ?? 0))[0];
  const feeBy: Record<string, number> = {}; for (const e of PF.evs) { if (!e.ms) continue; const k = new Date(e.ms).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' }); feeBy[k] = (feeBy[k] || 0) + 1; }
  const act = Object.entries(feeBy).slice(-14).map(([x, a]) => ({ x, a }));
  const lkHtml = `<div class="lkg three">${LK.panel('Allocation', 'by value now', LK.donut(byVal.slice(0, 7).map(h => ({ l: nameOf(h.key), v: fmt(h.value ?? 0, 2), n: h.value ?? 0 })), byVal.length + ' assets'))}${LK.panel('Profit or loss by token', 'unrealized, ' + nat, LK.hbars(pl.map(h => ({ l: nameOf(h.key), v: sg(h.unreal, 2), n: Math.abs(h.unreal ?? 0) }))))}${LK.panel('Realized over time', 'running total, ' + nat, LK.area(hist, n => fmt(n, 2)))}</div>`;
  const lotsHtml = sel ? `<div class="card"><b>${esc(nameOf(sel.key))}: how the cost was built</b><div class="mut" style="font-size:.82rem;margin:.3rem 0 .6rem">First in, first out. Oldest purchases are sold first.</div><table><thead><tr><th>When</th><th>How</th><th>Quantity left</th><th>Cost (${esc(nat)})</th><th>Per token</th></tr></thead><tbody>${(R.lots[sel.key] || []).map(l => `<tr><td>${l.ms ? new Date(l.ms).toLocaleDateString() : '–'}</td><td>${l.how === 'buy' ? 'Bought' : l.how === 'swap' ? 'Swapped in' : 'Received, no cost found'}</td><td>${fmt(l.qty, 6)}</td><td>${l.cost == null ? '–' : fmt(l.cost, 6)}</td><td>${l.cost == null ? '–' : fmt(l.cost / l.qty, 6)}</td></tr>`).join('') || '<tr><td colspan=5 class="mut">No open lots.</td></tr>'}</tbody></table><div style="margin-top:.6rem"><button onclick="window.pf.share('${esc(sel.key)}')">Share this token</button> <button class="g" onclick="window.pf.sel('')">Close</button></div></div>` : '';
  el.innerHTML = `<div class="kick">Portfolio</div><h2>Profit and loss</h2><div class="sub">Profit and loss rebuilt from your own ledger history. Cost is counted in ${esc(nat)}, exactly as the ledger recorded each trade.</div>
  <div class="hero" style="grid-template-columns:1fr"><div class="vault"><small>Total value now</small><div class="big">${fmt(value, 4)} <span class="un">${esc(nat)}</span></div><small>${usdTxt(value) ? '≈ ' + usdTxt(value) + ' at today’s price' : 'Waiting for prices…'}</small><div style="display:flex;align-items:center;gap:.8rem;margin-top:1rem"><div class="ring" style="--p:${cov.toFixed(0)}"><i>${cov.toFixed(0)}%</i></div><small>of your holdings have a known cost.<br>The rest was received without a purchase on record.</small></div></div>
</div>
  ${LK.kpis([['Unrealized P/L', `<span class="${cls(unreal)}">${sg(unreal)}</span>`, cost > 0 ? sg(unreal / cost * 100, 1) + '% on ' + fmt(cost, 2) + ' invested' : (usdTxt(unreal) || '')], ['Realized P/L', `<span class="${cls(real)}">${sg(real)}</span>`, nSales + ' sales' + (unk ? ' · ' + unk + ' unknown cost' : '')], ['Win rate', winRate == null ? '–' : winRate.toFixed(0) + '%', wins + ' won · ' + losses + ' lost'], ['Invested cost', fmt(cost, 2) + ' ' + esc(nat), 'open positions'], ['Best token', best ? esc(nameOf(best.key)) : '–', best ? sg(best.unreal, 2) : ''], ['Worst token', worst ? esc(nameOf(worst.key)) : '–', worst ? sg(worst.unreal, 2) : ''], ['Assets held', String(byVal.length), H.length + ' tokens tracked'], ['Network fees', fmt(R.fees, 6), R.events + ' transactions' + (PF.done ? '' : ' · partial')]])}
  ${lkHtml}
  <div class="card"><div style="display:flex;justify-content:space-between;gap:.5rem;flex-wrap:wrap;align-items:center"><b>Holdings</b><span><button class="g" onclick="window.pf.csv()">Download sales as CSV</button> ${PF.done ? '' : `<button onclick="window.pf.all()" ${PF.busy ? 'disabled' : ''}>${PF.busy ? 'Reading the ledger…' : 'Load full history'}</button>`}</span></div>
  ${PF.err ? `<div class="dn" style="margin:.5rem 0">${esc(PF.err)}</div>` : ''}
  <table><thead><tr><th>Token</th><th>Amount</th><th class="hide">Average cost</th><th class="hide">Price now</th><th>Value</th><th>Unrealized</th><th class="hide">Realized</th></tr></thead><tbody>${H.map(h => `<tr class="hd" onclick="window.pf.sel('${esc(h.key)}')"><td><b>${esc(nameOf(h.key))}</b> <button class="g" style="padding:.15rem .55rem;font-size:.7rem;margin-left:.3rem" onclick="event.stopPropagation();window.pf.share('${esc(h.key)}')">Share</button>${h.unknownQty > 1e-9 && h.key !== 'native' ? '<span class="tag w">cost unknown for ' + fmt(h.unknownQty, 4) + '</span>' : ''}</td><td>${fmt(h.bal, 6)}</td><td class="hide">${h.key === 'native' ? '–' : h.avg == null ? '–' : fmt(h.avg, 6)}</td><td class="hide">${h.priceNative == null ? '–' : fmt(h.priceNative, 6)}</td><td>${h.value == null ? '–' : fmt(h.value, 4)}<br><small class="mut">${usdTxt(h.value)}</small></td><td class="${cls(h.unreal)}">${h.key === 'native' ? '–' : sg(h.unreal)}${h.unrealPct != null && h.key !== 'native' ? `<br><small>${sg(h.unrealPct, 1)}%</small>` : ''}</td><td class="hide ${cls(h.realized || null)}">${h.key === 'native' ? '–' : h.realized ? sg(h.realized) : '–'}</td></tr>`).join('') || `<tr><td colspan=7 class="mut">${PF.busy ? 'Reading your ledger history…' : 'Nothing held yet.'}</td></tr>`}</tbody></table></div>
  ${lotsHtml}
  <div class="card"><b>How this is worked out</b><ul class="mut" style="line-height:1.6;font-size:.85rem;margin:.5rem 0 0 1.1rem"><li>A <b>buy</b> is a trade where ${esc(nat)} left your account and a token arrived. The cost is the exact ${esc(nat)} amount from the ledger, with fees counted separately.</li><li>A <b>sale</b> uses the oldest purchases first (first in, first out).</li><li>Tokens that were <b>received</b> without a trade (a gift, an airdrop, a transfer from another account) have no cost on record, so they are shown as unknown and left out of profit and loss. Nothing is guessed.</li><li>A <b>token-for-token swap or pool deposit</b> has no ${esc(nat)} price in the ledger, so its cost carries over to what you got instead of being counted as a gain or loss.</li><li>The ${esc(nat)} coin itself is shown at its own value. Dollar figures use today’s ${esc(nat)} price, so they are approximate for older trades.</li><li>This is a record to help you, not tax advice.</li></ul></div>`;
}
export const pfApi = {
  async shareAny(k: string) { if (PF.acct !== ctx.account() || !PF.evs.length) await loadMore(); else await prices(); pfApi.share(k); },
  share(k: string) {
    const R = build(PF.evs), H = holdings(R, PF.bal, PF.price), h = H.find(x => x.key === k); if (!h) return;
    const nat = ctx.native(), un = PF.usdPerNative as number | null, tv = H.reduce((a, x) => a + (x.value ?? 0), 0), name = nameOf(k), isN = k === 'native';
    const U = (n: number | null) => (n != null && un != null ? usd(n * un) : ''), pu = h.priceNative != null && un != null ? usd(h.priceNative * un) : fmt(h.priceNative ?? 0, 6) + ' ' + nat;
    const sgn = (n: number | null) => (n == null ? '–' : (n >= 0 ? '+' : '') + fmt(n, 4) + ' ' + nat), [c1, c2] = TS.tokColors(k);
    const d: TS.ShToken = { name, issuer: isN ? 'Native coin of the network' : 'Issuer ' + short(k.split('|')[1] || ''), native: nat, amount: fmt(h.bal, 4), value: h.value != null ? fmt(h.value, 4) + ' ' + nat : '', valueUsd: U(h.value) || (h.value != null ? fmt(h.value, 4) + ' ' + nat : '–'), priceNative: h.priceNative == null ? '–' : fmt(h.priceNative, 6), priceUsd: pu, usdPerNative: un != null ? usd(un) : '–', avg: isN || h.avg == null ? '–' : fmt(h.avg, 6) + ' ' + nat, unreal: isN ? '–' : sgn(h.unreal), unrealPct: !isN && h.unrealPct != null ? (h.unrealPct >= 0 ? '+' : '') + fmt(h.unrealPct, 1) + '%' + (U(h.unreal) ? ' · ' + U(h.unreal) : '') : '', unrealTone: isN || h.unreal == null ? 'flat' : h.unreal >= 0 ? 'win' : 'lose', realized: sgn(h.realized), share: tv > 0 && h.value != null ? h.value / tv * 100 : 0, asOf: new Date().toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }), link: 'https://www.starsky-luma.org/#tok=' + encodeURIComponent(k), c1, c2, isNative: isN };
    const txt = `${name} on Starsky\n\n• Price: ${pu}${h.value != null && U(h.value) ? '\n• My position: ' + U(h.value) : ''}\n\n#LUMA #Starsky`;
    const rich = import('./pages.ts').then(async P => { await P.ensureCards().catch(() => {}); const pos = { amount: d.amount, value: d.valueUsd, avg: d.avg, pnl: d.unreal, pnlPct: d.unrealPct, pnlTone: d.unrealTone === 'win' ? 1 : d.unrealTone === 'lose' ? -1 : null, realized: d.realized, share: d.share }; return P.tokenCardFor(k, pos); }).catch(() => null);
    void rich.then(rc => rc ? SHR.openShare('Share ' + name, () => import('./marketcards.ts').then(m => m.drawTokenCard(rc)), txt, rc.link, `starsky-${name.toLowerCase().replace(/[^a-z0-9]+/g, '')}.png`) : SHR.openShare('Share ' + name, () => TS.drawToken(d), txt, d.link, `starsky-${name.toLowerCase().replace(/[^a-z0-9]+/g, '')}.png`));
    return;
    void SHR.openShare('Share ' + name, () => TS.drawToken(d), txt, d.link, `starsky-${name.toLowerCase().replace(/[^a-z0-9]+/g, '')}.png`);
  },
  sel(k: string) { PF.sel = PF.sel === k ? '' : k; paint(); },
  all() { void loadMore(true); },
  csv() { const R = build(PF.evs), b = new Blob([realizedCsv(R.disp, nameOf)], { type: 'text/csv' }), a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'portfolio-sales.csv'; a.click(); },
};
let timer: any = 0;
export function mount() { clearInterval(timer); paint(); if (PF.acct !== ctx.account() || !PF.evs.length) void loadMore(); else void prices().then(paint); timer = setInterval(() => { if (!$('pf')) { clearInterval(timer); return; } void prices().then(paint); }, 30000); }
export function unmount() { clearInterval(timer); }
void NATIVE; void fromKey; void akey; void short;
/** Shared with the pool dashboard: the same ledger history and styling, so it is read once. */
export const PF_CSS = CSS;
export const hist = { evs: (): Ev[] => PF.evs, done: (): boolean => PF.done, busy: (): boolean => PF.busy, load: loadMore, usdPerNative: (): number | null => PF.usdPerNative, acct: (): string => PF.acct };
