// TOKEN CONTROL: everything you can do with a token after it exists. Mint, burn, supply ceiling, hard cap, transfer fee, freeze, details, history, safety checklist.
// Pure rules are at the top (tested); the page below reads the ledger and only ever signs with the issuer wallets in your own vault.
import { ctx } from './ctx.ts';
import * as M from './market.ts';
import { clearCache, req } from './chain.ts';
import { registry, hexOf } from './tokens.ts';
import * as IXM from './indexmath.ts';
import { akey, esc, fmt, hexName, rippleToMs, short } from './util.ts';

const T_POLICY = 'luma-token-policy', T_INFO = 'luma-token-info', BURN_R = 'rrrrrrrrrrrrrrrrrrrrBZbvji';
export const FLAG = { locked: 0x00100000, noFreeze: 0x00200000, frozen: 0x00400000, auth: 0x00040000 };
// ------------------------------- pure rules -------------------------------
export const MAX_SUPPLY = 1e15;
export function mintCheck(supply: number, n: number, ceiling: number | null, locked: boolean, frozen: boolean): string {
  if (locked) return 'The supply is capped for good. No more can be minted.';
  if (frozen) return 'The token is frozen. Unfreeze it before minting.';
  if (!(n > 0)) return 'Enter an amount above zero.';
  if (supply + n > MAX_SUPPLY) return 'That is above the largest supply the ledger allows.';
  if (ceiling != null && supply + n > ceiling + 1e-9) return `That would take the supply to ${fmt(supply + n)}, above your ceiling of ${fmt(ceiling)}. Room left: ${fmt(Math.max(0, ceiling - supply))}.`;
  return '';
}
export const ceilingCheck = (supply: number, c: number): string => (!(c > 0) ? 'Enter a ceiling above zero.' : c < supply - 1e-9 ? `The ceiling cannot be below the supply that already exists (${fmt(supply)}).` : c > MAX_SUPPLY ? 'That is above the largest supply the ledger allows.' : '');
export const feeToRate = (pct: number): number | null => (pct >= 0 && pct <= 5 ? Math.round((1 + pct / 100) * 1e9) : null);
export const rateToFee = (rate: number | undefined): number => (rate && rate > 1e9 ? Math.round((rate / 1e9 - 1) * 1e6) / 1e4 : 0);
export interface Led { ms: number; hash: string; kind: 'mint' | 'burn'; amount: number; who: string }
/** Reads an issuer's own transactions: payments it sends are mints, payments it receives are burns. */
export function ledger(txs: any[], issuer: string, cur: string): Led[] {
  const out: Led[] = [];
  for (const x of txs) {
    const t = x.tx || x.tx_json || {}, meta = x.meta || x.metaData || {}; if (t.TransactionType !== 'Payment' || meta.TransactionResult !== 'tesSUCCESS') continue;
    const dl = meta.delivered_amount ?? t.Amount; if (!dl || typeof dl !== 'object' || dl.currency !== cur) continue;
    const n = Number(dl.value); if (!(n > 0)) continue; const ms = t.date ? rippleToMs(t.date) : 0, hash = t.hash || x.hash || '';
    if (t.Account === issuer) out.push({ ms, hash, kind: 'mint', amount: n, who: t.Destination }); else if (t.Destination === issuer) out.push({ ms, hash, kind: 'burn', amount: n, who: t.Account });
  }
  return out;
}
export const totals = (l: Led[]) => ({ minted: l.filter(x => x.kind === 'mint').reduce((a, x) => a + x.amount, 0), burned: l.filter(x => x.kind === 'burn').reduce((a, x) => a + x.amount, 0) });
export interface Check { ok: boolean | null; t: string; why: string }
export function safety(o: { locked: boolean; noFreeze: boolean; frozen: boolean; fee: number; ceiling: number | null; supply: number; topShare: number | null; pools: number }): { score: number; checks: Check[] } {
  const checks: Check[] = [
    { ok: o.locked, t: 'Supply capped for good', why: o.locked ? 'Nobody can mint more.' : 'You can still mint, so holders rely on you not to.' },
    { ok: o.ceiling != null || o.locked, t: 'Supply ceiling published', why: o.ceiling != null ? `Public limit of ${fmt(o.ceiling)}.` : 'No ceiling is recorded on the ledger.' },
    { ok: o.noFreeze, t: 'Freeze right given up', why: o.noFreeze ? 'Holders can never be frozen.' : o.frozen ? 'Frozen right now.' : 'You could still freeze the token.' },
    { ok: o.fee <= 1, t: 'Transfer fee 1% or less', why: `Fee is ${fmt(o.fee, 2)}%.` },
    { ok: o.pools > 0, t: 'Has a liquidity pool', why: o.pools > 0 ? `${o.pools} pool${o.pools > 1 ? 's' : ''}.` : 'No pool, so no price.' },
    { ok: o.topShare == null ? null : o.topShare < 50, t: 'Largest holder under 50%', why: o.topShare == null ? 'Not read yet.' : `Largest holder has ${fmt(o.topShare, 1)}%.` },
  ];
  const known = checks.filter(c => c.ok != null);
  return { score: known.length ? Math.round((known.filter(c => c.ok).length / known.length) * 100) : 0, checks };
}
// ------------------------------- page -------------------------------
interface Tk { issuer: string; seed: string; cur: string; name: string; supply: number; mine: number; locked: boolean; noFreeze: boolean; frozen: boolean; fee: number; ceiling: number | null; led: Led[]; desc: string; site: string; holders: { count: number; top: M.HolderRow[] } | null; pools: number; ix?: IXM.Def | null; err?: string }
const S: { list: Tk[]; sel: number; sec: string; busy: boolean; loaded: boolean } = { list: [], sel: 0, sec: 'mint', busy: false, loaded: false };
const $ = (id: string) => document.getElementById(id) as HTMLInputElement | null;
const val = (id: string) => ($(id)?.value || '').trim();
const CSS = `<style>
.tcp{--bg:#06090a;--p:#0e1513;--p2:#15201d;--l:#243530;--t:#f1f8f5;--m:#8ea69d;--a:#f5b84b;--a2:#ffe0a1;--g:#34d399;--r:#ff6b7a;--b:#5aa9ff;color:var(--t);width:100%;max-width:none;padding:1.2rem clamp(.8rem,3vw,2.2rem);min-height:100%;background:radial-gradient(900px 500px at 85% -10%,#f5b84b1c,transparent),radial-gradient(700px 500px at -5% 20%,#34d3991a,transparent),var(--bg)}
.tcp h2{margin:0;font-size:1.5rem}.tcp .sub{color:var(--m);font-size:.9rem;margin:.2rem 0 1rem}.tcp .mut{color:var(--m)}.tcp .up{color:var(--g)}.tcp .dn{color:var(--r)}
.tcp{overflow-x:hidden}@media(max-width:700px){.tcp .kp{grid-template-columns:1fr 1fr}.tcp table{display:block;overflow-x:auto}.tcp .forge{padding:1rem}.tcp .fr>*{flex:1 1 100%;min-width:0}.tcp input,.tcp textarea,.tcp select{max-width:100%}}.tcp .lay{display:grid;grid-template-columns:minmax(230px,300px) 1fr;gap:1.1rem;align-items:start}@media(max-width:900px){.tcp .lay{grid-template-columns:1fr}}
.tcp .side{display:flex;flex-direction:column;gap:.6rem}.tcp .tk{border-radius:20px;padding:.8rem .9rem;background:linear-gradient(160deg,var(--p2),var(--p));border:1px solid var(--l);cursor:pointer}.tcp .tk.on{border-color:var(--a);box-shadow:0 0 0 1px var(--a),0 12px 30px #f5b84b22}
.tcp .bar{height:6px;border-radius:9px;background:#ffffff14;overflow:hidden;margin-top:.5rem}.tcp .bar i{display:block;height:100%;background:linear-gradient(90deg,var(--g),var(--a))}
.tcp .hero{display:grid;grid-template-columns:minmax(260px,340px) 1fr;gap:1rem}@media(max-width:700px){.tcp .hero{grid-template-columns:1fr}}
.tcp .forge{position:relative;border-radius:28px;padding:1.3rem;background:linear-gradient(150deg,#3a2a0a,#a8741a 55%,#f5b84b);border:1px solid #ffffff40;box-shadow:0 28px 60px #0009,inset 0 1px #fff5;color:#1b1203;overflow:hidden}
.tcp .forge .ring{--p:0;width:150px;height:150px;border-radius:50%;margin:.2rem auto .6rem;background:conic-gradient(#1b1203 calc(var(--p)*1%),#1b120333 0);display:grid;place-items:center}.tcp .forge .ring i{width:112px;height:112px;border-radius:50%;background:#e9a93c;display:grid;place-items:center;font-style:normal;font-weight:800;text-align:center;font-size:.95rem;line-height:1.2}
.tcp .forge .row{display:flex;justify-content:space-between;font-size:.82rem;padding:.15rem 0}
.tcp .kp{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:.8rem}.tcp .st{border-radius:22px;padding:1rem 1.1rem;background:linear-gradient(160deg,var(--p2),var(--p));border:1px solid var(--l)}.tcp .st .k{color:var(--m);font-size:.78rem}.tcp .st .v{font-size:1.35rem;font-weight:800;margin-top:.2rem}
.tcp .tabs{display:flex;gap:.4rem;flex-wrap:wrap;margin:1.1rem 0 .6rem}.tcp .tabs button,.tcp button{border:0;border-radius:14px;padding:.55rem 1rem;font-weight:700;cursor:pointer;background:#ffffff12;color:var(--t)}.tcp .tabs button.on,.tcp button.pri{background:var(--a);color:#1b1203}.tcp button.crit{background:#ff6b7a22;color:var(--r);border:1px solid #ff6b7a55}.tcp button:disabled{opacity:.4;cursor:not-allowed}
.tcp .card{border-radius:24px;padding:1.1rem 1.2rem;background:linear-gradient(160deg,var(--p2),var(--p));border:1px solid var(--l);margin-top:.8rem}.tcp .card h3{margin:0 0 .3rem;font-size:1.05rem}
.tcp input,.tcp textarea{background:#0006;border:1px solid var(--l);border-radius:12px;color:var(--t);padding:.6rem .8rem;font:inherit}.tcp .fr{display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;margin-top:.5rem}.tcp .fr input{flex:1;min-width:140px}
.tcp table{width:100%;border-collapse:collapse;font-size:.86rem}.tcp th{color:var(--m);font-weight:600;text-align:left;padding:.45rem .5rem;font-size:.74rem}.tcp td{padding:.55rem .5rem;border-top:1px solid #ffffff0f}
.tcp .chk{display:flex;gap:.6rem;padding:.5rem 0;border-top:1px solid #ffffff0f;font-size:.86rem}.tcp .chk b{width:1.3rem}.tcp .err{color:var(--r);min-height:1.2rem;font-size:.84rem;margin-top:.4rem}
.tcp .tag{display:inline-block;padding:.1rem .5rem;border-radius:99px;font-size:.7rem;background:#f5b84b30;color:var(--a2);margin-left:.4rem}.tcp .tag.g{background:#34d39930;color:var(--g)}.tcp .tag.r{background:#ff6b7a30;color:var(--r)}
</style>`;
import * as LK from './lkstyle.ts';
export function shell() { return `${CSS}${LK.LK_CSS}<div class="tcp lk lk-gold fullpg" id="tcp"><h2>Mint, burn and cap</h2><div class="sub">Loading your tokens…</div></div>`; }
const cur = () => S.list[S.sel];
async function loadOne(w: { address: string; seed: string; label: string }, regs: any[]): Promise<Tk[]> {
  const me = ctx.account() as string;
  const [ai, gb, al, tx] = await Promise.all([req('account_info', { account: w.address, ledger_index: 'validated' }), req('gateway_balances', { account: w.address, ledger_index: 'validated' }).catch(() => ({ obligations: {} })), req('account_lines', { account: me, peer: w.address, ledger_index: 'validated' }).catch(() => ({ lines: [] })), req('account_tx', { account: w.address, limit: 200, ledger_index_min: -1, ledger_index_max: -1 }).catch(() => ({ transactions: [] }))]);
  const f = Number(ai.account_data.Flags || 0), out: Tk[] = [], txs = tx.transactions || [];
  let ceiling: number | null = null;
  for (const x of txs) { const t = x.tx || x.tx_json || {}; if (t.Account !== w.address || t.TransactionType !== 'AccountSet') continue; for (const m of t.Memos || []) { const mm = m.Memo || {}; if (new TextDecoder().decode(Uint8Array.from((mm.MemoType.match(/../g) || []).map((h: string) => parseInt(h, 16)))) === T_POLICY && ceiling == null) { try { const j = JSON.parse(new TextDecoder().decode(Uint8Array.from((mm.MemoData.match(/../g) || []).map((h: string) => parseInt(h, 16))))); if (j.cap > 0) ceiling = +j.cap; } catch {} } } }
  for (const [c, v] of Object.entries((gb && gb.obligations) || {})) {
    const ln = ((al && al.lines) || []).find((l: any) => l.currency === c), key = akey({ c, i: w.address }), meta = regs.find(r => r.key === key);
    out.push({ issuer: w.address, seed: w.seed, cur: c, name: hexName(c), supply: Number(v), mine: ln ? Number(ln.balance) : 0, locked: !!(f & FLAG.locked), noFreeze: !!(f & FLAG.noFreeze), frozen: !!(f & FLAG.frozen), fee: rateToFee(ai.account_data.TransferRate), ceiling, led: ledger(txs, w.address, c), desc: meta ? meta.desc : '', site: meta ? meta.site : '', holders: null, pools: 0, ix: meta ? (meta as any).ix || null : null });
  }
  return out;
}
async function load() {
  const regs = await registry().catch(() => []), ws = ctx.wallets().filter(w => /^Issuer:/.test(w.label)), res = await Promise.all(ws.map(w => loadOne(w, regs).catch(() => [] as Tk[])));
  S.list = res.flat(); if (S.sel >= S.list.length) S.sel = 0; S.loaded = true; paint();
  const t = cur(); if (t) void extra(t);
}
async function extra(t: Tk) {
  try { const refs = (await M.poolRefs()).filter(p => akey(p.a) === akey({ c: t.cur, i: t.issuer }) || akey(p.b) === akey({ c: t.cur, i: t.issuer })); t.pools = refs.length; t.holders = await M.holders({ c: t.cur, i: t.issuer }, t.supply, new Set(refs.map(r => r.account))); } catch {}
  if (cur() === t) paint();
}
const err = (s: string) => { const e = document.getElementById('tc_err'); if (e) e.textContent = s; };
function paint() {
  const el = document.getElementById('tcp'); if (!el) return;
  if (!ctx.account()) { el.innerHTML = '<h2>Mint, burn and cap</h2><div class="sub">Open a wallet first.</div>'; return; }
  if (!S.loaded) return;
  if (!S.list.length) { el.innerHTML = '<h2>Mint, burn and cap</h2><div class="sub">No tokens made in this wallet vault on this network yet. Create one first (Create Token), or switch network at the top.</div>'; return; }
  const t = cur(), pct = t.ceiling ? Math.min(100, (t.supply / t.ceiling) * 100) : t.locked ? 100 : 0, tot = totals(t.led), top = t.holders && t.holders.top.length ? t.holders.top[0].share : null, sf = safety({ locked: t.locked, noFreeze: t.noFreeze, frozen: t.frozen, fee: t.fee, ceiling: t.ceiling, supply: t.supply, topShare: top == null ? null : top, pools: t.pools });
  const side = S.list.map((x, i) => `<div class="tk ${i === S.sel ? 'on' : ''}" onclick="window.tcx.sel(${i})"><div style="display:flex;justify-content:space-between"><b>${esc(x.name)}</b><span class="mut">${fmt(x.supply)}</span></div><div class="mut" style="font-size:.76rem">${x.locked ? 'Capped for good' : x.ceiling ? 'Ceiling ' + fmt(x.ceiling) : 'No ceiling set'}${x.frozen ? ' · frozen' : ''}</div><div class="bar"><i style="width:${x.ceiling ? Math.min(100, (x.supply / x.ceiling) * 100) : x.locked ? 100 : 0}%"></i></div></div>`).join('');
  const tabs = [['mint', 'Mint'], ['burn', 'Burn'], ['cap', 'Cap and ceiling'], ['rules', 'Fee and freeze'], ['details', 'Details'], ['hist', 'History'], ['safe', 'Safety']] as const, tabs2 = t.ix ? [tabs[0], tabs[1], ['basket', 'Basket'] as const, ...tabs.slice(2)] : tabs;
  el.innerHTML = `<h2>Mint, burn and cap</h2><div class="sub">Everything you can do with a token after it exists. Actions are signed by the issuer wallet kept in your vault.</div>
  <div class="lay"><div class="side">${side}</div><div>
    <div class="hero"><div class="forge"><div class="ring" style="--p:${pct}"><i>${t.ceiling ? fmt(pct, 0) + '%<br>of ceiling' : t.locked ? 'Capped<br>for good' : 'No ceiling<br>set'}</i></div>
      <div class="row"><span>Supply</span><b>${fmt(t.supply)} ${esc(t.name)}</b></div><div class="row"><span>Ceiling</span><b>${t.locked ? 'Hard cap' : t.ceiling ? fmt(t.ceiling) : 'none'}</b></div><div class="row"><span>Room to mint</span><b>${t.locked ? '0' : t.ceiling ? fmt(Math.max(0, t.ceiling - t.supply)) : 'unlimited'}</b></div></div>
      <div class="kp"><div class="st"><div class="k">In your wallet</div><div class="v">${fmt(t.mine)}</div><div class="mut" style="font-size:.76rem">${t.supply > 0 ? fmt((t.mine / t.supply) * 100, 2) : '0'}% of supply</div></div><div class="st"><div class="k">Minted (recent)</div><div class="v up">${fmt(tot.minted)}</div></div><div class="st"><div class="k">Burned (recent)</div><div class="v dn">${fmt(tot.burned)}</div></div><div class="st"><div class="k">Holders</div><div class="v">${t.holders ? fmt(t.holders.count, 0) : '…'}</div></div><div class="st"><div class="k">Transfer fee</div><div class="v">${fmt(t.fee, 2)}%</div></div><div class="st"><div class="k">Safety</div><div class="v ${sf.score >= 70 ? 'up' : sf.score >= 40 ? '' : 'dn'}">${sf.score}/100</div></div></div></div>
    <div class="lkg three">${LK.panel('Mint and burn', 'by day, ' + esc(t.name), LK.vbars(mbDays(t)))}${LK.panel('Largest holders', t.holders ? t.holders.count + ' holders' : 'loading', t.holders && t.holders.top.length ? LK.donut(t.holders.top.slice(0, 6).map(h => ({ l: short(ctx.showL(h.addr), 6, 4), v: fmt(h.share ?? 0, 1) + '%', n: h.share ?? 0 })), String(t.holders.count)) : '<div class="mut" style="font-size:.85rem">Reading holders…</div>')}${LK.panel('Supply', t.ceiling ? 'of ceiling' : 'no ceiling set', LK.hbars([{ l: 'Issued', v: fmt(t.supply), n: t.supply }, { l: 'In your wallet', v: fmt(t.mine), n: t.mine }, ...(t.ceiling ? [{ l: 'Ceiling', v: fmt(t.ceiling), n: t.ceiling as number }] : [])], Math.max(t.supply, t.ceiling || 0)))}</div>
    <div class="tabs">${tabs2.map(([id, n]) => `<button class="${S.sec === id ? 'on' : ''}" onclick="window.tcx.sec('${id}')">${n}</button>`).join('')}</div>
    <div id="tc_body">${body(t, sf)}</div><div class="err" id="tc_err"></div></div></div>`;
}
function body(t: Tk, sf: ReturnType<typeof safety>): string {
  const n = esc(t.name), fr = (id: string, ph: string, btn: string, fn: string, cls = 'pri', dis = false) => `<div class="fr"><input id="${id}" inputmode="decimal" placeholder="${ph}" ${dis ? 'disabled' : ''}><button class="${cls}" ${dis ? 'disabled' : ''} onclick="${fn}">${btn}</button></div>`;
  switch (S.sec) {
    case 'mint': return `<div class="card"><h3>Mint more ${n}</h3><div class="mut">New tokens are created by the issuer and sent to your wallet. ${t.locked ? 'Not possible: the supply is capped for good.' : t.ceiling ? `Your published ceiling is ${fmt(t.ceiling)}, so you can mint up to ${fmt(Math.max(0, t.ceiling - t.supply))} more.` : 'You have not published a ceiling yet, so nothing limits how much you can mint. Set one under Cap and ceiling.'}</div>${fr('tc_mint', 'Amount to mint', 'Mint', 'window.tcx.mint(this)', 'pri', t.locked)}<div class="fr">${[10, 25, 50, 100].map(p => `<button onclick="window.tcx.fill('tc_mint',${t.ceiling ? Math.max(0, t.ceiling - t.supply) * p / 100 : t.supply * p / 100})">${p}% ${t.ceiling ? 'of room' : 'of supply'}</button>`).join('')}</div></div>`;
    case 'burn': return `<div class="card"><h3>Burn ${n}</h3><div class="mut">Destroys tokens from your wallet and lowers the total supply. It cannot be undone. You hold ${fmt(t.mine)}.</div>${fr('tc_burn', 'Amount to burn', 'Burn', 'window.tcx.burn(this)', 'crit')}<div class="fr">${[10, 25, 50, 100].map(p => `<button onclick="window.tcx.fill('tc_burn',${t.mine * p / 100})">${p}%</button>`).join('')}</div><div class="mut" style="font-size:.78rem;margin-top:.5rem">Burning tokens held by other people needs their own wallet (they send tokens back to the issuer). A clawback right can only be set when a token is created, so it is not available here.</div></div>`;
    case 'cap': return `<div class="card"><h3>Supply ceiling (public promise)</h3><div class="mut">Records a maximum supply on the ledger. Starsky stops you minting past it and anyone can see it. Because you still hold the issuer key, it is a promise, not a lock. Raise it only if you must.</div>${fr('tc_ceil', t.ceiling ? 'Now ' + fmt(t.ceiling) : 'Ceiling, e.g. ' + fmt(t.supply), 'Publish ceiling', 'window.tcx.ceil(this)', 'pri', t.locked)}</div>
      <div class="card"><h3>Hard cap (locks the issuer key forever)</h3><div class="mut">Disables the issuer key so the supply can never grow past ${fmt(t.supply)} ${n}. Burning still works. This is the only cap that cannot be broken, and it also ends every setting on this page for this token (fee, freeze, details).</div><div class="fr"><button class="crit" ${t.locked ? 'disabled' : ''} onclick="window.tcx.hard(this)">${t.locked ? 'Already capped' : 'Cap supply forever'}</button></div></div>`;
    case 'rules': return `<div class="card"><h3>Transfer fee</h3><div class="mut">Charged by the ledger every time ${n} moves between two holders (not on mint or burn). Now ${fmt(t.fee, 2)}%. Allowed 0 to 5%.</div>${fr('tc_fee', 'New fee in %', 'Set fee', 'window.tcx.fee(this)', 'pri', t.locked)}</div>
      <div class="card"><h3>Freeze</h3><div class="mut">${t.noFreeze ? 'You gave up the freeze right for good. Holders can never be frozen.' : t.frozen ? 'The token is frozen: nobody can trade or send it right now.' : 'A global freeze stops all trading of this token until you lift it. Use it only in an emergency.'}</div><div class="fr"><button class="crit" ${t.noFreeze || t.locked ? 'disabled' : ''} onclick="window.tcx.freeze(this,${t.frozen ? 0 : 1})">${t.frozen ? 'Lift the freeze' : 'Freeze everything'}</button><button class="crit" ${t.noFreeze || t.locked ? 'disabled' : ''} onclick="window.tcx.nofreeze(this)">Give up the freeze right forever</button></div></div>`;
    case 'details': return `<div class="card"><h3>Description and website</h3><div class="mut">Writes a new details record on the issuer. The newest one is what Markets shows.</div><div class="fr"><input id="tc_desc" style="flex:2" maxlength="200" placeholder="Short description" value="${esc(t.desc)}"></div><div class="fr"><input id="tc_site" placeholder="https://…" value="${esc(t.site)}"><button class="pri" ${t.locked ? 'disabled' : ''} onclick="window.tcx.info(this)">Save details</button></div></div>`;
    case 'basket': return basketBody(t);
    case 'hist': { const rows = t.led.slice(0, 80).map(l => `<tr><td>${l.ms ? new Date(l.ms).toLocaleString() : ''}</td><td><span class="tag ${l.kind === 'mint' ? 'g' : 'r'}">${l.kind}</span></td><td>${fmt(l.amount)}</td><td class="mut">${esc(short(ctx.showL(l.who), 8, 6))}</td></tr>`).join(''); return `<div class="card"><h3>Mint and burn history</h3><div class="mut">Read from the issuer account's own transactions (latest 200 entries).</div><table><thead><tr><th>When</th><th>What</th><th>Amount</th><th>Wallet</th></tr></thead><tbody>${rows || '<tr><td colspan="4" class="mut">Nothing yet.</td></tr>'}</tbody></table><div class="fr"><button onclick="window.tcx.csv()">Download CSV</button></div></div>`; }
    default: return `<div class="card"><h3>Safety checklist</h3>${sf.checks.map(c => `<div class="chk"><b class="${c.ok ? 'up' : c.ok === false ? 'dn' : 'mut'}">${c.ok ? '✓' : c.ok === false ? '✕' : '…'}</b><div><div>${c.t}</div><div class="mut" style="font-size:.78rem">${esc(c.why)}</div></div></div>`).join('')}${t.holders && t.holders.top.length ? `<h3 style="margin-top:1rem">Largest holders</h3><table><tbody>${t.holders.top.slice(0, 8).map(h => `<tr><td>${esc(short(ctx.showL(h.addr), 8, 6))} ${h.tag ? '<span class="tag">' + esc(h.tag) + '</span>' : ''}</td><td>${fmt(h.bal)}</td><td>${h.share != null ? fmt(h.share, 2) + '%' : ''}</td></tr>`).join('')}</tbody></table>` : ''}</div>`;
  }
}
const typed = (what: string, sym: string) => (prompt(`${what}\n\nType ${sym} to confirm.`) || '').trim().toUpperCase() === sym.toUpperCase();
async function done(msg: string, b?: HTMLButtonElement) { ctx.toast('✓ ' + msg); clearCache(); S.busy = false; await load(); void b; }
async function sign(b: HTMLButtonElement, tx: any, okMsg: string) { const t = cur(); b.disabled = true; err(''); const r = await ctx.submitAs(t.seed, { Account: t.issuer, ...tx }); if (r.ok) await done(okMsg); else { err('Failed: ' + (r.msg || 'unknown error')); b.disabled = false; } return r.ok; }

