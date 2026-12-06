// POOL DASHBOARD: your liquidity positions with fees earned, loss against holding, and watch alerts.
// Pools on this chain are full-range (constant product), so there is no price range to move. The alerts watch what a range would have protected:
// how far the price drifted from where you joined, and whether fees are covering the price-driven loss.
import * as LK from './lkstyle.ts';
import { ctx } from './ctx.ts';
import { req } from './chain.ts';
import * as M from './market.ts';
import * as PFm from './portfolio.ts';
import { open as lpOpen } from './lp.ts';
import { esc, fmt, hexName, usd } from './util.ts';

export interface Pos { amm: string; keyA: string; keyB: string; nameA: string; nameB: string; rA: number; rB: number; lp: number; lpTotal: number; fee: number; a0: number; b0: number; firstMs: number; deposits: number; withdrawals: number; unknownMoves: number }
const kOf = (x: any): string => (typeof x === 'string' ? 'native' : `${x.currency}|${x.issuer}`);
const qOf = (x: any): number => (typeof x === 'string' ? Number(x) / 1e6 : Number(x.value));
const nOf = (k: string) => (k === 'native' ? ctx.native() : hexName(k.split('|')[0]));

/** Walk this account's events for one pool in time order, keeping the average amounts you put in (reduced in proportion when you take LP tokens out). */
export function basis(evs: PFm.Ev[], lpKey: string, keyA: string, keyB: string): { a0: number; b0: number; firstMs: number; deposits: number; withdrawals: number; unknownMoves: number } {
  let a0 = 0, b0 = 0, held = 0, firstMs = 0, deposits = 0, withdrawals = 0, unknownMoves = 0;
  for (const e of evs.filter(x => x.ok && x.tok[lpKey] != null).sort((p, q) => p.ledger - q.ledger || p.ms - q.ms)) {
    const dl = e.tok[lpKey], inA = -(keyA === 'native' ? e.native : e.tok[keyA] || 0), inB = -(keyB === 'native' ? e.native : e.tok[keyB] || 0);
    if (dl > 0) { if (inA <= 0 && inB <= 0) { unknownMoves++; held += dl; continue; } a0 += Math.max(0, inA); b0 += Math.max(0, inB); held += dl; deposits++; if (!firstMs) firstMs = e.ms; }
    else if (dl < 0) { const f = held > 0 ? Math.min(1, -dl / held) : 1; a0 *= 1 - f; b0 *= 1 - f; held += dl; withdrawals++; }
  }
  return { a0, b0, firstMs, deposits, withdrawals, unknownMoves };
}
export interface Calc { xA: number; xB: number; share: number; price: number; entry: number | null; driftPct: number | null; poolValue: number | null; holdValue: number | null; diff: number | null; fees: number | null; priceLoss: number | null; invested: number | null; feePerDay: number | null; known: boolean }
/** pA and pB are LUMA per token (null when unpriced). Fees: how much more than a no-fee pool at the same price you now own, from the growth of the pool's constant. */
export function calc(p: Pos, pA: number | null, pB: number | null, now = Date.now()): Calc {
  const share = p.lpTotal > 0 ? p.lp / p.lpTotal : 0, xA = share * p.rA, xB = share * p.rB, price = p.rA > 0 ? p.rB / p.rA : 0, known = p.a0 > 0 && p.b0 > 0;
  const entry = known ? p.b0 / p.a0 : null, driftPct = entry && price > 0 ? (price / entry - 1) * 100 : null;
  const poolValue = pA != null && pB != null ? xA * pA + xB * pB : null, holdValue = known && pA != null && pB != null ? p.a0 * pA + p.b0 * pB : null;
  let fees: number | null = null;
  if (known && pB != null) { const g = Math.sqrt(xA * xB / (p.a0 * p.b0)); fees = g > 1 ? 2 * xB * (1 - 1 / g) * pB : 0; }
  const diff = poolValue != null && holdValue != null ? poolValue - holdValue : null;
  const days = p.firstMs ? Math.max(0.04, (now - p.firstMs) / 864e5) : null;
  return { xA, xB, share, price, entry, driftPct, poolValue, holdValue, diff, fees, priceLoss: diff != null && fees != null ? diff - fees : null, invested: holdValue, feePerDay: fees != null && days ? fees / days : null, known };
}
export interface Cfg { driftPct: number; tvlDropPct: number }
export const DEF: Cfg = { driftPct: 30, tvlDropPct: 30 };
export type Level = 'ok' | 'watch' | 'act';
/** The "move" alert. Range pools ask you to move your range; here the same questions are: did the price leave where you joined, are fees losing to price moves, did the pool lose its depth. */
export function alerts(c: Calc, tvlNow: number | null, tvlBefore: number | null, cfg: Cfg = DEF): { level: Level; msgs: string[] } {
  const m: string[] = []; let lv: Level = 'ok';
  const up = (l: Level) => { if (l === 'act' || (l === 'watch' && lv === 'ok')) lv = l; };
  if (!c.known) return { level: 'watch', msgs: ['No deposit found in the loaded history, so loss against holding cannot be worked out. Load the full history.'] };
  if (c.driftPct != null && Math.abs(c.driftPct) >= cfg.driftPct) { m.push(`The price is ${fmtp(c.driftPct)} from where you joined. Your mix has shifted toward the asset that lost value against the other. Consider withdrawing or rebalancing.`); up(Math.abs(c.driftPct) >= cfg.driftPct * 2 ? 'act' : 'watch'); }
  if (c.priceLoss != null && c.fees != null && c.priceLoss < 0 && -c.priceLoss > c.fees) { m.push('Price moves have cost you more than the fees earned. Holding would have been better so far.'); up('watch'); }
  if (c.diff != null && c.holdValue && c.diff / c.holdValue < -0.1) { m.push(`You are ${fmt(-c.diff / c.holdValue * 100, 1)}% behind simply holding.`); up('act'); }
  if (tvlNow != null && tvlBefore != null && tvlBefore > 0 && (tvlBefore - tvlNow) / tvlBefore * 100 >= cfg.tvlDropPct) { m.push(`The pool lost ${fmt((tvlBefore - tvlNow) / tvlBefore * 100, 0)}% of its size since you last looked. Check why.`); up('act'); }
  if (!m.length) m.push('Nothing needs attention.');
  return { level: lv, msgs: m };
}
const fmtp = (n: number) => (n >= 0 ? '+' : '') + fmt(n, 1) + '%';

