// Create token page: the Index token and Stablecoin tabs. Pure rules live in indexmath.ts and stablemath.ts; this file is the form, the estimates and the creation steps.
import * as xrpl from 'xrpl';
import { ctx } from './ctx.ts';
import * as M from './market.ts';
import * as X from './indexmath.ts';
import * as S from './stablemath.ts';
import { H, hexOf, tkApi } from './tokens.ts';
import { info } from './chain.ts';
import { esc, fmt, hexName, usd } from './util.ts';

const T_INDEX = 'luma-index-def', T_STABLE = 'luma-stable-def', BURN = 'rrrrrrrrrrrrrrrrrrrrBZbvji', LOSS_FEE = 0.3;
interface Asset { key: string; sym: string; cur?: string; iss?: string; px: number; have: number }
let DATA: { assets: Asset[]; base: number; inc: number; usdPerNative: number; usdKey: string; usdHave: number; native: number } = { assets: [], base: 1, inc: 0.2, usdPerNative: 0, usdKey: '', usdHave: 0, native: 0 };
const IX = { comps: [] as { key: string; w: string }[], band: '5', hours: '24', mint: '0.5', redeem: '0.5', mgmt: '0.5', p0: '1' };
const ST = { peg: '1', b: 'LUMA', r: '120', mf: '0.5', rf: '0.5', m: 'escrow', e0: '' };
const $ = (id: string) => document.getElementById(id) as HTMLInputElement | null;
const num = (v: string) => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
const supplyNow = () => num(($('tk_sup')?.value || '').trim());

H.init = async () => {
  const acc = ctx.account() as string; if (!acc) return;
  const [snap, lines, ai, inf] = await Promise.all([M.snapshot().catch(() => null), ctx.req('account_lines', { account: acc, ledger_index: 'validated', limit: 400 }).catch(() => null), ctx.req('account_info', { account: acc, ledger_index: 'validated' }).catch(() => null), info().catch(() => null)]);
  const nat = snap && (snap as any).usdPerNative ? Number((snap as any).usdPerNative) : 0, nb = ai && ai.account_data ? Number(ai.account_data.Balance) / 1e6 : 0, assets: Asset[] = [{ key: 'native', sym: ctx.native(), px: 1, have: Math.max(0, nb - (inf ? inf.reserveBase + inf.reserveInc * Number(ai?.account_data?.OwnerCount || 0) : 2)) }];
  let usdHave = 0; const uk = snap ? (snap as any).usdKey || '' : '';
  for (const l of (lines && lines.lines) || []) { const key = l.currency + '|' + l.account, px = snap ? (snap as any).px.get(key) : null, bal = Number(l.balance || 0); if (key === uk) usdHave = bal; if (px > 0 && bal > 0) assets.push({ key, sym: hexName(l.currency), cur: l.currency, iss: l.account, px, have: bal }); }
  DATA = { assets, base: inf ? inf.reserveBase : 1, inc: inf ? inf.reserveInc : 0.2, usdPerNative: nat, usdKey: uk, usdHave, native: assets[0].have };
  if (!IX.comps.length) IX.comps = assets.slice(0, 2).map((a, i) => ({ key: a.key, w: i === 0 ? '60' : '40' }));
  if (assets.length < 2 && IX.comps.length > 1) IX.comps = IX.comps.slice(0, 1);
};
const symOf = (k: string) => (DATA.assets.find(a => a.key === k) || { sym: k === 'native' ? ctx.native() : hexName(k.split('|')[0]) }).sym;
const comps = (): X.Comp[] => IX.comps.map(c => ({ key: c.key, sym: symOf(c.key), w: num(c.w), price: (DATA.assets.find(a => a.key === c.key) || { px: null as any }).px }));
const px = (b: string) => (b === 'USD' ? 1 : DATA.usdPerNative);   // USD price of one backing unit
const L2U = () => DATA.usdPerNative;
// A stablecoin's pool must hold the pair asset worth exactly what the coins are worth ($1 each), and the backing deposit must be worth at least $1.
const poolPair = (): { on: boolean; key: string; usdPx: number; coins: number; amt: number } => { const on = !!$('tk_pool')?.checked, key = ($('tk_pp')?.value || 'native').trim(), usdPx = key === 'native' ? DATA.usdPerNative : key === DATA.usdKey ? 1 : (DATA.assets.find(x => x.key === key)?.px || 0) * DATA.usdPerNative; return { on, key, usdPx, coins: num($('tk_pt')?.value || ''), amt: num($('tk_pa')?.value || '') }; };
const dxk = (l: string, v: string) => `<div class="dxkv"><span class="mut">${l}</span><b>${v}</b></div>`;
const bad = (t: string) => `<div style="color:#ff6b7a;font-size:.8rem;margin:.3rem 0">${esc(t)}</div>`, warn = (t: string) => `<div style="color:#ffcf6b;font-size:.8rem;margin:.3rem 0">${esc(t)}</div>`;

