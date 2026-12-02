// Vaults: single-asset vaults for any token. Operator-run vaults work today through ordinary payments (deposit the token, get share tokens, hand them back to withdraw).
// Native XRPL vaults (the SingleAssetVault amendment) have their own tab and switch on once the network has the amendment.
import { ctx } from './ctx.ts';
import { esc, fmt, usd } from './util.ts';
import { opGet } from './oproots.ts';

const $ = (id: string) => document.getElementById(id) as HTMLInputElement | null;
const hexOf = (s: string) => Array.from(new TextEncoder().encode(s)).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
type V = 'explore' | 'detail' | 'mine' | 'create' | 'native';
const TABS: [V, string][] = [['explore', 'Vaults'], ['detail', 'Vault analytics'], ['mine', 'My vaults'], ['create', 'Create a vault'], ['native', 'Native XRPL vaults']];
let RANGE = '1d', METRIC = 'pps', CH: any = null;
let BAL: { luma: number; lines: any[]; at: number } | null = null;
let VIEW: V = 'explore', LIST: any = null, DET: any = null, MINE: any = null, SEL = '', ERR = '', NAT: any = null, timer: any = 0, MSG = '';
const F: any = { q: '', sort: 'tvl', tok: '', amt: '', name: '', cur: '', iss: '', fee: '5', nAsset: '', nVault: '', nAmt: '' };
const AMB = '#f5b84b', GREEN = '#3ddc84', RED = '#ff6b6b';
const pc = (x: number | null | undefined, d = 2) => (x == null || !isFinite(x) ? '–' : (x >= 0 ? '+' : '') + x.toFixed(d) + '%');
const short = (a: string) => (a && a.length > 14 ? a.slice(0, 7) + '…' + a.slice(-5) : a || '');

async function load(force = false) {
  try {
    const r = await opGet('/api/public/vaults'); LIST = r.j; ERR = r.s >= 400 ? (r.j && r.j.error) || 'status ' + r.s : '';
    const me0 = ctx.account(); if (me0 && (!BAL || Date.now() - BAL.at > 8000)) { try { const ai = await ctx.req('account_info', { account: me0, ledger_index: 'validated' }); const ln = await ctx.req('account_lines', { account: me0, limit: 400 }).catch(() => ({ lines: [] })); BAL = { luma: Number(ai.account_data.Balance) / 1e6, lines: ln.lines || [], at: Date.now() }; } catch {} }
    const me = ctx.account(); if (me) { const m = await opGet('/api/public/vaults/account?addr=' + encodeURIComponent(me)).catch(() => null); MINE = m && m.j && m.j.ok ? m.j : null; }
    if (SEL && (VIEW === 'detail' || force)) { const d = await opGet('/api/public/vaults/' + SEL + '?range=' + RANGE + (me ? '&addr=' + encodeURIComponent(me) : '')).catch(() => null); DET = d && d.j && d.j.ok ? d.j : null; }
  } catch (e: any) { ERR = String(e.message || e); }
  paint();
}
export function view(v: V) { VIEW = v; if (v === 'native') void natLoad(); paint(); if (v === 'detail') void load(true); }
export function open(id: string) { SEL = id; DET = null; VIEW = 'detail'; paint(); void load(true); }
export function set(k: string, v: string) { F[k] = v; if (k !== 'q') return; paint(); const e = $('vt_q'); if (e) { e.focus(); e.setSelectionRange(v.length, v.length); } }

