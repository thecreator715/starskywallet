// Live data for index tokens: what the vault holds, value per index token, backing, drift from target, and the rebalance plan. All read from the ledger, so anyone can check it.
import { ctx } from './ctx.ts';
import * as M from './market.ts';
import * as X from './indexmath.ts';
import * as ST from './stablemath.ts';
import { registry } from './tokens.ts';
import { info } from './chain.ts';
import { esc, fmt, hexName, short, usd } from './util.ts';

export const keyOfComp = (c: [string, string, number]) => (c[0] === 'native' ? 'native' : `${c[0]}|${c[1]}`);
const nameOfKey = (k: string) => (k === 'native' ? ctx.native() : hexName(k.split('|')[0]));
export interface Snapshot { nav: ReturnType<typeof X.nav>; outstanding: number; vault: Record<string, number>; prices: Record<string, number | null>; usdPerNative: number | null; plan: ReturnType<typeof X.rebalancePlan>; backingPct: number | null }
export async function read(m: { a: { c: string; i: string }; ix: X.Def }): Promise<Snapshot> {
  const d = m.ix, comps = d.c.map(c => ({ key: keyOfComp(c), w: c[2] }));
  const [ai, al, gb, sn, inf] = await Promise.all([ctx.req('account_info', { account: d.va, ledger_index: 'validated' }), ctx.req('account_lines', { account: d.va, limit: 400 }), ctx.req('gateway_balances', { account: m.a.i, ledger_index: 'validated' }), M.snapshot(), info().catch(() => null)]);
  const vault: Record<string, number> = {}, reserve = inf ? inf.reserveBase + inf.reserveInc * Number(ai.account_data.OwnerCount || 0) : 0;
  vault.native = Math.max(0, Number(ai.account_data.Balance) / 1e6 - reserve);
  for (const l of al.lines || []) vault[`${l.currency}|${l.account}`] = Number(l.balance);
  const prices: Record<string, number | null> = { native: 1 }; for (const c of comps) if (c.key !== 'native') prices[c.key] = sn.px.get(c.key) ?? null;
  const ob = gb && gb.obligations ? Number(gb.obligations[m.a.c] || 0) : 0;
  const nav = X.nav(vault, prices, ob, comps);
  return { nav, outstanding: ob, vault, prices, usdPerNative: sn.usdPerNative, plan: X.rebalancePlan(nav.total, nav.rows.map(r => ({ key: r.key, value: r.value, target: r.target })), d.b, nav.total * 0.002), backingPct: X.backing(nav.perToken, d.p0) };
}
const SNAP: Record<string, { s: Snapshot; m: any }> = {};
export async function fill(key: string, elId: string) {
  const el = document.getElementById(elId); if (!el) return;
  const reg = await registry().catch(() => []), m: any = reg.find(t => t.key === key && ((t as any).ix || (t as any).st));
  if (!m) { el.innerHTML = ''; return; }
  if (m.st) return void (await fillStable(m, el, elId));
  el.innerHTML = '<div class="dxsec">INDEX TOKEN</div><div class="mut" style="font-size:.8rem">Reading the vault…</div>';
  try {
    const s = await read(m); SNAP[key] = { s, m }; if (!document.getElementById(elId)) return;
    el.innerHTML = html(m, s, key);
  } catch (e: any) { el.innerHTML = `<div class="dxsec">INDEX TOKEN</div><div class="mut" style="font-size:.8rem">Could not read the vault: ${esc(String(e?.message || e))}</div>`; }
}
export function html(m: any, s: Snapshot, key: string): string {
  const d: X.Def = m.ix, nat = ctx.native(), u = (n: number | null) => (n != null && s.usdPerNative != null ? usd(n * s.usdPerNative) : '');
  const ok = s.backingPct != null && s.backingPct >= 99.5, bcol = s.backingPct == null ? 'var(--m)' : ok ? 'var(--g,#34d399)' : s.backingPct >= 95 ? '#ffcf6b' : '#ff6b7a';
  const rows = s.nav.rows.map(r => { const pts = r.now == null ? null : r.now - r.target; return `<tr><td><b>${esc(nameOfKey(r.key))}</b></td><td style="text-align:right">${fmt(r.qty, 4)}</td><td style="text-align:right">${r.value == null ? '–' : fmt(r.value, 2)}</td><td style="text-align:right">${r.target}%</td><td style="text-align:right">${r.now == null ? '–' : fmt(r.now, 1) + '%'}</td><td style="text-align:right;color:${pts != null && Math.abs(pts) >= d.b ? '#ffcf6b' : 'inherit'}">${pts == null ? '–' : (pts >= 0 ? '+' : '') + fmt(pts, 1)}</td></tr>`; }).join('');
  const plan = s.plan.needed ? `<div style="color:#ffcf6b;font-size:.8rem;margin:.4rem 0">Out of balance by ${fmt(s.plan.max, 1)} points (band ${d.b}%). To rebalance: ${s.plan.trades.map(t => `${t.side} about ${fmt(t.value, 2)} ${esc(nat)} worth of ${esc(nameOfKey(t.key))}`).join('; ')}. The vault owner does this with the vault wallet on the Swap page.</div>` : `<div class="mut" style="font-size:.8rem;margin:.4rem 0">Within its ${d.b}% band. No rebalance needed.</div>`;
  const nv = s.nav.perToken;
  return `<div class="dxsec">INDEX TOKEN</div><div style="font-size:.82rem">
    <div class="dxkv"><span class="mut">Value of one token</span><b>${nv == null ? '–' : fmt(nv, 6) + ' ' + esc(nat)} <small class="mut">${u(nv)}</small></b></div>
    <div class="dxkv"><span class="mut">Started at</span><b>${fmt(d.p0, 6)} ${esc(nat)}</b></div>
    <div class="dxkv"><span class="mut">Backing vs start</span><b style="color:${bcol}">${s.backingPct == null ? '–' : fmt(s.backingPct, 1) + '%'}</b></div>
    <div class="dxkv"><span class="mut">Tokens outstanding</span><b>${fmt(s.outstanding, 4)}</b></div>
    <div class="dxkv"><span class="mut">Vault holds</span><b>${fmt(s.nav.total, 2)} ${esc(nat)} <small class="mut">${u(s.nav.total)}</small></b></div>
    <table style="width:100%;margin:.5rem 0;font-size:.78rem"><thead><tr><th style="text-align:left">Asset</th><th>In vault</th><th>Value</th><th>Target</th><th>Now</th><th>Drift</th></tr></thead><tbody>${rows}</tbody></table>${plan}
    <div class="mut" style="font-size:.74rem">Rule: rebalance when any asset drifts ${d.b}% or more, no more often than every ${d.h} hours. Mint fee ${d.m}%, redeem fee ${d.r}%, management fee ${d.f}% a year.</div>
    <div class="row" style="gap:.4rem;align-items:center;margin-top:.5rem"><input id="ixq_${esc(key)}" type="number" min="0" step="any" placeholder="tokens" style="width:6rem" oninput="window.ixd.quote('${esc(key)}',this.value)"><span id="ixr_${esc(key)}" class="mut" style="font-size:.78rem">Type a number to see what minting or redeeming costs.</span></div>
    <div class="mut" style="font-size:.72rem;margin-top:.5rem">Vault: <span class="mono">${esc(short(ctx.show(d.va), 8, 6))}</span>. The creator runs the vault, so the backing is held by them, not by the chain. Check it yourself: the vault balances above are read straight from the ledger.</div></div>`;
}
export const ixdApi = {
  quote(key: string, v: string) {
    const o = SNAP[key], out = document.getElementById('ixr_' + key); if (!o || !out) return;
    const n = parseFloat(v), nv = o.s.nav.perToken, d: X.Def = o.m.ix, nat = ctx.native(); if (!(n > 0) || nv == null) { out.textContent = 'Type a number to see what minting or redeeming costs.'; return; }
    const mq = X.mintQuote(n, nv, d.m), rq = X.redeemQuote(n, nv, d.r);
    out.textContent = `Mint ${fmt(n, 4)}: pay ${fmt(mq.pay, 4)} ${nat} of basket (fee ${fmt(mq.fee, 4)}). Redeem ${fmt(n, 4)}: get ${fmt(rq.get, 4)} ${nat} of basket (fee ${fmt(rq.fee, 4)}).`;
  },
};

