// Rewards for other tokens. The person who issued a token (stable, index or regular) locks a reward pool in the rewards escrow and holders of that token earn from it.
// The control panel does the bookkeeping and the payouts (same model as NFT rewards: the escrow is run by the node operator, it is custody and not a smart contract).
// Pay it as a yearly percentage of each holder's balance, or a fixed amount per holder each hour, day, week, month or year. Only completed periods count.
import { sign } from 'ripple-keypairs';
import * as xrpl from 'xrpl';
import { ctx } from './ctx.ts';
import { esc, fmt, hexName } from './util.ts';
import { withRetry, autoRetry } from './held2.ts';
import { opGet } from './oproots.ts';
import { ensureMyLine } from './trust.ts';

const $ = (id: string) => document.getElementById(id);
const hex = (s: string) => Array.from(new TextEncoder().encode(s)).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
const num = (v: any) => { const n = parseFloat(String(v)); return isFinite(n) ? n : 0; };
const me = (): string => { try { return ctx.account() || ''; } catch { return ''; } };
const walletOf = () => { const a = me(); const w = ctx.wallets().find(x => { try { return ctx.toClassic(x.address) === a && x.type !== 'xrpl'; } catch { return false; } }); return w && w.seed ? { seed: w.seed, classic: a } : null; };
const get = async () => { const a = me(); const r = await opGet('/api/public/tokrw' + (a ? '?addr=' + encodeURIComponent(a) : ''), { cache: 'no-store' } as any); if (!r.j) throw new Error('The token rewards service did not answer.'); return r.j; };
const post = async (p: string, b: any) => { const r = await opGet('/api/public/tokrw/' + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); if (!r.j) throw new Error('The token rewards service did not answer.'); return r.j; };
const retry = async (p: string, b: any) => { let last: any; for (let i = 0; i < 12; i++) { try { last = await post(p, b); } catch (e: any) { last = { ok: false, error: String(e?.message || e) }; } if (last && last.ok) return last; if (!/not validated|try again|did not answer|slow/i.test(String(last && last.error))) break; await new Promise(r => setTimeout(r, 2500)); } throw new Error((last && last.error) || 'The control panel did not answer.'); };

const PERIODS: [string, string, number][] = [['hour', 'Hourly', 24 * 365], ['day', 'Daily', 365], ['week', 'Weekly', 52], ['month', 'Monthly', 12], ['year', 'Yearly', 1]];
const PDAYS: Record<string, number> = { hour: 1 / 24, day: 1, week: 7, month: 30, year: 365 };
interface Mine { cur: string; name: string; supply: number }
const W = { step: 1, mine: [] as Mine[], tok: '', mode: 'apy' as 'apy' | 'fixed', per: 'day', rate: '10', minHold: '0', pool: '1000', title: '', ok: false, busy: '', err: '', done: '', open: false };
const S: { d: any; err: string; busy: string; done: any } = { d: null, err: '', busy: '', done: null };
let t0 = 0;