// ---- index token basket editor ----
let BK: { key: string; w: string }[] = [], BKfor = '', BKopts: { key: string; sym: string; px: number }[] = [];
const keyOf = (c: [string, string, number]) => (c[0] === 'native' ? 'native' : c[0] + '|' + c[1]);
async function bkOpts() { const s: any = await M.snapshot().catch(() => null); const o = [{ key: 'native', sym: ctx.native(), px: 1 }]; if (s) for (const [k, v] of s.px as Map<string, number>) { if (!(v > 0)) continue; const [c] = k.split('|'); o.push({ key: k, sym: hexName(c), px: v }); } BKopts = o; }
function basketBody(t: Tk): string {
  const d = t.ix as IXM.Def; if (BKfor !== t.issuer) { BKfor = t.issuer; BK = d.c.map(c => ({ key: keyOf(c), w: String(c[2]) })); void bkOpts().then(paint); }
  const sym = (k: string) => (BKopts.find(o => o.key === k) || { sym: k === 'native' ? ctx.native() : hexName(k.split('|')[0]) }).sym, sum = BK.reduce((x, r) => x + (parseFloat(r.w) || 0), 0);
  const rows = BK.map((r, i) => `<div class="fr"><select style="flex:2" onchange="window.tcx.bkKey(${i},this.value)">${[...new Map([...BKopts, ...BK.map(b => ({ key: b.key, sym: sym(b.key), px: 0 }))].map(o => [o.key, o])).values()].map(o => `<option value="${esc(o.key)}" ${o.key === r.key ? 'selected' : ''}>${esc(o.sym)}</option>`).join('')}</select><input style="flex:1;max-width:7rem" inputmode="decimal" value="${esc(r.w)}" onchange="window.tcx.bkW(${i},this.value)"><span class="mut">%</span><button class="crit" onclick="window.tcx.bkDel(${i})">Remove</button></div>`).join('');
  return `<div class="card"><h3>Basket</h3><div class="mut">Add or remove assets and change weights. Saving writes a new definition on the issuer; the newest one is what Markets and the Data page use. Nothing is traded for you: after saving, rebalance the vault from its wallet with Swap and Send until it matches.</div>${rows}
  <div class="fr"><button onclick="window.tcx.bkAdd()" ${BK.length >= IXM.LIMITS.maxComps ? 'disabled' : ''}>Add asset</button><button onclick="window.tcx.bkEven()">Even weights</button><b class="${Math.abs(sum - 100) < 0.01 ? 'up' : 'dn'}" style="margin-left:auto">Total ${fmt(sum, 2)}%</b></div>
  <div class="fr"><button class="pri" ${t.locked ? 'disabled' : ''} onclick="window.tcx.bkSave(this)">Save basket</button></div>${t.locked ? '<div class="mut">This token is capped for good, so its settings can no longer change.</div>' : ''}</div>`;
}
function mbDays(t: Tk) { const m = new Map<string, { x: string; a: number; b: number; s: number }>(); for (const l of t.led) { if (!l.ms) continue; const d = new Date(l.ms); d.setHours(0, 0, 0, 0); const k = String(d.getTime()), e = m.get(k) || { x: d.toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' }), a: 0, b: 0, s: d.getTime() }; if (l.kind === 'mint') e.a += l.amount; else e.b += l.amount; m.set(k, e); } return [...m.values()].sort((x, y) => x.s - y.s).slice(-10).map(e => ({ x: e.x, a: e.a, b: e.b })); }
export const tcx = {
  bkKey: (i: number, v: string) => { BK[i].key = v; paint(); }, bkW: (i: number, v: string) => { BK[i].w = v; paint(); }, bkDel: (i: number) => { BK.splice(i, 1); paint(); },
  bkAdd: () => { const used = new Set(BK.map(b => b.key)), o = BKopts.find(x => !used.has(x.key)); if (!o) return err('No other priced asset to add.'); BK.push({ key: o.key, w: '10' }); paint(); },
  bkEven: () => { const n = BK.length; BK.forEach((b, i) => { b.w = String(Math.floor(10000 / n) / 100 + (i === 0 ? Math.round((100 - Math.floor(10000 / n) / 100 * n) * 100) / 100 : 0)); }); paint(); },
  async bkSave(b: HTMLButtonElement) { const t = cur(), d = t.ix as IXM.Def; const comps = BK.map(r => { const o = BKopts.find(x => x.key === r.key); return { key: r.key, sym: o ? o.sym : r.key, w: parseFloat(r.w) || 0, price: o ? o.px : d.c.some(c => keyOf(c) === r.key) ? 1 : null }; }); const e = IXM.validate(comps as any, { band: d.b, mintFee: d.m, redeemFee: d.r, mgmt: d.f, supply: Math.max(t.supply, 1), startPrice: d.p0 }); if (e) return err(e); const nd: IXM.Def = { ...d, c: comps.map(c => (c.key === 'native' ? ['native', '', c.w] : [c.key.split('|')[0], c.key.split('|')[1], c.w]) as [string, string, number]) }; const en = IXM.encodeDef(nd); if (en.err) return err(en.err); if (!typed(`Change the basket of ${t.name} to ${comps.map(c => c.w + '% ' + c.sym).join(', ')}? Holders will see the new basket.`, t.name)) return; await sign(b, { TransactionType: 'AccountSet', Memos: [{ Memo: { MemoType: hexOf('luma-index-def'), MemoFormat: hexOf('application/json'), MemoData: hexOf(en.json) } }] }, 'Basket saved'); },
  sel: (i: number) => { S.sel = i; paint(); void extra(cur()); }, sec: (s: string) => { S.sec = s; paint(); },
  fill: (id: string, v: number) => { const e = $(id); if (e) e.value = String(Math.floor(v * 1e6) / 1e6); },
  async mint(b: HTMLButtonElement) { const t = cur(), n = parseFloat(val('tc_mint')), e = mintCheck(t.supply, n, t.ceiling, t.locked, t.frozen); if (e) return err(e); await sign(b, { TransactionType: 'Payment', Destination: ctx.account() as string, Amount: { currency: t.cur, issuer: t.issuer, value: String(n) } }, `Minted ${fmt(n)} ${t.name}`); },
  async burn(b: HTMLButtonElement) { const t = cur(), n = parseFloat(val('tc_burn')); if (!(n > 0) || n > t.mine) return err(`Enter an amount up to ${fmt(t.mine)}.`); if (!typed(`Burn ${fmt(n)} ${t.name} for good?`, t.name)) return; b.disabled = true; const r = await ctx.submit({ TransactionType: 'Payment', Account: ctx.account() as string, Destination: t.issuer, Amount: { currency: t.cur, issuer: t.issuer, value: String(n) } }); if (r.ok) await done(`Burned ${fmt(n)} ${t.name}`); else { err('Failed: ' + (r.msg || '')); b.disabled = false; } },
  async ceil(b: HTMLButtonElement) { const t = cur(), n = parseFloat(val('tc_ceil')), e = ceilingCheck(t.supply, n); if (e) return err(e); await sign(b, { TransactionType: 'AccountSet', Memos: [{ Memo: { MemoType: hexOf(T_POLICY), MemoFormat: hexOf('application/json'), MemoData: hexOf(JSON.stringify({ cap: n })) } }] }, `Ceiling set to ${fmt(n)}`); },
  async hard(b: HTMLButtonElement) { const t = cur(); if (!typed(`Cap ${t.name} at ${fmt(t.supply)} forever. Nobody, including you, can mint more or change its settings. This cannot be undone.`, t.name)) return; b.disabled = true; const a = await ctx.submitAs(t.seed, { TransactionType: 'SetRegularKey', Account: t.issuer, RegularKey: BURN_R }); const r = a.ok ? await ctx.submitAs(t.seed, { TransactionType: 'AccountSet', Account: t.issuer, SetFlag: 4 }) : a; if (r.ok) await done(`${t.name} is capped for good`); else { err('Could not cap: ' + (r.msg || '')); b.disabled = false; } },
  async fee(b: HTMLButtonElement) { const p = parseFloat(val('tc_fee')), r = feeToRate(p); if (r == null) return err('The fee must be between 0 and 5 percent.'); await sign(b, { TransactionType: 'AccountSet', TransferRate: p === 0 ? 0 : r }, `Transfer fee set to ${p}%`); },
  async freeze(b: HTMLButtonElement, on: number) { const t = cur(); if (on && !typed(`Freeze ${t.name}? Nobody can trade or send it until you lift this.`, t.name)) return; await sign(b, { TransactionType: 'AccountSet', [on ? 'SetFlag' : 'ClearFlag']: 7 }, on ? 'Token frozen' : 'Freeze lifted'); },
  async nofreeze(b: HTMLButtonElement) { const t = cur(); if (!typed(`Give up the freeze right on ${t.name} for good?`, t.name)) return; await sign(b, { TransactionType: 'AccountSet', SetFlag: 6 }, 'Freeze right given up'); },
  async info(b: HTMLButtonElement) { const t = cur(), site = val('tc_site'); if (site && !/^https?:\/\//.test(site)) return err('The website must start with https://'); await sign(b, { TransactionType: 'AccountSet', Memos: [{ Memo: { MemoType: hexOf(T_INFO), MemoFormat: hexOf('application/json'), MemoData: hexOf(JSON.stringify({ n: t.name, d: val('tc_desc').slice(0, 200), w: site })) } }] }, 'Details saved'); },
  csv() { const t = cur(), q = (s: string) => '"' + s.replace(/"/g, '""') + '"', body = ['when,what,amount,wallet'].concat(t.led.map(l => [q(l.ms ? new Date(l.ms).toISOString() : ''), l.kind, l.amount, q(ctx.showL(l.who))].join(','))).join('\n'), a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([body], { type: 'text/csv' })); a.download = `${t.name}-mint-burn.csv`; a.click(); },
};
let tm: any;
export function mount() { clearInterval(tm); paint(); if (!S.loaded || document.getElementById('tcp')?.textContent?.includes('Loading')) void load(); else void load(); tm = setInterval(() => { if (!document.getElementById('tcp')) clearInterval(tm); }, 5000); }
export function unmount() { clearInterval(tm); S.loaded = false; }
