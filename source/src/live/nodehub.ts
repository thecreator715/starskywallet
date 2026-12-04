// Node center: run a free light node on any phone or browser, set up a free partial node, watch every node live, and read deep network analytics.
//  - LIGHT node (free, this device): follows the network and checks every ledger header (its hash is recomputed here and must link to the one before). No install, no account. It earns a small capped LUMA reward for the time it really verifies, collected with a wallet signature.
//  - PARTIAL node (free): the real node software in Docker on a laptop, Raspberry Pi or server; its status reporter lets any phone watch it without open ports.
//  - VALIDATOR node ($10,000): the operator-approved node that also votes in consensus (every node type earns rewards) (the request flow lives in runnode.ts).
import { LAND_DOTS, COAST } from './landdata.ts';
import { ctx } from './ctx.ts';
import * as RunNode from './runnode.ts';
import { esc } from './util.ts';
import * as LKS from './lkstyle.ts';
import { sign } from 'ripple-keypairs';
import * as xrpl from 'xrpl';
import * as NS from './nodescore.ts';
import { featOn } from './features.ts';
import * as DP from './dexpro.ts';

const $ = (id: string) => document.getElementById(id) as any;
const fm = (n: any, d = 0) => (n == null || !isFinite(Number(n)) ? '–' : Number(n).toLocaleString('en-US', { maximumFractionDigits: d }));
const short = (a: string, h = 6, t = 4) => (a && a.length > h + t + 1 ? a.slice(0, h) + '…' + a.slice(-t) : a || '');
const ls = (k: string, d: any) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch { return d; } };
const sv = (k: string, v: any) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } };
const H = { 'ngrok-skip-browser-warning': '1' };
const EPOCH = 946684800;

// ───────────────────────── the light-node engine ─────────────────────────
interface Led { seq: number; hash: string; close: number; ntx: number; ok: boolean; at: number; fee: number }
interface Tx { type: string; from: string; to: string; amt: string; res: string; seq: number }
interface LS { on: boolean; id: string; name: string; kind: string; first: number; verified: number; bad: number; keepAwake: boolean; txv?: number; txbad?: number }
const LK = 'starsky.light.v1';
const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(8))).map(b => b.toString(16).padStart(2, '0')).join('');
const kindOf = () => { const u = navigator.userAgent; return /iPad|Tablet/i.test(u) ? 'tablet' : /iPhone|Android|Mobile/i.test(u) ? 'phone' : 'desktop'; };
const L: LS = Object.assign({ on: false, id: '', name: '', kind: kindOf(), first: 0, verified: 0, bad: 0, keepAwake: true }, ls(LK, {}));
if (!L.id) { L.id = rid(); L.first = Date.now(); }
const saveL = () => sv(LK, L);

const E = { txMode: 'unknown' as 'unknown' | 'yes' | 'no', txMiss: 0, ring: [] as Led[], feed: [] as Tx[], types: new Map<string, number>(), last: 0, prevHash: '', lat: null as number | null, latHist: [] as number[], errs: 0, lastErr: '', ok: 0, tot: 0, since: 0, hashMode: 'unknown' as 'unknown' | 'yes' | 'no', sessionVerified: 0, sessionProofs: 0, sessionBad: 0, running: false, topAcc: new Map<string, number>(), mixByLed: new Map<number, Map<string, number>>(), failed: 0, okTx: 0, wake: null as any, wakeOn: false };
const TABS = [
  ['over', 'Overview', '<rect x="3" y="3" width="7" height="9" rx="2"/><rect x="14" y="3" width="7" height="5" rx="2"/><rect x="14" y="12" width="7" height="9" rx="2"/><rect x="3" y="16" width="7" height="5" rx="2"/>', 'status and rewards'],
  ['net', 'Network', '<circle cx="12" cy="12" r="2.5"/><circle cx="5" cy="6" r="2"/><circle cx="19" cy="6" r="2"/><circle cx="5" cy="18" r="2"/><circle cx="19" cy="18" r="2"/><path d="M7 7l3 3M17 7l-3 3M7 17l3-3M17 17l-3-3"/>', 'every live node'],
  ['light', 'Light node', '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z"/>', 'run it here'],
  ['mine', 'My nodes', '<rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/><path d="M7 7h.01M7 17h.01"/>', 'your fleet'],
  ['run', 'Setup', '<path d="M4 17l6-6-6-6M12 19h8"/>', 'partial or validator'],
  ['led', 'Ledger', '<path d="M3 12h4l3-8 4 16 3-8h4"/>', 'mainnet moving, live'],
  ['ctl', 'Control', '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>', 'guard and settings'],
  ['ana', 'Analytics', '<path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/>', 'trends and uptime'],
] as const;
let timer: any = 0, beatT = 0, tickT = 0, mounted = false, tab: 'over' | 'net' | 'light' | 'mine' | 'run' | 'ana' | 'led' | 'ctl' = 'over', NETINFO: any = null, OVER: any = null, overAt = 0, lastRenderSeq = -1;
const which = (): 'main' | 'test' => (ctx.netKey() === 'test' ? 'test' : 'main');
const pbase = () => RunNode.panelBase(which());
const nodeIsOn = () => L.on;

const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const hexb = (h: string) => Array.from(String(h).match(/../g) || []).map(x => parseInt(x, 16));
async function headerHash(l: any): Promise<string | null> {
  try {
    if (!(crypto && (crypto as any).subtle)) return null;
    let tc = BigInt(l.total_coins); const t8: number[] = []; for (let i = 0; i < 8; i++) { t8.unshift(Number(tc & 255n)); tc >>= 8n; }
    const bytes = new Uint8Array([0x4c, 0x57, 0x52, 0x00, ...u32(Number(l.ledger_index)), ...t8, ...hexb(l.parent_hash), ...hexb(l.transaction_hash), ...hexb(l.account_hash), ...u32(Number(l.parent_close_time)), ...u32(Number(l.close_time)), Number(l.close_time_resolution) & 255, Number(l.close_flags) & 255]);
    const d = new Uint8Array(await (crypto as any).subtle.digest('SHA-512', bytes));
    return Array.from(d.slice(0, 32)).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  } catch { return null; }
}
const amtTxt = (a: any): string => (a == null ? '' : typeof a === 'string' ? fm(Number(a) / 1e6, 4) + ' LUMA' : fm(a.value, 4) + ' ' + (/^[0-9A-F]{40}$/i.test(a.currency || '') ? (() => { try { return decodeURIComponent(escape(String.fromCharCode(...hexb(a.currency).filter(x => x)))); } catch { return a.currency.slice(0, 6); } })() : a.currency));
let LASTL = 0, RPL = 0;
async function fetchLedger(index: number | 'validated'): Promise<any> {
  const r: any = await ctx.req('ledger', { ledger_index: index, transactions: true, expand: true });
  const l = r.ledger || r; if (!l || l.ledger_index == null) throw new Error('no ledger');
  if (!l.ledger_hash && r.ledger_hash) l.ledger_hash = r.ledger_hash; return l;
}
async function take(l: any) {
  const seq = Number(l.ledger_index), txs: any[] = (l.transactions || []).filter((t: any) => t && typeof t === 'object');
  if (E.ring.some(x => x.seq === seq)) return;
  let ok = true, hashed = false;
  if (E.prevHash && E.last && seq === E.last + 1 && l.parent_hash && String(l.parent_hash).toUpperCase() !== E.prevHash) ok = false;   // does not link to the ledger before it
  const calc = await headerHash(l);
  if (calc && l.ledger_hash) {
    const good = calc === String(l.ledger_hash).toUpperCase();
    if (E.hashMode === 'unknown') { if (good) E.hashMode = 'yes'; else if (E.ring.length >= 3) E.hashMode = 'no'; }
    if (E.hashMode === 'yes') { hashed = true; if (!good) ok = false; }
  }
  // transaction proof: rebuild the ledger's transaction tree from the transactions themselves and compare it with the hash in the header
  let txProof: 'ok' | 'bad' | 'na' = 'na';
  if (txs.length > 0 && txs.length <= 300 && l.transaction_hash) {
    try {
      const h = String((xrpl as any).hashes.hashTxTree(txs.map((t: any) => (t.metaData ? t : { ...t, metaData: t.meta })))).toUpperCase(), good = h === String(l.transaction_hash).toUpperCase();
      if (E.txMode === 'unknown') { if (good) E.txMode = 'yes'; else if (++E.txMiss >= 4) E.txMode = 'no'; }
      if (E.txMode === 'yes') { txProof = good ? 'ok' : 'bad'; if (!good) ok = false; }
    } catch { E.txMiss++; if (E.txMode === 'unknown' && E.txMiss >= 4) E.txMode = 'no'; }
  }
  const types = new Map<string, number>(); let fee = 0; E.mixByLed.set(seq, types); if (E.mixByLed.size > 120) E.mixByLed.delete(E.mixByLed.keys().next().value as number);
  for (const t of txs) {
    const ty = String(t.TransactionType || '?'); types.set(ty, (types.get(ty) || 0) + 1); fee += Number(t.Fee || 0) / 1e6;
    const res = String((t.metaData || t.meta || {}).TransactionResult || ''); if (res === 'tesSUCCESS') E.okTx++; else if (res) E.failed++;
    if (ty === 'Payment' && typeof t.Amount === 'string' && res === 'tesSUCCESS') { const v = Number(t.Amount) / 1e6; X.vol += v; X.payN++; if (v > X.big) X.big = v; }
    E.types.set(ty, (E.types.get(ty) || 0) + 1); if (t.Account) E.topAcc.set(t.Account, (E.topAcc.get(t.Account) || 0) + 1);
    E.feed.unshift({ type: ty, from: String(t.Account || ''), to: String(t.Destination || ''), amt: amtTxt(t.Amount), res, seq });
  }
  if (E.feed.length > 60) E.feed.length = 60; if (E.topAcc.size > 600) { const k = [...E.topAcc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 200); E.topAcc = new Map(k); }
  E.ring.push({ seq, hash: String(l.ledger_hash || '').toUpperCase(), close: Number(l.close_time) + EPOCH, ntx: txs.length, ok, at: Date.now(), fee });
  if (E.ring.length > 400) E.ring.shift();
  E.last = seq; E.prevHash = String(l.ledger_hash || '').toUpperCase();
  if (L.on) { if (ok) { L.verified++; E.sessionVerified++; } else { L.bad++; E.sessionBad++; } if (txProof === 'ok') { L.txv = (L.txv || 0) + 1; E.sessionProofs++; } else if (txProof === 'bad') L.txbad = (L.txbad || 0) + 1; }
  void hashed;
}
async function step() {
  const t0 = Date.now(); E.tot++;
  try {
    const top = await fetchLedger('validated'), seq = Number(top.ledger_index);
    E.lat = Date.now() - t0; E.latHist.push(E.lat); if (E.latHist.length > 120) E.latHist.shift(); E.ok++; E.errs = 0; E.lastErr = '';
    if (!E.last) { for (let s = Math.max(1, seq - 29); s < seq; s++) { try { await take(await fetchLedger(s)); } catch { /* skip a ledger we could not read */ } } }
    else if (seq > E.last + 1) { for (let s = Math.max(E.last + 1, seq - 40); s < seq; s++) { try { await take(await fetchLedger(s)); } catch { /* gap */ } } }
    await take(top);
  } catch (e: any) { E.errs++; E.lastErr = String(e?.message || e); E.latHist.push(0); if (E.latHist.length > 120) E.latHist.shift(); }
}
function sched() {
  clearTimeout(timer); if (!E.running) return;
  const d = document.hidden ? 9000 : E.errs ? Math.min(15000, 2000 * (E.errs + 1)) : GS.poll;
  timer = setTimeout(async () => { await step(); if (mounted) paintLive(); sched(); }, d);
}
async function beat() {
  if (!L.on) return;
  if (GS.guard && weird().length) { gEvent('Paused reports to the panel: ' + weird()[0]); return; }   // never report numbers from a network that looks wrong
  try { await fetch(pbase() + '/api/public/nodes/beat', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ id: L.id, name: L.name || (L.kind === 'phone' ? 'Phone' : 'Light node'), kind: L.kind, seq: E.last, lat: E.lat ?? 0, led: L.verified, bad: L.bad, ntx: E.okTx + E.failed, addr: acct(), txv: L.txv || 0, txbad: L.txbad || 0, region: regionCode(), att: E.ring.filter(x => x.ok && x.hash).slice(-4).map(x => [x.seq, x.hash]) }) }); void loadLR(); } catch { /* the panel may be unreachable for a moment */ }
}
async function wake() {
  try { if (!L.on || !L.keepAwake || document.hidden || !(navigator as any).wakeLock) return; if (E.wake) return; E.wake = await (navigator as any).wakeLock.request('screen'); E.wakeOn = true; E.wake.addEventListener('release', () => { E.wake = null; E.wakeOn = false; }); } catch { E.wake = null; E.wakeOn = false; }
}
function engineStart() {
  if (E.running) return; E.running = true; E.since = Date.now();
  void step().then(() => { if (mounted) paintLive(); sched(); });
  clearInterval(beatT); beatT = setInterval(() => { void beat(); }, 20000) as any; void beat();
}
function engineStop() { E.running = false; clearTimeout(timer); clearInterval(beatT); try { E.wake && E.wake.release(); } catch { /* already released */ } E.wake = null; E.wakeOn = false; }
document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (E.running) { clearTimeout(timer); void step().then(() => { if (mounted) paintLive(); sched(); }); } void wake(); } });
// a light node that was on stays on: it starts again as soon as the wallet has loaded
setTimeout(() => { if (L.on) { try { engineStart(); void wake(); } catch { /* ctx not ready yet: the page will start it */ } } }, 6000);


// ───────────────────────── guard: smart safety for this device ─────────────────────────
const GK = 'starsky.nodes.guard';
const GS = Object.assign({ guard: true, poll: 2500, autoPause: true }, ls(GK, {})) as { guard: boolean; poll: number; autoPause: boolean };
const gsave = () => sv(GK, GS);
const GEV: { t: number; m: string }[] = [];
const gEvent = (m: string) => { if (GEV[0] && GEV[0].m === m && Date.now() - GEV[0].t < 60000) return; GEV.unshift({ t: Date.now(), m }); if (GEV.length > 40) GEV.length = 40; };
// things that look wrong: the node reports nothing and says why until the network looks normal again
function weird(): string[] {
  const w: string[] = [], r = E.ring.slice(-20);
  if (r.length >= 5 && r.filter(x => !x.ok).length >= 3) w.push('3 of the last 20 ledgers failed their checks');
  if (E.errs >= 5) w.push('the network has not answered ' + E.errs + ' times in a row');
  if (E.last && r.length) { const age = Math.floor(Date.now() / 1000) - r[r.length - 1].close; if (age > 90) w.push('no new ledger for ' + age + ' s'); }
  if (r.length >= 8) { const d: number[] = []; for (let i = 1; i < r.length; i++) { const x = r[i].close - r[i - 1].close; if (x > 0 && r[i].seq === r[i - 1].seq + 1) d.push(x); } if (d.length >= 5) { const a = d.reduce((p, q) => p + q, 0) / d.length; if (a > 15) w.push('ledgers are closing every ' + fm(a, 0) + ' s (normal is 3 to 5 s)'); } }
  const lt = E.latHist.filter(x => x > 0).slice(-10); if (lt.length >= 6 && lt.reduce((p, q) => p + q, 0) / lt.length > 6000) w.push('answers are taking over 6 s');
  return w;
}

// ───────────────────────── network facts ─────────────────────────
const regionCode = () => { try { const m = /[-_]([A-Za-z]{2})\b/.exec(navigator.language || ''); return m ? m[1].toUpperCase() : ''; } catch { return ''; } };
const BADGE: Record<string, string> = { bronze: '#cd7f32', silver: '#c0c8d4', gold: '#ffc83d' };
const badgeHtml = (b?: string, days?: number) => b ? `<span title="${days != null ? days + ' days online in a row' : ''}" style="display:inline-block;padding:.05rem .5rem;border-radius:999px;font-size:.7rem;font-weight:700;color:#06080f;background:${BADGE[b] || '#9aa3b2'}">${b[0].toUpperCase() + b.slice(1)}</span>` : '';
async function panel(path: string): Promise<any> {
  const r = await fetch(pbase() + path, { headers: H }); const j = await r.json().catch(() => ({})); if (!r.ok || j.error || j.ok === false) throw new Error(j.error || 'The control panel did not answer (' + r.status + ')'); return j;
}
async function loadOver() { try { OVER = await panel('/api/public/nodes'); } catch { /* keep the last numbers */ } try { if (!NETINFO) NETINFO = await panel('/api/public/network'); } catch { /* optional */ } overAt = Date.now(); }

// ───────────────────────── tiny SVG charts ─────────────────────────
const PAL = ['#9b5cff', '#4f7cff', '#00ff8c', '#ffb020', '#ff6bd6', '#22d3ee', '#ff453a', '#a3e635'];
function bars(vals: number[], o: { h?: number; color?: string; labels?: string[]; unit?: string } = {}): string {
  const h = o.h || 90, n = vals.length || 1, mx = Math.max(1, ...vals), w = 100, bw = w / Math.max(n, 1);
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" style="width:100%;height:${h}px;display:block"><defs><linearGradient id="nhg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${o.color || '#00ff8c'}"/><stop offset="1" stop-color="${o.color || '#00ff8c'}" stop-opacity=".25"/></linearGradient></defs>` +
    [0.25, 0.5, 0.75].map(f => `<line x1="0" x2="${w}" y1="${h * f}" y2="${h * f}" stroke="rgba(255,255,255,.06)" stroke-width=".3" vector-effect="non-scaling-stroke"/>`).join('') +
    vals.map((v, i) => { const bh = Math.max(v > 0 ? 1.5 : 0.6, (v / mx) * (h - 4)); return `<rect x="${(i * bw + bw * 0.12).toFixed(2)}" y="${(h - bh).toFixed(1)}" width="${(bw * 0.76).toFixed(2)}" height="${bh.toFixed(1)}" rx=".6" fill="${v > 0 ? 'url(#nhg)' : 'rgba(255,255,255,.1)'}" ${i === vals.length - 1 && v > 0 ? `style="filter:drop-shadow(0 0 4px ${o.color || '#00ff8c'})"` : ''}><title>${esc((o.labels && o.labels[i]) || '')} ${fm(v, 2)}${o.unit || ''}</title></rect>`; }).join('') + '</svg>';
}
function line(vals: (number | null)[], o: { h?: number; color?: string; fill?: boolean; min?: number; max?: number } = {}): string {
  const h = o.h || 90, w = 100, v = vals.filter(x => x != null) as number[]; if (v.length < 2) return `<div class="mut" style="height:${h}px;display:flex;align-items:center;justify-content:center;font-size:.8rem">Collecting data…</div>`;
  const lo = o.min ?? Math.min(...v), hi = o.max ?? Math.max(...v), sp = hi - lo || 1, c = o.color || '#9b5cff', n = vals.length;
  const pts = vals.map((x, i) => x == null ? null : [(i / (n - 1)) * w, h - 4 - ((x - lo) / sp) * (h - 10)] as [number, number]); const seg: string[] = []; let cur: string[] = [];
  for (const p of pts) { if (!p) { if (cur.length) seg.push(cur.join(' ')); cur = []; } else cur.push(p[0].toFixed(2) + ',' + p[1].toFixed(2)); } if (cur.length) seg.push(cur.join(' '));
  const id = 'nl' + Math.random().toString(36).slice(2, 7);
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" style="width:100%;height:${h}px;display:block"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c}" stop-opacity=".35"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></linearGradient></defs>` +
    [0.25, 0.5, 0.75].map(f => `<line x1="0" x2="${w}" y1="${h * f}" y2="${h * f}" stroke="rgba(255,255,255,.06)" stroke-width=".3" vector-effect="non-scaling-stroke"/>`).join('') +
    seg.map(s => `${o.fill !== false ? `<polygon points="${s.split(' ')[0].split(',')[0]},${h} ${s} ${s.split(' ').pop()!.split(',')[0]},${h}" fill="url(#${id})"/>` : ''}<polyline style="color:${c}" points="${s}" fill="none" stroke="${c}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`).join('') + '</svg>';
}
function donut(parts: [string, number][], size = 140): string {
  const tot = parts.reduce((t, p) => t + p[1], 0) || 1, r = 15.9155; let off = 25;
  return `<svg viewBox="0 0 42 42" width="${size}" height="${size}" style="flex:none"><circle cx="21" cy="21" r="${r}" fill="none" stroke="rgba(255,255,255,.07)" stroke-width="5"/>` +
    parts.map((p, i) => { const f = (p[1] / tot) * 100, s = `<circle cx="21" cy="21" r="${r}" fill="none" stroke="${PAL[i % PAL.length]}" stroke-width="5" stroke-dasharray="${f.toFixed(2)} ${(100 - f).toFixed(2)}" stroke-dashoffset="${off.toFixed(2)}"><title>${esc(p[0])}: ${fm(p[1])}</title></circle>`; off -= f; return s; }).join('') +
    `<text x="21" y="22.6" text-anchor="middle" fill="#f4f1ff" font-size="6" font-weight="700">${fm(tot)}</text></svg>`;
}
function ring(score: number, color: string, label: string, size = 150): string {
  const r = 15.9155, f = Math.max(0, Math.min(100, score));
  return `<svg viewBox="0 0 42 42" width="${size}" height="${size}" style="flex:none"><defs><linearGradient id="nhr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="#4f7cff"/></linearGradient></defs><circle cx="21" cy="21" r="${r}" fill="none" stroke="rgba(255,255,255,.08)" stroke-width="3"/><circle cx="21" cy="21" r="${r}" fill="none" stroke="url(#nhr)" stroke-width="3" stroke-linecap="round" stroke-dasharray="${f.toFixed(1)} ${(100 - f).toFixed(1)}" stroke-dashoffset="25" style="filter:drop-shadow(0 0 1.2px ${color});transition:stroke-dasharray .6s"/><text x="21" y="21.5" text-anchor="middle" fill="#f4f1ff" font-size="9" font-weight="800">${Math.round(f)}</text><text x="21" y="27" text-anchor="middle" fill="#9a92b8" font-size="3" letter-spacing=".3">${esc(label)}</text></svg>`;
}

// ───────────────────────── derived numbers ─────────────────────────
function stats() {
  const r = E.ring, last = r[r.length - 1], n = r.length, closes: number[] = [];
  for (let i = 1; i < n; i++) { const d = r[i].close - r[i - 1].close; if (d > 0 && d < 120 && r[i].seq === r[i - 1].seq + 1) closes.push(d); }
  const avgClose = closes.length ? closes.reduce((a, b) => a + b, 0) / closes.length : null, txs = r.reduce((t, x) => t + x.ntx, 0), span = n > 1 ? r[n - 1].close - r[0].close : 0;
  const age = last ? Math.max(0, Math.floor(Date.now() / 1000) - last.close) : null, tps = span > 0 ? txs / span : null;
  const lat = E.latHist.filter(x => x > 0), avgLat = lat.length ? lat.reduce((a, b) => a + b, 0) / lat.length : null;
  const fees = r.reduce((t, x) => t + x.fee, 0);
  let score = 0; const why: string[] = [];
  if (last && E.errs < 2) { score += 30; } else why.push('The network did not answer');
  if (age != null && age < 20) score += 25; else if (age != null && age < 60) { score += 12; why.push('Newest ledger is ' + age + ' s old'); } else why.push('No fresh ledger');
  if (E.sessionBad === 0 && E.ring.every(x => x.ok)) score += 25; else why.push('A ledger failed its check');
  if (avgLat != null && avgLat < 1500) score += 20; else if (avgLat != null && avgLat < 4000) { score += 10; why.push('Slow answers (' + Math.round(avgLat) + ' ms)'); } else if (avgLat != null) why.push('Very slow answers');
  return { last, avgClose, age, tps, txs, avgLat, fees, score, why, closes };
}
const typeLabel = (t: string) => t.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^NFToken/, 'NFT ').replace(/^AMM/, 'Pool ');
const uptimePct = () => (E.tot ? Math.round((E.ok / Math.max(1, E.tot)) * 1000) / 10 : null);
const dur = (s: number) => { s = Math.max(0, Math.floor(s)); const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60); return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : m ? `${m}m ${s % 60}s` : `${s}s`; };

