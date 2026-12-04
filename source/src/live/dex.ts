// DEX terminal: every AMM pair and order-book market, with chart, trades, holders, order book and a real buy/sell box.
import { ctx } from './ctx.ts';
import * as M from './market.ts';
import { Asset, NATIVE, akey, amtNum, amtTx, esc, fmt, hexName, isNative, issueOf, pctHtml, short, usd, ago, fromKey, tkLetters } from './util.ts';
import { cached, info, req, tryReq } from './chain.ts';
import { chartSvg } from './dexchart.ts';
import * as Mg from './margin.ts';
import * as PM from './procmodal.ts';
import { iconOf as TKicon, registry as TKreg } from './tokens.ts';
import * as IXD from './indexdata.ts';

type Side = 'buy' | 'sell';
export const DX: any = {
  mid: '',
  inv: false,
  lineInv: false,
  flipped: false,
  range: '1d',
  side: 'buy' as Side,
  type: 'market' as 'market' | 'limit',
  amt: '',
  price: '',
  slip: 1,
  post: false,
  scale: 'auto',
  sma: true,
  style: 'candle',
  ema: false,
  boll: false,
  tab: 'trades',
  mode: 'spot',
  dragging: false,
  geom: null as any,
  osub: 'open',
  bgrp: 0,
  bview: 'both',
  hist: null as any,
  fKind: 'all',
  fMin: 0,
  fAcct: '',
  gen: 0,
  markets: [] as M.Market[],
  refs: [] as M.PoolRef[],
  cd: null,
  tr: null,
  tok: null,
  hold: null,
  bookd: null,
  orders: null,
  bal: null as null | { lines: any[]; native: number },
  pc: null as any,
  quote: null as null | M.Quote,
  timer: null as any,
  last: 0,
  err: '',
  msg: '' as string,
  loadedMid: '',
  msgBad: true,
  loading: false,
};
const $ = (id: string) => document.getElementById(id);
const setHtml = (id: string, h: string) => {
  const e = $(id) as any;
  if (e && e.__h !== h) {
    const top = e.scrollTop,
      left = e.scrollLeft;
    e.innerHTML = h;
    e.__h = h;
    if (top || left) {
      e.scrollTop = top;
      e.scrollLeft = left;
    }
  }
};
const mkt = (): M.Market | null => {
  const m = DX.markets.find((x: M.Market) => x.id === DX.mid);
  if (!m) return null;
  return DX.inv ? { id: M.marketId(m.quote, m.base), base: m.quote, quote: m.base, label: m.quote ? M.labelOf(m.quote) + '/' + M.labelOf(m.base) : m.label, pool: m.pool } : m;
};
/** Default way round for the open pair, so nobody has to flip it: the dollar token reads LUMA/USD (USD per 1 LUMA, the number the chart shows),
 *  leverage on any other asset is priced in LUMA per asset, and spot keeps the market's own orientation. A manual flip is kept until another pair or mode is picked. */
const orient = () => {
  const m = DX.markets.find((x: M.Market) => x.id === DX.mid);
  if (!m) return false;
  const asset = isNative(m.base) ? m.quote : isNative(m.quote) ? m.base : null;
  const want = asset && Mg.isUsdKey(akey(asset)) ? isNative(m.quote) : DX.mode === 'margin' ? isNative(m.base) && !isNative(m.quote) : false;
  const changed = DX.inv !== want;
  DX.inv = want;
  return changed;
};
const LPK = 'starsky.dex.lastpair';
const lastPair = (): { id: string; inv: boolean; fl: boolean } | null => { try { const j = JSON.parse(localStorage.getItem(LPK) || 'null'); return j && j.id ? { id: String(j.id), inv: !!j.inv, fl: !!j.fl } : null; } catch { return null; } };
const savePair = () => { try { if (DX.mid) localStorage.setItem(LPK, JSON.stringify({ id: DX.mid, inv: DX.inv, fl: DX.flipped })); } catch {} };
const nm = (a: Asset) => M.labelOf(a);
// never leave the chart on "Reading price history…": give up after 30s or on any error and show why, with a retry
async function safeCandles(m: M.Market, up?: (c: any) => void): Promise<any> {
  const r0 = RANGE();
  const key = 'cd3|' + m.id + '|' + JSON.stringify([m.base, m.quote]) + '|' + r0.k;
  const slow = async (part?: (c: any) => void) => { const r = RANGE(); return M.candles(m, r, part); };
  const quick = async () => { const r = RANGE(); const q = await Promise.race([M.quickCandles(m, r).catch(() => null), new Promise<null>(res => setTimeout(() => res(null), 6000))]); return q && q.list.length > 1 ? q : null; };
  let to: any;
  try {
    // 1) last time's chart for this pair and range, shown at once and refreshed behind it
    let hitT = 0;
    const hit = (() => { try { const j = JSON.parse(localStorage.getItem('starsky.cc.' + 'cdq|' + key) || 'null'); hitT = j && j.t ? j.t : 0; return j && j.v && j.v.list && j.v.list.length > 1 ? j.v : null; } catch { return null; } })();
    const refresh = async () => {
      const q = await quick();
      if (q) { try { localStorage.setItem('starsky.cc.cdq|' + key, JSON.stringify({ t: Date.now(), v: q })); } catch {} }
      return q;
    };
    if (hit) {
      if (r0.sec > 3 * 86400) { if (Date.now() - hitT > 300000 && up) slow().then(c => { if (c && c.list && c.list.length > 1) { try { localStorage.setItem('starsky.cc.cdq|' + key, JSON.stringify({ t: Date.now(), v: c })); } catch {} up(c); } }).catch(() => {}); }   // long ranges: real history, refreshed behind the saved chart
      else refresh().then(q => q && up && up(q)).catch(() => {});
      return hit;
    }
    // 2) trades-based chart from the pool's own history: one read, so the chart is up in a moment
    const q = await refresh();
    if (q) {
      // 3) the exact ledger-by-ledger history follows for the longer ranges and replaces it when ready
      if (up && r0.sec > 3600) Promise.race([slow(), new Promise((_, rej) => { to = setTimeout(() => rej(new Error('slow')), 60000); })]).then((c: any) => c && c.list && c.list.length > 3 && c.list.length >= q.list.length * 0.6 && up(c)).catch(() => {}).finally(() => clearTimeout(to));
      return q;
    }
    // no saved chart and no trade data: read real history, showing the first points the moment they arrive and finishing behind them
    let first: any = null; let wake: (c: any) => void = () => {};
    const firstP = new Promise<any>(res => { wake = res; });
    const full = slow(c => { first = c; wake(c); }).then(c => { if (c && c.list && c.list.length > 1) { try { localStorage.setItem('starsky.cc.cdq|' + key, JSON.stringify({ t: Date.now(), v: c })); } catch {} } wake(c); return c; });
    const got: any = await Promise.race([firstP, new Promise((_, rej) => { to = setTimeout(() => rej(new Error('The node took too long to answer.')), 45000); })]);
    if (got !== undefined && got !== null && !(got.list && got.list.length > 1 && got === first)) return got;
    full.then(c => c && c.list && c.list.length > 1 && up && up(c)).catch(() => {});
    return got;
  } catch (e: any) {
    return { list: [], first: 0, clamped: false, note: 'Could not read price history: ' + String(e?.message || e) + ' Tap a range to retry.' };
  } finally { clearTimeout(to); }
}
const RANGE = () => M.RANGES.find(r => r.k === DX.range) || M.RANGES[2];

/* ---------- balances ---------- */
async function loadBal() {
  const acc = ctx.account();
  if (!acc || !ctx.online()) return (DX.bal = null);
  const [ai, al, inf] = await Promise.all([tryReq('account_info', { account: acc, ledger_index: 'validated' }, 3000), tryReq('account_lines', { account: acc, ledger_index: 'validated', limit: 400 }, 3000), info()]);
  if (!ai || !ai.account_data) return (DX.bal = { lines: [], native: 0 });
  const bal = Number(ai.account_data.Balance) / 1e6;
  const res = inf.reserveBase + inf.reserveInc * (ai.account_data.OwnerCount || 0);
  DX.bal = { lines: (al && al.lines) || [], native: Math.max(0, bal - res) };
}
const balOf = (a: Asset): number => {
  if (!DX.bal) return 0;
  if (isNative(a)) return DX.bal.native;
  const l = DX.bal.lines.find((x: any) => x.currency === a.c && x.account === a.i);
  return l ? Number(l.balance) : 0;
};
const hasLine = (a: Asset) => isNative(a) || (DX.bal && DX.bal.lines.some((x: any) => x.currency === a.c && x.account === a.i));


/* ---------- pair picker: search, balances, sort by volume / 24h / liquidity ---------- */
const PP: any = { q: '', sort: 'liq', vol: new Map<string, number | null>(), busy: false };
function ppRows() {
  const snap: any = DX.tok && DX.tok.now, rows: any[] = DX.tok ? DX.tok.rows : [];
  return DX.markets.map((x: M.Market) => {
    const s = snap && x.pool ? snap.pools.find((p: any) => p.account === x.pool!.account) : null, pxa = snap && x.pool ? snap.px.get(akey(x.pool.a)) : null;
    const tvlN = s && pxa != null ? s.ra * pxa * 2 : null, tvl = tvlN != null && snap.usdPerNative != null ? tvlN * snap.usdPerNative : null;
    const br = rows.find(r => r.key === akey(x.base));
    return { x, id: x.id, label: x.label, tvl, chg: br ? br.chg['24h'] : null, vol: PP.vol.get(x.id) ?? null, bb: DX.bal ? balOf(x.base) : null, qb: DX.bal ? balOf(x.quote) : null };
  });
}
function ppList() {
  const el = document.getElementById('pp_list'); if (!el) return;
  const q = PP.q.trim().toLowerCase(), k = PP.sort;
  const r = ppRows().filter((o: any) => !q || o.label.toLowerCase().includes(q));
  const num = (v: any) => (v == null || !isFinite(v) ? -Infinity : v);
  const key = (o: any) => (k === 'vol' ? o.vol : k === 'chg' ? o.chg : k === 'bal' ? (o.bb || 0) + (o.qb || 0) : o.tvl);
  if (k === 'az') r.sort((a: any, b: any) => a.label.localeCompare(b.label)); else r.sort((a: any, b: any) => num(key(b)) - num(key(a)));
  const shown = r.slice(0, 120);
  el.innerHTML = shown.length ? shown.map((o: any) => `<button class="ppr ${o.id === DX.mid ? 'on' : ''}" onclick="window.dx.pairPick('${esc(o.id)}')"><span class="ppn"><b>${esc(o.label)}</b>${o.x.pool ? '' : '<small class="mut">order book</small>'}<small class="mut">${o.bb != null ? 'You hold ' + fmt(o.bb, 4) + ' ' + esc(nm(o.x.base)) + ' · ' + fmt(o.qb, 4) + ' ' + esc(nm(o.x.quote)) : 'Connect a wallet to see balances'}</small></span><span class="ppv"><span>${o.chg != null ? pctHtml(o.chg) : '<span class="mut">–</span>'}</span><small class="mut">Vol ${o.vol != null ? usd(o.vol) : PP.busy ? '…' : '–'}</small><small class="mut">Liq ${o.tvl != null ? usd(o.tvl) : '–'}</small></span></button>`).join('') + (r.length > shown.length ? `<div class="mut" style="text-align:center;padding:.5rem">Showing ${shown.length} of ${r.length}. Type to narrow the list.</div>` : '') : '<div class="mut" style="text-align:center;padding:1.2rem">No pair matches that search.</div>';
}
async function ppVolumes() {
  if (PP.busy) return; PP.busy = true; ppList();
  try {
    const snap: any = DX.tok && DX.tok.now;
    const rows = ppRows().filter((o: any) => o.x.pool).sort((a: any, b: any) => (b.tvl || 0) - (a.tvl || 0)).slice(0, 14);
    await Promise.all(rows.map(async (o: any) => {
      try {
        const v = await cached('ppv' + o.id, 60000, async () => {
          const tr = (await M.trades(o.x, 200).catch(() => [])) as M.Trade[]; const qpx = isNative(o.x.quote) ? 1 : snap && snap.px.get(akey(o.x.quote));
          if (qpx == null || !snap || snap.usdPerNative == null) return null;
          return tr.filter(t => (t.kind === 'buy' || t.kind === 'sell') && Date.now() - t.ms < 86400e3).reduce((a, t) => a + t.quote, 0) * qpx * snap.usdPerNative;
        });
        PP.vol.set(o.id, v);
      } catch { /* leave blank */ }
    }));
  } finally { PP.busy = false; ppList(); }
}
function ppKey(e: KeyboardEvent) { if (e.key === 'Escape') ppClose(); }
function ppClose() { const e = document.getElementById('pp_ov'); if (e) e.remove(); document.removeEventListener('keydown', ppKey); }
function ppOpen() {
  ppClose(); PP.q = '';
  const ov = document.createElement('div'); ov.id = 'pp_ov'; ov.className = 'ppov';
  ov.onclick = e => { if (e.target === ov) ppClose(); };
  const chips = [['liq', 'Liquidity'], ['vol', 'Volume 24h'], ['chg', '24h change'], ['bal', 'My balance'], ['az', 'A–Z']];
  ov.innerHTML = `<div class="ppbox"><div class="pphd"><b>Choose a pair</b><button class="sm ghost" onclick="window.dx.pairClose()">✕</button></div><input id="pp_q" class="ppq" placeholder="Search pairs, e.g. BTCZ or LUMA" autocomplete="off" autocapitalize="off" spellcheck="false"><div class="ppsort" id="pp_sort">${chips.map(([k, l]) => `<button class="sm ${PP.sort === k ? 'pri' : 'ghost'}" data-k="${k}" onclick="window.dx.pairSort('${k}')">${l}</button>`).join('')}</div><div id="pp_list" class="pplist"></div></div>`;
  document.body.appendChild(ov); document.addEventListener('keydown', ppKey);
  const qi = document.getElementById('pp_q') as HTMLInputElement; qi.oninput = () => { PP.q = qi.value; ppList(); };
  ppList(); void ppVolumes(); setTimeout(() => { try { qi.focus(); } catch { /* ignore */ } }, 50);
}

