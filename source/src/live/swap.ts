// SWAP: pick any token and any other token. The page searches every route (a direct pool, the order book, or two hops through the main assets),
// shows each route with its estimate, and sends the best one. Direct trades go out as an immediate-or-cancel offer; two-hop trades as a
// cross-currency payment to yourself with an explicit path and a minimum amount, so the price can never be worse than what you accepted.
import { ctx } from './ctx.ts';
import * as M from './market.ts';
import * as PM from './procmodal.ts';
import { Asset, NATIVE, akey, amtTx, esc, fmt, hexName, isNative, issueOf, short, usd, fromKey } from './util.ts';
import { info } from './chain.ts';
import * as SG from './swapguard.ts';
import * as DPx from './dexpro.ts';

interface Hop { from: Asset; to: Asset; out: number; impact: number; feePct: number; src: string }
export interface Route { id: string; label: string; hops: Hop[]; out: number; impact: number; feePct: number; via: Asset | null }
interface Row { a: Asset; bal: number }

const S: any = { from: NATIVE as Asset, to: null as Asset | null, amt: '', slip: 1, custom: '', routes: [] as Route[], pick: 0, busy: false, err: '', loadedAt: 0, rows: [] as Row[], snap: null as M.Snap | null, refs: [] as M.PoolRef[], native: 0, lines: [] as any[], q: '', picking: '', tq: 0, age: 0, msg: '', spin: 0, extra: [] as Asset[], splitQ: [] as any[] };
let timer: any = 0, tick: any = 0, qSeq = 0;
const $ = (id: string) => document.getElementById(id) as HTMLInputElement | null;
const nm = (a: Asset) => M.labelOf(a);
const same = (a: Asset | null, b: Asset | null) => !!a && !!b && akey(a) === akey(b);
const num = (x: any) => { const n = parseFloat(String(x).replace(/,/g, '')); return isFinite(n) ? n : 0; };
const balOf = (a: Asset) => (isNative(a) ? S.native : (S.lines.find((l: any) => l.currency === a.c && l.account === a.i) || { balance: 0 }).balance * 1 || 0);
const px = (a: Asset): number | null => { const s: M.Snap | null = S.snap; if (!s || s.usdPerNative == null) return null; if (isNative(a)) return s.usdPerNative; const p = s.px.get(akey(a)); return p == null ? null : p * s.usdPerNative; };
const usdTxt = (a: Asset, n: number) => { const p = px(a); return p == null ? '' : '≈ ' + usd(p * n); };
const mkt = (base: Asset, quote: Asset): M.Market => ({ id: M.marketId(base, quote), base, quote, label: nm(base) + '/' + nm(quote), pool: null });
const iconBg = (a: Asset) => { let h = 0; for (const c of akey(a)) h = (h * 31 + c.charCodeAt(0)) % 360; return isNative(a) ? 'linear-gradient(135deg,#34f5a4,#7c6cff)' : `linear-gradient(135deg,hsl(${h} 85% 62%),hsl(${(h + 60) % 360} 80% 52%))`; };
const coin = (a: Asset, s = 2) => `<span class="swc" style="width:${s}rem;height:${s}rem;background:${iconBg(a)}">${esc(nm(a).slice(0, 2).toUpperCase())}</span>`;

async function hop(from: Asset, to: Asset, x: number): Promise<Hop | null> {
  if (!(x > 0)) return null;
  const q = await M.quote(mkt(to, from), 'buy', x).catch(() => null);
  return q && q.out > 0 ? { from, to, out: q.out, impact: q.impact, feePct: q.feePct, src: q.src } : null;
}
/** every sensible route for this trade, best first */
export async function findRoutes(from: Asset, to: Asset, x: number): Promise<Route[]> {
  const refs = await M.poolRefs(); S.refs = refs;
  const mids = new Map<string, Asset>(); const add = (a: Asset) => { if (!M.isOldUsd(a) && !same(a, from) && !same(a, to)) mids.set(akey(a), a); };
  add(NATIVE); if (S.snap && S.snap.usdKey) add(fromKey(S.snap.usdKey));
  const deg = new Map<string, number>(); for (const p of refs) for (const a of [p.a, p.b]) deg.set(akey(a), (deg.get(akey(a)) || 0) + 1);
  [...deg.entries()].sort((p, q) => q[1] - p[1]).slice(0, 4).forEach(([k]) => add(fromKey(k)));
  const out: Route[] = [];
  const d = await hop(from, to, x);
  if (d) out.push({ id: 'direct', label: 'Direct', hops: [d], out: d.out, impact: d.impact, feePct: d.feePct, via: null });
  await Promise.all([...mids.values()].map(async v => {
    const h1 = await hop(from, v, x); if (!h1) return; const h2 = await hop(v, to, h1.out); if (!h2) return;
    out.push({ id: 'via:' + akey(v), label: 'via ' + nm(v), hops: [h1, h2], out: h2.out, impact: 1 - (1 - h1.impact) * (1 - h2.impact), feePct: h1.feePct + h2.feePct, via: v });
  }));
  return out.sort((a, b) => b.out - a.out);
}