// ───────────────────────── page ─────────────────────────
const CSS = `
#nh{--nbg:#05070b;--np:#0d121b;--np2:#141b27;--nl:#232d3d;--nb:#2f7bff;--nb2:#7fb0ff}
#nh .card,#nh .tile,#nh .nhtier{background:var(--np);border:1px solid var(--nl);border-radius:16px;box-shadow:none}
#nh .card:hover,#nh .tile:hover{border-color:rgba(47,123,255,.45)}
#nh .k{font-size:.68rem;letter-spacing:.09em;text-transform:uppercase;color:#8d9bb0;font-weight:700}
#nh .big2,#nh .mono,#nh .nhbig{font-family:'JetBrains Mono',ui-monospace,monospace;letter-spacing:-.02em}
#nh .nhbar{display:flex;gap:1.1rem;align-items:center;flex-wrap:wrap;padding:.8rem 1.1rem;border:1px solid var(--nl);border-radius:18px;background:linear-gradient(135deg,rgba(47,123,255,.10),transparent 60%),var(--np);margin-bottom:.9rem}
#nh .nhmini{width:64px;height:64px;flex:none}#nh .nhmini svg{width:64px;height:64px}
#nh .nhtitle{min-width:11rem}#nh .nhtitle .nhbig{font-size:1.35rem}
#nh .nhstats{display:flex;gap:1.3rem;flex-wrap:wrap;flex:1;min-width:14rem}
#nh .nhdev{display:flex;gap:.6rem;align-items:center;margin-left:auto}
#nh .nhkp{display:grid;grid-template-columns:1fr 1fr;gap:.6rem;grid-column:span 12;align-content:start}
@media(min-width:720px){#nh .nhg>.nhkp.s4{grid-column:span 4}}
#nh .nhkp .tile{padding:.7rem .8rem}#nh .nhkp .big2{font-size:1.15rem}
#nh .nhtabs{gap:.2rem;padding:.25rem;border:1px solid var(--nl);border-radius:14px;background:var(--np);width:fit-content;max-width:100%}
#nh .nhtabs button{border-radius:10px;border:0;background:transparent;padding:.45rem .95rem;font-weight:600}
#nh .nhtabs button.on{background:var(--nb);box-shadow:none;color:#fff}
#nh.dense .card,#nh.dense .tile{padding:.6rem .8rem}#nh.dense .nhg{gap:.55rem;margin-bottom:.55rem}#nh.dense .nhrow{padding:.25rem 0}
#nh .nhmb .nhchip{font-size:.74rem;padding:.2rem .6rem}
.nhkp4{display:grid;grid-template-columns:repeat(auto-fit,minmax(11rem,1fr));gap:.6rem}.nhrw{display:flex;gap:.8rem;align-items:center;flex-wrap:wrap;padding:.5rem .7rem;border:1px solid rgba(0,255,140,.25);border-radius:12px;background:rgba(0,255,140,.06)}.nhdiag{display:grid;grid-template-columns:1fr;gap:.3rem}.nhdiag div{padding:.45rem .7rem;border-radius:10px;font-size:.84rem;border:1px solid rgba(120,140,180,.18)}.nhdiag .ok b{color:#00ff8c}.nhdiag .bad{border-color:rgba(255,176,32,.5);background:rgba(255,176,32,.07)}.nhdiag .bad b{color:#ffb020}.nhheat{display:flex;flex-wrap:wrap;gap:3px;margin-top:.5rem}.nhheat i{width:11px;height:11px;border-radius:3px;background:#00ff8c;opacity:.85}.nhheat i.r{background:#ff453a}.nhbadge{display:flex;gap:.6rem;align-items:center;padding:.3rem 0;opacity:.5}.nhbadge.on{opacity:1}.nhbadge.on span{color:#ffb020}.nhbadge span{font-size:1.2rem}.nhmapc{padding:.9rem 1rem}.nhmap{width:100%;display:block;border-radius:14px;background:radial-gradient(ellipse at center,rgba(79,124,255,.10),rgba(0,0,0,0) 70%);touch-action:manipulation}
.nhmapw{display:grid;grid-template-columns:minmax(0,1fr) 20rem;gap:1rem;align-items:stretch}.nhside{display:flex;flex-direction:column;gap:.7rem;min-width:0}.nhside .nhsk{display:grid;grid-template-columns:1fr 1fr;gap:.5rem}.nhside .nhsk div{padding:.55rem .7rem;border:1px solid rgba(120,140,180,.2);border-radius:12px;background:rgba(255,255,255,.03)}.nhside .nhsk b{display:block;font-size:1.15rem}.nhside .nhsk span{font-size:.7rem;color:var(--mut,#9aa3b2)}.nhlist{display:flex;flex-direction:column;gap:.25rem;max-height:20rem;overflow:auto;padding-right:.2rem}.nhlist button{display:flex;align-items:center;gap:.5rem;width:100%;text-align:left;background:rgba(255,255,255,.03);border:1px solid transparent;border-radius:10px;padding:.4rem .55rem;color:inherit;font:inherit;font-size:.8rem;cursor:pointer}.nhlist button:hover,.nhlist button.on{border-color:rgba(120,160,255,.5);background:rgba(79,124,255,.1)}.nhlist i{width:.6rem;height:.6rem;border-radius:50%;flex:none}.nhlist em{margin-left:auto;font-style:normal;color:var(--mut,#9aa3b2);font-size:.72rem}@media(max-width:1100px){.nhmapw{grid-template-columns:1fr}.nhlist{max-height:11rem}}
.nhleg{display:flex;gap:.9rem;flex-wrap:wrap;font-size:.78rem;color:var(--mut,#9aa3b2)}.nhleg i{display:inline-block;width:.55rem;height:.55rem;border-radius:50%;margin-right:.3rem}
.nhflow{display:flex;gap:.6rem;align-items:stretch;flex-wrap:wrap;margin:.7rem 0}.nhflow .st{flex:1;min-width:11rem;padding:.8rem;border:1px solid rgba(120,140,180,.2);border-radius:14px;background:rgba(120,140,180,.06);position:relative}.nhflow .st p{margin:.3rem 0 0;font-size:.82rem;opacity:.8}
.nhflow i{align-self:center;width:1.6rem;height:2px;background:linear-gradient(90deg,transparent,#4f7cff,transparent);background-size:200% 100%;animation:nhflw 1.6s linear infinite}.nhflow .dot{position:absolute;right:.7rem;top:.7rem;width:.5rem;height:.5rem;border-radius:50%;background:#00ff8c;animation:nhpl 1.6s ease-in-out infinite}
@keyframes nhflw{to{background-position:-200% 0}}@keyframes nhpl{50%{transform:scale(1.8);opacity:.3}}
.nhmeter{height:.45rem;border-radius:9px;background:rgba(120,140,180,.18);overflow:hidden}.nhmeter div{height:100%;background:linear-gradient(90deg,#00ff8c,#4f7cff);transition:width .9s linear}
@media (prefers-reduced-motion:reduce){.nhflow i,.nhflow .dot{animation:none}}
#nh{--nhg:linear-gradient(135deg,rgba(155,92,255,.22),rgba(79,124,255,.14) 55%,rgba(0,255,140,.08))}
#nh .nhhero{position:relative;overflow:hidden;border-radius:1.4rem;padding:1.3rem;background:var(--nhg),var(--card2);border:1px solid var(--line);display:flex;gap:1.4rem;align-items:center;flex-wrap:wrap}
#nh .nhhero:before{content:"";position:absolute;inset:-40% -10% auto auto;width:22rem;height:22rem;background:radial-gradient(circle,rgba(0,255,140,.14),transparent 65%);pointer-events:none}
#nh .nhtabs{display:flex;gap:.4rem;overflow-x:auto;margin:1rem 0;padding-bottom:.2rem;-webkit-overflow-scrolling:touch}
#nh .nhtabs button{white-space:nowrap;border-radius:2rem;padding:.5rem 1.05rem;border:1px solid var(--line);background:rgba(255,255,255,.03);color:var(--mut);font-weight:700}
#nh .nhtabs button.on{background:var(--grad);color:#fff;border-color:transparent;box-shadow:0 6px 24px rgba(155,92,255,.35)}
#nh .nhg{display:grid;gap:1rem;grid-template-columns:repeat(12,1fr);margin-bottom:1rem}
#nh .nhg>*{grid-column:span 12;min-width:0}
@media(min-width:720px){#nh .nhg>.s12{grid-column:span 12}#nh .nhg>.s6{grid-column:span 6}#nh .nhg>.s4{grid-column:span 4}#nh .nhg>.s8{grid-column:span 8}#nh .nhg>.s3{grid-column:span 3}}
#nh .nhpill{display:inline-flex;align-items:center;gap:.4rem;border-radius:2rem;padding:.25rem .8rem;font-weight:800;font-size:.78rem}
#nh .nhpill i{width:.55rem;height:.55rem;border-radius:50%;background:currentColor;box-shadow:0 0 10px currentColor}
#nh .nhpill.live i{animation:nhp 1.4s infinite}
@keyframes nhp{50%{opacity:.35;transform:scale(.7)}}
@media(prefers-reduced-motion:reduce){#nh .nhpill.live i{animation:none}}
#nh .nhfeed{max-height:21rem;overflow:auto;-webkit-overflow-scrolling:touch}
#nh .nhrow{display:flex;gap:.6rem;align-items:center;padding:.5rem .1rem;border-bottom:1px solid rgba(255,255,255,.05);font-size:.82rem}
#nh .nhrow:last-child{border-bottom:0}
#nh .nhrow .ic{flex:none;width:1.9rem;height:1.9rem;border-radius:.6rem;display:grid;place-items:center;font-size:.8rem;background:rgba(155,92,255,.16)}
#nh .nhrow .nw{animation:nhin .6s}
@keyframes nhin{from{background:rgba(0,255,140,.18)}to{background:transparent}}
#nh .nhtabs{padding:.5rem 0;background:transparent}
#nh .nhhero{box-shadow:0 20px 60px rgba(79,124,255,.12),inset 0 1px 0 rgba(255,255,255,.08)}
#nh .nhhero:after{content:"";position:absolute;inset:auto auto -45% -8%;width:20rem;height:20rem;background:radial-gradient(circle,rgba(155,92,255,.22),transparent 65%);pointer-events:none}
#nh .tile,#nh .card,#nh .lpcard{backdrop-filter:blur(6px);transition:border-color .2s,transform .2s}
#nh .tile:hover,#nh .lpcard:hover{border-color:rgba(155,92,255,.45)}
#nh .nhnode{border-left:3px solid #00ff8c;background:linear-gradient(120deg,rgba(0,255,140,.05),transparent 40%),var(--card)}
#nh .nhtag{display:inline-block;font-size:.68rem;font-weight:800;letter-spacing:.04em;padding:.1rem .55rem;border-radius:2rem;background:rgba(79,124,255,.18);color:#9db6ff;vertical-align:middle;margin-left:.3rem}
#nh .nhadv{border:1px dashed var(--line);border-radius:.8rem;padding:.5rem .8rem;margin:.4rem 0}#nh .nhadv summary{cursor:pointer;font-weight:700;font-size:.84rem}
#nh .nhseg{display:inline-flex;border:1px solid var(--line);border-radius:2rem;overflow:hidden}#nh .nhseg button{border:0;background:transparent;color:var(--mut);padding:.4rem .8rem;font-weight:700;font-size:.8rem}#nh .nhseg button.on{background:var(--grad);color:#fff}
#nh .nhchip{border-radius:2rem;padding:.35rem .8rem;border:1px solid var(--line);background:rgba(255,255,255,.03);color:var(--mut);font-weight:700;font-size:.8rem}#nh .nhchip.on{background:rgba(155,92,255,.22);color:#fff;border-color:rgba(155,92,255,.6)}#nh .nhchip b{margin-left:.2rem;color:#fff}
#nh .nhcards{display:grid;gap:.8rem;grid-template-columns:repeat(auto-fill,minmax(15rem,1fr))}
#nh .nhnc{display:flex;flex-direction:column;gap:.35rem;text-align:left;padding:.9rem;border-radius:1.1rem;border:1px solid var(--line);border-top:3px solid var(--c,#00ff8c);background:linear-gradient(160deg,rgba(255,255,255,.04),transparent 60%),var(--card);color:inherit;cursor:pointer;transition:transform .15s,border-color .15s}#nh .nhnc:hover{transform:translateY(-2px);border-color:rgba(155,92,255,.5)}
#nh .nhname{font-size:1rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#nh .nhdot{display:inline-block;width:.6rem;height:.6rem;border-radius:50%;box-shadow:0 0 8px currentColor;flex:none}
#nh .nhspark{margin:.2rem 0}#nh .nhkv{display:flex;justify-content:space-between;gap:.4rem}#nh .nhkv span{display:flex;flex-direction:column}#nh .nhkv i{font-style:normal;font-size:.66rem;color:var(--mut);text-transform:none}#nh .nhkv b{font-size:.92rem}
#nh .nhlist tbody tr:hover{background:rgba(155,92,255,.08)}
#nh .nhskel{height:6rem;border-radius:1rem;background:linear-gradient(90deg,rgba(255,255,255,.04),rgba(255,255,255,.09),rgba(255,255,255,.04));background-size:200% 100%;animation:nhsk 1.4s infinite;margin:.5rem 0}@keyframes nhsk{to{background-position:-200% 0}}
#nh .nhdrawer{position:fixed;inset:0;z-index:60;display:flex;justify-content:flex-end;background:rgba(5,3,15,.72);backdrop-filter:blur(6px);animation:nhfade .2s}
#nh .nhpanel{width:min(46rem,100%);height:100%;overflow:auto;padding:1.2rem;background:linear-gradient(180deg,rgba(155,92,255,.12),transparent 14rem),#120e26;border-left:1px solid var(--line);animation:nhslide .25s;-webkit-overflow-scrolling:touch}
@keyframes nhfade{from{opacity:0}}@keyframes nhslide{from{transform:translateX(2rem);opacity:0}}
@media(prefers-reduced-motion:reduce){#nh .nhdrawer,#nh .nhpanel{animation:none}}
#nh .nhstep{display:flex;gap:.8rem;margin:.7rem 0}#nh .nhstep b.n{flex:none;width:1.7rem;height:1.7rem;border-radius:50%;background:var(--grad);display:grid;place-items:center;font-size:.8rem}
#nh .nhtier{border-radius:1.2rem;padding:1.1rem;border:1px solid var(--line);background:var(--card)}
#nh .nhtier.free{border-color:rgba(0,255,140,.4);background:linear-gradient(160deg,rgba(0,255,140,.08),var(--card))}
#nh .nhbig{font-size:2rem;font-weight:800;letter-spacing:-.02em}
#nh .nhsw{position:relative;width:3.4rem;height:2rem;border-radius:2rem;background:rgba(255,255,255,.12);border:0;transition:.2s;flex:none;padding:0}
#nh .nhsw:after{content:"";position:absolute;top:.2rem;left:.2rem;width:1.6rem;height:1.6rem;border-radius:50%;background:#fff;transition:.2s}
#nh .nhsw.on{background:linear-gradient(135deg,#00ff8c,#00d98a)}#nh .nhsw.on:after{left:1.6rem}
#nh .nhmini{display:flex;gap:.2rem;align-items:flex-end;height:2.4rem}#nh .nhmini i{flex:1;border-radius:2px;min-width:2px}
@media(max-width:560px){#nh .nhhero{padding:1rem}#nh .nhbig{font-size:1.6rem}}
@media(max-width:719px){
#nh .nhbar{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:.7rem .7rem;padding:.8rem}
#nh .nhmini{width:46px;height:46px;margin:0}#nh .nhmini svg{width:46px!important;height:46px!important;display:block}
#nh .nhtitle{min-width:0}#nh .nhtitle .nhbig{font-size:1.1rem;line-height:1.15}#nh .nhtitle .row{flex-wrap:wrap;gap:.3rem}#nh .nhtitle #nh_dev{display:none}
#nh .nhdev{grid-column:3;grid-row:1;margin:0;gap:.4rem;justify-self:end}#nh .nhdt{display:none}
#nh .nhstats{grid-column:1/-1;display:grid;grid-template-columns:1fr 1fr;gap:.5rem;min-width:0}
#nh .nhstats>div{min-width:0;padding:.5rem .65rem;border:1px solid var(--nl);border-radius:12px;background:var(--np2)}
#nh .nhstats>div>div:last-child{font-size:1rem!important;white-space:nowrap}#nh .nhstats .mut{font-size:.6rem!important;letter-spacing:.06em!important}
#nh .nhrw{grid-column:1/-1;justify-content:space-between}
#nh .nhg>.s3{grid-column:span 6}
#nh .tile{padding:.7rem .8rem}#nh .big2{font-size:1.2rem}
#nh .card{padding:.85rem}
#nh .nhtabs{width:100%;overflow-x:auto}
#nh .nhflow i{display:none}#nh .nhflow .st{min-width:100%}
#nh .nhrow{font-size:.78rem}
}
/* LockSafe-style revamp of Run a Node */
#nh{font-family:Sora,system-ui,sans-serif;background:none!important;padding:0;max-width:100%}
#nh .nhbig,#nh h2,#nh h3{font-family:Sora,system-ui,sans-serif;letter-spacing:-.02em}
#nh .nhtitle .nhbig{font-size:clamp(1.3rem,2.4vw,1.9rem);font-weight:700;background:linear-gradient(90deg,#fff,color-mix(in srgb,var(--a) 45%,#fff) 60%,var(--c));-webkit-background-clip:text;background-clip:text;color:transparent;width:fit-content}
#nh .nhbar{background:linear-gradient(120deg,#ffffff14,color-mix(in srgb,var(--a) 20%,transparent) 45%,color-mix(in srgb,var(--b) 22%,transparent) 75%,color-mix(in srgb,var(--c) 14%,transparent))!important;border:1px solid #ffffff22!important;border-radius:22px!important;box-shadow:0 18px 50px #0006,inset 0 1px #ffffff1c;backdrop-filter:blur(18px) saturate(140%);padding:1rem 1.3rem!important}
#nh .nhstats>div{padding:.55rem .8rem;border:1px solid #ffffff1c;border-radius:14px;background:linear-gradient(150deg,#ffffff12,#ffffff05)}
#nh .nhstats .mut{font:600 .62rem 'JetBrains Mono',monospace!important;letter-spacing:.14em!important;text-transform:uppercase}
#nh .nhstats>div>div:last-child{font:600 1.05rem 'JetBrains Mono',monospace}
#nh .nhtabs{display:flex;flex-wrap:wrap;gap:.4rem;padding:.3rem;border:1px solid #ffffff1c!important;border-radius:16px!important;background:linear-gradient(150deg,#ffffff0f,#ffffff05)!important;backdrop-filter:blur(14px);width:100%!important;overflow:visible!important}
#nh .nhtabs button{flex:1 1 7rem;border-radius:12px!important;padding:.6rem .9rem!important;font:600 .85rem Sora,sans-serif;color:var(--m);transition:.15s}
#nh .nhtabs button:hover{color:#fff;background:#ffffff0d!important}
#nh .nhtabs button.on{background:linear-gradient(135deg,var(--a),var(--b) 70%)!important;color:#fff!important;box-shadow:0 6px 22px color-mix(in srgb,var(--a) 35%,transparent),inset 0 1px #ffffff44!important}
#nh .card,#nh .tile{border-radius:18px!important}
#nh .card>.k,#nh .tile>.k{font:600 .68rem 'JetBrains Mono',monospace;letter-spacing:.16em;text-transform:uppercase;color:var(--m)}
#nh .big2,#nh .num{font-family:'JetBrains Mono',monospace}
#nh .nhg{gap:.7rem}
#nh button.pri,#nh button.acc{background:linear-gradient(135deg,var(--a),var(--b))!important;color:#fff!important;border:0}
@media(max-width:719px){#nh .nhtabs button{flex:1 1 30%;padding:.5rem .4rem!important;font-size:.78rem}}
`;
function ensureCss() { if (!document.getElementById('nh-css')) { const s = document.createElement('style'); s.id = 'nh-css'; s.textContent = CSS; document.head.appendChild(s); } }
const pill = (txt: string, c: 'ok' | 'warn' | 'crit' | 'mut', live = false) => { const col = c === 'ok' ? '#00ff8c;background:rgba(0,255,140,.14)' : c === 'warn' ? '#ffb020;background:rgba(255,176,32,.14)' : c === 'crit' ? '#ff453a;background:rgba(255,69,58,.14)' : '#9a92b8;background:rgba(255,255,255,.07)'; return `<span class="nhpill${live ? ' live' : ''}" style="color:${col}"><i></i>${esc(txt)}</span>`; };

export function shell() { ensureCss(); return `${LKS.LK_CSS}<div id="nh" class="lk lk-green"></div>`; }
const KEYS = ['over', 'net', 'light', 'mine', 'run', 'ana'] as const;
function onKey(e: KeyboardEvent) { if (!mounted || e.metaKey || e.ctrlKey || e.altKey) return; const t = e.target as HTMLElement; if (t && /INPUT|TEXTAREA|SELECT/.test(t.tagName)) return; const i = '123456'.indexOf(e.key); if (i >= 0) { tab = KEYS[i]; draw(); } else if (e.key === 'c' && tab === 'light') void lrCollect(); else if (e.key === 'm') (window as any).nh.mapFull(); else if (e.key === 'p') (window as any).nh.mapPause(); }
document.addEventListener('keydown', onKey);
export function mount() {
  ensureCss(); mounted = true; lastRenderSeq = -1; draw();
  if (!E.running) { E.running = true; E.since = E.since || Date.now(); void step().then(() => { if (mounted) paintLive(); sched(); }); if (L.on) { clearInterval(beatT); beatT = setInterval(() => { void beat(); }, 20000) as any; void beat(); } }
  void loadOver().then(() => mounted && drawOver());
  clearInterval(tickT); tickT = setInterval(() => { if (!$('nh')) { unmount(); return; } if (Date.now() - overAt > 20000) void loadOver().then(() => mounted && drawOver()); if (tab === 'net' && Date.now() - dirAt > 15000) void loadDir(); if (tab === 'mine' || (tab === 'run' && PN)) void refreshMine(); paintAge(); }, 1000) as any;
}
export function unmount() { document.getElementById('nh_dr')?.remove(); mounted = false; clearInterval(tickT); if (!L.on) engineStop(); RunNode.unmount(); }
function health() { const s = stats(); const col = s.score >= 80 ? '#00ff8c' : s.score >= 50 ? '#ffb020' : '#ff453a'; return { s, col }; }
function draw() {
  const e = $('nh'); if (!e) return; const { s, col } = health(), last = s.last;
  const state = !last ? pill('Connecting…', 'mut', true) : s.score >= 80 ? pill('Network healthy', 'ok', true) : s.score >= 50 ? pill('Degraded', 'warn', true) : pill('Trouble', 'crit', true);
  e.classList.toggle('dense', DENSE); e.innerHTML = `<div class="nhbar"><div id="nh_ring" class="nhmini">${ring(s.score, col, '', 64)}</div>
    <div class="nhtitle"><div class="kick">Run a node · light · partial · validator</div><div class="nhbig">Node center</div><div class="row" style="gap:.5rem;align-items:center"><span id="nh_state">${state}</span><span class="mut" style="font-size:.78rem" id="nh_dev">${L.on ? 'Light node running' : 'Light node off'}</span></div></div>
    <div class="nhdev"><button class="nhsw ${L.on ? 'on' : ''}" aria-label="Light node on this device" onclick="window.nh.toggle()"></button><div><div class="nhdt"><b>This device</b><div class="mut" style="font-size:.72rem">light node</div></div></div><button class="ghost" title="Compact view" onclick="window.nh.dense()">${DENSE ? '▤' : '▦'}</button></div>
    <div id="nh_hero_stats" class="nhstats"></div>
    <div id="nh_hero_rw" class="nhrw"></div></div>
    
  <div class="nhtabs" role="tablist" onkeydown="window.nh.tabKey(event)">${TABS.map(([k, t, ic, sub], i) => `<button role="tab" aria-selected="${tab === k}" tabindex="${tab === k ? 0 : -1}" title="${sub} (shortcut ${i + 1})" class="${tab === k ? 'on' : ''}" onclick="window.nh.tab('${k}')"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ic}</svg><span class="nht"><b>${t}</b><small>${sub}</small></span></button>`).join('')}</div>
  <div id="nh_body"></div>`;
  body(); paintLive();
}
function body() {
  const b = $('nh_body'); if (!b) return;
  if (tab === 'run') { RunNodeUnmountOnce(); b.innerHTML = runTab() + `<details class="card" id="nh_tools_w" style="margin-top:.8rem"><summary style="cursor:pointer"><b>Node tools</b> <span class="mut" style="font-size:.8rem">marketplace planner, watchdog, install check, peer limits</span></summary><div id="nh_tools" style="margin-top:.6rem"></div></details>`; { const w = $('nh_tools_w') as HTMLDetailsElement | null, paintT = () => { const h = $('nh_tools'), act = document.activeElement; if (!h || !w || !w.open || (act && h.contains(act) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(act.tagName))) return; h.innerHTML = DP.proHtml('node'); }; (window as any).nhp = DP.proApi(paintT, 'node'); if (w) w.addEventListener('toggle', paintT); } RunNodeMountSoon(); return; }
  RunNodeUnmountOnce();
  b.innerHTML = tab === 'over' ? overTab() : tab === 'net' ? netTab() : tab === 'light' ? lightTab() : tab === 'mine' ? mineTab() : tab === 'led' ? ledTab() : tab === 'ctl' ? ctlTab() : anaTab(); if (tab === 'mine') void refreshMine(); if (tab === 'net') { drawNet(); void loadDir(); } if (tab === 'light') { void loadLR().then(() => mounted && drawLight()); drawLight(); } if (tab === 'over' || tab === 'net') setTimeout(startMap, 0); paintLive();
}
let rnOn = false; const RunNodeUnmountOnce = () => { if (rnOn) { rnOn = false; RunNode.unmount(); } }; const RunNodeMountSoon = () => setTimeout(() => { if ($('rn') && !rnOn) { rnOn = true; RunNode.mount(); } }, 30);