function ixInner(): string {
  const cs = comps(), sup = supplyNow(), p0 = num(IX.p0), nat = ctx.native(), wsum = cs.reduce((a, c) => a + c.w, 0);
  const opts = (sel: string) => DATA.assets.map(a => `<option value="${esc(a.key)}" ${a.key === sel ? 'selected' : ''}>${esc(a.sym)}</option>`).join('');
  const rows = IX.comps.map((c, i) => `<div class="row" style="gap:.4rem;margin:.25rem 0"><select onchange="window.tk.ixChg(${i},'key',this.value)" style="flex:2">${opts(c.key)}</select><input value="${esc(c.w)}" inputmode="decimal" style="width:5rem" oninput="window.tk.ixChg(${i},'w',this.value)"><span class="mut">%</span><button class="sm ghost" onclick="window.tk.ixDel(${i})">Remove</button></div>`).join('');
  const f = (id: string, l: string, v: string, h = '') => `<label class="mut" style="font-size:.74rem">${l}<input value="${esc(v)}" inputmode="decimal" oninput="window.tk.ixSet('${id}',this.value)" ${h}></label>`;
  let est = '';
  const errs = X.validate(cs, { band: num(IX.band), mintFee: num(IX.mint), redeemFee: num(IX.redeem), mgmt: num(IX.mgmt), supply: sup, startPrice: p0 });
  if (errs) est += bad(errs);
  if (!(L2U() > 0)) est += warn('No LUMA price in USD is available yet, so dollar figures are left out.');
  if (!errs && cs.every(c => c.price)) {
    const plan = X.seedPlan(sup, p0, cs), non = cs.filter(c => c.key !== 'native').length, res = X.vaultReserve(non, DATA.base, DATA.inc), have: Record<string, number> = {}; for (const a of DATA.assets) have[a.key] = a.have;
    const sf = X.shortfall(plan.rows.map(r => ({ key: r.key, amount: r.amount })), have, res), cost = X.costEstimate(plan.value, { turnoverPctYear: 200, swapFeePct: LOSS_FEE, impactPct: 0.3, mgmtPct: num(IX.mgmt) });
    est += `<table style="width:100%;font-size:.78rem;margin:.4rem 0"><thead><tr><th style="text-align:left">Asset</th><th>Goes in the vault</th><th>Worth (${esc(nat)})</th><th>You hold</th><th>Short by</th></tr></thead><tbody>${sf.rows.map((r, i) => `<tr><td><b>${esc(plan.rows[i].sym)}</b></td><td style="text-align:right">${fmt(plan.rows[i].amount, 4)}</td><td style="text-align:right">${fmt(plan.rows[i].value, 2)}</td><td style="text-align:right">${fmt(r.have, 4)}</td><td style="text-align:right;color:${r.short > 0 ? '#ff6b7a' : 'inherit'}">${r.short > 0 ? fmt(r.short, 4) : '–'}</td></tr>`).join('')}</tbody></table>`;
    est += dxk('Basket value at start', `${fmt(plan.value, 2)} ${esc(nat)}${L2U() > 0 ? ' · ' + usd(plan.value * L2U()) : ''}`) + dxk('Vault wallet needs for itself', `${fmt(res, 2)} ${esc(nat)}`) + dxk('Value of one token at start', `${fmt(p0, 6)} ${esc(nat)}`);
    est += dxk('Yearly cost of keeping it balanced', `about ${fmt(cost.cost, 2)} ${esc(nat)} in trading, ${fmt(cost.fee, 2)} in management fee`) + `<div class="mut" style="font-size:.72rem">Assumes the basket is traded about twice its size a year at a ${LOSS_FEE}% pool fee plus 0.3% price impact. Real costs depend on pool depth.</div>`;
    if (sf.rows.some(r => r.short > 0)) est += bad('You do not hold enough of one or more assets to fill the vault. Lower the supply or the start price, or get more of them.');
  }
  return `<div class="lpcard" style="margin:.6rem 0"><div class="k">Basket: what the index token is made of</div>
    <p class="mut" style="font-size:.78rem;margin:.3rem 0">One token that stands for a basket of LUMA-chain assets. The assets sit in a vault wallet. Weights must add up to 100%${wsum ? ` (now ${fmt(wsum, 1)}%)` : ''}.</p>
    ${rows}<div class="row" style="gap:.4rem;margin:.3rem 0"><button class="sm ghost" onclick="window.tk.ixAdd()">Add an asset</button><button class="sm ghost" onclick="window.tk.ixEven()">Split evenly</button></div>
    <div class="fgrid" style="margin-top:.4rem">${f('p0', 'Start value of one token (' + esc(nat) + ')', IX.p0)}${f('band', 'Rebalance when drift reaches (%)', IX.band)}${f('hours', 'No more often than (hours)', IX.hours)}${f('mint', 'Mint fee (%)', IX.mint)}${f('redeem', 'Redeem fee (%)', IX.redeem)}${f('mgmt', 'Management fee (% a year)', IX.mgmt)}</div>
    <div id="tk_ixest" style="margin-top:.4rem">${est}</div>
    <div class="mut" style="font-size:.74rem;margin-top:.4rem">The supply above is how many index tokens you start with. You run the vault, so holders trust you to keep it backed. Mint, redeem and rebalance are done by you from the vault wallet with Swap and Send. The Data page shows the backing live.</div></div>`;
}
function stInner(): string {
  const sup = supplyNow(), peg = num(ST.peg), r = num(ST.r), e0 = num(ST.e0), nat = ctx.native(), p = px(ST.b), burn = ST.m === 'burn';
  const f = (id: string, l: string, v: string) => `<label class="mut" style="font-size:.74rem">${l}<input value="${esc(v)}" inputmode="decimal" oninput="window.tk.stSet('${id}',this.value)"></label>`;
  const errs = S.validate({ p: peg, b: ST.b as any, r, mf: num(ST.mf), rf: num(ST.rf), m: ST.m as any, e0 });
  let est = errs.map(bad).join('');
  if (!(p > 0)) est += warn('No price is available for the first backing yet.');
  if (p > 0 && peg > 0 && r > 0) {
    const need = S.backingFor(sup, peg, r, p), mx = S.maxUnits(e0, peg, r, p), cov = S.coverage(e0, p, sup, peg), have = ST.b === 'USD' ? DATA.usdHave : DATA.native, res = (DATA.base + DATA.inc * 2 + 1) * 2;
    est += dxk('Backing needed for the starting supply', `${fmt(need, 4)} ${ST.b === 'USD' ? 'USD' : esc(nat)}${ST.b === 'LUMA' && L2U() > 0 ? ' · ' + usd(need * L2U()) : ''}`) + dxk('Most coins your first deposit can stand behind', fmt(mx, 2)) + dxk('Backing after you deposit', cov == null ? '–' : fmt(cov, 1) + '% (target ' + fmt(r, 0) + '%)') + dxk('You hold now', `${fmt(have, 4)} ${ST.b === 'USD' ? 'USD' : esc(nat)}`) + dxk('Issuer and vault wallets need for themselves', `about ${fmt(res, 2)} ${esc(nat)}`);
    if (sup > mx + 1e-9 && e0 > 0) est += bad('The first deposit does not cover that many coins at this backing ratio. Raise the deposit or lower the supply.');
    if (e0 > have + 1e-9) est += bad(`You only hold ${fmt(have, 4)} of the first backing.`);
    const pp = poolPair();
    if (pp.on) { if (!(pp.usdPx > 0)) est += bad('A stablecoin pool can only be paired with ' + nat + ' or USD, and the pair needs a price.'); else { const need = pp.coins / pp.usdPx; est += dxk('Pool: pair asset worth exactly $1 per coin', `${fmt(need, 4)} ${pp.key === 'native' ? esc(nat) : 'USD'}`) + `<div class="row" style="gap:.4rem"><button class="sm ghost" onclick="window.tk.stPool()">Fill the pool amount to $1 per coin</button></div>`; if (pp.amt > 0 && Math.abs(pp.amt * pp.usdPx - pp.coins) > pp.coins * 0.02) est += bad(`The pool is not at $1 per coin: ${fmt(pp.amt, 4)} is worth ${usd(pp.amt * pp.usdPx)} for ${fmt(pp.coins, 2)} coins.`); } }
    if (e0 * p < 1) est += bad('The first backing must be worth at least $1.');
    const mq = S.mintQuote(100, peg, p, num(ST.mf)), rq = S.redeemQuote(100, peg, p, num(ST.rf));
    est += `<div class="mut" style="font-size:.76rem;margin-top:.3rem">Minting 100 coins costs ${fmt(mq.pay, 4)} ${ST.b === 'USD' ? 'USD' : esc(nat)} (fee ${fmt(mq.fee, 4)}). Redeeming 100 returns ${fmt(rq.get, 4)} (fee ${fmt(rq.fee, 4)}).</div>`;
  }
  return `<div class="lpcard" style="margin:.6rem 0"><div class="k">Stablecoin: peg and backing</div>
    <p class="mut" style="font-size:.78rem;margin:.3rem 0">Every coin must be backed. The first backing has to be LUMA or USD, and it is deposited when you create the coin. Other pools can be added as extra backing afterwards, in the control panel, once the first backing covers the costs.</p>
    <div class="fgrid"><label class="mut" style="font-size:.74rem">One coin is worth<input value="1 US dollar, fixed" disabled></label><label class="mut" style="font-size:.74rem">First backing<select onchange="window.tk.stSet('b',this.value)"><option value="LUMA" ${ST.b === 'LUMA' ? 'selected' : ''}>${esc(nat)}</option><option value="USD" ${ST.b === 'USD' ? 'selected' : ''}>USD</option></select></label>${f('r', 'Backing ratio (%)', ST.r)}${f('e0', 'First deposit (' + (ST.b === 'USD' ? 'USD' : esc(nat)) + ')', ST.e0)}${f('mf', 'Mint fee (%)', ST.mf)}${f('rf', 'Redeem fee (%)', ST.rf)}</div>
    <label class="mut" style="font-size:.74rem;display:block;margin-top:.4rem">How the backing is kept<select onchange="window.tk.stSet('m',this.value)"><option value="escrow" ${ST.m === 'escrow' ? 'selected' : ''}>Held in the vault (escrow), rebalanced between ${esc(nat)} and USD</option><option value="burn" ${ST.m === 'burn' ? 'selected' : ''}>Burned, like USD (${esc(nat)} only, cannot be redeemed from a vault)</option></select></label>
    ${burn ? warn('Burned backing is gone for good. Redeeming then depends on the control panel paying out from its own reserve, the same way USD works.') : ''}
    <div id="tk_stest" style="margin-top:.4rem">${est}</div>
    <div class="mut" style="font-size:.74rem;margin-top:.4rem">The supply above is how many coins you start with. After creation, import the issuer and vault wallets into the control panel (Stablecoins page) to turn on minting, redeeming, burn and rebalance, set up the same way as USD.</div></div>`;
}
const draw = (full = false) => { const el = document.getElementById('tk_xp'); if (!el) return; if (full) { el.innerHTML = H.tab === 'index' ? ixInner() : stInner(); return; } const box = document.getElementById(H.tab === 'index' ? 'tk_ixest' : 'tk_stest'); if (!box) return; const t = document.createElement('div'); t.innerHTML = H.tab === 'index' ? ixInner() : stInner(); const nb = t.querySelector(H.tab === 'index' ? '#tk_ixest' : '#tk_stest'); if (nb) box.innerHTML = nb.innerHTML; };
H.panel = () => `<div id="tk_xp">${H.tab === 'index' ? ixInner() : stInner()}</div>`;
// the supply box also feeds the estimates
document.addEventListener('input', e => { if ((e.target as HTMLElement)?.id === 'tk_sup' && H.tab !== 'token') draw(); });
Object.assign(tkApi, {
  ixSet: (k: string, v: string) => { (IX as any)[k] = v; draw(); },
  ixChg: (i: number, k: 'key' | 'w', v: string) => { if (IX.comps[i]) IX.comps[i][k] = v; draw(k === 'key'); },
  ixAdd: () => { const used = new Set(IX.comps.map(c => c.key)), a = DATA.assets.find(x => !used.has(x.key)); if (!a || IX.comps.length >= X.LIMITS.maxComps) return ctx.toast('No more priced assets to add', true); IX.comps.push({ key: a.key, w: '10' }); draw(true); },
  ixDel: (i: number) => { IX.comps.splice(i, 1); draw(true); },
  ixEven: () => { const n = IX.comps.length; if (!n) return; const w = Math.floor((100 / n) * 100) / 100; IX.comps.forEach((c, i) => { c.w = String(i === n - 1 ? Math.round((100 - w * (n - 1)) * 100) / 100 : w); }); draw(true); },
  stPool: () => { const pp = poolPair(); if (!(pp.usdPx > 0) || !(pp.coins > 0)) return ctx.toast('Enter the coins for the pool first', true); const e = $('tk_pa'); if (e) e.value = String(Math.ceil((pp.coins / pp.usdPx) * 1e6) / 1e6); draw(); },
  stSet: (k: string, v: string) => { (ST as any)[k] = v; if (k === 'b' && v === 'USD' && ST.m === 'burn') ST.m = 'escrow'; draw(k === 'b' || k === 'm'); },
});
let VAULT: any = null, NAME = 'Token';
const defOf = (): { t: string; json: string } => {
  if (H.tab === 'index') { const e = X.encodeDef({ v: 1, c: IX.comps.map(c => { const a = DATA.assets.find(x => x.key === c.key); return [c.key === 'native' ? 'native' : (a?.cur as string), c.key === 'native' ? '' : (a?.iss as string), num(c.w)] as [string, string, number]; }), b: num(IX.band), h: num(IX.hours), m: num(IX.mint), r: num(IX.redeem), f: num(IX.mgmt), va: VAULT.classicAddress, p0: num(IX.p0) }); if (e.err) throw new Error(e.err); return { t: T_INDEX, json: e.json }; }
  return { t: T_STABLE, json: S.encodeDef({ v: 1, p: num(ST.peg), b: ST.b as any, r: num(ST.r), mf: num(ST.mf), rf: num(ST.rf), m: ST.m as any, va: VAULT.classicAddress, e0: num(ST.e0) }) };
};
H.check = async (supply: number) => {
  await H.init!(); NAME = (document.getElementById('tk_name') as HTMLInputElement)?.value.trim() || 'Token';
  if (H.tab === 'index') { const cs = comps(), err = X.validate(cs, { band: num(IX.band), mintFee: num(IX.mint), redeemFee: num(IX.redeem), mgmt: num(IX.mgmt), supply, startPrice: num(IX.p0) }); if (err) throw new Error(err); if (cs.some(c => !c.price)) throw new Error('One of the assets has no price right now.'); const plan = X.seedPlan(supply, num(IX.p0), cs), have: Record<string, number> = {}; for (const a of DATA.assets) have[a.key] = a.have; const sf = X.shortfall(plan.rows.map(r => ({ key: r.key, amount: r.amount })), have, X.vaultReserve(cs.filter(c => c.key !== 'native').length, DATA.base, DATA.inc)); const s = sf.rows.find(r => r.short > 0); if (s) throw new Error(`You are short of ${symOf(s.key)} by ${fmt(s.short, 4)}.`); return; }
  const errs = S.validate({ sym: (document.getElementById('tk_sym') as HTMLInputElement)?.value.trim(), p: num(ST.peg), b: ST.b as any, r: num(ST.r), mf: num(ST.mf), rf: num(ST.rf), m: ST.m as any, e0: num(ST.e0) }); if (errs.length) throw new Error(errs[0]);
  const p = px(ST.b); if (!(p > 0)) throw new Error('No price is available for the first backing yet.');
  if (supply > S.maxUnits(num(ST.e0), num(ST.peg), num(ST.r), p) + 1e-9) throw new Error('The first deposit does not cover that many coins at this backing ratio.');
  if (num(ST.e0) > (ST.b === 'USD' ? DATA.usdHave : DATA.native) + 1e-9) throw new Error('You do not hold enough of the first backing.');
  if (ST.b === 'USD' && !DATA.usdKey) throw new Error('USD is not set up on this network yet.');
  if (num(ST.e0) * p < 1) throw new Error('The first backing must be worth at least $1.');
  const pp = poolPair();
  if (pp.on) { if (!(pp.usdPx > 0)) throw new Error('That pair token has no pool price yet, so its dollar value is unknown. Pair with LUMA, USD or a token that already trades.'); if (pp.coins > supply) throw new Error('The pool cannot hold more coins than the supply.'); if (Math.abs(pp.amt * pp.usdPx - pp.coins) > pp.coins * 0.02) throw new Error(`The pool must be at $1 per coin: ${fmt(pp.amt, 4)} of the pair is worth ${usd(pp.amt * pp.usdPx)} for ${fmt(pp.coins, 2)} coins.`); if (pp.coins > 0 && num(ST.e0) * p + 1e-9 < supply * num(ST.r) / 100) throw new Error('The backing must cover every coin, including the ones in the pool.'); }
};
H.steps = (supply: number) => {
  if (H.tab === 'index') return ['Create the vault wallet and keep its key in your vault', 'Fund the vault wallet', 'Record the index rules on the issuer', ...IX.comps.map(c => `Move ${symOf(c.key)} into the vault`)];
  return ['Create the vault wallet and keep its key in your vault', 'Fund the vault wallet', 'Record the stablecoin rules on the issuer and allow escrow', ...(ST.m === 'burn' ? [`Burn the first backing (${fmt(num(ST.e0), 4)} ${ctx.native()})`] : [`Deposit the first backing (${fmt(num(ST.e0), 4)} ${ST.b === 'USD' ? 'USD' : ctx.native()}) into the vault`])];
};
H.run = async ({ issuer, acc, run, supply }) => {
  const name = NAME, inf = await info();
  VAULT = xrpl.Wallet.generate();
  await run(async () => { await ctx.addWallet('Vault: ' + name, VAULT.seed as string, VAULT.classicAddress); return { ok: true }; });
  const nTrust = H.tab === 'index' ? IX.comps.filter(c => c.key !== 'native').length : ST.b === 'USD' ? 1 : 0;
  await run(() => ctx.submit({ TransactionType: 'Payment', Account: acc, Destination: VAULT.classicAddress, Amount: String(Math.round(X.vaultReserve(nTrust, inf.reserveBase, inf.reserveInc) * 1e6)) }));
  const d = defOf();
  await run(async () => {
    const r = await ctx.submitAs(issuer.seed as string, { TransactionType: 'AccountSet', Account: issuer.classicAddress, Memos: [{ Memo: { MemoType: hexOf(d.t), MemoFormat: hexOf('application/json'), MemoData: hexOf(d.json) } }] });
    if (r.ok && H.tab === 'stable') await ctx.submitAs(issuer.seed as string, { TransactionType: 'AccountSet', Account: issuer.classicAddress, SetFlag: 17 }).catch(() => null);   // lets holders lock the coin in LockSafe; ignored if this node does not support it yet
    return r;
  });
  const move = async (key: string, amount: number): Promise<{ ok: boolean; msg?: string }> => {
    if (key === 'native') return ctx.submit({ TransactionType: 'Payment', Account: acc, Destination: VAULT.classicAddress, Amount: String(Math.round(amount * 1e6)) });
    const a = DATA.assets.find(x => x.key === key) as Asset, t = await ctx.submitAs(VAULT.seed as string, { TransactionType: 'TrustSet', Account: VAULT.classicAddress, LimitAmount: { currency: a.cur, issuer: a.iss, value: '1000000000000' } }); if (!t.ok) return t;
    return ctx.submit({ TransactionType: 'Payment', Account: acc, Destination: VAULT.classicAddress, Amount: { currency: a.cur, issuer: a.iss, value: String(Math.floor(amount * 1e6) / 1e6) } });
  };
  if (H.tab === 'index') { const plan = X.seedPlan(supply, num(IX.p0), comps()); for (const r of plan.rows) await run(() => move(r.key, r.amount)); return; }
  const n = num(ST.e0);
  if (ST.m === 'burn') await run(() => ctx.submit({ TransactionType: 'Payment', Account: acc, Destination: BURN, Amount: String(Math.round(n * 1e6)) }));
  else await run(() => move(ST.b === 'USD' ? DATA.usdKey : 'native', n));
};
for (const k of ['pest', 'pool', 'pct'] as const) { const o = tkApi[k]; tkApi[k] = (...a: any[]) => { const r = o(...a); if (H.tab === 'stable') setTimeout(() => draw(), 0); return r; }; }