async function loadBase() {
  const me = ctx.account(); if (!me) return;
  try { const r = await ctx.req('account_info', { account: me, ledger_index: 'validated' }); S.native = Number(r.account_data.Balance) / 1e6; } catch { S.native = 0; }
  try { const r = await ctx.req('account_lines', { account: me, limit: 400 }); S.lines = r.lines || []; } catch { S.lines = []; }
  try { S.snap = await M.snapshot(); } catch { /* prices unavailable */ }
  try { S.refs = await M.poolRefs(); } catch { S.refs = []; }
  const seen = new Map<string, Asset>(); seen.set('native', NATIVE);
  for (const l of S.lines) { const a: Asset = { c: l.currency, i: l.account }; seen.set(akey(a), a); }
  for (const p of S.refs) { seen.set(akey(p.a), p.a); seen.set(akey(p.b), p.b); }
  try { for (const a of await M.discoverTokens()) seen.set(akey(a), a); } catch { /* ignore */ }
  S.rows = [...seen.values()].filter(a => !M.isOldUsd(a)).map(a => ({ a, bal: balOf(a) }));
  if (S.to && M.isOldUsd(S.to)) S.to = null; if (M.isOldUsd(S.from)) S.from = NATIVE; S.extra = S.extra.filter((a: Asset) => !M.isOldUsd(a));
  if (!S.to) { const t = S.rows.find((r: Row) => !isNative(r.a) && /usd/i.test(nm(r.a))) || S.rows.find((r: Row) => !isNative(r.a)); if (t) S.to = t.a; }
}
async function requote() {
  const my = ++qSeq, x = num(S.amt);
  if (!S.to || !(x > 0) || same(S.from, S.to)) { S.routes = []; S.err = ''; paintEst(); return; }
  S.spin = 1; paintEst();
  try { const r = await findRoutes(S.from, S.to, x); if (my !== qSeq) return; S.routes = r; S.pick = Math.min(S.pick, Math.max(0, r.length - 1)); S.err = r.length ? '' : 'No route found for this pair. Neither a pool nor the order book can fill it.'; S.age = 0; void splitQuote(); }
  catch (e: any) { if (my !== qSeq) return; S.routes = []; S.err = String(e.message || e); }
  S.spin = 0; paintEst();
}
async function splitQuote() {
  const t = ALLT(), x = num(S.amt); S.splitQ = [];
  if (t.length < 2 || !(x > 0)) { paintForm(); return; }
  const out: number[] = [];
  for (const a of t) { try { const r = await findRoutes(S.from, a, x / t.length); out.push(r[0] ? r[0].out : 0); } catch { out.push(0); } }
  S.splitQ = out; paintForm();
}
const slip = () => (S.custom !== '' ? Math.max(0.01, Math.min(50, num(S.custom))) : S.slip);
const best = (): Route | null => S.routes[S.pick] || null;

