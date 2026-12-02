// NFT rewards: a creator sets up "hold this NFT, earn this token" when minting a collection or a redeemable card; holders see and collect what their NFTs earned on the Rewards page.
// Like token rewards, the control panel decides what is owed (it reads the chain), this page only shows it, counts it up between refreshes, and signs a one-time message to collect.
import { sign } from 'ripple-keypairs';
import * as xrpl from 'xrpl';
import { ctx } from './ctx.ts';
import { esc, fmt, hexName, usd } from './util.ts';
import { opGet } from './oproots.ts';
import { ensureMyLine, prepareEscrow } from './trust.ts';

const $ = (id: string) => document.getElementById(id);
const hex = (s: string) => Array.from(new TextEncoder().encode(s)).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
const enc = new TextEncoder();
const f8 = (n: number) => (Number(n) || 0).toLocaleString('en', { minimumFractionDigits: 8, maximumFractionDigits: 8 });
const num = (v: any) => { const n = parseFloat(String(v)); return isFinite(n) ? n : 0; };
const myAddr = (): string => { try { return ctx.account() || ''; } catch { return ''; } };
const walletOf = (): { seed: string; classic: string } | null => {
  const addr = myAddr(); if (!addr) return null;
  const w = ctx.wallets().find(x => { try { return ctx.toClassic(x.address) === addr && x.type !== 'xrpl'; } catch { return false; } });
  return w && w.seed ? { seed: w.seed, classic: addr } : null;
};

/* ------------------------------ panel calls (reads ask every address, writes retry) ------------------------------ */
const get = async (q = ''): Promise<any> => { const a = myAddr(); const r = await opGet('/api/public/nftrw?' + (a ? 'addr=' + encodeURIComponent(a) + '&' : '') + q, { cache: 'no-store' } as any); if (!r.j) throw new Error('The NFT rewards service did not answer.'); return r.j; };
const post = async (p: string, body: any): Promise<any> => { const r = await opGet('/api/public/nftrw/' + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); if (!r.j) throw new Error('The NFT rewards service did not answer.'); return r.j; };
const retry = async (p: string, b: any) => { let last: any; for (let i = 0; i < 12; i++) { try { last = await post(p, b); } catch (e: any) { last = { ok: false, error: String(e?.message || e) }; } if (last && last.ok) return last; if (!/not validated|try again|did not answer|slow/i.test(String(last && last.error))) break; await new Promise(r => setTimeout(r, 2500)); } throw new Error((last && last.error) || 'The control panel did not answer.'); };