// ----- Live tab -----
const tile = (k: string, v: string, sub = '', id = '') => `<div class="tile kvt"><div class="k">${k}</div><div class="big2" ${id ? `id="${id}"` : ''}>${v}</div><div class="mut" style="font-size:.76rem" ${id ? `id="${id}s"` : ''}>${sub}</div></div>`;
function overTab() {
  return `${mapCard()}<div class="nhg"><div class="s3 tile kvt" id="nh_t1"></div><div class="s3 tile kvt" id="nh_t2"></div><div class="s3 tile kvt" id="nh_t3"></div><div class="s3 tile kvt" id="nh_t4"></div></div>
  <div class="nhg"><div class="card s8"><div class="row" style="justify-content:space-between"><div class="k">Transactions per ledger</div><span class="mut" style="font-size:.76rem" id="nh_c1n"></span></div><div id="nh_c1"></div><div class="k" style="margin-top:.8rem">Ledger close time (seconds)</div><div id="nh_c2"></div></div>
  <div class="card s4"><div class="k">Live activity</div><div class="nhfeed" id="nh_feed" style="margin-top:.3rem"></div></div></div>
  <div class="nhg"><div class="card s4"><div class="k">Devices running light nodes</div><div class="big2" id="nh_ln">–</div><div id="nh_lc"></div><div class="mut" style="font-size:.76rem" id="nh_lk"></div></div>
  <div class="card s4"><div class="k">Node network</div><div id="nh_nn"></div></div>
  <div class="card s4"><div class="k">Your light node</div><div id="nh_me"></div></div></div>
  ${featOn('health') || featOn('latency') ? `<div class="nhg">${featOn('health') ? '<div class="card s6"><div class="k">Network health</div><div id="nh_hs"></div></div>' : ''}${featOn('latency') ? '<div class="card s6"><div class="k">How fast light nodes get answers</div><div id="nh_lat"></div></div>' : ''}</div>` : ''}`;
}
function paintLive() {
  if (!mounted) return; { const w = weird(); if (w.length) gEvent('Looks wrong: ' + w[0]); } const { s, col } = health(), last = s.last;
  const r = $('nh_ring'); if (r) r.innerHTML = ring(s.score, col, 'HEALTH');
  const st = $('nh_state'); if (st) st.innerHTML = !last ? pill('Connecting…', 'mut', true) : s.score >= 80 ? pill('Network healthy', 'ok', true) : s.score >= 50 ? pill('Degraded', 'warn', true) : pill('Trouble', 'crit', true);
  const hs = $('nh_hero_stats'); if (hs) hs.innerHTML = [['Ledger', last ? '#' + fm(last.seq) : '–'], ['Speed', s.tps != null ? fm(s.tps, 2) + ' tx/s' : '–'], ['Closes every', s.avgClose != null ? fm(s.avgClose, 1) + ' s' : '–'], ['Answers in', s.avgLat != null ? fm(s.avgLat) + ' ms' : '–']].map(([k, v]) => `<div><div class="mut" style="font-size:.7rem;letter-spacing:.08em;text-transform:uppercase">${k}</div><div style="font-size:1.25rem;font-weight:800" ${k === 'Ledger' ? 'id="nh_seq"' : ''}>${v}</div></div>`).join('');
  const dv = $('nh_dev'); if (dv) dv.textContent = L.on ? `Light node running · ${fm(L.verified)} ledgers checked` : 'Light node off';
  if (tab === 'over') {
    const t = (id: string, k: string, v: string, sub: string) => { const e = $(id); if (e) e.innerHTML = `<div class="k">${k}</div><div class="big2">${v}</div><div class="mut" style="font-size:.76rem">${sub}</div>`; };
    t('nh_t1', 'Latest ledger', last ? '#' + fm(last.seq) : '–', last ? `${fm(last.ntx)} transactions · ${s.age != null ? s.age + ' s ago' : ''}` : 'waiting for the first ledger');
    t('nh_t2', 'Transactions', fm(s.txs), `in the last ${E.ring.length} ledgers${E.failed ? ` · ${fm(E.failed)} failed` : ''}`);
    t('nh_t3', 'Fees paid', fm(s.fees, 4) + ' LUMA', 'by those transactions');
    t('nh_t4', 'Ledger checks', E.ring.length ? (E.ring.every(x => x.ok) ? 'All passed' : fm(E.ring.filter(x => !x.ok).length) + ' failed') : '–', E.hashMode === 'yes' ? 'hash recomputed + chain linked' : E.hashMode === 'no' ? 'chain linked (hash not available)' : 'checking…');
    const rr = E.ring.slice(-60); const c1 = $('nh_c1'); if (c1) c1.innerHTML = bars(rr.map(x => x.ntx), { labels: rr.map(x => '#' + x.seq), unit: ' tx', h: 110 }); const c1n = $('nh_c1n'); if (c1n) c1n.textContent = `last ${rr.length} ledgers`;
    const c2 = $('nh_c2'); if (c2) c2.innerHTML = line(rr.map((x, i) => i && x.seq === rr[i - 1].seq + 1 ? x.close - rr[i - 1].close : null), { h: 80, color: '#4f7cff', min: 0 });
    const fd = $('nh_feed'); if (fd) { const seen = fd.dataset.top || ''; fd.innerHTML = E.feed.length ? E.feed.slice(0, 40).map((x, i) => `<div class="nhrow"><div class="ic">${icon(x.type)}</div><div style="min-width:0;flex:1"><b>${esc(typeLabel(x.type))}</b> <span class="mut">${x.res && x.res !== 'tesSUCCESS' ? esc(x.res) : ''}</span><div class="mut mono" style="font-size:.72rem;overflow:hidden;text-overflow:ellipsis">${esc(short(ctx.show ? ctx.show(x.from) : x.from, 7, 4))}${x.to ? ' → ' + esc(short(ctx.show ? ctx.show(x.to) : x.to, 7, 4)) : ''}</div></div><div style="text-align:right;font-size:.76rem"><div>${esc(x.amt)}</div><div class="mut">#${x.seq}</div></div></div>`).join('') : '<div class="mut" style="padding:.8rem 0;font-size:.85rem">Waiting for transactions. Anything that happens on the network shows up here the moment it is validated.</div>'; fd.dataset.top = String(E.feed[0] ? E.feed[0].seq : ''); void seen; }
    drawOver(); drawMe();
  } else if (tab === 'ana') drawAna();
  else if (tab === 'led') drawLed();
  else if (tab === 'ctl') drawCtl();
  else if (tab === 'mine') drawMe();
  else if (tab === 'light') drawLight();
  lastRenderSeq = last ? last.seq : -1;
}
function paintAge() { tickLR(); heroRw(); const s = stats(); const t = $('nh_t1'); if (t && s.last && tab === 'over') { const sub = t.querySelector('.mut'); if (sub) sub.textContent = `${fm(s.last.ntx)} transactions · ${s.age} s ago`; } }
const icon = (t: string) => /Payment/.test(t) ? '↗' : /Offer/.test(t) ? '⇄' : /NFT/.test(t) ? '◆' : /Trust/.test(t) ? '⛓' : /AMM/.test(t) ? '◍' : /Escrow|Check/.test(t) ? '🔒' : /Account/.test(t) ? '⚙' : '•';
function drawOver() {
  if (tab !== 'over') return; const o = OVER;
  const ln = $('nh_ln'); if (ln) ln.textContent = o ? fm(o.light.online) : '–';
  const lc = $('nh_lc'); if (lc) lc.innerHTML = o && o.light.hist.length > 1 ? line(o.light.hist.map((x: any) => x.n), { h: 70, color: '#00ff8c', min: 0 }) : '<div class="mut" style="font-size:.8rem;padding:.6rem 0">The chart fills in as devices join.</div>';
  const lk = $('nh_lk'); if (lk) lk.textContent = o ? Object.entries(o.light.byKind || {}).map(([k, v]) => `${v} ${k}${Number(v) === 1 ? '' : 's'}`).join(' · ') || `${fm(o.light.total)} devices seen this week` : '';
  const hs = $('nh_hs'); if (hs) { if (!DIR) hs.innerHTML = '<div class="mut" style="font-size:.85rem">Reading the node list…</div>'; else { const r = NS.netScore(DIR.nodes, DIR.lights || [], o ? Number(o.light.online) || 0 : 0), col = r.score >= 65 ? '#00ff8c' : r.score >= 40 ? '#ffb020' : '#ff453a';
    hs.innerHTML = `<div class="row" style="align-items:baseline;gap:.7rem"><div style="font-size:2.4rem;font-weight:800;color:${col}">${r.score}</div><div><b style="color:${col}">${r.label}</b><div class="mut" style="font-size:.76rem">out of 100, from every public node</div></div></div>` + r.parts.map(p => `<div class="dxkv"><span class="mut">${p.k}</span><b>${p.v} / ${p.max}</b></div>`).join(''); } }
  const lt = $('nh_lat'); if (lt) { const lg = DIR && DIR.lights ? DIR.lights : []; if (!lg.length) lt.innerHTML = '<div class="mut" style="font-size:.85rem">Appears once light nodes report their answer times.</div>'; else { const b = NS.latBuckets(lg), mx = Math.max(1, ...b.map(x => x.n)); lt.innerHTML = b.map(x => `<div class="dxkv"><span class="mut">${x.label}</span><span style="flex:1;margin:0 .6rem;align-self:center;height:8px;border-radius:4px;background:rgba(120,140,180,.15)"><i style="display:block;height:100%;width:${Math.round(x.n / mx * 100)}%;border-radius:4px;background:#00ff8c"></i></span><b>${x.n}</b></div>`).join('') + (() => { const c = new Map<string, number>(); for (const l of lg) if (l.rg) c.set(l.rg, (c.get(l.rg) || 0) + 1); const top = [...c].sort((a, b) => b[1] - a[1]).slice(0, 6); return top.length ? `<div class="k" style="margin-top:.8rem">By country</div>` + top.map(([k, v]) => `<div class="dxkv"><span class="mut">${esc(k)}</span><b>${v}</b></div>`).join('') : ''; })(); } }
  const nn = $('nh_nn'); if (nn) nn.innerHTML = o ? `<div class="dxkv"><span class="mut">Light nodes online</span><b>${fm(o.light.online)}</b></div><div class="dxkv"><span class="mut">Partial nodes online</span><b>${fm(o.partial.online)} of ${fm(o.partial.approved)}</b></div><div class="dxkv"><span class="mut">Validator nodes online</span><b>${fm(o.validators.online)} of ${fm(o.validators.approved)}</b></div>${NETINFO ? `<div class="dxkv"><span class="mut">Network</span><b>${esc(NETINFO.label || 'LUMA')} #${esc(NETINFO.networkId)}</b></div>` : ''}` : '<div class="mut">Reading the network…</div>';
}
function drawMe() {
  const m = $('nh_me'); if (!m) return;
  m.innerHTML = L.on ? `<div class="row" style="gap:.5rem;align-items:center;margin:.3rem 0">${pill(E.sessionBad ? 'Check failed' : E.errs > 1 ? 'Reconnecting' : 'Checking ledgers', E.sessionBad ? 'crit' : E.errs > 1 ? 'warn' : 'ok', true)}</div>
    <div class="dxkv"><span class="mut">Ledgers checked</span><b>${fm(L.verified)}</b></div><div class="dxkv"><span class="mut">Failed checks</span><b>${fm(L.bad)}</b></div><div class="dxkv"><span class="mut">Running for</span><b>${dur((Date.now() - E.since) / 1000)}</b></div><div class="dxkv"><span class="mut">Connection</span><b>${uptimePct() != null ? uptimePct() + '%' : '–'}</b></div><div class="dxkv"><span class="mut">Screen kept awake</span><b>${E.wakeOn ? 'yes' : L.keepAwake ? 'when visible' : 'off'}</b></div>`
    : `<div class="mut" style="font-size:.86rem;margin:.4rem 0">Your device is not running a light node. It takes one tap and costs nothing.</div><button class="pri acc" onclick="window.nh.toggle()">Turn on the light node</button>`;
}

// ----- Analytics tab -----
function anaTab() {
  return `<div class="nhg"><div class="card s12"><div class="k">Look up any ledger</div><div class="row" style="gap:.4rem;margin:.5rem 0;flex-wrap:wrap"><input id="nh_lq" type="number" placeholder="Ledger number" style="width:12rem"><button class="nhchip on" onclick="window.nh.lookup()">Look up</button><button class="nhchip" onclick="window.nh.lookup(-1)">Latest</button><button class="nhchip" onclick="window.nh.lookup(-2)">&larr; Earlier</button><button class="nhchip" onclick="window.nh.lookup(-3)">Later &rarr;</button><button class="nhchip" id="nh_play" onclick="window.nh.replay()">Replay</button></div><div id="nh_lr" class="mut" style="font-size:.85rem">See what happened in any past ledger: when it closed, how many transactions it held and which kinds.</div></div></div>
  <div class="nhg"><div class="card s6"><div class="k">What is happening on the network</div><div id="nh_a1" style="display:flex;gap:1rem;align-items:center;flex-wrap:wrap;margin-top:.5rem"></div></div>
  <div class="card s6"><div class="k">Success rate</div><div id="nh_a2"></div><div class="k" style="margin-top:.9rem">Your connection: answer time (ms)</div><div id="nh_a3"></div></div></div>
  <div class="nhg"><div class="card s6"><div class="k">Your earnings</div><div id="nh_a8" style="margin-top:.3rem"></div></div>
  <div class="card s6"><div class="k">Transaction types per ledger (last 40)</div><div id="nh_a7"></div></div></div>
  <div class="nhg"><div class="card s6"><div class="k">Busiest accounts (this session)</div><div id="nh_a4" style="margin-top:.3rem"></div></div>
  <div class="card s6"><div class="k">Ledger close time spread</div><div id="nh_a5"></div><div class="mut" style="font-size:.76rem" id="nh_a5n"></div></div></div>
  <div class="nhg"><div class="card s12" style="grid-column:span 12"><div class="k">Latest ledgers and their checks</div><div style="overflow:auto"><table class="dxt" style="width:100%;min-width:30rem"><thead><tr><th>Ledger</th><th>Closed</th><th class="r">Tx</th><th class="r">Fees</th><th>Hash</th><th>Check</th></tr></thead><tbody id="nh_a6"></tbody></table></div></div></div>
  <p class="mut" style="font-size:.78rem">Everything here is read live from the network by this device and kept only in this browser session. Nothing is estimated or made up.</p>`;
}
function drawAna() {
  const A1 = $('nh_a1'); if (!A1) return; const s = stats();
  const a8 = $("nh_a8"); if (a8) { const d = LR; a8.innerHTML = `<div class="dxkv"><span class="mut">Light node: ready to collect</span><b>${fm(lrNow(), 6)} LUMA</b></div><div class="dxkv"><span class="mut">Light node: earned in total</span><b>${d ? fm(d.life, 4) : '–'} LUMA</b></div><div class="dxkv"><span class="mut">Light node: collected</span><b>${d ? fm(d.pays.filter(x => x.state === 'paid').reduce((t, x) => t + x.amount, 0), 4) : '–'} LUMA</b></div><div class="dxkv"><span class="mut">Partial nodes: earned</span><b>${fm(mineEarned(), 4)} LUMA</b></div>${d ? bars(d.hist.map(x => x.v), { h: 70, labels: d.hist.map(x => x.d), unit: ' LUMA', color: '#00ff8c' }) : ''}<button class="pri acc" style="width:100%;margin-top:.6rem" onclick="window.nh.collect()">Collect light node rewards</button>`; }
  const a7 = $('nh_a7'); if (a7) { const rr = E.ring.slice(-40); a7.innerHTML = rr.length ? bars(rr.map(x => x.ntx), { h: 90, labels: rr.map(x => '#' + x.seq), unit: ' tx', color: '#b06cff' }) + `<div class="mut" style="font-size:.76rem">Busiest ledger: ${fm(Math.max(...rr.map(x => x.ntx)))} tx · average ${fm(rr.reduce((t, x) => t + x.ntx, 0) / rr.length, 1)} tx</div>` : '<div class="mut" style="padding:.8rem 0">Collecting data…</div>'; }
  const types = [...E.types.entries()].sort((a, b) => b[1] - a[1]); const top = types.slice(0, 6), rest = types.slice(6).reduce((t, x) => t + x[1], 0); const parts: [string, number][] = rest ? [...top, ['Other', rest]] : top;
  A1.innerHTML = parts.length ? donut(parts) + `<div style="flex:1;min-width:9rem">${parts.map((p, i) => `<div class="dxkv"><span><i style="display:inline-block;width:.6rem;height:.6rem;border-radius:50%;background:${PAL[i % PAL.length]};margin-right:.4rem"></i>${esc(typeLabel(p[0]))}</span><b>${fm(p[1])}</b></div>`).join('')}</div>` : '<div class="mut" style="font-size:.85rem">Waiting for transactions…</div>';
  const tot = E.okTx + E.failed, a2 = $('nh_a2'); if (a2) a2.innerHTML = tot ? `<div class="big2">${fm((E.okTx / tot) * 100, 2)}%</div><div style="height:.5rem;border-radius:1rem;background:rgba(255,69,58,.5);overflow:hidden;margin:.3rem 0"><div style="height:100%;width:${(E.okTx / tot) * 100}%;background:linear-gradient(90deg,#00ff8c,#00d98a)"></div></div><div class="mut" style="font-size:.78rem">${fm(E.okTx)} succeeded · ${fm(E.failed)} failed (failed ones still cost the fee)</div>` : '<div class="mut" style="font-size:.85rem">Waiting for transactions…</div>';
  const a3 = $('nh_a3'); if (a3) a3.innerHTML = line(E.latHist.map(x => (x > 0 ? x : null)), { h: 70, color: '#ffb020', min: 0 });
  const acc = [...E.topAcc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6), mx = Math.max(1, ...acc.map(x => x[1])), a4 = $('nh_a4');
  if (a4) a4.innerHTML = acc.length ? acc.map(([a, n]) => `<div style="margin:.45rem 0"><div class="row" style="justify-content:space-between;font-size:.8rem"><span class="mono">${esc(short(ctx.show ? ctx.show(a) : a, 8, 5))}</span><b>${fm(n)} tx</b></div><div style="height:.35rem;border-radius:1rem;background:rgba(255,255,255,.07)"><div style="height:100%;border-radius:1rem;width:${(n / mx) * 100}%;background:var(--grad)"></div></div></div>`).join('') : '<div class="mut" style="font-size:.85rem">Waiting for transactions…</div>';
  const buckets = new Array(10).fill(0); for (const c of s.closes) buckets[Math.min(9, Math.floor(c / 1))]++; const a5 = $('nh_a5'); if (a5) a5.innerHTML = bars(buckets, { h: 90, color: '#9b5cff', labels: buckets.map((_, i) => `${i}–${i + 1} s`), unit: ' ledgers' }); const a5n = $('nh_a5n'); if (a5n) a5n.textContent = s.closes.length ? `Most ledgers close in ${fm(s.avgClose, 1)} s on average (bars are 1-second buckets, 0 to 10 s).` : 'Collecting…';
  const a6 = $('nh_a6'); if (a6) a6.innerHTML = E.ring.slice(-12).reverse().map(x => `<tr><td>#${fm(x.seq)}</td><td>${esc(new Date(x.close * 1000).toLocaleTimeString())}</td><td class="r">${fm(x.ntx)}</td><td class="r">${fm(x.fee, 6)}</td><td class="mono" style="font-size:.72rem">${esc(short(x.hash, 8, 6))}</td><td>${x.ok ? '<b class="up">✓ passed</b>' : '<b class="dn">✗ failed</b>'}</td></tr>`).join('');
}


// ----- Ledger tab: the mainnet moving, block by block -----
const TYC: Record<string, string> = { Payment: '#00ff8c', OfferCreate: '#4f7cff', OfferCancel: '#22d3ee', TrustSet: '#ffb020', AccountSet: '#a3e635', NFTokenMint: '#ff6bd6', NFTokenCreateOffer: '#ff6bd6', NFTokenAcceptOffer: '#ff6bd6', AMMDeposit: '#9b5cff', AMMWithdraw: '#9b5cff', AMMCreate: '#9b5cff', EscrowCreate: '#ff9f43', EscrowFinish: '#ff9f43', CheckCreate: '#ff9f43' };
const tyc = (t: string) => TYC[t] || '#8b93a7';
let LEDSEEN = 0;
function ledTab() {
  return `<div class="nhg"><div class="card s12"><div class="row" style="justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.4rem"><div class="k">Live ledger chain</div><span class="mut" style="font-size:.76rem" id="ld_hint">each block is one closed ledger · brighter = more transactions · red = failed its check</span></div><div id="ld_chain" style="display:flex;gap:4px;overflow:hidden;margin:.7rem 0 .3rem;align-items:flex-end;min-height:5.2rem"></div><div id="ld_pulse" style="height:3px;border-radius:3px;background:linear-gradient(90deg,#00ff8c,#4f7cff);width:0;transition:width .25s linear"></div></div></div>
  <div class="nhg"><div class="s3 tile kvt" id="ld_t1"></div><div class="s3 tile kvt" id="ld_t2"></div><div class="s3 tile kvt" id="ld_t3"></div><div class="s3 tile kvt" id="ld_t4"></div></div>
  <div class="nhg"><div class="card s8"><div class="k">Transaction mix, ledger by ledger (last 40)</div><div id="ld_mix" style="margin-top:.5rem"></div><div id="ld_leg" class="row" style="gap:.6rem;flex-wrap:wrap;margin-top:.5rem;font-size:.74rem"></div></div>
  <div class="card s4"><div class="k">Speed and fees</div><div id="ld_sp" style="margin-top:.3rem"></div></div></div>
  <div class="nhg"><div class="card s6"><div class="k">Close-time heat (seconds between ledgers)</div><div id="ld_heat" style="display:flex;flex-wrap:wrap;gap:3px;margin-top:.5rem"></div><div class="mut" style="font-size:.74rem;margin-top:.4rem">green is 3 to 5 s, amber is slower, red is stalled</div></div>
  <div class="card s6"><div class="k">Biggest ledgers this session</div><div id="ld_big" style="margin-top:.3rem"></div></div></div>
  <div class="nhg"><div class="card s12"><div class="k">Newest transactions</div><div id="ld_tx" class="nhfeed" style="margin-top:.3rem"></div></div></div>`;
}
function drawLed() {
  const ch = $('ld_chain'); if (!ch) return; const s = stats(), rr = E.ring.slice(-48), mx = Math.max(1, ...rr.map(x => x.ntx)), last = s.last;
  ch.innerHTML = rr.map((x, i) => { const f = Math.min(1, x.ntx / mx), h = 26 + Math.round(f * 52), a = 0.25 + f * 0.75, fresh = x.seq > LEDSEEN && i === rr.length - 1; return `<div title="#${x.seq} · ${x.ntx} tx · ${x.ok ? 'checks passed' : 'FAILED'}" style="flex:1 1 0;min-width:10px;height:${h}px;border-radius:5px;background:${x.ok ? `rgba(0,255,140,${a.toFixed(2)})` : 'rgba(255,69,58,.9)'};${fresh ? 'box-shadow:0 0 14px #00ff8c;' : ''}display:flex;align-items:flex-end;justify-content:center;font-size:.5rem;color:#031;overflow:hidden">${i % 6 === 5 ? String(x.seq).slice(-3) : ''}</div>`; }).join('');
  if (last) LEDSEEN = last.seq;
  const pl = $('ld_pulse'); if (pl && s.avgClose) { const p = Math.min(100, ((Date.now() / 1000 - (last ? last.close : 0)) / s.avgClose) * 100); pl.style.width = Math.max(0, p) + '%'; }
  const t = (id: string, k: string, v: string, sub: string) => { const e = $(id); if (e) e.innerHTML = `<div class="k">${k}</div><div class="big2">${v}</div><div class="mut" style="font-size:.76rem">${sub}</div>`; };
  const lpm = s.avgClose ? 60 / s.avgClose : null; const busiest = rr.length ? rr.reduce((a, b) => (b.ntx > a.ntx ? b : a)) : null;
  t('ld_t1', 'Ledger', last ? '#' + fm(last.seq) : '–', last ? (s.age != null ? s.age + ' s ago' : '') : 'waiting');
  t('ld_t2', 'Throughput', s.tps != null ? fm(s.tps, 2) + ' tx/s' : '–', lpm ? fm(lpm, 1) + ' ledgers a minute' : '');
  t('ld_t3', 'Busiest ledger', busiest ? fm(busiest.ntx) + ' tx' : '–', busiest ? '#' + fm(busiest.seq) : '');
  t('ld_t4', 'Fee per tx', s.txs ? fm(s.fees / s.txs, 6) + ' LUMA' : '–', 'average, last ' + E.ring.length + ' ledgers');
  const lv = E.ring.slice(-40), types = [...new Set(lv.flatMap(x => [...(E.mixByLed.get(x.seq) || new Map()).keys()]))];
  const mix = $('ld_mix'); if (mix) mix.innerHTML = `<div style="display:flex;gap:3px;align-items:flex-end;height:90px">${lv.map(x => { const m: Map<string, number> = E.mixByLed.get(x.seq) || new Map(), n = Math.max(1, x.ntx); return `<div title="#${x.seq}" style="flex:1 1 0;display:flex;flex-direction:column-reverse;height:${Math.max(6, Math.round((x.ntx / Math.max(1, ...lv.map(y => y.ntx))) * 90))}px;border-radius:3px;overflow:hidden">${[...m.entries()].map(([k, c]) => `<div style="height:${(c / n) * 100}%;background:${tyc(k)}"></div>`).join('')}</div>`; }).join('')}</div>`;
  const lg = $('ld_leg'); if (lg) lg.innerHTML = types.slice(0, 10).map(k => `<span><i style="display:inline-block;width:.6rem;height:.6rem;border-radius:3px;background:${tyc(k)};margin-right:.25rem"></i>${esc(typeLabel(k))}</span>`).join('');
  const sp = $('ld_sp'); if (sp) sp.innerHTML = line(E.ring.slice(-40).map(x => x.ntx), { h: 56, color: '#00ff8c', fill: true, min: 0 }) + `<div class="dxkv" style="margin-top:.4rem"><span class="mut">Fees, last ${E.ring.length}</span><b>${fm(s.fees, 4)} LUMA</b></div><div class="dxkv"><span class="mut">Failed transactions</span><b>${fm(E.failed)}</b></div><div class="dxkv"><span class="mut">Payment volume seen</span><b>${fm(X.vol, 2)} LUMA</b></div>`;
  const ht = $('ld_heat'); if (ht) { const cells: string[] = []; for (let i = 1; i < rr.length; i++) { const d = rr[i].close - rr[i - 1].close, c = d <= 0 ? '#555' : d <= 5 ? '#00ff8c' : d <= 10 ? '#ffb020' : '#ff453a'; cells.push(`<div title="#${rr[i].seq}: ${d}s" style="width:14px;height:14px;border-radius:3px;background:${c};opacity:${d <= 0 ? .4 : .9}"></div>`); } ht.innerHTML = cells.join(''); }
  const bg = $('ld_big'); if (bg) bg.innerHTML = [...E.ring].sort((a, b) => b.ntx - a.ntx).slice(0, 5).map(x => `<div class="dxkv"><span class="mono">#${fm(x.seq)}</span><b>${fm(x.ntx)} tx</b></div>`).join('') || '<span class="mut">Waiting for ledgers…</span>';
  const tx = $('ld_tx'); if (tx) tx.innerHTML = E.feed.slice(0, 18).map(x => `<div class="nhrow"><div class="ic" style="color:${tyc(x.type)}">${icon(x.type)}</div><div style="min-width:0;flex:1"><b>${esc(typeLabel(x.type))}</b> <span class="mut mono" style="font-size:.74rem">${esc(short(x.from, 6, 4))}${x.to ? ' → ' + esc(short(x.to, 6, 4)) : ''}</span></div><div class="mut" style="font-size:.76rem">${esc(x.amt)}</div></div>`).join('') || '<span class="mut">Waiting for transactions…</span>';
}