async function fillStable(m: any, el: HTMLElement, elId: string) {
  el.innerHTML = '<div class="dxsec">STABLECOIN</div><div class="mut" style="font-size:.8rem">Reading the vault…</div>';
  try {
    const d: ST.SDef = m.st, [ai, al, gb, sn, inf] = await Promise.all([ctx.req('account_info', { account: d.va, ledger_index: 'validated' }), ctx.req('account_lines', { account: d.va, limit: 400 }), ctx.req('gateway_balances', { account: m.a.i, ledger_index: 'validated' }), M.snapshot(), info().catch(() => null)]);
    const nat = ctx.native(), uk = (sn as any).usdKey || '', lu = sn.usdPerNative || 0, res = inf ? inf.reserveBase + inf.reserveInc * Number(ai.account_data.OwnerCount || 0) : 0;
    const luma = Math.max(0, Number(ai.account_data.Balance) / 1e6 - res), usdBal = Number(((al.lines || []).find((l: any) => l.currency + '|' + l.account === uk) || {}).balance || 0), out = gb && gb.obligations ? Number(gb.obligations[m.a.c] || 0) : 0;
    const vaultUsd = luma * lu + usdBal, cov = d.m === 'burn' ? null : out > 0 ? (vaultUsd / (out * d.p)) * 100 : null, stt = ST.status(cov, d.r), rb = ST.rebalance(luma * lu, usdBal, 50);
    const col = stt === 'full' ? 'var(--g,#34d399)' : stt === 'thin' ? '#ffcf6b' : stt === 'short' ? '#ff6b7a' : 'var(--m)', word = { full: 'Fully backed', thin: 'Backed, below target', short: 'Under-backed', idle: d.m === 'burn' ? 'Backing is burned' : 'Nothing issued yet' }[stt];
    if (!document.getElementById(elId)) return;
    el.innerHTML = `<div class="dxsec">STABLECOIN</div><div style="font-size:.82rem">
      <div class="dxkv"><span class="mut">Peg</span><b>1 = ${usd(d.p)}</b></div>
      <div class="dxkv"><span class="mut">Backing</span><b style="color:${col}">${word}${cov == null ? '' : ' · ' + fmt(cov, 1) + '% of ' + d.r + '% target'}</b></div>
      <div class="dxkv"><span class="mut">Coins outstanding</span><b>${fmt(out, 4)}</b></div>
      ${d.m === 'burn' ? '' : `<div class="dxkv"><span class="mut">Vault holds</span><b>${fmt(luma, 2)} ${esc(nat)} + ${fmt(usdBal, 2)} USD${lu > 0 ? ' <small class="mut">(' + usd(vaultUsd) + ')</small>' : ''}</b></div>`}
      <div class="dxkv"><span class="mut">First backing</span><b>${fmt(d.e0, 2)} ${d.b === 'USD' ? 'USD' : esc(nat)} ${d.m === 'burn' ? 'burned' : 'in escrow'}</b></div>
      <div class="dxkv"><span class="mut">Fees</span><b>mint ${d.mf}% · redeem ${d.rf}%</b></div>
      ${d.m !== 'burn' && rb.needed ? `<div style="color:#ffcf6b;margin:.4rem 0">Vault mix is ${fmt(rb.nowPct, 0)}% ${esc(nat)}. To rebalance to half and half: ${rb.side}, about ${usd(rb.value)}.</div>` : ''}
      <div class="mut" style="font-size:.72rem;margin-top:.4rem">Vault: <span class="mono">${esc(short(ctx.show(d.va), 8, 6))}</span>. The creator runs the vault and the control panel mints and redeems. Backing is read from the ledger, so you can check it yourself.</div></div>`;
  } catch (e: any) { el.innerHTML = `<div class="dxsec">STABLECOIN</div><div class="mut" style="font-size:.8rem">Could not read the vault: ${esc(String(e?.message || e))}</div>`; }
}
export interface StableSnap { out: number; luma: number; usdBal: number; vaultUsd: number; lumaUsd: number; cov: number | null; status: string; rb: ReturnType<typeof ST.rebalance>; capacity: number | null }
export async function readStable(m: any): Promise<StableSnap> {
  const d: ST.SDef = m.st, [ai, al, gb, sn, inf] = await Promise.all([ctx.req('account_info', { account: d.va, ledger_index: 'validated' }), ctx.req('account_lines', { account: d.va, limit: 400 }), ctx.req('gateway_balances', { account: m.a.i, ledger_index: 'validated' }), M.snapshot(), info().catch(() => null)]);
  const uk = (sn as any).usdKey || '', lu = sn.usdPerNative || 0, res = inf ? inf.reserveBase + inf.reserveInc * Number(ai.account_data.OwnerCount || 0) : 0;
  const luma = Math.max(0, Number(ai.account_data.Balance) / 1e6 - res), usdBal = Number(((al.lines || []).find((l: any) => l.currency + '|' + l.account === uk) || {}).balance || 0), out = gb && gb.obligations ? Number(gb.obligations[m.a.c] || 0) : 0;
  const vaultUsd = luma * lu + usdBal, cov = d.m === 'burn' ? null : out > 0 ? (vaultUsd / (out * d.p)) * 100 : null;
  return { out, luma, usdBal, vaultUsd, lumaUsd: lu, cov, status: ST.status(cov, d.r), rb: ST.rebalance(luma * lu, usdBal, 50), capacity: d.m === 'burn' ? null : Math.max(0, vaultUsd / (d.r / 100) / d.p - out) };
}