function dxFit() {
  const r = document.querySelector('#dx_head .dxrow') as HTMLElement | null; if (!r) return;
  (r.style as any).zoom = '1'; const box = r.parentElement && r.parentElement.parentElement ? (document.getElementById('dx_head') as HTMLElement) : null;
  const avail = box ? box.clientWidth : r.clientWidth, need = r.scrollWidth; if (need > avail && avail > 0) (r.style as any).zoom = String(Math.max(0.45, (avail - 2) / need));
}
window.addEventListener('resize', () => dxFit()); (window as any).__dxFit = dxFit;
/* ---------- loading ---------- */
export function shell() {
  return `<div class="dx" id="dx">
    <div class="dxmain">
      <div class="card dxchart">
        <div class="dxbar" id="dx_head"></div>
        <div class="dxbar dxtools" id="dx_tools"></div>
        <div class="dxohlc mono" id="dx_ohlc">&nbsp;</div>
        <div id="dx_chart" class="dxcw"><div class="mut" style="padding:3rem 0;text-align:center">Reading the ledger…</div></div>
      </div>
      <div class="dxsplit" id="dx_split" title="Drag to resize the chart and the tables. Double-click to reset."></div>
      <div class="card dxbelow">
        <div class="dxtabs" id="dx_tabs"></div>
        <div id="dx_table" style="overflow:auto"></div>
      </div>
    </div>
    <div class="dxside">
      <div class="card" id="dx_tok"></div>
      <div class="card" id="dx_trade"></div>
      <div class="card" id="dx_info"></div>
      <details class="card" id="dx_pro_w"><summary style="cursor:pointer"><b>Pro tools</b> <span class="mut" style="font-size:.78rem">planners, safety checks, strategies</span></summary><div id="dx_pro" style="margin-top:.6rem"></div></details>
    </div>
  </div>`;
}
const SPK = 'starsky.dx.split';
const splitRatio = () => {
  try {
    const v = Number(localStorage.getItem(SPK));
    return v >= 25 && v <= 80 ? v : 56;
  } catch {
    return 56;
  }
};
function applySplit() {
  const m = document.querySelector('.dxmain') as HTMLElement | null;
  if (!m) return;
  if (window.innerWidth < 1100) return void (m.style.gridTemplateRows = '');
  const r = splitRatio();
  m.style.gridTemplateRows = `minmax(0,${r}fr) 10px minmax(0,${100 - r}fr)`;
}
function bindSplit() {
  const h = $('dx_split') as any;
  if (!h || h.__b) return;
  h.__b = 1;
  h.onpointerdown = (ev: PointerEvent) => {
    ev.preventDefault();
    const m = document.querySelector('.dxmain') as HTMLElement;
    const move = (e: PointerEvent) => {
      const r = m.getBoundingClientRect();
      const v = Math.round(Math.min(80, Math.max(25, ((e.clientY - r.top) / r.height) * 100)));
      try {
        localStorage.setItem(SPK, String(v));
      } catch {}
      applySplit();
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (DX.cd) renderChart(true);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  h.ondblclick = () => {
    try {
      localStorage.removeItem(SPK);
    } catch {}
    applySplit();
    if (DX.cd) renderChart(true);
  };
}
export function fit() {
  const e = $('dx');
  if (!e) return;
  applySplit();
  bindSplit();
  if (window.innerWidth < 1100) return void (e.style.height = '');
  e.style.height = Math.max(560, window.innerHeight - e.getBoundingClientRect().top - 18) + 'px';
  if (DX.cd) renderChart(true);
}
let fitBound = false;
import * as DP from './dexpro.ts';
import * as DXA from './dexplus.ts';
import * as LT from './livetabs.ts';
function renderPro() { const d = document.getElementById('dx_pro_w') as HTMLDetailsElement | null, h = document.getElementById('dx_pro'); if (!d || !h || !d.open) return; const a = document.activeElement; if (a && h.contains(a) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(a.tagName)) return; h.innerHTML = DP.proHtml(); }
export function mount() {
  (window as any).dxp = DP.proApi(renderPro); DP.setLive(() => { const m = (DX.markets || []).find((x: any) => x.id === DX.mid); return { label: m ? m.label : 'this market', asks: (DX.bookd && DX.bookd.asks) || [], bids: (DX.bookd && DX.bookd.bids) || [], trades: DX.tr || [], price: DX.pc && DX.pc.now != null ? DX.pc.now : null }; }); const dw = document.getElementById('dx_pro_w'); if (dw) dw.addEventListener('toggle', renderPro);
  clearInterval(DX.timer);
  if (!fitBound) {
    fitBound = true;
    window.addEventListener('resize', () => {
      clearTimeout((fit as any).t);
      (fit as any).t = setTimeout(fit, 120);
    });
  }
  setTimeout(fit, 0);
  DX.timer = setInterval(() => {
    if (!document.getElementById('dx')) return clearInterval(DX.timer);
    if (ctx.online() && !document.hidden) tick();
  }, 8000);
  renderAll();
  load();
}
export function unmount() {
  clearInterval(DX.timer);
}
const stale = (g: number) => g !== DX.gen || !document.getElementById('dx');

export async function load(keepSelection = true) {
  const g = ++DX.gen;
  if (!ctx.online()) {
    DX.err = 'Not connected to a node yet.';
    renderAll();
    return;
  }
  DX.err = '';
  DX.loading = true;
  try {
    TKreg().catch(() => []);
    const refs = await M.poolRefs();
    DX.refs = refs;
    DX.markets = M.marketsFrom(refs);
    if (stale(g)) return;
    if (!DX.markets.length) {
      DX.err = 'No pools or markets exist on this network yet. Create a pool on the Liquidity Pools page to start trading.';
      renderAll();
      return;
    }
    if (DX.wantSymV) { const id = api.findSym(DX.wantSymV); DX.wantSymV = ''; if (id) { DX.mid = id; DX.inv = false; DX.flipped = false; } }
    if (DX.wantKey) {
      const id = api.findFor(DX.wantKey);
      DX.wantKey = '';
      if (id) {
        DX.mid = id;
        DX.inv = false;
      }
    }
    if (!keepSelection || !DX.markets.find((m: M.Market) => m.id === DX.mid)) {
      const last = lastPair();
      const native = DX.markets.filter((m: M.Market) => isNative(m.quote));
      const lusd = DX.markets.find((m: M.Market) => (isNative(m.base) && Mg.isUsdKey(akey(m.quote))) || (isNative(m.quote) && Mg.isUsdKey(akey(m.base))));
      const phone = (() => { try { return window.matchMedia('(pointer:coarse)').matches || window.innerWidth <= 820; } catch { return false; } })();
      if (phone && lusd && !(DX as any).picked) { DX.mid = lusd.id; DX.inv = false; DX.flipped = false; }
      else if (last && DX.markets.find((m: M.Market) => m.id === last.id)) { DX.mid = last.id; DX.inv = !!last.inv; DX.flipped = last.fl; }
      else { DX.mid = (native[0] || DX.markets[0]).id; DX.inv = false; }
    }
    if (!DX.flipped) orient();
    if (DX.loadedMid !== DX.mid + (DX.inv ? '~' : '')) DX.cd = DX.tr = DX.tok = DX.hold = DX.bookd = DX.pc = DX.mini = null; DX.holdPart = 0;
    DX.loadedMid = DX.mid + (DX.inv ? '~' : '');
    renderAll();
    const m = mkt() as M.Market;
    // price first, on its own: seed with the last price seen for this pair (instant), then one pool read for the live one; nothing else waits for this
    const pxKey = 'starsky.dex.px.' + JSON.stringify([m.base, m.quote]);
    if (!DX.pc) { try { const j = JSON.parse(localStorage.getItem(pxKey) || 'null'); if (j && j.now > 0) { DX.pc = { now: j.now, ch: {} }; renderHead(); } } catch {} }
    const priceJob = (async () => {
      const dp = M.directPool(DX.refs, m.base, m.quote);
      const sPool = dp ? await M.poolState(dp).catch(() => null) : null;
      if (stale(g)) return;
      const now = sPool ? M.poolPrice(sPool, m.base) : null;
      if (now != null && now > 0) { DX.pc = DX.pc && DX.pc.ch && Object.keys(DX.pc.ch).length ? { ...DX.pc, now } : { now, ch: {} }; try { localStorage.setItem(pxKey, JSON.stringify({ now })); } catch {} renderHead(); renderInfo(); }
    })();
    // right-hand panel on its own fast path: changes, supply (market cap), pool liquidity and holders, each shown from the last visit at once and refreshed
    const sk = JSON.stringify([m.base, m.quote]);
    const lsGet = (k: string): any => { try { return JSON.parse(localStorage.getItem('starsky.dex.' + k + '.' + sk) || 'null'); } catch { return null; } };
    const lsSet = (k: string, v: any) => { try { localStorage.setItem('starsky.dex.' + k + '.' + sk, JSON.stringify(v)); } catch {} };
    if (!DX.mini) { const j = lsGet('mini'); if (j) DX.mini = j; }
    if (!DX.hold) { const j = lsGet('hold'); if (j && j.count != null) DX.hold = j; }
    if (DX.pc && (!DX.pc.ch || !Object.keys(DX.pc.ch).length)) { const j = lsGet('chg'); if (j) DX.pc = { ...DX.pc, ch: j }; }
    renderTok();
    const statsJob = (async () => {
      const dp = M.directPool(DX.refs, m.base, m.quote);
      // changes (5m / 1h / 24h / 7d): four reads of this one pool, no all-pool snapshots
      const chgP = dp ? (async () => {
        await priceJob.catch(() => {}); const ws = await M.windowSeqs(); const nowP = DX.pc && DX.pc.now != null ? DX.pc.now : null;
        const out: Record<string, { v: number | null; partial: boolean }> = {};
        await Promise.all(ws.map(async w => {
          let partial = false; let st = w.w.k === 'all' ? null : (await M.poolState(dp, w.seq).catch(() => null)) || (await M.poolState(dp, w.seq).catch(() => null));
          if (!st) { st = await M.poolState(dp, await M.firstSeen(dp)).catch(() => null); partial = w.w.k !== 'all'; }
          const then = st ? M.poolPrice(st, m.base) : null; const nw = nowP;
          out[w.w.k] = { v: nw != null && then != null && then > 0 ? (nw / then - 1) * 100 : null, partial };
        }));
        if (stale(g)) return; if (!DX.pc || DX.pc.now == null) return;
        const old: any = DX.pc.ch || {}; for (const k of Object.keys(out)) if (out[k].v == null && old[k] && old[k].v != null) out[k] = old[k];   // a missed read never blanks a number already shown
        DX.pc = { ...DX.pc, ch: out }; lsSet('chg', out); renderHead(); renderTok();
      })().catch(() => {}) : Promise.resolve();
      // supply (market cap) and this pool's liquidity
      const miniP = (async () => {
        const [sup, st] = await Promise.all([M.supplyOf(m.base).catch(() => null), dp ? M.poolState(dp).catch(() => null) : Promise.resolve(null)]);
        if (stale(g)) return;
        const tvlQ = st ? 2 * (akey(st.a) === akey(m.quote) ? st.ra : st.rb) : null;
        DX.mini = { supply: sup ?? (DX.mini ? DX.mini.supply : null), tvlQ: tvlQ ?? (DX.mini ? DX.mini.tvlQ : null) }; lsSet('mini', DX.mini); renderTok();
        // holders after supply
        const pools = new Set<string>(DX.refs.map((q: M.PoolRef) => q.account));
        const h = await M.holders(m.base, sup, pools, n => { if (!stale(g) && !DX.hold) { DX.holdPart = n; renderTok(); } }).catch(() => null);
        if (stale(g) || !h) return; DX.hold = h; DX.holdAt = Date.now(); try { lsSet('hold', h); } catch {} renderTok(); if (DX.tab === 'holders') renderTable();
      })().catch(() => {});
      await Promise.all([chgP, miniP]);
    })();
    const chartJob = safeCandles(m, c2 => { if (!stale(g) && DX.mid + (DX.inv ? '~' : '') === DX.loadedMid) { DX.cd = c2; renderChart(); renderHead(); } }).then(c => {
        if (stale(g)) return;
        DX.cd = c;
        renderChart();
        if (c.list.length > 1)
          M.tradesSince(m, c.list[0].t).then(tt => {
            if (stale(g) || DX.cd !== c) return;
            M.applyVolume(c.list, tt);
            renderChart();
          });
        renderHead();
        renderTok();
      });
    const jobs: Promise<any>[] = [
      statsJob,
      loadBal().then(() => !stale(g) && (renderTrade(), renderTok())),
      priceJob,
      chartJob,
      M.trades(m, 200).then(t => {
        if (stale(g)) return;
        DX.tr = t;
        renderTable();
        renderInfo();
        renderTok();
      }),
      M.tokenTable([m.base, m.quote], true).then(t1 => { if (stale(g) || DX.tok) return; DX.tok = t1; if (!DX.pc || DX.pc.now == null) { const r = M.ratio(t1.now, m.base, m.quote); if (r != null) DX.pc = { now: r, ch: {} }; } renderHead(); renderTok(); }).catch(() => {}),
      M.tokenTable([m.base, m.quote]).then(async t => {
        if (stale(g)) return;
        DX.tok = t;
        const pcNew = await pairChanges(m, t);
        if (stale(g)) return;   // a slower answer for the previous pair must not overwrite the new pair's price
        { const old: any = DX.pc && DX.pc.ch ? DX.pc.ch : {}, nw: any = pcNew && pcNew.ch ? pcNew.ch : {}; for (const k of Object.keys(old)) if (old[k] && old[k].v != null && !(nw[k] && nw[k].v != null)) nw[k] = old[k]; }   // keep what is already on screen where the slower pass has nothing
        DX.pc = pcNew;
        renderHead();
        renderTok();
        renderInfo();
        const row = t.rows.find(r => r.key === akey(m.base));
        const pools = new Set<string>(DX.refs.map((p: M.PoolRef) => p.account));
        if (DX.holdAt && Date.now() - DX.holdAt < 120000) return;
        M.holders(m.base, row ? row.supply : null, pools).then(h => {
          if (stale(g)) return;
          DX.hold = h;
          renderTok();
          if (DX.tab === 'holders') renderTable();
        });
      }),
      M.book(m, 40).then(b => {
        if (stale(g)) return;
        DX.bookd = b; DP.snapBook(DP.getLive());
        if (DX.tab === 'book' || LT.isLive(DX.tab)) renderTable();
        renderInfo();
      }),
      loadOrders().then(() => !stale(g) && DX.tab === 'orders' && renderTable()),
    ];
    await Promise.allSettled([priceJob, chartJob]);   // the page is live as soon as the price and chart are in; the rest keeps filling in
    if (g === DX.gen) DX.loading = false;
    DX.last = Date.now();
    quoteNow();
    await Promise.allSettled(jobs);
  } catch (e: any) {
    DX.err = String(e?.message || e);
    renderAll();
  }
  if (g === DX.gen) DX.loading = false;
}
async function loadOrders() {
  const acc = ctx.account();
  if (!acc) return (DX.orders = []);
  const r: any = await tryReq('account_offers', { account: acc, limit: 100 }, 3000);
  DX.orders = (r && r.offers) || [];
  loadHist().then(() => DX.tab === 'orders' && renderTable());
}
async function pairChanges(m: M.Market, t: { now: M.Snap; ws: M.WinSnap[] }) {
  const dp = M.directPool(DX.refs, m.base, m.quote);
  const nowP = dp ? (await M.poolState(dp)) : null;
  const now = nowP ? M.poolPrice(nowP, m.base) : M.ratio(t.now, m.base, m.quote);
  const out: Record<string, { v: number | null; partial: boolean }> = {};
  for (const w of t.ws) {
    let then: number | null = null,
      partial = false;
    if (dp) {
      let s = w.w.k === 'all' ? null : await M.poolState(dp, w.seq);
      if (!s) {
        s = await M.poolState(dp, await M.firstSeen(dp));
        partial = w.w.k !== 'all';
      }
      then = s ? M.poolPrice(s, m.base) : null;
    } else then = M.ratio(w.snap, m.base, m.quote);
    out[w.w.k] = { v: now != null && then != null && then > 0 ? (now / then - 1) * 100 : null, partial };
  }
  return { now, ch: out };
}

export async function tick() {
  const m = mkt();
  if (!m || DX.loading) return;
  const g = DX.gen;
  try {
    await loadBal();
    if (stale(g)) return;
    const dp = M.directPool(DX.refs, m.base, m.quote);
    if (dp) {
      const s = await M.poolState(dp);
      if (stale(g)) return;   // the pair was switched while this was in flight: never write the old pair's price onto the new one
      if (s && DX.pc) DX.pc.now = M.poolPrice(s, m.base);
    }
    if (Date.now() - DX.last > 12000) {
      DX.last = Date.now();
      const [t, b] = await Promise.all([M.trades(m, 200), M.book(m)]);
      if (stale(g)) return;
      DX.tr = t;
      DX.bookd = b; DP.snapBook(DP.getLive());
      await loadOrders();
      if (DX.tab === 'trades' || DX.tab === 'book' || DX.tab === 'orders' || LT.isLive(DX.tab)) renderTable();
      renderInfo();
    }
    renderHead();
    renderChart(true);
    renderTrade(true);
    renderTok();
    quoteNow();
  } catch {}
}

/* ---------- rendering ---------- */
function renderAll() {
  renderHead();
  renderTools();
  renderChart();
  renderTabs();
  renderTable();
  renderTok();
  renderTrade();
  renderInfo();
}
const livePrice = (): number | null => (DX.pc && DX.pc.now != null ? DX.pc.now : DX.cd && DX.cd.list.length ? DX.cd.list[DX.cd.list.length - 1].c : null);
const usdOfQuote = (): number | null => {
  const m = mkt();
  if (!m || !DX.tok) return null;
  return M.usdPx(DX.tok.now, akey(m.quote));
};
function renderHead() {
  const m = mkt();
  if (!DX.markets.length || !m) {
    setHtml('dx_head', `<span class="mut">${esc(DX.err || 'Loading markets…')}</span>`);
    return;
  }
  const p = livePrice();
  const d24 = DX.pc ? DX.pc.ch['24h'] : null;
  const qusd = usdOfQuote();
  // price block: redrawn on every call, even while the pair list is focused (it used to be skipped, which left the old pair's price under the new pair's name)
  const dyn = `<div class="dxrow"><div class="dxprice"><span class="mono">${p == null ? '–' : fmt(p)}</span> <small>${esc(nm(m.quote))}</small>${qusd != null && p != null ? ` <small class="mut">≈ ${usd(p * qusd)}</small>` : ''}</div>
     ${d24 ? `<div class="dx24">${pctHtml(d24.v)}${d24.partial ? '<small class="mut" title="Longer than this market has existed: change since it listed"> *</small>' : ''}<small class="mut"> 24h</small></div>` : ''}</div>`;
  const dynEl = document.getElementById('dx_hdyn') as any;
  setHtml(
    'dx_head',
    `<button class="dxpb" title="Choose a pair" onclick="window.dx.pairOpen()"><b>${esc(m.label)}</b><span>▾</span></button>
     <button class="sm ghost" title="Flip base and quote" onclick="window.dx.flip()">⇄</button>
     <span id="dx_hdyn" style="display:contents">${dyn}</span>
     <div style="flex:1"></div>
     <button class="sm ghost dxshare" title="Share to Social" aria-label="Share to Social" onclick="window.dx.share()"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7"/><path d="M16 6l-4-4-4 4"/><path d="M12 2v14"/></svg></button>
     <span class="dxbrk"></span><span class="mut dxnote">${DX.cd && DX.cd.note ? esc(DX.cd.note) : ''}</span>`
  );
  dxFit(); setTimeout(dxFit, 60);
}
function renderTools() {
  setHtml(
    'dx_tools',
    `<div class="seg">${M.RANGES.map(r => `<button class="${DX.range === r.k ? 'on' : ''}" onclick="window.dx.setRange('${r.k}')">${r.label}</button>`).join('')}</div>
     <div style="flex:1"></div>
     <div class="seg">${(['pct', 'log', 'auto'] as const).map(k => `<button class="${DX.scale === k ? 'on' : ''}" onclick="window.dx.setScale('${k}')">${k === 'pct' ? '%' : k}</button>`).join('')}</div>
     <div class="seg">${([['candle', 'Candles'], ['hollow', 'Hollow'], ['ohlc', 'Bars'], ['line', 'Line'], ['step', 'Step'], ['area', 'Area']] as const).map(([k, l]) => `<button class="${DX.style === k ? 'on' : ''}" onclick="window.dx.setStyle('${k}')">${l}</button>`).join('')}</div>
     <div class="seg"><button class="${DX.sma ? 'on' : ''}" onclick="window.dx.toggleSma()" title="Moving averages 7 and 25">MA</button><button class="${DX.ema ? 'on' : ''}" onclick="window.dx.toggleInd('ema')" title="Exponential average (20)">EMA</button><button class="${DX.boll ? 'on' : ''}" onclick="window.dx.toggleInd('boll')" title="Bollinger bands (20, 2)">BB</button></div>`
  );
}
function renderChart(soft = false) {
  const el = $('dx_chart');
  if (!el) return;
  if (!DX.cd) {
    if (!soft) {
      el.innerHTML = '<div class="mut" style="padding:3rem 0;text-align:center">Reading price history from the ledger…</div>';
      (el as any).__h = null;
    }
    return;
  }
  if (DX.dragging) return;
  const m0 = mkt();
  // the leverage lines are kept in LUMA per asset; when the chart is flipped (asset as the quote) they are drawn at 1/price, which puts stop loss and liquidation on the other side automatically
  DX.lineInv = !!(m0 && !isNative(m0.quote) && isNative(m0.base));
  const lines = m0 && isNative(m0.quote) && !isNative(m0.base) ? Mg.chartLines(akey(m0.base), DX.mode === 'margin') : DX.lineInv ? Mg.chartLines(akey(m0!.quote), DX.mode === 'margin').filter((l: any) => l.price > 0).map((l: any) => ({ ...l, price: 1 / l.price })) : [];
  const { svg, geom } = chartSvg(DX.cd.list, { scale: DX.scale, sma: DX.sma, style: DX.style, ema: DX.ema, boll: DX.boll, rangeSec: RANGE().sec, lines, volUnit: m0 ? nm(m0.quote) : '', h: Math.max(260, Math.min(760, Math.round((el.clientHeight / Math.max(1, el.clientWidth)) * 1000))) }, livePrice());
  DX.geom = geom;
  if ((el as any).__h !== svg) {
    el.innerHTML = svg;
    (el as any).__h = svg;
    bindCross();
    bindDrag();
  }
  const l = DX.cd.list[DX.cd.list.length - 1];
  if (l) setOhlc(DX.cd.list.length - 1);
}
function setOhlc(i: number) {
  const c = DX.cd && DX.cd.list[i];
  const m = mkt();
  const e = $('dx_ohlc');
  if (!c || !m || !e) return;
  const ch = (c.c / c.o - 1) * 100;
  e.innerHTML = `${esc(m.label)} · ${esc(DX.range)} · <span class="mut">${new Date(c.t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span> &nbsp; O <b>${fmt(c.o)}</b> H <b>${fmt(c.h)}</b> L <b>${fmt(c.l)}</b> C <b>${fmt(c.c)}</b> ${pctHtml(ch)} ${c.flow ? `&nbsp; pool flow <b>${fmt(c.flow)}</b>` : ''}`;
}
function bindDrag() {
  const svg = $('dx_svg') as any;
  if (!svg) return;
  svg.querySelectorAll('.dxhit').forEach((h: any) => {
    h.onpointerdown = (ev: PointerEvent) => {
      ev.preventDefault();
      const id = h.getAttribute('data-id');
      const g = h.parentNode as any;
      const y0 = Number(g.getAttribute('data-y'));
      const geo = DX.geom;
      if (!geo || geo.lo == null) return;
      DX.dragging = true;
      let price = 0;
      const toPrice = (cy: number) => {
        const r = svg.getBoundingClientRect();
        const y = Math.min(geo.PT + geo.plotH, Math.max(geo.PT, ((cy - r.top) / r.height) * geo.h));
        const t = 1 - (y - geo.PT) / geo.plotH;
        return { y, p: geo.log ? Math.exp(Math.log(geo.lo) + t * (Math.log(geo.hi) - Math.log(geo.lo))) : geo.lo + t * (geo.hi - geo.lo) };
      };
      const move = (e: PointerEvent) => {
        const q = toPrice(e.clientY);
        price = q.p;
        g.setAttribute('transform', `translate(0 ${q.y - y0})`);
        const tx = g.querySelector('.dxlt');
        if (tx) tx.textContent = fmt(q.p);
      };
      const up = (e: PointerEvent) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        DX.dragging = false;
        const q = toPrice(e.clientY);
        if (Math.abs(q.y - y0) < 2) return void renderChart(true);
        (($('dx_chart') as any) || {}).__h = null;
        Mg.dragEnd(id, DX.lineInv && q.p > 0 ? 1 / q.p : q.p);
        renderChart(true);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    };
  });
}
function bindCross() {
  const svg = $('dx_svg') as any;
  const xh = $('dx_xh');
  if (!svg || !DX.cd) return;
  svg.onmousemove = (ev: MouseEvent) => {
    const r = svg.getBoundingClientRect();
    const x = ((ev.clientX - r.left) / r.width) * 1000;
    const n = DX.cd.list.length;
    const i = Math.min(n - 1, Math.max(0, Math.floor(((x - 6) / (1000 - 6 - 74)) * n)));
    if (xh) {
      xh.setAttribute('x1', String(6 + ((1000 - 80) / n) * (i + 0.5)));
      xh.setAttribute('x2', String(6 + ((1000 - 80) / n) * (i + 0.5)));
      (xh as any).style.display = '';
    }
    setOhlc(i);
  };
  svg.onmouseleave = () => {
    if (xh) (xh as any).style.display = 'none';
    setOhlc(DX.cd.list.length - 1);
  };
}
function renderTabs() {
  const T: [string, string][] = [
    ['trades', 'Trades'],
    ['pools', 'Pools'],
    ['holders', 'Holders'],
    ['book', 'Order book'],
    ['orders', 'Orders'],
    ['positions', 'Leverage'],
    ...LT.TABS,
  ];
  setHtml('dx_tabs', T.map(([k, l]) => `<button class="${DX.tab === k ? 'on' : ''}" onclick="window.dx.setTab('${k}')">${l}</button>`).join(''));
}
const kindTag = (k: string) => (k === 'buy' ? '<b class="up">BUY</b>' : k === 'sell' ? '<b class="dn">SELL</b>' : k === 'add' ? '<b style="color:var(--b1)">ADD LIQ</b>' : '<b style="color:var(--warn)">REMOVE LIQ</b>');
function renderTable() {
  renderTabs();
  const m = mkt();
  if (!m) return setHtml('dx_table', '');
  if (DX.tab === 'trades') {
    if (!DX.tr) return setHtml('dx_table', '<div class="mut" style="padding:1.2rem">Reading the pool’s transactions…</div>');
    const q = DX.fAcct.trim().toLowerCase();
    const qu = usdOfQuote();
    const rows = DX.tr.filter((t: M.Trade) => {
      if (DX.fKind === 'trades' && (t.kind === 'add' || t.kind === 'remove')) return false;
      if (DX.fKind === 'liq' && t.kind !== 'add' && t.kind !== 'remove') return false;
      if (DX.fMin > 0 && t.quote < DX.fMin) return false;
      if (q && !(t.who.toLowerCase().includes(q) || ctx.show(t.who).toLowerCase().includes(q))) return false;
      return true;
    });
    DX.rows = rows.slice(0, 80);
    const mx = Math.max(0, ...DX.rows.map((t: M.Trade) => t.quote));
    const chips = (k: string, l: string) => `<button class="chip ${DX.fKind === k ? 'on' : ''}" onclick="window.dx.fk('${k}')">${l}</button>`;
    const mins = [0, 10, 100, 1000].map(v => `<button class="chip ${DX.fMin === v ? 'on' : ''}" onclick="window.dx.fm(${v})">${v ? fmt(v) + '+' : 'Any'}</button>`).join('');
    setHtml(
      'dx_table',
      `<div class="dxfilters">${chips('all', 'All')}${chips('trades', 'Trades')}${chips('liq', 'Liquidity')}<span class="mut" style="margin-left:.8rem">MIN ${esc(nm(m.quote))}</span>${mins}<input placeholder="Account…" value="${esc(DX.fAcct)}" oninput="window.dx.fa(this.value)" style="width:9rem;margin-left:auto;padding:.25rem .6rem"></div>
       <table class="dxt"><thead><tr><th>Time</th><th>Type</th><th class="r">USD</th><th class="r">Amount</th><th class="r">Value</th><th class="r">Price (${esc(nm(m.quote))})</th><th>Trader</th></tr></thead><tbody>
       ${
         rows
           .slice(0, 80)
           .map(
             (t: M.Trade, i: number) => `<tr class="trw ${t.kind}" style="--gi:${(0.12 + 0.3 * Math.min(1, t.quote / (mx || 1))).toFixed(2)}" onclick="window.dx.hist(${i})" title="Click for the full details"><td class="mut">${t.ms ? ago(Date.now() - t.ms) : '–'}</td><td>${kindTag(t.kind)}</td><td class="r">${qu != null ? usd(t.quote * qu) : '–'}</td><td class="r">${fmt(t.base)} <small class="mut">${esc(nm(m.base))}</small></td><td class="r"><small class="mut">${esc(nm(m.quote))}</small> ${fmt(t.quote)}</td><td class="r mono">${t.price != null ? fmt(t.price) : '–'}</td><td><a class="who" href="#" onclick="window.dx.who('${esc(t.who)}');return false">${esc(short(ctx.show(t.who), 6, 5))}</a> <a class="mut" href="#" title="${esc(t.hash)}" onclick="window.dx.tx('${esc(t.hash)}');return false">tx</a></td></tr>`
           )
           .join('') || '<tr><td colspan="7" class="mut" style="padding:1rem">No matching activity in this pool yet.</td></tr>'
       }
       </tbody></table>${!M.directPool(DX.refs, m.base, m.quote) ? '<div class="mut" style="padding:.6rem">This market has no pool: only the order book trades here.</div>' : ''}`
    );
  } else if (DX.tab === 'pools') {
    const used = DX.refs.filter((p: M.PoolRef) => [akey(m.base), akey(m.quote)].some(k => akey(p.a) === k || akey(p.b) === k));
    const snap = DX.tok ? DX.tok.now : null;
    setHtml(
      'dx_table',
      `<table class="dxt"><thead><tr><th>Pool</th><th class="r">Reserves</th><th class="r">TVL</th><th class="r">Price</th><th class="r">Fee</th><th></th></tr></thead><tbody>${used
        .map((p: M.PoolRef) => {
          const s = snap && snap.pools.find((x: M.PoolState) => x.account === p.account);
          const tvl = s && snap.px.has(akey(p.a)) ? s.ra * snap.px.get(akey(p.a)) * 2 : null;
          const tu = tvl != null && snap.usdPerNative != null ? tvl * snap.usdPerNative : null;
          return `<tr><td><b>${esc(nm(p.a))}/${esc(nm(p.b))}</b></td><td class="r">${s ? fmt(s.ra) + ' ' + esc(nm(p.a)) + '<br>' + fmt(s.rb) + ' ' + esc(nm(p.b)) : '…'}</td><td class="r">${tu != null ? usd(tu) : tvl != null ? fmt(tvl) + ' ' + esc(ctx.native()) : '–'}</td><td class="r mono">${s ? fmt(M.poolPrice(s, m.base)) : '–'}</td><td class="r">${p.fee}%</td><td class="r"><button class="sm" onclick="window.dx.pickPool('${esc(akey(p.a))}','${esc(akey(p.b))}')">Trade</button> <button class="sm pri" onclick="window.lp.openDeposit('${esc(p.account)}')">Deposit</button> <button class="sm" onclick="window.lp.openWithdraw('${esc(p.account)}')">Withdraw</button></td></tr>`;
        })
        .join('')}</tbody></table>`
    );
  } else if (DX.tab === 'holders') {
    const h = DX.hold;
    if (!h) return setHtml('dx_table', '<div class="mut" style="padding:1.2rem">Counting holders on the ledger…</div>');
    setHtml(
      'dx_table',
      `<div class="mut" style="padding:.4rem .2rem">${h.count} holders of ${esc(nm(m.base))}${h.truncated ? ' (first pages only)' : ''}</div><table class="dxt"><thead><tr><th>#</th><th>Account</th><th class="r">Balance</th><th class="r">Share</th></tr></thead><tbody>${h.top
        .map((x: M.HolderRow, i: number) => `<tr><td class="mut">${i + 1}</td><td><a class="who" href="#" onclick="window.dx.who('${esc(x.addr)}');return false">${esc(short(ctx.show(x.addr), 8, 6))}</a> ${x.tag ? `<span class="tag">${x.tag}</span>` : ''}</td><td class="r">${fmt(x.bal)}</td><td class="r">${x.share != null ? x.share.toFixed(2) + '%' : '–'}</td></tr>`)
        .join('')}</tbody></table>`
    );
  } else if (DX.tab === 'book') {
    renderBook(m);
  } else if (LT.isLive(DX.tab)) {
    setHtml('dx_table', LT.html(DX.tab, DP.getLive()));
  } else if (DX.tab === 'positions') {
    setHtml('dx_table', '<div id="dx_pos" style="padding:.4rem .2rem"></div>');
    Mg.refresh(false);
    Mg.paintNow();
  } else {
    renderOrders(m);
  }
}
const GRP = [0, 0.1, 0.5, 1, 5]; // price buckets, % of price (0 = every level)
function renderBook(m: M.Market) {
  const b = DX.bookd;
  if (!b) return setHtml('dx_table', '<div class="mut" style="padding:1.2rem">Reading the order book…</div>');
  const q = nm(m.quote),
    bn = nm(m.base);
  const mid0 = b.asks[0] && b.bids[0] ? (b.asks[0].price + b.bids[0].price) / 2 : livePrice();
  const g = GRP[DX.bgrp] || 0;
  const grp = (rows: M.BookLvl[], up: boolean) => {
    if (!g || !mid0) return rows.map(r => ({ price: r.price, base: r.base, quote: r.quote, n: 1 }));
    const step = mid0 * (g / 100);
    const mp = new Map<number, { price: number; base: number; quote: number; n: number }>();
    for (const r of rows) {
      const k = (up ? Math.ceil : Math.floor)(r.price / step - 1e-9) * step;
      const e = mp.get(k) || { price: k, base: 0, quote: 0, n: 0 };
      e.base += r.base;
      e.quote += r.quote;
      e.n++;
      mp.set(k, e);
    }
    return [...mp.values()].sort((x, y) => (up ? x.price - y.price : y.price - x.price));
  };
  const asks = grp(b.asks, true),
    bids = grp(b.bids, false);
  const cum = (rows: any[]) => {
    let c = 0;
    return rows.map(r => ({ ...r, cum: (c += r.base) }));
  };
  const A = cum(asks),
    B = cum(bids);
  const mx = Math.max(1e-18, A.length ? A[A.length - 1].cum : 0, B.length ? B[B.length - 1].cum : 0);
  const depth = (() => {
    if (!A.length && !B.length) return '';
    const W = 400, H = 70, px = [...A.map(r => r.price), ...B.map(r => r.price)], lo = Math.min(...px), hi = Math.max(...px), span = hi - lo || 1;
    const X = (v: number) => ((v - lo) / span) * W, Y = (c: number) => H - (c / mx) * (H - 4);
    const path = (rows: any[]) => rows.length ? `M${X(rows[0].price).toFixed(1)},${H} ` + rows.map(r => `L${X(r.price).toFixed(1)},${Y(r.cum).toFixed(1)}`).join(' ') + ` L${X(rows[rows.length - 1].price).toFixed(1)},${H} Z` : '';
    return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="width:100%;height:4.2rem;margin:.2rem 0 .5rem;display:block"><path d="${path(B)}" fill="rgba(0,255,140,.18)" stroke="#00e07e" stroke-width="1" vector-effect="non-scaling-stroke"/><path d="${path(A)}" fill="rgba(255,69,58,.18)" stroke="#ff453a" stroke-width="1" vector-effect="non-scaling-stroke"/></svg>`;
  })();
  const row = (r: any, cls: string, col: string) => `<tr class="clk" onclick="window.dx.bookPx(${r.price})"><td class="mono ${cls}">${fmt(r.price)}</td><td class="r">${fmt(r.base)}</td><td class="r">${fmt(r.quote)}</td><td class="r mut">${fmt(r.cum)}</td><td class="bkbar"><i style="width:${Math.min(100, (r.cum / mx) * 100)}%;background:${col}"></i></td></tr>`;
  const head = `<thead><tr><th>Price (${esc(q)})</th><th class="r">${esc(bn)}</th><th class="r">${esc(q)}</th><th class="r">Total ${esc(bn)}</th><th style="width:22%">Depth</th></tr></thead>`;
  const lp = livePrice();
  const spread = b.asks[0] && b.bids[0] ? b.asks[0].price - b.bids[0].price : null;
  const sp = spread != null && mid0 ? (spread / mid0) * 100 : null;
  const showA = DX.bview !== 'bids',
    showB = DX.bview !== 'asks';
  const bidV = B.length ? B[B.length - 1].cum : 0,
    askV = A.length ? A[A.length - 1].cum : 0;
  const imb = bidV + askV ? (bidV / (bidV + askV)) * 100 : 50;
  setHtml(
    'dx_table',
    `<div class="row bktools" style="gap:.4rem;flex-wrap:wrap;align-items:center;margin:.2rem 0 .5rem"><span class="mut">View</span>${[['both', 'Buy + sell'], ['bids', 'Buy only'], ['asks', 'Sell only']].map(([k, l]) => `<button class="sm ${DX.bview === k ? 'pri' : 'ghost'}" onclick="window.dx.bview('${k}')">${l}</button>`).join('')}<span class="mut" style="margin-left:.8rem">Scale</span>${GRP.map((x, i) => `<button class="sm ${DX.bgrp === i ? 'pri' : 'ghost'}" onclick="window.dx.bgrp(${i})">${x ? x + '%' : 'Exact'}</button>`).join('')}<span class="mut" style="margin-left:auto;font-size:.78rem">${b.bids.length} bids · ${b.asks.length} asks · click a row to use its price</span></div>
    ${depth}
    <div class="dxratio" title="Share of resting buy volume"><span class="up">${imb.toFixed(0)}% bids</span><div class="dxrb"><i style="width:${imb}%"></i></div><span class="dn">${(100 - imb).toFixed(0)}% asks</span></div>
    <table class="dxt bk">${head}<tbody>${showA ? A.slice().reverse().map(r => row(r, 'dn', 'rgba(255,69,58,.22)')).join('') || '<tr><td colspan="5" class="mut">No sell orders.</td></tr>' : ''}
      <tr class="bkmid"><td colspan="5"><b class="mono" style="font-size:1.05rem">${lp != null ? fmt(lp) : mid0 ? fmt(mid0) : '–'}</b> <span class="mut">${esc(q)} · market${m.pool ? ' (AMM pool)' : ''}</span>${sp != null ? ` <span class="mut" style="margin-left:1rem">spread ${fmt(spread)} (${sp.toFixed(2)}%)</span>` : ''}</td></tr>
      ${showB ? B.map(r => row(r, 'up', 'rgba(0,224,126,.22)')).join('') || '<tr><td colspan="5" class="mut">No buy orders.</td></tr>' : ''}</tbody></table>`
  );
}
const nameOfA = (x: any) => (typeof x === 'string' ? ctx.native() : hexName(x.currency));
const pairOf = (gets: any, pays: any) => `${nameOfA(gets)}/${nameOfA(pays)}`;
function renderOrders(m: M.Market) {
  const acc = ctx.account();
  if (!acc) return setHtml('dx_table', '<div class="mut" style="padding:1.2rem">Select a wallet to see your orders.</div>');
  const o = DX.orders;
  if (!o) return setHtml('dx_table', '<div class="mut" style="padding:1.2rem">Loading…</div>');
  const sub = DX.osub;
  const tabs = `<div class="row" style="gap:.4rem;margin:.2rem 0 .6rem">${[['open', 'Open orders'], ['closed', 'Closed orders'], ['hist', 'Order history']].map(([k, l]) => `<button class="sm ${sub === k ? 'pri' : 'ghost'}" onclick="window.dx.osub('${k}')">${l}</button>`).join('')}</div>`;
  const H = DX.hist as { rows: any[]; open: Set<number> } | null;
  const t = (x: any) => (x.ms ? ago(Date.now() - x.ms) : '–');
  let body = '';
  if (sub === 'open') {
    body = `<table class="dxt"><thead><tr><th>Seq</th><th>Side</th><th>Selling</th><th>For at least</th><th class="r">Price</th><th>Expires</th><th></th></tr></thead><tbody>${
      o.map((x: any) => {
        const g = amtNum(x.taker_gets),
          p = amtNum(x.taker_pays);
        const sell = nameOfA(x.taker_gets) === nm(m.base);
        const price = sell ? p / g : g / p;
        return `<tr><td class="mut">${x.seq}</td><td>${sell ? '<b class="dn">SELL</b>' : '<b class="up">BUY</b>'}</td><td>${fmt(g)} ${esc(nameOfA(x.taker_gets))}</td><td>${fmt(p)} ${esc(nameOfA(x.taker_pays))}</td><td class="r mono">${isFinite(price) ? fmt(price) : '–'}</td><td class="mut">${x.expiration ? new Date((x.expiration + 946684800) * 1000).toLocaleString() : 'never'}</td><td class="r"><button class="sm dng" onclick="window.dx.cancel(${x.seq})">Cancel</button></td></tr>`;
      }).join('') || '<tr><td colspan="7" class="mut" style="padding:1rem">No open orders.</td></tr>'
    }</tbody></table>${o.length > 1 ? `<div class="row" style="margin-top:.6rem;justify-content:flex-end"><button class="sm dng" onclick="window.dx.cancelAll(this)">Cancel all ${o.length} orders</button></div>` : ''}`;
  } else if (!H) body = '<div class="mut" style="padding:1rem">Reading your transaction history…</div>';
  else {
    const creates = H.rows.filter(r => r.type === 'OfferCreate' && !r.local);
    const fate = (r: any) => (H.open.has(r.seq) ? 'open' : r.cancelled ? 'Cancelled' : r.rested ? 'Filled / expired' : r.partial ? 'Filled (IOC)' : 'Filled');
    if (sub === 'closed') {
      const rows = creates.filter(r => !H.open.has(r.seq));
      body = `<table class="dxt"><thead><tr><th>Placed</th><th>Pair</th><th>Gave</th><th>Wanted</th><th>Outcome</th><th>Tx</th></tr></thead><tbody>${rows.map(r => `<tr><td class="mut">${t(r)}</td><td>${esc(pairOf(r.gets, r.pays))}</td><td>${fmt(amtNum(r.gets))} ${esc(nameOfA(r.gets))}</td><td>${fmt(amtNum(r.pays))} ${esc(nameOfA(r.pays))}</td><td><span class="chip ${r.cancelled ? 'bad' : ''}">${fate(r)}</span></td><td class="mono mut">${esc(short(r.hash, 6, 4))}</td></tr>`).join('') || '<tr><td colspan="6" class="mut" style="padding:1rem">No closed orders in your recent history.</td></tr>'}</tbody></table>`;
    } else {
      body = `<table class="dxt"><thead><tr><th>Time</th><th>Action</th><th>Pair</th><th>Amounts</th><th>Result</th><th>Tx</th></tr></thead><tbody>${H.rows.map(r => `<tr><td class="mut">${t(r)}</td><td>${r.type === 'OfferCancel' ? 'Cancel #' + r.cancelSeq : 'Order #' + r.seq}</td><td>${r.gets ? esc(pairOf(r.gets, r.pays)) : '–'}</td><td>${r.gets ? fmt(amtNum(r.gets)) + ' ' + esc(nameOfA(r.gets)) + ' → ' + fmt(amtNum(r.pays)) + ' ' + esc(nameOfA(r.pays)) : '–'}</td><td><span class="chip ${r.res === 'tesSUCCESS' ? '' : 'bad'}">${esc(r.res)}</span></td><td class="mono mut">${esc(short(r.hash, 6, 4))}</td></tr>`).join('') || '<tr><td colspan="6" class="mut" style="padding:1rem">No order transactions yet.</td></tr>'}</tbody></table>`;
    }
  }
  setHtml('dx_table', tabs + body);
}
const OLK = () => 'starsky.orders.' + ctx.netKey() + '.' + ctx.account();
const localOrders = (): any[] => {
  try {
    return JSON.parse(localStorage.getItem(OLK()) || '[]');
  } catch {
    return [];
  }
};
function logOrder(row: any) {
  try {
    const a = localOrders();
    a.unshift(row);
    localStorage.setItem(OLK(), JSON.stringify(a.slice(0, 300)));
  } catch {}
}
async function loadHist() {
  const acc = ctx.account();
  if (!acc) return (DX.hist = null);
  const r: any = await tryReq('account_tx', { account: acc, limit: 200, ledger_index_min: -1, ledger_index_max: -1 }, 5000);
  const rows: any[] = [];
  const cancelled = new Set<number>();
  for (const t of (r && r.transactions) || []) {
    const x = t.tx_json || t.tx || {};
    const meta = t.meta || t.metaData || {};
    if (x.TransactionType === 'OfferCancel') {
      if (x.Account === acc) cancelled.add(Number(x.OfferSequence));
      rows.push({ type: 'OfferCancel', cancelSeq: x.OfferSequence, res: meta.TransactionResult || '', hash: t.hash || x.hash, ms: x.date != null ? (x.date + 946684800) * 1000 : 0 });
    } else if (x.TransactionType === 'OfferCreate' && x.Account === acc) {
      const rested = (meta.AffectedNodes || []).some((n: any) => n.CreatedNode && n.CreatedNode.LedgerEntryType === 'Offer');
      if (x.OfferSequence) cancelled.add(Number(x.OfferSequence));
      rows.push({ type: 'OfferCreate', seq: x.Sequence ?? x.TicketSequence, gets: x.TakerGets, pays: x.TakerPays, res: meta.TransactionResult || '', hash: t.hash || x.hash, ms: x.date != null ? (x.date + 946684800) * 1000 : 0, rested, partial: (x.Flags & 0x00020000) !== 0 });
    }
  }
  for (const r2 of rows) if (r2.type === 'OfferCreate' && cancelled.has(r2.seq)) r2.cancelled = true;
  const known = new Set(rows.map(q => q.hash));
  for (const l of localOrders()) if (!known.has(l.hash)) rows.push({ ...l, local: true });
  rows.sort((p1, p2) => (p2.ms || 0) - (p1.ms || 0));
  DX.hist = { rows: rows.filter(q => q.res), open: new Set<number>((DX.orders || []).map((x: any) => Number(x.seq))) };
}
function renderTok() {
  const m = mkt();
  if (!m) return setHtml('dx_tok', '');
  const t = DX.tok,
    row = t && t.rows.find((r: M.TokenRow) => r.key === akey(m.base));
  const rank = t ? t.rows.findIndex((r: M.TokenRow) => r.key === akey(m.base)) + 1 : 0;
  const p = livePrice(),
    qu = usdOfQuote();
  const vol = DX.tr ? DX.tr.filter((x: M.Trade) => (x.kind === 'buy' || x.kind === 'sell') && Date.now() - x.ms < 86400e3).reduce((s: number, x: M.Trade) => s + x.quote, 0) : null;
  const tvlQ = (DX.tok && m.pool ? poolTvlInQuote(m) : null) ?? (DX.mini && DX.mini.tvlQ != null ? DX.mini.tvlQ : null);
  const c = DX.pc ? DX.pc.ch : {};
  const cf = (n: number | null | undefined, d = 2): string => (n == null || !isFinite(n) ? '–' : Math.abs(n) >= 1e12 ? (n / 1e12).toFixed(d) + 'T' : Math.abs(n) >= 1e9 ? (n / 1e9).toFixed(d) + 'B' : Math.abs(n) >= 1e6 ? (n / 1e6).toFixed(d) + 'M' : Math.abs(n) >= 1e4 ? (n / 1e3).toFixed(1) + 'K' : fmt(n));
  const tile = (k: string, v: string, sub = '', full = '') => `<div class="dxt2" ${full ? `title="${esc(full)}"` : ''}><div class="k">${k}</div><div class="dxt2v">${v}</div><div class="dxt2s">${sub || '&nbsp;'}</div></div>`;
  const chg = (k: string, l: string) => { const v = c[k] && c[k].v != null ? c[k].v : null; return `<div class="dxc2 ${v == null ? '' : v >= 0 ? 'up' : 'dn'}"><div class="k">${l}</div><div class="dxc2v">${v == null ? '<span class="mut">…</span>' : (v >= 0 ? '+' : '') + v.toFixed(2) + '%'}${c[k] && c[k].partial ? '<small class="mut" title="Since listing"> *</small>' : ''}</div></div>`; };
  const cl = DX.cd ? DX.cd.list : [];
  const lo = cl.length ? Math.min(...cl.map((x: M.Candle) => x.l)) : null,
    hi = cl.length ? Math.max(...cl.map((x: M.Candle) => x.h)) : null;
  const pos = lo != null && hi != null && hi > lo && p != null ? Math.min(100, Math.max(0, ((p - lo) / (hi - lo)) * 100)) : 50;
  const issuer = isNative(m.base) ? 'Native coin' : short(ctx.show(m.base.i), 6, 5);
  let mcap = row && row.mcapUsd != null ? row.mcapUsd : null, mcapN = row && row.mcapNative != null ? row.mcapNative : null;
  if (mcap == null && DX.mini && DX.mini.supply != null && p != null && qu != null) mcap = DX.mini.supply * p * qu;
  const volUsd = vol != null && qu != null ? vol * qu : null, tvlUsd = tvlQ != null && qu != null ? tvlQ * qu : null;
  const turn = vol != null && tvlQ ? (vol / tvlQ) * 100 : null;
  const ch24 = c['24h'] && c['24h'].v != null ? c['24h'].v : null, up = ch24 == null ? true : ch24 >= 0;
  const spark = (() => { const pts = cl.slice(-60).map((x: M.Candle) => x.c).filter((v: number) => isFinite(v)); if (pts.length < 3) return ''; const mn = Math.min(...pts), mx = Math.max(...pts), W = 300, H = 46, sx = W / (pts.length - 1), sy = (v: number) => H - 3 - ((v - mn) / (mx - mn || 1)) * (H - 8); const line = pts.map((v: number, k: number) => (k ? 'L' : 'M') + (k * sx).toFixed(1) + ' ' + sy(v).toFixed(1)).join(' '), col = pts[pts.length - 1] >= pts[0] ? '#34d399' : '#fb5b6f'; return `<svg class="dxspk" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><defs><linearGradient id="dxsg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".35"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs><path d="${line} L${W} ${H} L0 ${H} Z" fill="url(#dxsg)"/><path d="${line}" fill="none" stroke="${col}" stroke-width="1.8" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`; })();
  setHtml(
    'dx_tok',
    `<div class="dxtokh"><div class="dxav2">${TKicon(akey(m.base)) ? `<img class="coinimg" src="${TKicon(akey(m.base))}" alt="">` : tkLetters(nm(m.base))}</div><div style="min-width:0"><div class="row" style="gap:.4rem;align-items:center;flex-wrap:nowrap"><b style="font-size:1.2rem;white-space:nowrap">${esc(nm(m.base))}</b>${rank ? `<span class="tag">#${rank}</span>` : ''}</div><div class="mut" style="font-size:.76rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(issuer)}</div></div>
      <div style="margin-left:auto;text-align:right;min-width:0"><div class="mono dxpx"><small class="mut">${esc(nm(m.quote))}</small> ${p == null ? '–' : fmt(p)}</div><div class="dxsub"><span class="dxpill ${up ? 'up' : 'dn'}">${ch24 == null ? '…' : (up ? '▲ ' : '▼ ') + Math.abs(ch24).toFixed(2) + '%'}</span> <span class="mut">${qu != null && p != null ? '≈ ' + usd(p * qu) : ''}</span></div></div></div>
     ${spark}
     <div class="dxtiles">${tile('Market cap', mcap != null ? '$' + cf(mcap) : mcapN != null ? cf(mcapN) + ' <small class="mut">' + esc(ctx.native()) + '</small>' : '–', mcapN != null && mcap != null ? cf(mcapN) + ' ' + esc(ctx.native()) : '', mcap != null ? usd(mcap) : '')}${tile('Volume 24h', volUsd != null ? '$' + cf(volUsd) : vol != null ? cf(vol) : '…', vol != null ? cf(vol) + ' ' + esc(nm(m.quote)) : '', volUsd != null ? usd(volUsd) : '')}${tile('Liquidity (TVL)', tvlUsd != null ? '$' + cf(tvlUsd) : tvlQ != null ? cf(tvlQ) : '–', tvlQ != null ? cf(tvlQ) + ' ' + esc(nm(m.quote)) : '', tvlUsd != null ? usd(tvlUsd) : '')}${tile('Holders', DX.hold ? fmt(DX.hold.count, 0) : DX.holdPart ? fmt(DX.holdPart, 0) + '+' : '…', turn != null ? 'Vol / TVL ' + turn.toFixed(turn < 10 ? 1 : 0) + '%' : '')}</div>
     <div class="dxchgs">${chg('5m', '5M')}${chg('1h', '1H')}${chg('24h', '24H')}${chg('7d', '7D')}</div>
     <div class="dxrange"><span class="mono">${lo != null ? fmt(lo) : ''}</span><div class="dxrbar"><i style="left:${pos}%"></i></div><span class="mono">${hi != null ? fmt(hi) : ''}</span></div>
     <div class="mut" style="font-size:.72rem;text-align:center">${esc(RANGE().label)} range${c['all'] ? ' · all-time ' + (c['all'].v == null ? '–' : (c['all'].v >= 0 ? '+' : '') + c['all'].v.toFixed(1) + '%') : ''}</div>`
  );
}
function poolTvlInQuote(m: M.Market): number | null {
  const s = DX.tok.now.pools.find((x: M.PoolState) => x.account === (m.pool as any).account);
  if (!s) return null;
  return 2 * (akey(s.a) === akey(m.quote) ? s.ra : s.rb);
}
function renderInfo() {
  const m = mkt();
  if (!m) return setHtml('dx_info', '');
  const t = DX.tok,
    row = t && t.rows.find((r: M.TokenRow) => r.key === akey(m.base));
  const day = DX.tr ? DX.tr.filter((x: M.Trade) => Date.now() - x.ms < 86400e3) : [];
  const buys = day.filter((x: M.Trade) => x.kind === 'buy'),
    sells = day.filter((x: M.Trade) => x.kind === 'sell'),
    adds = day.filter((x: M.Trade) => x.kind === 'add'),
    rems = day.filter((x: M.Trade) => x.kind === 'remove');
  const sum = (a: M.Trade[]) => a.reduce((s, x) => s + x.quote, 0);
  const bs = sum(buys),
    ss = sum(sells),
    tot = bs + ss;
  const who = new Set(day.filter((x: M.Trade) => x.kind === 'buy' || x.kind === 'sell').map((x: M.Trade) => x.who));
  const kv = (k: string, v: string) => `<div class="dxkv"><span class="mut">${k}</span><span>${v}</span></div>`;
  const q = nm(m.quote);
  const fdv = row && row.supply != null && livePrice() != null ? row.supply * (livePrice() as number) : null;
  const b = DX.bookd;
  setHtml(
    'dx_info',
    `<div class="dxsec">MARKET</div>${kv('Supply', row && row.supply != null ? fmt(row.supply) : '…')}${kv('FDV (' + esc(q) + ')', fdv != null ? fmt(fdv) : '–')}${kv('Pool fee', m.pool ? (m.pool as any).fee + '%' : '–')}${kv('Best bid / ask', b ? `${b.bids[0] ? fmt(b.bids[0].price) : '–'} / ${b.asks[0] ? fmt(b.asks[0].price) : '–'}` : '…')}
     <div class="dxsec">24H TRADING</div>
     <div class="dxratio"><span class="up">${tot ? Math.round((bs / tot) * 100) : 0}%</span><div class="dxrb"><i style="width:${tot ? (bs / tot) * 100 : 50}%"></i></div><span class="dn">${tot ? Math.round((ss / tot) * 100) : 0}%</span></div>
     ${kv('Buys', `<small class="mut">${buys.length} txns</small> ${fmt(bs)} ${esc(q)}`)}${kv('Sells', `<small class="mut">${sells.length} txns</small> ${fmt(ss)} ${esc(q)}`)}${kv('Trades', String(buys.length + sells.length))}${kv('Unique traders', String(who.size))}
     <div class="dxsec">LIQUIDITY</div>${kv('Deposits', `<small class="mut">${adds.length} txns</small> ${fmt(sum(adds))} ${esc(q)}`)}${kv('Withdrawals', `<small class="mut">${rems.length} txns</small> ${fmt(sum(rems))} ${esc(q)}`)}
     <div class="mut" style="font-size:.72rem;margin-top:.5rem">Read from the pool account’s own ledger history${DX.tr && DX.tr.length >= 200 ? ' (latest 200 entries)' : ''}.</div><div id="dx_ix"></div>`
  );
  void IXD.fill(akey(m.base), 'dx_ix');
}
const modeBar = () => `<div class="dxmode"><button class="${DX.mode === 'spot' ? 'on' : ''}" onclick="window.dx.setMode('spot')">Spot</button><button class="${DX.mode === 'margin' ? 'on' : ''}" onclick="window.dx.setMode('margin')">Leverage 1–100x</button></div>`;
function renderTrade(soft = false) {
  const m = mkt();
  if (!m) return setHtml('dx_trade', '');
  if (soft && document.activeElement && ['dx_amt', 'dx_px'].includes((document.activeElement as any).id)) {
    refreshBal();
    return;
  }
  const buy = DX.side === 'buy';
  if (DX.mode === 'margin') {
    const nb = isNative(m.base);
    const key = nb ? akey(m.quote) : akey(m.base);
    const asLong = nb ? !buy : buy;
    const lbl2 = nb ? nm(m.quote) : nm(m.base);
    return setHtml(
      'dx_trade',
      modeBar() + `<div class="dxbs"><button class="${buy ? 'on buy' : ''}" onclick="window.dx.setSide('buy')">${Mg.sd(key, !nb) ? 'LONG' : 'SHORT'}</button><button class="${!buy ? 'on sell' : ''}" onclick="window.dx.setSide('sell')">${Mg.sd(key, nb) ? 'LONG' : 'SHORT'}</button></div>` + Mg.ticketHtml(key, asLong, lbl2)
    );
  }
  const pay = buy ? m.quote : m.base,
    get = buy ? m.base : m.quote;
  const acc = ctx.account();
  const bal = balOf(pay);
  const need = !isNative(get) && DX.bal && !hasLine(get);
  const lbl = !ctx.online() ? 'Connecting…' : !acc ? 'Connect a wallet' : need ? `Enable ${nm(get)} first` : `${buy ? 'Buy' : 'Sell'} ${nm(m.base)}`;
  setHtml(
    'dx_trade',
    modeBar() + `<div class="dxbs"><button class="${buy ? 'on buy' : ''}" onclick="window.dx.setSide('buy')">BUY</button><button class="${!buy ? 'on sell' : ''}" onclick="window.dx.setSide('sell')">SELL</button>
      <div class="dxmt"><button class="${DX.type === 'market' ? 'on' : ''}" onclick="window.dx.setType('market')">MARKET</button><button class="${DX.type === 'limit' ? 'on' : ''}" onclick="window.dx.setType('limit')">LIMIT</button></div></div>
     ${DX.type === 'limit' ? `<div class="dxbox"><div class="k">LIMIT PRICE (${esc(nm(m.quote))} per ${esc(nm(m.base))})</div><div class="dxin"><input id="dx_px" inputmode="decimal" placeholder="${livePrice() != null ? fmt(livePrice(), 8) : '0.0'}" value="${esc(DX.price)}" oninput="window.dx.onPx(this.value)"><button class="sm ghost" onclick="window.dx.usePrice()">Market</button></div></div>` : ''}
     <div class="dxbox"><div class="k">YOU PAY <span class="mut" style="float:right;text-transform:none" id="dx_bal">Balance ${acc ? fmt(bal) : '–'} <a href="#" onclick="window.dx.max();return false">MAX</a></span></div>
      <div class="dxin"><span class="dxchip">${tkLetters(nm(pay))}</span><b>${esc(nm(pay))}</b><input id="dx_amt" inputmode="decimal" placeholder="0.00" value="${esc(DX.amt)}" oninput="window.dx.onAmt(this.value)"></div></div>
     <div class="dxflip"><button onclick="window.dx.setSide('${buy ? 'sell' : 'buy'}')" title="Switch direction">⇅</button></div>
     <div class="dxbox"><div class="k">YOU RECEIVE</div><div class="dxin"><span class="dxchip">${tkLetters(nm(get))}</span><b>${esc(nm(get))}</b><span class="dxout mono" id="dx_out">0.00</span></div><div class="mut" id="dx_rate" style="font-size:.78rem;margin-top:.3rem">&nbsp;</div></div>
     <div class="dxgrid3"><div class="dxs"><div class="k">IMPACT</div><div id="dx_imp">–</div></div><div class="dxs"><div class="k">FEE</div><div id="dx_fee">${m.pool ? (m.pool as any).fee + '%' : '–'}</div></div><div class="dxs"><div class="k">SLIPPAGE</div><div><a href="#" onclick="window.dx.slip();return false" title="Click to change">${DX.slip}%</a></div></div></div>
     <div class="dxest" id="dx_est"></div>
     <div class="dxadv" id="dx_adv"></div>
     ${DX.type === 'limit' ? `<label class="mut" style="font-size:.78rem;display:block;margin:.4rem 0"><input type="checkbox" ${DX.post ? 'checked' : ''} onchange="window.dx.setPost(this.checked)"> Post only (never take liquidity)</label>` : ''}
     <button class="pri ${buy ? 'acc' : ''} dxgo ${buy ? '' : 'sellgo'}" id="dx_go" onclick="window.dx.go(this)" ${!ctx.online() ? 'disabled' : ''}>${esc(lbl)}</button>
     <div class="mut" id="dx_msg" style="font-size:.78rem;margin-top:.4rem;color:${DX.msgBad ? 'var(--crit)' : 'var(--ok)'}">${esc(DX.msg)}</div>`
  );
  quoteNow();
}
function refreshBal() {
  const m = mkt();
  if (!m) return;
  const pay = DX.side === 'buy' ? m.quote : m.base;
  const e = $('dx_bal');
  if (e) e.innerHTML = `Balance ${ctx.account() ? fmt(balOf(pay)) : '–'} <a href="#" onclick="window.dx.max();return false">MAX</a>`;
}
function advPaint() {
  const m = mkt();
  if (!m || DX.mode === 'margin') return;
  const buy = DX.side === 'buy', pay = buy ? m.quote : m.base, get = buy ? m.base : m.quote;
  void DXA.paint({ m, buy, type: DX.type, x: parseFloat(DX.amt) || 0, price: parseFloat(DX.price) || 0, q: DX.quote || null, slip: DX.slip, bal: ctx.account() ? balOf(pay) : 0, lp: livePrice(), uq: usdOfQuote(), nmPay: nm(pay), nmGet: nm(get), nmBase: nm(m.base), nmQuote: nm(m.quote), payNative: isNative(pay) }, () => quoteNow());
}
let qTimer: any = null;
export function quoteNow() {
  clearTimeout(qTimer);
  qTimer = setTimeout(async () => {
    const m = mkt();
    const out = $('dx_out');
    if (!m || !out) return;
    const buy = DX.side === 'buy';
    const x = parseFloat(DX.amt);
    const get = buy ? m.base : m.quote;
    const msg = $('dx_msg');
    if (!(x > 0)) {
      out.textContent = '0.00';
      setHtml('dx_rate', '&nbsp;');
      setHtml('dx_imp', '–');
      setHtml('dx_est', '');
      DX.quote = null;
      advPaint();
      return;
    }
    if (DX.type === 'limit') {
      const p = parseFloat(DX.price);
      const rec = p > 0 ? (buy ? x / p : x * p) : 0;
      out.textContent = rec > 0 ? fmt(rec, 8) : '0.00';
      setHtml('dx_rate', p > 0 ? `Order rests on the book at ${fmt(p)} ${esc(nm(m.quote))} per ${esc(nm(m.base))}` : 'Enter a limit price');
      setHtml('dx_imp', '–');
      advPaint();
      return;
    }
    const q = await M.quote(m, DX.side, x);
    DX.quote = q;
    if (!q) {
      out.textContent = '0.00';
      setHtml('dx_rate', '<span class="dn">No liquidity for this size.</span>');
      setHtml('dx_imp', '–');
      advPaint();
      return;
    }
    out.textContent = fmt(q.out, 8);
    setHtml('dx_rate', `1 ${esc(nm(buy ? m.quote : m.base))} ≈ ${fmt(q.rate)} ${esc(nm(get))} · via ${esc(q.src)} · min ${fmt(q.out * (1 - DX.slip / 100))}`);
    setHtml('dx_imp', `<span class="${q.impact > 0.05 ? 'dn' : ''}">${(q.impact * 100).toFixed(2)}%</span>`);
    setHtml('dx_fee', q.src === 'AMM pool' ? q.feePct + '%' : 'book');
    {
      const vu = (a: Asset, n: number): number | null => { const qu = usdOfQuote(), lp = livePrice(); return qu == null ? null : akey(a) === akey(m.quote) ? n * qu : lp != null ? n * lp * qu : null; };
      const pay2 = buy ? m.quote : m.base, min = q.out * (1 - DX.slip / 100), feeAmt = q.src === 'AMM pool' ? (x * q.feePct) / 100 : 0, lp = livePrice();
      const exec = buy ? x / q.out : q.out / x, vs = lp && lp > 0 ? (exec / lp - 1) * 100 : null, u = (v: number | null) => (v == null ? '' : ' <small class="mut">≈ ' + usd(v) + '</small>');
      const line = (k: string, v: string) => `<div class="dxkv"><span class="mut">${k}</span><span>${v}</span></div>`;
      setHtml('dx_est', line('You pay', `${fmt(x)} ${esc(nm(pay2))}${u(vu(pay2, x))}`) + line('You receive (est.)', `${fmt(q.out, 8)} ${esc(nm(get))}${u(vu(get, q.out))}`) + line('Minimum received', `${fmt(min, 8)} ${esc(nm(get))}${u(vu(get, min))}`)
        + line('Execution price', `${fmt(exec, 8)} ${esc(nm(m.quote))}${vs != null ? ` <small class="${vs > 0 === buy ? 'dn' : 'up'}">${vs >= 0 ? '+' : ''}${vs.toFixed(2)}% vs market</small>` : ''}`) + (feeAmt ? line('Pool fee paid', `${fmt(feeAmt, 6)} ${esc(nm(pay2))}${u(vu(pay2, feeAmt))}`) : '') + line('Route', esc(q.src)));
    }
    advPaint();
  }, 200);
}

/* ---------- actions ---------- */
async function enableLine(a: Asset, btn: HTMLButtonElement) {
  const acc = ctx.account();
  btn.disabled = true;
  const r = await ctx.submit({ TransactionType: 'TrustSet', Account: acc, LimitAmount: { currency: a.c, issuer: a.i, value: '1000000000000' } });
  btn.disabled = false;
  if (r.ok) ctx.toast('✓ ' + nm(a) + ' enabled for this wallet');
  else ctx.toast('Could not enable ' + nm(a) + ': ' + r.msg, true);
  await loadBal();
  renderTrade();
}
Mg.mgApi.rerender = (redraw: boolean) => {
  if (DX.mode !== 'margin') return;
  const m = mkt();
  if (redraw || !m) return renderTrade();
  const nb = isNative(m.base);
  const tmp = document.createElement('div');
  tmp.innerHTML = Mg.ticketHtml(nb ? akey(m.quote) : akey(m.base), nb ? DX.side !== 'buy' : DX.side === 'buy', nb ? nm(m.quote) : nm(m.base));
  for (const id of ['mg_calc', 'mg_msg']) {
    const a = $(id),
      b = tmp.querySelector('#' + id);
    if (a && b) a.innerHTML = b.innerHTML;
  }
  const t = $('dx_trade') as any;
  if (t) t.__h = null;
  renderChart(true);
};
Mg.setOnChange(() => {
  if ($('dx_chart') && !DX.dragging) renderChart(true);
});
(window as any).dxa = {
  ...DXA.api,
  pct(p: number) {
    const m = mkt(); if (!m) return;
    const pay = DX.side === 'buy' ? m.quote : m.base;
    const b = balOf(pay) * (isNative(pay) ? 0.98 : 1);
    DX.amt = String(Math.max(0, +((b * p) / 100).toPrecision(12)));
    const e = $('dx_amt') as HTMLInputElement | null; if (e) e.value = DX.amt;
    quoteNow();
  },
  slip(v: any) { const n = parseFloat(v); if (n > 0 && n <= 50) { DX.slip = n; renderTrade(); quoteNow(); } },
  lim(d: number) {
    const lp = livePrice(); if (!(lp && lp > 0)) return;
    DX.price = String(+(lp * (1 + d / 100)).toPrecision(8));
    const e = $('dx_px') as HTMLInputElement | null; if (e) e.value = DX.price;
    quoteNow();
  },
};
export const api: any = {
  setMode(k: string) {
    DX.mode = k;
    // every mode opens with the pair the right way round; no need to flip it first
    DX.flipped = false;
    if (orient()) { DX.amt = ''; DX.price = ''; load(); }
    if (k === 'margin') {
      Mg.refresh(true);
      Mg.monitor();
    }
    renderTrade();
    renderChart(true);
  },
  osub(k: string) {
    DX.osub = k;
    renderTable();
  },
  bview(k: string) {
    DX.bview = k;
    renderTable();
  },
  bgrp(i: number) {
    DX.bgrp = i;
    renderTable();
  },
  bookPx(p: number) {
    DX.mode = 'spot';
    DX.type = 'limit';
    DX.price = String(+p.toPrecision(8));
    renderTrade();
  },
  want(k: string) {
    DX.wantKey = k;
  },
  /** market for a token symbol such as LUMA: prefers the pair quoted in the native coin */
  findSym(sym: string) {
    const s = String(sym).replace(/^\$/, '').toUpperCase(), eq = (a: Asset) => nm(a).toUpperCase() === s;
    const m = DX.markets.find((x: M.Market) => eq(x.base) && isNative(x.quote)) || DX.markets.find((x: M.Market) => eq(x.base)) || DX.markets.find((x: M.Market) => eq(x.quote));
    return m ? m.id : '';
  },
  wantSym(sym: string) {
    DX.wantSymV = String(sym);
  },
  findFor(k: string) {
    const m = DX.markets.find((x: M.Market) => akey(x.base) === k && isNative(x.quote)) || DX.markets.find((x: M.Market) => akey(x.base) === k) || DX.markets.find((x: M.Market) => akey(x.quote) === k);
    return m ? m.id : '';
  },
  pairOpen() { ppOpen(); },
  pairClose() { ppClose(); },
  pairSort(k: string) { PP.sort = k; document.querySelectorAll('#pp_sort button').forEach((b: any) => { const on = b.getAttribute('data-k') === k; b.classList.toggle('pri', on); b.classList.toggle('ghost', !on); }); ppList(); },
  pairPick(id: string) { ppClose(); (window as any).dx.pick(id); },
  pick(id: string) {
    try { (document.activeElement as HTMLElement | null)?.blur?.(); } catch { /* ignore */ }
    (DX as any).picked = true; DX.mid = id;
    DX.inv = false;
    DX.flipped = false;
    orient();
    savePair();
    DX.amt = '';
    DX.price = '';
    load();
  },
  pickPool(ka: string, kb: string) {
    const a = fromKey(ka),
      b = fromKey(kb);
    const m = DX.markets.find((x: M.Market) => (akey(x.base) === ka && akey(x.quote) === kb) || (akey(x.base) === kb && akey(x.quote) === ka));
    if (m) {
      DX.mid = m.id;
      DX.inv = false;
      DX.flipped = false;
      orient();
      savePair();
      load();
      window.scrollTo(0, 0);
    }
  },
  flip() {
    DX.inv = !DX.inv;
    DX.flipped = true;
    savePair();
    DX.amt = '';
    DX.price = '';
    load();
  },
  setRange(k: string) {
    DX.range = k;
    DX.cd = null;
    renderTools();
    renderChart();
    const m = mkt();
    const g = DX.gen;
    if (m)
      safeCandles(m, c2 => { if (!stale(g) && DX.range === k) { DX.cd = c2; renderChart(); renderHead(); } }).then(c => {
        if (stale(g) || DX.range !== k) return;
        DX.cd = c;
        renderChart();
        renderHead();
        renderTok();
      });
  },
  setScale(k: string) {
    DX.scale = k;
    renderTools();
    renderChart();
  },
  setStyle(k: string) {
    DX.style = k;
    renderTools();
    renderChart();
  },
  toggleInd(k: string) {
    DX[k] = !DX[k];
    renderTools();
    renderChart();
  },
  toggleSma() {
    DX.sma = !DX.sma;
    renderTools();
    renderChart();
  },
  setTab(k: string) {
    DX.tab = k;
    renderTable();
  },
  fk(k: string) {
    DX.fKind = k;
    renderTable();
  },
  fm(v: number) {
    DX.fMin = v;
    renderTable();
  },
  fa(v: string) {
    DX.fAcct = v;
    renderTable();
    const e = document.querySelector('.dxfilters input') as HTMLInputElement | null;
    if (e) {
      e.focus();
      e.setSelectionRange(v.length, v.length);
    }
  },
  setSide(s: Side) {
    DX.side = s;
    DX.amt = '';
    renderTrade();
  },
  setType(t: 'market' | 'limit') {
    DX.type = t;
    if (t === 'limit' && !DX.price && livePrice() != null) DX.price = String(+(livePrice() as number).toPrecision(8));
    renderTrade();
  },
  setPost(v: boolean) {
    DX.post = v;
  },
  onAmt(v: string) {
    DX.amt = v;
    DX.msg = '';
    const mm = $('dx_msg');
    if (mm) mm.textContent = '';
    quoteNow();
  },
  onPx(v: string) {
    DX.price = v;
    quoteNow();
  },
  usePrice() {
    if (livePrice() != null) DX.price = String(+(livePrice() as number).toPrecision(8));
    renderTrade();
  },
  max() {
    const m = mkt();
    if (!m) return;
    const pay = DX.side === 'buy' ? m.quote : m.base;
    DX.amt = String(Math.max(0, +(balOf(pay) * (isNative(pay) ? 0.98 : 1)).toPrecision(12)));
    const e = $('dx_amt') as HTMLInputElement | null;
    if (e) e.value = DX.amt;
    quoteNow();
  },
  slip() {
    const o = [0.5, 1, 3, 5];
    DX.slip = o[(o.indexOf(DX.slip) + 1) % o.length];
    renderTrade();
  },
  who(a: string) {
    if (a) (window as any).inspectAccount?.(a);
  },
  tx(h: string) {
    if (h) (window as any).inspectTx?.(h);
  },
  hist(i: number) {
    const m = mkt(),
      t: M.Trade | undefined = (DX.rows || [])[i];
    if (!m || !t) return;
    const qu = usdOfQuote(),
      cur = DX.tok && (DX as any).lastPrice != null ? (DX as any).lastPrice : null;
    const row = (k: string, v: string) => `<div class="hd_r"><span class="mut">${k}</span><b>${v}</b></div>`;
    const isTr = t.kind === 'buy' || t.kind === 'sell';
    let ov = document.getElementById('dx_hist');
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'dx_hist';
      document.body.appendChild(ov);
    }
    const prev = i > 0 ? i - 1 : -1,
      next = i + 1 < (DX.rows || []).length ? i + 1 : -1;
    ov.className = 'hd_ov ' + t.kind;
    ov.onclick = e => {
      if (e.target === ov) ov!.remove();
    };
    ov.innerHTML = `<div class="hd_pg"><div class="hd_top"><button class="b" onclick="document.getElementById('dx_hist').remove()">← Back to trades</button><span style="flex:1"></span><button class="b" ${prev < 0 ? 'disabled' : ''} onclick="window.dx.hist(${prev})">‹ Newer</button><button class="b" ${next < 0 ? 'disabled' : ''} onclick="window.dx.hist(${next})">Older ›</button></div>
      <div class="hd_head">${kindTag(t.kind)} <span style="font-size:1.4rem;font-weight:700">${fmt(t.base)} ${esc(nm(m.base))}</span><span class="mut"> for </span><span style="font-size:1.4rem;font-weight:700">${fmt(t.quote)} ${esc(nm(m.quote))}</span>${qu != null ? `<div class="mut">≈ ${usd(t.quote * qu)}</div>` : ''}</div>
      <div class="hd_grid">${row('Market', esc(nm(m.base) + ' / ' + nm(m.quote)))}${row('When', t.ms ? new Date(t.ms).toLocaleString() + ' · ' + ago(Date.now() - t.ms) : '–')}${row('Ledger', t.ledger ? '#' + t.ledger : '–')}${row('Price', t.price != null ? fmt(t.price) + ' ' + esc(nm(m.quote)) + ' per ' + esc(nm(m.base)) : '–')}${t.price != null && t.price > 0 ? row('Reverse price', fmt(1 / t.price) + ' ' + esc(nm(m.base)) + ' per ' + esc(nm(m.quote))) : ''}${cur != null && t.price ? row('Now vs this trade', `<span class="${cur >= t.price ? 'up' : 'dn'}">${(((cur - t.price) / t.price) * 100).toFixed(2)}%</span>`) : ''}${row('Type', isTr ? (t.kind === 'buy' ? 'Buy of ' + esc(nm(m.base)) : 'Sell of ' + esc(nm(m.base))) : t.kind === 'add' ? 'Liquidity added' : 'Liquidity removed')}${row('Trader', `<a class="who" href="#" onclick="window.dx.who('${esc(t.who)}');return false">${esc(ctx.show(t.who))}</a>`)}${row('Transaction', `<span class="mono" style="word-break:break-all;font-size:.78rem">${esc(t.hash)}</span>`)}</div>
      <div class="row" style="gap:.5rem;margin-top:.8rem"><button class="b pri" onclick="window.dx.tx('${esc(t.hash)}')">Open full transaction</button><button class="b" onclick="navigator.clipboard&&navigator.clipboard.writeText('${esc(t.hash)}')">Copy hash</button></div></div>`;
  },
  async cancel(seq: number) {
    const r = await ctx.submit({ TransactionType: 'OfferCancel', Account: ctx.account(), OfferSequence: seq });
    ctx.toast(r.ok ? '✓ Order cancelled' : 'Could not cancel: ' + r.msg, !r.ok);
    await loadOrders();
    renderTable();
  },
  async cancelAll(btn: HTMLButtonElement) {
    const list = (DX.orders || []) as any[];
    if (!list.length || !confirm(`Cancel all ${list.length} open orders on this account?`)) return;
    btn.disabled = true; let ok = 0;
    for (const x of list) { const r = await ctx.submit({ TransactionType: 'OfferCancel', Account: ctx.account(), OfferSequence: x.seq }); if (r.ok) ok++; else { ctx.toast('Stopped: ' + r.msg, true); break; } }
    ctx.toast(`✓ ${ok} of ${list.length} orders cancelled`, ok < list.length);
    await loadOrders(); renderTable();
  },
  share() {
    const m = mkt(); if (!m) return;
    const p = livePrice(), qu = usdOfQuote(), d24 = DX.pc ? DX.pc.ch['24h'] : null, sym = nm(m.base).replace(/[^A-Za-z0-9]/g, '');
    const tk: any = DX.tok && DX.tok.rows ? DX.tok.rows.find((r: any) => r.key === akey(m.base)) : null;
    const lines = [`$${sym} on the LUMA DEX`, p != null ? `Price ${fmt(p)} ${nm(m.quote)}${qu != null ? ` (${usd(p * qu)})` : ''}${d24 ? ` · 24h ${d24.v >= 0 ? '+' : ''}${d24.v.toFixed(2)}%` : ''}` : '', tk && tk.mcapUsd != null ? `Market cap ${usd(tk.mcapUsd)}` : '', `Range ${DX.range} · pair ${nm(m.base)}/${nm(m.quote)}`].filter(Boolean);
    (window as any).sc?.share?.(lines.join('\n'));
  },
  async go(btn: HTMLButtonElement) {
    const m = mkt();
    const msg = $('dx_msg');
    const say = (t: string, bad = true) => {
      DX.msg = t;
      DX.msgBad = bad;
      if (msg) {
        msg.textContent = t;
        (msg as any).style.color = bad ? 'var(--crit)' : 'var(--ok)';
      }
    };
    if (!m) return;
    const acc = ctx.account();
    if (!acc) return say('Select or create a wallet first.');
    const buy = DX.side === 'buy';
    const pay = buy ? m.quote : m.base,
      get = buy ? m.base : m.quote;
    if (!isNative(get) && DX.bal && !hasLine(get)) return enableLine(get, btn);
    const x = parseFloat(DX.amt);
    if (!(x > 0)) return say('Enter an amount.');
    if (x > balOf(pay) + 1e-9) return say(`You only have ${fmt(balOf(pay))} ${nm(pay)} available.`);
    btn.disabled = true;
    try {
      let tx: any;
      const qUsd = usdOfQuote(), lp = livePrice();
      const valUsd = (a: Asset, n: number): number | null => (qUsd == null ? null : akey(a) === akey(m.quote) ? n * qUsd : lp != null ? n * lp * qUsd : null);
      const ap = (v: number | null) => (v == null ? '' : ' <small class="mut">≈ ' + usd(v) + '</small>');
      const inf = await info().catch(() => null);
      const netFee = inf ? fmt(inf.baseFee, 6) + ' ' + ctx.native() : '–';
      const balPay = balOf(pay), balGet = balOf(get);
      let rows: PM.PRow[], warns: string[] = [], out = 0, hero: { pay: string; get: string };
      if (DX.type === 'market') {
        const q = await M.quote(m, DX.side, x);
        if (!q) throw new Error('No liquidity for this size.');
        const min = q.out * (1 - DX.slip / 100);
        out = q.out;
        tx = { TransactionType: 'OfferCreate', Account: acc, TakerGets: amtTx(pay, x), TakerPays: amtTx(get, min), Flags: 0x00080000 | 0x00020000 };
        const exec = buy ? x / q.out : q.out / x, vs = lp && lp > 0 ? (exec / lp - 1) * 100 : null;
        const feeAmt = q.src === 'AMM pool' ? (x * q.feePct) / 100 : 0;
        if (q.impact > 0.05) warns.push(`High price impact: this ${buy ? 'buy' : 'sell'} moves the price by ${(q.impact * 100).toFixed(1)}%, so you get noticeably less than the quoted rate.`);
        else if (q.impact > 0.02) warns.push(`Price impact is ${(q.impact * 100).toFixed(1)}%.`);
        if (balPay - x < 0.0001 && isNative(pay)) warns.push('This leaves almost nothing for fees and the account reserve.');
        hero = { pay: `${fmt(x)} ${nm(pay)}`, get: `≈ ${fmt(q.out, 8)} ${nm(get)}` };
        rows = [
          { k: 'Order type', v: 'Market swap' }, { k: 'Route', v: esc(q.src), hint: 'Where the trade is filled: the AMM pool or the order book.' },
          { k: 'Rate', v: `1 ${esc(nm(pay))} ≈ ${fmt(q.rate)} ${esc(nm(get))}` },
          { k: 'Execution price', v: `${fmt(exec, 8)} ${esc(nm(m.quote))} per ${esc(nm(m.base))}${vs != null ? ` <small class="${vs > 0 === buy ? 'dn' : 'up'}">(${vs >= 0 ? '+' : ''}${vs.toFixed(2)}% vs market)</small>` : ''}` },
          { k: 'Price impact', v: `${(q.impact * 100).toFixed(2)}%`, cls: q.impact > 0.02 ? 'dn' : 'up', hint: 'How much your own trade moves the pool price.' },
          { k: 'Trading fee', v: q.src === 'AMM pool' ? `${q.feePct}% · ${fmt(feeAmt, 6)} ${esc(nm(pay))}${ap(valUsd(pay, feeAmt))}` : 'Order book: no pool fee', hint: 'Paid to the liquidity providers of the pool.' },
          { k: `Slippage tolerance`, v: `${DX.slip}%`, hint: 'If the price moves more than this before it fills, the order is cancelled.' },
          { k: 'Minimum received', v: `${fmt(min, 8)} ${esc(nm(get))}${ap(valUsd(get, min))}` },
          { k: 'Network fee', v: netFee },
          { k: `${esc(nm(pay))} balance after`, v: fmt(balPay - x) }, { k: `${esc(nm(get))} balance after`, v: '≈ ' + fmt(balGet + q.out) },
        ];
      } else {
        const p = parseFloat(DX.price);
        if (!(p > 0)) throw new Error('Enter a limit price.');
        const rec = buy ? x / p : x * p;
        out = rec;
        const mk = lp;
        let dev = 0;
        if (mk && mk > 0) {
          dev = (p - mk) / mk;
          if (buy && dev > 0.1 && !DX.post) warns.push(`This BUY limit is ${(dev * 100).toFixed(0)}% above the market price, so it fills at once at a worse price.`);
          if (!buy && dev < -0.1 && !DX.post) warns.push(`This SELL limit is ${(-dev * 100).toFixed(0)}% below the market price, so it fills at once at a worse price.`);
          if (Math.abs(dev) > 0.5) warns.push(`The limit price is ${(dev * 100).toFixed(0)}% away from the market price. Check it is not a typo.`);
        }
        tx = { TransactionType: 'OfferCreate', Account: acc, TakerGets: amtTx(pay, x), TakerPays: amtTx(get, rec), Flags: DX.post ? 0x00010000 : 0 };
        hero = { pay: `${fmt(x)} ${nm(pay)}`, get: `${fmt(rec, 8)} ${nm(get)} at your price` };
        rows = [
          { k: 'Order type', v: DX.post ? 'Limit, post only' : 'Limit' }, { k: 'Limit price', v: `${fmt(p, 8)} ${esc(nm(m.quote))} per ${esc(nm(m.base))}` },
          { k: 'Market price now', v: mk != null ? `${fmt(mk, 8)} <small class="${dev >= 0 ? 'up' : 'dn'}">(${(dev * 100).toFixed(2)}% away)</small>` : '–' },
          { k: 'You receive if filled', v: `${fmt(rec, 8)} ${esc(nm(get))}${ap(valUsd(get, rec))}` }, { k: 'Order value', v: ap(valUsd(pay, x)).replace(/<[^>]+>/g, '') || '–' },
          { k: 'Fills', v: DX.post ? 'Only rests on the book, never takes liquidity' : 'Fills now where it crosses the book, the rest rests', hint: 'Good until cancelled. You can cancel it from Open orders.' },
          { k: 'Account reserve', v: inf ? `${fmt(inf.reserveInc)} ${ctx.native()} held while the order is open` : '–' }, { k: 'Network fee', v: netFee },
          { k: `${esc(nm(pay))} balance after`, v: fmt(balPay - x) },
        ];
      }
      const ok = await PM.review({ title: `${buy ? 'Buy' : 'Sell'} ${nm(m.base)}`, tone: buy ? 'buy' : 'sell', pay: { label: hero.pay, sub: ap(valUsd(pay, x)).replace(/<[^>]+>/g, '').trim() }, get: { label: hero.get, sub: '' }, rows, warns, confirm: warns.length ? 'Confirm anyway' : `Confirm ${buy ? 'buy' : 'sell'}`, note: 'Signed with your wallet and sent straight to the network. Nothing is held by Starsky.' });
      if (!ok) throw new Error('Cancelled.');
      const pg = PM.progress(DX.type === 'market' ? `Swapping ${nm(pay)} for ${nm(get)}` : 'Placing your limit order', ['Checking price and liquidity', 'Signing and sending to the network', 'Waiting for the ledger to confirm', 'Updating your balances'], buy ? 'buy' : 'sell');
      pg.set(0, 'ok'); pg.set(1, 'run');
      const r = await ctx.submit(tx);
      if (r.ok) {
        pg.set(1, 'ok'); pg.set(2, 'ok', short(r.hash || '', 10, 8)); pg.set(3, 'run');
        logOrder({ type: 'OfferCreate', hash: r.hash, ms: Date.now(), gets: tx.TakerGets, pays: tx.TakerPays, res: 'tesSUCCESS' });
        say(`Done. Transaction ${short(r.hash || '', 8, 6)} validated.`, false);
        ctx.toast('✓ ' + (DX.type === 'market' ? 'Swap complete' : 'Order placed'));
        DX.amt = '';
        DX.last = 0;
        await Promise.all([loadBal(), loadOrders()]);
        pg.done(`<div class="pm-r"><span>${DX.type === 'market' ? 'Swapped' : 'Order placed'}</span><b>${fmt(x)} ${esc(nm(pay))} → ${DX.type === 'market' ? '≈ ' : ''}${fmt(out, 8)} ${esc(nm(get))}</b></div><div class="pm-r"><span>Transaction</span><b class="mono" style="font-size:.74rem">${esc(short(r.hash || '', 12, 10))}</b></div>`);
        renderTrade();
        tick();
      } else { pg.fail('Rejected by the network: ' + r.msg); say('Rejected by the network: ' + r.msg); }
    } catch (e: any) {
      say(String(e?.message || e));
    }
    btn.disabled = false;
  },
};