/* ------------------------------ the setup form used by the NFT studio and the redeemable designer ------------------------------ */
export interface Cfg { on: boolean; tok: string; mode: 'apy' | 'fixed' | 'once'; unit: 'tok' | 'pct'; rate: string; base: string; budget: string }
const blank = (): Cfg => ({ on: false, tok: 'native', mode: 'apy', unit: 'tok', rate: '10', base: '100', budget: '1000' });
const CF: Record<string, Cfg> = { studio: blank(), rd: blank() };
const QTY: Record<string, () => number> = { studio: () => 1, rd: () => 1 };
const RE: Record<string, () => void> = {};
type Tok = { k: string; name: string; cur: string; iss: string; bal: number };
let TOKS: Tok[] = [];
export async function loadToks() {
  const me = myAddr(); if (!me) return; const out: Tok[] = [{ k: 'native', name: ctx.native(), cur: '', iss: '', bal: 0 }];
  try { const r = await ctx.req('account_info', { account: me, ledger_index: 'validated' }); out[0].bal = Number(r.account_data.Balance) / 1e6; } catch {}
  try { const r = await ctx.req('account_lines', { account: me, limit: 400 }); for (const l of r.lines || []) if (+l.balance > 0) out.push({ k: l.currency + '|' + l.account, name: hexName(l.currency), cur: l.currency, iss: l.account, bal: +l.balance }); } catch {}
  TOKS = out;
}
const tokOf = (c: Cfg) => TOKS.find(t => t.k === c.tok) || TOKS[0] || { k: 'native', name: ctx.native(), cur: '', iss: '', bal: 0 };
/** one-time: tokens each NFT receives once; either typed directly, or a share (%) of the locked budget split evenly across the whole collection */
export const onceAmt = (c: Cfg, qty: number) => c.unit === 'pct' ? num(c.budget) * num(c.rate) / 100 / Math.max(1, qty) : num(c.rate);
export const perDay = (c: Cfg) => (c.mode === 'once' ? 0 : c.mode === 'fixed' ? num(c.rate) : num(c.base) * num(c.rate) / 100 / 365);
const days = (d: number) => d >= 730 ? (d / 365).toFixed(1) + ' years' : d >= 60 ? Math.round(d / 30) + ' months' : Math.round(d) + ' days';
/** every number a creator and a holder want: per NFT, per wallet holding several, the whole collection, the real yearly return and how long the funds last */
export function estimate(c: Cfg, qty: number, tname: string, px?: number | null): string {
  if (c.mode === 'once') { const a = onceAmt(c, qty), q = Math.max(1, qty), b = num(c.budget); if (!(a > 0)) return '<div class="muted">Enter an amount to see what each NFT receives.</div>'; const n = Math.min(q, Math.floor(b / a + 1e-9));
    return `<table class="t" style="width:100%"><tbody><tr><td>Each NFT receives, once</td><td class="r"><b>${fmt(a, a < 1 ? 6 : 4)}</b> ${esc(tname)}${px ? `<div class="muted" style="font-size:.72rem">${usd(a * px)}</div>` : ''}</td></tr><tr><td>Whole collection (${fmt(q, 0)} NFTs)</td><td class="r"><b>${fmt(a * q, 4)}</b> ${esc(tname)}</td></tr><tr><td>Share of your budget paid out</td><td class="r"><b>${b > 0 ? fmt(Math.min(100, a * q / b * 100), 2) : '0'}%</b></td></tr><tr><td>NFTs your budget covers</td><td class="r"><b>${fmt(n, 0)}</b> of ${fmt(q, 0)}</td></tr></tbody></table><div class="muted" style="font-size:.76rem;margin-top:.3rem">A one-time reward is paid once per NFT, to whoever holds it when they collect on the Rewards page. It is never paid again for the same NFT, even after it is sold.</div>`; }
  const d = perDay(c), q = Math.max(1, qty), b = num(c.budget), all = d * q, eff = c.mode === 'apy' ? (Math.pow(1 + num(c.rate) / 100 / 365, 365) - 1) * 100 : (num(c.base) > 0 ? (Math.pow(1 + d / num(c.base), 365) - 1) * 100 : 0), simple = c.mode === 'apy' ? num(c.rate) : (num(c.base) > 0 ? d * 365 / num(c.base) * 100 : 0);
  const row = (l: string, v: number) => `<tr><td>${l}</td><td class="r"><b>${fmt(v, v < 1 ? 6 : 4)}</b> ${esc(tname)}${px ? `<div class="muted" style="font-size:.72rem">${usd(v * px)}</div>` : ''}</td></tr>`;
  if (!(d > 0)) return '<div class="muted">Enter a rate to see what each NFT earns.</div>';
  const run = all > 0 && b > 0 ? b / all : 0;
  return `<div style="overflow-x:auto"><table class="t" style="width:100%"><thead><tr><th>One NFT earns</th><th class="r">${esc(tname)}</th></tr></thead><tbody>${row('Per day', d)}${row('Per week', d * 7)}${row('Per month (30 days)', d * 30)}${row('Per year', d * 365)}</tbody></table>
  <table class="t" style="width:100%;margin-top:.5rem"><thead><tr><th>Whole collection (${fmt(q, 0)} NFTs, all held)</th><th class="r">${esc(tname)}</th></tr></thead><tbody>${row('Per day', all)}${row('Per month', all * 30)}${row('Per year', all * 365)}</tbody></table></div>
  <div class="row" style="gap:1.2rem;flex-wrap:wrap;margin-top:.6rem;font-size:.86rem"><span>Simple yearly rate <b>${fmt(simple, 2)}%</b></span><span>Yearly if collected and held daily (compounding) <b>${fmt(eff, 2)}%</b></span><span>Budget ${fmt(b, 2)} ${esc(tname)} lasts about <b>${run > 0 ? days(run) : '–'}</b> if every NFT is held</span></div>
  <div class="muted" style="font-size:.76rem;margin-top:.3rem">Rewards are paid from your funded budget until it runs out. Holders earn only while they hold: each period counts the smaller of the NFTs held at the start and now.</div>`;
}
const inp = (p: string, k: keyof Cfg, label: string, extra = '') => `<label class="mut" style="display:block;flex:1 1 9rem;min-width:0;margin-top:.5rem">${label}<input value="${esc(String(CF[p][k]))}" inputmode="decimal" style="width:100%;box-sizing:border-box" oninput="window.nrw.set('${p}','${k}',this.value)" ${extra}></label>`;
export function form(p: 'studio' | 'rd', qty: () => number, rerender: () => void): string {
  QTY[p] = qty; RE[p] = rerender; const c = CF[p], t = tokOf(c);
  const head = `<label style="display:flex;flex-wrap:nowrap;align-items:flex-start;gap:.6rem;margin-top:.8rem;cursor:pointer"><input type="checkbox" style="width:1.1rem;height:1.1rem;flex:none;margin:.2rem 0 0" ${c.on ? 'checked' : ''} onchange="window.nrw.on('${p}',this.checked)"><span style="flex:1;min-width:0"><b>Holder rewards.</b> Whoever holds these NFTs earns a token, collectable on the Rewards page.</span></label>`;
  if (!c.on) return head;
  const sel = `<label class="mut" style="display:block;flex:1 1 11rem;min-width:0;margin-top:.5rem">Reward token<select style="width:100%" onchange="window.nrw.set('${p}','tok',this.value,true)">${TOKS.map(x => `<option value="${esc(x.k)}" ${x.k === c.tok ? 'selected' : ''}>${esc(x.name)} (you hold ${fmt(x.bal, 2)})</option>`).join('')}</select></label>`;
  const mode = `<label class="mut" style="display:block;flex:1 1 11rem;min-width:0;margin-top:.5rem">How it is paid<select style="width:100%" onchange="window.nrw.set('${p}','mode',this.value,true)"><option value="apy" ${c.mode === 'apy' ? 'selected' : ''}>Yearly percentage, ongoing (APY)</option><option value="fixed" ${c.mode === 'fixed' ? 'selected' : ''}>Fixed amount per NFT per day (ongoing)</option><option value="once" ${c.mode === 'once' ? 'selected' : ''}>One-time reward per NFT</option></select></label>`;
  const unit = `<label class="mut" style="display:block;flex:1 1 9rem;min-width:0;margin-top:.5rem">Set the reward as<select style="width:100%" onchange="window.nrw.set('${p}','unit',this.value,true)"><option value="tok" ${c.unit === 'tok' ? 'selected' : ''}>${esc(t.name)} per NFT</option><option value="pct" ${c.unit === 'pct' ? 'selected' : ''}>% of the budget, shared by all NFTs</option></select></label>`;
  const fields = c.mode === 'once' ? unit + inp(p, 'rate', c.unit === 'pct' ? 'Share of the budget, %' : `${esc(t.name)} each NFT receives once`) : c.mode === 'apy' ? inp(p, 'rate', 'Yearly rate, %') + inp(p, 'base', `Value each NFT counts as, in ${esc(t.name)}`) : inp(p, 'rate', `${esc(t.name)} per NFT per day`);
  return `${head}<div class="card" style="margin-top:.5rem;border-color:#34f5a4"><div class="row" style="gap:.6rem;flex-wrap:wrap">${sel}${mode}</div><div class="row" style="gap:.6rem;flex-wrap:wrap">${fields}${inp(p, 'budget', `Reward budget to lock now, in ${esc(t.name)}`)}</div>
    <div id="nrw_est_${p}" style="margin-top:.7rem">${estimate(c, qty(), t.name)}</div>
    <div class="muted" style="font-size:.76rem;margin-top:.5rem">The budget is sent to the rewards escrow when you create. Top it up any time from the Rewards page. Holders collect straight from it.</div></div>`;
}
/** after the NFTs exist: lock the budget in escrow and register the program. Returns the program id, or '' when rewards were not switched on. */
export async function createFor(p: 'studio' | 'rd', scope: { taxon: number } | { nfts: string[] }, qty: number, name: string, log: (m: string) => void): Promise<string> {
  const c = CF[p]; if (!c.on) return '';
  const me = myAddr(); if (!me) throw new Error('Open a wallet first.');
  await loadToks(); const t = tokOf(c), budget = num(c.budget), d = perDay(c);
  if (c.mode === 'once' ? !(onceAmt(c, qty) > 0) : !(d > 0)) throw new Error('Holder rewards: enter a rate above 0.'); if (c.mode === 'once' && c.unit === 'pct' && num(c.rate) > 100) throw new Error('Holder rewards: the share cannot be above 100%.'); if (!(budget > 0)) throw new Error('Holder rewards: enter a budget above 0.'); if (c.mode === 'apy' && !(num(c.base) > 0)) throw new Error('Holder rewards: enter the value each NFT counts as.');
  if (t.k !== 'native' && budget > t.bal + 1e-9) throw new Error(`Holder rewards: you hold ${fmt(t.bal, 4)} ${t.name} but the budget is ${fmt(budget, 4)}.`); if (t.k === 'native' && budget > t.bal - 2) throw new Error('Holder rewards: keep a little LUMA for fees; lower the budget.');
  log('Setting up holder rewards…'); const info = await get(); if (!info.ok || !info.escrowClassic) throw new Error('The rewards escrow is not ready on this node yet. Try again in a moment.'); if (!info.on) throw new Error('NFT rewards are switched off by the node operator.');
  const memo: any = { v: 1, s: 'taxon' in scope ? 'c' : 'n', x: 'taxon' in scope ? scope.taxon : null, n: 'nfts' in scope ? scope.nfts : undefined, q: Math.max(1, qty), m: c.mode, a: c.mode === 'once' ? Math.round(onceAmt(c, qty) * 1e8) / 1e8 : num(c.rate), b: c.mode === 'apy' ? num(c.base) : 0, nm: name, ...(t.k === 'native' ? { t: 'LUMA' } : { t: t.cur, i: t.iss }) };
  const total = Math.round(budget * 1e6) / 1e6;
  if (t.k !== 'native') await prepareEscrow('nftrw', t.cur, t.iss);
  log(`Locking ${fmt(total, 4)} ${t.name} for rewards…`);
  const r = await ctx.submit({ TransactionType: 'Payment', Account: me, Destination: info.escrowClassic, Amount: t.k === 'native' ? String(Math.round(total * 1e6)) : { currency: t.cur, issuer: t.iss, value: String(total) }, Memos: [{ Memo: { MemoType: hex('luma-nftrw-create'), MemoData: hex(JSON.stringify(memo)) } }] });
  if (!r.ok || !r.hash) throw new Error('The rewards payment failed: ' + (r.msg || 'no hash'));
  const j = await retry('create', { hash: r.hash }); c.on = false; return j.program;
}