// ----- Control tab: protection, polling, diagnostics -----
function ctlTab() {
  return `<div class="nhg"><div class="card s6"><div class="k">Protection status</div><div id="ct_st" style="margin-top:.4rem"></div></div>
  <div class="card s6"><div class="k">Network guard (the whole node network)</div><div id="ct_net" style="margin-top:.4rem"></div></div></div>
  <div class="nhg"><div class="card s6"><div class="k">This device</div><div id="ct_set" style="margin-top:.4rem"></div></div>
  <div class="card s6"><div class="k">What the guard does</div><div style="font-size:.84rem;line-height:1.55;margin-top:.4rem"><div>• <b>Honest reports only.</b> If ledger checks fail, the network stalls or answers slow, this device stops reporting to the panel until things look normal.</div><div>• <b>No spam in.</b> The panel admits only a few new devices per address each hour, blocks addresses that keep breaking the rules for longer each time, and refuses new devices while a flood is underway. Devices already online keep working.</div><div>• <b>Impossible numbers.</b> Ledger counters that jump, go backwards or outrun the chain earn strikes. Enough strikes and that device is set aside for an hour: not counted, not paid.</div><div>• <b>Rewards pause</b> during a flood or a quarantine, then resume.</div></div></div></div>
  <div class="nhg"><div class="card s12"><div class="row" style="justify-content:space-between"><div class="k">Event log</div><button class="sm" onclick="window.nh.exportDiag()">Download diagnostics</button></div><div id="ct_log" style="margin-top:.3rem"></div></div></div>`;
}
function drawCtl() {
  const w = weird(), st = $('ct_st'); if (!st) return;
  st.innerHTML = (w.length ? `<div>${pill('Looks wrong', 'crit', true)}</div>${w.map(x => `<div style="margin:.35rem 0;font-size:.84rem">⚠ ${esc(x)}</div>`).join('')}<div class="mut" style="font-size:.78rem">${GS.guard ? 'Reports to the panel are paused until this clears.' : 'Guard is off, so reports keep going.'}</div>` : `<div>${pill('All normal', 'ok', true)}</div><div class="mut" style="font-size:.8rem;margin-top:.4rem">Ledger checks, close times, and answer speed are all in range.</div>`)
    + `<div class="dxkv" style="margin-top:.5rem"><span class="mut">Checked this session</span><b>${fm(E.sessionVerified)}</b></div><div class="dxkv"><span class="mut">Failed checks</span><b>${fm(E.sessionBad)}</b></div><div class="dxkv"><span class="mut">Network errors in a row</span><b>${fm(E.errs)}</b></div>`;
  const gv = OVER && OVER.guard, nt = $('ct_net'); if (nt) nt.innerHTML = gv ? `<div>${gv.lockdown ? pill('Flood protection active', 'warn', true) : pill('Open', 'ok', true)}</div><div class="dxkv" style="margin-top:.5rem"><span class="mut">Devices set aside</span><b>${fm(gv.quarantined)}</b></div><div class="mut" style="font-size:.76rem;margin-top:.4rem">${gv.lockdown ? 'A burst of new devices was detected. New devices are held out for a few minutes.' : 'No unusual traffic.'}</div>` : '<span class="mut">Waiting for the panel…</span>';
  const sw = (on: boolean, fn: string) => `<button class="nhsw ${on ? 'on' : ''}" onclick="${fn}"></button>`;
  const set = $('ct_set'); if (set) set.innerHTML = `<div class="dxkv"><span>Smart guard</span>${sw(GS.guard, 'window.nh.gset(\'guard\')')}</div><div class="dxkv"><span>How often to ask the network</span><span class="row" style="gap:.3rem">${[[1500, 'Fast'], [2500, 'Normal'], [6000, 'Eco']].map(([v, l]) => `<button class="nhchip ${GS.poll === v ? 'on' : ''}" onclick="window.nh.gpoll(${v})">${l}</button>`).join('')}</span></div><div class="dxkv"><span>Light node</span>${sw(L.on, 'window.nh.toggle()')}</div><div class="dxkv"><span>Keep screen awake</span>${sw(L.keepAwake, 'window.nh.awake()')}</div>`;
  const lg = $('ct_log'); if (lg) lg.innerHTML = GEV.length ? GEV.slice(0, 12).map(x => `<div class="dxkv"><span>${esc(x.m)}</span><span class="mut">${esc(new Date(x.t).toLocaleTimeString())}</span></div>`).join('') : '<span class="mut">Nothing unusual has happened this session.</span>';
}

// ----- Network nodes tab: every live partial / validator node on the network, grid or list, click for details -----
interface DNode { badge?: string; streakDays?: number; id: string; name: string; tier: string; role: string; online: boolean; lastSeen: number; state: string; peers: number | null; ledger: number | null; ledgerAge: number | null; uptime: number | null; load: number | null; io: number | null; version: string; uptime24: number | null; since: number; earnedDrops: string; txs: number; peerSpark: number[]; ledgerSpark: number[]; day: number[] }
let DIR: { nodes: DNode[]; total: number; online: number; light: any; lights?: { rg?: string; streakDays?: number; badge?: string; id: string; kind: string; lat: number | null; seq: number; led: number; bad: number; txv: number; up: number; seen: number; wit: number }[] } | null = null, dirAt = 0, dirErr = '', NV: 'grid' | 'list' = (ls('starsky.nodes.view', 'grid') === 'list' ? 'list' : 'grid'), NF = { tier: 'all', q: '', sort: 'online', only: true }, SEL = '';
async function loadDir() { try { DIR = await panel('/api/public/nodes?view=list'); dirErr = ''; } catch (e: any) { dirErr = String(e?.message || e); } dirAt = Date.now(); if (tab === 'net') drawNet(); }
const sparkS = (v: number[], c = '#4f7cff', h = 34) => v && v.length > 1 ? line(v, { h, color: c }) : '<div class="mut" style="font-size:.72rem;height:' + h + 'px">no data yet</div>';
const stCol = (n: DNode) => !n.online ? '#ff453a' : ['full', 'proposing', 'validating'].includes(n.state) ? '#00ff8c' : '#ffb020';
const stTxt = (n: DNode) => !n.online ? 'offline' : ['full', 'proposing', 'validating'].includes(n.state) ? 'synced' : (n.state || 'syncing');
const tierTxt = (t: string) => t === 'validator' ? 'validator' : t === 'partial' ? 'partial' : t;
function netTab() {
  return `${mapCard()}<div class="nhg" id="nh_nsum"></div>
  <div class="card s12" style="grid-column:span 12"><div class="row" style="gap:.6rem;flex-wrap:wrap;align-items:center;justify-content:space-between"><div class="row" style="gap:.4rem;flex-wrap:wrap" id="nh_nchips"></div><div class="row" style="gap:.5rem;flex-wrap:wrap;align-items:center"><input id="nh_nq" placeholder="Search nodes" style="width:11rem" oninput="window.nh.nfilter('q',this.value)"><select id="nh_ns" style="width:auto" onchange="window.nh.nfilter('sort',this.value)"><option value="online">Online first</option><option value="ledger">Newest ledger</option><option value="peers">Most peers</option><option value="uptime">Best uptime</option><option value="earned">Most earned</option><option value="name">Name</option></select><div class="nhseg"><button id="nh_vg" onclick="window.nh.nview('grid')" aria-label="Grid view">▦ Grid</button><button id="nh_vl" onclick="window.nh.nview('list')" aria-label="List view">☰ List</button></div></div></div>
  <div id="nh_nbody" style="margin-top:.9rem"></div></div>
  <div class="nhg"><div class="card s12"><div class="k">Regions</div><div class="mut" style="font-size:.8rem">Where light nodes are. A region with under 5% of them earns a bonus.</div><div id="nh_rg" style="margin-top:.4rem"></div></div></div>
  <div class="nhg"><div class="card s12"><div class="k">Downtime report · last 24 hours</div><div id="nh_dt" style="margin-top:.4rem"></div></div></div>
  ${featOn('board') ? '<div class="nhg"><div class="card s12"><div class="k">Leaderboard · most LUMA earned</div><div id="nh_lb" style="margin-top:.4rem"></div></div></div>' : ''}`;
}
function ndSort(a: DNode, b: DNode) { const k = NF.sort; const n = (x: number | null) => (x == null ? -1 : x); return k === 'name' ? a.name.localeCompare(b.name) : k === 'ledger' ? n(b.ledger) - n(a.ledger) : k === 'peers' ? n(b.peers) - n(a.peers) : k === 'uptime' ? n(b.uptime24) - n(a.uptime24) : k === 'earned' ? Number(b.earnedDrops) - Number(a.earnedDrops) : (Number(b.online) - Number(a.online)) || a.name.localeCompare(b.name); }
function drawNet() {
  const body = $('nh_nbody'); if (!body) return; const sum = $('nh_nsum'), ch = $('nh_nchips'), d = DIR;
  const rgEl = $('nh_rg'); if (rgEl) { const st = NS.regionStats(DIR && DIR.lights ? DIR.lights : []); rgEl.innerHTML = st.length ? st.map(x => `<div class="dxkv"><span class="mut" style="width:2.4rem">${esc(x.rg)}</span><span style="flex:1;margin:0 .6rem;align-self:center;height:8px;border-radius:4px;background:rgba(120,140,180,.15)"><i style="display:block;height:100%;width:${Math.max(2, Math.round(x.pct))}%;border-radius:4px;background:${x.bonus ? '#ffb020' : '#4f7cff'}"></i></span><b>${x.n}</b>${x.bonus ? '<span style="color:#ffb020;font-size:.75rem;margin-left:.4rem">bonus</span>' : ''}</div>`).join('') : '<div class="mut" style="font-size:.85rem">Appears once light nodes report a country.</div>'; }
  const dt = $('nh_dt'); if (dt && d) { const bad = d.nodes.filter(n => !n.online || (n.uptime24 != null && n.uptime24 < 0.95)).sort((a, b) => (a.uptime24 ?? 0) - (b.uptime24 ?? 0));
    dt.innerHTML = bad.length ? bad.map(n => `<div class="dxkv"><span>${esc(n.name)} <span class="mut" style="font-size:.74rem">${esc(tierTxt(n.tier))}</span></span><b style="color:${n.online ? '#ffb020' : '#ff453a'}">${n.online ? 'online' : 'offline'} · ${n.uptime24 != null ? Math.round(n.uptime24 * 100) + '% up' : 'no data'}</b></div>`).join('') : '<div class="mut" style="font-size:.85rem">Every listed node was up at least 95% of the last 24 hours.</div>'; }
  const lb = $('nh_lb'); if (lb && d) { const top = NS.leaderboard(d.nodes, 10), lg = d.nodes.filter(n => n.online && n.ledger != null).map(n => n.ledger as number), tp = lg.length ? Math.max(...lg) : null;
    lb.innerHTML = top.length ? top.map((n, i) => `<button class="nhrow" style="display:flex;width:100%;gap:.7rem;align-items:center;background:none;border:0;color:inherit;font:inherit;text-align:left;padding:.35rem 0;cursor:pointer" onclick="window.nh.mapOpen('${esc(n.id)}')"><b style="width:1.6rem;color:${i < 3 ? '#ffb020' : '#9aa3b2'}">${i + 1}</b><span style="flex:1">${esc(n.name)} <span class="mut" style="font-size:.74rem">${esc(tierTxt(n.tier))}</span> ${badgeHtml(n.badge, n.streakDays)}</span><span class="mut" style="font-size:.78rem">score ${NS.nodeScore(n, tp).score}</span><b>${fm(Number(n.earnedDrops) / 1e6, 2)} LUMA</b></button>`).join('') : '<div class="mut" style="font-size:.85rem">No nodes yet.</div>'; }
  const vg = $('nh_vg'), vl = $('nh_vl'); if (vg) vg.className = NV === 'grid' ? 'on' : ''; if (vl) vl.className = NV === 'list' ? 'on' : '';
  if (!d) { body.innerHTML = dirErr ? `<div class="mut" style="padding:1rem">${esc(dirErr)}</div>` : '<div class="nhskel"></div><div class="nhskel"></div><div class="nhskel"></div>'; return; }
  const part = d.nodes.filter(x => x.tier === 'partial'), val = d.nodes.filter(x => x.tier !== 'partial'), pOn = part.filter(x => x.online).length, vOn = val.filter(x => x.online).length, ledgers = d.nodes.filter(x => x.online && x.ledger != null).map(x => x.ledger as number), top = ledgers.length ? Math.max(...ledgers) : null;
  if (sum) sum.innerHTML = [['Partial nodes online', `${fm(pOn)}<small class="mut"> / ${fm(part.length)}</small>`, 'free, paid per transaction'], ['Validator nodes online', `${fm(vOn)}<small class="mut"> / ${fm(val.length)}</small>`, 'consensus nodes'], ['Light nodes online', fm(d.light ? d.light.online : 0), d.light ? fm(d.light.total) + ' devices this week' : ''], ['Highest ledger', top != null ? '#' + fm(top) : '–', 'reported by nodes']].map(([k, v, sub]) => `<div class="s3 tile kvt"><div class="k">${k}</div><div class="big2">${v}</div><div class="mut" style="font-size:.76rem">${sub}</div></div>`).join('');
  const chip = (k: string, t: string, n: number) => `<button class="nhchip ${NF.tier === k ? 'on' : ''}" onclick="window.nh.nfilter('tier','${k}')">${t} <b>${n}</b></button>`;
  if (ch) ch.innerHTML = chip('all', 'All', d.nodes.length) + chip('partial', 'Partial', part.length) + chip('validator', 'Validators', val.length) + `<button class="nhchip ${NF.only ? 'on' : ''}" onclick="window.nh.nfilter('only',${NF.only ? 'false' : 'true'})">● Live only</button>`;
  const q = NF.q.trim().toLowerCase(); const list = d.nodes.filter(x => (NF.tier === 'all' || (NF.tier === 'partial' ? x.tier === 'partial' : x.tier !== 'partial')) && (!NF.only || x.online) && (!q || x.name.toLowerCase().includes(q) || x.id.includes(q))).sort(ndSort);
  if (!list.length) { body.innerHTML = `<div class="mut" style="padding:1.4rem;text-align:center;font-size:.9rem">${d.nodes.length ? 'No nodes match this filter.' + (NF.only ? ' Switch off <b>Live only</b> to see offline nodes too.' : '') : 'No free or validator nodes have joined yet. Be the first: <a href="#" onclick="window.nh.tab(\'run\');return false">Run a node</a>.'}</div>`; return; }
  const nodeTop = top;
  if (NV === 'grid') body.innerHTML = `<div class="nhcards">${list.map(x => { const lag = nodeTop != null && x.ledger != null ? Math.max(0, nodeTop - x.ledger) : null; return `<button class="nhnc" onclick="window.nh.open('${x.id}')" style="--c:${stCol(x)}"><div class="row" style="justify-content:space-between;align-items:center;gap:.4rem"><b class="nhname">${esc(x.name)}</b><span class="nhdot" style="background:${stCol(x)}"></span></div><div class="mut" style="font-size:.72rem;text-align:left">${esc(tierTxt(x.tier))} node · ${esc(stTxt(x))}</div><div class="nhspark">${sparkS(x.peerSpark)}</div><div class="nhkv"><span><i>Ledger</i><b>${x.ledger != null ? '#' + fm(x.ledger) : '–'}</b></span><span><i>Peers</i><b>${x.peers != null ? fm(x.peers) : '–'}</b></span><span><i>Uptime</i><b>${x.uptime24 != null ? x.uptime24 + '%' : '–'}</b></span></div>${lag != null && lag > 5 ? `<div class="mut" style="font-size:.7rem;text-align:left">${fm(lag)} ledgers behind</div>` : ''}</button>`; }).join('')}</div>`;
  else body.innerHTML = `<div style="overflow:auto"><table class="dxt nhlist" style="width:100%;min-width:40rem"><thead><tr><th>Node</th><th>Type</th><th>Status</th><th class="r">Ledger</th><th class="r">Peers</th><th class="r">Uptime 24h</th><th>Running</th><th class="r">Earned</th><th>Trend</th></tr></thead><tbody>${list.map(x => `<tr onclick="window.nh.open('${x.id}')" style="cursor:pointer"><td><b>${esc(x.name)}</b></td><td>${esc(tierTxt(x.tier))}</td><td><span class="nhdot" style="background:${stCol(x)}"></span> ${esc(stTxt(x))}</td><td class="r mono">${x.ledger != null ? '#' + fm(x.ledger) : '–'}</td><td class="r">${x.peers != null ? fm(x.peers) : '–'}</td><td class="r">${x.uptime24 != null ? x.uptime24 + '%' : '–'}</td><td>${x.uptime ? dur(x.uptime) : '–'}</td><td class="r">${fm(Number(x.earnedDrops) / 1e6, 2)} LUMA</td><td style="width:7rem">${sparkS(x.peerSpark, '#4f7cff', 22)}</td></tr>`).join('')}</tbody></table></div>`;
}
function openNode(id: string) {
  const x = DIR && DIR.nodes.find(n => n.id === id); if (!x) return; SEL = id; const ledgers = DIR!.nodes.filter(n => n.online && n.ledger != null).map(n => n.ledger as number), top = ledgers.length ? Math.max(...ledgers) : null, lag = top != null && x.ledger != null ? Math.max(0, top - x.ledger) : null;
  const rank = [...DIR!.nodes].sort((a, b) => Number(b.earnedDrops) - Number(a.earnedDrops)).findIndex(n => n.id === id) + 1;
  const kv = (k: string, v: string, sub = '') => `<div class="tile"><div class="k">${k}</div><div class="big2" style="font-size:1.3rem">${v}</div><div class="mut" style="font-size:.74rem">${sub}</div></div>`;
  const day = x.day.length ? x.day.map(b => `<i title="${Math.round(b * 100)}%" style="height:${6 + b * 38}px;background:${b > 0.98 ? '#34d399' : b > 0.5 ? '#fbbf24' : '#f87171'}"></i>`).join('') : '';
  const html = `<div class="nhdrawer" onclick="if(event.target===this)window.nh.close()"><div class="nhpanel" role="dialog" aria-label="${esc(x.name)}"><div class="row" style="justify-content:space-between;align-items:flex-start;gap:.6rem"><div><div class="nhbig" style="font-size:1.5rem">${esc(x.name)}</div><div class="mut" style="font-size:.78rem">${esc(tierTxt(x.tier))} node · ${esc(x.role)} · ID ${esc(x.id)}</div></div><button class="ghost" onclick="window.nh.close()" aria-label="Close">✕</button></div>
    <div style="margin:.6rem 0">${pill(x.online ? (stTxt(x) === 'synced' ? 'Synced and working' : (stTxt(x) === 'syncing' ? 'Syncing' : 'Syncing (' + stTxt(x) + ')')) : 'Offline · last seen ' + (x.lastSeen ? dur((Date.now() - x.lastSeen) / 1000) + ' ago' : 'never'), !x.online ? 'crit' : stTxt(x) === 'synced' ? 'ok' : 'warn', x.online)}</div>
    <div class="nhcards" style="grid-template-columns:repeat(auto-fit,minmax(9rem,1fr))">${kv('Ledger', x.ledger != null ? '#' + fm(x.ledger) : '–', lag != null ? (lag <= 5 ? 'in step with the network' : fm(lag) + ' behind the highest') : '')}${(() => { const sc = NS.nodeScore(x, top); return kv('Reliability', sc.score + ' / 100', sc.parts.map(p => p.k + ' ' + p.v + '/' + p.max).join(' · ')); })()}${kv('Uptime streak', (x.streakDays ?? 0) + ' days', x.badge ? x.badge + ' badge' : 'Bronze at 7 days')}${kv('Ledger age', x.ledgerAge != null ? dur(x.ledgerAge) : '–', 'on the node')}${kv('Peers', x.peers != null ? fm(x.peers) : '–', 'connected')}${kv('Uptime 24h', x.uptime24 != null ? x.uptime24 + '%' : '–', 'from its own reports')}${kv('Running', x.uptime ? dur(x.uptime) : '–', 'since last restart')}${kv('Version', esc(String(x.version || '–').replace(/^.*?(\d)/, '$1')), 'node software')}${kv('Load', x.load != null ? fm(x.load, 2) : '–', 'load factor')}${kv('Disk', x.io != null ? x.io + ' ms' : '–', 'IO latency')}${kv('Earned', fm(Number(x.earnedDrops) / 1e6, 4) + ' LUMA', fm(x.txs) + ' transactions' + (rank && Number(x.earnedDrops) > 0 ? ' · #' + rank + ' earner' : ''))}${kv('Joined', x.since ? new Date(x.since).toLocaleDateString() : '–', 'first report')}</div>
    <div class="nhcards" style="grid-template-columns:repeat(auto-fit,minmax(14rem,1fr));margin-top:.8rem"><div class="tile"><div class="k">Peers over time</div>${sparkS(x.peerSpark, '#4f7cff', 70)}</div><div class="tile"><div class="k">Ledger progress</div>${sparkS(x.ledgerSpark, '#00ff8c', 70)}</div><div class="tile"><div class="k">Last 24 hours online</div><div class="nhmini" style="height:3rem">${day || '<span class="mut" style="font-size:.8rem">Collecting…</span>'}</div></div></div>
    <p class="mut" style="font-size:.76rem;margin:.8rem 0 0">${x.tier === 'partial' ? 'A free partial node: a real node that verifies every ledger and transaction it receives and serves its own RPC. It is paid per transaction while it is online and synced.' : 'A validator node: it verifies like every node, also votes in consensus, and earns per transaction. Approved by the operator.'} Everything here comes from the node's own status reports; no addresses or keys are shown.</p></div></div>`;
  const e = document.createElement('div'); e.id = 'nh_dr'; e.innerHTML = html; document.getElementById('nh_dr')?.remove(); (document.getElementById('nh') || document.body).appendChild(e);
}