/* ------------------------------ view ------------------------------ */
const CSS = `<style>
.swp{max-width:1080px;margin:0 auto;position:relative}.swp::before{content:"";position:absolute;inset:-4rem -2rem auto;height:26rem;background:radial-gradient(40% 60% at 25% 20%,rgba(124,108,255,.28),transparent 70%),radial-gradient(40% 60% at 80% 10%,rgba(52,245,164,.18),transparent 70%),radial-gradient(35% 50% at 55% 60%,rgba(255,106,160,.12),transparent 70%);pointer-events:none;filter:blur(8px);z-index:0}
.swp>*{position:relative;z-index:1}.swh{display:flex;align-items:flex-end;justify-content:space-between;gap:1rem;flex-wrap:wrap;margin-bottom:1rem}
.swh h2{margin:0;font-size:1.9rem;letter-spacing:.04em;background:linear-gradient(100deg,#fff,#9be9ff 45%,#b8a6ff);-webkit-background-clip:text;background-clip:text;color:transparent}
.swg{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:1rem}@media(max-width:860px){.swg{grid-template-columns:1fr}}
.swcard{background:linear-gradient(180deg,rgba(26,22,52,.86),rgba(12,10,28,.9));border:1px solid rgba(160,140,255,.28);border-radius:26px;padding:1.1rem;box-shadow:0 30px 80px -30px rgba(124,108,255,.5),inset 0 1px 0 rgba(255,255,255,.06);backdrop-filter:blur(10px)}
.swbox{background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.08);border-radius:20px;padding:.9rem 1rem;transition:.2s}.swbox:focus-within{border-color:rgba(155,233,255,.55);box-shadow:0 0 0 3px rgba(155,233,255,.1)}
.swtop{display:flex;justify-content:space-between;align-items:center;font-size:.8rem;color:var(--mut,#9aa3d0);margin-bottom:.4rem;gap:.5rem;flex-wrap:wrap}
.swin{display:flex;align-items:center;gap:.6rem}.swin input{flex:1;min-width:0;background:none;border:0;outline:0;font-size:1.9rem;font-weight:700;color:inherit;padding:0;width:100%}
.swtok{display:flex;align-items:center;gap:.5rem;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.12);border-radius:999px;padding:.35rem .7rem .35rem .4rem;cursor:pointer;font-weight:700;white-space:nowrap;color:inherit}.swtok:hover{background:rgba(255,255,255,.12)}
.swc{display:inline-grid;place-items:center;border-radius:50%;font-weight:800;font-size:.7rem;color:#06101a;flex:none}
.swflip{display:grid;place-items:center;width:2.6rem;height:2.6rem;margin:-.7rem auto;border-radius:50%;background:linear-gradient(135deg,#7c6cff,#34f5a4);border:4px solid #0d0b20;cursor:pointer;position:relative;z-index:2;font-size:1.1rem;color:#06101a;transition:transform .35s}.swflip:hover{transform:rotate(180deg)}
.swchips{display:flex;gap:.35rem;flex-wrap:wrap}.swchips button{padding:.2rem .6rem;font-size:.75rem;border-radius:999px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.1);color:inherit;cursor:pointer}.swchips button.on{background:rgba(124,108,255,.35);border-color:#a99bff}
.swgo{width:100%;margin-top:.9rem;padding:1rem;border-radius:18px;border:0;font-weight:800;font-size:1.05rem;cursor:pointer;color:#06101a;background:linear-gradient(100deg,#34f5a4,#7ad7ff 55%,#b8a6ff);background-size:200% 100%;transition:.4s;box-shadow:0 14px 40px -14px rgba(52,245,164,.6)}.swgo:hover:not(:disabled){background-position:100% 0;transform:translateY(-1px)}.swgo:disabled{opacity:.45;cursor:not-allowed;box-shadow:none}
.sest{display:grid;gap:.15rem;margin-top:.8rem;font-size:.88rem}.sest .r{display:flex;justify-content:space-between;gap:1rem;padding:.38rem 0;border-top:1px solid rgba(255,255,255,.06)}.sest .r span:first-child{color:var(--mut,#9aa3d0)}
.swrt{display:flex;align-items:center;gap:.25rem;overflow-x:auto;padding:.9rem .2rem;scrollbar-width:none}.swrt::-webkit-scrollbar{display:none}
.swn{display:flex;flex-direction:column;align-items:center;gap:.25rem;font-size:.72rem;font-weight:700;flex:none}.swlk{flex:1 0 3.2rem;min-width:3.2rem;height:2px;position:relative;background:linear-gradient(90deg,#7c6cff55,#34f5a455);border-radius:2px;margin-bottom:1.2rem}
.swlk i{position:absolute;top:-3px;width:8px;height:8px;border-radius:50%;background:#9be9ff;box-shadow:0 0 12px #9be9ff;animation:swrun 1.9s linear infinite}.swlk small{position:absolute;top:.5rem;left:0;right:0;text-align:center;font-size:.66rem;color:var(--mut,#9aa3d0);white-space:nowrap}
@keyframes swrun{from{left:0}to{left:calc(100% - 8px)}}@media(prefers-reduced-motion:reduce){.swlk i{animation:none;left:calc(50% - 4px)}}
.swrc{display:flex;flex-direction:column;gap:.5rem;margin-top:.4rem;max-height:15.5rem;overflow-y:auto;overscroll-behavior:contain;padding-right:.2rem}.swcnt{font-size:.74rem;font-weight:700;padding:.15rem .55rem;border-radius:999px;background:rgba(255,255,255,.08);margin-left:.4rem}.swxt{display:flex;flex-wrap:wrap;gap:.4rem;margin:.6rem 0 0}.swxt span{display:inline-flex;align-items:center;gap:.35rem;padding:.25rem .3rem .25rem .5rem;border-radius:999px;background:rgba(255,255,255,.07);font-size:.8rem}.swxt button{border:0;background:none;color:inherit;cursor:pointer;font-size:1rem;line-height:1;opacity:.7}.swadd{margin-top:.6rem;width:100%;padding:.55rem;border-radius:14px;border:1px dashed rgba(255,255,255,.22);background:none;color:inherit;cursor:pointer;font-size:.85rem}.swrr{display:flex;justify-content:space-between;align-items:center;gap:.6rem;padding:.7rem .85rem;border-radius:16px;background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.08);cursor:pointer;transition:.2s;color:inherit;text-align:left;width:100%;font:inherit}.swrr:hover{border-color:rgba(155,233,255,.4)}.swrr.on{border-color:#34f5a4;background:linear-gradient(100deg,rgba(52,245,164,.12),rgba(124,108,255,.1))}
.swbad{font-size:.65rem;font-weight:800;padding:.12rem .5rem;border-radius:999px;background:#34f5a4;color:#06101a;margin-left:.4rem}
.swgau{height:8px;border-radius:9px;background:linear-gradient(90deg,#34f5a4,#fcd34d 40%,#f87171);position:relative;margin:.3rem 0 .1rem;opacity:.9}.swgau i{position:absolute;top:-4px;width:4px;height:16px;border-radius:3px;background:#fff;box-shadow:0 0 8px #fff}
.swring{width:20px;height:20px;transform:rotate(-90deg)}.swspin{display:inline-block;width:.8rem;height:.8rem;border-radius:50%;border:2px solid rgba(255,255,255,.2);border-top-color:#9be9ff;animation:swsp .8s linear infinite}@keyframes swsp{to{transform:rotate(360deg)}}
.swpk{max-height:62vh;display:flex;flex-direction:column}.swpk input{width:100%;margin:.6rem 0}.swpl{overflow:auto;display:grid;gap:.2rem;flex:1;min-height:0}.swpr{display:flex;align-items:center;gap:.7rem;padding:.55rem .6rem;border-radius:14px;background:none;border:0;color:inherit;text-align:left;cursor:pointer;font:inherit}.swpr:hover{background:rgba(255,255,255,.07)}.swpr .b{margin-left:auto;text-align:right;font-size:.85rem}
.swerr{color:#fca5a5;font-size:.86rem;margin-top:.6rem}.swmsg{font-size:.86rem;margin-top:.6rem;color:#9be9ff}
</style>`;
export function shell() { return `${CSS}<div class="swp" id="sw_root"><div class="swh"><div><h2>SWAP</h2><div class="mut" style="font-size:.9rem;margin-top:.2rem">Any token for any token. Every route searched, the best one sent.</div></div><div id="sw_stat" class="mut" style="font-size:.8rem"></div></div><div class="swg"><div class="swcard" id="sw_form"></div><div class="swcard" id="sw_est"></div></div></div>`; }
const ALLT = () => [S.to, ...S.extra].filter(Boolean) as Asset[];
function splitUi() {
  if (!S.to) return '';
  const n = ALLT().length, x = num(S.amt);
  const chips = S.extra.map((a: Asset, i: number) => { const q = S.splitQ[i + 1]; return `<span>${coin(a, 1.2)}${esc(nm(a))}${q ? ' <small class="mut">≈ ' + fmt(q, 6) + '</small>' : ''}<button title="Remove" onclick="window.sw.dropX(${i})">×</button></span>`; }).join('');
  const per = n > 1 && x > 0 ? `<div class="mut" style="font-size:.78rem;margin-top:.5rem">Your ${fmt(x)} ${esc(nm(S.from))} is split equally: ${fmt(x / n, 6)} into each of ${n} tokens, each on its own best route.</div>` : '';
  return `<div class="swtop" style="margin:.7rem 0 0"><span>Receive in ${n} of 10 tokens</span></div>${chips ? `<div class="swxt">${chips}</div>` : ''}${n < 10 ? `<button class="swadd" onclick="window.sw.pickOpen('extra')">+ Add another token (${n}/10)</button>` : ''}${per}`;
}
function paintForm() {
  const el = $('sw_form'); if (!el) return; const a = document.activeElement as HTMLElement | null; const keep = a && a.id === 'sw_amt' ? (a as HTMLInputElement).selectionStart : null;
  const x = num(S.amt), r = best(), p = (s: number) => `<button class="${S.custom === '' && S.slip === s ? 'on' : ''}" onclick="window.sw.slip(${s})">${s}%</button>`;
  const outTxt = r ? fmt(r.out, 8) : '', usdIn = x > 0 ? usdTxt(S.from, x) : '', usdOut = r && S.to ? usdTxt(S.to, r.out) : '';
  el.innerHTML = `<div class="swbox"><div class="swtop"><span>You pay</span><span class="swchips"><button onclick="window.sw.frac(.25)">25%</button><button onclick="window.sw.frac(.5)">50%</button><button onclick="window.sw.frac(.75)">75%</button><button onclick="window.sw.frac(1)">Max</button></span></div>
    <div class="swin"><input id="sw_amt" inputmode="decimal" placeholder="0.0" value="${esc(S.amt)}" oninput="window.sw.type(this.value)" autocomplete="off"><button class="swtok" onclick="window.sw.pickOpen('from')">${coin(S.from, 1.6)}${esc(nm(S.from))} ▾</button></div>
    <div class="swtop" style="margin:.4rem 0 0"><span>${usdIn}</span><span>Balance ${fmt(balOf(S.from))}</span></div></div>
    <div class="swflip" title="Swap the two tokens" onclick="window.sw.flip()">⇅</div>
    <div class="swbox"><div class="swtop"><span>You receive (estimate)</span></div>
    <div class="swin"><input id="sw_out" readonly placeholder="0.0" value="${esc(outTxt)}" tabindex="-1"><button class="swtok" onclick="window.sw.pickOpen('to')">${S.to ? coin(S.to, 1.6) + esc(nm(S.to)) : 'Select token'} ▾</button></div>
    <div class="swtop" style="margin:.4rem 0 0"><span>${usdOut}</span><span>${S.to ? 'Balance ' + fmt(balOf(S.to)) : ''}</span></div></div>
    ${splitUi()}
    <div class="swtop" style="margin:.9rem 0 .3rem"><span>Slippage tolerance</span><span class="swchips">${[0.1, 0.5, 1, 3].map(p).join('')}<input id="sw_cs" placeholder="Custom %" value="${esc(S.custom)}" inputmode="decimal" style="width:5.4rem;padding:.15rem .5rem;font-size:.75rem;border-radius:999px" oninput="window.sw.cslip(this.value)"></span></div>
    <button class="swgo" id="sw_go" ${S.busy || !r || !(x > 0) ? 'disabled' : ''} onclick="window.sw.go()">${S.busy ? 'Working…' : !ctx.account() ? 'Open a wallet' : !S.to ? 'Choose a token to receive' : same(S.from, S.to) ? 'Pick two different tokens' : !(x > 0) ? 'Enter an amount' : S.err ? 'No route' : !r ? 'Finding the best route…' : x > balOf(S.from) + 1e-9 ? 'Not enough ' + nm(S.from) : 'Review swap'}</button>
    ${S.msg ? `<div class="swmsg">${S.msg}</div>` : ''}`;
  const i = $('sw_amt'); if (i && keep != null && document.activeElement !== i) { /* keep typing focus */ } if (a && a.id === 'sw_amt' && i) { i.focus(); i.setSelectionRange(keep, keep); }
}
function routeViz(r: Route) {
  const nodes: Asset[] = [r.hops[0].from, ...r.hops.map(h => h.to)];
  return `<div class="swrt">${nodes.map((a, i) => `<div class="swn">${coin(a, 2.2)}<span>${esc(nm(a))}</span></div>${i < r.hops.length ? `<div class="swlk"><i></i><small>${esc(r.hops[i].src)}${r.hops[i].feePct ? ' · ' + r.hops[i].feePct + '%' : ''}</small></div>` : ''}`).join('')}</div>`;
}
const routeBest = (): Route => S.routes[0];
let DUE: string[] = [];
let ruleTimer: any = 0, ruleBusy = false;
async function checkRules() {
  if (ruleBusy || !$('sw_root') || S.busy) return; ruleBusy = true;
  try { const rl = SG.rules(), due: string[] = []; for (const r of rl) { if (!r.on) continue; const a = fromKey(r.from), b = fromKey(r.to), q = (await findRoutes(a, b, r.amount))[0]; if (q && SG.ruleDue(r, q.out / r.amount)) due.push(`Rule due: ${esc(SG.ruleText(r))}. <button class="sm" onclick="window.sw.useRule('${esc(r.id)}')">Open the swap</button>`); } if (JSON.stringify(due) !== JSON.stringify(DUE)) { DUE = due; paintEst(); } } catch { /* try again next time */ }
  ruleBusy = false;
}
const TOK: Record<string, number | null> = {};
function guardWarns(r: Route, x: number): string[] {
  const to = S.to as Asset, w: string[] = [];
  if (!isNative(to)) {
    const k = akey(to);
    if (!(k in TOK)) { TOK[k] = null; ctx.req('account_info', { account: to.i, ledger_index: 'validated' }).then((a: any) => { TOK[k] = a && a.account_data ? a.account_data.Flags >>> 0 : null; paintEst(); }).catch(() => {}); }
    w.push(...SG.tokenScreen(nm(to), S.rows.map((q: Row) => nm(q.a)), TOK[k]));
  }
  const d = SG.dustLeft(balOf(S.from), x, px(S.from)); if (d) w.push(d.replace('this token', nm(S.from)));
  return w;
}
async function paintEst() {
  paintForm();
  const el = $('sw_est'); if (!el) return; const r = best(), x = num(S.amt);
  const stat = $('sw_stat'); if (stat) stat.innerHTML = S.spin ? '<span class="swspin"></span> Searching routes…' : S.routes.length ? `${S.routes.length} route${S.routes.length > 1 ? 's' : ''} found · updated ${S.age}s ago` : '';
  if (!r || !S.to) { el.innerHTML = `<div style="font-weight:800;margin-bottom:.4rem">Route and estimate</div><div class="mut">${S.err ? `<span class="swerr">${esc(S.err)}</span>` : 'Enter an amount to see the best route, the price you get and what it costs.'}</div>`; return; }
  const m = slip() / 100, min = r.out * (1 - m), rate = r.out / x, inv = x / r.out, feeAmt = x * (1 - r.hops.reduce((p, h) => p * (1 - h.feePct / 100), 1));
  const p1 = px(S.from), p2 = px(S.to), mkt = p1 != null && p2 != null && p2 > 0 ? p1 / p2 : null, vs = mkt ? (rate / mkt - 1) * 100 : null;
  const inf = await info().catch(() => null), nf = inf ? fmt(inf.baseFee, 6) + ' ' + ctx.native() : '–';
  const need = !isNative(S.to) && !S.lines.some((l: any) => l.currency === (S.to as Asset).c && l.account === (S.to as Asset).i);
  const second = S.routes.find((q: Route, i: number) => i !== S.pick);
  const gain = second && S.pick === 0 && second.out > 0 ? (r.out / second.out - 1) * 100 : null;
  const gp = Math.min(100, r.impact * 100 * 12);
  el.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center"><b>Best route</b><span class="mut" style="font-size:.78rem;display:flex;align-items:center;gap:.4rem"><svg class="swring" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8" fill="none" stroke="rgba(255,255,255,.15)" stroke-width="3"/><circle cx="10" cy="10" r="8" fill="none" stroke="#9be9ff" stroke-width="3" stroke-dasharray="${(Math.max(0, 1 - S.age / 10) * 50.3).toFixed(1)} 50.3" stroke-linecap="round"/></svg>auto-refresh</span></div>
    ${routeViz(r)}
    <div class="sest">
      <div class="r"><span>Expected to receive</span><b>${fmt(r.out, 8)} ${esc(nm(S.to))} <small class="mut">${usdTxt(S.to, r.out)}</small></b></div>
      <div class="r"><span>Minimum received</span><b>${fmt(min, 8)} ${esc(nm(S.to))}</b></div>
      <div class="r"><span>Rate</span><b>1 ${esc(nm(S.from))} = ${fmt(rate)} ${esc(nm(S.to))}</b></div>
      <div class="r"><span>Inverse</span><b>1 ${esc(nm(S.to))} = ${fmt(inv)} ${esc(nm(S.from))}</b></div>
      ${vs != null && Math.abs(vs) < 50 ? `<div class="r"><span>Versus market price</span><b class="${vs >= -0.5 ? 'up' : 'dn'}">${vs >= 0 ? '+' : ''}${vs.toFixed(2)}%</b></div>` : ''}
      <div class="r"><span>Price impact</span><b class="${r.impact > 0.05 ? 'dn' : r.impact > 0.02 ? '' : 'up'}">${(r.impact * 100).toFixed(2)}%</b></div><div class="swgau"><i style="left:calc(${gp}% - 2px)"></i></div>
      <div class="r"><span>Pool and book fees</span><b>${feeAmt > 0 ? fmt(feeAmt, 6) + ' ' + esc(nm(S.from)) : 'none'}</b></div>
      <div class="r"><span>Network fee</span><b>${nf}</b></div>
      <div class="r"><span>Estimated time</span><b>about 4 seconds</b></div>
      ${need ? `<div class="r"><span>Setup</span><b>adds a ${esc(nm(S.to))} trust line first</b></div>` : ''}
    </div>
    ${r.impact > 0.05 ? `<div class="swerr">High price impact. Try a smaller amount.</div>` : ''}
    ${SG.card({ x, out: r.out, impactPct: r.impact * 100, vsMarketPct: vs, vsNextBestPct: second && S.pick !== 0 ? (r.out / routeBest().out - 1) * 100 : null, hops: r.hops.map(h => h.src), feeUsd: inf && px(NATIVE) != null ? Number(inf.baseFee) * (px(NATIVE) as number) : null, fromSym: nm(S.from), toSym: nm(S.to) }, guardWarns(r, x), SG.receipts(), { venue: SG.venueGap(S.routes.map((q: Route) => ({ out: q.out, hops: q.hops.map(h => h.src) }))), since: SG.sinceLast(SG.receipts().find(q => q.from === nm(S.from) && q.to === nm(S.to)), rate, nm(S.to), nm(S.from)), limitUsd: SG.dailyLimit() })}
    ${SG.rulesHtml(DUE, { from: nm(S.from), to: nm(S.to) })}
    <div style="font-weight:800;margin:1rem 0 .2rem">All routes<span class="swcnt">${S.routes.length} choice${S.routes.length === 1 ? '' : 's'}</span> ${gain != null && gain > 0.01 ? `<span class="swbad">+${gain.toFixed(2)}% vs next best</span>` : ''}</div>
    <div class="swrc">${S.routes.map((q: Route, i: number) => `<button class="swrr ${i === S.pick ? 'on' : ''}" onclick="window.sw.route(${i})"><span><b>${esc(q.label)}</b>${i === 0 ? '<span class="swbad">BEST</span>' : ''}<br><small class="mut">${q.hops.map(h => esc(h.src)).join(' → ')} · impact ${(q.impact * 100).toFixed(2)}%</small></span><span style="text-align:right"><b>${fmt(q.out, 6)}</b><br><small class="mut">${esc(nm(S.to))}</small></span></button>`).join('')}</div>`;
}
function openPicker(which: string) {
  S.picking = which; S.q = '';
  ctx.modal(`<div class="swpk"><h2 style="margin:0">Select a token</h2><input id="sw_pq" placeholder="Search name or issuer" oninput="window.sw.search(this.value)" autocomplete="off"><div class="swpl" id="sw_pl"></div></div>`);
  paintPicker(); setTimeout(() => $('sw_pq')?.focus(), 50);
}
function paintPicker() {
  const el = $('sw_pl'); if (!el) return; const q = S.q.toLowerCase(), other = S.picking === 'from' ? S.to : S.from, taken = ALLT();
  const rows = (S.rows as Row[]).map(r => ({ ...r, bal: balOf(r.a) })).filter(r => (S.picking === 'extra' ? !same(r.a, S.from) && !taken.some(t => same(t, r.a)) : !same(r.a, other)) && (!q || (nm(r.a) + ' ' + r.a.i).toLowerCase().includes(q))).sort((a, b) => ((px(b.a) || 0) * b.bal - (px(a.a) || 0) * a.bal) || b.bal - a.bal || nm(a.a).localeCompare(nm(b.a)));
  el.innerHTML = rows.slice(0, 120).map(r => `<button class="swpr" onclick="window.sw.choose('${esc(akey(r.a))}')">${coin(r.a, 2.1)}<span><b>${esc(nm(r.a))}</b><br><small class="mut">${isNative(r.a) ? 'Native coin' : esc(short(r.a.i, 6, 5))}</small></span><span class="b">${r.bal ? fmt(r.bal) : ''}<br><small class="mut">${r.bal && px(r.a) != null ? usd((px(r.a) as number) * r.bal) : ''}</small></span></button>`).join('') || '<div class="mut" style="padding:1rem">No tokens match.</div>';
}

/* ------------------------------ actions ------------------------------ */
export async function mount() {
  clearInterval(timer); clearInterval(tick); clearInterval(ruleTimer); ruleTimer = setInterval(() => void checkRules(), 45000); paintEst();
  await loadBase(); paintEst(); void requote();
  tick = setInterval(() => { if (!$('sw_root')) { clearInterval(tick); clearInterval(timer); return; } if (S.rows.length < 2 && ctx.account() && !S.loading) { S.loading = true; void loadBase().then(() => { S.loading = false; paintEst(); void requote(); }); } S.age++; if (S.age >= 10 && num(S.amt) > 0 && !S.busy && !document.hidden && !document.querySelector('.pm')) void requote(); else if (S.routes.length) { const s = $('sw_stat'); if (s && !S.spin) s.textContent = `${S.routes.length} route${S.routes.length > 1 ? 's' : ''} found · updated ${S.age}s ago`; } }, 1000);
}
export function wantTo(a: Asset | null) { if (a) { S.to = a; S.from = NATIVE as Asset; S.amt = ''; S.routes = []; } }
export function unmount() { clearInterval(timer); clearInterval(tick); clearInterval(ruleTimer); }
const rq = () => { clearTimeout(S.tq); S.tq = setTimeout(requote, 350); };
async function goSplit() {
  const me = ctx.account(), x = num(S.amt), t = ALLT(), each = x / t.length; if (!me || S.busy) return;
  S.busy = true; S.msg = ''; paintForm();
  try {
    const plan: { a: Asset; r: Route }[] = [];
    for (const a of t) { const rs = await findRoutes(S.from, a, each); if (!rs[0]) throw new Error('No route for ' + nm(a) + '. Remove it or change the amount.'); plan.push({ a, r: rs[0] }); }
    const m = slip() / 100;
    const ok = await PM.review({ title: `Split ${nm(S.from)} into ${t.length} tokens`, tone: 'buy', pay: { label: `${fmt(x)} ${nm(S.from)}`, sub: usdTxt(S.from, x) }, get: { label: t.map(a => nm(a)).join(' + '), sub: `${t.length} swaps, equal shares` }, warns: t.length > 1 ? ['This sends one swap per token. If a later swap fails, the earlier ones still go through.'] : [], confirm: 'Confirm split',
      rows: plan.map(p => ({ k: `${fmt(each, 6)} → ${esc(nm(p.a))}`, v: `≈ ${fmt(p.r.out, 8)} (min ${fmt(p.r.out * (1 - m), 8)})` })).concat([{ k: 'Slippage tolerance', v: slip() + '%' }] as any) });
    if (!ok) throw new Error('Cancelled.');
    const pg = PM.progress(`Splitting ${nm(S.from)}`, plan.map(p => 'Swap to ' + nm(p.a)), 'buy'); let done = 0;
    for (let i = 0; i < plan.length; i++) {
      const { a, r } = plan[i]; pg.set(i, 'run'); const min = r.out * (1 - m);
      if (!isNative(a) && !S.lines.some((l: any) => l.currency === a.c && l.account === a.i)) { const tl = await ctx.submit({ TransactionType: 'TrustSet', Account: me, LimitAmount: { currency: a.c, issuer: a.i, value: '999999999999999' } }); if (!tl.ok) { pg.fail('Trust line for ' + nm(a) + ' failed: ' + tl.msg); throw new Error('Stopped after ' + done + ' of ' + plan.length + ' swaps.'); } }
      let tx: any;
      if (r.hops.length === 1) tx = { TransactionType: 'OfferCreate', Account: me, TakerGets: amtTx(S.from, each), TakerPays: amtTx(a, min), Flags: 0x00080000 | 0x00020000 };
      else { const v = r.via as Asset; tx = { TransactionType: 'Payment', Account: me, Destination: me, Amount: amtTx(a, r.out), SendMax: amtTx(S.from, each), DeliverMin: amtTx(a, min), Flags: 0x00020000 | 0x00010000, Paths: [[isNative(v) ? { currency: 'XRP' } : { currency: v.c, issuer: v.i }]] }; }
      const res = await ctx.submit(tx); if (!res.ok) { pg.fail(nm(a) + ' swap rejected: ' + res.msg); throw new Error('Stopped after ' + done + ' of ' + plan.length + ' swaps: ' + res.msg); }
      done++; pg.set(i, 'ok', short(res.hash || '', 8, 6));
    }
    pg.done(`<div class="pm-r"><span>Split</span><b>${fmt(x)} ${esc(nm(S.from))} → ${plan.map(p => esc(nm(p.a))).join(', ')}</b></div>`);
    ctx.toast('✓ Split complete'); S.amt = ''; S.routes = []; S.splitQ = []; S.msg = `Done. ${done} swaps validated.`; await loadBase();
  } catch (e: any) { if (!/^Cancelled/.test(String(e.message))) S.err = String(e.message || e); }
  S.busy = false; paintEst();
}
async function go() {
  if (S.extra.length) return goSplit();
  const r = best(), me = ctx.account(), to = S.to as Asset | null, x = num(S.amt); if (!r || !me || !to || S.busy) return;
  S.busy = true; S.msg = ''; paintForm();
  try {
    const fresh = (await findRoutes(S.from, to, x)).find(q => q.id === r.id) || (await findRoutes(S.from, to, x))[0]; if (!fresh) throw new Error('This route is no longer available.');
    { const u = px(S.from), usd = u != null ? u * x : 0, lm = SG.limitCheck(SG.receipts(), usd, SG.dailyLimit()); if (lm) throw new Error(lm); }
    { const al = SG.allowCheck(nm(to), SG.allowList()); if (al) throw new Error(al); const u = px(S.from), usd = u != null ? u * x : 0, cl = SG.coolCheck(akey(S.from) + '>' + akey(to), usd); if (cl) throw new Error(cl); }
    if (SG.quoteMoved(r.out, fresh.out, 0.5)) throw new Error('The price moved more than 0.5% since you saw it. Check the new quote and try again.');
    const m = slip() / 100, min = fresh.out * (1 - m), inf = await info().catch(() => null), nf = inf ? fmt(inf.baseFee, 6) + ' ' + ctx.native() : '–';
    const need = !isNative(to) && !S.lines.some((l: any) => l.currency === to.c && l.account === to.i);
    const warns: string[] = []; if (fresh.impact > 0.05) warns.push(`High price impact of ${(fresh.impact * 100).toFixed(1)}%: you receive noticeably less than the market rate.`); if (isNative(S.from) && S.native - x < 1) warns.push('This leaves very little LUMA for fees and the account reserve.'); if (need) warns.push(`Your wallet has no ${nm(to)} trust line yet. It is added first (it holds a small reserve).`);
    const rate = fresh.out / x;
    const ok = await PM.review({ title: `Swap ${nm(S.from)} to ${nm(to)}`, tone: 'buy', pay: { label: `${fmt(x)} ${nm(S.from)}`, sub: usdTxt(S.from, x) }, get: { label: `≈ ${fmt(fresh.out, 8)} ${nm(to)}`, sub: usdTxt(to, fresh.out) }, warns, confirm: 'Confirm swap', rows: [
      { k: 'Route', v: esc(fresh.hops.map(h => nm(h.from)).concat(nm(to)).join(' → ')), hint: 'The path your trade takes.' }, { k: 'Filled by', v: esc(fresh.hops.map(h => h.src).join(' then ')) },
      { k: 'Rate', v: `1 ${esc(nm(S.from))} ≈ ${fmt(rate)} ${esc(nm(to))}` }, { k: 'Price impact', v: (fresh.impact * 100).toFixed(2) + '%', cls: fresh.impact > 0.02 ? 'dn' : 'up' },
      { k: 'Slippage tolerance', v: slip() + '%' }, { k: 'Minimum received', v: `${fmt(min, 8)} ${esc(nm(to))}`, hint: 'If the price moves further than your tolerance, the swap is cancelled and nothing is spent.' }, { k: 'Network fee', v: nf },
      { k: `${esc(nm(S.from))} after`, v: fmt(balOf(S.from) - x) }, { k: `${esc(nm(to))} after`, v: '≈ ' + fmt(balOf(to) + fresh.out) }] });
    if (!ok) throw new Error('Cancelled.');
    const pg = PM.progress(`Swapping ${nm(S.from)} for ${nm(to)}`, ['Checking price and liquidity', ...(need ? ['Adding the trust line'] : []), 'Signing and sending', 'Waiting for the ledger'], 'buy'); let i = 0; pg.set(i++, 'ok');
    if (need) { pg.set(i, 'run'); const t = await ctx.submit({ TransactionType: 'TrustSet', Account: me, LimitAmount: { currency: to.c, issuer: to.i, value: '999999999999999' } }); if (!t.ok) { pg.fail('Trust line failed: ' + t.msg); throw new Error('Trust line failed: ' + t.msg); } pg.set(i++, 'ok'); }
    pg.set(i, 'run');
    let tx: any;
    if (fresh.hops.length === 1) tx = { TransactionType: 'OfferCreate', Account: me, TakerGets: amtTx(S.from, x), TakerPays: amtTx(to, min), Flags: 0x00080000 | 0x00020000 };
    else { const v = fresh.via as Asset; tx = { TransactionType: 'Payment', Account: me, Destination: me, Amount: amtTx(to, fresh.out), SendMax: amtTx(S.from, x), DeliverMin: amtTx(to, min), Flags: 0x00020000 | 0x00010000, Paths: [[isNative(v) ? { currency: 'XRP' } : { currency: v.c, issuer: v.i }]] }; }
    const res = await ctx.submit(tx);
    if (!res.ok) { const why = DPx.explainTer(String(res.msg || '').match(/\b(te[cfmlrs][A-Za-z_]+)/)?.[1] || ''); pg.fail('Rejected by the network: ' + res.msg + ' ' + why); throw new Error('Rejected: ' + res.msg + '. ' + why); }
    pg.set(i++, 'ok', short(res.hash || '', 10, 8)); pg.set(i, 'ok');
    pg.done(`<div class="pm-r"><span>Swapped</span><b>${fmt(x)} ${esc(nm(S.from))} → ≈ ${fmt(fresh.out, 8)} ${esc(nm(to))}</b></div><div class="pm-r"><span>Transaction</span><b class="mono">${esc(short(res.hash || '', 10, 8))}</b></div>`);
    SG.addReceipt({ usd: px(S.from) != null ? (px(S.from) as number) * x : undefined, t: Date.now(), from: nm(S.from), to: nm(to), paid: x, got: fresh.out, hash: res.hash || '', route: fresh.hops.map(h => h.src).join(' then ') }); ctx.toast('✓ Swap complete'); S.amt = ''; S.routes = []; S.msg = `Done. ${short(res.hash || '', 8, 6)} validated.`; await loadBase();
  } catch (e: any) { if (!/^Cancelled/.test(String(e.message))) S.err = String(e.message || e); }
  S.busy = false; paintEst();
}
export const api = {
  type(v: string) { S.amt = v.replace(/[^0-9.,]/g, ''); S.routes = []; S.age = 0; paintEst(); rq(); },
  frac(f: number) { const b = balOf(S.from), keep = isNative(S.from) && f === 1 ? 2 : 0; S.amt = String(Math.max(0, Math.floor((b * f - keep) * 1e6) / 1e6)); paintEst(); rq(); },
  slip(s: number) { S.slip = s; S.custom = ''; paintEst(); },
  cslip(v: string) { S.custom = v.replace(/[^0-9.]/g, ''); const el = $('sw_cs'); const pos = el ? el.selectionStart : 0; paintEst(); const e2 = $('sw_cs'); if (e2) { e2.focus(); e2.setSelectionRange(pos, pos); } },
  flip() { if (!S.to) return; const t = S.from; S.from = S.to; S.to = t; S.amt = ''; S.routes = []; paintEst(); },
  pickOpen: openPicker, search(v: string) { S.q = v; paintPicker(); },
  choose(k: string) { const a = fromKey(k); if (S.picking === 'extra') { if (ALLT().length < 10) S.extra.push(a); ctx.closeModal(); void splitQuote(); paintEst(); return; } if (S.picking === 'from') S.from = a; else S.to = a; if (same(S.from, S.to)) { if (S.picking === 'from') S.to = null; else S.from = NATIVE; } ctx.closeModal(); S.extra = S.extra.filter((e: Asset) => !same(e, S.from) && !same(e, S.to)); S.routes = []; paintEst(); rq(); },
  dropX(i: number) { S.extra.splice(i, 1); S.splitQ = []; void splitQuote(); paintEst(); },
  route(i: number) { S.pick = i; paintEst(); }, go, requote,
  addRule() { const g = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value || '', to = S.to as Asset | null; if (!to) { S.err = 'Pick the token you want to buy first.'; paintEst(); return; } const kind = g('sg_k') === 'every' ? 'every' : 'when', amount = num(g('sg_a')), price = num(g('sg_p')), everyMin = Math.max(1, num(g('sg_e'))); if (!(amount > 0) || (kind === 'when' && !(price > 0)) || (kind === 'every' && !(everyMin >= 1))) { S.err = 'Fill in the amount, and the rate or the minutes.'; paintEst(); return; } const rl = SG.rules(); if (rl.length >= 5) { S.err = 'You can keep up to 5 rules.'; paintEst(); return; } rl.push({ id: String(Date.now()), kind, from: akey(S.from), to: akey(to), fromSym: nm(S.from), toSym: nm(to), amount, dir: g('sg_d') === 'below' ? 'below' : 'above', price, everyMin, last: Date.now(), on: true }); SG.saveRules(rl); S.err = ''; paintEst(); void checkRules(); },
  delRule(id: string) { SG.saveRules(SG.rules().filter(r => r.id !== id)); DUE = []; paintEst(); },
  useRule(id: string) { const r = SG.rules().find(q => q.id === id); if (!r) return; S.from = fromKey(r.from); S.to = fromKey(r.to); S.amt = String(r.amount); S.routes = []; if (r.kind === 'every') SG.saveRules(SG.rules().map(q => (q.id === id ? { ...q, last: Date.now() } : q))); DUE = DUE.filter(t => !t.includes(id)); paintEst(); rq(); },
  cool() { const g = (id: string) => num((document.getElementById(id) as HTMLInputElement | null)?.value || 0); SG.setCool(g('sg_cu'), g('sg_ch')); paintEst(); },
  allow() { SG.setAllow((document.getElementById('sg_al') as HTMLInputElement | null)?.value || ''); paintEst(); },
  limit(v: string) { SG.setDailyLimit(num(v)); paintEst(); },
  csv() { const b = new Blob([SG.receiptCsv(SG.receipts())], { type: 'text/csv' }), a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'swap-receipts.csv'; a.click(); },
};