/* ------------------------------ the Rewards page tab ------------------------------ */
interface St { d: any; err: string; busy: string; at: number; loading: boolean; done: any }
const S: St = { d: null, err: '', busy: '', at: 0, loading: false, done: null };
let timer: any = 0;
const dt = () => Math.max(0, (Date.now() - S.at) / 1000);
const earned = (r: any) => Math.min(r.left, r.pending + (r.perDay || 0) / 86400 * dt());
export async function load(silent = false) {
  if (S.loading) return; S.loading = true;
  try { S.err = ''; const d = await get(); if (!d.ok) throw new Error(d.error || 'Could not read NFT rewards.'); S.d = d; S.at = Date.now(); }
  catch (e: any) { S.err = S.d ? '' : String(e?.message || e); }
  S.loading = false; if (!(silent && S.busy)) repaint();
}
const repaint = () => { const el = $('nrw'); if (el) el.innerHTML = body(); startTick(); };
let tk = 0;
const startTick = () => { if (timer) return; timer = setInterval(() => { if (!$('nrw')) { clearInterval(timer); timer = 0; return; } tick(); if (++tk % 100 === 0 && !document.hidden) void load(true); }, 200); };
const tick = () => { const rows: any[] = (S.d && S.d.rows) || []; for (const r of rows) { const e = $('nrw_p_' + r.id); if (e) e.textContent = f8(earned(r)); const b = $('nrw_b_' + r.id) as HTMLButtonElement | null; if (b) b.disabled = !!S.busy || earned(r) <= 0; } };
const pill = (s: string) => `<span class="chip" style="${s === 'paying' ? 'background:rgba(52,245,164,.18);color:#34f5a4' : 'background:rgba(255,255,255,.1)'}">${esc(s)}</span>`;
const scopeTxt = (r: any) => r.scope === 'collection' ? `Collection by ${esc(String(r.issuer || '').slice(0, 8))}… · taxon ${r.taxon}` : `${r.nfts} chosen NFT${r.nfts === 1 ? '' : 's'}`;
const rateTxt = (r: any) => r.mode === 'once' ? `${fmt(r.rate, 6)} ${esc(r.token)} once per NFT` : r.mode === 'apy' ? `${fmt(r.rate, 2)}% a year on ${fmt(r.base, 2)} ${esc(r.token)} per NFT` : `${fmt(r.rate, 6)} ${esc(r.token)} per NFT per day`;
const estBlock = (r: any) => { const e = r.est || {}, p = e.perNft || {}, col = e.collection || {};
  if (r.mode === 'once') return `<div class="row" style="gap:1rem;flex-wrap:wrap;font-size:.84rem;margin-top:.5rem"><span>Each NFT receives <b>${fmt(r.rate, 6)} ${esc(r.token)}</b>, once</span>${r.held != null ? `<span>Ready for your ${r.eligible ?? 0} unpaid NFT${(r.eligible ?? 0) === 1 ? '' : 's'}: <b>${fmt((r.eligible ?? 0) * r.rate, 6)} ${esc(r.token)}</b></span>` : ''}<span>Whole collection <b>${fmt(col.once, 4)} ${esc(r.token)}</b></span><span>Funds left <b>${fmt(r.left, 4)} ${esc(r.token)}</b> of ${fmt(r.budget, 4)}</span><span>${e.paidNfts ?? 0} NFT${e.paidNfts === 1 ? '' : 's'} paid, room for <b>${e.nftsLeft ?? 0}</b> more</span></div>`;
  return `<div style="overflow-x:auto;margin-top:.5rem"><table class="t" style="width:100%;font-size:.82rem"><thead><tr><th></th><th class="r">Day</th><th class="r">Week</th><th class="r">Month</th><th class="r">Year</th></tr></thead><tbody>
  <tr><td>One NFT</td><td class="r">${fmt(p.day, 6)}</td><td class="r">${fmt(p.week, 6)}</td><td class="r">${fmt(p.month, 6)}</td><td class="r">${fmt(p.year, 6)}</td></tr>
  ${r.held != null ? `<tr><td><b>Your ${r.held} NFT${r.held === 1 ? '' : 's'}</b></td><td class="r">${fmt(r.perDay, 6)}</td><td class="r">${fmt(r.perDay * 7, 6)}</td><td class="r">${fmt(r.perMonth, 6)}</td><td class="r">${fmt(r.perYear, 6)}</td></tr>` : ''}
  <tr><td>Whole collection (${fmt(r.qty, 0)})</td><td class="r">${fmt(col.day, 4)}</td><td class="r">${fmt(col.day * 7, 4)}</td><td class="r">${fmt(col.month, 4)}</td><td class="r">${fmt(col.year, 4)}</td></tr></tbody></table></div>
  <div class="row" style="gap:1rem;flex-wrap:wrap;font-size:.8rem;margin-top:.4rem"><span>Simple yearly <b>${e.simpleApy == null ? '–' : fmt(e.simpleApy, 2) + '%'}</b></span><span>Compounded <b>${e.effectiveApy == null ? '–' : fmt(e.effectiveApy, 2) + '%'}</b></span><span>Funds left <b>${fmt(r.left, 4)} ${esc(r.token)}</b> of ${fmt(r.budget, 4)}</span><span>Lasts about <b>${e.runwayDays == null ? '–' : days(e.runwayDays)}</b></span><span>${r.holders} holder${r.holders === 1 ? '' : 's'}</span></div>`; };