// ----- My nodes tab -----
interface Mine { id: string; key: string; name: string; net: string; at: number }
const MK = 'starsky.nodes.mine';
let MINE: Mine[] = ls(MK, []), MV: Record<string, any> = {}, mineBusy = false;
function mineTab() {
  return `<div class="nhg" id="nh_fleet"></div>
  <div class="nhg"><div class="card s12" style="grid-column:span 12"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:.5rem"><div><div class="k" style="margin:0">Your nodes</div><div class="mut" style="font-size:.8rem">Partial and custom nodes report their own status every 30 seconds. Works from any phone: no open ports needed.</div></div><button class="ghost" onclick="window.nh.tab('run')">Set up another</button></div><div id="nh_mine"></div>
  <div class="row" style="gap:.5rem;flex-wrap:wrap;margin-top:.9rem"><input id="nh_pair" class="grow" placeholder="Pairing code from your other device (id:key)"><button onclick="window.nh.pair()">Add node</button></div><div id="nh_pm" class="mut" style="font-size:.8rem;margin-top:.3rem"></div></div></div>
  <div class="nhg"><div class="card s12" style="grid-column:span 12"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:.5rem"><div class="k" style="margin:0">This device: light node</div><span id="nh_lstate"></span></div><div id="nh_me" style="margin-top:.3rem"></div>
  <div class="nhg" style="margin:.7rem 0 0"><div class="tile s4"><div class="k">Transactions per ledger</div>${line(E.ring.slice(-60).map(x => x.ntx), { h: 70 })}</div><div class="tile s4"><div class="k">Answer time (ms)</div>${line(E.latHist.map(x => (x > 0 ? x : null)), { h: 70, color: '#ffb020', min: 0 })}</div><div class="tile s4"><div class="k">Device</div><div class="dxkv"><span class="mut">Type</span><b>${esc(L.kind)}</b></div><div class="dxkv"><span class="mut">Name</span><b>${esc(L.name || 'This device')}</b></div><div class="dxkv"><span class="mut">First started</span><b>${L.first ? new Date(L.first).toLocaleDateString() : '–'}</b></div><div class="dxkv"><span class="mut">Total checked</span><b>${fm(L.verified)}</b></div><div class="dxkv"><span class="mut">Hash mode</span><b>${E.hashMode === 'yes' ? 'full' : E.hashMode === 'no' ? 'chain link' : '…'}</b></div></div></div></div></div>
  <div class="nhg"><div class="card s12" style="grid-column:span 12"><div class="k">Node types</div><div style="overflow:auto"><table class="dxt" style="width:100%;min-width:34rem"><thead><tr><th>Type</th><th>Where</th><th>Cost</th><th>Rewards</th><th>What it does</th></tr></thead><tbody><tr><td><b>Light</b></td><td>Phone or browser</td><td class="up">Free</td><td class="up">For time verifying</td><td>Verifies every ledger and its transactions, counted on the node map, rewards you collect with your wallet</td></tr><tr><td><b>Partial</b></td><td>Mac, PC, Pi, server</td><td class="up">Free</td><td class="up">Per transaction</td><td>Real node: syncs, serves RPC, reports status</td></tr><tr><td><b>Custom</b></td><td>Your choice</td><td class="up">Free</td><td class="up">Per transaction</td><td>Your own name, network and settings, same reporter</td></tr><tr><td><b>Validator</b></td><td>Always-on server</td><td>$10,000</td><td class="up">Per transaction</td><td>Also votes in consensus, operator approved</td></tr></tbody></table></div></div></div>`;
}
async function refreshMine() {
  if (mineBusy) return; mineBusy = true;
  try { await Promise.all(MINE.filter(m => m.net === which()).map(async m => { try { MV[m.id] = await panel('/api/public/nodes?view=node&id=' + encodeURIComponent(m.id) + '&key=' + encodeURIComponent(m.key)); } catch (e: any) { MV[m.id] = { error: String(e?.message || e) }; } })); } finally { mineBusy = false; }
  drawMine(); const w = $('nh_pst'); if (w && PN) w.innerHTML = stageTracker(MV[PN.id]);
}
function dailyBars(hrs: any[]) { const days: number[] = []; for (let i = 0; i < hrs.length; i += 24) { const c = hrs.slice(i, i + 24); const n = c.reduce((t, h) => t + (h.n || 0), 0), up = c.reduce((t, h) => t + (h.up || 0), 0); days.push(n ? up / n : 0); } return days.slice(-7); }
function drawMine() {
  const el = $('nh_mine'); if (!el) return; const list = MINE.filter(m => m.net === which());
  const fl = $('nh_fleet'); if (fl) { const vs = list.map(m => MV[m.id]).filter(v => v && !v.error), on = vs.filter(v => v.online).length, ups = vs.filter(v => v.uptime24 != null).map(v => v.uptime24), peers = vs.reduce((t, v) => t + (v.last ? v.last.p : 0), 0), ups24 = ups.length ? ups.reduce((a, b) => a + b, 0) / ups.length : null;
    fl.innerHTML = [['Nodes', fm(list.length + (L.on ? 1 : 0)), `${list.length} partial/custom${L.on ? ' + this device' : ''}`], ['Online now', fm(on + (L.on ? 1 : 0)), list.length ? `${fm(list.length - on)} offline` : 'start one below'], ['Average uptime', ups24 != null ? fm(ups24, 1) + '%' : '–', 'last 24 hours'], ['Peers connected', fm(peers), 'across your nodes']].map(([k, v, sub]) => `<div class="s3 tile kvt"><div class="k">${k}</div><div class="big2">${v}</div><div class="mut" style="font-size:.76rem">${sub}</div></div>`).join(''); }
  const ls_ = $('nh_lstate'); if (ls_) ls_.innerHTML = L.on ? pill('Running', 'ok', true) : pill('Off', 'mut');
  if (!list.length) { el.innerHTML = '<div class="mut" style="padding:1rem 0;font-size:.88rem">No partial nodes yet. Tap <b>Set up another</b> (it takes one tap), or paste a pairing code below to watch a node from this phone.</div>'; return; }
  el.innerHTML = list.map(m => {
    const v = MV[m.id]; if (!v) return `<div class="lpcard" style="margin-top:.8rem"><b>${esc(m.name)}</b> <span class="mut">loading…</span></div>`;
    if (v.error) return `<div class="lpcard" style="margin-top:.8rem"><div class="row" style="justify-content:space-between"><b>${esc(m.name)}</b>${pill('Cannot read', 'crit')}</div><div class="mut" style="font-size:.82rem;margin:.4rem 0">${esc(v.error)}</div><button class="sm ghost" onclick="window.nh.rm('${m.id}')">Remove</button></div>`;
    const l = v.last, good = v.online && l && ['full', 'proposing', 'validating'].includes(l.st), net = E.last, lag = l && net ? Math.max(0, net - l.q) : null, samples: any[] = v.samples || [];
    const st = !v.online ? pill(v.lastSeen ? 'Offline · last seen ' + dur((Date.now() - v.lastSeen) / 1000) + ' ago' : 'Waiting for the first report', v.lastSeen ? 'crit' : 'warn') : good ? pill('Synced and working', 'ok', true) : pill('Syncing (' + (l ? l.st : '?') + ')', 'warn', true);
    const setup = !v.online && v.stage ? `<div class="tile" style="margin-top:.6rem"><div class="k">Setup progress</div>${stageTracker(v)}</div>` : '', days = dailyBars(v.hours || []), tier = String(v.tier || 'partial'), rw = v.reward || null;
    const inc: string[] = []; for (let i = 1; i < samples.length; i++) { const gap = samples[i].t - samples[i - 1].t; if (gap > 90e3) inc.push(`<div class="nhrow"><div class="ic">⏸</div><div style="flex:1">No reports for ${dur(gap / 1000)}</div><div class="mut" style="font-size:.74rem">${new Date(samples[i - 1].t).toLocaleTimeString()}</div></div>`); else if (samples[i].st !== samples[i - 1].st) inc.push(`<div class="nhrow"><div class="ic">↻</div><div style="flex:1">State ${esc(samples[i - 1].st)} → <b>${esc(samples[i].st)}</b></div><div class="mut" style="font-size:.74rem">${new Date(samples[i].t).toLocaleTimeString()}</div></div>`); }
    const age = l && l.a != null ? l.a : null, w = Math.round(samples.length * 0.5);
    return `<div class="lpcard nhnode" style="margin-top:.9rem"><div class="row" style="justify-content:space-between;gap:.6rem;flex-wrap:wrap;align-items:center"><div><b style="font-size:1.08rem">${esc(m.name)}</b> <span class="nhtag">${esc(tier)} node</span><div class="mut mono" style="font-size:.7rem">${esc(m.id)}</div></div>${st}</div>
      ${setup}<div class="pgrid" style="margin-top:.7rem;grid-template-columns:repeat(auto-fit,minmax(8.2rem,1fr))">${tile('Ledger', l ? '#' + fm(l.q) : '–', lag != null ? (lag <= 5 ? 'in step with the network' : fm(lag) + ' behind') : '')}${tile('Ledger age', age != null ? dur(age) : '–', 'on the node')}${tile('Peers', l ? fm(l.p) : '–', l && l.p < 3 ? 'aim for 3 or more' : 'connected')}${tile('State', l ? esc(l.st) : '–', 'server state')}${tile('Uptime 24h', v.uptime24 != null ? v.uptime24 + '%' : '–', '7 days: ' + (v.uptime7d != null ? v.uptime7d + '%' : '–'))}${tile('Running', l && l.u ? dur(l.u) : '–', l ? 'version ' + esc(String(l.v || '').replace(/^.*?(\d)/, '$1')) : '')}${tile('Load', l && l.l != null ? fm(l.l, 2) : '–', 'load factor')}${tile('Disk', l && l.io != null ? l.io + ' ms' : '–', 'IO latency')}${tile('Earned', rw ? fm(Number(rw.earnedDrops || 0) / 1e6, 4) + ' LUMA' : '–', rw ? fm(rw.txs) + ' transactions' : '')}${tile('Earning now', rw ? (rw.earning ? 'Yes' : rw.address ? 'Paused' : 'No address') : '–', rw && rw.address ? 'to ' + esc(short(ctx.show ? ctx.show(rw.address) : rw.address, 6, 4)) : 'tap Change reward address')}</div>
      <div class="pgrid" style="margin-top:.7rem;grid-template-columns:repeat(auto-fit,minmax(14rem,1fr))"><div class="tile"><div class="k">Peers (last ${w} min)</div>${line(samples.map(x => x.p), { h: 70, color: '#4f7cff', min: 0 })}</div><div class="tile"><div class="k">Load factor</div>${line(samples.map(x => x.l), { h: 70, color: '#ffb020', min: 0 })}</div><div class="tile"><div class="k">Disk latency (ms)</div>${line(samples.map(x => x.io), { h: 70, color: '#9b5cff', min: 0 })}</div><div class="tile"><div class="k">Ledger progress</div>${line(samples.map(x => x.q), { h: 70, color: '#00ff8c' })}</div>
      <div class="tile"><div class="k">Last 7 days online</div><div class="nhmini" style="height:3rem">${days.length ? days.map((b: number) => `<i title="${Math.round(b * 100)}%" style="height:${6 + b * 38}px;background:${b > 0.98 ? '#34d399' : b > 0.5 ? '#fbbf24' : '#f87171'}"></i>`).join('') : '<span class="mut" style="font-size:.8rem">Collecting…</span>'}</div></div>
      <div class="tile"><div class="k">Events</div><div class="nhfeed" style="max-height:7rem">${inc.length ? inc.slice(-12).reverse().join('') : '<div class="mut" style="font-size:.8rem">No interruptions recorded.</div>'}</div></div></div>
      <div class="row" style="gap:.5rem;flex-wrap:wrap;margin-top:.7rem">${kindOf() === 'desktop' ? `<button class="sm pri" onclick="window.nh.install('${m.id}')">Install on this computer</button>` : ''}<button class="sm" onclick="window.nh.copyPair('${m.id}')">Copy pairing code</button><button class="sm" onclick="window.nh.rename('${m.id}')">Rename</button><button class="sm" onclick="window.nh.setAddr('${m.id}')">Change reward address</button><button class="sm ghost" onclick="window.nh.rm('${m.id}')">Remove from this device</button></div></div>`;
  }).join('');
}

// ----- Run a node tab -----
let PN: { id: string; key: string; name: string } | null = null, PMSG = '';
function runTab() {
  const kind = kindOf(), phone = kind !== 'desktop';
  return `<div class="nhg"><div class="nhtier free s4"><div class="k">Light node</div><div class="nhbig">Free</div><p class="mut" style="font-size:.86rem">Runs right here, on ${phone ? 'your phone' : 'this device'}. No install, no account.</p>
    <ul style="margin:.4rem 0 .8rem;padding-left:1.1rem;font-size:.84rem;line-height:1.6"><li>Checks every ledger: recomputes its hash, rebuilds its transaction proof and links it to the one before</li><li>Reports what it verified so the network can cross-check it</li><li>Counted on the network's node map</li><li><b style="color:#00ff8c">Earns a little LUMA</b> while it verifies: you collect it with your wallet</li><li>Live charts and activity, like this page</li><li>Keeps your screen awake while it runs</li></ul>
    <label class="mut" style="font-size:.8rem">Device name <input id="nh_nm" value="${esc(L.name)}" placeholder="${phone ? 'My phone' : 'My laptop'}" style="width:100%;margin:.2rem 0 .6rem"></label>
    <button class="pri acc" style="width:100%" onclick="window.nh.toggle()">${L.on ? 'Light node is ON · tap to stop' : 'Start light node'}</button>
    <div class="mut" style="font-size:.74rem;margin-top:.6rem">It keeps running while Starsky is open. On a phone use <b>Add to Home Screen</b> and leave Starsky open on a charger. It stops when the page is closed.</div></div>
  <div class="nhtier free s8"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:.4rem"><div><div class="k">Partial node</div><div class="nhbig">Free</div></div>${pill('Real node software', 'ok')}</div>
    <p class="mut" style="font-size:.86rem">The real LUMA node on a laptop, Mac, Raspberry Pi or server. It syncs recent history, serves your own RPC and WebSocket and helps the network stay online. It verifies every ledger and transaction itself and <b style="color:#00ff8c">earns LUMA for every transaction</b> while it is online and synced, paid automatically to your active wallet. You watch it from any phone.</p>
    <button class="pri acc" style="width:100%;padding:.9rem;font-size:1.02rem" onclick="window.nh.createPartial(this)">Set up my free partial node</button>
    <div class="mut" style="font-size:.78rem;margin:.4rem 0">One tap. No address, no form: the name, network and keys are made for you, rewards are paid to your active wallet, and an installer for your computer downloads automatically. It sets up Docker and the node in the background.</div>
    <details class="nhadv"><summary>Customize (optional)</summary><div class="row" style="gap:.5rem;flex-wrap:wrap;margin-top:.5rem"><input id="nh_pname" class="grow" placeholder="Node name (blank = automatic)" maxlength="60"><select id="nh_pnet" style="width:auto"><option value="main" ${which() === 'main' ? 'selected' : ''}>Mainnet</option><option value="test" ${which() === 'test' ? 'selected' : ''}>Testnet</option></select></div>
    <label style="display:flex;gap:.5rem;align-items:center;margin:.6rem 0;font-size:.84rem"><input type="checkbox" id="nh_pclose" checked style="width:auto"> Replace any older LUMA node containers on that computer</label></details>
    <div id="nh_pmsg" class="mut" style="font-size:.84rem;margin-top:.5rem">${esc(PMSG)}</div><div id="nh_pout">${PN ? partialOut() : ''}</div>
    <div class="nhstep"><b class="n">1</b><div style="font-size:.84rem"><b>Needs:</b> a Mac, Windows PC, Linux computer or Raspberry Pi 4/5 (64-bit) with about 2 CPU cores, 4 GB RAM, 20 GB free disk and internet. Docker is installed for you. Phones cannot run the full node software: your phone runs a light node and watches the partial node.</div></div></div></div>
  <div class="nhg"><div class="nhtier s12" style="grid-column:span 12"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:.4rem"><div><div class="k">Validator node</div><div class="nhbig">$10,000 <small class="mut" style="font-size:.9rem;font-weight:600">one-time</small></div></div>${pill('Earns rewards', 'warn')}</div>
    <p class="mut" style="font-size:.86rem;margin:.2rem 0 1rem">Every node type earns rewards: light nodes for verifying time, partial nodes per transaction. Validators earn per transaction too and also vote in consensus, so they are approved by the operator and need an always-on server. Everything below is for validators: the fee, the earnings estimate, requirements and the request.</p>
    <div id="rn_wrap">${RunNode.shell()}</div></div></div>`;
}