function spark(data: [number, number][], fmtY: (v: number) => string, color = GREEN): string {
  const d = data.filter(p => isFinite(p[1])); if (d.length < 2) return '<div class="mut" style="padding:.6rem 0;font-size:.85rem">Collecting data. A point is added when something changes and every ten minutes.</div>';
  const W = 560, H = 150, pad = 40; let lo = Math.min(...d.map(p => p[1])), hi = Math.max(...d.map(p => p[1])); if (hi === lo) { hi += hi * 0.01 || 1; lo -= lo * 0.01; }
  const t0 = d[0][0], t1 = d[d.length - 1][0], x = (t: number) => pad + ((t - t0) / Math.max(1, t1 - t0)) * (W - pad - 6), y = (v: number) => H - 18 - ((v - lo) / (hi - lo)) * (H - 34);
  const pts = d.map(p => x(p[0]).toFixed(1) + ',' + y(p[1]).toFixed(1)).join(' '), tm = (t: number) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:${H}px"><text x="2" y="12" font-size="10" fill="currentColor" opacity=".6">${fmtY(hi)}</text><text x="2" y="${H - 20}" font-size="10" fill="currentColor" opacity=".6">${fmtY(lo)}</text><line x1="${pad}" x2="${W}" y1="${H - 18}" y2="${H - 18}" stroke="currentColor" opacity=".2"/><polyline fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" points="${pts}"/><text x="${pad}" y="${H - 4}" font-size="10" fill="currentColor" opacity=".6">${tm(t0)}</text><text x="${W - 6}" y="${H - 4}" font-size="10" fill="currentColor" opacity=".6" text-anchor="end">${tm(t1)}</text></svg>`;
}
function bars(rows: { d: string; in: number; out: number }[]): string {
  if (!rows.length) return '<div class="mut" style="font-size:.85rem">No deposits or withdrawals yet.</div>';
  const mx = Math.max(...rows.map(r => Math.max(r.in, r.out)), 1e-9), W = 560, H = 110, bw = (W - 20) / rows.length;
  return `<svg viewBox="0 0 ${W} ${H + 14}" style="width:100%;height:${H + 14}px">${rows.map((r, i) => `<rect x="${10 + i * bw}" y="${H - (r.in / mx) * (H - 6)}" width="${Math.max(2, bw / 2 - 1)}" height="${(r.in / mx) * (H - 6)}" fill="${GREEN}"><title>${r.d}: in ${fmt(r.in, 2)}</title></rect><rect x="${10 + i * bw + bw / 2}" y="${H - (r.out / mx) * (H - 6)}" width="${Math.max(2, bw / 2 - 1)}" height="${(r.out / mx) * (H - 6)}" fill="${RED}"><title>${r.d}: out ${fmt(r.out, 2)}</title></rect>`).join('')}<text x="10" y="${H + 12}" font-size="10" fill="currentColor" opacity=".6">${rows[0].d}</text><text x="${W - 10}" y="${H + 12}" font-size="10" fill="currentColor" opacity=".6" text-anchor="end">${rows[rows.length - 1].d}</text></svg><div class="mut" style="font-size:.75rem">green = deposits, red = withdrawals</div>`;
}
const tile = (k: string, v: string, sub = '') => `<div class="card" style="padding:.8rem"><div class="k">${k}</div><div style="font-size:1.35rem;font-weight:800;margin-top:.15rem;font-variant-numeric:tabular-nums">${v}</div>${sub ? `<div class="mut" style="font-size:.76rem">${sub}</div>` : ''}</div>`;
const banner = () => (ERR ? `<div class="card c12" style="border:1px solid ${AMB}"><b>Cannot reach the vaults service.</b><div class="mut" style="margin-top:.3rem">${esc(ERR)}</div></div>` : '') + (MSG ? `<div class="card c12" style="border:1px solid ${GREEN}">${esc(MSG)}</div>` : '') + (LIST && !LIST.on ? `<div class="card c12" style="border:1px solid ${AMB}">Vaults are switched off by the operator.</div>` : '');

function exploreHtml(): string {
  if (!LIST) return '<div class="card c12 mut">Loading…</div>';
  let vs: any[] = (LIST.vaults || []).slice(); const toks = Array.from(new Set(vs.map(v => v.asset))).sort();
  if (F.tok) vs = vs.filter(v => v.asset === F.tok); if (F.q) vs = vs.filter(v => (v.name + ' ' + v.asset + ' ' + v.owner).toLowerCase().includes(F.q.toLowerCase()));
  const S: Record<string, (a: any, b: any) => number> = { tvl: (a, b) => (b.tvlUsd || 0) - (a.tvlUsd || 0), apy: (a, b) => (b.apy7 ?? -1e9) - (a.apy7 ?? -1e9), new: (a, b) => b.createdAt - a.createdAt, dep: (a, b) => b.depositors - a.depositors };
  vs.sort(S[F.sort] || S.tvl);
  const totTvl = (LIST.vaults || []).reduce((s: number, v: any) => s + (v.tvlUsd || 0), 0), totDep = (LIST.vaults || []).reduce((s: number, v: any) => s + v.depositors, 0);
  const cards = vs.map(v => `<div class="card" style="padding:1rem;cursor:pointer" onclick="window.vt.open('${v.id}')"><div class="row" style="justify-content:space-between;gap:.6rem"><div><b style="font-size:1.05rem">${esc(v.name)}</b><div class="mut" style="font-size:.78rem">${esc(v.asset)} vault · by ${esc(short(v.owner))}</div></div><span class="tag ${v.apy7 != null && v.apy7 > 0 ? 'ok' : ''}">${v.apy7 == null ? 'new' : pc(v.apy7, 1) + ' APY'}</span></div>
    ${miniSpark(v.spark)}<div class="row" style="justify-content:space-between;margin-top:.7rem;font-size:.84rem"><span class="mut">Deposited</span><b>${fmt(v.assets, 4)} ${esc(v.asset)}</b></div><div class="row" style="justify-content:space-between;font-size:.84rem"><span class="mut">Worth</span><b>${v.tvlUsd != null ? usd(v.tvlUsd) : '–'}</b></div><div class="row" style="justify-content:space-between;font-size:.84rem"><span class="mut">Share price</span><span>${fmt(v.pps, 6)} <span style="color:${(v.change24h || 0) >= 0 ? GREEN : RED}">${pc(v.change24h)}</span></span></div><div class="row" style="justify-content:space-between;font-size:.84rem"><span class="mut">Depositors · owner fee</span><span>${v.depositors} · ${fmt(v.ownerFeePct, 2)}%</span></div></div>`).join('');
  return `<div class="card c12"><div class="row" style="gap:.6rem;flex-wrap:wrap;align-items:center"><input id="vt_q" placeholder="Search a vault, token or owner" value="${esc(F.q)}" oninput="window.vt.set('q',this.value)" style="min-width:14rem"><select onchange="window.vt.set('tok',this.value);window.vt.paint()"><option value="">All tokens</option>${toks.map(t => `<option ${F.tok === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select><select onchange="window.vt.set('sort',this.value);window.vt.paint()">${[['tvl', 'Biggest'], ['apy', 'Highest APY'], ['dep', 'Most depositors'], ['new', 'Newest']].map(([k, l]) => `<option value="${k}" ${F.sort === k ? 'selected' : ''}>${l}</option>`).join('')}</select><span class="grow"></span><button class="sm pri" onclick="window.vt.view('create')">Create a vault</button></div></div>
  <div class="card c4">${tile('Vaults', String((LIST.vaults || []).length))}</div><div class="card c4">${tile('Total value', usd(totTvl))}</div><div class="card c4">${tile('Depositors', String(totDep))}</div>
  <div class="card c12" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:.8rem;background:none;border:0;padding:0">${cards || '<div class="card mut">No vaults match. Create the first one for any token.</div>'}</div>
  <div class="card c12 mut" style="font-size:.8rem">A vault is run by the node operator, not by a smart contract. Deposits are ordinary payments: you receive share tokens that you hand back to withdraw at the current share price.</div>`;
}
const RANGES: [string, string][] = [['5m', '5m'], ['15m', '15m'], ['1h', '1H'], ['6h', '6H'], ['1d', '1D'], ['1w', '1W'], ['1m', '1M'], ['3m', '3M'], ['1y', '1Y'], ['all', 'All']];
const METRICS: [string, string][] = [['pps', 'Share price'], ['assets', 'Deposited'], ['tvl', 'Value (USD)'], ['dep', 'Depositors'], ['mine', 'My position']];
const ago = (t: number) => { const s = Math.max(0, (Date.now() - t) / 1000); return s < 60 ? 'just now' : s < 3600 ? Math.floor(s / 60) + ' min ago' : s < 86400 ? Math.floor(s / 3600) + ' h ago' : Math.floor(s / 86400) + ' d ago'; };
const col = (n: number | null | undefined) => (n == null || !isFinite(n) ? '' : n > 0 ? GREEN : n < 0 ? RED : '');
const sg = (n: number | null | undefined, f: (x: number) => string) => (n == null || !isFinite(n) ? '–' : (n > 0 ? '+' : n < 0 ? '-' : '') + f(Math.abs(n)));
const tlabel = (t: number, range: string) => { const d = new Date(t); return range === '5m' || range === '15m' || range === '1h' || range === '6h' || range === '1d' ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : range === '1w' || range === '1m' || range === '3m' ? d.toLocaleDateString([], { month: 'short', day: 'numeric' }) : d.toLocaleDateString([], { month: 'short', year: '2-digit' }); };
function miniSpark(d: [number, number][] | undefined): string {
  if (!d || d.length < 2) return '';
  const W = 240, H = 34; let lo = Math.min(...d.map(p => p[1])), hi = Math.max(...d.map(p => p[1])); if (hi === lo) { hi += Math.abs(hi) * 0.002 || 1e-6; lo -= Math.abs(lo) * 0.002; }
  const t0 = d[0][0], t1 = d[d.length - 1][0], x = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * W, y = (v: number) => H - 3 - ((v - lo) / (hi - lo)) * (H - 6), c = d[d.length - 1][1] >= d[0][1] ? GREEN : RED;
  const line = d.map(p => x(p[0]).toFixed(1) + ',' + y(p[1]).toFixed(1)).join(' ');
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="width:100%;height:${H}px;margin-top:.5rem"><polygon points="0,${H} ${line} ${W},${H}" fill="${c}" opacity=".12"/><polyline points="${line}" fill="none" stroke="${c}" stroke-width="1.6"/></svg>`;
}
/** interactive area chart: crosshair and tooltip follow the pointer (see hov) */
function chart(data: [number, number][], fmtY: (v: number) => string, range: string, color: string): string {
  const d = data.filter(p => isFinite(p[1]));
  if (d.length < 2) { CH = null; return '<div class="mut" style="padding:2.2rem 0;text-align:center;font-size:.88rem">Not enough data in this range yet. A point is saved every minute, and whenever something changes.</div>'; }
  const W = 640, H = 240, L = 58, R = 10, T = 10, B = 24; let lo = Math.min(...d.map(p => p[1])), hi = Math.max(...d.map(p => p[1])); if (hi === lo) { const m = Math.abs(hi) * 0.01 || 1e-6; hi += m; lo -= m; } const padY = (hi - lo) * 0.08; hi += padY; lo -= padY;
  const t0 = d[0][0], t1 = d[d.length - 1][0], x = (t: number) => L + ((t - t0) / Math.max(1, t1 - t0)) * (W - L - R), y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const pts = d.map(p => x(p[0]).toFixed(1) + ',' + y(p[1]).toFixed(1)).join(' ');
  const grid = [0, 1, 2, 3].map(i => { const v = lo + ((hi - lo) * i) / 3, yy = y(v); return `<line x1="${L}" y1="${yy.toFixed(1)}" x2="${W - R}" y2="${yy.toFixed(1)}" stroke="currentColor" opacity=".1"/><text x="${L - 6}" y="${(yy + 3).toFixed(1)}" font-size="10" text-anchor="end" fill="currentColor" opacity=".6">${fmtY(v)}</text>`; }).join('');
  const xs = [0, 1, 2, 3, 4].map(i => { const t = t0 + ((t1 - t0) * i) / 4; return `<text x="${x(t).toFixed(1)}" y="${H - 6}" font-size="10" text-anchor="${i === 0 ? 'start' : i === 4 ? 'end' : 'middle'}" fill="currentColor" opacity=".6">${tlabel(t, range)}</text>`; }).join('');
  CH = { d, W, H, L, R, T, B, lo, hi, t0, t1, fmtY, range, color };
  return `<div style="position:relative"><svg id="vt_svg" viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;touch-action:pan-y;cursor:crosshair" onmousemove="window.vt.hov(event)" onmouseleave="window.vt.hov(null)" ontouchmove="window.vt.hov(event)" ontouchend="window.vt.hov(null)">
    <defs><linearGradient id="vt_g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".35"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>${grid}${xs}
    <polygon points="${L},${H - B} ${pts} ${x(t1).toFixed(1)},${H - B}" fill="url(#vt_g)"/><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>
    <line id="vt_x" x1="0" y1="${T}" x2="0" y2="${H - B}" stroke="currentColor" opacity="0" stroke-dasharray="3 3"/><circle id="vt_c" r="4" cx="0" cy="0" fill="${color}" stroke="#fff" stroke-width="1.5" opacity="0"/></svg>
    <div id="vt_tip" style="position:absolute;top:4px;left:0;pointer-events:none;opacity:0;background:rgba(10,8,30,.92);border:1px solid rgba(255,255,255,.18);border-radius:8px;padding:.3rem .5rem;font-size:.78rem;white-space:nowrap"></div></div>`;
}
function hov(e: any) {
  const x = document.getElementById('vt_x'), c = document.getElementById('vt_c'), tip = document.getElementById('vt_tip'), svg = document.getElementById('vt_svg') as any; if (!x || !c || !tip || !svg || !CH) return;
  if (!e) { x.setAttribute('opacity', '0'); c.setAttribute('opacity', '0'); tip.style.opacity = '0'; return; }
  const r = svg.getBoundingClientRect(), cx = (e.touches && e.touches[0] ? e.touches[0].clientX : e.clientX), vx = ((cx - r.left) / r.width) * CH.W, t = CH.t0 + ((vx - CH.L) / (CH.W - CH.L - CH.R)) * (CH.t1 - CH.t0);
  let lo = 0, hi = CH.d.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (CH.d[m][0] <= t) lo = m; else hi = m; } const p = Math.abs(CH.d[lo][0] - t) <= Math.abs(CH.d[hi][0] - t) ? CH.d[lo] : CH.d[hi];
  const px = CH.L + ((p[0] - CH.t0) / Math.max(1, CH.t1 - CH.t0)) * (CH.W - CH.L - CH.R), py = CH.T + (1 - (p[1] - CH.lo) / (CH.hi - CH.lo)) * (CH.H - CH.T - CH.B);
  x.setAttribute('x1', String(px)); x.setAttribute('x2', String(px)); x.setAttribute('opacity', '.5'); c.setAttribute('cx', String(px)); c.setAttribute('cy', String(py)); c.setAttribute('opacity', '1');
  tip.innerHTML = `<b>${CH.fmtY(p[1])}</b><div class="mut">${new Date(p[0]).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>`; tip.style.opacity = '1';
  const w = tip.offsetWidth, left = (px / CH.W) * r.width - w / 2; tip.style.left = Math.max(0, Math.min(r.width - w, left)) + 'px';
}
export function setRange(k: string) { RANGE = k; if (DET) DET.history = null; paint(); void load(true); }
export function setMetric(k: string) { METRIC = k; paint(); }
function flowBars(rows: { d: string; in: number; out: number; yield: number }[]): string {
  if (!rows.length) return '<div class="mut" style="font-size:.85rem">No deposits, withdrawals or yield yet.</div>';
  const mx = Math.max(...rows.map(r => Math.max(r.in, r.out, r.yield)), 1e-9), W = 560, H = 120, bw = (W - 20) / rows.length, bh = (n: number) => Math.max(n > 0 ? 2 : 0, (n / mx) * (H - 8));
  return `<svg viewBox="0 0 ${W} ${H + 16}" style="width:100%;height:auto">${rows.map((r, i) => { const x0 = 10 + i * bw, w3 = Math.max(2, bw / 3 - 1); return `<g><title>${r.d}: in ${fmt(r.in, 4)}, out ${fmt(r.out, 4)}, yield ${fmt(r.yield, 4)}</title><rect x="${x0}" y="${H - bh(r.in)}" width="${w3}" height="${bh(r.in)}" fill="${GREEN}"/><rect x="${x0 + w3 + 1}" y="${H - bh(r.out)}" width="${w3}" height="${bh(r.out)}" fill="${RED}"/><rect x="${x0 + 2 * (w3 + 1)}" y="${H - bh(r.yield)}" width="${w3}" height="${bh(r.yield)}" fill="#7aa7ff"/></g>`; }).join('')}<text x="10" y="${H + 12}" font-size="10" fill="currentColor" opacity=".6">${rows[0].d}</text><text x="${W - 10}" y="${H + 12}" font-size="10" text-anchor="end" fill="currentColor" opacity=".6">${rows[rows.length - 1].d}</text></svg>
  <div class="mut" style="font-size:.76rem;margin-top:.2rem"><span style="color:${GREEN}">■</span> deposits &nbsp;<span style="color:${RED}">■</span> withdrawals &nbsp;<span style="color:#7aa7ff">■</span> yield added</div>`;
}
const EVI: Record<string, [string, string]> = { deposit: ['▲', GREEN], withdraw: ['▼', AMB], yield: ['✦', '#7aa7ff'], created: ['★', '#c9a7ff'], refund: ['↺', AMB], ignored: ['!', RED], 'payout-failed': ['!', RED], 'create-failed': ['!', RED] };
function timeline(evs: any[], v: any, empty: string): string {
  if (!evs.length) return `<div class="mut" style="font-size:.85rem">${empty}</div>`;
  return `<div style="max-height:22rem;overflow:auto">${evs.map((e: any) => { const [ic, c] = EVI[e.type] || ['•', AMB]; const val = e.amt && v.assetUsd ? ' · ' + usd(e.amt * v.assetUsd) : '';
    return `<div style="display:flex;gap:.6rem;padding:.45rem 0;border-top:1px solid rgba(255,255,255,.07);font-size:.83rem"><span style="color:${c};width:1.1rem;text-align:center;font-weight:800">${ic}</span><div style="flex:1;min-width:0"><div>${esc(e.msg)}${val}</div><div class="mut" style="font-size:.74rem">${esc(e.type)} · ${ago(e.t)} · ${new Date(e.t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div></div></div>`; }).join('')}</div>`;
}
function positionCard(v: any, m: any): string {
  if (!ctx.account()) return '';
  if (!m || !(m.shares > 0 || m.in > 0)) return `<div class="card c12"><div class="k">My position</div><div class="mut" style="margin-top:.3rem;font-size:.88rem">You have no shares in this vault yet. Deposit below and your value, cost, profit and loss, and share of the vault show up here.</div></div>`;
  const A = esc(v.asset), p = (n: number | null) => sg(n, x => fmt(x, 6)), pu = (n: number | null) => sg(n, x => usd(x)), pp = (n: number | null) => (n == null ? '–' : (n > 0 ? '+' : '') + n.toFixed(2) + '%');
  const t = (k: string, val: string, sub: string, c = '') => `<div class="card" style="padding:.8rem"><div class="k">${k}</div><div style="font-size:1.25rem;font-weight:800;margin-top:.15rem;font-variant-numeric:tabular-nums;${c ? 'color:' + c : ''}">${val}</div><div class="mut" style="font-size:.76rem;margin-top:.1rem">${sub}</div></div>`;
  return `<div class="card c12"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:.4rem"><div class="k">My position</div><span class="mut" style="font-size:.78rem">since ${new Date(m.since).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })} · ${m.shareOfVault.toFixed(2)}% of this vault</span></div>
  <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:.6rem;margin-top:.5rem">
  ${t('Value now', m.valueUsd != null ? usd(m.valueUsd) : fmt(m.value, 4) + ' ' + A, fmt(m.value, 6) + ' ' + A)}
  ${t('Cost', fmt(m.cost, 6) + ' ' + A, 'avg entry ' + (m.avgEntry != null ? fmt(m.avgEntry, 6) : '–') + ' per share')}
  ${t('Unrealised P&L', p(m.unrealised) + ' ' + A, (m.unrealisedUsd != null ? pu(m.unrealisedUsd) + ' · ' : '') + pp(m.unrealisedPct), col(m.unrealised))}
  ${t('Realised P&L', p(m.realised) + ' ' + A, m.realisedUsd != null ? pu(m.realisedUsd) : 'from withdrawals', col(m.realised))}
  ${t('Total P&L', p(m.total) + ' ' + A, pp(m.totalPct) + ' on ' + fmt(m.in, 4) + ' deposited', col(m.total))}
  ${t('Shares', fmt(m.shares, 6), v.shareName)}</div></div>`;
}
function detailHtml(): string {
  if (!SEL || !DET) return `<div class="card c12 mut">${SEL ? 'Loading…' : 'Pick a vault from the list to see its analytics.'}</div>`;
  const v = DET.vault, h: any[] = DET.history || [], m = DET.mine, X = DET.extra || {}, A = esc(v.asset), P = X.perf || {};
  const tiles = [
    tile('Total value', v.tvlUsd != null ? usd(v.tvlUsd) : '–', fmt(v.assets, 4) + ' ' + A),
    tile('Share price', fmt(v.pps, 6), `<span style="color:${col(v.change24h)}">${pc(v.change24h)}</span> in 24 h`),
    tile('APY (7 days)', v.apy7 == null ? '–' : pc(v.apy7, 1), '30 days: ' + (v.apy30 == null ? '–' : pc(v.apy30, 1))),
    tile('Yield added', fmt(v.totals.yield, 4) + ' ' + A, (X.yieldEvents || 0) + ' payments · ' + fmt(X.yieldPerDay || 0, 4) + ' per day'),
    tile('Depositors', String(v.depositors), 'biggest holds ' + (DET.concentration ? DET.concentration.toFixed(0) + '%' : '–')),
    tile('Net deposits', sg(X.netFlow, x => fmt(x, 4)) + ' ' + A, fmt(v.totals.in, 2) + ' in · ' + fmt(v.totals.out, 2) + ' out'),
    tile('All-time high', fmt(X.ath, 6), 'low ' + fmt(X.atl, 6)),
    tile('Owner earned', fmt(X.ownerFees || 0, 4) + ' ' + A, v.ownerFeePct + '% of yield · ' + Math.max(0, X.daysLive || 0).toFixed(1) + ' days live')].map(t => `<div class="card c3">${t}</div>`).join('');
  const sel = METRIC === 'mine' && !(m && m.shares > 0) ? 'pps' : METRIC;
  const hasUsd = h.some(p => p.usd > 0), data = (f: (p: any) => number): [number, number][] => h.map(p => [p.t, f(p)] as [number, number]);
  const defs: Record<string, { d: [number, number][]; f: (n: number) => string; c: string; chg: number | null }> = {
    pps: { d: data(p => p.pps), f: n => fmt(n, 5), c: GREEN, chg: P.ppsChg },
    assets: { d: data(p => p.assets), f: n => fmt(n, 2), c: '#7aa7ff', chg: P.tvlChg },
    tvl: { d: hasUsd ? data(p => p.assets * p.usd) : [], f: n => usd(n), c: '#c9a7ff', chg: null },
    dep: { d: data(p => p.n || 0), f: n => String(Math.round(n)), c: AMB, chg: null },
    mine: { d: m ? data(p => (m.shares || 0) * p.pps) : [], f: n => fmt(n, 4) + ' ' + v.asset, c: GREEN, chg: P.ppsChg } };
  const D = defs[sel], dd = D.d, first = dd[0] && dd[0][1], last = dd.length ? dd[dd.length - 1][1] : null, chg = first && last != null && first > 0 ? (last / first - 1) * 100 : null;
  const color = chg != null && chg < 0 ? RED : D.c;
  const ctl = `<div class="row" style="gap:.35rem;flex-wrap:wrap;align-items:center"><div class="row" style="gap:.25rem;flex-wrap:wrap">${METRICS.filter(([k]) => k !== 'mine' || (m && m.shares > 0)).map(([k, l]) => `<button class="sm ${sel === k ? 'pri' : ''}" onclick="window.vt.setMetric('${k}')">${l}</button>`).join('')}</div><span class="grow"></span><div class="row" style="gap:.2rem;flex-wrap:wrap">${RANGES.map(([k, l]) => `<button class="sm ${RANGE === k ? 'pri' : 'ghost'}" style="min-width:2.3rem;padding:.2rem .45rem" onclick="window.vt.setRange('${k}')">${l}</button>`).join('')}</div></div>`;
  const stat = (k: string, val: string, c = '') => `<div><div class="mut" style="font-size:.72rem">${k}</div><div style="font-weight:700;font-variant-numeric:tabular-nums;${c ? 'color:' + c : ''}">${val}</div></div>`;
  const sum = dd.length > 1 ? `<div class="row" style="gap:1.4rem;flex-wrap:wrap;margin:.6rem 0 .2rem">${stat('Now', D.f(last as number))}${stat('Change in range', chg == null ? '–' : pc(chg, 3), col(chg))}${stat('High', D.f(Math.max(...dd.map(p => p[1]))))}${stat('Low', D.f(Math.min(...dd.map(p => p[1]))))}${sel === 'pps' && hasUsd && P.usdChg != null ? stat('In dollars', pc(P.usdChg, 2), col(P.usdChg)) : ''}</div>` : '';
  const chartCard = `<div class="card c12"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:.4rem"><b style="font-size:1.05rem">${esc(v.name)}</b><span class="tag">${A}</span>${v.closed ? ' <span class="tag" style="color:' + RED + '">closed</span>' : ''}<span class="grow"></span><button class="sm" onclick="window.vt.view('explore')">All vaults</button></div>
    <div class="mut mono" style="font-size:.74rem;margin:.2rem 0 .6rem">vault ${esc(short(v.address))} · share token ${esc(v.shareName)} · owner ${esc(short(v.owner))}</div>${ctl}${sum}${sel === 'tvl' && !hasUsd ? '<div class="mut" style="padding:2rem 0;text-align:center;font-size:.88rem">No dollar price is known for this token yet.</div>' : chart(dd, D.f, RANGE, color)}</div>`;
  // deposit / withdraw / yield, with a live preview of what the amount means
  const amt = Number(F.amt) || 0, apy = v.apy7 ?? v.apy30, shareFor = v.pps > 0 ? amt / v.pps : 0, perM = apy == null ? null : amt * (Math.pow(1 + apy / 100, 1 / 12) - 1), perY = apy == null ? null : amt * (apy / 100), perD = apy == null ? null : amt * (Math.pow(1 + apy / 100, 1 / 365) - 1);
  const prev = amt > 0 ? `<div class="grid" style="margin-top:.6rem;gap:.5rem"><div class="card c12" style="padding:.7rem;background:rgba(255,255,255,.03)"><div style="font-size:.86rem">Deposit ${fmt(amt, 4)} ${A}${v.assetUsd ? ' (' + usd(amt * v.assetUsd) + ')' : ''} → about <b>${fmt(shareFor, 4)}</b> shares at ${fmt(v.pps, 6)} each.</div><div style="font-size:.86rem;margin-top:.2rem">Withdraw ${fmt(amt, 4)} shares → about <b>${fmt(amt * v.pps, 4)} ${A}</b>.</div>${apy != null ? `<div style="font-size:.86rem;margin-top:.2rem">At the recent ${pc(apy, 1)} APY, a ${fmt(amt, 2)} ${A} deposit would earn about <b>${fmt(perD, 4)}</b> a day, <b>${fmt(perM, 4)}</b> a month, <b>${fmt(perY, 4)} ${A}</b> a year${v.assetUsd ? ' (' + usd((perY || 0) * v.assetUsd) + ')' : ''}.</div><div class="mut" style="font-size:.72rem;margin-top:.15rem">An estimate from recent history, not a promise: the vault only earns when yield is added to it.</div>` : '<div class="mut" style="font-size:.78rem;margin-top:.2rem">No yield history yet, so no earnings estimate.</div>'}</div></div>` : '';
  const act = `<div class="card c12"><div class="k">Deposit, withdraw or add yield</div><div class="row" style="gap:.5rem;flex-wrap:wrap;align-items:end;margin-top:.4rem"><label>Amount<br><input id="vt_amt" value="${esc(F.amt)}" oninput="window.vt.set('amt',this.value)" style="width:9rem"></label><button class="pri" onclick="window.vt.deposit('${v.id}')">Deposit ${A}</button><button onclick="window.vt.withdraw('${v.id}')">Withdraw (amount in shares)</button><button class="ghost" onclick="window.vt.addYield('${v.id}')">Add yield (${A})</button>${m && m.shares > 0 ? `<button class="ghost" onclick="window.vt.maxShares(${m.shares})">Use all my shares</button>` : ''}</div>${prev}
    <div class="mut" style="font-size:.8rem;margin-top:.5rem">First time? Your wallet trusts the share token ${esc(v.shareName)} automatically before the deposit. Adding yield raises the share price for everyone${v.ownerFeePct ? ` (the owner keeps ${fmt(v.ownerFeePct, 2)}% of it)` : ''}. Deposits to a closed vault are sent back.</div></div>`;
  const top = (DET.top || []).map((t: any) => `<tr><td class="mono">${esc(short(t.who))}</td><td class="r">${fmt(t.shares, 4)}</td><td class="r">${fmt(t.value, 4)}</td><td class="r">${t.pct.toFixed(1)}%</td></tr>`).join('');
  const flowRows = [['Deposited, all time', fmt(v.totals.in, 4) + ' ' + A], ['Withdrawn, all time', fmt(v.totals.out, 4) + ' ' + A], ['Yield added', fmt(v.totals.yield, 4) + ' ' + A + ' (' + (X.yieldShare || 0).toFixed(1) + '% of deposits)'], ['Owner fees paid', fmt(v.totals.fees, 4) + ' ' + A], ['Average deposit', fmt(X.avgDeposit || 0, 4) + ' ' + A], ['Shares outstanding', fmt(v.shares, 4)]].map(r => `<tr><td class="mut">${r[0]}</td><td class="r">${r[1]}</td></tr>`).join('');
  return `<div style="display:contents">${tiles}</div>${chartCard}${positionCard(v, m)}${act}${chips(v, m ? m.shares : 0)}${projection(v)}
  <div class="card c6"><div class="k">Deposits, withdrawals and yield by day</div>${flowBars(DET.flows || [])}</div><div class="card c6"><div class="k">Money flow</div><table style="width:100%;font-size:.86rem">${flowRows}</table></div>
  <div class="card c6"><div class="k">Activity timeline</div>${timeline(DET.events || [], v, 'Nothing yet.')}</div>
  <div class="card c6"><div class="k">${m && m.events && m.events.length ? 'My activity' : 'Biggest depositors'}</div>${m && m.events && m.events.length ? timeline(m.events, v, '') : `<table style="width:100%;font-size:.85rem"><thead><tr><th>Wallet</th><th class="r">Shares</th><th class="r">Worth</th><th class="r">Share</th></tr></thead><tbody>${top || '<tr><td colspan="4" class="mut">No depositors yet.</td></tr>'}</tbody></table>`}${m && m.events && m.events.length ? `<div class="k" style="margin-top:.8rem">Biggest depositors</div><table style="width:100%;font-size:.85rem"><tbody>${top}</tbody></table>` : ''}</div>`;
}
function mineHtml(): string {
  if (!ctx.account()) return '<div class="card c12 mut">Open a wallet to see your vaults.</div>';
  if (!MINE) return '<div class="card c12 mut">Loading…</div>';
  const P = MINE.positions || [], O = MINE.owned || [];
  const val = P.reduce((s: number, p: any) => s + (p.mine.valueUsd || 0), 0), tot = P.reduce((s: number, p: any) => s + (p.mine.unrealisedUsd || 0) + (p.mine.realisedUsd || 0), 0), unr = P.reduce((s: number, p: any) => s + (p.mine.unrealisedUsd || 0), 0), cost = P.reduce((s: number, p: any) => s + (p.mine.cost || 0) * (p.assetUsd || 0), 0);
  const sum = P.length ? `<div class="card c3">${tile('My value', usd(val), P.length + ' vault' + (P.length > 1 ? 's' : ''))}</div><div class="card c3">${tile('Unrealised P&L', `<span style="color:${col(unr)}">${sg(unr, x => usd(x))}</span>`, cost > 0 ? pc((unr / cost) * 100) : '')}</div><div class="card c3">${tile('Total P&L', `<span style="color:${col(tot)}">${sg(tot, x => usd(x))}</span>`, 'with withdrawals')}</div><div class="card c3">${tile('Vaults I created', String(O.length), fmt(O.reduce((s: number, o: any) => s + (o.totals.fees || 0), 0), 4) + ' in fees')}</div>` : '';
  const row = (p: any) => `<tr onclick="window.vt.open('${p.id}')" style="cursor:pointer"><td><b>${esc(p.name)}</b><div class="mut" style="font-size:.74rem">${esc(p.asset)}</div></td><td class="r">${fmt(p.mine.shares, 4)}</td><td class="r">${fmt(p.mine.value, 4)}${p.mine.valueUsd != null ? `<div class="mut" style="font-size:.74rem">${usd(p.mine.valueUsd)}</div>` : ''}</td><td class="r" style="color:${col(p.mine.total)}">${sg(p.mine.total, x => fmt(x, 4))}${p.mine.unrealisedUsd != null ? `<div style="font-size:.74rem">${sg((p.mine.unrealisedUsd || 0) + (p.mine.realisedUsd || 0), x => usd(x))}</div>` : ''}</td><td class="r" style="color:${col(p.mine.totalPct)}">${p.mine.totalPct == null ? '–' : pc(p.mine.totalPct)}</td><td class="r">${p.apy7 == null ? '–' : pc(p.apy7, 1)}</td></tr>`;
  const own = (p: any) => `<tr onclick="window.vt.open('${p.id}')" style="cursor:pointer"><td><b>${esc(p.name)}</b></td><td>${esc(p.asset)}</td><td class="r">${fmt(p.assets, 4)}</td><td class="r">${p.depositors}</td><td class="r">${fmt(p.totals.fees, 4)}</td></tr>`;
  return `${sum}<div class="card c12"><div class="k">Where my money is</div><table style="width:100%"><thead><tr><th>Vault</th><th class="r">Shares</th><th class="r">Worth</th><th class="r">P&L</th><th class="r">P&L %</th><th class="r">APY</th></tr></thead><tbody>${P.map(row).join('') || '<tr><td colspan="6" class="mut">You have no shares in any vault yet. Pick one on the Vaults tab.</td></tr>'}</tbody></table></div>
  <div class="card c12"><div class="k">Vaults I created</div><table style="width:100%"><thead><tr><th>Vault</th><th>Token</th><th class="r">Deposited</th><th class="r">Depositors</th><th class="r">Fees earned</th></tr></thead><tbody>${O.map(own).join('') || '<tr><td colspan="5" class="mut">You have not created a vault.</td></tr>'}</tbody></table></div>`;
}
function createHtml(): string {
  const fee = LIST ? LIST.createFee : 10, gen = LIST && LIST.genesisClassic;
  return `<div class="card c12"><div class="k">Create a vault for any token</div><div class="mut" style="font-size:.85rem;margin:.3rem 0 .6rem">You become the owner and can earn a cut of the yield that gets added. Creating one costs ${fee} LUMA, paid to the Genesis wallet. The vault gets its own wallet and a share token automatically.</div>
  <div class="row" style="gap:.6rem;flex-wrap:wrap;align-items:end"><label>Vault name<br><input id="vt_name" value="${esc(F.name)}" oninput="window.vt.set('name',this.value)" placeholder="e.g. Gold Saver" style="width:12rem"></label><label>Token code<br><input id="vt_cur" value="${esc(F.cur)}" oninput="window.vt.set('cur',this.value)" placeholder="LUMA or GOLD" style="width:9rem"></label><label>Token issuer (blank for LUMA)<br><input id="vt_iss" value="${esc(F.iss)}" oninput="window.vt.set('iss',this.value)" placeholder="issuer address" style="width:17rem"></label><label>Owner cut of yield %<br><input id="vt_fee" value="${esc(F.fee)}" oninput="window.vt.set('fee',this.value)" style="width:6rem"></label><button class="pri" onclick="window.vt.create()" ${gen ? '' : 'disabled'}>Pay ${fee} LUMA and create</button></div>
  ${gen ? '' : '<div class="mut" style="margin-top:.5rem;font-size:.82rem">Waiting for the operator to publish its address.</div>'}<div class="mut" style="font-size:.78rem;margin-top:.6rem">Tip: pick a token from your wallet list for the issuer; Starsky fills it for you when you type its code and it is in your wallet.</div></div>`;
}
async function natLoad() { try { const r: any = await ctx.req('feature', { feature: 'SingleAssetVault' }); const o: any = r && r.features ? Object.values(r.features)[0] : null; NAT = o ? { known: true, enabled: !!o.enabled, supported: !!o.supported, vetoed: !!o.vetoed } : { known: false }; } catch (e: any) { NAT = { known: false, err: String(e.message || e) }; } paint(); }
function nativeHtml(): string {
  const n = NAT; const st = !n ? 'Checking…' : !n.known ? 'This node does not know the SingleAssetVault amendment yet (it needs a newer node build).' : n.enabled ? 'Enabled on this network.' : 'Known to the network but not enabled yet. Validators have to vote it in; the control panel has an Enable button on the Features page.';
  const on = !!(n && n.enabled);
  return `<div class="card c12"><div class="k">Native XRPL vaults</div><div style="margin-top:.3rem"><span class="tag ${on ? 'ok' : ''}">${on ? 'active' : 'not active'}</span> ${esc(st)}</div><div class="mut" style="font-size:.82rem;margin-top:.5rem">Native vaults live in the ledger itself, with no operator in the middle: one token per vault, share tokens issued by the ledger, optional private access. They work only when the amendment is on. Until then use the operator-run vaults on the Vaults tab.</div></div>
  <div class="card c12"><div class="k">Create or use a native vault</div><div class="row" style="gap:.5rem;flex-wrap:wrap;align-items:end;margin-top:.4rem"><label>Token code (blank = ${esc(ctx.native())})<br><input id="vt_nasset" value="${esc(F.nAsset)}" oninput="window.vt.set('nAsset',this.value)" style="width:9rem"></label><label>Token issuer<br><input id="vt_niss" value="${esc(F.iss)}" oninput="window.vt.set('iss',this.value)" style="width:16rem"></label><button class="pri" onclick="window.vt.nativeCreate()" ${on ? '' : 'disabled'}>Create native vault</button></div>
  <div class="row" style="gap:.5rem;flex-wrap:wrap;align-items:end;margin-top:.7rem"><label>Vault ID<br><input id="vt_nid" value="${esc(F.nVault)}" oninput="window.vt.set('nVault',this.value)" style="width:24rem" class="mono"></label><label>Amount<br><input id="vt_namt" value="${esc(F.nAmt)}" oninput="window.vt.set('nAmt',this.value)" style="width:8rem"></label><button onclick="window.vt.nativeMove('VaultDeposit')" ${on ? '' : 'disabled'}>Deposit</button><button onclick="window.vt.nativeMove('VaultWithdraw')" ${on ? '' : 'disabled'}>Withdraw</button></div></div>`;
}
function paint() {
  const root = document.getElementById('vt_root'); if (!root) return; const tabs = document.getElementById('vt_tabs'), body = document.getElementById('vt_body'); if (!tabs || !body) return;
  tabs.innerHTML = TABS.map(([k, l]) => `<button class="sm ${VIEW === k ? 'pri' : ''}" onclick="window.vt.view('${k}')">${l}</button>`).join('') + '<span class="grow"></span><button class="sm" onclick="window.vt.load(true)">Refresh</button>';
  const a = document.activeElement as HTMLElement | null; if (a && /^vt_/.test(a.id) && a.tagName === 'INPUT' && a.id !== 'vt_q') return;   // never repaint under someone typing
  const inner = banner() + (VIEW === 'create' || VIEW === 'native' ? '' : walletStrip(VIEW === 'detail' ? vOf(SEL) : undefined)) + (VIEW === 'explore' ? exploreHtml() : VIEW === 'detail' ? detailHtml() : VIEW === 'mine' ? mineHtml() : VIEW === 'create' ? createHtml() : nativeHtml());
  if (body.dataset.sig !== String(inner.length) + inner.slice(0, 60) + inner.slice(-60)) { body.dataset.sig = String(inner.length) + inner.slice(0, 60) + inner.slice(-60); body.innerHTML = inner; }
}
export function shell() { return `<div id="vt_root" style="width:100%"><div class="row" style="gap:.4rem;margin-bottom:.7rem;flex-wrap:wrap" id="vt_tabs"></div><div id="vt_body" class="grid" style="width:100%"><div class="card c12 mut">Loading…</div></div></div>`; }
export function mount() { clearInterval(timer); void load(true); timer = setInterval(() => { if (!document.getElementById('vt_root')) { clearInterval(timer); return; } if (!document.hidden) void load(); }, 15000); }
export function unmount() { clearInterval(timer); }


/* ---------- LockSafe-style extras: wallet strip, projections, a review step before anything is sent ---------- */
const lumaPx = (): number | null => { try { const v: any = (LIST && (LIST.vaults || []).find((x: any) => x.native && x.assetUsd)); return v ? v.assetUsd : null; } catch { return null; } };
const freeOf = (v: any): number => { if (!BAL) return 0; if (v.native) return Math.max(0, BAL.luma - 2.5); const l = BAL.lines.find((x: any) => (x.currency === v.assetCurrency) && (x.account === v.assetIssuerClassic)); return l ? Math.max(0, +l.balance) : 0; };
function walletStrip(v?: any): string {
  if (!ctx.account() || !BAL) return '';
  const P: any[] = (MINE && MINE.positions) || [], inVaults = P.reduce((s: number, p: any) => s + (p.mine.valueUsd || 0), 0), px = lumaPx();
  const cell = (k: string, val: string, sub: string) => `<div style="flex:1 1 9.5rem;min-width:0;padding:.55rem .8rem;border-radius:12px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08)"><div class="mut" style="font-size:.72rem">${k}</div><div style="font-size:1.15rem;font-weight:800;font-variant-numeric:tabular-nums">${val}</div><div class="mut" style="font-size:.74rem">${sub}</div></div>`;
  return `<div class="card c12" style="padding:.7rem;display:flex;gap:.6rem;flex-wrap:wrap;background:linear-gradient(135deg,rgba(61,220,132,.08),rgba(122,167,255,.06))">${cell('Your ' + esc(ctx.native()), fmt(BAL.luma, 4), px ? '≈ ' + usd(BAL.luma * px) : 'free to use: ' + fmt(Math.max(0, BAL.luma - 2.5), 4))}${cell('In vaults', P.length ? usd(inVaults) : '–', P.length + ' vault' + (P.length === 1 ? '' : 's'))}${v ? cell('Free ' + esc(v.asset), fmt(freeOf(v), 6), v.assetUsd ? '≈ ' + usd(freeOf(v) * v.assetUsd) + ' to deposit' : 'ready to deposit') : ''}${v ? cell('Your shares', MINE ? fmt(((MINE.positions || []).find((p: any) => p.id === v.id) || { mine: { shares: 0 } }).mine.shares, 4) : '–', esc(v.shareName)) : ''}</div>`;
}
/** what the same deposit would grow to, over time, at the vault's recent yield; a plain projection, not a promise */
function projection(v: any): string {
  const apy = v.apy7 ?? v.apy30; const amt = Number(F.amt) || Math.max(1, Math.min(freeOf(v), 1000)) || 100;
  if (apy == null) return `<div class="card c12"><div class="k">What could it earn?</div><div class="mut" style="margin-top:.3rem;font-size:.86rem">This vault has not paid yield for long enough to project. Check back after a few yield payments.</div></div>`;
  const g = (yrs: number) => amt * Math.pow(1 + apy / 100, yrs), rows: [string, number][] = [['1 day', 1 / 365], ['1 week', 7 / 365], ['1 month', 1 / 12], ['3 months', 0.25], ['1 year', 1], ['3 years', 3], ['5 years', 5]];
  const mx = Math.max(...rows.map(([, y]) => g(y) - amt), 1e-9);
  return `<div class="card c12"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:.4rem"><div class="k">What could it earn?</div><span class="mut" style="font-size:.78rem">at ${pc(apy, 1)} a year, the recent pace · based on ${fmt(amt, 4)} ${esc(v.asset)}</span></div>
  <div class="row" style="gap:.5rem;flex-wrap:wrap;align-items:center;margin:.5rem 0"><span class="mut" style="font-size:.8rem">Try an amount</span>${[10, 100, 1000, 10000].map(n => `<button class="sm" onclick="window.vt.try(${n})">${fmt(n, 0)}</button>`).join('')}${freeOf(v) > 0 ? `<button class="sm" onclick="window.vt.try(${freeOf(v)})">All I have</button>` : ''}</div>
  <div style="overflow-x:auto"><table style="width:100%;font-size:.86rem"><thead><tr><th>After</th><th class="r">Earned</th><th class="r">Total</th>${v.assetUsd ? '<th class="r">Worth</th>' : ''}<th style="width:35%"></th></tr></thead><tbody>${rows.map(([l, y]) => { const e = g(y) - amt; return `<tr><td>${l}</td><td class="r" style="color:${GREEN}">+${fmt(e, e < 1 ? 6 : 4)}</td><td class="r">${fmt(g(y), 4)}</td>${v.assetUsd ? `<td class="r">${usd(g(y) * v.assetUsd)}</td>` : ''}<td><div style="height:7px;border-radius:5px;background:rgba(255,255,255,.08)"><div style="height:100%;width:${Math.max(2, (e / mx) * 100)}%;border-radius:5px;background:linear-gradient(90deg,${GREEN},#7aa7ff)"></div></div></td></tr>`; }).join('')}</tbody></table></div>
  <div class="mut" style="font-size:.76rem;margin-top:.4rem">Yield here is added by the vault owner, so past pace is not a guarantee. Earnings compound because they raise the share price.</div></div>`;
}
function chips(v: any, mine: number): string {
  const a = freeOf(v), s = mine, b = (l: string, f: () => void, n: string) => `<button class="sm" onclick="${n}">${l}</button>`;
  void b; return `<div class="card c12" style="padding:.6rem"><div class="row" style="gap:.3rem;flex-wrap:wrap"><span class="mut" style="font-size:.78rem;align-self:center">Deposit</span>${[25, 50, 75, 100].map(p => `<button class="sm" onclick="window.vt.pct('dep',${p})" ${a > 0 ? '' : 'disabled'}>${p === 100 ? 'Max' : p + '%'}</button>`).join('')}<span class="mut" style="font-size:.78rem;align-self:center;margin-left:.6rem">Withdraw</span>${[25, 50, 75, 100].map(p => `<button class="sm" onclick="window.vt.pct('wd',${p})" ${s > 0 ? '' : 'disabled'}>${p === 100 ? 'All' : p + '%'}</button>`).join('')}</div></div>`;
}
let RV: ((ok: boolean) => void) | null = null;
export function rv(ok: boolean) { ctx.closeModal(); if (RV) { const f = RV; RV = null; f(ok); } }
/** one clear look at what a payment does before it is signed: Action, Cost, After */
function review(title: string, rows: [string, string, string][], warn: string[] = []): Promise<boolean> {
  return new Promise(res => { RV = res; const secs = ['Action', 'Cost', 'After'].map(sc => { const r = rows.filter(x => x[0] === sc); return r.length ? `<div class="k" style="margin-top:.7rem">${sc}</div><table style="width:100%;font-size:.88rem">${r.map(x => `<tr><td class="mut">${esc(x[1])}</td><td class="r"><b>${esc(x[2])}</b></td></tr>`).join('')}</table>` : ''; }).join('');
    ctx.modal(`<h2 style="margin:0">${esc(title)}</h2>${secs}${warn.map(w => `<div style="margin-top:.7rem;padding:.5rem .7rem;border-radius:10px;border:1px solid ${AMB};font-size:.82rem">${esc(w)}</div>`).join('')}<div class="row" style="gap:.5rem;margin-top:1rem"><button class="pri" onclick="window.vt.rv(true)">Confirm and sign</button><button class="ghost" onclick="window.vt.rv(false)">Cancel</button></div>`); });
}
export function tryAmt(n: number) { F.amt = String(n); paint(); }
export function pct(kind: string, p: number) {
  const v = vOf(SEL); if (!v) return; if (kind === 'dep') F.amt = String(Math.floor(freeOf(v) * (p / 100) * 1e6) / 1e6);
  else { const m = DET && DET.mine; if (m) F.amt = String(Math.floor(m.shares * p / 100 * 1e6) / 1e6); }
  const e = $('vt_amt'); if (e) e.value = F.amt; paint();
}

// ---------- actions ----------
const vOf = (id: string): any => (LIST && (LIST.vaults || []).find((v: any) => v.id === id)) || (DET && DET.vault && DET.vault.id === id ? DET.vault : null);
const num = (s: string) => { const n = Number(s); if (!(n > 0) || !isFinite(n)) throw new Error('Enter an amount above 0'); return Math.floor(n * 1e6) / 1e6; };
const fin = (r: { ok: boolean; msg?: string }, m: string) => { MSG = r.ok ? m : ''; ctx.toast(r.ok ? m : r.msg || 'Failed', !r.ok); paint(); setTimeout(() => void load(true), 5000); setTimeout(() => void load(true), 12000); };
async function hasTrust(addr: string, v: any): Promise<boolean> { const r = await ctx.req('account_lines', { account: addr, peer: v.addressClassic }).catch(() => ({ lines: [] })); return (r.lines || []).some((l: any) => l.currency === v.shareCurrency); }
async function deposit(id: string) {
  try { const v = vOf(id), me = ctx.account(); if (!v || !me) throw new Error('Open a wallet first'); const a = num(F.amt);
    const first = !(await hasTrust(me, v)), free = freeOf(v), sh = v.pps > 0 ? a / v.pps : 0, mine = ((MINE && MINE.positions) || []).find((p: any) => p.id === v.id), mv = mine ? mine.mine.value : 0;
    if (a > free + 1e-9) throw new Error(`You have ${fmt(free, 6)} ${v.asset} free to deposit.`);
    if (!(await review('Deposit into ' + v.name, [['Action', 'Vault', v.name], ['Action', 'Deposit', fmt(a, 6) + ' ' + v.asset + (v.assetUsd ? ' (' + usd(a * v.assetUsd) + ')' : '')], ['Action', 'Share price now', fmt(v.pps, 6)], ['Action', 'Shares you receive', '≈ ' + fmt(sh, 6) + ' ' + v.shareName], ['Cost', 'Network fee', 'about 0.00001 ' + ctx.native()], ...(first ? [['Cost', 'First deposit: share token line', '0.2 ' + ctx.native() + ' reserve, not spent'] as [string, string, string]] : []), ['After', 'Free ' + v.asset, fmt(free, 6) + ' → ' + fmt(Math.max(0, free - a), 6)], ['After', 'Your share of the vault', fmt(((mv + a) / ((v.assets || 0) + a || 1)) * 100, 2) + '%'], ['After', 'Vault total', fmt((v.assets || 0) + a, 4) + ' ' + v.asset]], ['Deposits go to the vault owner’s service, not a smart contract. You withdraw by handing the shares back.']))) return;
    if (first) { const t = await ctx.submit({ TransactionType: 'TrustSet', Account: me, LimitAmount: { currency: v.shareCurrency, issuer: v.addressClassic, value: '999999999999999' } }); if (!t.ok) return fin(t, ''); ctx.toast('Share token trusted. Sending your deposit…'); await new Promise(r => setTimeout(r, 4500)); }
    const Amount: any = v.native ? String(Math.round(a * 1e6)) : { currency: v.assetCurrency, issuer: v.assetIssuerClassic, value: String(a) };
    fin(await ctx.submit({ TransactionType: 'Payment', Account: me, Destination: v.addressClassic, Amount }), `Deposit of ${a} ${v.asset} sent. Your shares arrive in a few seconds.`); }
  catch (e: any) { ctx.toast(e.message || String(e), true); }
}
async function withdraw(id: string) { try { const v = vOf(id), me = ctx.account(); if (!v || !me) throw new Error('Open a wallet first'); const a = num(F.amt), mine = ((DET && DET.mine) || ((MINE && MINE.positions) || []).find((p: any) => p.id === v.id)?.mine || null), have = mine ? mine.shares : 0;
    if (have && a > have + 1e-9) throw new Error(`You hold ${fmt(have, 6)} shares.`);
    if (!(await review('Withdraw from ' + v.name, [['Action', 'Vault', v.name], ['Action', 'Shares you hand back', fmt(a, 6) + ' ' + v.shareName], ['Action', 'Share price now', fmt(v.pps, 6)], ['Action', 'You receive', '≈ ' + fmt(a * v.pps, 6) + ' ' + v.asset + (v.assetUsd ? ' (' + usd(a * v.pps * v.assetUsd) + ')' : '')], ['Cost', 'Network fee', 'about 0.00001 ' + ctx.native()], ['After', 'Shares left', fmt(Math.max(0, have - a), 6)], ['After', 'Free ' + v.asset, fmt(freeOf(v), 6) + ' → ≈ ' + fmt(freeOf(v) + a * v.pps, 6)]], ['The payout is sent by the vault service at the share price when it processes your request, which can differ slightly from this estimate.']))) return;
    fin(await ctx.submit({ TransactionType: 'Payment', Account: me, Destination: v.addressClassic, Amount: { currency: v.shareCurrency, issuer: v.addressClassic, value: String(a) } }), `Withdrawal of ${a} shares sent. The ${v.asset} arrives in a few seconds.`); } catch (e: any) { ctx.toast(e.message || String(e), true); } }
async function addYield(id: string) { try { const v = vOf(id), me = ctx.account(); if (!v || !me) throw new Error('Open a wallet first'); const a = num(F.amt); const Amount: any = v.native ? String(Math.round(a * 1e6)) : { currency: v.assetCurrency, issuer: v.assetIssuerClassic, value: String(a) };
  const tsh = v.pps > 0 ? (v.assets || 0) / v.pps : 0, fee = (v.ownerFeePct || 0) / 100, net = a * (1 - fee), npps = tsh > 0 ? ((v.assets || 0) + net) / tsh : v.pps;
  if (a > freeOf(v) + 1e-9) throw new Error(`You have ${fmt(freeOf(v), 6)} ${v.asset} free.`);
  if (!(await review('Add yield to ' + v.name, [['Action', 'Vault', v.name], ['Action', 'Yield added', fmt(a, 6) + ' ' + v.asset + (v.assetUsd ? ' (' + usd(a * v.assetUsd) + ')' : '')], ['Cost', 'Owner keeps', fmt(a * fee, 6) + ' ' + v.asset + ' (' + fmt(v.ownerFeePct || 0, 1) + '%)'], ['Cost', 'Network fee', 'about 0.00001 ' + ctx.native()], ['After', 'Share price', fmt(v.pps, 6) + ' → ' + fmt(npps, 6)], ['After', 'Raise for every holder', '+' + fmt(v.pps > 0 ? (npps / v.pps - 1) * 100 : 0, 4) + '%']], ['Yield cannot be taken back. It goes to the people holding shares.']))) return;
  fin(await ctx.submit({ TransactionType: 'Payment', Account: me, Destination: v.addressClassic, Amount, Memos: [{ Memo: { MemoType: hexOf('luma-vault-yield'), MemoData: hexOf('{}') } }] }), `${a} ${v.asset} added as yield.`); } catch (e: any) { ctx.toast(e.message || String(e), true); } }
function maxShares(n: number) { F.amt = String(Math.floor(n * 1e6) / 1e6); const e = $('vt_amt'); if (e) e.value = F.amt; }
async function create() {
  try { const me = ctx.account(); if (!me || !LIST || !LIST.genesisClassic) throw new Error('Open a wallet and wait for the operator'); const name = F.name.trim(); if (!name) throw new Error('Give the vault a name');
    const cur = F.cur.trim(), native = !cur || cur.toUpperCase() === ctx.native(); let iss = F.iss.trim(); if (!native && !iss) { const l = await ctx.req('account_lines', { account: me }).catch(() => ({ lines: [] })); const m = (l.lines || []).find((x: any) => x.currency === cur || hexName(x.currency) === cur); if (m) { iss = m.account; F.iss = iss; } }
    if (!native && !iss) throw new Error('Enter the token issuer, or hold the token so Starsky can find it');
    const fee = Math.round((Number(F.fee) || 0) * 100); if (fee < 0 || fee > 2000) throw new Error('Owner cut must be 0% to 20%');
    const body = JSON.stringify({ n: name, c: native ? 'LUMA' : cur, i: native ? '' : ctx.toClassic(iss), f: fee });
    if (!(await review('Create vault “' + name + '”', [['Action', 'Vault name', name], ['Action', 'Token', native ? ctx.native() : cur], ['Action', 'Your cut of yield', fmt(fee / 100, 2) + '%'], ['Cost', 'Creation fee', fmt(LIST.createFee, 4) + ' ' + ctx.native() + ' (paid to the operator)'], ['Cost', 'Network fee', 'about 0.00001 ' + ctx.native()], ['After', 'Your ' + ctx.native(), BAL ? fmt(BAL.luma, 4) + ' → ' + fmt(Math.max(0, BAL.luma - LIST.createFee), 4) : '–']], ['The creation fee is not refunded. The vault appears in a few seconds.']))) return;
    fin(await ctx.submit({ TransactionType: 'Payment', Account: me, Destination: LIST.genesisClassic, Amount: String(Math.round(LIST.createFee * 1e6)), Memos: [{ Memo: { MemoType: hexOf('luma-vault-create'), MemoData: hexOf(body) } }] }), `Vault "${name}" requested. It appears in the list in about a minute.`); }
  catch (e: any) { ctx.toast(e.message || String(e), true); }
}
const hexName = (c: string) => { if (!c || c.length !== 40) return c; const b = (c.match(/../g) || []).map(h => parseInt(h, 16)); while (b.length && b[b.length - 1] === 0) b.pop(); return String.fromCharCode(...b); };
const asset = (cur: string, iss: string) => (!cur || cur.toUpperCase() === ctx.native() ? { currency: ctx.native() } : { currency: /^[A-Za-z0-9]{3}$/.test(cur) ? cur : hexOf(cur).padEnd(40, '0'), issuer: ctx.toClassic(iss) });
async function nativeCreate() { try { const me = ctx.account(); if (!me) throw new Error('Open a wallet first'); fin(await ctx.submit({ TransactionType: 'VaultCreate', Account: me, Asset: asset(F.nAsset, F.iss), Flags: 0 }), 'Native vault created. Find its ID in the transaction result.'); } catch (e: any) { ctx.toast(e.message || String(e), true); } }
async function nativeMove(t: string) { try { const me = ctx.account(); if (!me) throw new Error('Open a wallet first'); if (!/^[0-9A-Fa-f]{64}$/.test(F.nVault)) throw new Error('Paste the 64-character vault ID'); const a = num(F.nAmt); const Amount: any = !F.nAsset || F.nAsset.toUpperCase() === ctx.native() ? String(Math.round(a * 1e6)) : { ...asset(F.nAsset, F.iss), value: String(a) }; fin(await ctx.submit({ TransactionType: t, Account: me, VaultID: F.nVault.toUpperCase(), Amount }), t + ' sent.'); } catch (e: any) { ctx.toast(e.message || String(e), true); } }
export const api = { rv, try: tryAmt, pct, view, open, set, load, paint, hov, setRange, setMetric, deposit, withdraw, addYield, maxShares, create, nativeCreate, nativeMove };