// ------------------------------- loading and page -------------------------------
const ST: any = { pos: [] as Pos[], px: {} as Record<string, number | null>, usdPerNative: null as number | null, busy: false, err: '', loadedAt: 0, acct: '', cfg: { ...DEF } as Cfg };
const $ = (id: string) => document.getElementById(id);
const TV = 'luma.pool.tvl', CF = 'luma.pool.cfg';
const tvlMem = (): Record<string, { v: number; t: number }> => { try { return JSON.parse(localStorage.getItem(TV) || '{}') || {}; } catch { return {}; } };
const cfgLoad = (): Cfg => { try { const o = JSON.parse(localStorage.getItem(CF) || '{}'); return { driftPct: Number(o.driftPct) > 0 ? Number(o.driftPct) : DEF.driftPct, tvlDropPct: Number(o.tvlDropPct) > 0 ? Number(o.tvlDropPct) : DEF.tvlDropPct }; } catch { return { ...DEF }; } };
async function load() {
  const me = ctx.account(); if (!me) return;
  if (ST.busy) { ST.again = true; return; }   // a read is already running: read once more right after it, so a fresh deposit is never missed
  if (ST.acct !== me) { ST.acct = me; ST.pos = []; }
  ST.busy = true; ST.err = ''; ST.cfg = cfgLoad(); paint();
  try {
    await PFm.hist.load(false);
    let all: any[] = [], mk: any, pg = 0;
    do { let r: any; for (let t = 0; t < 3; t++) { try { r = await ctx.req('account_lines', { account: me, limit: 400, ...(mk ? { marker: mk } : {}) }); break; } catch (e) { if (t === 2) throw e; await new Promise(z => setTimeout(z, 800 * (t + 1))); } } all = all.concat(r.lines || []); mk = r.marker; pg++; } while (mk && pg < 25);
    const ln: any = { lines: all };
    const lps = (ln.lines || []).filter((l: any) => /^03[0-9A-F]{38}$/i.test(l.currency) && Number(l.balance) > 0);
    const out: Pos[] = [];
    for (const l of lps) {
      try {
        const r: any = await req('amm_info', { amm_account: l.account, ledger_index: 'validated' }), a = r.amm; if (!a) continue;
        const kA = kOf(a.amount), kB = kOf(a.amount2), b = basis(PFm.hist.evs(), `${l.currency}|${l.account}`, kA, kB);
        out.push({ amm: l.account, keyA: kA, keyB: kB, nameA: nOf(kA), nameB: nOf(kB), rA: qOf(a.amount), rB: qOf(a.amount2), lp: Number(l.balance), lpTotal: Number(a.lp_token.value), fee: Number(a.trading_fee || 0) / 1000, ...b });
      } catch { /* skip a pool that cannot be read */ }
    }
    ST.pos = out;
    try { const s = await M.snapshot(); ST.usdPerNative = s.usdPerNative; const p: Record<string, number | null> = { native: 1 }; for (const q of out) for (const k of [q.keyA, q.keyB]) p[k] = k === 'native' ? 1 : s.px.get(k) ?? null; ST.px = p; } catch { /* prices unavailable */ }
    ST.loadedAt = Date.now();
  } catch (e: any) { ST.err = String(e?.message || e); }
  ST.busy = false; paint();
  if (ST.again) { ST.again = false; void load(); }
}
const cls = (n: number | null) => (n == null ? 'mut' : n >= 0 ? 'up' : 'dn');
const sg = (n: number | null, d = 4) => (n == null ? '–' : (n >= 0 ? '+' : '') + fmt(n, d));
const u = (n: number | null) => (n != null && ST.usdPerNative != null ? usd(n * ST.usdPerNative) : '');
const CHIP: Record<Level, [string, string]> = { ok: ['All good', '#34d399'], watch: ['Keep watching', '#ffcf6b'], act: ['Act soon', '#ff6b7a'] };
export function shell() { return `${PFm.PF_CSS}${LK.LK_CSS}<style>@media(max-width:700px){.pf .pc{padding:.9rem;overflow-x:auto;border-radius:22px}.pf .pc *{min-width:0}}.pf .pc{border-radius:28px;padding:1.3rem 1.4rem;margin-top:1rem;background:linear-gradient(145deg,#101a2e,#0d121b 60%);border:1px solid #2f7bff40;box-shadow:0 20px 50px #0007}.pf .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr));gap:.8rem;margin:1rem 0}.pf .grid .k{color:var(--m);font-size:.76rem}.pf .grid .v{font-weight:800;font-size:1.1rem;margin-top:.15rem}.pf .chip{display:inline-block;padding:.2rem .7rem;border-radius:99px;font-size:.78rem;font-weight:700}.pf .bar{height:10px;border-radius:6px;background:#ffffff14;overflow:hidden;margin:.25rem 0}.pf .bar i{display:block;height:100%}.pf input.n{background:#0a0f18;border:1px solid var(--l);color:var(--t);border-radius:10px;padding:.35rem .5rem;width:5rem}</style><div class="pf lk lk-aqua fullpg" id="lpd"></div>`; }
function paint() {
  const el = $('lpd'); if (!el) return;
  if (!ctx.account()) { el.innerHTML = '<h2>Pool dashboard</h2><div class="sub">Open a wallet to see your liquidity positions.</div>'; return; }
  const nat = ctx.native(), mem = tvlMem(), rows = ST.pos.map((p: Pos) => { const pA = ST.px[p.keyA] ?? null, pB = ST.px[p.keyB] ?? null, c = calc(p, pA, pB), tvl = pA != null && pB != null ? p.rA * pA + p.rB * pB : null, al = alerts(c, tvl, mem[p.amm] ? mem[p.amm].v : null, ST.cfg); return { p, c, tvl, al }; });
  const tot = rows.reduce((a: number, r: any) => a + (r.c.poolValue ?? 0), 0), fees = rows.reduce((a: number, r: any) => a + (r.c.fees ?? 0), 0), diff = rows.reduce((a: number, r: any) => a + (r.c.diff ?? 0), 0), act = rows.filter((r: any) => r.al.level !== 'ok').length;
  const pn = (r: any) => r.p.nameA + ' / ' + r.p.nameB, share = (r: any) => (r.p.lpTotal > 0 ? r.p.lp / r.p.lpTotal * 100 : 0), avgShare = rows.length ? rows.reduce((a: number, r: any) => a + share(r), 0) / rows.length : 0, avgFee = rows.length ? rows.reduce((a: number, r: any) => a + (Number(r.p.fee) || 0), 0) / rows.length : 0, big = [...rows].sort((x: any, y: any) => (y.c.poolValue ?? 0) - (x.c.poolValue ?? 0))[0], topFee = [...rows].sort((x: any, y: any) => (y.c.fees ?? 0) - (x.c.fees ?? 0))[0], health = { ok: rows.filter((r: any) => r.al.level === 'ok').length, watch: rows.filter((r: any) => r.al.level === 'watch').length, act: rows.filter((r: any) => r.al.level === 'act').length };
  el.innerHTML = `<div class="kick">Liquidity</div><h2>Pool dashboard</h2><div class="sub">Your liquidity positions, worked out from the ledger and the live pool. Values in ${esc(nat)}.</div>
  <div class="hero" style="grid-template-columns:1fr"><div class="vault"><small>In pools now</small><div class="big">${fmt(tot, 4)} <span class="un">${esc(nat)}</span></div><small>${u(tot) ? '≈ ' + u(tot) : ''} · ${rows.length} position${rows.length === 1 ? '' : 's'}</small></div>
</div>
  ${LK.kpis([['Fees earned', `<span class="up">${sg(fees)}</span>`, (u(fees) || 'estimate') ], ['Against holding', `<span class="${cls(diff)}">${sg(diff)}</span>`, 'fees included'], ['Needs a look', `<span class="${act ? 'dn' : 'up'}">${act}</span>`, act ? 'positions with an alert' : 'all positions fine'], ['Pools joined', String(rows.length), 'full-range pools'], ['Avg pool share', rows.length ? fmt(avgShare, 3) + '%' : '–', 'of each pool you own'], ['Biggest pool', big ? esc(pn(big)) : '–', big ? fmt(big.c.poolValue ?? 0, 2) + ' ' + esc(nat) : ''], ['Best earner', topFee ? esc(pn(topFee)) : '–', topFee ? sg(topFee.c.fees ?? 0, 4) : ''], ['Avg trading fee', rows.length ? fmt(avgFee, 2) + '%' : '–', 'charged by the pools']])}
  <div class="lkg three">${LK.panel('Where your liquidity is', 'worth now, ' + nat, LK.donut(rows.filter((r: any) => (r.c.poolValue ?? 0) > 0).map((r: any) => ({ l: pn(r), v: fmt(r.c.poolValue, 2), n: r.c.poolValue })), rows.length + ' pools'))}${LK.panel('Fees earned', 'estimate, ' + nat, LK.hbars(rows.map((r: any) => ({ l: pn(r), v: sg(r.c.fees ?? 0, 4), n: Math.abs(r.c.fees ?? 0) }))))}${LK.panel('Pool vs simply holding', 'difference, ' + nat, LK.hbars(rows.map((r: any) => ({ l: pn(r), v: sg(r.c.diff ?? 0, 4), n: Math.abs(r.c.diff ?? 0) }))))}${LK.panel('Your share of each pool', 'percent owned', LK.hbars(rows.map((r: any) => ({ l: pn(r), v: fmt(share(r), 4) + '%', n: share(r) }))))}${LK.panel('Pool size (TVL)', nat, LK.hbars(rows.map((r: any) => ({ l: pn(r), v: r.tvl == null ? '–' : fmt(r.tvl, 2), n: r.tvl ?? 0 }))))}${LK.panel('Position health', 'alert status', LK.donut([{ l: 'All good', v: String(health.ok), n: health.ok }, { l: 'Keep watching', v: String(health.watch), n: health.watch }, { l: 'Act soon', v: String(health.act), n: health.act }], act ? act + ' to check' : 'all fine'))}</div>
  ${ST.err ? `<div class="dn" style="margin-top:.8rem">${esc(ST.err)}</div>` : ''}
  ${ST.busy && !rows.length ? '<div class="card mut">Reading your pool positions and ledger history…</div>' : ''}
  ${!ST.busy && !rows.length ? '<div class="card mut">You do not hold any pool tokens on this account yet. Add liquidity from the Pools page and it will show up here.</div>' : ''}
  ${rows.map(({ p, c, tvl, al }: any) => { const [t, col] = CHIP[al.level as Level], hv = c.holdValue, pv = c.poolValue, mx = Math.max(hv ?? 0, pv ?? 0) || 1; return `<div class="pc"><div style="display:flex;justify-content:space-between;gap:.6rem;flex-wrap:wrap;align-items:center"><div><b style="font-size:1.2rem">${esc(p.nameA)} / ${esc(p.nameB)}</b> <span class="mut">pool fee ${fmt(p.fee, 3)}% · your share ${fmt(c.share * 100, 4)}%</span></div><span class="chip" style="background:${col}30;color:${col}">${t}</span></div>
    <div class="grid"><div><div class="k">You own now</div><div class="v">${fmt(c.xA, 4)} ${esc(p.nameA)}<br>${fmt(c.xB, 4)} ${esc(p.nameB)}</div></div><div><div class="k">Worth now</div><div class="v">${c.poolValue == null ? '–' : fmt(c.poolValue, 4) + ' ' + esc(nat)}</div><div class="mut">${u(c.poolValue)}</div></div><div><div class="k">Fees earned (est.)</div><div class="v up">${sg(c.fees)}</div><div class="mut">${c.feePerDay != null ? '≈ ' + fmt(c.feePerDay, 4) + ' ' + esc(nat) + ' a day' : ''}</div></div><div><div class="k">Loss from price moves</div><div class="v ${cls(c.priceLoss)}">${sg(c.priceLoss)}</div></div><div><div class="k">Against holding</div><div class="v ${cls(c.diff)}">${sg(c.diff)}</div><div class="mut">${hv ? sg(c.diff == null ? null : c.diff / hv * 100, 2) + '%' : ''}</div></div><div><div class="k">Price vs when you joined</div><div class="v ${cls(c.driftPct == null ? null : -Math.abs(c.driftPct))}">${c.driftPct == null ? '–' : fmtp(c.driftPct)}</div><div class="mut">${c.entry ? 'joined at ' + fmt(c.entry, 6) + ', now ' + fmt(c.price, 6) : ''}</div></div></div>
    <div class="mut" style="font-size:.78rem">If you had just held <b>${hv == null ? '–' : fmt(hv, 4)}</b> · in the pool <b>${pv == null ? '–' : fmt(pv, 4)}</b></div><div class="bar"><i style="width:${hv ? hv / mx * 100 : 0}%;background:#8d9bb0"></i></div><div class="bar"><i style="width:${pv ? pv / mx * 100 : 0}%;background:${col}"></i></div>
    <div style="margin:.6rem 0">${al.msgs.map((m: string) => `<div style="color:${col};font-size:.88rem;margin:.15rem 0">• ${esc(m)}</div>`).join('')}</div>
    <button onclick="window.lpd.add('${esc(p.amm)}')">Add liquidity</button> <button class="g" onclick="window.lpd.out('${esc(p.amm)}')">Withdraw</button></div>`; }).join('')}
  <div class="card"><b>Alert settings</b><div class="mut" style="font-size:.82rem;margin:.3rem 0">Alert when the price is <input class="n" id="lpd_d" value="${ST.cfg.driftPct}">% away from where you joined, or the pool shrinks by <input class="n" id="lpd_t" value="${ST.cfg.tvlDropPct}">% <button class="g" onclick="window.lpd.cfg()">Save</button> <button class="g" onclick="window.lpd.reload()">${ST.busy ? 'Reading…' : 'Refresh'}</button> <button class="g" onclick="window.lpd.full()">Load full history</button></div></div>
  <div class="card"><b>How this is worked out</b><ul class="mut" style="line-height:1.6;font-size:.85rem;margin:.5rem 0 0 1.1rem"><li><b>Pools here are full-range.</b> There is no price range to move, so the alert watches what a range protects you from: the price drifting away from where you joined, fees losing to price moves, and the pool losing depth.</li><li><b>What you put in</b> comes from your deposits and withdrawals in the ledger. A withdrawal reduces it in proportion.</li><li><b>Against holding</b> compares what you own now with what the same deposited tokens would be worth if you had kept them. It includes fees.</li><li><b>Fees earned</b> is an estimate: how much more you own than a pool with no fees would give at today’s price. Pool fees stay inside the pool until you withdraw.</li><li>If part of your history is not loaded, some positions may show no deposit. Press <b>Load full history</b>. This is a record to help you, not advice.</li></ul></div>`;
  if (ST.loadedAt && !ST.busy) { const m = tvlMem(); let ch = false; for (const r of rows) if (r.tvl != null && (!m[r.p.amm] || Date.now() - m[r.p.amm].t > 864e5)) { m[r.p.amm] = { v: r.tvl, t: Date.now() }; ch = true; } if (ch) try { localStorage.setItem(TV, JSON.stringify(m)); } catch { /* storage unavailable */ } }
}
export const lpdApi = {
  add(a: string) { void lpOpen.deposit(a); }, out(a: string) { void lpOpen.withdraw(a); },
  cfg() { const g = (id: string) => Number((document.getElementById(id) as HTMLInputElement | null)?.value || 0); const d = g('lpd_d'), t = g('lpd_t'); try { localStorage.setItem(CF, JSON.stringify({ driftPct: d > 0 ? d : DEF.driftPct, tvlDropPct: t > 0 ? t : DEF.tvlDropPct })); } catch { /* storage unavailable */ } ST.cfg = cfgLoad(); paint(); },
  reload() { void load(); }, full() { void PFm.hist.load(true).then(() => load()); },
};
let timer: any = 0;
export function mount() { clearInterval(timer); paint(); void load(); timer = setInterval(() => { if (!$('lpd')) { clearInterval(timer); return; } void load(); }, 60000); }
export function unmount() { clearInterval(timer); }