// ───────────────────────── light-node rewards ─────────────────────────
// A light node earns a small, capped reward for the minutes it really verifies new ledgers. The panel decides what is owed; this page only shows it and,
// to collect, signs a one-time message with the wallet's own key (nothing else leaves the wallet).
interface LRv { ok: boolean; addr: string; earn: number; life: number; today: number; hist: { d: string; v: number }[]; pays: { id: string; t: number; amount: number; state: string; tx: string; to: string }[]; ntx: number; verified: number; cfg: { on: boolean; perHour: number; devDay: number; minPay: number; cooldownSec: number }; budgetLeftToday: number; wit?: number; region?: string; regionBonus?: boolean; streakDays?: number; badge?: string; wrong?: number; txv?: number; txbad?: number; witness?: { ledgers: number; last: number; devices: number; checked: number; agree: number; disagree: number } }
let DENSE = !!ls('starsky.nodes.dense', false); const ALERT_K = 'starsky.nodes.alerts';
const X = { vol: 0, big: 0, payN: 0, lastAuto: 0, ftype: 'all', fq: '' };
let LR: LRv | null = null, LRat = 0, LRerr = '', LRbusy = false, LRmsg = '';
const acctL = (): string => { try { const a = ctx.account(); return a ? String(ctx.show(a)) : ''; } catch { return ''; } };
const acct = (): string => { try { const a = ctx.account(); return a ? String(a) : ''; } catch { return ''; } };
const walletOf = (): { seed: string; classic: string } | null => {
  const addr = acct(); if (!addr) return null;
  const w = ctx.wallets().find((x: any) => { try { return ctx.toClassic(x.address) === addr && x.type !== 'xrpl'; } catch { return false; } });
  return w && w.seed ? { seed: w.seed, classic: addr } : null;
};
async function loadLR(retry = true) { try { const r = await panel('/api/public/nodes?view=light&id=' + encodeURIComponent(L.id)); if (r && r.ok) { LR = r; LRat = Date.now(); LRerr = ''; } else LRerr = String((r && r.error) || ''); } catch (e: any) { LRerr = String(e?.message || e); if (retry && /not checked in/.test(LRerr) && L.on) { await beat(); return loadLR(false); } } if (mounted && tab === 'light') drawLight(); }
const lrRate = () => (LR && LR.cfg.on && L.on && E.errs < 2 && !E.sessionBad ? LR.cfg.perHour / 3600 : 0);
const lrNow = () => { if (!LR) return 0; const left = Math.max(0, LR.cfg.devDay - LR.today); return LR.earn + Math.min(left, lrRate() * Math.max(0, (Date.now() - LRat) / 1000)); };
const AUTO_K = 'starsky.light.auto'; const autoOn = () => !!ls(AUTO_K, false);
function tickAlerts() {
  if (!ls(ALERT_K, false) || !L.on) return; const note = (t: string) => { toast(t); try { if ('Notification' in window && Notification.permission === 'granted' && document.hidden) new Notification('LUMA light node', { body: t }); } catch { /* notifications blocked */ } };
  const down = E.errs >= 3; if (down && !(X as any).down) { (X as any).down = true; note('Your light node lost the network connection.'); } else if (!down && (X as any).down) { (X as any).down = false; note('Your light node is back online.'); }
  const rd = !!LR && LR.earn >= LR.cfg.minPay; if (rd && !(X as any).rd) { (X as any).rd = true; note('A light node reward is ready to collect.'); } else if (!rd) (X as any).rd = false;
}
function tickLR() { tickAlerts(); if (autoOn() && LR && !LRbusy && L.on && LR.earn >= LR.cfg.minPay && Date.now() - X.lastAuto > 600e3 && walletOf()) { X.lastAuto = Date.now(); void lrCollect(); } const b = $('nh_lr_big'); if (b && LR) b.textContent = lrNow().toFixed(6); const p = $('nh_lr_bar'); if (p && LR) p.style.width = Math.min(100, (lrNow() / LR.cfg.minPay) * 100) + '%'; }
async function lrCollect() {
  if (LRbusy) return; const w = walletOf(); if (!w) { LRmsg = 'Connect a wallet with a seed phrase in Starsky (the L… address you want paid), then collect.'; drawLight(); return; }
  LRbusy = true; LRmsg = 'Checking…'; drawLight();
  try { await beat();
    const post = async (b: any) => (await (await fetch(pbase() + '/api/public/nodes/lreward', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(b) })).json());
    const ch = await post({ op: 'challenge', id: L.id, address: w.classic }); if (!ch.ok) throw new Error(ch.error || 'Collecting could not start.');
    LRmsg = 'Signing with your wallet…'; drawLight();
    const kw = xrpl.Wallet.fromSeed(w.seed); if (kw.classicAddress !== w.classic) throw new Error("This wallet's key does not match its address.");
    const hx = Array.from(new TextEncoder().encode(ch.message)).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
    LRmsg = 'Sending your LUMA…'; drawLight();
    const r = await post({ op: 'collect', id: ch.id, publicKey: kw.publicKey, signature: sign(hx, kw.privateKey) }); if (!r.ok) throw new Error(r.error || 'The collect was not accepted.');
    LRmsg = r.pending ? (r.note || 'Saved, it will be paid automatically.') : `Collected ${fm(r.amount, 4)} LUMA. It is in your wallet.`; toast(r.pending ? 'Reward saved, paying shortly' : 'Light node reward collected', false); try { ctx.rerender(); } catch { /* page refresh not needed */ }
  } catch (e: any) { LRmsg = String(e?.message || e); }
  LRbusy = false; await loadLR(); drawLight(); setTimeout(() => { LRmsg = ''; if (mounted && tab === 'light') drawLight(); }, 9000);
}
function lightTab() {
  return `<details class="card nhlh" open style="margin-bottom:1rem"><summary class="k" style="cursor:pointer">What is a light node?</summary>
    <div class="nhflow"><div class="st"><span class="dot"></span><b>1 · Asks</b><p>Every few seconds your device asks the network for the newest ledger.</p></div><i></i>
    <div class="st"><span class="dot"></span><b>2 · Checks</b><p>It rebuilds each ledger's hash and its transaction proof itself and checks that it links to the one before, then reports what it verified so the network can cross-check it. A tampered ledger fails the check.</p></div><i></i>
    <div class="st"><span class="dot"></span><b>3 · Earns</b><p>It verifies every ledger and watches its transactions. Every minute it really verifies new ledgers it earns LUMA. You collect it with your wallet, or switch on auto-collect.</p></div></div>
    <div class="mut" style="font-size:.8rem" id="nh_lr_rules"></div></details>
  <div class="nhg"><div class="card s4" id="nh_lr_card"></div>
    <div class="s4 nhkp"><div class="tile kvt" id="nh_k1"></div><div class="tile kvt" id="nh_k2"></div><div class="tile kvt" id="nh_k3"></div><div class="tile kvt" id="nh_k4"></div></div>
    <div class="card s4"><div class="k">Is my node earning right now?</div><div id="nh_lr_diag" style="margin-top:.4rem"></div></div></div>
  <div class="nhg"><div class="card s12" style="grid-column:span 12"><div class="k">How your node helps the network</div><div id="nh_lr_help" style="margin-top:.5rem"></div></div></div>
  <div class="nhg"><div class="card s8"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:.4rem"><div class="k">Ledger checks · one square per ledger</div><span class="mut" style="font-size:.76rem" id="nh_lr_heatn"></span></div><div id="nh_lr_heat" class="nhheat"></div>
      <div class="k" style="margin-top:1rem">Answer time spread (ms)</div><div id="nh_lr_hist"></div><div class="mut" style="font-size:.76rem" id="nh_lr_histn"></div></div>
    <div class="card s4"><div class="k">Milestones</div><div id="nh_lr_ach" style="margin-top:.3rem"></div></div></div>
  <div class="nhg"><div class="card s8"><div class="row" style="justify-content:space-between"><div class="k">Transactions your node verified</div><span class="mut" style="font-size:.76rem" id="nh_lr_txn"></span></div><div id="nh_lr_fbar" class="row" style="gap:.35rem;flex-wrap:wrap;margin:.4rem 0"></div><div class="nhfeed" id="nh_lr_feed" style="margin-top:.3rem"></div></div>
    <div class="card s4"><div class="k">Earnings forecast</div><div id="nh_lr_fc" style="margin-top:.3rem"></div><div class="k" style="margin-top:1rem">Network money you saw move</div><div id="nh_lr_vol" style="margin-top:.3rem"></div></div></div>
  <div class="nhg"><div class="card s4"><div class="k">Earned per day</div><div id="nh_lr_days"></div><div class="k" style="margin-top:.8rem">Total earned over time</div><div id="nh_lr_cum"></div></div>
    <div class="card s8"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:.4rem"><div class="k">Verified ledgers</div><div class="row" style="gap:.4rem"><button class="ghost" onclick="window.nh.csv('ledgers')">Export CSV</button><button class="ghost" onclick="window.nh.csv('txs')">Export transactions</button></div></div><div style="overflow:auto"><table class="dxt" style="width:100%;min-width:34rem"><thead><tr><th>Ledger</th><th>Hash</th><th>Closed</th><th class="r">Transactions</th><th>Check</th></tr></thead><tbody id="nh_lr_log"></tbody></table></div></div></div>
  <div class="nhg"><div class="card s6"><div class="k">Reward payments</div><div id="nh_lr_pays" style="margin-top:.3rem"></div></div><div class="card s6"><div class="k">Settings for this light node</div><div id="nh_lr_set" style="margin-top:.4rem"></div></div></div>`;
}
function pct(a: number[], q: number) { const v = a.filter(x => x > 0).sort((x, y) => x - y); return v.length ? v[Math.min(v.length - 1, Math.floor(q * v.length))] : null; }
function helpCard() {
  const e = $('nh_lr_help'); if (!e) return; const d = LR, w = d && d.witness, proofs = L.txv || 0, wit = d && d.wit || 0;
  const t = (n: string, v: string, sub: string, c = '') => `<div class="tile kvt"><div class="k">${n}</div><div class="big2" ${c ? `style="color:${c}"` : ''}>${v}</div><div class="mut" style="font-size:.74rem">${sub}</div></div>`;
  e.innerHTML = `<div class="nhkp4">${t('Transaction proofs', fm(proofs), E.txMode === 'yes' ? 'ledgers whose transactions you rebuilt and matched' : E.txMode === 'no' ? 'this network does not expose full proofs' : 'learning the network format…', '#00ff8c')}
    ${t('Ledgers you vouched for', fm(wit), 'hashes your node reported to the network')}
    ${t('Cross-checked', w ? fm(w.agree) : '–', w ? `matches against the network's own node · ${fm(w.disagree)} mismatches` : 'waiting for the panel')}
    ${t('Uptime streak', d && d.streakDays != null ? d.streakDays + ' days' : '–', d && d.badge ? 'badge: ' + d.badge : 'Bronze at 7 days, Silver at 30, Gold at 90')}
    ${t('Region', d && d.region ? d.region : '–', d && d.regionBonus ? 'bonus on: few light nodes here, so you earn extra' : 'a bonus applies where few light nodes run')}
    ${t('Light nodes witnessing', w ? fm(w.devices) : '–', w ? `${fm(w.ledgers)} recent ledgers have witnesses` : '', '#4f7cff')}</div>
    <div class="mut" style="font-size:.8rem;margin-top:.6rem;max-width:46rem">Your light node does real work: it rebuilds every ledger's transaction proof from the transactions themselves, checks the hash chain, and reports the ledger hashes it verified. The network compares those reports against its own node, so a wrong or tampered ledger is caught by many independent devices. A device that vouches for a wrong hash stops earning for an hour${d && d.wrong ? `, and <b style="color:#ff453a">${fm(d.wrong)} of yours did not match</b>` : ''}.</div>`;
}
function drawLightMore() { helpCard();
  const d = LR, cfg = d && d.cfg, a = acct(), rate = cfg ? cfg.perHour : 0, sess = (Date.now() - (E.since || Date.now())) / 1000;
  // diagnosis: every reason the node would not be earning, in plain words
  const dg = $('nh_lr_diag'); if (dg) {
    const items: [boolean, string][] = [[L.on, L.on ? 'Light node is on' : 'Light node is off: turn it on'], [!!a, a ? 'Rewards go to your wallet ' + short(acctL(), 7, 5) : 'No wallet connected: connect your Starsky wallet'], [E.errs < 2, E.errs < 2 ? 'Connected to the network' : 'Connection problem: ' + (E.lastErr || 'retrying')], [!E.sessionBad, !E.sessionBad ? 'Every ledger check passed' : fm(E.sessionBad) + ' ledger check(s) failed this session'], [!!cfg && cfg.on, cfg && cfg.on ? 'Rewards are switched on' : 'Rewards are paused by the operator'], [!d || d.today < (cfg ? cfg.devDay : 1), d && cfg && d.today >= cfg.devDay ? 'Daily cap reached: earning resumes tomorrow' : 'Under the daily cap'], [!d || d.budgetLeftToday > 0, d && d.budgetLeftToday <= 0 ? 'The daily reward pool is used up' : 'Reward pool has room today'], [!!E.last && Date.now() - (E.ring.length ? E.ring[E.ring.length - 1].at : 0) < 30000, 'Ledgers are arriving']];
    dg.innerHTML = `<div class="nhdiag">${items.map(([ok, t]) => `<div class="${ok ? 'ok' : 'bad'}"><b>${ok ? '✓' : '!'}</b> ${esc(t)}</div>`).join('')}</div>`; }
  const lat = E.latHist.filter(x => x > 0), p50 = pct(lat, .5), p95 = pct(lat, .95), rpm = sess > 30 ? (E.sessionVerified / sess) * 60 : null;
  const t = (id: string, k: string, v: string, sub: string) => { const e = $(id); if (e) e.innerHTML = `<div class="k">${k}</div><div class="big2">${v}</div><div class="mut" style="font-size:.76rem">${sub}</div>`; };
  t('nh_k1', 'Ledgers checked', fm(L.verified), `${fm(E.sessionVerified)} this session`);
  t('nh_k2', 'Check speed', rpm != null ? fm(rpm, 1) + '/min' : '–', 'ledgers verified per minute');
  t('nh_k3', 'Answer time', p50 != null ? fm(p50) + ' ms' : '–', p95 != null ? `95% under ${fm(p95)} ms` : 'measuring…');
  t('nh_k4', 'Your share', OVER && OVER.light && OVER.light.online ? fm(100 / OVER.light.online, 1) + '%' : '–', `of ${fm(OVER && OVER.light ? OVER.light.online : 0)} light nodes online`);
  const cu = $('nh_lr_cum'); if (cu) { let acc = 0; const cv = d ? d.hist.map(x => (acc += x.v)) : []; cu.innerHTML = cv.length > 1 ? line(cv, { h: 70, color: '#2f7bff', fill: true, min: 0 }) : '<div class="mut" style="padding:.6rem 0;font-size:.84rem">Appears after your second day.</div>'; }
  const fc = $('nh_lr_fc'); if (fc) { const day = cfg ? Math.min(cfg.devDay, rate * 24) : 0; fc.innerHTML = cfg ? `<div class="dxkv"><span class="mut">Per hour</span><b>${fm(rate, 4)} LUMA</b></div><div class="dxkv"><span class="mut">Per day (cap ${fm(cfg.devDay, 2)})</span><b>${fm(day, 3)} LUMA</b></div><div class="dxkv"><span class="mut">Per week</span><b>${fm(day * 7, 3)} LUMA</b></div><div class="dxkv"><span class="mut">Per month</span><b>${fm(day * 30, 2)} LUMA</b></div><div class="dxkv"><span class="mut">Per year</span><b>${fm(day * 365, 1)} LUMA</b></div><div class="dxkv"><span class="mut">Next collect available in</span><b>${d && d.earn >= cfg.minPay ? 'now' : rate ? dur(((cfg.minPay - lrNow()) / rate) * 3600) : '–'}</b></div><div class="mut" style="font-size:.74rem;margin-top:.3rem">A forecast at the current rules, running around the clock. Not a promise: the operator can change the rules.</div>` : ''; }
  const ach = $('nh_lr_ach'); if (ach) { const paid = d ? d.pays.filter(x => x.state === 'paid').length : 0; const B: [string, boolean, string][] = [['First 100 ledgers', L.verified >= 100, fm(Math.min(100, L.verified)) + '/100'], ['1,000 ledgers', L.verified >= 1000, fm(Math.min(1000, L.verified)) + '/1,000'], ['10,000 ledgers', L.verified >= 10000, fm(Math.min(10000, L.verified)) + '/10,000'], ['100,000 ledgers', L.verified >= 100000, fm(Math.min(100000, L.verified)) + '/100,000'], ['First reward collected', paid > 0, paid + ' collected'], ['A full day under the cap', !!d && d.hist.some(x => cfg && x.v >= cfg.devDay * 0.95), 'earn the daily cap once'], ['Flawless: no failed checks', L.verified >= 500 && L.bad === 0, L.bad ? fm(L.bad) + ' failed' : 'keep going']]; ach.innerHTML = B.map(([n, ok, sub]) => `<div class="nhbadge ${ok ? 'on' : ''}"><span>${ok ? '★' : '☆'}</span><div><b>${n}</b><div class="mut" style="font-size:.72rem">${esc(sub)}</div></div></div>`).join(''); }
  const hm = $('nh_lr_heat'); if (hm) { const rr = E.ring.slice(-120); hm.innerHTML = rr.length ? rr.map(x => `<i class="${x.ok ? 'g' : 'r'}" title="#${x.seq} · ${x.ntx} tx"></i>`).join('') : '<span class="mut" style="font-size:.84rem">Turn on the light node and every ledger you check appears here.</span>'; const hn = $('nh_lr_heatn'); if (hn) hn.textContent = rr.length ? `${rr.filter(x => x.ok).length} of ${rr.length} passed` : ''; }
  const hi = $('nh_lr_hist'); if (hi) { if (lat.length > 3) { const mx = Math.max(...lat), n = 10, w = mx / n || 1, b = Array(n).fill(0); lat.forEach(v => b[Math.min(n - 1, Math.floor(v / w))]++); hi.innerHTML = bars(b, { h: 80, labels: b.map((_, i) => Math.round(i * w) + '–' + Math.round((i + 1) * w) + ' ms'), unit: ' answers', color: '#4f7cff' }); const hn = $('nh_lr_histn'); if (hn) hn.textContent = `median ${fm(p50)} ms · slowest ${fm(mx)} ms · ${fm(E.tot)} requests`; } else hi.innerHTML = '<div class="mut" style="padding:.8rem 0;font-size:.84rem">Collecting data…</div>'; }
  const vo = $('nh_lr_vol'); if (vo) vo.innerHTML = `<div class="dxkv"><span class="mut">Payments seen</span><b>${fm(X.payN)}</b></div><div class="dxkv"><span class="mut">LUMA moved by them</span><b>${fm(X.vol, 2)}</b></div><div class="dxkv"><span class="mut">Biggest payment</span><b>${fm(X.big, 2)} LUMA</b></div><div class="dxkv"><span class="mut">Different accounts active</span><b>${fm(E.topAcc.size)}</b></div><div class="dxkv"><span class="mut">Failed transactions</span><b>${fm(E.failed)}</b></div><div class="dxkv"><span class="mut">Fees paid</span><b>${fm(E.ring.reduce((q, x) => q + x.fee, 0), 4)} LUMA</b></div>`;
  const lg = $('nh_lr_log'); if (lg) lg.innerHTML = E.ring.slice(-15).reverse().map(x => `<tr><td>#${fm(x.seq)}</td><td class="mono">${esc(short(x.hash, 8, 6))}</td><td>${esc(new Date(x.close * 1000).toLocaleTimeString())}</td><td class="r">${fm(x.ntx)}</td><td style="color:${x.ok ? '#00ff8c' : '#ff453a'}">${x.ok ? '✓ hash + link' : '✗ failed'}</td></tr>`).join('') || '<tr><td colspan="5" class="mut">No ledgers yet</td></tr>';
  const fb = $('nh_lr_fbar'); if (fb) { const ty = ['all', ...[...E.types.keys()].sort((x, y) => (E.types.get(y) || 0) - (E.types.get(x) || 0)).slice(0, 5)]; fb.innerHTML = ty.map(k => `<button class="nhchip ${X.ftype === k ? 'on' : ''}" onclick="window.nh.ftype('${esc(k)}')">${k === 'all' ? 'All' : esc(typeLabel(k))}</button>`).join('') + `<input placeholder="Search address" value="${esc(X.fq)}" style="width:9rem;margin-left:auto" onchange="window.nh.fq(this.value)">`; }
  const st = $('nh_lr_set'); if (st) st.innerHTML = `<div class="dxkv"><span class="mut">Auto-collect to your wallet</span><button class="nhsw ${autoOn() ? 'on' : ''}" aria-label="Auto-collect" onclick="window.nh.auto()"></button></div><div class="dxkv"><span class="mut">Alerts (offline, reward ready)</span><button class="nhsw ${ls(ALERT_K, false) ? 'on' : ''}" aria-label="Alerts" onclick="window.nh.alerts()"></button></div><div class="dxkv"><span class="mut">Share my progress</span><button class="ghost" onclick="window.nh.summary()">Copy summary</button></div><div class="dxkv"><span class="mut">Keep screen awake</span><button class="nhsw ${L.keepAwake ? 'on' : ''}" aria-label="Keep awake" onclick="window.nh.awake()"></button></div><div class="dxkv"><span class="mut">Name</span><b>${esc(L.name || 'unnamed')} <button class="ghost" onclick="window.nh.rename0()">Rename</button></b></div><div class="dxkv"><span class="mut">Device id</span><b class="mono">${esc(L.id.slice(0, 8))}… <button class="ghost" onclick="window.nh.copyId()">Copy</button></b></div><div class="dxkv"><span class="mut">Kind</span><b>${esc(L.kind)}</b></div><div class="dxkv"><span class="mut">First started</span><b>${L.first ? new Date(L.first).toLocaleDateString() : '–'}</b></div><div class="dxkv"><span class="mut">Network</span><b>${which() === 'test' ? 'Testnet' : 'Mainnet'}</b></div><div class="mut" style="font-size:.74rem;margin-top:.4rem">Auto-collect pays at most once every 10 minutes while this page is open and a wallet with a seed phrase is connected.</div>`;
}
function drawLight() {
  if (tab !== 'light' || !mounted) return; const d = LR, cfg = d && d.cfg, a = acct();
  const rl = $('nh_lr_rules'); if (rl) rl.innerHTML = cfg ? `Rewards: <b>${fm(cfg.perHour, 3)} LUMA per hour</b> of verified time, up to ${fm(cfg.devDay, 2)} LUMA a day per device, paid once you have ${fm(cfg.minPay, 2)} LUMA. A light node is a real node on your device: it checks every ledger and follows its transactions, and it earns for the time it keeps verifying. It holds no funds, so there is nothing to lose. Limits per wallet, per network and per day apply, so the pool stays fair.` : 'Loading the reward rules…';
  const card = $('nh_lr_card'); if (card) {
    const can = !!d && d.earn >= (cfg ? cfg.minPay : 1) && !LRbusy;
    card.innerHTML = `<div class="row" style="justify-content:space-between;align-items:center"><div class="k">Your light node rewards</div>${L.on ? pill(lrRate() ? 'Earning' : 'Waiting', lrRate() ? 'ok' : 'warn', true) : pill('Off', 'mut')}</div>
      <div class="nhbig mono" style="font-size:2.1rem;margin:.3rem 0" id="nh_lr_big">${lrNow().toFixed(6)}</div><div class="mut" style="font-size:.8rem;margin-bottom:.5rem">LUMA ready to collect</div>
      <div class="nhmeter"><div id="nh_lr_bar" style="width:${cfg ? Math.min(100, (lrNow() / cfg.minPay) * 100) : 0}%"></div></div><div class="mut" style="font-size:.74rem;margin:.25rem 0 .7rem">${cfg ? `Collect from ${fm(cfg.minPay, 2)} LUMA` : ''}</div>
      <div class="dxkv"><span class="mut">Today</span><b>${d ? fm(d.today, 4) : '–'}${cfg ? ' / ' + fm(cfg.devDay, 2) : ''} LUMA</b></div><div class="dxkv"><span class="mut">Earned in total</span><b>${d ? fm(d.life, 4) : '–'} LUMA</b></div><div class="dxkv"><span class="mut">Paid to</span><b class="mono">${a ? esc(short(acctL(), 7, 5)) : 'no wallet connected'}</b></div>
      ${!a ? `<button class="pri acc" style="width:100%;margin-top:.7rem" onclick="window.goTab&&window.goTab('wallets')">Connect your wallet</button>` : L.on ? `<button class="pri acc" style="width:100%;margin-top:.7rem" ${can ? '' : 'disabled'} onclick="window.nh.collect()">${LRbusy ? 'Collecting…' : 'Collect rewards'}</button>` : `<button class="pri acc" style="width:100%;margin-top:.7rem" onclick="window.nh.toggle()">Turn on the light node to earn</button>`}
      <div class="mut" style="font-size:.78rem;margin-top:.5rem;min-height:1.1rem">${esc(LRmsg || (LRerr && !d ? 'Rewards are not reachable right now: ' + LRerr : '') || (!a ? 'Connect your Starsky wallet so rewards have somewhere to go.' : 'Paid to your connected LUMA wallet ' + acctL()))}</div>`;
  }
  const tx = $('nh_lr_txn'); if (tx) tx.textContent = `${fm(E.okTx + E.failed)} seen this session`;
  const fd = $('nh_lr_feed'); if (fd) fd.innerHTML = E.feed.length ? E.feed.filter(x => (X.ftype === 'all' || x.type === X.ftype) && (!X.fq || (x.from + x.to).toLowerCase().includes(X.fq))).slice(0, 30).map(x => `<div class="nhrow"><div class="ic">${icon(x.type)}</div><div style="min-width:0;flex:1"><b>${esc(typeLabel(x.type))}</b> ${x.amt ? `<span class="mut">${esc(x.amt)}</span>` : ''}<div class="mut mono" style="font-size:.72rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(short(x.from))}${x.to ? ' → ' + esc(short(x.to)) : ''}</div></div><div style="text-align:right;font-size:.72rem"><span style="color:${x.res && x.res !== 'tesSUCCESS' ? '#ff453a' : '#00ff8c'}">${x.res && x.res !== 'tesSUCCESS' ? esc(x.res) : '✓ verified'}</span><div class="mut">ledger #${fm(x.seq)}</div></div></div>`).join('') : `<div class="mut" style="font-size:.84rem;padding:.8rem 0">${L.on ? 'Waiting for transactions in the next ledgers…' : 'Turn on the light node to watch and verify transactions live.'}</div>`;
  const dy = $('nh_lr_days'); if (dy) dy.innerHTML = d && d.hist.length ? bars(d.hist.map(x => x.v), { h: 100, labels: d.hist.map(x => x.d), unit: ' LUMA', color: '#00ff8c' }) : '<div class="mut" style="font-size:.84rem;padding:.8rem 0">Your daily earnings appear here once the node has verified for a minute.</div>';
  const py = $('nh_lr_pays'); if (py) py.innerHTML = d && d.pays.length ? d.pays.map(x => `<div class="nhrow"><div class="ic">↗</div><div style="flex:1;min-width:0"><b>${fm(x.amount, 4)} LUMA</b> <span class="mut">${new Date(x.t).toLocaleString()}</span><div class="mut mono" style="font-size:.72rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${x.tx ? esc(x.tx) : x.state === 'pending' ? 'sending…' : esc(x.state)}</div></div>${pill(x.state === 'paid' ? 'paid' : x.state, x.state === 'paid' ? 'ok' : x.state === 'failed' ? 'crit' : 'warn')}</div>`).join('') : '<div class="mut" style="font-size:.84rem;padding:.8rem 0">No payments yet. Collected rewards show here with their transaction.</div>';
  drawLightMore();
}


// hero strip: everything this device has earned, with a one-tap collect to the connected wallet
function mineEarned(): number { let t = 0; for (const m of MINE) { const v: any = MV[m.id]; if (v && v.reward) t += Number(v.reward.earnedDrops || 0) / 1e6; } return t; }
function heroRw() {
  const e = $('nh_hero_rw'); if (!e) return; const a = acct(), now = LR ? lrNow() : 0, min = LR ? LR.cfg.minPay : 0.05, can = !!LR && LR.earn >= min && !!a && !LRbusy;
  const key = [now.toFixed(4), can, LRbusy, !!a, L.on, mineEarned().toFixed(2)].join('|'); if (e.dataset.k === key) return; e.dataset.k = key;
  e.innerHTML = `<div><div class="mut" style="font-size:.7rem;letter-spacing:.08em;text-transform:uppercase">Light node rewards</div><div class="mono" style="font-size:1.15rem;font-weight:700">${now.toFixed(4)} <small class="mut">LUMA</small></div></div><button class="pri acc" ${can ? '' : 'disabled'} onclick="window.nh.collect()" title="${a ? 'Paid to your connected wallet' : 'Open a wallet first'}">${LRbusy ? 'Collecting…' : 'Collect'}</button>${mineEarned() > 0 ? `<div class="mut" style="font-size:.74rem;flex-basis:100%">Partial nodes earned ${fm(mineEarned(), 4)} LUMA, paid automatically</div>` : ''}`;
}
// ───────────────────────── live 3D network map ─────────────────────────
// A real perspective projection on one canvas (no library): validators on a tilted inner ring, partial nodes on a second ring, light nodes on a sphere shell, you highlighted.
// Drag to orbit, wheel or the + / − buttons to zoom, tap any node to open its full data. Every new ledger sends a shock ring out from the centre and every transaction flies in as a particle.
// Every drawing step is guarded, so one bad frame can never stop the animation (an older phone browser once left the map blank).
interface Arc { a: MN; b: MN; t0: number; dur: number; col: string; ty: string }
const ARCS: Arc[] = [];
interface MN { rg?: string; ll?: boolean; id: string; name: string; tier: string; col: string; on: boolean; ring: number; me?: boolean; p: [number, number, number]; sx: number; sy: number; sz: number; sr: number; li?: number }
interface Pt { from: MN; t0: number; col: string; ty: string }
const MAP = { paused: false, labels: true, showLight: true, raf: 0, nodes: [] as MN[], pts: [] as Pt[], pulses: [] as { t0: number }[], lastSeq: 0, sig: '', mx: -1, my: -1, ledgers: 0, shown: 0, yaw: 0.6, pitch: 0.5, zoom: 1, drag: false, moved: 0, lx: 0, ly: 0, idle: 0, sel: '', err: '', fr: 0, last: 0, fps: 0, W: 600, H: 340 };
const TCOL = (ty: string) => /Payment/.test(ty) ? '#00ff8c' : /Offer|AMM/.test(ty) ? '#4f7cff' : /NFT/.test(ty) ? '#b06cff' : /Trust|Escrow|Check/.test(ty) ? '#ffb020' : '#9aa3b2';
const reduced = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
function mapCard() {
  return `<div class="nhg"><div class="card s12 nhmapc"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:.4rem;align-items:center"><div class="k">Live 3D globe</div><div class="nhleg" id="nh_mleg"></div></div><div class="row nhmb" id="nh_mbar" style="gap:.35rem;flex-wrap:wrap;margin:.5rem 0"></div>
    <div class="nhmapw"><div><div style="position:relative"><canvas id="nh_map" class="nhmap" style="width:100%;display:block;touch-action:pan-y;cursor:grab" aria-label="Animated 3D map of the LUMA nodes. Dots are nodes, moving points are transactions. Tap a node for its data."></canvas><div id="nh_mst" class="mut" style="position:absolute;left:.5rem;bottom:.4rem;font-size:.7rem;pointer-events:none"></div></div>
    <div class="mut" style="font-size:.74rem">Drag to rotate, scroll or use + / − to zoom. Curved lines are transactions travelling between nodes, and a ripple spreads over the globe on every new ledger. Nodes that publish a region sit on the globe; the rest orbit it. The shading follows the real sun. Tap any node to see everything about it.</div></div><div class="nhside" id="nh_mside"></div></div></div></div>`;
}
function drawMapBar() { const e = $('nh_mbar'); if (!e) return; const b = (on: boolean, t: string, f: string) => `<button class="nhchip ${on ? 'on' : ''}" onclick="window.nh.${f}()">${t}</button>`; e.innerHTML = b(MAP.paused, MAP.paused ? '▶ Play' : '❚❚ Pause', 'mapPause') + b(false, '+', 'mapZoomIn') + b(false, '−', 'mapZoomOut') + b(false, 'Reset view', 'mapReset') + b(MAP.labels, 'Labels', 'mapLabels') + b(MAP.showLight, 'Light nodes', 'mapLight') + b(false, 'Full screen', 'mapFull') + b(false, 'Save image', 'mapPng') + b(false, 'Export nodes', 'nodesCsv'); }
const hsh = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; };
const REG: Record<string, [number, number]> = { US: [39, -98], CA: [56, -106], MX: [23, -102], BR: [-10, -52], AR: [-34, -64], CL: [-30, -71], CO: [4, -73], PE: [-9, -75], GB: [54, -2], IE: [53, -8], FR: [46, 2], DE: [51, 10], NL: [52, 5], BE: [50.5, 4.5], ES: [40, -4], PT: [39.5, -8], IT: [42.5, 12.5], CH: [47, 8], AT: [47.5, 14], SE: [62, 15], NO: [61, 9], FI: [64, 26], DK: [56, 10], PL: [52, 19], CZ: [49.8, 15.5], RO: [46, 25], UA: [49, 32], TR: [39, 35], GR: [39, 22], RU: [60, 90], IN: [21, 78], PK: [30, 70], BD: [24, 90], CN: [35, 103], JP: [36, 138], KR: [36, 128], TW: [23.7, 121], HK: [22.3, 114], SG: [1.35, 103.8], ID: [-2, 118], MY: [4, 102], TH: [15, 101], VN: [16, 107], PH: [12, 122], AU: [-25, 134], NZ: [-41, 174], ZA: [-30, 25], NG: [9, 8], EG: [26, 30], KE: [0, 38], MA: [32, -6], SA: [24, 45], AE: [24, 54], IL: [31, 35], IR: [32, 54], KZ: [48, 68], GH: [8, -1], ET: [9, 40], DZ: [28, 3] };
const GR = 0.66; // globe radius in the unit ball
const llv = (lat: number, lon: number, r = 1): [number, number, number] => { const a = lat * Math.PI / 180, o = lon * Math.PI / 180; return [r * Math.cos(a) * Math.sin(o), r * Math.sin(a), r * Math.cos(a) * Math.cos(o)]; };
function mapSync() {
  const d = DIR && DIR.nodes ? DIR.nodes : [], lights = DIR && DIR.lights ? DIR.lights : [], light = OVER && OVER.light ? Number(OVER.light.online) || 0 : 0, me = L.on, mine = L.id ? 'l' + L.id.slice(0, 6) : '';
  const sig = d.map(n => n.id + (n.online ? 1 : 0)).join(',') + '|' + light + '|' + lights.length + '|' + me + '|' + MAP.showLight; if (sig === MAP.sig) return; MAP.sig = sig;
  const out: MN[] = [], mk = (id: string, name: string, tier: string, col: string, on: boolean, ring: number, p: [number, number, number], meF = false, li?: number, rg?: string) => out.push({ id, name, tier, col, on, ring, me: meF, p, sx: 0, sy: 0, sz: 0, sr: 0, li, rg, ll: !!rg && !!REG[rg] });
  const vals = d.filter(n => n.tier === 'validator'), parts = d.filter(n => n.tier === 'partial');
  const onRing = (i: number, n: number, r: number, tilt: number, ph: number): [number, number, number] => { const a = (i / Math.max(1, n)) * Math.PI * 2 + ph, x = Math.cos(a) * r, z = Math.sin(a) * r; return [x, z * Math.sin(tilt), z * Math.cos(tilt)]; };
  vals.forEach((n, i) => mk(n.id, n.name, 'validator', '#ffb020', n.online, 0, onRing(i, vals.length, 0.85, 0.35, 0.3)));
  parts.forEach((n, i) => mk(n.id, n.name, 'partial', '#4f7cff', n.online, 1, onRing(i, parts.length, 0.97, -0.5, 1.1)));
  if (MAP.showLight) {
    const real = lights.filter(l => l.id !== mine), n = real.length ? real.length : Math.min(90, Math.max(0, light - (me ? 1 : 0))), tot = n + (me ? 1 : 0), GA = Math.PI * (3 - Math.sqrt(5));
    const sph = (i: number, key: string): [number, number, number] => { const y = 1 - ((i + 0.5) / Math.max(1, tot)) * 2, r = Math.sqrt(Math.max(0, 1 - y * y)), a = i * GA, k = 1.08 + hsh(key) * 0.12; return [Math.cos(a) * r * k, y * k, Math.sin(a) * r * k]; };
    const place = (i: number, key: string, rg?: string): [number, number, number] => { const c = rg ? REG[rg.toUpperCase()] : null; return c ? llv(c[0] + (hsh(key + 'a') - 0.5) * 9, c[1] + (hsh(key + 'b') - 0.5) * 12, GR * 1.015) : sph(i, key); };
    for (let i = 0; i < n; i++) { const l = real[i], rg = l && l.rg ? String(l.rg).toUpperCase() : undefined; mk(l ? l.id : 'l' + i, rg ? 'Light node · ' + rg : 'Light node', 'light', '#00ff8c', true, 2, place(i, l ? l.id : 'l' + i, rg), false, l ? i : undefined, rg); }
    if (me) { const rg = regionCode() || undefined; mk('me', L.name || 'Your device', 'light', '#ffffff', true, 2, place(n, 'me', rg), true, undefined, rg); }
  }
  MAP.nodes = out;
}
function mapSpawn() {
  const seq = E.last; if (MAP.paused || !seq || seq === MAP.lastSeq) return; const first = !MAP.lastSeq; MAP.lastSeq = seq; MAP.ledgers++; if (first) return;
  const pool = MAP.nodes.filter(n => n.on); if (!pool.length) return; const loc = pool.filter(n => n.ll), src = (loc.length ? loc : pool), o = src[Math.floor(Math.random() * src.length)];
  (MAP.pulses as any[]).push({ t0: performance.now(), o: o.p }); if (MAP.pulses.length > 5) MAP.pulses.shift();
  const txs = E.feed.filter(x => x.seq === seq).slice(0, 14);
  txs.forEach((x, i) => { const a = pool[Math.floor(Math.random() * pool.length)]; let b = pool[Math.floor(Math.random() * pool.length)]; for (let k = 0; k < 4 && b === a && pool.length > 1; k++) b = pool[Math.floor(Math.random() * pool.length)]; ARCS.push({ a, b, t0: performance.now() + i * 110, dur: 1700 + Math.random() * 900, col: TCOL(x.type), ty: x.type }); }); if (ARCS.length > 70) ARCS.splice(0, ARCS.length - 70);
}