const mine = (r: any) => (S.d.rows || []).some((x: any) => x.id === r.id);
function body(): string {
  const d = S.d, w = walletOf();
  if (ctx.xrpl()) return '<div class="card c12"><div class="k">NFT rewards</div><div class="muted" style="margin-top:.4rem">NFT rewards are paid to LUMA wallets. Switch the wallet type to LUMA.</div></div>';
  if (!d) return `<div class="card c12"><div class="k">NFT rewards</div><div class="${S.err ? 'dn' : 'muted'}" style="margin-top:.4rem">${esc(S.err || 'Loading…')}</div><div style="margin-top:.6rem"><button class="sm" onclick="window.nrw.load()">Try again</button></div></div>`;
  const rows: any[] = d.rows || [], created: any[] = d.mine || [], open: any[] = (d.programs || []).filter((p: any) => !mine(p) && p.active);
  const done = S.done ? `<div class="up" style="font-weight:700;margin-top:.5rem">Sent to your wallet:</div>${(S.done.results || []).map((x: any) => x.ok ? `<div style="font-size:.86rem">${fmt(x.net, 8)} ${esc(x.name)}</div>` : `<div class="dn" style="font-size:.82rem">${esc(x.name)}: ${esc(x.error || 'not paid')}</div>`).join('')}` : '';
  const claim = (r: any) => w ? `<button class="sm pri" id="nrw_b_${r.id}" ${S.busy || earned(r) <= 0 ? 'disabled' : ''} onclick="window.nrw.collect('${r.id}')">Collect ${esc(r.token)}</button>` : '';
  const yours = rows.length ? rows.map((r: any) => `<div class="card" style="padding:1rem;margin-top:.6rem"><div class="row" style="justify-content:space-between;align-items:flex-start;gap:.6rem;flex-wrap:wrap"><div><b style="font-size:1.1rem">${esc(r.name || 'NFT rewards')}</b> ${pill(r.status)}<div class="muted" style="font-size:.78rem">${scopeTxt(r)} · ${rateTxt(r)}</div></div><div style="text-align:right"><div class="muted" style="font-size:.78rem">Earned, ready to collect</div><div style="font-size:1.5rem;font-weight:800;font-variant-numeric:tabular-nums"><span id="nrw_p_${r.id}">${f8(earned(r))}</span> <span class="muted" style="font-size:.85rem;font-weight:500">${esc(r.token)}</span></div><div style="margin-top:.3rem">${claim(r)}</div></div></div>
      <div class="row" style="gap:1.2rem;flex-wrap:wrap;font-size:.84rem;margin-top:.5rem"><span>You hold <b>${r.held}</b> qualifying NFT${r.held === 1 ? '' : 's'}</span><span>Collected so far <b>${fmt(r.claimed, 6)} ${esc(r.token)}</b> (${r.collects}×)</span></div>${estBlock(r)}</div>`).join('') : '<div class="muted" style="margin-top:.5rem">You do not hold any NFT that earns rewards yet. Browse the programs below.</div>';
  const browse = open.length ? open.map((r: any) => `<div class="card" style="padding:1rem;margin-top:.6rem"><div class="row" style="justify-content:space-between;gap:.6rem;flex-wrap:wrap"><div><b>${esc(r.name || 'NFT rewards')}</b> ${pill(r.status)}<div class="muted" style="font-size:.78rem">${scopeTxt(r)} · ${rateTxt(r)}</div></div><div class="muted" style="font-size:.78rem">by ${esc(String(r.owner).slice(0, 8))}…</div></div>${estBlock({ ...r, held: null })}</div>`).join('') : '<div class="muted" style="margin-top:.5rem">No other programs are open right now.</div>';
  const made = created.length ? created.map((r: any) => `<div class="card" style="padding:1rem;margin-top:.6rem"><div class="row" style="justify-content:space-between;gap:.6rem;flex-wrap:wrap;align-items:flex-start"><div><b>${esc(r.name || 'NFT rewards')}</b> ${pill(r.status)}<div class="muted" style="font-size:.78rem">${scopeTxt(r)} · ${rateTxt(r)}</div></div><div class="row" style="gap:.4rem"><button class="sm" ${S.busy ? 'disabled' : ''} onclick="window.nrw.topup('${r.id}')">Add funds</button>${r.active ? `<button class="sm ghost" ${S.busy ? 'disabled' : ''} onclick="window.nrw.end('${r.id}')">End program</button>` : ''}</div></div>${estBlock({ ...r, held: null })}</div>`).join('') : '<div class="muted" style="margin-top:.5rem">When you mint an NFT, a collection or a redeemable card, switch on “Holder rewards” to create one.</div>';
  return `<div class="card c12" style="background:linear-gradient(135deg,rgba(167,139,250,.12),rgba(52,211,153,.08))"><div class="row" style="align-items:center;gap:1rem;flex-wrap:wrap"><div><div class="k">NFT rewards</div><div class="muted" style="margin-top:.2rem">Hold certain NFTs and earn a token, paid out like any reward. ${rows.length} program${rows.length === 1 ? '' : 's'} paying you.</div></div><span class="grow"></span>${rows.length && w ? `<button class="pri" id="nrw_all" ${S.busy ? 'disabled' : ''} onclick="window.nrw.collect()">${S.busy ? esc(S.busy) : 'Collect all'}</button>` : ''}</div>${S.err ? `<div class="dn" style="margin-top:.5rem">${esc(S.err)}</div>` : ''}${done}${!w && rows.length ? '<div class="muted" style="margin-top:.5rem">Unlock your vault with this wallet\'s key to collect.</div>' : ''}</div>
  <div class="card c12"><div class="k">Your NFT rewards</div>${yours}</div>
  <div class="card c12"><div class="k">Earn by holding</div><div class="muted" style="font-size:.8rem">Open programs from other creators. Buy or mint a qualifying NFT and rewards start counting once you open this page.</div>${browse}</div>
  <div class="card c12"><div class="k">Programs you created</div>${made}</div>
  <div class="card c12"><div class="k">How NFT rewards work</div><ul class="muted" style="margin:.5rem 0 0 1.1rem;line-height:1.6"><li>A creator picks the token, the rate (a yearly percentage or a fixed amount per NFT per day) and locks a budget in escrow when minting.</li><li>Every NFT of that collection you hold earns the same amount each day, in the reward token.</li><li>Only NFTs you really held count: each period uses the smaller of the NFTs you held at the start and now.</li><li>Rewards stop when the budget is used up or the creator ends the program; what you already earned stays collectable.</li><li>You prove the wallet by signing a message with its own key. Nothing else leaves your wallet.</li></ul></div>`;
}
export function mount() { if (!$('nrw')) return; repaint(); void load(); }