async function loadMine() {
  const a = me(); if (!a) return; const out: Mine[] = [];
  try { const r = await ctx.req('gateway_balances', { account: a, ledger_index: 'validated' }); for (const [c, v] of Object.entries(r.obligations || {})) out.push({ cur: c, name: hexName(c), supply: num(v) }); } catch {}
  W.mine = out; if (!W.tok || !out.some(x => x.cur === W.tok)) W.tok = out[0] ? out[0].cur : '';
}
const sel = () => W.mine.find(x => x.cur === W.tok);
const perYear = () => (PERIODS.find(p => p[0] === W.per) || PERIODS[1])[2];
/** what one holder earns for each 1,000 tokens held, per period and per year, and how long the pool lasts if everyone holds the whole supply */
function preview(): string {
  const s = sel(), r = num(W.rate), pool = num(W.pool), nm = s ? s.name : 'tokens'; if (!(r > 0)) return '<div class="muted">Enter a rate to see what holders earn.</div>';
  const perPeriod = (bal: number) => W.mode === 'apy' ? bal * r / 100 / perYear() : (bal >= num(W.minHold) ? r : 0), yr = (bal: number) => perPeriod(bal) * perYear();
  const supply = s ? s.supply : 0, all = W.mode === 'apy' ? perPeriod(supply) : 0, run = all > 0 ? pool / all * PDAYS[W.per] : 0;
  const row = (b: number) => `<tr><td>Holding ${fmt(b, 0)} ${esc(nm)}</td><td class="r">${fmt(perPeriod(b), 6)}</td><td class="r">${fmt(yr(b), 4)}</td></tr>`;
  return `<div style="overflow-x:auto"><table class="t" style="width:100%"><thead><tr><th>Holder</th><th class="r">Each ${esc(W.per)}</th><th class="r">Per year</th></tr></thead><tbody>${row(100)}${row(1000)}${row(10000)}</tbody></table></div>
  <div class="row" style="gap:1.2rem;flex-wrap:wrap;margin-top:.5rem;font-size:.84rem"><span>Pool <b>${fmt(pool, 2)} ${esc(nm)}</b></span>${W.mode === 'apy' ? `<span>If everyone holds the full supply it pays <b>${fmt(all, 4)}</b> each ${esc(W.per)} and lasts about <b>${run ? (run >= 730 ? (run / 365).toFixed(1) + ' years' : Math.round(run) + ' days') : '–'}</b></span>` : `<span>Each holder with at least ${fmt(num(W.minHold), 2)} gets <b>${fmt(r, 6)}</b> every ${esc(W.per)}</span>`}</div>`;
}
const field = (k: string, label: string, v: string) => `<label class="mut" style="display:block;flex:1 1 10rem;min-width:0;margin-top:.6rem">${label}<input value="${esc(v)}" inputmode="decimal" style="width:100%;box-sizing:border-box" oninput="window.trw.set('${k}',this.value)"></label>`;
function wizard(): string {
  if (!W.open) return `<div class="card c12"><div class="row" style="justify-content:space-between;align-items:center;gap:.8rem;flex-wrap:wrap"><div><div class="k">Reward your token's holders</div><div class="muted" style="font-size:.82rem;margin-top:.2rem">Issued a stable, index or regular token? Lock a pool and pay holders hourly, daily, weekly, monthly or yearly.</div></div><button class="sm pri" onclick="window.trw.open()">Set up rewards</button></div></div>`;
  const s = sel(), nm = s ? s.name : '';
  const steps = ['Token', 'Reward', 'Pool', 'Confirm'].map((l, i) => `<span class="chip" style="${W.step === i + 1 ? 'background:rgba(52,245,164,.2);color:#34f5a4' : W.step > i + 1 ? '' : 'opacity:.55'}">${i + 1}. ${l}</span>`).join(' ');
  let b = '';
  if (W.step === 1) b = !W.mine.length ? `<div class="muted" style="margin-top:.7rem">This wallet has not issued a token yet. Only the account that issued a token can set up its rewards, so nobody can attach rewards to a token they do not own. Create one in Tokens first, or switch to the wallet that issued it.</div>`
    : `<label class="mut" style="display:block;margin-top:.7rem">Token you issued<select style="width:100%" onchange="window.trw.set('tok',this.value,true)">${W.mine.map(x => `<option value="${esc(x.cur)}" ${x.cur === W.tok ? 'selected' : ''}>${esc(x.name)} (supply ${fmt(x.supply, 2)})</option>`).join('')}</select></label>${field('title', 'Name of the program (optional)', W.title).replace(' inputmode="decimal"', '')}`;
  if (W.step === 2) b = `<div class="row" style="gap:.6rem;flex-wrap:wrap"><label class="mut" style="display:block;flex:1 1 12rem;margin-top:.6rem">How holders are paid<select style="width:100%" onchange="window.trw.set('mode',this.value,true)"><option value="apy" ${W.mode === 'apy' ? 'selected' : ''}>Percentage of their balance (APY)</option><option value="fixed" ${W.mode === 'fixed' ? 'selected' : ''}>Fixed amount per holder</option></select></label>
    <label class="mut" style="display:block;flex:1 1 10rem;margin-top:.6rem">How often<select style="width:100%" onchange="window.trw.set('per',this.value,true)">${PERIODS.map(p => `<option value="${p[0]}" ${p[0] === W.per ? 'selected' : ''}>${p[1]}</option>`).join('')}</select></label></div>
    <div class="row" style="gap:.6rem;flex-wrap:wrap">${field('rate', W.mode === 'apy' ? 'Yearly rate on the balance, %' : `${esc(nm)} per holder each ${esc(W.per)}`, W.rate)}${W.mode === 'fixed' ? field('minHold', `Minimum balance to qualify, ${esc(nm)}`, W.minHold) : ''}</div><div id="trw_pv" style="margin-top:.8rem">${preview()}</div>`;
  if (W.step === 3) b = `${field('pool', `Pool to lock now, in ${esc(nm)}`, W.pool)}<div id="trw_pv" style="margin-top:.8rem">${preview()}</div><div class="muted" style="font-size:.78rem;margin-top:.5rem">You are the issuer, so the pool is issued straight into the escrow. Holders are paid from it until it runs out. Top it up any time.</div>`;
  if (W.step === 4) b = `<div style="margin-top:.7rem">${preview()}</div><label style="display:flex;gap:.6rem;align-items:flex-start;margin-top:.8rem;cursor:pointer"><input type="checkbox" style="margin-top:.2rem" ${W.ok ? 'checked' : ''} onchange="window.trw.set('ok',this.checked,true)"><span style="font-size:.84rem">I understand this issues <b>${fmt(num(W.pool), 2)} ${esc(nm)}</b> into the rewards escrow run by this node's operator. It is custody, not a smart contract. Unspent funds come back when I end the program and ask the operator to return them.</span></label>`;
  const nav = `<div class="row" style="gap:.5rem;margin-top:.9rem;flex-wrap:wrap">${W.step > 1 ? '<button class="sm" onclick="window.trw.go(-1)">Back</button>' : ''}${W.step < 4 ? `<button class="sm pri" ${W.step === 1 && !W.mine.length ? 'disabled' : ''} onclick="window.trw.go(1)">Next</button>` : `<button class="sm pri" ${!W.ok || W.busy ? 'disabled' : ''} onclick="window.trw.create()">${W.busy ? esc(W.busy) : 'Lock pool and start rewards'}</button>`}<button class="sm" onclick="window.trw.close()">Cancel</button></div>`;
  return `<div class="card c12" style="border-color:#34f5a4"><div class="row" style="justify-content:space-between;gap:.6rem;flex-wrap:wrap"><div class="k">Set up token rewards</div><div class="row" style="gap:.3rem;flex-wrap:wrap">${steps}</div></div>${b}${W.err ? `<div class="dn" style="margin-top:.6rem">${esc(W.err)}</div>` : ''}${W.done ? `<div class="up" style="margin-top:.6rem">${esc(W.done)}</div>` : ''}${nav}</div>`;
}
const rate = (r: any) => r.mode === 'apy' ? `${fmt(r.rate, 2)}% a year on the balance, paid ${({hour:'hourly',day:'daily',week:'weekly',month:'monthly',year:'yearly'} as any)[r.period] || r.period}` : `${fmt(r.rate, 6)} ${esc(r.token)} per holder each ${r.period}${r.minHold ? ` (hold at least ${fmt(r.minHold, 2)})` : ''}`;
const pill = (s: string) => `<span class="chip" style="${s === 'paying' ? 'background:rgba(52,245,164,.18);color:#34f5a4' : 'background:rgba(255,255,255,.1)'}">${esc(s)}</span>`;
const eta = (t: number) => { const m = Math.max(0, Math.round((t - Date.now()) / 60000)); return m < 90 ? m + ' min' : m < 2880 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' days'; };
function body(): string {
  const d = S.d;
  if (ctx.xrpl()) return '<div class="card c12"><div class="k">Other tokens</div><div class="muted" style="margin-top:.4rem">Token rewards are paid to LUMA wallets. Switch the wallet type to LUMA.</div></div>';
  if (!d) return `<div class="card c12"><div class="k">Other tokens</div><div class="${S.err ? 'dn' : 'muted'}" style="margin-top:.4rem">${esc(S.err || 'Loading…')}</div><div style="margin-top:.6rem"><button class="sm" onclick="window.trw.load()">Try again</button></div></div>`;
  const rows: any[] = d.rows || [], mine: any[] = d.mine || [], all: any[] = d.programs || [], mineIds = new Set(rows.map((r: any) => r.id));
  const earn = rows.length ? rows.map((r: any) => `<div class="card" style="padding:1rem;margin-top:.6rem"><div class="row" style="justify-content:space-between;gap:.6rem;flex-wrap:wrap"><div><b>${esc(r.name || r.token)}</b> ${pill(r.status)}<div class="muted" style="font-size:.78rem">${esc(r.token)} · ${rate(r)}</div></div><div style="text-align:right"><div class="muted" style="font-size:.74rem">Ready to collect</div><b>${fmt(r.pending, 6)} ${esc(r.token)}</b></div></div>
    <div class="row" style="gap:1.2rem;flex-wrap:wrap;font-size:.84rem;margin-top:.5rem"><span>You hold <b>${fmt(r.held, 4)}</b>${r.qualifies ? '' : ' <span class="dn">below the minimum</span>'}</span><span>About <b>${fmt(r.perMonth, 6)}</b> a month</span><span>Next period in <b>${eta(r.nextAt)}</b></span><span>Collected <b>${fmt(r.claimed, 6)}</b> (${r.collects}×)</span></div>
    <div style="margin-top:.6rem"><button class="sm pri" ${S.busy || r.pending <= 0 ? 'disabled' : ''} onclick="window.trw.collect('${r.id}')">Collect ${esc(r.token)}</button></div></div>`).join('') : '<div class="muted" style="margin-top:.5rem">You hold none of the tokens that pay rewards yet. Browse the programs below.</div>';
  const list = all.filter(p => !mineIds.has(p.id)).map((p: any) => `<div class="card" style="padding:1rem;margin-top:.6rem"><div class="row" style="justify-content:space-between;gap:.6rem;flex-wrap:wrap"><div><b>${esc(p.name || p.token)}</b> ${pill(p.status)}<div class="muted" style="font-size:.78rem">${esc(p.token)} · ${rate(p)}</div></div><div class="muted" style="font-size:.78rem;text-align:right">by ${esc(String(p.owner).slice(0, 8))}…<br>${fmt(p.left, 2)} of ${fmt(p.budget, 2)} left</div></div></div>`).join('');
  const made = mine.map((p: any) => `<div class="card" style="padding:1rem;margin-top:.6rem"><div class="row" style="justify-content:space-between;gap:.6rem;flex-wrap:wrap;align-items:flex-start"><div><b>${esc(p.name || p.token)}</b> ${pill(p.status)}<div class="muted" style="font-size:.78rem">${esc(p.token)} · ${rate(p)}<br>Pool left ${fmt(p.left, 4)} of ${fmt(p.budget, 4)}</div></div><div class="row" style="gap:.4rem"><button class="sm" onclick="window.trw.topup('${p.id}')">Add funds</button>${p.status === 'ended' ? '' : `<button class="sm" onclick="window.trw.end('${p.id}')">End</button>`}</div></div></div>`).join('') || '<div class="muted" style="margin-top:.5rem">You have not set up rewards for a token yet.</div>';
  const done = S.done ? `<div class="up" style="margin-top:.5rem">Sent to your wallet: ${(S.done.results || []).filter((x: any) => x.ok).map((x: any) => fmt(x.net, 8) + ' ' + esc(x.name)).join(', ')}</div>` : '';
  return `<div class="card c12" style="background:linear-gradient(135deg,rgba(56,189,248,.12),rgba(52,211,153,.08))"><div class="k">Other tokens</div><div class="muted" style="margin-top:.2rem">Every custom token on this network that pays its holders. ${all.length} program${all.length === 1 ? '' : 's'} listed${S.err ? ` · <span class="dn">${esc(S.err)}</span>` : ''}.</div></div>
  <div id="trw_wiz" style="display:contents">${wizard()}</div>
  <div class="card c12"><div class="k">Paying you</div>${earn}${done}</div>
  <div class="card c12"><div class="k">All token reward programs</div>${list || '<div class="muted" style="margin-top:.5rem">No other programs yet.</div>'}</div>
  <div class="card c12"><div class="k">Your programs</div>${made}</div>
  <div class="card c12"><div class="k">How it works</div><ul class="muted" style="margin:.5rem 0 0 1.1rem;line-height:1.6"><li>Only the account that issued a token can create its rewards.</li><li>The pool sits in the node's rewards escrow and pays holders until it runs out.</li><li>Only finished periods count, and each counts the smaller of your balance at its start and now, so buying just before a payout earns nothing.</li><li>A wallet starts counting from the first full period after it is seen holding the token (opening this page counts).</li></ul></div>`;
}
const repaint = () => { const el = $('trw'); if (el) el.innerHTML = body(); };
const rewiz = () => { const el = $('trw_wiz'); if (el) el.innerHTML = wizard(); };
async function load() { try { S.d = await withRetry(get, 3, 1200); S.err = S.d.ok ? '' : (S.d.error || ''); if (!S.d.ok) S.d = null; } catch (e: any) { S.err = String(e?.message || e); } repaint(); autoRetry('trw', load, () => !!S.err && !S.d); }
export function mount() { if (!$('trw')) return; repaint(); void load(); void loadMine().then(rewiz); clearInterval(t0); t0 = window.setInterval(() => { if (!$('trw')) { clearInterval(t0); return; } if (!document.hidden && !S.busy) void load(); }, 30000); }
export const unmount = () => clearInterval(t0);
async function sig(op: 'collect' | 'end', extra: any) {
  const w = walletOf(); if (!w) throw new Error('Unlock your vault with this wallet to continue.');
  const ch = await post('challenge', { address: w.classic, op, ...extra }); if (!ch.ok) throw new Error(ch.error || 'Could not start.');
  const kw = xrpl.Wallet.fromSeed(w.seed); if (kw.classicAddress !== w.classic) throw new Error("This wallet's key does not match its address.");
  return { id: ch.id, publicKey: kw.publicKey, signature: sign(hex(ch.message), kw.privateKey) };
}
const guard = async (label: string, fn: () => Promise<void>) => { if (S.busy) return; S.busy = label; S.err = ''; repaint(); try { await fn(); } catch (e: any) { S.err = String(e?.message || e); } S.busy = ''; await load(); };
const pay = async (cur: string, value: string, memoType: string, memo: any) => {
  const a = me(), info = await get(); if (!info.escrowClassic) throw new Error('The rewards escrow is not ready. Try again in a minute.');
  const r = await ctx.submit({ TransactionType: 'Payment', Account: a, Destination: info.escrowClassic, Amount: { currency: cur, issuer: a, value }, Memos: [{ Memo: { MemoType: hex(memoType), MemoData: hex(JSON.stringify(memo)) } }] });
  if (!r.ok || !r.hash) throw new Error('The payment failed: ' + (r.msg || 'no hash')); return r.hash;
};
(window as any).trw = {
  load: () => load(),
  open() { W.open = true; W.step = 1; W.err = ''; W.done = ''; W.ok = false; void loadMine().then(rewiz); rewiz(); },
  close() { W.open = false; rewiz(); },
  set(k: string, v: any, re?: boolean) { (W as any)[k] = v; if (re) rewiz(); else { const e = $('trw_pv'); if (e) e.innerHTML = preview(); } },
  go(n: number) {
    W.err = ''; if (n > 0) { if (W.step === 1 && !sel()) { W.err = 'Choose a token first.'; rewiz(); return; } if (W.step === 2 && !(num(W.rate) > 0)) { W.err = 'Enter a rate above 0.'; rewiz(); return; } if (W.step === 3 && !(num(W.pool) > 0)) { W.err = 'Enter a pool above 0.'; rewiz(); return; } }
    W.step = Math.max(1, Math.min(4, W.step + n)); rewiz();
  },
  async create() {
    if (W.busy || !W.ok) return; const s = sel(); if (!s) return; W.busy = 'Setting up the escrow…'; W.err = ''; rewiz();
    try {
      const a = me();
      try { const ai = await ctx.req('account_info', { account: a, ledger_index: 'validated' }); if (!(Number(ai.account_data.Flags || 0) & 0x00800000)) { W.busy = 'Enabling payouts on your token…'; rewiz(); const r0 = await ctx.submit({ TransactionType: 'AccountSet', Account: a, SetFlag: 8 }); if (!r0.ok) throw new Error('Could not enable rippling on your token account (needed so holders can be paid): ' + (r0.msg || '')); } } catch (e: any) { if (/rippling/.test(String(e?.message))) throw e; }   // payouts move between holders through the issuer, which needs DefaultRipple
      const pr = await post('prepare', { cur: s.cur, iss: a }); if (!pr.ok) throw new Error(pr.error || 'The escrow could not be prepared.');
      W.busy = 'Locking the pool…'; rewiz();
      const hash = await pay(s.cur, String(num(W.pool)), 'luma-tokrw-create', { v: 1, t: s.cur, i: a, m: W.mode, p: W.per, a: num(W.rate), h: W.mode === 'fixed' ? num(W.minHold) : 0, nm: W.title || s.name + ' rewards' });
      W.busy = 'Registering the program…'; rewiz(); await retry('create', { hash });
      W.done = 'Rewards are live. Holders can see them in the Other tokens list.'; W.ok = false; W.busy = ''; ctx.toast('Token rewards started', false); await load(); setTimeout(() => { W.open = false; W.done = ''; rewiz(); }, 5000);
    } catch (e: any) { W.err = String(e?.message || e); W.busy = ''; }
    rewiz();
  },
  collect: (id: string) => guard('Collecting…', async () => { const r = ((S.d && S.d.rows) || []).find((x: any) => x.id === id); if (r) await ensureMyLine(r.tokenCur, ctx.toClassic(r.tokenIssuer), false); const s = await sig('collect', { only: [id] }); const x = await post('collect', s); if (!x.ok) throw new Error(x.error || 'The collect was not accepted.'); S.done = x; ctx.toast('Rewards collected', false); setTimeout(() => { S.done = null; repaint(); }, 6000); }),
  end: (id: string) => { if (!confirm('End this program? Rewards stop growing; what holders already earned can still be collected. Ask the node operator to return the unspent pool.')) return; return guard('Ending…', async () => { const s = await sig('end', { program: id }); const r = await post('end', s); if (!r.ok) throw new Error(r.error || 'Could not end the program.'); ctx.toast('Program ended', false); }); },
  topup: (id: string) => { const p = ((S.d && S.d.mine) || []).find((x: any) => x.id === id); if (!p) return; const v = num(prompt(`Add how many ${p.token} to this program?`, '100')); if (!(v > 0)) return;
    return guard('Adding funds…', async () => { const h = await pay(p.tokenCur, String(v), 'luma-tokrw-fund', { p: id }); await retry('fund', { hash: h }); ctx.toast('Funds added', false); }); },
};