// project a point in the unit ball: orbit by yaw (around the vertical axis) then pitch, then perspective
function proj(p: [number, number, number], cx: number, cy: number, S: number): [number, number, number] {
  const cyw = Math.cos(MAP.yaw), syw = Math.sin(MAP.yaw), cp = Math.cos(MAP.pitch), sp = Math.sin(MAP.pitch);
  const x1 = p[0] * cyw + p[2] * syw, z1 = -p[0] * syw + p[2] * cyw, y2 = p[1] * cp - z1 * sp, z2 = p[1] * sp + z1 * cp, k = 2.6 / (2.6 - z2 * 0.9);
  return [cx + x1 * S * k, cy - y2 * S * k, z2];
}
function mapDraw(cv: HTMLCanvasElement, tm: number) {
  const dpr = Math.min(2, window.devicePixelRatio || 1), w = cv.clientWidth || 600, h = Math.round(w < 500 ? Math.min(400, Math.max(320, w * 1.08)) : Math.min(600, Math.max(380, w * 0.74)));
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.height = h + 'px'; }
  MAP.W = w; MAP.H = h; const g = cv.getContext('2d'); if (!g) return; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  const still = reduced(), dt = MAP.last ? Math.min(100, tm - MAP.last) : 16; MAP.last = tm; MAP.fr++; MAP.fps = MAP.fps ? MAP.fps * 0.95 + (1000 / Math.max(1, dt)) * 0.05 : 60;
  if (!still && !MAP.paused && !MAP.drag && tm - MAP.idle > 1500) MAP.yaw += dt * 0.00018;
  const cx = w / 2, cy = h / 2, S = Math.min(w * 0.5, h * 0.5) * MAP.zoom;
  const step = (fn: () => void) => { try { fn(); } catch (e: any) { MAP.err = String(e && e.message || e); } };
  step(() => { mapSync(); mapSpawn(); });
  for (const n of MAP.nodes) { const q = proj(n.p, cx, cy, S); n.sx = q[0]; n.sy = q[1]; n.sz = q[2]; const base = n.me ? 6.5 : n.ring === 0 ? 7 : n.ring === 1 ? 5.5 : 3; n.sr = base * (0.7 + (q[2] + 1) * 0.3) * Math.min(1.3, Math.max(0.7, MAP.zoom)); }
  // the globe: atmosphere, sphere, graticule, land dots lit by the sun, coastlines
  const ctr = proj([0, 0, 0], cx, cy, S), Rpx = GR * S;
  const sunLon = (12 - (new Date().getUTCHours() + new Date().getUTCMinutes() / 60)) * 15, doy = Math.floor((Date.now() - Date.UTC(new Date().getUTCFullYear(), 0, 0)) / 864e5), sunLat = 23.44 * Math.sin(2 * Math.PI * (doy - 81) / 365), sunV = llv(sunLat, sunLon);
  const vis = (q: number[]) => q[2] > -0.02 || Math.hypot(q[0] - ctr[0], q[1] - ctr[1]) > Rpx * 1.03;
  step(() => { const at = g.createRadialGradient(ctr[0], ctr[1], Rpx * 0.9, ctr[0], ctr[1], Rpx * 1.55); at.addColorStop(0, 'rgba(70,130,255,.38)'); at.addColorStop(0.35, 'rgba(60,110,230,.14)'); at.addColorStop(1, 'rgba(60,110,230,0)'); g.fillStyle = at; g.fillRect(0, 0, w, h);
    const sp = g.createRadialGradient(ctr[0] - Rpx * 0.35, ctr[1] - Rpx * 0.4, Rpx * 0.1, ctr[0], ctr[1], Rpx); sp.addColorStop(0, '#12285a'); sp.addColorStop(0.6, '#0a1634'); sp.addColorStop(1, '#050a1c'); g.fillStyle = sp; g.beginPath(); g.arc(ctr[0], ctr[1], Rpx, 0, 7); g.fill(); g.strokeStyle = 'rgba(120,170,255,.35)'; g.lineWidth = 1.2; g.stroke(); });
  step(() => { // graticule
    g.lineWidth = 1; const seg = (pts: [number, number][]) => { let pen = false; g.beginPath(); for (const [la, lo] of pts) { const q = proj(llv(la, lo, GR), cx, cy, S); if (q[2] > 0) { if (!pen) { g.moveTo(q[0], q[1]); pen = true; } else g.lineTo(q[0], q[1]); } else pen = false; } g.stroke(); };
    g.strokeStyle = 'rgba(120,170,255,.13)'; for (let la = -60; la <= 60; la += 30) { const p: [number, number][] = []; for (let lo = -180; lo <= 180; lo += 6) p.push([la, lo]); seg(p); }
    for (let lo = -180; lo < 180; lo += 30) { const p: [number, number][] = []; for (let la = -90; la <= 90; la += 6) p.push([la, lo]); seg(p); } });
  step(() => { // land dots, brighter on the day side
    if (!(MAP as any).lv) { (MAP as any).lv = LAND_DOTS.map(([la, lo]) => llv(la, lo, GR)); (MAP as any).cl = COAST.split(';').map(l => l.split(' ').map(p => { const [la, lo] = p.split(',').map(Number); return llv(la, lo, GR * 1.002); })); }
    const lv: [number, number, number][] = (MAP as any).lv, sz = Math.max(1.1, Rpx / 150);
    for (const v of lv) { const q = proj(v, cx, cy, S); if (q[2] < 0.01) continue; const dd = (v[0] * sunV[0] + v[1] * sunV[1] + v[2] * sunV[2]) / GR, day = Math.max(0, Math.min(1, 0.5 + dd * 1.6)), lim = Math.min(1, q[2] * 3 + 0.2); g.fillStyle = `rgba(${Math.round(40 + 120 * day)},${Math.round(110 + 110 * day)},${Math.round(190 + 40 * day)},${(0.28 + 0.5 * day) * lim})`; g.fillRect(q[0] - sz / 2, q[1] - sz / 2, sz, sz); }
    g.lineWidth = 0.8; g.strokeStyle = 'rgba(140,200,255,.32)'; for (const line of (MAP as any).cl as [number, number, number][][]) { let pen = false; g.beginPath(); for (const v of line) { const q = proj(v, cx, cy, S); if (q[2] > 0.01) { if (!pen) { g.moveTo(q[0], q[1]); pen = true; } else g.lineTo(q[0], q[1]); } else pen = false; } g.stroke(); } });
  // an expanding ripple over the surface for every new ledger
  step(() => { MAP.pulses = MAP.pulses.filter(p => tm - p.t0 < 2800); for (const p of MAP.pulses as any[]) { const k = (tm - p.t0) / 2800, rho = k * 1.1, o = p.o as [number, number, number], ol = Math.hypot(o[0], o[1], o[2]) || 1, ov: [number, number, number] = [o[0] / ol, o[1] / ol, o[2] / ol], up: [number, number, number] = Math.abs(ov[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      const u0 = [ov[1] * up[2] - ov[2] * up[1], ov[2] * up[0] - ov[0] * up[2], ov[0] * up[1] - ov[1] * up[0]], ul = Math.hypot(u0[0], u0[1], u0[2]), u = u0.map(x => x / ul), v = [ov[1] * u[2] - ov[2] * u[1], ov[2] * u[0] - ov[0] * u[2], ov[0] * u[1] - ov[1] * u[0]];
      g.strokeStyle = `rgba(110,170,255,${(1 - k) * 0.7})`; g.lineWidth = 2; let pen = false; g.beginPath(); for (let i = 0; i <= 72; i++) { const a = i / 72 * Math.PI * 2, c = Math.cos(rho), s = Math.sin(rho), pt: [number, number, number] = [GR * 1.004 * (ov[0] * c + (u[0] * Math.cos(a) + v[0] * Math.sin(a)) * s), GR * 1.004 * (ov[1] * c + (u[1] * Math.cos(a) + v[1] * Math.sin(a)) * s), GR * 1.004 * (ov[2] * c + (u[2] * Math.cos(a) + v[2] * Math.sin(a)) * s)], q = proj(pt, cx, cy, S); if (q[2] > 0) { if (!pen) { g.moveTo(q[0], q[1]); pen = true; } else g.lineTo(q[0], q[1]); } else pen = false; } g.stroke(); } });
  // orbit guides for nodes without a published location
  const ringLine = (r: number, tilt: number, col: string) => { g.strokeStyle = col; g.lineWidth = 1; g.setLineDash([3, 6]); g.beginPath(); for (let i = 0; i <= 90; i++) { const a = i / 90 * Math.PI * 2, x = Math.cos(a) * r, z = Math.sin(a) * r, q = proj([x, z * Math.sin(tilt), z * Math.cos(tilt)], cx, cy, S); if (!vis(q)) { i = i; } i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); } g.stroke(); g.setLineDash([]); };
  step(() => { ringLine(0.85, 0.35, 'rgba(255,176,32,.2)'); ringLine(0.97, -0.5, 'rgba(79,124,255,.2)'); });
  // depth-sorted drawables: nodes, particles and the hub together, back to front
  type D = { z: number; f: () => void }; const items: D[] = [];
  let hover: MN | null = null, best = 22; if (MAP.mx >= 0 && !MAP.drag) for (const n of MAP.nodes) { const dd = Math.hypot(n.sx - MAP.mx, n.sy - MAP.my) - n.sr * 0.6; if (dd < best) { best = dd; hover = n; } }
  for (const n of MAP.nodes) items.push({ z: n.sz, f: () => {
    if (n.ll && n.sz < -0.02) return; const depth = 0.45 + (n.sz + 1) * 0.3, on = n.on, pulse = on && !still ? 1 + 0.16 * Math.sin(tm / 500 + n.p[0] * 9) : 1, r = n.sr * pulse, col = on ? n.col : '#ff453a', sel = n.id === MAP.sel || n === hover;
    g.globalAlpha = Math.min(1, depth) * (on ? 1 : 0.55) * (n.ring === 2 && !n.me && !sel ? 0.85 : 1);
    if (n.ring < 2 || n.me || sel) { g.fillStyle = col; g.globalAlpha *= 0.18; g.beginPath(); g.arc(n.sx, n.sy, r * 2.6, 0, 7); g.fill(); g.globalAlpha = Math.min(1, depth) * (on ? 1 : 0.55); }
    g.fillStyle = col; g.beginPath(); g.arc(n.sx, n.sy, r, 0, 7); g.fill(); g.fillStyle = 'rgba(255,255,255,.55)'; g.beginPath(); g.arc(n.sx - r * 0.3, n.sy - r * 0.3, r * 0.35, 0, 7); g.fill(); g.globalAlpha = 1;
    if (sel) { g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.beginPath(); g.arc(n.sx, n.sy, r + 4 + (still ? 0 : 1.5 * Math.sin(tm / 260)), 0, 7); g.stroke(); }
    if (n.me) { g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = 1.5; g.beginPath(); g.arc(n.sx, n.sy, r + 6 + 2 * Math.sin(tm / 300), 0, 7); g.stroke(); g.fillStyle = '#fff'; g.font = '700 10px system-ui,sans-serif'; g.textAlign = 'center'; g.fillText('You', n.sx, n.sy - r - 9); }
    else if (MAP.labels && w >= 420 && n.ring < 2 && on && n.sz > -0.2) { g.fillStyle = 'rgba(200,210,230,.75)'; g.font = '10px system-ui,sans-serif'; g.textAlign = 'center'; g.fillText(n.name.slice(0, 14), n.sx, n.sy - r - 5); } } });
  for (let i = ARCS.length - 1; i >= 0; i--) if (tm - ARCS[i].t0 > ARCS[i].dur + 600) ARCS.splice(i, 1);
  for (const ar of ARCS) { const k = (tm - ar.t0) / ar.dur; if (k <= 0) continue; const A = ar.a.p, B = ar.b.p, mx = (A[0] + B[0]) / 2, my = (A[1] + B[1]) / 2, mz = (A[2] + B[2]) / 2, ml = Math.hypot(mx, my, mz) || 1, ch = Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]), cr = Math.max(GR * 1.1, ml) + ch * 0.55, C: [number, number, number] = [mx / ml * cr, my / ml * cr, mz / ml * cr];
    const at = (t: number): [number, number, number] => { const u = 1 - t; return [u * u * A[0] + 2 * u * t * C[0] + t * t * B[0], u * u * A[1] + 2 * u * t * C[1] + t * t * B[1], u * u * A[2] + 2 * u * t * C[2] + t * t * B[2]]; };
    const kk = Math.min(1, k), e = kk * kk * (3 - 2 * kk), tail = Math.max(0, e - 0.4), pts: number[][] = []; for (let s = 0; s <= 26; s++) { const t = tail + (e - tail) * s / 26; pts.push(proj(at(t), cx, cy, S)); }
    const full: number[][] = []; for (let s = 0; s <= 28; s++) full.push(proj(at(s / 28), cx, cy, S)); const head = pts[pts.length - 1], zz = head[2];
    items.push({ z: zz + 0.05, f: () => { const fade = k > 1 ? Math.max(0, 1 - (k - 1) * 1.6) : 1;
      g.lineWidth = 1; g.strokeStyle = ar.col; g.globalAlpha = 0.1 * fade; g.beginPath(); let pen = false; for (const q of full) { if (vis(q)) { if (!pen) { g.moveTo(q[0], q[1]); pen = true; } else g.lineTo(q[0], q[1]); } else pen = false; } g.stroke();
      for (let s = 1; s < pts.length; s++) { const a0 = pts[s - 1], a1 = pts[s]; if (!vis(a1) || !vis(a0)) continue; g.globalAlpha = (s / pts.length) * 0.9 * fade; g.lineWidth = 0.8 + 2.2 * s / pts.length; g.beginPath(); g.moveTo(a0[0], a0[1]); g.lineTo(a1[0], a1[1]); g.stroke(); }
      if (vis(head) && k < 1) { g.globalAlpha = 0.3; g.fillStyle = ar.col; g.beginPath(); g.arc(head[0], head[1], 7, 0, 7); g.fill(); g.globalAlpha = 1; g.beginPath(); g.arc(head[0], head[1], 2.6, 0, 7); g.fill(); }
      if (k >= 1 && k < 1.6) { const kb = (k - 1) / 0.6, bq = proj(B, cx, cy, S); if (vis(bq)) { g.globalAlpha = (1 - kb) * 0.8; g.lineWidth = 1.5; g.beginPath(); g.arc(bq[0], bq[1], 4 + kb * 16, 0, 7); g.stroke(); } }
      g.globalAlpha = 1; } }); }
  items.sort((a, b) => a.z - b.z); for (const it of items) step(it.f); g.globalAlpha = 1;
  // tooltip
  step(() => { if (!hover) { cv.style.cursor = MAP.drag ? 'grabbing' : 'grab'; return; } const t1 = hover.me ? 'You · light node' : hover.name, lh = hover.li != null && DIR && DIR.lights ? DIR.lights[hover.li] : null, t2 = hover.tier === 'light' ? (lh ? lh.kind + ' · ' + fm(lh.led) + ' ledgers verified' : 'light node') : hover.tier + (hover.on ? ' · online' : ' · offline'), t3 = 'tap for full data';
    g.font = '600 12px system-ui,sans-serif'; const tw = Math.max(g.measureText(t1).width, g.measureText(t2).width, g.measureText(t3).width) + 18, bx = Math.min(w - tw - 4, Math.max(4, hover.sx - tw / 2)), by = hover.sy > 70 ? hover.sy - 62 : hover.sy + 16;
    g.fillStyle = 'rgba(14,18,28,.94)'; g.strokeStyle = 'rgba(120,140,180,.45)'; g.lineWidth = 1; g.fillRect(bx, by, tw, 48); g.strokeRect(bx + 0.5, by + 0.5, tw - 1, 47); g.fillStyle = '#fff'; g.textAlign = 'left'; g.fillText(t1, bx + 9, by + 15); g.fillStyle = 'rgba(200,210,230,.8)'; g.font = '11px system-ui,sans-serif'; g.fillText(t2, bx + 9, by + 30); g.fillStyle = 'rgba(120,160,255,.9)'; g.fillText(t3, bx + 9, by + 43); g.textAlign = 'center'; cv.style.cursor = 'pointer'; });
  step(() => { const lg = $('nh_mleg'); if (lg && MAP.shown !== MAP.ledgers + MAP.nodes.length) { MAP.shown = MAP.ledgers + MAP.nodes.length; const c = (t: string) => MAP.nodes.filter(n => n.tier === t && !n.me).length, lo = OVER && OVER.light ? OVER.light.online : 0; lg.innerHTML = `<span><i style="background:#ffb020"></i>Validators ${c('validator')}</span><span><i style="background:#4f7cff"></i>Partial ${c('partial')}</span><span><i style="background:#00ff8c"></i>Light ${fm(lo)}</span>${L.on ? '<span><i style="background:#fff"></i>You</span>' : ''}`; }
    const sd = $('nh_mside'); if (sd && MAP.fr % 30 === 1) { const ns = MAP.nodes.filter(n => n.ring < 2), on = ns.filter(n => n.on).length, lo = OVER && OVER.light ? OVER.light.online : 0, sel = (n: MN) => n.id === MAP.sel ? ' on' : '';
      sd.innerHTML = `<div class="nhsk"><div><b>${E.last ? '#' + fm(E.last) : '–'}</b><span>latest ledger</span></div><div><b>${fm(on)} / ${fm(ns.length)}</b><span>validators + partial online</span></div><div><b>${fm(lo)}</b><span>light nodes online</span></div><div><b>${E.lat != null ? fm(E.lat) + ' ms' : '–'}</b><span>your answer time</span></div></div><div class="k">Nodes · tap to open</div><div class="nhlist">${ns.map(n => `<button class="${sel(n).trim()}" onclick="window.nh.mapOpen('${esc(n.id)}')"><i style="background:${n.on ? n.col : '#ff453a'}"></i>${esc(n.name.slice(0, 22))}<em>${n.tier}</em></button>`).join('') || '<span class="mut" style="font-size:.8rem">Loading the node list…</span>'}${MAP.nodes.filter(n => n.me).map(n => `<button class="${sel(n).trim()}" onclick="window.nh.mapOpen('me')"><i style="background:#fff"></i>You · ${esc((L.name || 'this device').slice(0, 18))}<em>light</em></button>`).join('')}</div>`; }
    const st = $('nh_mst'); if (st && MAP.fr % 20 === 0) st.textContent = MAP.nodes.length + ' nodes · zoom ' + MAP.zoom.toFixed(1) + '×' + (MAP.err ? ' · ' + MAP.err.slice(0, 40) : ''); });
}
function mapFrame(tm: number) {
  const cv = $('nh_map') as HTMLCanvasElement | null; if (!cv || !mounted || (tab !== 'over' && tab !== 'net')) { MAP.raf = 0; return; }
  try { mapDraw(cv, tm); } catch (e: any) { MAP.err = String(e && e.message || e); }
  MAP.raf = requestAnimationFrame(mapFrame);
}
function mapPick(): MN | null { let b: MN | null = null, bd = 1e9; for (const n of MAP.nodes) { const dd = Math.hypot(n.sx - MAP.mx, n.sy - MAP.my); if (dd < Math.max(18, n.sr * 2) && dd - n.sz * 4 < bd) { bd = dd - n.sz * 4; b = n; } } return b; }
function openMapNode(n: MN) { MAP.sel = n.id; if (n.ring < 2) openNode(n.id); else if (n.me) openMe(); else openLight(n); }
function startMap() {
  const cv = $('nh_map') as HTMLCanvasElement | null; if (!cv) return;
  if (!(cv as any)._wired) { (cv as any)._wired = 1; const ptrs = new Map<number, [number, number]>(); let pd = 0;
    const pos = (e: PointerEvent) => { const r = cv.getBoundingClientRect(); MAP.mx = e.clientX - r.left; MAP.my = e.clientY - r.top; };
    cv.addEventListener('pointerdown', e => { pos(e); ptrs.set(e.pointerId, [e.clientX, e.clientY]); MAP.drag = true; MAP.moved = 0; MAP.lx = e.clientX; MAP.ly = e.clientY; MAP.idle = performance.now(); if (ptrs.size === 2) { const a = [...ptrs.values()]; pd = Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]); } try { cv.setPointerCapture(e.pointerId); } catch { /* ok */ } });
    cv.addEventListener('pointermove', e => { pos(e); if (!ptrs.has(e.pointerId)) return; ptrs.set(e.pointerId, [e.clientX, e.clientY]); MAP.idle = performance.now();
      if (ptrs.size === 2) { const a = [...ptrs.values()], d = Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]); if (pd) MAP.zoom = Math.min(3, Math.max(0.5, MAP.zoom * d / pd)); pd = d; MAP.moved = 99; return; }
      const dx = e.clientX - MAP.lx, dy = e.clientY - MAP.ly; MAP.lx = e.clientX; MAP.ly = e.clientY; MAP.moved += Math.abs(dx) + Math.abs(dy); MAP.yaw += dx * 0.008; if (e.pointerType === 'mouse') MAP.pitch = Math.min(1.35, Math.max(-1.35, MAP.pitch + dy * 0.006)); });
    const up = (e: PointerEvent) => { const was = ptrs.has(e.pointerId); ptrs.delete(e.pointerId); if (ptrs.size < 2) pd = 0; if (!ptrs.size) MAP.drag = false; if (was && e.type === 'pointerup' && MAP.moved < 7) { pos(e); const b = mapPick(); if (b) openMapNode(b); } MAP.idle = performance.now(); };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); cv.addEventListener('pointerleave', () => { if (!MAP.drag) { MAP.mx = MAP.my = -1; } });
    cv.addEventListener('wheel', e => { if (!e.ctrlKey && !e.shiftKey && Math.abs(e.deltaY) < 1) return; e.preventDefault(); MAP.zoom = Math.min(3, Math.max(0.5, MAP.zoom * (e.deltaY < 0 ? 1.1 : 0.91))); }, { passive: false }); }
  if (!DIR && !dirAt) void loadDir().then(() => { MAP.sig = ''; });
  drawMapBar(); MAP.shown = -1; if (!MAP.raf) MAP.raf = requestAnimationFrame(mapFrame);
}
// light node drawer: everything the panel publicly knows about one anonymous light node (never an address or an IP)
function openLight(n: MN) {
  const lh = n.li != null && DIR && DIR.lights ? DIR.lights[n.li] : null, all = DIR && DIR.lights ? DIR.lights : [], rank = lh ? all.findIndex(x => x.id === lh.id) + 1 : 0;
  const kv = (k: string, v: string, sub = '') => `<div class="tile"><div class="k">${k}</div><div class="big2" style="font-size:1.3rem">${v}</div><div class="mut" style="font-size:.74rem">${sub}</div></div>`;
  const body = lh ? `<div style="margin:.6rem 0">${pill('Online · checked in ' + dur(lh.seen) + ' ago', 'ok', true)}</div><div class="nhcards" style="grid-template-columns:repeat(auto-fit,minmax(9rem,1fr))">${kv('Ledgers verified', fm(lh.led), rank ? 'rank #' + rank + ' of ' + all.length + ' online' : '')}${kv('Transaction proofs', fm(lh.txv), 'rebuilt and matched')}${kv('Bad ledgers', fm(lh.bad), lh.bad ? 'seen and reported' : 'none')}${kv('Answer time', lh.lat != null ? fm(lh.lat) + ' ms' : '–', 'to its server')}${kv('Last ledger', lh.seq ? '#' + fm(lh.seq) : '–', 'seen by this device')}${kv('Online for', dur(lh.up), 'since first check-in')}${kv('Hash attestations', fm(lh.wit), 'cross-checked with the panel')}${kv('Device', esc(String(lh.kind)), 'browser or phone')}${kv('Uptime streak', (lh.streakDays ?? 0) + ' days', lh.badge ? lh.badge + ' badge' : 'Bronze at 7 days')}${kv('Region', esc(lh.rg || '–'), 'country the device reported')}</div>`
    : `<p class="mut">This light node is counted in the network total, but its details were not in the latest public list. The list shows the 120 most active light nodes. Pause the map and try again in a minute.</p>`;
  const html = `<div class="nhdrawer" onclick="if(event.target===this)window.nh.close()"><div class="nhpanel" role="dialog" aria-label="Light node"><div class="row" style="justify-content:space-between;align-items:flex-start;gap:.6rem"><div><div class="nhbig" style="font-size:1.5rem">Light node</div><div class="mut" style="font-size:.78rem">Anonymous · ID ${esc(n.id)}</div></div><button class="nhchip" onclick="window.nh.close()">Close</button></div>${body}
    <p class="mut" style="font-size:.76rem;margin:.8rem 0 0">A light node is a browser or phone that checks every ledger and the transaction proof inside it, and earns LUMA for the time it helps. Addresses and IPs are never published.</p></div></div>`;
  const e = document.createElement('div'); e.id = 'nh_dr'; e.innerHTML = html; document.getElementById('nh_dr')?.remove(); (document.getElementById('nh') || document.body).appendChild(e);
}
// "You" drawer: your own device, with live numbers from this session and your rewards
function openMe() {
  const kv = (k: string, v: string, sub = '') => `<div class="tile"><div class="k">${k}</div><div class="big2" style="font-size:1.3rem">${v}</div><div class="mut" style="font-size:.74rem">${sub}</div></div>`, d = LR;
  const html = `<div class="nhdrawer" onclick="if(event.target===this)window.nh.close()"><div class="nhpanel" role="dialog" aria-label="Your device"><div class="row" style="justify-content:space-between;align-items:flex-start;gap:.6rem"><div><div class="nhbig" style="font-size:1.5rem">${esc(L.name || 'Your device')}</div><div class="mut" style="font-size:.78rem">You · light node · ${esc(String(L.kind))} · ID ${esc((L.id || '').slice(0, 8))}</div></div><button class="nhchip" onclick="window.nh.close()">Close</button></div>
    <div style="margin:.6rem 0">${pill(L.on ? 'Running and helping the network' : 'Stopped', L.on ? 'ok' : 'warn', L.on)}</div>
    <div class="nhcards" style="grid-template-columns:repeat(auto-fit,minmax(9rem,1fr))">${kv('Ledgers verified', fm(L.verified), 'by this device')}${kv('Bad ledgers', fm(L.bad), L.bad ? 'reported' : 'none')}${kv('Answer time', E.lat != null ? fm(E.lat) + ' ms' : '–', 'last check')}${kv('Latest ledger', E.last ? '#' + fm(E.last) : '–', 'on this device')}${kv('Ready to collect', fm(lrNow(), 6) + ' LUMA', 'light reward')}${kv('Earned in total', d ? fm(d.life, 6) + ' LUMA' : '–', 'paid to your wallet')}${kv('Transaction proofs', d ? fm(d.txv) : '–', d && d.txbad ? fm(d.txbad) + ' mismatched' : 'all matched')}${kv('Today', d ? fm(d.today, 6) + ' LUMA' : '–', d ? 'cap ' + fm(d.cfg.devDay) + ' a day' : '')}</div>
    <div class="row" style="gap:.4rem;margin-top:.8rem"><button class="nhchip on" onclick="window.nh.close();window.nh.tab('light')">Open light node page</button></div></div></div>`;
  const e = document.createElement('div'); e.id = 'nh_dr'; e.innerHTML = html; document.getElementById('nh_dr')?.remove(); (document.getElementById('nh') || document.body).appendChild(e);
}

