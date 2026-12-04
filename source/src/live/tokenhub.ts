// INDEX TOKENS and STABLECOINS: two full-width pages that list every such token on the network, read live from the ledger.
// List view is the default (every detail on one row, opens to the full breakdown); grid view is cards. Both scroll endlessly: more load as you reach the bottom.
import * as LK from './lkstyle.ts';
import { ctx } from './ctx.ts';
import { registry, TokenMeta } from './tokens.ts';
import * as IXD from './indexdata.ts';
import * as ST from './stablemath.ts';
import { clearCache } from './chain.ts';
import { esc, fmt, hexName, short, usd } from './util.ts';

type Kind = 'index' | 'stable';
interface Row { m: TokenMeta; key: string; kind: Kind; snap?: any; err?: string; loading: boolean }
const CHUNK = 12;
const S: Record<Kind, { rows: Row[]; view: 'list' | 'grid'; sort: string; q: string; only: string; shown: number; open: Set<string>; loaded: boolean; at: number }> = {
  index: { rows: [], view: 'list', sort: 'value', q: '', only: 'all', shown: CHUNK, open: new Set(), loaded: false, at: 0 },
  stable: { rows: [], view: 'list', sort: 'value', q: '', only: 'all', shown: CHUNK, open: new Set(), loaded: false, at: 0 },
};
let cur: Kind = 'index', obs: IntersectionObserver | null = null, timer: any = 0, gen = 0;
const T = { index: { id: 'ixh', title: 'Index tokens', sub: 'One token for a basket of LUMA-chain assets. Backing, drift and rebalancing, read live from each vault.', acc: '#a78bfa', acc2: '#c9b8ff' }, stable: { id: 'sth', title: 'Stablecoins', sub: 'Coins pegged to a dollar value and backed by a vault. Coverage, vault mix and fees, read live from the ledger.', acc: '#34d399', acc2: '#8cf0c8' } };
const CSS = `<style>
.hub{--bg:#06070d;--p:#0e1018;--p2:#161a26;--l:#262c3d;--t:#f3f5fb;--m:#8f98b0;--r:#ff6b7a;--y:#f5b84b;--g:#34d399;width:100%;max-width:none;padding:1.2rem clamp(.8rem,3vw,2.2rem) 4rem;color:var(--t);min-height:100%;background:radial-gradient(900px 520px at 88% -10%,color-mix(in srgb,var(--a) 22%,transparent),transparent),radial-gradient(700px 500px at -5% 25%,#2f7bff14,transparent),var(--bg)}
.hub h2{margin:0;font-size:1.55rem}.hub .sub{color:var(--m);font-size:.9rem;margin:.25rem 0 1.1rem;max-width:62ch}.hub .mut{color:var(--m)}.hub .up{color:var(--g)}.hub .dn{color:var(--r)}.hub .wn{color:var(--y)}
.hub .hero{display:grid;grid-template-columns:minmax(280px,1.2fr) repeat(auto-fit,minmax(160px,1fr));gap:1rem}
.hub .crown{position:relative;border-radius:30px;padding:1.4rem 1.5rem;background:linear-gradient(140deg,#14122c,color-mix(in srgb,var(--a) 55%,#14122c) 60%,var(--a));border:1px solid #ffffff40;box-shadow:0 30px 60px #000a,inset 0 1px #fff5;overflow:hidden;color:#07060f}
.hub .crown:after{content:"";position:absolute;right:-50px;top:-50px;width:220px;height:220px;border-radius:50%;background:radial-gradient(circle,#ffffff38,transparent 70%)}.hub .crown .big{font-size:clamp(1.8rem,4vw,2.8rem);font-weight:800;margin:.25rem 0}.hub .crown small{opacity:.8}
.hub .t{border-radius:22px;padding:1rem 1.1rem;background:linear-gradient(160deg,var(--p2),var(--p));border:1px solid var(--l)}.hub .t .k{color:var(--m);font-size:.78rem}.hub .t .v{font-size:1.35rem;font-weight:800;margin-top:.2rem}
.hub .bar{display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;margin:1.1rem 0 .6rem}.hub input,.hub select{background:#0007;border:1px solid var(--l);border-radius:14px;color:var(--t);padding:.6rem .9rem;font:inherit}.hub input{flex:1;min-width:180px}
.hub .seg{display:flex;background:#ffffff10;border-radius:14px;padding:3px}.hub button{border:0;border-radius:12px;padding:.55rem 1rem;font-weight:700;cursor:pointer;background:#ffffff12;color:var(--t)}.hub .seg button{background:none}.hub .seg button.on,.hub button.pri{background:var(--a);color:#07060f}
.hub .rowc{display:grid;grid-template-columns:minmax(190px,1.3fr) repeat(5,minmax(96px,1fr)) minmax(120px,1fr) 34px;gap:.8rem;align-items:center;padding:.9rem 1.1rem;border-radius:20px;background:linear-gradient(160deg,var(--p2),var(--p));border:1px solid var(--l);margin-top:.55rem;cursor:pointer;font-size:.88rem}
.hub .rowc.head{background:none;border:0;cursor:default;color:var(--m);font-size:.74rem;margin-top:.2rem;padding-top:0;padding-bottom:0}.hub .rowc:not(.head):hover{border-color:var(--a)}.hub .rowc .n{display:flex;align-items:center;gap:.7rem;min-width:0}.hub .rowc .n b{display:block}
.hub .ico{width:38px;height:38px;border-radius:12px;background:#ffffff14;display:grid;place-items:center;font-weight:800;color:var(--a2);overflow:hidden;flex:none}.hub .ico img{width:100%;height:100%;object-fit:cover}
.hub .det{border-radius:0 0 20px 20px;margin:-.3rem .6rem 0;padding:1.1rem 1.2rem;background:#ffffff08;border:1px solid var(--l);border-top:0}.hub .det .cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:1.2rem}
.hub .kv{display:flex;justify-content:space-between;gap:1rem;padding:.3rem 0;border-top:1px solid #ffffff0d;font-size:.84rem}.hub table{width:100%;border-collapse:collapse;font-size:.82rem}.hub th{color:var(--m);font-weight:600;text-align:right;padding:.35rem .4rem;font-size:.72rem}.hub th:first-child,.hub td:first-child{text-align:left}.hub td{padding:.45rem .4rem;text-align:right;border-top:1px solid #ffffff0d}
.hub .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(310px,100%),1fr));gap:1rem;margin-top:.8rem}.hub .gc{border-radius:26px;padding:1.2rem;background:linear-gradient(160deg,var(--p2),var(--p));border:1px solid var(--l);cursor:pointer}.hub .gc:hover{border-color:var(--a)}
.hub .pill{display:inline-block;padding:.12rem .55rem;border-radius:99px;font-size:.72rem;font-weight:700;background:#ffffff14}.hub .pill.g{background:#34d39926;color:var(--g)}.hub .pill.w{background:#f5b84b26;color:var(--y)}.hub .pill.r{background:#ff6b7a26;color:var(--r)}
.hub .meter{height:7px;border-radius:9px;background:#ffffff14;overflow:hidden;margin-top:.5rem}.hub .meter i{display:block;height:100%;background:linear-gradient(90deg,var(--a),var(--a2))}
.hub .sk{height:16px;border-radius:8px;background:linear-gradient(90deg,#ffffff0a,#ffffff18,#ffffff0a);background-size:200% 100%}@media (prefers-reduced-motion:no-preference){.hub .sk{animation:hubsk 1.4s linear infinite}@keyframes hubsk{to{background-position:-200% 0}}}
@media(max-width:1000px){.hub .rowc{grid-template-columns:minmax(150px,1.4fr) repeat(2,1fr) 30px}.hub .rowc .x{display:none}}@media(max-width:700px){.hub{overflow-x:hidden}.hub .hero{grid-template-columns:1fr 1fr}.hub .hero>:first-child{grid-column:1/-1}.hub .rowc{grid-template-columns:minmax(0,1.6fr) minmax(0,1fr) 26px;gap:.5rem;padding:.8rem}.hub .rowc>:nth-child(n+4):not(:last-child){display:none}.hub .grid{grid-template-columns:1fr}.hub .gc{padding:1rem;min-width:0}.hub .bar>*{flex:1 1 100%;min-width:0}.hub .det{margin:-.3rem 0 0;padding:.9rem}.hub .det .cols{grid-template-columns:1fr}.hub table{display:block;overflow-x:auto}}
</style>`;
export const shell = (k: Kind) => `${CSS}${LK.LK_CSS}<div class="hub lk ${k === 'index' ? 'lk-violet' : 'lk-green'} fullpg" id="${T[k].id}"><h2>${T[k].title}</h2><div class="sub">Loading…</div></div>`;
const $ = (id: string) => document.getElementById(id);
const nat = () => ctx.native();
// ---- values used for sorting, filtering and the headline numbers ----
const status = (r: Row): { t: string; c: string; need: boolean } => {
  if (!r.snap) return { t: r.err ? 'Unreadable' : 'Reading…', c: r.err ? 'r' : '', need: !!r.err };
  if (r.kind === 'index') { const s = r.snap as IXD.Snapshot, d = (r.m as any).ix, drift = Math.max(0, ...s.nav.rows.map(x => (x.now == null ? 0 : Math.abs(x.now - x.target)))); if (s.backingPct != null && s.backingPct < 95) return { t: 'Under-backed', c: 'r', need: true }; if (s.plan.needed || drift >= d.b) return { t: 'Needs rebalance', c: 'w', need: true }; return { t: s.nav.priced ? 'In balance' : 'Needs prices', c: s.nav.priced ? 'g' : '', need: !s.nav.priced }; }
  const s = r.snap as IXD.StableSnap, d = (r.m as any).st; if (d.m === 'burn') return { t: 'Burn-backed', c: '', need: false };
  return s.status === 'full' ? { t: 'Fully backed', c: 'g', need: false } : s.status === 'thin' ? { t: 'Below target', c: 'w', need: true } : s.status === 'short' ? { t: 'Under-backed', c: 'r', need: true } : { t: 'Nothing issued', c: '', need: false };
};
const worth = (r: Row): number => (!r.snap ? -1 : r.kind === 'index' ? (r.snap.nav.total || 0) * (r.snap.usdPerNative || 1) : r.snap.vaultUsd || 0);
const outst = (r: Row) => (r.snap ? r.snap.outstanding ?? r.snap.out ?? 0 : 0);
function visible(k: Kind): Row[] {
  const s = S[k], q = s.q.toLowerCase();
  let l = s.rows.filter(r => (!q || (r.m.name + ' ' + hexName(r.m.a.c) + ' ' + r.m.creator).toLowerCase().includes(q)) && (s.only === 'all' || (s.only === 'attn' ? status(r).need : r.snap && !status(r).need)));
  const by: Record<string, (a: Row, b: Row) => number> = { value: (a, b) => worth(b) - worth(a), out: (a, b) => outst(b) - outst(a), new: (a, b) => b.m.ms - a.m.ms, name: (a, b) => a.m.name.localeCompare(b.m.name), health: (a, b) => Number(status(b).need) - Number(status(a).need) };
  return l.sort(by[s.sort] || by.value);
}
// ---- one token: summary cells, full detail, card ----
const px = (r: Row) => (r.snap ? r.snap.usdPerNative ?? r.snap.lumaUsd ?? null : null);
const u = (r: Row, n: number | null) => (n != null && px(r) != null ? usd(n * (px(r) as number)) : '');
function cells(r: Row): string[] {
  const s = r.snap; if (!s) return Array(6).fill('<div class="sk"></div>');
  if (r.kind === 'index') { const d = (r.m as any).ix as any, nv = s.nav.perToken; return [nv == null ? '–' : fmt(nv, 6), s.backingPct == null ? '–' : fmt(s.backingPct, 1) + '%', fmt(s.outstanding, 2), `${fmt(s.nav.total, 2)} <small class="mut">${u(r, s.nav.total)}</small>`, `${d.c.length} assets`, `${d.m}% / ${d.r}% / ${d.f}%`]; }
  const d = (r.m as any).st as ST.SDef; return [usd(d.p), d.m === 'burn' ? 'burned' : s.cov == null ? '–' : fmt(s.cov, 1) + '% / ' + d.r + '%', fmt(s.out, 2), d.m === 'burn' ? '–' : usd(s.vaultUsd), d.b === 'USD' ? 'USD' : nat(), `${d.mf}% / ${d.rf}%`];
}
const head = (k: Kind) => (k === 'index' ? ['Value of 1 token', 'Backing', 'Outstanding', 'Vault holds', 'Basket', 'Fees mint/redeem/mgmt'] : ['Peg', 'Coverage', 'Outstanding', 'Vault value', 'Backed by', 'Fees mint/redeem']);
const icon = (r: Row) => (r.m.icon ? `<img src="${esc(r.m.icon)}" alt="">` : esc((r.m.name || '?').slice(0, 2).toUpperCase()));
function detail(r: Row): string {
  const s = r.snap; if (!s) return `<div class="det"><div class="mut">${r.err ? esc(r.err) : 'Reading the vault…'}</div></div>`;
  const key = esc(r.key), acts = `<div style="display:flex;gap:.5rem;flex-wrap:wrap;margin-top:.8rem"><button class="pri" onclick="event.stopPropagation();window.pa&&window.pa.trade('${key}')">Trade</button><button onclick="event.stopPropagation();window.goTab('dex')">Open on the Data page</button><button onclick="event.stopPropagation();window.goTab('mgtoken')">Mint, burn and cap</button><button onclick="event.stopPropagation();window.hub.refresh()">Refresh</button></div>`;
  const kv = (a: string, b: string) => `<div class="kv"><span class="mut">${a}</span><b>${b}</b></div>`;
  const addr = (a: string) => `<span class="mono">${esc(short(ctx.show(a), 8, 6))}</span>`;
  if (r.kind === 'index') {
    const d = (r.m as any).ix as any, rows = s.nav.rows.map((x: any) => { const pts = x.now == null ? null : x.now - x.target; return `<tr><td><b>${esc(x.key === 'native' ? nat() : hexName(x.key.split('|')[0]))}</b></td><td>${fmt(x.qty, 4)}</td><td>${x.value == null ? '–' : fmt(x.value, 2)}</td><td>${x.target}%</td><td>${x.now == null ? '–' : fmt(x.now, 1) + '%'}</td><td class="${pts != null && Math.abs(pts) >= d.b ? 'wn' : ''}">${pts == null ? '–' : (pts >= 0 ? '+' : '') + fmt(pts, 1)}</td></tr>`; }).join('');
    const plan = s.plan.needed ? `<div class="wn" style="margin:.5rem 0;font-size:.84rem">Out of balance by ${fmt(s.plan.max, 1)} points. To rebalance: ${s.plan.trades.map((t: any) => `${t.side} about ${fmt(t.value, 2)} ${esc(nat())} of ${esc(t.key === 'native' ? nat() : hexName(t.key.split('|')[0]))}`).join('; ')}.</div>` : `<div class="mut" style="margin:.5rem 0;font-size:.84rem">Within its ${d.b}% band.</div>`;
    return `<div class="det"><div class="cols"><div><h3 style="margin:0 0 .4rem;font-size:1rem">Basket</h3><table><thead><tr><th>Asset</th><th>In vault</th><th>Value</th><th>Target</th><th>Now</th><th>Drift</th></tr></thead><tbody>${rows}</tbody></table>${plan}</div>
      <div><h3 style="margin:0 0 .4rem;font-size:1rem">Rules and numbers</h3>${kv('Started at', fmt(d.p0, 6) + ' ' + esc(nat()))}${kv('Rebalance when drift reaches', d.b + '%')}${kv('No more often than', d.h + ' hours')}${kv('Mint fee', d.m + '%')}${kv('Redeem fee', d.r + '%')}${kv('Management fee', d.f + '% a year')}${kv('Vault', addr(d.va))}${kv('Issuer', addr(r.m.a.i))}${kv('Created by', addr(r.m.creator))}${kv('Created', r.m.ms ? new Date(r.m.ms).toLocaleDateString() : '–')}</div>
      <div><h3 style="margin:0 0 .4rem;font-size:1rem">Quote</h3><div class="mut" style="font-size:.8rem;margin-bottom:.4rem">What minting or redeeming would cost at today's value.</div><input id="hq_${key}" type="number" min="0" step="any" placeholder="tokens" oninput="event.stopPropagation();window.hub.quote('${key}',this.value)" onclick="event.stopPropagation()" style="width:100%"><div id="hqr_${key}" class="mut" style="font-size:.8rem;margin-top:.4rem"></div><div class="mut" style="font-size:.74rem;margin-top:.8rem">The creator runs the vault. Mint, redeem and rebalance are manager-run, so holders trust the creator. Backing here is read straight from the ledger.</div></div></div>${acts}</div>`;
  }
  const d = (r.m as any).st as ST.SDef, rb = s.rb, mix = s.vaultUsd > 0 ? (s.luma * s.lumaUsd / s.vaultUsd) * 100 : null;
  return `<div class="det"><div class="cols"><div><h3 style="margin:0 0 .4rem;font-size:1rem">Backing</h3>${kv('Status', `<span class="pill ${status(r).c}">${status(r).t}</span>`)}${kv('Coverage', d.m === 'burn' ? 'Burned at mint' : s.cov == null ? '–' : fmt(s.cov, 1) + '% (target ' + d.r + '%)')}${kv('Outstanding', fmt(s.out, 4))}${d.m === 'burn' ? '' : kv('Vault holds', `${fmt(s.luma, 2)} ${esc(nat())} + ${fmt(s.usdBal, 2)} USD`) + kv('Vault value', usd(s.vaultUsd)) + kv('Vault mix', mix == null ? '–' : fmt(mix, 0) + '% ' + esc(nat()) + ' / ' + fmt(100 - mix, 0) + '% USD') + kv('Room to mint', fmt(s.capacity || 0, 2))}${rb.needed && d.m !== 'burn' ? `<div class="wn" style="font-size:.82rem;margin-top:.4rem">Rebalance: ${rb.side}, about ${usd(rb.value)}.</div>` : ''}</div>
    <div><h3 style="margin:0 0 .4rem;font-size:1rem">Rules</h3>${kv('Peg', '1 = ' + usd(d.p))}${kv('First backing', fmt(d.e0, 2) + ' ' + (d.b === 'USD' ? 'USD' : esc(nat())) + (d.m === 'burn' ? ' burned' : ' in escrow'))}${kv('Backing kept', d.m === 'burn' ? 'Burned, like USD' : 'Held in the vault')}${kv('Target ratio', d.r + '%')}${kv('Mint fee', d.mf + '%')}${kv('Redeem fee', d.rf + '%')}${kv('Vault', addr(d.va))}${kv('Issuer', addr(r.m.a.i))}${kv('Created by', addr(r.m.creator))}${kv('Created', r.m.ms ? new Date(r.m.ms).toLocaleDateString() : '–')}</div>
    <div><h3 style="margin:0 0 .4rem;font-size:1rem">Quote</h3><div class="mut" style="font-size:.8rem;margin-bottom:.4rem">What 100 coins cost to mint and return on redeem.</div>${(() => { const p = d.b === 'USD' ? 1 : s.lumaUsd; if (!(p > 0)) return '<div class="mut">No price yet.</div>'; const a = ST.mintQuote(100, d.p, p, d.mf), b = ST.redeemQuote(100, d.p, p, d.rf), un = d.b === 'USD' ? 'USD' : nat(); return kv('Mint 100', `${fmt(a.pay, 4)} ${esc(un)}`) + kv('Redeem 100', `${fmt(b.get, 4)} ${esc(un)}`); })()}<div class="mut" style="font-size:.74rem;margin-top:.8rem">The creator runs the vault and the control panel mints and redeems. Coverage is read from the ledger, so you can check it yourself.</div></div></div>${acts}</div>`;
}
function card(r: Row): string {
  const c = cells(r), st = status(r), open = S[r.kind].open.has(r.key), h = head(r.kind);
  return `<div class="gc" onclick="window.hub.toggle('${esc(r.key)}')"><div style="display:flex;justify-content:space-between;gap:.5rem"><div class="n" style="display:flex;gap:.7rem;align-items:center"><div class="ico">${icon(r)}</div><div><b>${esc(r.m.name)}</b><div class="mut" style="font-size:.76rem">${esc(hexName(r.m.a.c))}</div></div></div><span class="pill ${st.c}">${st.t}</span></div>
    <div style="margin-top:.8rem">${[0, 1, 2, 3].map(i => `<div class="kv"><span class="mut">${h[i]}</span><b>${c[i]}</b></div>`).join('')}</div>${open ? detail(r) : ''}</div>`;
}
function rowHtml(r: Row): string {
  const c = cells(r), st = status(r), open = S[r.kind].open.has(r.key);
  return `<div class="rowc" onclick="window.hub.toggle('${esc(r.key)}')"><div class="n"><div class="ico">${icon(r)}</div><div style="min-width:0"><b>${esc(r.m.name)}</b><span class="mut" style="font-size:.74rem">${esc(hexName(r.m.a.c))} · <span class="pill ${st.c}">${st.t}</span></span></div></div>${c.map((x, i) => `<div class="${i > 2 ? 'x' : ''}">${x}</div>`).join('')}<div class="mut" style="text-align:right">${open ? '▴' : '▾'}</div></div>${open ? detail(r) : ''}`;
}
function paint() {
  const k = cur, el = $(T[k].id); if (!el) return; const s = S[k];
  if (!ctx.account()) { el.innerHTML = `<h2>${T[k].title}</h2><div class="sub">Open a wallet to see these.</div>`; return; }
  const read = s.rows.filter(r => r.snap), attn = s.rows.filter(r => status(r).need).length, val = read.reduce((a, r) => a + Math.max(0, worth(r)), 0), vis = visible(k), list = vis.slice(0, s.shown);
  const tile = (a: string, b: string) => `<div class="t"><div class="k">${a}</div><div class="v">${b}</div></div>`;
  const hh = head(k);
  const prev = { q: ($('hub_q') as HTMLInputElement | null)?.value };
  el.innerHTML = `<h2>${T[k].title}</h2><div class="sub">${T[k].sub}</div>
  <div class="hero"><div class="crown"><small>Held in vaults</small><div class="big">${read.length ? usd(val) : '…'}</div><small>${s.rows.length} ${k === 'index' ? 'index tokens' : 'stablecoins'} on this network · ${read.length} read</small></div>${tile('Needs attention', String(attn))}${tile('In good shape', String(read.length - attn))}${tile('Total outstanding', fmt(read.reduce((a, r) => a + outst(r), 0), 2))}</div>
  ${read.length ? `<div class="lkg three">${LK.panel(k === 'index' ? 'Value held in vaults' : 'Backing held in vaults', 'top by value, USD', LK.hbars(read.slice().sort((x, y) => worth(y) - worth(x)).slice(0, 8).map(r => ({ l: r.m.name, v: usd(Math.max(0, worth(r))), n: Math.max(0, worth(r)) }))))}${LK.panel('Health', read.length + ' read', LK.donut([{ l: 'In good shape', v: String(read.length - attn), n: read.length - attn }, { l: 'Needs attention', v: String(attn), n: attn }, { l: 'Not read yet', v: String(s.rows.length - read.length), n: s.rows.length - read.length }], String(s.rows.length)))}${LK.panel('Outstanding supply', 'largest first', LK.hbars(read.slice().sort((x, y) => outst(y) - outst(x)).slice(0, 8).map(r => ({ l: r.m.name, v: fmt(outst(r), 2), n: outst(r) }))))}</div>` : ''}
  <div class="bar"><input id="hub_q" placeholder="Search by name, symbol or creator" value="${esc(prev.q ?? s.q)}" oninput="window.hub.q(this.value)"><select onchange="window.hub.set('only',this.value)">${[['all', 'All'], ['attn', 'Needs attention'], ['good', 'In good shape']].map(([v, l]) => `<option value="${v}" ${s.only === v ? 'selected' : ''}>${l}</option>`).join('')}</select><select onchange="window.hub.set('sort',this.value)">${[['value', 'Sort: vault value'], ['out', 'Sort: outstanding'], ['health', 'Sort: needs attention first'], ['new', 'Sort: newest'], ['name', 'Sort: name']].map(([v, l]) => `<option value="${v}" ${s.sort === v ? 'selected' : ''}>${l}</option>`).join('')}</select><div class="seg"><button class="${s.view === 'list' ? 'on' : ''}" onclick="window.hub.set('view','list')">List</button><button class="${s.view === 'grid' ? 'on' : ''}" onclick="window.hub.set('view','grid')">Grid</button></div><button onclick="window.hub.refresh()">Refresh</button></div>
  ${!s.loaded ? '<div class="mut" style="padding:1.2rem">Reading the ledger…</div>' : !vis.length ? `<div class="mut" style="padding:1.5rem;text-align:center">${s.rows.length ? 'Nothing matches that filter.' : `No ${k === 'index' ? 'index tokens' : 'stablecoins'} have been created on this network yet. Make one under Create Token.`}<br><button class="pri" style="margin-top:.8rem" onclick="window.tk.tab('${k}');window.tk.openCreate()">Create one</button></div>` : s.view === 'list' ? `<div class="rowc head"><div>Token</div>${hh.map((x, i) => `<div class="${i > 2 ? 'x' : ''}">${x}</div>`).join('')}<div></div></div>${list.map(rowHtml).join('')}` : `<div class="grid">${list.map(card).join('')}</div>`}
  ${list.length < vis.length ? `<div id="hub_more" class="mut" style="text-align:center;padding:1.2rem">Showing ${list.length} of ${vis.length}. Keep scrolling for more.</div>` : vis.length > CHUNK ? '<div class="mut" style="text-align:center;padding:1rem">That is all of them.</div>' : ''}`;
  const q = $('hub_q') as HTMLInputElement | null; if (q && document.activeElement?.id === 'hub_q') { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  if (obs) obs.disconnect(); const more = $('hub_more'); if (more && 'IntersectionObserver' in window) { obs = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { s.shown += CHUNK; paint(); void fillSnaps(k); } }, { rootMargin: '600px' }); obs.observe(more); }
}
async function fillSnaps(k: Kind) {
  const g = gen, s = S[k], todo = visible(k).slice(0, s.shown).filter(r => !r.snap && !r.err && !r.loading);
  for (let i = 0; i < todo.length; i += 3) { await Promise.all(todo.slice(i, i + 3).map(async r => { r.loading = true; try { r.snap = r.kind === 'index' ? await IXD.read(r.m as any) : await IXD.readStable(r.m); } catch (e: any) { r.err = String(e?.message || e); } r.loading = false; })); if (g !== gen || cur !== k) return; paint(); }
}
async function load(k: Kind, force = false) {
  const s = S[k]; if (force) { clearCache(); s.rows = []; s.loaded = false; } paint();
  const reg = await registry().catch(() => [] as TokenMeta[]), have = new Map(s.rows.map(r => [r.key, r]));
  s.rows = reg.filter(m => (k === 'index' ? (m as any).ix : (m as any).st)).map(m => have.get(m.key) || { m, key: m.key, kind: k, loading: false });
  s.loaded = true; s.at = Date.now(); paint(); await fillSnaps(k);
}
export function mount(k: Kind) { cur = k; gen++; clearInterval(timer); void load(k); timer = setInterval(() => { if (!$(T[cur].id)) { clearInterval(timer); return; } for (const r of S[cur].rows) { r.snap = r.snap; } void refreshQuiet(); }, 45000); }
export function unmount() { clearInterval(timer); if (obs) obs.disconnect(); gen++; }
async function refreshQuiet() { const k = cur, s = S[k]; const vis = visible(k).slice(0, s.shown); for (const r of vis) { try { r.snap = r.kind === 'index' ? await IXD.read(r.m as any) : await IXD.readStable(r.m); r.err = ''; } catch {} } if (cur === k) paint(); }
export const hubApi = {
  toggle: (key: string) => { const s = S[cur]; s.open.has(key) ? s.open.delete(key) : s.open.add(key); paint(); },
  set: (f: string, v: string) => { (S[cur] as any)[f] = v; S[cur].shown = CHUNK; paint(); void fillSnaps(cur); },
  q: (v: string) => { S[cur].q = v; S[cur].shown = CHUNK; paint(); void fillSnaps(cur); },
  refresh: () => load(cur, true),
  quote(key: string, v: string) {
    const r = S[cur].rows.find(x => x.key === key), out = $('hqr_' + key); if (!r || !out || !r.snap) return; const n = parseFloat(v), nv = r.snap.nav?.perToken, d = (r.m as any).ix;
    if (!(n > 0) || nv == null) { out.textContent = ''; return; } const a = (window as any).__ixq; void a;
    const mint = n * nv * (1 + d.m / 100), red = n * nv * (1 - d.r / 100); out.textContent = `Mint ${fmt(n, 4)}: pay ${fmt(mint, 4)} ${nat()} of basket (fee ${fmt(mint - n * nv, 4)}). Redeem ${fmt(n, 4)}: get ${fmt(red, 4)} (fee ${fmt(n * nv - red, 4)}).`;
  },
};