async function sig(op: 'collect' | 'end', extra: any) {
  const w = walletOf(); if (!w) throw new Error('Unlock your vault with this wallet to continue.');
  const ch = await post('challenge', { address: w.classic, op, ...extra }); if (!ch.ok) throw new Error(ch.error || 'Could not start.');
  const kw = xrpl.Wallet.fromSeed(w.seed); if (kw.classicAddress !== w.classic) throw new Error("This wallet's key does not match its address.");
  return { id: ch.id, publicKey: kw.publicKey, signature: sign(hex(ch.message), kw.privateKey) };
}
const guard = async (label: string, fn: () => Promise<void>) => { if (S.busy) return; S.busy = label; S.err = ''; repaint(); try { await fn(); } catch (e: any) { S.err = String(e?.message || e); } S.busy = ''; await load(); repaint(); };
const api = {
  load: () => load(),
  on(p: 'studio' | 'rd', v: boolean) { CF[p].on = v; if (v) void loadToks().then(() => RE[p] && RE[p]()); RE[p] && RE[p](); },
  set(p: 'studio' | 'rd', k: keyof Cfg, v: string, rerender?: boolean) { (CF[p] as any)[k] = v; if (rerender) { RE[p] && RE[p](); return; } const e = $('nrw_est_' + p); if (e) e.innerHTML = estimate(CF[p], QTY[p](), tokOf(CF[p]).name); },
  collect: (id?: string) => guard('Collecting…', async () => { for (const r of ((S.d && S.d.rows) || []).filter((x: any) => (!id || x.id === id) && !x.native && x.tokenCur && x.tokenIssuer)) await ensureMyLine(r.tokenCur, r.tokenIssuer, false); const s = await sig('collect', { only: id ? [id] : [] }); const r = await post('collect', s); if (!r.ok) throw new Error(r.error || 'The collect was not accepted.'); S.done = r; ctx.toast('NFT rewards collected', false); setTimeout(() => { S.done = null; repaint(); }, 6000); }),
  end: (id: string) => { if (!confirm('End this program? Rewards stop growing; what holders already earned can still be collected. Ask the node operator to return the unspent budget.')) return; return guard('Ending…', async () => { const s = await sig('end', { program: id }); const r = await post('end', s); if (!r.ok) throw new Error(r.error || 'Could not end the program.'); ctx.toast('Program ended', false); }); },
  topup: (id: string) => {
    const r = ((S.d && S.d.mine) || []).find((x: any) => x.id === id); if (!r) return; const v = num(prompt(`Add how many ${r.token} to this program?`, '100')); if (!(v > 0)) return;
    return guard('Adding funds…', async () => { const me = myAddr(), info = await get(); if (!info.escrowClassic) throw new Error('The rewards escrow is not ready.');
      const total = Math.round(v * 1e6) / 1e6, iss = r.tokenIssuer ? ctx.toClassic(r.tokenIssuer) : '';
      const t = await ctx.submit({ TransactionType: 'Payment', Account: me, Destination: info.escrowClassic, Amount: r.native ? String(Math.round(total * 1e6)) : { currency: r.tokenCur || r.token, issuer: iss, value: String(total) }, Memos: [{ Memo: { MemoType: hex('luma-nftrw-fund'), MemoData: hex(JSON.stringify({ p: id })) } }] });
      if (!t.ok || !t.hash) throw new Error('The payment failed: ' + (t.msg || 'no hash')); await retry('fund', { hash: t.hash }); ctx.toast('Funds added', false); });
  },
};
(window as any).nrw = api;