const STAGES: [string, string][] = [['started', 'Installer started'], ['docker-install', 'Installing Docker'], ['docker-start', 'Starting Docker'], ['docker-ready', 'Docker is running'], ['image-download', 'Downloading the node'], ['image-load', 'Loading the node'], ['node-start', 'Starting the node'], ['running', 'Running in the background']];
function stageTracker(v: any): string {
  const cur = v && v.stage ? v.stage.s : '', idx = STAGES.findIndex(x => x[0] === cur), failed = cur === 'failed', on = v && v.online;
  const lastGood = failed ? (v.stages || []).filter((y: any) => y.s !== 'failed' && y.s !== 'warn').slice(-1)[0] : null;
  const done = on ? STAGES.length : failed ? Math.max(0, STAGES.findIndex(x => lastGood && x[0] === lastGood.s) + 1) : Math.max(0, idx);
  const seen = (k: string) => v && (v.stages || []).some((y: any) => y.s === k);
  const rows = STAGES.filter(x => !['docker-install', 'docker-start'].includes(x[0]) || seen(x[0])).map(x => { const i = STAGES.indexOf(x), ok = i < done, now = !on && !failed && i === done && !!cur; return `<div class="nhrow" style="padding:.3rem 0"><div class="ic" style="width:1.5rem;height:1.5rem;background:${ok ? 'rgba(0,255,140,.2)' : 'rgba(255,255,255,.06)'};color:${ok ? '#00ff8c' : 'inherit'}">${ok ? '✓' : '·'}</div><div style="flex:1;${ok ? '' : 'opacity:.55'}">${x[1]}${now ? ' <span class="mut">…</span>' : ''}</div></div>`; }).join('');
  const msg = failed ? `<div style="color:#ff6b6b;font-size:.84rem;margin-top:.4rem"><b>Needs attention:</b> ${esc(v.stage.m)}</div>` : on ? `<div style="margin-top:.4rem">${pill('Online and reporting', 'ok', true)}</div>` : v && v.stage ? `<div class="mut" style="font-size:.8rem;margin-top:.3rem">${esc(v.stage.m)}</div>` : `<div class="mut" style="font-size:.82rem;margin-top:.3rem">Waiting for the installer to start on the computer…</div>`;
  return `<div id="nh_stg">${rows}${msg}</div>`;
}
function partialOut(): string {
  if (!PN || !NETINFO) return PN ? '<div class="mut" style="font-size:.85rem;margin-top:.6rem">Loading the network details…</div>' : '';
  const os = ((window as any)._nhos || RunNode.detectOs()) as RunNode.InstallOs, phone = kindOf() !== 'desktop', fname = RunNode.installerFile(os);
  const rep = { url: pbase() + '/api/public/nodes/report', id: PN.id, key: PN.key }; if (!(window as any)._nhsh) { (window as any)._nhos = os; (window as any)._nhsh = RunNode.installer(NETINFO, PN.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'node', ($('nh_pclose') || { checked: true }).checked !== false, rep, os); }
  return `<div class="card" style="margin-top:.8rem;background:rgba(0,255,140,.05);border-color:rgba(0,255,140,.35)"><div class="k">Your node is created</div>
    ${phone ? `<div class="nhstep"><b class="n">1</b><div style="font-size:.84rem"><b>Open Starsky on the computer, Raspberry Pi or Mac that will host the node</b> and paste this pairing code under <b>My nodes → Add node</b>, then tap <b>Install on this computer</b>. Phones cannot run the full node, so your phone watches it.<div class="row" style="gap:.5rem;margin-top:.4rem;flex-wrap:wrap"><button class="pri acc sm" onclick="window.nh.copyPair('${PN.id}')">Copy pairing code</button><button class="sm" onclick="window.nh.share('${PN.id}')">Share it to my computer</button></div></div></div>`
    : `<div class="nhstep"><b class="n">1</b><div style="font-size:.84rem"><b>Open the file that just downloaded:</b> <span class="mono">${esc(fname)}</span>${os === 'mac' ? '. If macOS asks, right-click it, choose Open, then Open.' : os === 'win' ? '. If Windows warns, choose More info, then Run anyway.' : '. Run it with <span class="mono">bash</span>.'} It installs Docker if needed, downloads the node and starts it in the background. Nothing else to do.<div class="row" style="gap:.5rem;margin-top:.4rem;flex-wrap:wrap"><button class="pri acc sm" onclick="window.nh.dl()">Download installer again</button><button class="sm" onclick="window.nh.copy()">Copy as terminal command</button></div></div></div>`}
    <div class="nhstep"><b class="n">2</b><div style="font-size:.84rem;flex:1"><b>Setup progress</b> <span class="mut">(live from the installer)</span><div id="nh_pst">${stageTracker(MV[PN.id])}</div></div></div>
    <div class="nhstep"><b class="n">3</b><div style="font-size:.84rem"><b>Watch it from any device.</b> It also appears under <b>My nodes</b>. Rewards for every transaction are paid to your active wallet automatically.<div class="row" style="gap:.5rem;margin-top:.4rem;flex-wrap:wrap"><button class="sm" onclick="window.nh.copyPair('${PN.id}')">Copy pairing code</button><button class="sm ghost" onclick="window.nh.tab('mine')">Open My nodes</button></div><div class="mut" style="font-size:.74rem;margin-top:.4rem">Keep the pairing code private: anyone who has it can read your node's status.</div></div></div></div>`;
}

// ───────────────────────── actions ─────────────────────────
const myAddr = () => { try { const a = ctx.account(); return a ? ctx.show(a) : ''; } catch { return ''; } };
const toast = (m: string, bad = false) => { try { ctx.toast(m, bad); } catch { /* no toast available */ } };
(window as any).nh = {
  tabKey: (e: KeyboardEvent) => { const ks = TABS.map(t => t[0] as string), i = ks.indexOf(tab); let j = i; if (e.key === 'ArrowRight') j = (i + 1) % ks.length; else if (e.key === 'ArrowLeft') j = (i + ks.length - 1) % ks.length; else if (e.key === 'Home') j = 0; else if (e.key === 'End') j = ks.length - 1; else return; e.preventDefault(); (window as any).nh.tab(ks[j]); setTimeout(() => (document.querySelector('#nh .nhtabs button.on') as HTMLElement)?.focus(), 40); },
  _dbg: { E, L, paint: () => { paintLive(); drawOver(); } },
  tab(k: 'over' | 'net' | 'light' | 'mine' | 'run' | 'ana' | 'led' | 'ctl') { tab = k; draw(); },
  collect() { void lrCollect(); },
  gset(k: 'guard' | 'autoPause') { GS[k] = !GS[k]; gsave(); if (tab === 'ctl') drawCtl(); },
  gpoll(v: number) { GS.poll = v; gsave(); if (tab === 'ctl') drawCtl(); },
  exportDiag() { const s = stats(); const o = { at: new Date().toISOString(), device: { kind: L.kind, on: L.on, verified: L.verified, bad: L.bad }, guard: GS, weird: weird(), events: GEV, latestLedger: s.last, avgClose: s.avgClose, tps: s.tps, errs: E.errs, lat: E.latHist.slice(-30) }; const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(o, null, 2)], { type: 'application/json' })); a.download = 'node-diagnostics.json'; a.click(); },
  dense() { DENSE = !DENSE; sv('starsky.nodes.dense', DENSE); draw(); },
  alerts() { const on = !ls(ALERT_K, false); sv(ALERT_K, on); if (on && 'Notification' in window && Notification.permission === 'default') void Notification.requestPermission(); toast(on ? 'Alerts on: you will be told if your node loses the network or a reward is ready.' : 'Alerts off.'); drawLight(); },
  mapZoomIn() { MAP.zoom = Math.min(3, MAP.zoom * 1.25); },
  mapZoomOut() { MAP.zoom = Math.max(0.5, MAP.zoom / 1.25); },
  mapReset() { MAP.zoom = 1; MAP.yaw = 0.6; MAP.pitch = 0.5; MAP.sel = ''; },
  async lookup(d?: number) { const out = $('nh_lr'); if (!out) return; const q = d === -1 ? 'validated' : d === -2 || d === -3 ? (LASTL ? Math.max(1, LASTL + (d === -2 ? -1 : 1)) : 0) : Number(($('nh_lq') as HTMLInputElement | null)?.value || 0); if (q !== 'validated' && !(q > 0)) { out.textContent = 'Type a ledger number first.'; return; } out.textContent = 'Looking…';
    try { const l = await fetchLedger(q as any), txs: any[] = Array.isArray(l.transactions) ? l.transactions : [], types = new Map<string, number>(); for (const x of txs) { const ty = String((x && x.TransactionType) || 'other'); types.set(ty, (types.get(ty) || 0) + 1); }
      LASTL = Number(l.ledger_index) || LASTL; { const i = $('nh_lq') as HTMLInputElement | null; if (i) i.value = String(LASTL); }
      const when = l.close_time != null ? new Date((Number(l.close_time) + 946684800) * 1000).toLocaleString() : '–';
      out.innerHTML = `<div class="dxkv"><span class="mut">Ledger</span><b>#${fm(l.ledger_index)}</b></div><div class="dxkv"><span class="mut">Closed</span><b>${esc(when)}</b></div><div class="dxkv"><span class="mut">Transactions</span><b>${fm(txs.length || l.transaction_count || 0)}</b></div><div class="dxkv"><span class="mut">Hash</span><b style="font-size:.7rem;word-break:break-all">${esc(String(l.ledger_hash || '–'))}</b></div>` + [...types].sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="dxkv"><span class="mut">${esc(k)}</span><b>${v}</b></div>`).join('');
    } catch (e: any) { out.textContent = 'Could not read that ledger: ' + String(e?.message || e); } },
  replay() { const b = $('nh_play'); if (RPL) { clearInterval(RPL); RPL = 0; if (b) b.textContent = 'Replay'; return; } if (!LASTL) { const o = $('nh_lr'); if (o) o.textContent = 'Look up a ledger first, then press Replay to step forward.'; return; } if (b) b.textContent = 'Stop'; RPL = window.setInterval(() => { if (!$('nh_lr')) { clearInterval(RPL); RPL = 0; return; } void (window as any).nh.lookup(-3); }, 2500) as unknown as number; },
  mapOpen(id: string) { const n = MAP.nodes.find(x => x.id === id); if (n) openMapNode(n); else openNode(id); },
  mapPause() { MAP.paused = !MAP.paused; drawMapBar(); },
  mapLabels() { MAP.labels = !MAP.labels; drawMapBar(); },
  mapLight() { MAP.showLight = !MAP.showLight; MAP.sig = ''; drawMapBar(); },
  mapFull() { const c = $('nh_map'); try { if (document.fullscreenElement) void document.exitFullscreen(); else if (c && c.parentElement) void c.parentElement.requestFullscreen(); } catch { /* not supported */ } },
  mapPng() { const c = $('nh_map') as HTMLCanvasElement | null; if (!c) return; c.toBlob(b => { if (!b) return; const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'luma-node-map.png'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }); },
  nodesCsv() { const n = DIR ? DIR.nodes : []; const rows = ['name,tier,online,state,peers,ledger,uptime'].concat(n.map(x => [JSON.stringify(x.name), x.tier, x.online, x.state, x.peers ?? '', x.ledger ?? '', x.uptime ?? ''].join(','))); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rows.join('\n')], { type: 'text/csv' })); a.download = 'luma-nodes.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); },
  summary() { const d = LR; const t = `My LUMA light node: ${fm(L.verified)} ledgers verified, ${d ? fm(d.life, 4) : '0'} LUMA earned, ${d ? d.pays.filter(x => x.state === 'paid').length : 0} collections. Run yours free in Starsky.`; try { void navigator.clipboard.writeText(t); toast('Summary copied'); } catch { toast(t); } },
  auto() { sv(AUTO_K, !autoOn()); toast(autoOn() ? 'Auto-collect on: rewards are paid to your connected wallet as soon as they reach the minimum.' : 'Auto-collect off.'); drawLight(); },
  ftype(t: string) { X.ftype = t; drawLight(); },
  fq(v: string) { X.fq = String(v || '').trim().toLowerCase(); drawLight(); },
  awake() { L.keepAwake = !L.keepAwake; saveL(); if (L.keepAwake) void wake(); else { try { E.wake && E.wake.release(); } catch { /* released */ } } if (tab === 'ctl') drawCtl(); else drawLight(); },
  rename0() { const n = (prompt('Name for this light node', L.name || '') || '').trim().slice(0, 30); if (!n) return; L.name = n; saveL(); void beat(); drawLight(); },
  csv(kind: string) { const rows = kind === 'ledgers' ? ['ledger,hash,close,transactions,verified'].concat(E.ring.map(x => [x.seq, x.hash, new Date(x.close * 1000).toISOString(), x.ntx, x.ok].join(','))) : ['ledger,type,from,to,amount,result'].concat(E.feed.map(x => [x.seq, x.type, x.from, x.to, x.amt, x.res].join(','))); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rows.join('\n')], { type: 'text/csv' })); a.download = 'light-node-' + kind + '.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); },
  copyId() { try { void navigator.clipboard.writeText(L.id); toast('Device id copied'); } catch { /* clipboard unavailable */ } },
  toggle() {
    const nm = $('nh_nm'); if (nm) L.name = String(nm.value || '').trim().slice(0, 30);
    L.on = !L.on; if (L.on) { if (!L.first) L.first = Date.now(); L.kind = kindOf(); } saveL();
    if (L.on) { E.sessionVerified = 0; E.sessionBad = 0; engineStart(); void wake(); toast('Light node started. It checks every ledger while Starsky is open.'); } else { toast('Light node stopped.'); if (!mounted) engineStop(); else { clearInterval(beatT); try { E.wake && E.wake.release(); } catch { /* released */ } E.wake = null; E.wakeOn = false; } }
    draw();
  },
  async createPartial(btn: HTMLButtonElement) {
    const net = String(($('nh_pnet') || {}).value || which()); const nth = MINE.filter(m => m.net === net).length + 1, dk = kindOf(); const name = String(($('nh_pname') || {}).value || '').trim() || `${dk === 'desktop' ? 'Computer' : dk === 'phone' ? 'Phone-managed' : 'Tablet-managed'} node ${nth}`; const msg = (t: string, bad = false) => { PMSG = t; const e = $('nh_pmsg'); if (e) { e.textContent = t; e.style.color = bad ? '#ff6b6b' : ''; } };
    if (net !== which()) return msg('Switch the wallet to LUMA ' + (net === 'main' ? 'Mainnet' : 'Testnet') + ' (top bar) first, so the node joins that network.', true);
    btn.disabled = true; msg('Creating your node…');
    try {
      const r = await fetch(pbase() + '/api/public/request', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ tier: 'partial', label: name, role: 'api', rewardAddress: myAddr() }) }); const j = await r.json().catch(() => ({}));
      if (!r.ok || j.error || !j.id) throw new Error(j.error || 'The control panel did not answer (' + r.status + ')'); if (!j.reportKey) throw new Error('The control panel needs updating to create free nodes (ask the operator to run Update LUMA).');
      PN = { id: j.id, key: j.reportKey, name }; MINE = [...MINE.filter(m => m.id !== j.id), { id: j.id, key: j.reportKey, name, net, at: Date.now() }]; sv(MK, MINE);
      if (!NETINFO) await loadOver(); msg(j.status === 'approved' ? 'Created. Follow the steps below.' : 'Created. The operator still has to approve it; the steps below work as soon as it is.');
      const o = $('nh_pout'); if (o) o.innerHTML = partialOut();
      (window as any)._nhsh = ''; { const o2 = $('nh_pout'); if (o2) o2.innerHTML = partialOut(); }
      if (kindOf() === 'desktop') { (window as any).nh.dl(); msg('Created. The installer is downloading: open it and everything else is automatic.'); } else { if (!L.on) (window as any).nh.toggle(); msg('Created. Your phone now runs a light node, and the steps below connect your computer.'); }
      void refreshMine();
    } catch (e: any) { msg(String(e?.message || e), true); } finally { btn.disabled = false; }
  },
  copy() { navigator.clipboard.writeText((window as any)._nhsh || '').then(() => toast('Copied. Paste it into a terminal.'), () => toast('Could not copy. Use Download file instead.', true)); },
  dl() { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([(window as any)._nhsh || ''], { type: 'application/octet-stream' })); a.download = RunNode.installerFile(((window as any)._nhos || RunNode.detectOs()) as RunNode.InstallOs); a.click(); },
  install(id: string) { const m = MINE.find(x => x.id === id); if (!m || !NETINFO) return toast('Still loading the network details, try again in a moment.', true); const os = RunNode.detectOs(); (window as any)._nhsh = RunNode.installer(NETINFO, m.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'node', true, { url: pbase() + '/api/public/nodes/report', id: m.id, key: m.key }, os); (window as any)._nhos = os; (window as any).nh.dl(); toast('Installer downloaded. Open it on this computer.'); },
  async share(id: string) { const m = MINE.find(x => x.id === id); if (!m) return; const t = m.id + ':' + m.key; try { if ((navigator as any).share) await (navigator as any).share({ title: 'Starsky node pairing code', text: t }); else { await navigator.clipboard.writeText(t); toast('Pairing code copied.'); } } catch { /* share cancelled */ } },
  copyPair(id: string) { const m = MINE.find(x => x.id === id); if (!m) return; navigator.clipboard.writeText(m.id + ':' + m.key).then(() => toast('Pairing code copied. Paste it into Starsky on another device.'), () => toast('Could not copy.', true)); },
  pair() {
    const v = String(($('nh_pair') || {}).value || '').trim(), pm = $('nh_pm'), m = v.match(/^([a-f0-9]{16}):([a-f0-9]{32})$/); if (!m) { if (pm) { pm.textContent = 'That does not look like a pairing code (it has two parts separated by a colon).'; pm.style.color = '#ff6b6b'; } return; }
    if (MINE.some(x => x.id === m[1])) { if (pm) pm.textContent = 'That node is already on this device.'; return; }
    MINE.push({ id: m[1], key: m[2], name: 'Paired node', net: which(), at: Date.now() }); sv(MK, MINE); if (pm) { pm.textContent = 'Added.'; pm.style.color = ''; } void refreshMine();
  },
  async setAddr(id: string) { const m = MINE.find(x => x.id === id); if (!m) return; const a = (prompt('Pay this node\'s rewards to (a LUMA address)', myAddr()) || '').trim(); if (!a) return;
    try { const r = await fetch(pbase() + '/api/public/nodes/address', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ id: m.id, key: m.key, address: a }) }); const j = await r.json().catch(() => ({})); if (!r.ok || j.ok === false) throw new Error(j.error || 'The control panel did not answer'); toast('Rewards for this node now go to ' + short(a, 6, 4)); void refreshMine(); } catch (e: any) { toast(String(e?.message || e), true); } },
  nview(v: 'grid' | 'list') { NV = v; sv('starsky.nodes.view', v); drawNet(); },
  nfilter(k: string, v: any) { (NF as any)[k] = v === 'true' ? true : v === 'false' ? false : v; drawNet(); },
  open(id: string) { openNode(id); },
  close() { document.getElementById('nh_dr')?.remove(); },
  rename(id: string) { const m = MINE.find(x => x.id === id); if (!m) return; const n = (prompt('Name for this node', m.name) || '').trim().slice(0, 60); if (!n) return; m.name = n; sv(MK, MINE); drawMine(); },
  rm(id: string) { if (!confirm('Remove this node from this device? The node itself keeps running; you can add it again with its pairing code.')) return; MINE = MINE.filter(m => m.id !== id); sv(MK, MINE); delete MV[id]; drawMine(); },
};

// ---- Home card helpers: light-node reward tally and collect, read without opening the Run a Node page ----
export const homeRewards = () => ({ ready: lrNow(), life: LR ? LR.life : null as number | null, paid: LR ? LR.pays.filter(x => x.state === 'paid').reduce((t, x) => t + x.amount, 0) : null as number | null, min: LR ? LR.cfg.minPay : 0, on: !!L.on, loaded: !!LR, err: LRerr, busy: LRbusy });
export async function homeRewardsLoad() { if (L && L.id && (!LR || Date.now() - LRat > 60000)) await loadLR(false); }
