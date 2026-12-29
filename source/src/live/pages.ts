// Live pages: Network overview + explorer, Markets (pools, all tokens, trust lines, portfolio), Bridge. All data is read from the connected node.
import * as xrpl from 'xrpl';
import { ctx } from './ctx.ts';
import * as M from './market.ts';
import { Asset, NATIVE, akey, amtNum, amtTx, dur, esc, fmt, fromKey, hexName, isNative, nameToCur, pctHtml, short, usd, ago, rippleToMs, assetOf, tkLetters } from './util.ts';
import * as TK from './tokens.ts';
import * as SH from './sportsshare.ts';
import * as MC from './marketcards.ts';
import * as DC from './dailycard.ts';
import { loadXAssets } from './xassets.ts';
import { cached, header, info, ledgerAgo, pool as poolMap, req, secPerLedger, tryReq, WINDOWS } from './chain.ts';

const $ = (id: string) => document.getElementById(id);
const setHtml = (id: string, h: string) => {
  const e = $(id) as any;
  if (e && e.__h !== h) {
    e.innerHTML = h;
    e.__h = h;
    if (id === 'mk_tokens' || id === 'mk_pools') mkFilter();
  }
};
const mkQ: Record<string, string> = { mk_tokens: '', mk_pools: '' };
function mkFilter() {
  for (const id of ['mk_tokens', 'mk_pools']) {
    const q = (mkQ[id] || '').trim().toLowerCase(), box = $(id); if (!box) continue;
    box.querySelectorAll('tbody tr').forEach(tr => { const el = tr as HTMLElement; el.style.display = !q || (el.textContent || '').toLowerCase().includes(q) ? '' : 'none'; });
  }
}
const kv = (k: string, v: string, sub = '') => `<div class="tile kvt"><div class="k">${k}</div><div class="big2">${v}</div>${sub ? `<div class="mut" style="font-size:.78rem">${sub}</div>` : ''}</div>`;
const wait = (m: string) => `<div class="mut" style="padding:1rem">${m}</div>`;
let gen = 0;
const alive = (g: number, id: string) => g === gen && !!$(id);
const keep: Record<string, string> = {};
const stash = (id: string) => {
  const e = $(id);
  if (e && e.innerHTML && !/Reading the node|Reading pools/.test(e.innerHTML)) keep[id] = e.innerHTML;
};
const restore = (id: string, dflt: string) => keep[id] || dflt;

export { networkShell, networkMount, networkUnmount, networkLoad, nwApi, NW } from './network.ts';

/* =============================== MARKETS =============================== */
export const MK: any = { other: new Set<string>(), tokens: null, bal: null, timer: null, range: '24h', busy: false };
export function marketsShell() {
  return `<div id="mk">
    <div class="row" style="gap:.6rem;margin-bottom:.8rem;align-items:center"><span class="mut" style="font-size:.78rem;text-transform:uppercase;letter-spacing:.08em">Chart range</span>
      <div class="seg">${['1h', '24h', '7d', 'all'].map(x => `<button id="mk_r_${x}" class="${MK.range === x ? 'on' : ''}" onclick="window.mk.range('${x}')">${x}</button>`).join('')}</div>
      <button class="sm ghost" onclick="window.mk.refresh()">Refresh now</button><span class="grow"></span><button class="sm" onclick="window.mk.share('gainers')">Share gainers</button><button class="sm" onclick="window.mk.share('losers')">Share losers</button><button class="sm" onclick="window.mk.share('volume')">Share top volume</button><button class="sm" onclick="window.mk.share('daily')">Daily report</button><button class="sm" onclick="window.tk.openManage()">Mint, burn &amp; cap</button><button class="sm pri acc" onclick="window.tk.openCreate()">+ Create token</button><span id="mk_meta" class="mut" style="font-size:.76rem"></span></div>
    <div class="pgrid" id="mk_tiles">${wait('Reading pools…')}</div>
    <div class="k" style="margin:1.2rem 0 .5rem">Growth</div>
    <div class="pgrid" id="mk_growth">${wait('')}</div>
    <div class="card" style="margin-top:1rem"><div class="row" style="justify-content:space-between;gap:.6rem;flex-wrap:wrap"><div class="k">Tokens</div><input placeholder="Search tokens" oninput="window.mk.q('mk_tokens',this.value)" style="width:min(16rem,100%)"></div><div id="mk_tokens" style="overflow:auto">${wait('Reading history…')}</div>
      <div class="row" style="margin-top:.8rem;gap:.5rem;flex-wrap:wrap"><input id="mk_cur" placeholder="Currency (USD, or a longer name)" style="width:13rem"><input id="mk_iss" class="grow" placeholder="Issuer (r… or L…/T…)"><input id="mk_lim" value="1000000000" style="width:9rem" title="Trust limit"><button class="pri acc" onclick="window.mk.addCustom(this)">Set trust line</button></div>
      <div id="mk_msg" class="mut" style="font-size:.8rem;margin-top:.4rem"></div></div>
    <div class="card" style="margin-top:1rem"><div class="row" style="justify-content:space-between;gap:.6rem;flex-wrap:wrap"><div class="k">AMM pools</div><input placeholder="Search pools or pairs" oninput="window.mk.q('mk_pools',this.value)" style="width:min(16rem,100%)"></div><div id="mk_pools" style="overflow:auto">${wait('Reading history…')}</div></div>
    <div class="card" style="margin-top:1rem"><div class="k">Your portfolio</div><div id="mk_port">${wait('')}</div></div>
    <div class="card" style="margin-top:1rem"><div class="k">Top holders of the native coin</div><div id="mk_hold" style="overflow:auto">${wait('')}</div></div></div>`;
}
export function marketsMount() {
  clearInterval(MK.timer);
  MK.timer = setInterval(() => {
    if (!$('mk')) return clearInterval(MK.timer);
    if (ctx.online() && !(document.activeElement && (document.activeElement as any).tagName === 'INPUT') && !document.hidden) marketsLoad();
  }, 60000);
  if (keep.mk && $('mk')) ($('mk') as HTMLElement).innerHTML = keep.mk;
  marketsLoad();
}
export function marketsUnmount() {
  clearInterval(MK.timer);
}
async function loadLines() {
  const acc = ctx.account();
  if (!acc) return (MK.bal = null);
  const [ai, al] = await Promise.all([tryReq('account_info', { account: acc, ledger_index: 'validated' }), tryReq('account_lines', { account: acc, ledger_index: 'validated', limit: 400 })]);
  MK.bal = { native: ai && ai.account_data ? Number(ai.account_data.Balance) / 1e6 : 0, funded: !!(ai && ai.account_data), lines: ((al && al.lines) || []).filter((l: any) => !M.isOldUsd({ c: l.currency, i: l.account })) };
}
const tvlOf = (s: M.Snap): number => s.pools.reduce((t, p) => { const pa = s.px.get(akey(p.a)); const pb = s.px.get(akey(p.b)); return t + (pa != null ? p.ra * pa : pb != null ? p.rb * pb : 0) * 2; }, 0);
const money = (v: number | null, s: M.Snap | null) => (v == null || !isFinite(v) ? '–' : s && s.usdPerNative != null ? usd(v * s.usdPerNative) : fmt(v) + ' ' + ctx.native());
const chgPct = (now: number | null, then: number | null) => (now == null || then == null || !(then > 0) ? null : (now / then - 1) * 100);
interface Act {
  vol: number | null;
  swaps: number;
  fees: number | null;
  apr: number | null;
  lp: number | null;
  capped: boolean;
}
async function poolActivity(p: M.PoolRef, snap: M.Snap, tvlN: number | null): Promise<Act> {
  return cached('act' + p.account, 25000, async () => {
    const m = M.marketsFrom([p])[0];
    const tr = (await M.trades(m, 200).catch(() => [])) as M.Trade[];
    const day = tr.filter(x => (x.kind === 'buy' || x.kind === 'sell') && Date.now() - x.ms < 86400e3);
    const qpx = isNative(m.quote) ? 1 : snap.px.get(akey(m.quote));
    const vq = day.reduce((s, x) => s + x.quote, 0);
    const vol = qpx != null ? vq * qpx : null;
    const fees = vol != null ? (vol * p.fee) / 100 : null;
    const al: any = await tryReq('account_lines', { account: p.account, ledger_index: 'validated', limit: 400 }, 30000);
    const lp = al ? (al.lines || []).filter((l: any) => l.currency === p.lpCur).length : null;
    return { vol, swaps: day.length, fees, apr: fees != null && tvlN ? (fees * 365 * 100) / tvlN : null, lp, capped: tr.length >= 200 };
  });
}
let mkBusy = false;
export async function marketsLoad() {
  if (mkBusy) return;
  mkBusy = true;
  const g = ++gen;
  try {
    if (!ctx.online()) return setHtml('mk_tiles', wait('Not connected to a node. Check the node address in Settings.'));
    const [, regList, bl, refs] = await Promise.all([
      loadLines(),
      TK.registry().catch(() => [] as TK.TokenMeta[]),
      import('./bridge.ts').then(m => m.laneAssets()).catch(() => [] as Asset[]),
      M.poolRefs(),
    ]);
    const foundP = M.discoverTokens().catch(() => [] as Asset[]);   // slow: runs behind the first paint
    const lineAssets: Asset[] = (MK.bal ? MK.bal.lines : []).map((l: any) => ({ c: l.currency, i: l.account }));
    const base = [...lineAssets, ...regList.map(x => x.a), ...bl];
    // pass 1 (fast): prices and pools only, no history snapshots, so the page is on screen straight away
    let t = await M.tokenTable(base, true);
    const setOther = (found: Asset[]) => {
      const pooled = new Set<string>();
      for (const p of t.now.pools) { pooled.add(akey(p.a)); pooled.add(akey(p.b)); }
      MK.other = new Set<string>([...regList.map(x => akey(x.a)), ...bl.map(x => akey(x)), ...found.map(x => akey(x)).filter(k => !pooled.has(k))]);
    };
    setOther([]);
    if (!alive(g, 'mk')) return;
    MK.tokens = t;
    const nat = ctx.native();
    const native = t.rows.find(r => r.key === 'native');
    const acts = new Map<string, Act>();
    const paint = () => {
    const tvlNow = tvlOf(t.now);
    const wByK = (k: string) => t.ws.find(w => w.w.k === k);
    const tvlCh = (k: string) => { const w = wByK(k); return w ? chgPct(tvlNow, tvlOf(w.snap)) : null; };
    const vol24 = [...acts.values()].reduce((s, a) => s + (a.vol || 0), 0);
    const swaps24 = [...acts.values()].reduce((s, a) => s + a.swaps, 0);
    const fees24 = [...acts.values()].reduce((s, a) => s + (a.fees || 0), 0);
    const tile = (k: string, v: string, sub: string) => `<div class="tile kvt"><div class="k">${k}</div><div class="big2">${v}</div><div class="mut" style="font-size:.78rem">${sub}</div></div>`;
    setHtml(
      'mk_tiles',
      [
        tile(`${esc(nat)} price`, native && native.usdPx != null ? usd(native.usdPx) : '–', `1h ${pctHtml(native ? native.chg['1h'] : null)} · 24h ${pctHtml(native ? native.chg['24h'] : null)} · 7d ${pctHtml(native ? native.chg['7d'] : null)}`),
        tile(`${esc(nat)} market cap`, native && native.mcapUsd != null ? usd(native.mcapUsd) : '–', `supply ${native && native.supply != null ? fmt(native.supply, 0) : '–'} × pool price`),
        tile('Total value in pools', money(tvlNow, t.now), `1h ${pctHtml(tvlCh('1h'))} · 24h ${pctHtml(tvlCh('24h'))} · 7d ${pctHtml(tvlCh('7d'))} · ${refs.length} pools`),
        tile('24h volume', acts.size ? money(vol24, t.now) : '…', acts.size ? `${swaps24} swaps (read from each pool’s transactions)` : 'reading pool transactions…'),
        tile('24h fees to liquidity providers', acts.size ? money(fees24, t.now) : '…', 'estimated from volume × pool fee'),
      ].join('')
    );
    renderTokens(t, refs, acts);
    renderPools(t, refs, acts);
    };
    paint();   // show prices, tokens and pools right away; swap counts and history fill in below
    // pass 2 (full): history windows, supply and discovered tokens
    const found = await foundP;
    t = await M.tokenTable([...base, ...found]);
    setOther(found);
    if (!alive(g, 'mk')) return;
    MK.tokens = t;
    paint();
    renderPortfolio(g, t);
    renderGrowth(g);
    renderHolders(g, t);
    info().then(i => setHtml('mk_meta', `history from ledger #${i.minSeq}${t.ws.some(w => w.clamped) ? ' · this node keeps less history than the longest windows' : ''}`)).catch(() => {});
    await poolMap(refs, 6, async (p: M.PoolRef) => {
      const s = t.now.pools.find(x => x.account === p.account);
      const pa = s ? t.now.px.get(akey(p.a)) : null;
      acts.set(p.account, await poolActivity(p, t.now, s && pa != null ? s.ra * pa * 2 : null));
    });
    if (!alive(g, 'mk')) return;
    paint();
    setTimeout(() => ($('mk') ? (keep.mk = ($('mk') as HTMLElement).innerHTML) : 0), 3000);
  } catch (e: any) {
    if (alive(g, 'mk')) setHtml('mk_tiles', wait('Could not read the node: ' + esc(e?.message || e)));
  } finally {
    mkBusy = false;
  }
}
async function renderGrowth(g: number) {
  const sec = MK.range === '1h' ? 3600 : MK.range === '7d' ? 7 * 86400 : MK.range === 'all' ? Infinity : 86400;
  const series = await M.growth(sec, 24);
  if (!alive(g, 'mk')) return;
  const line = (label: string, key: 'price' | 'tvl', fm: (v: number) => string) => {
    const pts = series.filter(p => p[key] != null) as any[];
    if (pts.length < 2) return `<div class="tile kvt"><div class="k">${label}</div><div class="mut">Not enough history on this node yet.</div></div>`;
    const v = pts.map(p => p[key] as number),
      lo = Math.min(...v),
      hi = Math.max(...v),
      sp = hi - lo || Math.abs(hi) || 1,
      W = 320,
      H = 90,
      t0 = pts[0].ms,
      t1 = pts[pts.length - 1].ms;
    const d = pts.map((p, i) => (i ? 'L' : 'M') + (((p.ms - t0) / (t1 - t0 || 1)) * W).toFixed(1) + ' ' + (H - 4 - (((p[key] as number) - lo) / sp) * (H - 12)).toFixed(1)).join(' ');
    const up = v[v.length - 1] >= v[0];
    const col = up ? '#00ff8c' : '#ff453a';
    return `<div class="tile kvt"><div class="k">${label}</div><div class="big2" style="font-size:1.1rem">${fm(v[v.length - 1])} ${pctHtml((v[v.length - 1] / v[0] - 1) * 100)}</div><svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" preserveAspectRatio="none"><path d="${d} L${W} ${H} L0 ${H} Z" fill="${col}" opacity=".08"/><path d="${d}" fill="none" stroke="${col}" stroke-width="2"/></svg><div class="mut" style="display:flex;justify-content:space-between;font-size:.74rem"><span>low ${fm(lo)}</span><span>high ${fm(hi)}</span></div></div>`;
  };
  const hasUsd = series.some(p => p.usd);
  setHtml('mk_growth', line(`${ctx.native()} price`, 'price', v => (hasUsd ? usd(v) : fmt(v))) + line('Total pool value', 'tvl', v => (hasUsd ? usd(v) : fmt(v) + ' ' + ctx.native())));
}
async function renderHolders(g: number, t: { rows: M.TokenRow[]; now: M.Snap; ws: M.WinSnap[] }) {
  const native = t.rows.find(r => r.key === 'native');
  const pools = new Set<string>((await M.poolRefs()).map(p => p.account));
  const h = await M.holders(NATIVE, native ? native.supply : null, pools);
  const w = t.ws.find(x => x.w.k === '24h');
  const top = h.top.slice(0, 10);
  const then = await Promise.all(top.map(async x => { if (!w) return null; const ai: any = await tryReq('account_info', { account: x.addr, ledger_index: w.seq }); return ai && ai.account_data ? Number(ai.account_data.Balance) / 1e6 : null; }));
  if (!alive(g, 'mk')) return;
  const px = t.now.usdPerNative;
  setHtml('mk_hold', `<div class="mut" style="font-size:.8rem;padding:.2rem 0">${fmt(h.count, 0)} accounts hold ${esc(ctx.native())}${h.truncated ? ' (first pages only)' : ''}</div><table class="dxt"><thead><tr><th>#</th><th>Account</th><th class="r">Balance</th><th class="r">Value</th><th class="r">Share</th><th class="r">24h change</th></tr></thead><tbody>${top.map((x, i) => `<tr><td class="mut">${i + 1}</td><td><a href="#" class="who" onclick="window.inspectAccount('${esc(x.addr)}');return false">${esc(short(ctx.show(x.addr), 8, 6))}</a> ${x.tag ? `<span class="tag">${x.tag}</span>` : ''}</td><td class="r">${fmt(x.bal)}</td><td class="r">${px != null ? usd(x.bal * px) : '–'}</td><td class="r">${x.share != null ? x.share.toFixed(2) + '%' : '–'}</td><td class="r">${then[i] != null && (then[i] as number) > 0 ? pctHtml(chgPct(x.bal, then[i])) : '<span class="mut">–</span>'}</td></tr>`).join('')}</tbody></table><div class="mut" style="font-size:.74rem;margin-top:.4rem">Changes in balance, not profit: deposits and withdrawals move the number too.</div>`);
}
function renderPools(t: any, refs: M.PoolRef[], acts: Map<string, Act>) {
  const wins = t.ws as M.WinSnap[];
  const rows = refs.map(p => {
    const s = t.now.pools.find((x: M.PoolState) => x.account === p.account) as M.PoolState | undefined;
    const pa = t.now.px.get(akey(p.a));
    const tvlN = s && pa != null ? s.ra * pa * 2 : null;
    return { p, s, tvlN, now: s ? M.poolPrice(s, p.a) : null, a: acts.get(p.account) };
  });
  const pending = poolMap(rows, 5, async r => {
    const first = await M.firstSeen(r.p);
    const ch: Record<string, { v: number | null; partial: boolean; tv: number | null }> = {};
    for (const w of wins) {
      let seq = w.w.k === 'all' ? first : w.seq,
        partial = false;
      if (seq < first) {
        seq = first;
        partial = w.w.k !== 'all';
      }
      const st = await M.poolState(r.p, seq);
      const then = st ? M.poolPrice(st, r.p.a) : null;
      const pb = st && w.snap.px.get(akey(r.p.a));
      ch[w.w.k] = { v: chgPct(r.now, then), partial, tv: st && pb != null && r.tvlN != null ? chgPct(r.tvlN, st.ra * pb * 2) : null };
    }
    return { ...r, ch };
  });
  MK.pcard = { rows, now: t.now, at: Date.now() };
  pending.then(full => {
    if (!$('mk_pools')) return;
    const K = ['1h', '24h', '7d', 'all'];
    const star = (c: any) => (c.partial ? '<small class="mut" title="Longer than this pool has existed: change since it was created">*</small>' : '');
    setHtml(
      'mk_pools',
      `<table class="dxt"><thead><tr><th>Pool</th><th class="r">Price</th>${K.map(k => `<th class="r">${k === 'all' ? 'Since start' : k}</th>`).join('')}<th class="r">Value (TVL)</th><th class="r">TVL 24h</th><th class="r">TVL 7d</th><th class="r">24h volume</th><th class="r">Swaps</th><th class="r">Fees 24h</th><th class="r">APR est.</th><th class="r">LP holders</th><th></th></tr></thead><tbody>${full
        .map(
          ({ p, s, tvlN, now, ch, a }) =>
            `<tr><td><b>${esc(M.labelOf(p.a))}/${esc(M.labelOf(p.b))}</b><div class="mut" style="font-size:.72rem">fee ${p.fee}%</div></td><td class="r mono">${now != null ? fmt(now) : '–'} <small class="mut">${esc(M.labelOf(p.b))}</small></td>${K.map(k => `<td class="r">${pctHtml(ch[k].v)}${star(ch[k])}</td>`).join('')}<td class="r">${money(tvlN, t.now)}</td><td class="r">${pctHtml(ch['24h'].tv)}</td><td class="r">${pctHtml(ch['7d'].tv)}</td><td class="r">${a ? money(a.vol, t.now) : '…'}</td><td class="r">${a ? a.swaps : '…'}</td><td class="r">${a ? money(a.fees, t.now) : '…'}</td><td class="r">${a && a.apr != null ? a.apr.toFixed(1) + '%' : '–'}</td><td class="r">${a && a.lp != null ? a.lp : '–'}</td><td class="r"><button class="sm" onclick="window.mk.trade('${esc(akey(p.a))}','${esc(akey(p.b))}')">Trade</button> <button class="sm pri" onclick="window.lp.openDeposit('${esc(p.account)}')">Deposit</button> <button class="sm" onclick="window.lp.openWithdraw('${esc(p.account)}')">Withdraw</button> <button class="sm" onclick="window.mk.sharePool('${esc(p.account)}')">Share</button></td></tr>`
        )
        .join('') || '<tr><td colspan="15" class="mut" style="padding:1rem">No pools exist on this network yet.</td></tr>'}</tbody></table><div class="mut" style="font-size:.74rem;margin-top:.4rem">Volume is what each pool received in swaps over the last 24 hours (latest 200 transactions per pool), valued at current prices. APR is fees × 365 ÷ pool value. * = longer than the pool has existed, so the change is since it was created.</div>`
    );
  });
}
const actsFor = (k: string, refs: M.PoolRef[], acts: Map<string, Act>) => { let vol = 0, swaps = 0, fees = 0; for (const p of refs) if (akey(p.a) === k || akey(p.b) === k) { const a = acts.get(p.account); if (a) { vol += a.vol || 0; swaps += a.swaps || 0; fees += a.fees || 0; } } return { vol, swaps, fees }; };
const lineOf = (a: Asset) => (MK.bal ? MK.bal.lines.find((l: any) => l.currency === a.c && l.account === a.i) : null);
function renderTokens(t: { rows: M.TokenRow[]; now: M.Snap; ws: M.WinSnap[] }, refs: M.PoolRef[], acts: Map<string, Act>) {
  const nat = ctx.native();
  const poolSum = (k: string) => { let inPool = 0, vol = 0; for (const p of t.now.pools) { if (akey(p.a) === k) inPool += p.ra; else if (akey(p.b) === k) inPool += p.rb; } for (const p of refs) { if (akey(p.a) === k || akey(p.b) === k) vol += (acts.get(p.account) || ({} as Act)).vol || 0; } return { inPool, vol }; };
  const K = ['1h', '24h', '7d', 'all'];
  const tbl = (rows: M.TokenRow[]) =>
    `<table class="dxt"><thead><tr><th>Token</th><th class="r">Price</th>${K.map(k => `<th class="r">${k === 'all' ? 'Since start' : k}</th>`).join('')}<th class="r">Supply</th><th class="r">Market cap</th><th class="r">In pools</th><th class="r">% pooled</th><th class="r">24h volume</th><th class="r">Yours</th><th></th></tr></thead><tbody>${rows
      .map(r => {
        const l = isNative(r.a) ? null : lineOf(r.a);
        const bal = isNative(r.a) ? (MK.bal ? MK.bal.native : null) : l ? Number(l.balance) : null;
        const ps = poolSum(r.key);
        const shb = `<button class="sm" onclick="window.mk.shareToken('${esc(r.key)}')">Share</button> `;
        const act = isNative(r.a)
          ? shb + '<span class="mut">native</span>'
          : l
            ? shb + `<button class="sm dng" onclick="window.mk.untrust('${esc(r.key)}',this)" title="Removes the trust line (needs a zero balance)">Remove</button>`
            : shb + `<button class="sm pri" onclick="window.mk.trust('${esc(r.key)}',this)">Add trust line</button>`;
        return `<tr><td><b>${esc(r.name)}</b><div class="mut mono" style="font-size:.7rem">${isNative(r.a) ? 'native coin' : esc(short(ctx.show(r.issuer), 8, 5))}</div></td><td class="r">${r.usdPx != null ? usd(r.usdPx) : r.nativePx != null ? fmt(r.nativePx) + ' ' + nat : '–'}</td>${K.map(k => `<td class="r">${pctHtml(r.chg[k])}${r.partial[k] ? '<small class="mut" title="Since listing">*</small>' : ''}</td>`).join('')}<td class="r">${r.supply != null ? fmt(r.supply) : '–'}</td><td class="r">${r.mcapUsd != null ? usd(r.mcapUsd) : r.mcapNative != null ? fmt(r.mcapNative) + ' ' + nat : '–'}</td><td class="r">${fmt(ps.inPool)}</td><td class="r">${r.supply ? ((ps.inPool / r.supply) * 100).toFixed(3) + '%' : '–'}</td><td class="r">${t.now.usdPerNative != null ? usd(ps.vol * t.now.usdPerNative) : fmt(ps.vol)}</td><td class="r">${bal != null ? fmt(bal) : '<span class="mut">–</span>'}</td><td class="r">${act}</td></tr>`;
      })
      .join('')}</tbody></table>`;
  const vis = t.rows.filter(r => isNative(r.a) || !M.isOldUsd(r.a));
  MK.card = { rows: vis.map(r => { const ps = poolSum(r.key), ax = actsFor(r.key, refs, acts), u = t.now.usdPerNative || 1; return { r, volN: (ps.vol || 0) * u, swaps: ax.swaps, feesN: ax.fees * u }; }), now: t.now, nat, at: Date.now() };
  const other = vis.filter(r => MK.other.has(r.key)), main = vis.filter(r => !MK.other.has(r.key));
  setHtml(
    'mk_tokens',
    tbl(main) +
      `<div class="k" style="margin:1.2rem 0 .3rem">Other tokens <span class="mut" style="text-transform:none;letter-spacing:0">MAGIC, MINT and every token created on this network</span></div>` +
      (other.length ? tbl(other) : '<div class="mut" style="padding:.6rem 0">No other tokens are visible yet. MAGIC and MINT appear here once the operator feed reports them; new tokens appear automatically.</div>') +
      `<div class="mut" style="font-size:.74rem;margin-top:.4rem">Prices come from the deepest pools; changes are in dollars when a dollar-token pool exists, otherwise in ${esc(nat)}. * = since the token first appeared in a pool.</div>`
  );
}
async function renderPortfolio(g: number, t: { rows: M.TokenRow[]; now: M.Snap; ws: M.WinSnap[] }) {
  const acc = ctx.account();
  const el = $('mk_port');
  if (!el) return;
  if (!acc) return (el.innerHTML = wait('Select a wallet to see your portfolio.'));
  if (!MK.bal || !MK.bal.funded) return (el.innerHTML = wait('This wallet is not funded on this network yet, so there is nothing to show.'));
  const hold: { a: Asset; bal: number }[] = [{ a: NATIVE, bal: MK.bal.native }];
  for (const l of MK.bal.lines) if (Number(l.balance) > 0) hold.push({ a: { c: l.currency, i: l.account }, bal: Number(l.balance) });
  const valueAt = (snap: M.Snap, items: { a: Asset; bal: number }[]) => {
    let v = 0;
    for (const h of items) {
      const p = snap.px.get(akey(h.a));
      if (p != null) v += h.bal * p;
    }
    return v;
  };
  const nowV = valueAt(t.now, hold);
  const rate = t.now.usdPerNative;
  const out: { w: string; val: number | null; price: number | null; partial: boolean }[] = [];
  for (const w of t.ws) {
    if (w.w.k === 'all') continue;
    const [ai, al] = await Promise.all([tryReq('account_info', { account: acc, ledger_index: w.seq }), tryReq('account_lines', { account: acc, ledger_index: w.seq, limit: 400 })]);
    let val: number | null = null;
    if (ai && ai.account_data) {
      const items: { a: Asset; bal: number }[] = [{ a: NATIVE, bal: Number(ai.account_data.Balance) / 1e6 }];
      for (const l of (al && al.lines) || []) if (Number(l.balance) > 0) items.push({ a: { c: l.currency, i: l.account }, bal: Number(l.balance) });
      val = valueAt(w.snap, items);
    } else if (ai === null) val = null;
    out.push({ w: w.w.label, val, price: valueAt(w.snap, hold), partial: false });
  }
  if (!alive(g, 'mk')) return;
  const fmtV = (v: number) => (rate != null ? usd(v * rate) : fmt(v) + ' ' + ctx.native());
  el.innerHTML = `<div class="pgrid"><div class="tile"><div class="k">Value now</div><div class="big2">${fmtV(nowV)}</div><div class="mut" style="font-size:.78rem">${hold.length} assets, priced from pools${hold.some(h => t.now.px.get(akey(h.a)) == null) ? ' (assets without a pool are not counted)' : ''}</div></div>
    ${out.map(o => `<div class="tile"><div class="k">${o.w}</div><div>${o.val != null && o.val > 0 ? pctHtml((nowV / o.val - 1) * 100) : '<span class="mut">no balance then</span>'} <small class="mut">value</small></div><div>${o.price != null && o.price > 0 ? pctHtml((nowV / o.price - 1) * 100) : '–'} <small class="mut">price effect</small></div></div>`).join('')}</div>
    <div class="mut" style="font-size:.74rem;margin-top:.4rem">Value = your balances at that ledger priced from the pools at that ledger. Price effect = today’s balances at then-prices versus now, so deposits and withdrawals are excluded.</div>`;
}
async function trustTx(a: Asset, limit: string) {
  return ctx.submit({ TransactionType: 'TrustSet', Account: ctx.account(), LimitAmount: { currency: a.c, issuer: a.i, value: limit } });
}
export const mkApi = {
  share(kind: string) { shareBoard(kind); },
  shareToken(k: string) { void shareTokenCard(k); },
  sharePool(acct: string) { sharePoolCard(acct); },
  q(id: string, v: string) { mkQ[id] = v; mkFilter(); },
  range(k: string) {
    MK.range = k;
    ['1h', '24h', '7d', 'all'].forEach(x => $('mk_r_' + x)?.classList.toggle('on', x === k));
    renderGrowth(gen);
  },
  refresh() {
    marketsLoad();
  },
  trade(ka: string, kb: string) {
    (window as any).goTab('dex');
    setTimeout(() => (window as any).dx && (window as any).dx.pickPool(ka, kb), 300);
  },
  async trust(k: string, btn: HTMLButtonElement) {
    if (!ctx.account()) return ctx.toast('Select a wallet first', true);
    btn.disabled = true;
    const r = await trustTx(fromKey(k), '1000000000');
    ctx.toast(r.ok ? '✓ Trust line added' : 'Could not add: ' + r.msg, !r.ok);
    marketsLoad();
  },
  async untrust(k: string, btn: HTMLButtonElement) {
    btn.disabled = true;
    const r = await trustTx(fromKey(k), '0');
    ctx.toast(r.ok ? '✓ Trust line removed' : 'Could not remove: ' + r.msg + ' (the balance must be zero)', !r.ok);
    marketsLoad();
  },
  async addCustom(btn: HTMLButtonElement) {
    const msg = $('mk_msg');
    const say = (t: string) => msg && (msg.textContent = t);
    try {
      const cur = nameToCur((($('mk_cur') as HTMLInputElement).value || '').trim());
      const iss = ctx.toClassic((($('mk_iss') as HTMLInputElement).value || '').trim());
      const lim = (($('mk_lim') as HTMLInputElement).value || '').trim();
      if (!iss || !(Number(lim) >= 0)) throw new Error('Enter the issuer and a limit (0 removes the line)');
      btn.disabled = true;
      const r = await trustTx({ c: cur, i: iss }, lim);
      say(r.ok ? 'Done.' : 'Rejected: ' + r.msg);
      if (r.ok) marketsLoad();
    } catch (e: any) {
      say(String(e?.message || e));
    }
    btn.disabled = false;
  },
};

export { bridgeShell, bridgeMount, bridgeLoad, brApi } from './bridge.ts';

/* =============================== PORTFOLIO: assets and tokens =============================== */
const catOf = (r: M.TokenRow, reg: Map<string, TK.TokenMeta>): string => {
  if (isNative(r.a)) return '1 Native coin';
  if (CAT.isCurrency(r.name)) return '5 Currencies';
  if (CAT.isMetal(r.name)) return '6 Metals';
  if (reg.has(r.key)) return '4 Others';
  const n = r.name.toUpperCase();
  if (/^(USD|USDC|USDT|RLUSD|DAI|XUSD|EURO)$/.test(n) || n === ctx.usdName().toUpperCase()) return '2 Dollar tokens';
  if (/^(LUMAX|XRPZ|WBTC|WETH|WXRP)$/.test(n)) return '3 Bridged and wrapped';
  return '4 Others';
};
import * as CAT from './catalog.ts';
import * as SP from './spam.ts';
const spamTag = (v: any, k = '') => (v && v.spam ? `<span class="tag" style="margin-left:.4rem;color:#ff9d6b" title="${esc(v.reasons.join('; '))}">possible spam</span> <a style="cursor:pointer;font-size:.72rem" onclick="window.pa.hideTok('${esc(k)}')">hide</a>` : '');
const spRow = (k: string): any => (PA.spm ? PA.spm.get(k) : null);
const PVK = 'starsky.pa.view';
const viewNow = (): 'grid' | 'list' => { try { const v = localStorage.getItem(PVK); if (v === 'grid' || v === 'list') return v; } catch {} return typeof window !== 'undefined' && window.innerWidth < 720 ? 'list' : 'grid'; };
const MINI = new Map<string, number[] | null>();
/** the last 24 hours of a token's pool price, from the pool's own swaps (a handful of requests, cached) */
async function miniSeries(key: string): Promise<number[] | null> {
  if (MINI.has(key)) return MINI.get(key)!;
  const usd0 = M.MAIN_USD ? fromKey(M.MAIN_USD) : null;
  const a = fromKey(key), r = M.RANGES.find(x => x.k === '1d')!;
  const quotes: Asset[] = isNative(a) ? (usd0 ? [usd0] : []) : [NATIVE, ...(usd0 && akey(usd0) !== key ? [usd0] : [])];
  let out: number[] | null = null;
  for (const q of quotes) {
    try { const c = await cached('mini:' + key + '>' + akey(q), 300000, () => M.quickCandles({ id: M.marketId(a, q), base: a, quote: q, label: '', pool: null }, r), { persist: true }); if (c && c.list.length > 3) { out = c.list.map(x => x.c); break; } } catch { /* next quote */ }
  }
  MINI.set(key, out);
  return out;
}
const miniSvg = (v: number[] | null, up: boolean) => {
  if (!v || v.length < 2) return '<svg viewBox="0 0 200 56" preserveAspectRatio="none"><line x1="0" x2="200" y1="28" y2="28" stroke="#ffffff30" stroke-dasharray="4 4"/></svg><div class="pgmn">no trades in 24h</div>';
  const mn = Math.min(...v), mx = Math.max(...v), W = 200, H = 56, sx = (i: number) => (i / (v.length - 1)) * W, sy = (x: number) => H - 4 - ((x - mn) / (mx - mn || 1)) * (H - 10);
  const d = v.map((x, i) => `${i ? 'L' : 'M'}${sx(i).toFixed(1)} ${sy(x).toFixed(1)}`).join(' '), id = 'mg' + Math.random().toString(36).slice(2, 7), col = up ? '#3dffa0' : '#ff5a6e';
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".4"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs><path d="${d} L${W} ${H} L0 ${H} Z" fill="url(#${id})"/><path d="${d}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/><circle cx="${sx(v.length - 1)}" cy="${sy(v[v.length - 1])}" r="3" fill="${col}"/></svg>`;
};
async function fillMinis() {
  const els = [...document.querySelectorAll('#pa .pgc[data-k]')] as HTMLElement[];
  let i = 0;
  const work = async () => { while (i < els.length) { const e = els[i++], k = e.dataset.k!, up = e.dataset.up === '1'; const v = await miniSeries(k); const box = e.querySelector('.pgm'); if (box && box.isConnected) box.innerHTML = miniSvg(v, v && v.length > 1 ? v[v.length - 1] >= v[0] : up); } };
  await Promise.all([work(), work(), work()]);
}
const PA: any = { tab: 'all', data: null, sort: { c: '', d: -1 }, page: 0, size: 25 };
const FAVK = 'starsky.favs';
const FAV: Set<string> = (() => {
  try {
    return new Set(JSON.parse(localStorage.getItem(FAVK) || '[]'));
  } catch {
    return new Set();
  }
})();
const isFav = (k: string) => FAV.has(k);
const star = (k: string) => `<span class="favstar" title="Favorite" style="cursor:pointer;color:${isFav(k) ? '#ffd24a' : '#667'};margin-right:.4rem;font-size:1rem" onclick="event.stopPropagation();window.pa.fav('${esc(k)}')">${isFav(k) ? '★' : '☆'}</span>`;
const sth = (label: string, c: string, cls = 'r') => `<th class="${cls}" style="cursor:pointer;user-select:none" onclick="window.pa.sort('${c}')" title="Click to sort">${label}${PA.sort.c === c ? (PA.sort.d > 0 ? ' ▲' : ' ▼') : ''}</th>`;
const srt = <T,>(a: T[], get: (x: T) => any, fav: (x: T) => boolean) => {
  const c = PA.sort.c;
  return a
    .map((x, i) => ({ x, i }))
    .sort((p, q) => {
      if (!c) return Number(fav(q.x)) - Number(fav(p.x)) || p.i - q.i;
      const u = get(p.x), v = get(q.x);
      if (u == null && v == null) return p.i - q.i;
      if (u == null) return 1;
      if (v == null) return -1;
      const r = typeof u === 'string' ? u.localeCompare(v) : u - v;
      return (r * PA.sort.d) || p.i - q.i;
    })
    .map(z => z.x);
};
const coinIcon = (key: string, name: string) => {
  const ic = TK.iconOf(key);
  return ic ? `<img class="coinimg" src="${ic}" alt="">` : `<i>${tkLetters(name)}</i>`;
};
export function assetsShell() {
  const tabs = [['all', 'All'], ['dollar', 'Dollar tokens'], ['bridged', 'Bridged'], ['others', 'Others'], ['currencies', 'Currencies'], ['metals', 'Metals'], ['lp', 'LP tokens'], ['pools', 'All pools'], ['fav', '★ Favorites']];
  return `<div class="card c12"><div class="row paone" style="align-items:center;gap:.6rem;flex-wrap:nowrap"><div class="k" style="white-space:nowrap">Assets & tokens on the ${ctx.xrpl() ? 'XRP Ledger' : esc(ctx.native()) + ' network'}</div><div class="dxtabs grow" id="pa_tabs">${tabs.map(([k, l]) => `<button class="${PA.tab === k ? 'on' : ''}" onclick="window.pa.tab('${k}')">${l}</button>`).join('')}</div><div class="pgvw" id="pa_vw"><button class="${viewNow() === 'grid' ? 'on' : ''}" onclick="window.pa.view('grid')" title="Grid view"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>Grid</button><button class="${viewNow() === 'list' ? 'on' : ''}" onclick="window.pa.view('list')" title="List view"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 6h16M4 12h16M4 18h16"/></svg>List</button></div><span id="pa_meta" class="mut" style="font-size:.76rem"></span><button class="sm" onclick="window.tk.openManage()">Mint, burn &amp; cap</button><button class="sm pri acc" onclick="window.tk.openCreate()">+ Create token</button></div>
    <div id="pa" style="overflow:auto">${keep.pa || wait('Reading tokens…')}</div></div>`;
}
let paBusy = false;
const Pool_all = (prefs: M.PoolRef[]) => poolMap(prefs, 8, async ref => ({ ref, st: await M.poolState(ref).catch(() => null) }));
export function assetsMount() {
  loadAssets();
}
const paKey = () => 'starsky.pa.html.' + ctx.netKey() + '.' + ctx.account() + '.' + PA.tab;
const setPa = (h: string) => { setHtml('pa', h); try { if (h.length < 900000) localStorage.setItem(paKey(), JSON.stringify({ t: Date.now(), h })); } catch { try { for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i) || ''; if (k.startsWith('starsky.pa.html.')) localStorage.removeItem(k); } } catch {} } };
export async function loadAssets() {
  if (paBusy || !$('pa')) return;
  paBusy = true;
  try {
    if (!ctx.online()) return;
    if (ctx.xrpl()) { await loadXAssets(setHtml); return; }
    // the last table for this wallet, network and tab goes up at once; the live one replaces it as soon as it is read
    if (!PA.data) { try { const j = JSON.parse(localStorage.getItem(paKey()) || 'null'); if (j && j.h) setHtml('pa', j.h); } catch {} }
    const regP = TK.registry().catch(() => [] as TK.TokenMeta[]);
    const blP: Promise<Asset[]> = import('./bridge.ts').then(m => m.laneAssets()).catch(() => [] as Asset[]);
    await loadLines();
    const lineAssets: Asset[] = (MK.bal ? MK.bal.lines : []).map((l: any) => ({ c: l.currency, i: l.account }));
    const [regList, bl] = await Promise.all([regP, blP]);
    const allX = [...lineAssets, ...regList.map(x => x.a), ...bl];
    // pass 1 (fast): every token with its price and balance, no supply or history reads, so the real table is on screen straight away
    const [t1] = await Promise.all([M.tokenTable(allX, true), M.poolRefs().catch(() => [])]);
    if (!$('pa')) return;
    const lpLines = (MK.bal ? MK.bal.lines : []).filter((l: any) => +l.balance > 0 && M.lpPoolOf({ c: l.currency, i: l.account }));
    const lps = await Promise.all(
      lpLines.map(async (l: any) => {
        const ref = M.lpPoolOf({ c: l.currency, i: l.account })!;
        let st: any = await M.poolState(ref).catch(() => null);
        if (st && !(st.lp > 0)) {
          const sup = await M.supplyOf({ c: l.currency, i: l.account }).catch(() => null);
          if (sup && sup > 0) st = { ...st, lp: sup };
        }
        return { l, ref, st };
      })
    );
    if (!PA.data) { PA.data = { t: t1, reg: new Map(regList.map(x => [x.key, x])), lps, pools: [] }; renderAssets(); }
    const prefs = await M.poolRefs().catch(() => [] as M.PoolRef[]);
    // every pool's reserves (for the pool tabs) load alongside pass 2
    const poolsP = Pool_all(prefs).then(pools => { PA.data = { ...PA.data, pools }; if ($('pa')) renderAssets(); });
    // pass 2: supply, market cap and the 1h/24h/7d history, filled in behind it
    // 24h change, supply and market cap: one light reading per token (saved values show first), repainted as they arrive
    let rp: any = null;
    const repaint = () => { if (rp || !$('pa')) return; rp = setTimeout(() => { rp = null; if ($('pa')) { PA.data = { ...PA.data, t: t1 }; renderAssets(); } }, 250); };
    await M.lightExtras(t1, repaint).catch(() => {});
    if (!$('pa')) return;
    PA.data = { ...PA.data, t: t1, reg: new Map(regList.map(x => [x.key, x])), lps };
    renderAssets();
    await poolsP;
  } catch (e: any) {
    setHtml('pa', wait('Could not read the node: ' + esc(e?.message || e)));
  } finally {
    paBusy = false;
  }
}
const MVK = () => 'starsky.mv.' + String(ctx.account() || '') + '.' + ctx.netKey();
const mvLoad = (): any => { try { return JSON.parse(localStorage.getItem(MVK()) || '{}') || {}; } catch { return {}; } };
const mvSave = () => { try { localStorage.setItem(MVK(), JSON.stringify({ g: keep.mvg, l: keep.mvl, v: keep.vol })); } catch { /* storage full or blocked */ } };
export function moversShell() {
  const c = mvLoad(), wait = '<div class="k">Loading 24h movers…</div><div class="mut" style="font-size:.8rem;padding:.6rem 0">Showing the last reading as soon as the node answers.</div>';
  if (!keep.mvg && c.g) keep.mvg = c.g; if (!keep.mvl && c.l) keep.mvl = c.l; if (!keep.vol && c.v) keep.vol = c.v;
  return `<div class="card c3 hc" id="mv_g">${keep.mvg || wait}</div><div class="card c3 hc" id="mv_l">${keep.mvl || wait}</div>`;
}
export function heroShell() {
  return `<div id="hero_x" style="margin-top:.8rem;position:relative;z-index:1">${keep.hero || ''}</div>`;
}
function heroPaint(rows: any[], t: any) {
  const el = $('hero_x');
  if (!el) return;
  const un: number | null = t.now.usdPerNative;
  const nat = ctx.native();
  const w24 = (t.ws || []).find((z: any) => z.w && z.w.k === '24h');
  const then = w24 ? w24.snap : null;
  const unThen: number | null = then && then.usdPerNative != null ? then.usdPerNative : un;
  const hold = rows.filter((x: any) => x.bal > 0 && x.r.nativePx != null || (isNative(x.r.a) && x.bal > 0));
  let nowL = 0, thenL = 0, nowU = 0, thenU = 0, cnt = 0;
  const chips = hold.map((x: any) => {
    const k = x.r.key, pN = isNative(x.r.a) ? 1 : x.r.nativePx, p0 = isNative(x.r.a) ? 1 : then ? then.px.get(k) ?? null : null;
    const vL = x.bal * pN, vU = un != null ? vL * un : null;
    const l0 = p0 != null ? x.bal * p0 : null, u0 = l0 != null && unThen != null ? l0 * unThen : null;
    if (l0 != null) { nowL += vL; thenL += l0; cnt++; }
    if (vU != null && u0 != null) { nowU += vU; thenU += u0; }
    return { x, vL, vU, dL: l0 != null ? vL - l0 : null, dU: vU != null && u0 != null ? vU - u0 : null, pc: x.r.chg['24h'] };
  });
  const sg = (v: number | null, f: (n: number) => string) => (v == null ? '–' : (v >= 0 ? '+' : '−') + f(Math.abs(v)));
  const col = (v: number | null) => (v == null ? '#cfc6f0' : v >= 0.0000001 ? '#3dffa0' : v <= -0.0000001 ? '#ff6b6b' : '#cfc6f0');
  const dL = cnt ? nowL - thenL : null, dU = cnt && un != null ? nowU - thenU : null;
  const pL = cnt && thenL > 0 ? (dL! / thenL) * 100 : null, pU = cnt && thenU > 0 ? (dU! / thenU) * 100 : null;
  const tile = (lab: string, big: string, sub: string, c: string) => `<div style="flex:1;min-width:9rem;padding:.45rem .65rem;border-radius:12px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.12);backdrop-filter:blur(6px)"><div style="font-size:.66rem;letter-spacing:.08em;text-transform:uppercase;color:#d9ccff">${lab}</div><div style="font-size:clamp(.95rem,1.8vw,1.15rem);font-weight:800;color:${c};margin:.1rem 0">${big}</div><div style="font-size:.74rem;color:#cfc6f0">${sub}</div></div>`;
  const totL = chips.reduce((s: number, z: any) => s + z.vL, 0), totU = un != null ? totL * un : null;
  const movers = chips.filter((z: any) => !isNative(z.x.r.a) && z.pc != null && isFinite(z.pc)).map((z: any) => ({ n: M.labelOf(z.x.r.a), pc: z.pc as number, k: z.x.r.key as string, px: z.x.r.nativePx as number | null, bal: z.x.bal as number, vU: z.vU as number | null, vL: z.vL as number }));
  const gain = movers.filter(m => m.pc > 0).sort((a, b) => b.pc - a.pc).slice(0, 5), lose = movers.filter(m => m.pc < 0).sort((a, b) => a.pc - b.pc).slice(0, 5);
  const NK = akey(NATIVE as any);
  const mv = (t2: string, list: any[], c: string) => `<div class="row" style="justify-content:space-between;align-items:center;gap:.4rem"><div class="k">${t2}</div><span class="row" style="gap:.3rem"><button class="sm ghost" style="padding:.15rem .5rem;font-size:.7rem" title="Share the top 5 as a picture" onclick="window.mk.share('${c === '#3dffa0' ? 'gainers' : 'losers'}')">Share</button><button class="sm ghost" style="padding:.15rem .5rem;font-size:.7rem" title="Share the top 10 by 24h volume" onclick="window.mk.share('volume')">Top 10 vol</button></span></div><div style="overflow-x:auto"><table class="dxt"><thead><tr><th>Token</th><th class="r">Price</th><th class="r">24h</th></tr></thead><tbody>${list.length ? list.map(m => `<tr style="cursor:pointer" title="Open ${esc(m.n)} / ${esc(nat)} on the DEX · you hold ${fmt(m.bal, 2)} (${m.vU != null ? usd(m.vU) : fmt(m.vL, 2) + ' ' + esc(nat)})" onclick="window.mk.trade('${esc(m.k)}','${esc(NK)}')"><td>${esc(m.n)}</td><td class="r">${m.px == null ? '–' : un != null ? usd(m.px * un) : fmt(m.px, 6) + ' ' + esc(nat)}</td><td class="r" style="color:${c};font-weight:700">${m.pc > 0 ? '+' : '−'}${Math.abs(m.pc).toFixed(2)}%</td></tr>`).join('') : '<tr><td colspan="3" class="mut">None in the last 24h.</td></tr>'}</tbody></table></div>`;
  const html = `<div style="display:flex;gap:.6rem;flex-wrap:wrap">
    ${tile('Portfolio value', totU != null ? usd(totU) : '–', fmt(totL, 2) + ' ' + esc(nat), '#fff')}
    ${tile('Day P&L · ' + esc(nat), sg(dL, n => fmt(n, 2)) + ' ' + esc(nat), pL == null ? 'since 24h ago' : sg(pL, n => n.toFixed(2)) + '% vs 24h ago' + (dL != null && un != null ? ' · ≈ ' + sg(dL * un, n => usd(n)) : ''), col(dL))}
    ${tile('Day P&L · USD', dU == null ? '–' : sg(dU, n => usd(n)), pU == null ? 'since 24h ago' : sg(pU, n => n.toFixed(2)) + '% vs 24h ago', col(dU))}
    <div id="hero_vol" style="display:contents">${keep.vol || tile('Daily wallet vol', '…', 'transactions in + out, 24h', '#fff')}</div>
  </div>
`;
  el.innerHTML = html;
  keep.hero = html;
  keep.mvg = mv('Top 5 Gainers · 24h %', gain, '#3dffa0'); keep.mvl = mv('Top 5 Losers · 24h %', lose, '#ff6b6b');
  { const g = $('mv_g'), l = $('mv_l'); if (g) g.innerHTML = keep.mvg; if (l) l.innerHTML = keep.mvl; mvSave(); }
  void volPaint(t, tile);
}
let volBusy = false;
async function volPaint(t: any, tile: any) {
  const me = ctx.account(); if (!me || volBusy) return; volBusy = true;
  try {
    const r = (await ctx.req('account_tx', { account: me, limit: 200, ledger_index_min: -1, ledger_index_max: -1 })).transactions || [];
    const since = Date.now() - 864e5; let vol = 0, n = 0;
    const un: number | null = t.now.usdPerNative;
    const px = (c: string, i: string) => t.now.px.get(c + ':' + i) ?? t.now.px.get(akey({ c, i } as any));
    for (const x of r) {
      const tx = x.tx_json || x.tx; if (!tx) continue;
      const when = typeof tx.date === 'number' ? (tx.date + 946684800) * 1000 : Date.parse(x.close_time_iso || '') || 0;
      if (when < since) continue;
      const meta = x.meta || x.metaData; if (!meta || meta.TransactionResult !== 'tesSUCCESS') continue;
      let v = 0;
      for (const an of meta.AffectedNodes || []) {
        const nd = an.ModifiedNode; if (!nd) continue;
        const f = nd.FinalFields, pf = nd.PreviousFields; if (!f || !pf || pf.Balance == null) continue;
        if (nd.LedgerEntryType === 'AccountRoot' && f.Account === me) { const d = Math.abs(Number(f.Balance) - Number(pf.Balance)) / 1e6; if (d > 0.0000011 && !(tx.Account === me && Math.abs(d - Number(tx.Fee || 0) / 1e6) < 1e-9)) v += d; }
        else if (nd.LedgerEntryType === 'RippleState' && f.Balance && typeof f.Balance === 'object' && (f.HighLimit?.issuer === me || f.LowLimit?.issuer === me)) { const iss = f.HighLimit?.issuer === me ? f.LowLimit?.issuer : f.HighLimit?.issuer; const p = px(f.Balance.currency, iss); if (p != null) v += Math.abs(Number(f.Balance.value) - Number(pf.Balance.value)) * p; }
      }
      if (v > 0) { vol += v; n++; }
    }
    const h = tile('Daily wallet vol', un != null ? usd(vol * un) : fmt(vol, 2) + ' ' + esc(ctx.native()), n + ' transaction' + (n === 1 ? '' : 's') + ' · in + out, 24h', '#fff');
    keep.vol = h; mvSave(); const el = $('hero_vol'); if (el) el.innerHTML = h;
  } catch {} finally { volBusy = false; }
}
// Pool-share (LP) tokens whose pool the page did not recognise show up as a string of hex. Ask the ledger which pool they belong to and name them.
const LPN = new Map<string, string>(), LPQ = new Set<string>();
const LPRE = /^03[0-9A-F]{38}$/i;
function lpResolve(keys: { key: string; c: string; i: string }[]) {
  for (const k of keys) {
    if (LPN.has(k.key) || LPQ.has(k.key) || !LPRE.test(k.c)) continue; LPQ.add(k.key);
    void (async () => {
      const nm1 = (x: any) => (typeof x === 'string' ? ctx.native() : hexName(x.currency));
      try { const r: any = await ctx.req('amm_info', { amm_account: k.i, ledger_index: 'validated' }); const a = r.amm; LPN.set(k.key, a ? `LP: ${nm1(a.amount)} / ${nm1(a.amount2)}` : 'LP token (pool not found)'); }
      catch { LPN.set(k.key, 'LP token (pool closed)'); }
      if ($('pa')) renderAssets();
    })();
  }
}
function renderAssets() {
  const D = PA.data;
  if (!D || !$('pa')) return;
  const t: { rows: M.TokenRow[]; now: M.Snap } = D.t;
  const reg: Map<string, TK.TokenMeta> = D.reg;
  const nat = ctx.native();
  lpResolve(t.rows.filter(r => !isNative(r.a)).map(r => ({ key: r.key, c: r.a.c, i: r.a.i })));
  const rows = t.rows.filter(r => isNative(r.a) || (!M.lpPoolOf({ c: r.a.c, i: r.a.i }) && !M.isOldUsd(r.a))).map(r0 => {
    const r = LPN.has(r0.key) ? { ...r0, name: LPN.get(r0.key)! } : r0;
    const l = isNative(r.a) ? null : lineOf(r.a);
    const bal = isNative(r.a) ? (MK.bal ? MK.bal.native : 0) : l ? Number(l.balance) : 0;
    return { r, l, bal, cat: catOf(r, reg) };
  });
  {   // spam: unsolicited tokens that copy a real name, carry a link, or have no market
    const gen = new Map<string, string>(); let best = new Map<string, number>();
    for (const x of rows as any[]) { const liq = x.r.tvlUsd ?? x.r.tvlNative ?? 0; if (!isNative(x.r.a) && liq > 0 && liq >= (best.get(SP.norm(x.r.name)) ?? 0)) { best.set(SP.norm(x.r.name), liq); gen.set(SP.norm(x.r.name), x.r.key); } }
    for (const x of rows as any[]) { if (isNative(x.r.a)) continue; if (reg.has(x.r.key) && !gen.has(SP.norm(x.r.name))) gen.set(SP.norm(x.r.name), x.r.key); }
    const hid = SP.hidden(ctx.account() || '');
    for (const x of rows as any[]) { x.sp = isNative(x.r.a) || CAT.labelOf(x.r.name) && gen.get(SP.norm(x.r.name)) === x.r.key ? null : SP.scoreToken({ name: x.r.name, key: x.r.key, balance: x.bal, hasLiquidity: (x.r.tvlUsd ?? x.r.tvlNative ?? 0) > 0, registered: reg.has(x.r.key), genuineKeys: gen }); x.hid = hid.has(x.r.key); }
  }
  rows.sort((x, y) => x.cat.localeCompare(y.cat) || (y.r.mcapUsd ?? y.r.mcapNative ?? -1) - (x.r.mcapUsd ?? x.r.mcapNative ?? -1));
  heroPaint(rows, t);
  // registered tokens that have no pool and no trust line yet still belong here
  const px = t.now.usdPerNative;
  let total = 0;
  for (const x of rows) if (x.r.nativePx != null) total += x.bal * x.r.nativePx;
  PA.spm = new Map((rows as any[]).map(x => [x.r.key, x.sp]));
  const spamN = (rows as any[]).filter(x => x.hid || (x.sp && x.sp.spam && x.bal > 0)).length;
  const show = (rows as any[]).filter(x => PA.showSpam || !(x.hid || (x.sp && x.sp.spam && x.bal > 0))).filter(x => PA.tab === 'all' || (PA.tab === 'dollar' && (x.cat[0] === '2' || x.cat[0] === '1')) || (PA.tab === 'bridged' && x.cat[0] === '3') || (PA.tab === 'others' && x.cat[0] === '4') || (PA.tab === 'currencies' && x.cat[0] === '5') || (PA.tab === 'metals' && x.cat[0] === '6') || (PA.tab === 'fav' && isFav('t:' + x.r.key)));

  const nmA = (x: Asset) => M.labelOf(x);
  const poolRow = ({ ref, st }: any) => {
    const pa = t.now.px.get(akey(ref.a)), pb = t.now.px.get(akey(ref.b)), un = t.now.usdPerNative;
    const vN = st && pa != null && pb != null ? st.ra * pa + st.rb * pb : st && pa != null ? st.ra * pa * 2 : st && pb != null ? st.rb * pb * 2 : null;
    const vU = vN != null && un != null ? vN * un : null;
    const mine = (D.lps || []).find((z: any) => z.ref.account === ref.account);
    const sh = mine && st && st.lp > 0 ? Math.min(1, Number(mine.l.balance) / st.lp) : 0;
    return { ref, st, vU, vN, price: st ? M.poolPrice(st, ref.a) : null, mine, sh, name: nmA(ref.a) + ' / ' + nmA(ref.b), k: 'p:' + ref.account };
  };
  const poolTable = (list: any[], paged = false) => {
    const get = (x: any) => ({ pair: x.name, tvl: x.vU ?? x.vN, ra: x.st ? x.st.ra : null, rb: x.st ? x.st.rb : null, price: x.price, fee: x.ref.fee, lp: x.st ? x.st.lp : null, mine: x.sh }[PA.sort.c as string]);
    const rows2all = srt(list, get, (x: any) => isFav(x.k));
    const pgs = Math.max(1, Math.ceil(rows2all.length / PA.size));
    if (PA.page >= pgs) PA.page = pgs - 1;
    const rows2 = paged ? rows2all.slice(PA.page * PA.size, (PA.page + 1) * PA.size) : rows2all;
    const b = rows2
      .map(
        (x: any) =>
          `<tr ondblclick="window.pa.open('pools')" title="Double-click to open the pool"><td><div class="coin">${star(x.k)}<i>LP</i><div><b>${esc(x.name)}</b><div class="mut mono" style="font-size:.7rem">pool ${esc(short(ctx.show(x.ref.account), 8, 5))} · fee ${x.ref.fee}%</div></div></div></td><td class="r mono">${x.st ? fmt(x.st.ra, 4) : '–'} <small class="mut">${esc(nmA(x.ref.a))}</small><br>${x.st ? fmt(x.st.rb, 4) : '–'} <small class="mut">${esc(nmA(x.ref.b))}</small></td><td class="r mono">${x.price != null ? fmt(x.price, 6) : '–'}<div class="mut" style="font-size:.7rem">${esc(nmA(x.ref.b))} per ${esc(nmA(x.ref.a))}</div></td><td class="r">${x.vU != null ? usd(x.vU) : x.vN != null ? fmt(x.vN, 2) + ' ' + esc(nat) : '–'}</td><td class="r mono">${x.st && x.st.lp ? fmt(x.st.lp, 2) : '–'}</td><td class="r">${x.mine ? (x.sh * 100).toFixed(x.sh < 0.0001 ? 6 : 2) + '%<div class="mut" style="font-size:.7rem">' + fmt(Number(x.mine.l.balance), 4) + ' LP</div>' : '<span class="mut">–</span>'}</td><td class="r"><button class="sm" onclick="window.pa.open('pools')">Open</button></td></tr>`
      )
      .join('');
    return `<table class="dxt"><thead><tr>${sth('Pool (pair)', 'pair', '')}${sth('Reserves', 'ra')}${sth('Price', 'price')}${sth('Pool value', 'tvl')}${sth('LP supply', 'lp')}${sth('Your share', 'mine')}<th></th></tr></thead><tbody>${b || '<tr><td colspan="7" class="mut" style="padding:1rem">No pools.</td></tr>'}</tbody></table>` + (paged && rows2all.length > 10 ? `<div class="row" style="gap:.45rem;align-items:center;justify-content:flex-end;flex-wrap:wrap;margin:.5rem 0"><span class="mut" style="font-size:.78rem">${PA.page * PA.size + 1}–${Math.min(rows2all.length, (PA.page + 1) * PA.size)} of ${rows2all.length}</span><button class="sm" ${PA.page <= 0 ? 'disabled' : ''} onclick="window.pa.page(${PA.page - 1})">‹ Prev</button><span class="mut" style="font-size:.78rem">Page ${PA.page + 1} / ${pgs}</span><button class="sm" ${PA.page >= pgs - 1 ? 'disabled' : ''} onclick="window.pa.page(${PA.page + 1})">Next ›</button><select onchange="window.pa.psize(this.value)">${[10, 25, 50, 100].map(n => `<option value="${n}" ${n === PA.size ? 'selected' : ''}>${n} / page</option>`).join('')}</select></div>` : '');
  };
  if (PA.tab === 'pools') {
    const list = (D.pools || []).map(poolRow);
    setPa(poolTable(list, true) + `<div class="mut" style="font-size:.74rem;margin-top:.4rem">${list.length} AMM pools on the ${esc(nat)} network. Click a header to sort, the star to favorite, double-click a row to open it.</div>`);
    keep.pa = ($('pa') as HTMLElement).innerHTML;
    return;
  }
  if (PA.tab === 'lp') {
    const nm = (x: Asset) => M.labelOf(x);
    const lp: any[] = (D.lps || []).filter((x: any) => !M.isOldUsd(x.ref.a) && !M.isOldUsd(x.ref.b));
    let tot = 0;
    const lpv = lp.map((z: any) => {
      const bal = Number(z.l.balance), sh = z.st && z.st.lp > 0 ? Math.min(1, bal / z.st.lp) : 0;
      return { ...z, bal, sh, name: nm(z.ref.a) + ' / ' + nm(z.ref.b) };
    });
    const lpSorted = srt(lpv, (x: any) => ({ pair: x.name, bal: x.bal, sh: x.sh, val: x.st ? x.sh * (x.st.ra + x.st.rb) : null }[PA.sort.c as string]), (x: any) => isFav('p:' + x.ref.account));
    const body = lpSorted
      .map(({ l, ref, st }: any) => {
        const bal = Number(l.balance), share = st && st.lp > 0 ? Math.min(1, bal / st.lp) : 0, qa = st ? st.ra * share : 0, qb = st ? st.rb * share : 0;
        const pa = t.now.px.get(akey(ref.a)), pb = t.now.px.get(akey(ref.b));
        const vN = pa != null && pb != null ? qa * pa + qb * pb : pa != null ? qa * pa * 2 : pb != null ? qb * pb * 2 : null;
        const vU = vN != null ? (t.now.usdPerNative != null ? vN * t.now.usdPerNative : null) : null;
        if (vU != null) tot += vU;
        return `<tr ondblclick="window.pa.open('pools')" title="Double-click to open the pool"><td><div class="coin">${star('p:' + ref.account)}<i>LP</i><div><b>${esc(nm(ref.a))} / ${esc(nm(ref.b))}</b><div class="mut mono" style="font-size:.7rem">LP token · pool ${esc(short(ctx.show(ref.account), 8, 5))} · fee ${ref.fee}%</div></div></div></td><td class="r mono">${fmt(bal, 6)}</td><td class="r">${(share * 100).toFixed(share < 0.0001 ? 6 : share < 0.01 ? 4 : 2)}%</td><td class="r mono">${fmt(qa, 4)} <small class="mut">${esc(nm(ref.a))}</small><br>${fmt(qb, 4)} <small class="mut">${esc(nm(ref.b))}</small></td><td class="r">${vU != null ? usd(vU) : vN != null ? fmt(vN, 2) + ' ' + esc(ctx.native()) : '–'}</td><td class="r"><button class="sm" onclick="window.goTab('pools')">Manage</button></td></tr>`;
      })
      .join('');
    setPa(`<table class="dxt"><thead><tr>${sth('Pool (pair)', 'pair', '')}${sth('LP balance', 'bal')}${sth('Pool share', 'sh')}<th class="r">Your amounts in the pool</th>${sth('Value', 'val')}<th></th></tr></thead><tbody>${body || '<tr><td colspan="6" class="mut" style="padding:1rem">This wallet holds no LP tokens.</td></tr>'}</tbody></table><div class="mut" style="font-size:.74rem;margin-top:.4rem">LP tokens are your share of a liquidity pool. Amounts are what you would get back by withdrawing everything now. Total LP value: <b>${usd(tot)}</b>.</div>`);
    keep.pa = ($('pa') as HTMLElement).innerHTML;
    return;
  }
  const others = PA.tab === 'others';
  let last = '';
  const acc: Record<string, (x: any) => any> = {
    name: x => x.r.name,
    price: x => (x.r.usdPx != null ? x.r.usdPx : x.r.nativePx),
    chg: x => x.r.chg['24h'],
    bal: x => x.bal,
    value: x => (x.r.nativePx != null ? x.bal * x.r.nativePx : null),
    supply: x => x.r.supply,
    mcap: x => x.r.mcapUsd ?? x.r.mcapNative,
    liq: x => x.r.tvlUsd ?? x.r.tvlNative,
  };
  const heldFirst = (l: any[]) => {
    const h = l.filter(x => x.bal > 0).sort((p, q) => (acc.value(q) ?? 0) - (acc.value(p) ?? 0) || q.bal - p.bal);
    return [...h, ...l.filter(x => !(x.bal > 0))];
  };
  const showS = PA.sort.c ? srt(show, acc[PA.sort.c] || (() => null), (x: any) => isFav('t:' + x.r.key)) : heldFirst(PA.tab !== 'all' ? srt(show, () => null, (x: any) => isFav('t:' + x.r.key)) : show);
  let heldHead = true, restHead = true;
  const body = showS
    .map(({ r, l, bal, cat }) => {
      let head = '';
      if (!PA.sort.c) {
        if (bal > 0) { if (heldHead) { heldHead = false; head = `<tr class="cathead"><td colspan="9">Your balances</td></tr>`; } }
        else if (PA.tab === 'all' && (cat !== last || restHead)) { head = `<tr class="cathead"><td colspan="9">${esc(cat.slice(2))}${restHead && !heldHead ? ' · no balance' : ''}</td></tr>`; restHead = false; }
        if (!(bal > 0)) last = cat;
      }
      const meta = reg.get(r.key);
      const val = r.nativePx != null ? bal * r.nativePx : null;
      const act = isNative(r.a)
        ? '<button class="sm pri acc" onclick="window.goTab(\'send\')">Send</button> <button class="sm" title="Share a picture of this token" onclick="window.pf.shareAny(\'native\')">Share</button>'
        : `${l ? '<span class="tag ok" title="Trust line is set">trusted</span>' : `<button class="sm pri" onclick="window.mk.trust('${esc(r.key)}',this);setTimeout(window.pa.reload,2500)">Trust</button>`} <button class="sm" onclick="window.pa.trade('${esc(r.key)}')">Trade</button> <button class="sm" onclick="window.pa.swap('${esc(r.key)}')">Swap</button> <button class="sm" title="Share a picture of this token" onclick="window.pf.shareAny('${esc(r.key)}')">Share</button>${others ? ` <button class="sm" onclick="window.tk.openPool('${esc(r.key)}')">Pool</button>` : ''}${!isNative(r.a) ? ` <button class="sm" title="Remove from my list" onclick="window.pa.removeTok('${esc(r.key)}')">✕</button>` : ''}`;
      const sub = isNative(r.a) ? 'native coin' : meta ? `by ${esc(short(ctx.show(meta.creator), 6, 4))}${meta.ms ? ' · ' + ago(Date.now() - meta.ms) : ''}` : esc(short(ctx.show(r.issuer), 8, 5));
      return `${head}<tr ondblclick="window.pa.open('trade','${esc(r.key)}')" title="Double-click to open"><td><div class="coin">${star('t:' + r.key)}${coinIcon(r.key, r.name)}<div><b>${esc(r.name)}</b>${meta && (meta as any).st ? '<span class="tag" style="margin-left:.4rem;background:#34d39930;color:#34d399" title="A stablecoin backed by a vault">STABLE</span>' : ''}${meta && (meta as any).ix ? '<span class="tag" style="margin-left:.4rem;background:#2f7bff30;color:#7fb0ff" title="Backed by a basket of ' + (meta as any).ix.c.length + ' assets">INDEX</span>' : ''}${spamTag(spRow(r.key), r.key)}${CAT.labelOf(r.name) ? `<span class="tag" style="margin-left:.4rem">${esc(CAT.labelOf(r.name))}</span>` : ''}<div class="mut mono" style="font-size:.7rem">${sub}</div>${others && meta && (meta.desc || meta.site) ? `<div class="mut" style="font-size:.72rem;max-width:18rem;white-space:normal">${esc(meta.desc)} ${meta.site ? `<a href="${esc(meta.site)}" target="_blank" rel="noopener noreferrer">site</a>` : ''}</div>` : ''}</div></div></td><td class="r">${r.usdPx != null ? usd(r.usdPx) : r.nativePx != null ? fmt(r.nativePx) + ' ' + esc(nat) : '<span class="mut">no pool</span>'}</td><td class="r">${pctHtml(r.chg['24h'])}${r.partial['24h'] ? '<small class="mut" title="Since listing">*</small>' : ''}</td><td class="r">${l || isNative(r.a) ? fmt(bal) : '<span class="mut">–</span>'}</td><td class="r">${val != null && (l || isNative(r.a)) ? (px != null ? usd(val * px) : fmt(val) + ' ' + esc(nat)) : '<span class="mut">–</span>'}</td><td class="r">${r.supply != null ? fmt(r.supply) : '–'}</td><td class="r">${r.mcapUsd != null ? usd(r.mcapUsd) : r.mcapNative != null ? fmt(r.mcapNative) + ' ' + esc(nat) : '–'}</td><td class="r">${r.tvlUsd != null ? usd(r.tvlUsd) : r.tvlNative ? fmt(r.tvlNative) : '–'}<div class="mut" style="font-size:.7rem">${r.pools} pool${r.pools === 1 ? '' : 's'}</div></td><td class="r" style="white-space:nowrap">${act}</td></tr>`;
    })
    .join('');
  if (viewNow() === 'grid') {
    const cards = showS.map(({ r, l, bal }: any) => {
      const meta = reg.get(r.key), ch = r.chg['24h'], up = ch == null || ch >= 0, val = r.nativePx != null ? bal * r.nativePx : null;
      const sub = isNative(r.a) ? 'native coin' : meta ? `by ${esc(short(ctx.show(meta.creator), 6, 4))}${meta.ms ? ' · ' + ago(Date.now() - meta.ms) : ''}` : esc(short(ctx.show(r.issuer), 8, 5));
      const price = r.usdPx != null ? usd(r.usdPx) : r.nativePx != null ? fmt(r.nativePx) + ' ' + esc(nat) : '–';
      const money = (v: number | null | undefined, usdOk: boolean) => (v == null ? '–' : usdOk ? usd(v) : fmt(v) + ' ' + esc(nat));
      const hasUsd = r.usdPx != null;
      const act = isNative(r.a)
        ? '<button class="sm pri acc" onclick="window.goTab(\'send\')">Send</button> <button class="sm" title="Share a picture of this token" onclick="window.pf.shareAny(\'native\')">Share</button>'
        : `${l ? '<span class="tag ok" title="Trust line is set">trusted</span>' : `<button class="sm pri" onclick="window.mk.trust('${esc(r.key)}',this);setTimeout(window.pa.reload,2500)">Trust</button>`} <button class="sm" onclick="window.pa.trade('${esc(r.key)}')">Trade</button> <button class="sm" onclick="window.pa.swap('${esc(r.key)}')">Swap</button> <button class="sm" title="Share a picture of this token" onclick="window.pf.shareAny('${esc(r.key)}')">Share</button>${!isNative(r.a) ? ` <button class="sm" title="Remove from my list" onclick="window.pa.removeTok('${esc(r.key)}')">✕</button>` : ''}`;
      const st = (k: string, v: string) => `<div class="pgs"><span>${k}</span><b>${v}</b></div>`;
      return `<div class="pgc ${bal > 0 ? 'held' : ''} ${up ? 'up' : 'dn'}" data-k="${esc(r.key)}" data-up="${up ? 1 : 0}" ondblclick="window.pa.open('trade','${esc(r.key)}')">
        <div class="pgh"><div class="coin">${star('t:' + r.key)}${coinIcon(r.key, r.name)}<div><b>${esc(r.name)}</b>${meta && (meta as any).st ? '<span class="tag" style="margin-left:.4rem;background:#34d39930;color:#34d399">STABLE</span>' : ''}<div class="mut mono" style="font-size:.7rem">${sub}</div></div></div><span class="pgp ${up ? 'up' : 'dn'}">${ch == null ? '–' : (ch >= 0 ? '▲ ' : '▼ ') + Math.abs(ch).toFixed(2) + '%'}</span></div>
        <div class="pgpx">${price}<small>24h</small></div>
        <div class="pgm"><div class="pgmn">reading 24h chart…</div></div>
        <div class="pgg">${st('Balance', bal > 0 ? fmt(bal) : '–')}${st('Value', val != null && bal > 0 ? money(px != null ? val * px : val, px != null) : '–')}${st('Market cap', money(r.mcapUsd ?? r.mcapNative, r.mcapUsd != null))}${st('Supply', r.supply != null ? fmt(r.supply, 0) : '–')}${st('Liquidity', money(r.tvlUsd ?? r.tvlNative, r.tvlUsd != null))}${st('Pools', String(r.pools ?? '–'))}${st('7d', pctHtml(r.chg['7d']))}${st('1h', pctHtml(r.chg['1h']))}</div>
        <div class="pgf">${act}</div></div>`;
    }).join('');
    setPa(`${spamN ? `<div class="mut" style="font-size:.8rem;margin-bottom:.4rem">${PA.showSpam ? 'Showing' : 'Hiding'} ${spamN} spam or hidden token${spamN === 1 ? '' : 's'}. <a style="cursor:pointer" onclick="window.pa.spamToggle()">${PA.showSpam ? 'Hide them' : 'Show them'}</a></div>` : ''}<div class="pggrid">${cards || '<div class="mut" style="padding:1rem">Nothing here yet.</div>'}</div><div class="mut" style="font-size:.74rem;margin-top:.5rem">24h charts come from each token\u2019s own pool swaps. Wallet total: <b>${px != null ? usd(total * px) : fmt(total) + ' ' + esc(nat)}</b>. Double-click a card to trade.</div>`);
    void fillMinis();
    keep.pa = ($('pa') as HTMLElement).innerHTML;
    return;
  }
  setPa(`${spamN ? `<div class="mut" style="font-size:.8rem;margin-bottom:.4rem">${PA.showSpam ? 'Showing' : 'Hiding'} ${spamN} spam or hidden token${spamN === 1 ? '' : 's'}. <a style="cursor:pointer" onclick="window.pa.spamToggle()">${PA.showSpam ? 'Hide them' : 'Show them'}</a></div>` : ''}<table class="dxt tok9"><thead><tr>${sth('Asset', 'name', '')}${sth('Price', 'price')}${sth('24h', 'chg')}${sth('Balance', 'bal')}${sth('Value', 'value')}${sth('Supply', 'supply')}${sth('Market cap', 'mcap')}${sth('Liquidity', 'liq')}<th></th></tr></thead><tbody>${body || `<tr><td colspan="9" class="mut" style="padding:1rem">${others ? 'No tokens have been created on this network yet. Use “Create token” to make the first one.' : 'Nothing here yet.'}</td></tr>`}</tbody></table><div class="mut" style="font-size:.74rem;margin-top:.5rem">Every token with a pool on this network, every token created here, and every trust line this wallet has. Categories go by symbol; created tokens are under Others. Wallet total: <b>${px != null ? usd(total * px) : fmt(total) + ' ' + esc(nat)}</b>. * = since the token first appeared in a pool.${TK.genesisAddr() ? '' : ' Created tokens are found through the genesis wallet: set it once in the token creator.'}</div>`);
  if (PA.tab === 'fav') {
    const fp = (D.pools || []).map(poolRow).filter((x: any) => isFav(x.k));
    const el = $('pa') as HTMLElement;
    el.insertAdjacentHTML('beforeend', `<div class="k" style="margin:.8rem 0 .3rem">Favorite pools</div>${fp.length ? poolTable(fp) : '<div class="mut">No favorite pools. Star pools on the All pools tab.</div>'}`);
  }
  keep.pa = ($('pa') as HTMLElement).innerHTML;
}
export const paApi = {
  view(v: string) {
    try { localStorage.setItem(PVK, v); } catch {}
    document.querySelectorAll('#pa_vw button').forEach((b, i) => b.classList.toggle('on', ['grid', 'list'][i] === v));
    renderAssets();
  },
  reload() {
    loadAssets();
  },
  tab(k: string) {
    PA.tab = k; PA.page = 0;
    document.querySelectorAll('#pa_tabs button').forEach((b, i) => b.classList.toggle('on', ['all', 'dollar', 'bridged', 'others', 'currencies', 'metals', 'lp', 'pools', 'fav'][i] === k));
    renderAssets();
  },
  fav(k: string) {
    FAV.has(k) ? FAV.delete(k) : FAV.add(k);
    try {
      localStorage.setItem(FAVK, JSON.stringify([...FAV]));
    } catch {}
    renderAssets();
  },
  removeTok(k: string) { if (!confirm('Hide this token everywhere in Starsky? It stays on the ledger (token records are permanent) but disappears from your lists. You can bring it back with "Showing hidden".')) return; SP.hide('*', k, true); ctx.toast('Removed from your list. Tap "Showing hidden" to bring it back.'); renderAssets(); },
  hideTok(k: string) { SP.hide(ctx.account() || '', k, !SP.hidden(ctx.account() || '').has(k)); renderAssets(); },
  page(n: number) { PA.page = Math.max(0, n); renderAssets(); },
  psize(v: string) { PA.size = Number(v) || 25; PA.page = 0; renderAssets(); },
  spamToggle() { PA.showSpam = !PA.showSpam; renderAssets(); },
  sort(c: string) {
    PA.sort = PA.sort.c === c ? (PA.sort.d < 0 ? { c, d: 1 } : { c: '', d: -1 }) : { c, d: c === 'name' || c === 'pair' ? 1 : -1 };
    renderAssets();
  },
  open(w: string, k?: string) {
    if (w === 'trade' && k) (window as any).pa.trade(k);
    else (window as any).goTab('pools');
  },
  swap(k: string) {
    const w = window as any, p = String(k).split('|'), a = PA.data && PA.data.t ? (PA.data.t as any[]).map((x: any) => x.r && x.r.a).find((x: any) => x && x.c === p[0] && (x.i || '') === (p[1] || '')) : null;
    import('./swap.ts').then(m => { m.wantTo(a || (p[0] && p[1] ? { c: p[0], i: p[1] } : null)); w.goTab('swap'); });
  },
  trade(k: string) {
    const w = window as any;
    w.dx.want(k);
    w.goTab('dex');
  },
};

// ---------- share cards ----------
const LINK = 'https://starsky-luma.org';
const usdOr = (v: number | null | undefined, now: M.Snap | null) => (v == null || !isFinite(v) ? '–' : now && now.usdPerNative != null ? usd(v * now.usdPerNative) : fmt(v) + ' ' + ctx.native());
const asOf = () => new Date().toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
function boardRows(): { rows: MC.BRow[]; now: M.Snap } | null {
  const c = (MK as any).card; if (!c) return null;
  const rows: MC.BRow[] = c.rows.map((x: any) => { const r = x.r as M.TokenRow; const hasUsd = r.usdPx != null; return { name: r.name, sub: isNative(r.a) ? 'native coin' : short(ctx.show(r.issuer), 8, 5), key: r.key, price: hasUsd ? usd(r.usdPx!) : r.nativePx != null ? fmt(r.nativePx) + ' ' + c.nat : '–', chg: r.chg['24h'] ?? null, chg7: r.chg['7d'] ?? null, vol: x.volN > 0 ? (c.now.usdPerNative != null ? usd(x.volN) : fmt(x.volN)) : '–', volN: x.volN, icon: '' }; });
  return { rows, now: c.now };
}
async function shareBoard(kind: string) {
  await ensureCards().catch(() => {});
  const b = boardRows(); if (!b) return (window as any).toast && (window as any).toast('Markets are still loading. Try again in a moment.');
  if (kind === 'daily') return shareDaily(b);
  const k = kind as MC.BKind, ok = b.rows.filter(r => r.chg != null && isFinite(r.chg as number) && r.price !== '–');
  let rows: MC.BRow[];
  if (k === 'gainers') rows = ok.filter(r => (r.chg as number) > 0).sort((a, z) => (z.chg as number) - (a.chg as number)).slice(0, 5);
  else if (k === 'losers') rows = ok.filter(r => (r.chg as number) < 0).sort((a, z) => (a.chg as number) - (z.chg as number)).slice(0, 5);
  else rows = b.rows.filter(r => r.volN > 0).sort((a, z) => z.volN - a.volN).slice(0, 10);
  if (!rows.length) return (window as any).toast && (window as any).toast(k === 'volume' ? 'No trading volume in the last 24 hours yet.' : 'No tokens have ' + (k === 'gainers' ? 'gained' : 'lost') + ' value in the last 24 hours yet.');
  const avg = ok.length && k !== 'volume' ? rows.reduce((s, r) => s + (r.chg as number), 0) / rows.length : null;
  const totV = b.rows.reduce((s, r) => s + r.volN, 0), best = rows[0];
  const tiles: [string, string][] = k === 'volume'
    ? [['TOP 10 VOLUME', usdOr(rows.reduce((s, r) => s + r.volN, 0) / (b.now.usdPerNative || 1), b.now)], ['BUSIEST TOKEN', best.name], ['ALL VOLUME 24H', usdOr(totV / (b.now.usdPerNative || 1), b.now)], ['TOKENS TRADED', String(b.rows.filter(r => r.volN > 0).length)]]
    : [['AVG MOVE', MC.pct(avg)], [k === 'gainers' ? 'BEST TOKEN' : 'WORST TOKEN', best.name], ['VOLUME 24H', usdOr(totV / (b.now.usdPerNative || 1), b.now)], ['TOKENS', String(b.rows.length)]];
  const name = ctx.native();
  const bl = (r: MC.BRow) => k === 'volume' ? `• ${r.name}  ${r.vol}  (${MC.pct(r.chg)})` : `• ${r.name}  ${MC.pct(r.chg)}  ·  ${r.price}`;
  const text = `${k === 'gainers' ? 'Top 5 gainers' : k === 'losers' ? 'Top 5 losers' : 'Top 10 by volume'} on Starsky, last 24h\n\n${rows.map(bl).join('\n')}\n\nTrade them on Starsky ${LINK}\n#LUMA #Starsky`;
  await SH.openShare(k === 'gainers' ? 'Top 5 gainers' : k === 'losers' ? 'Top 5 losers' : 'Top 10 by volume', () => MC.drawBoard(rows, { kind: k, tiles, asOf: asOf(), link: LINK, network: name + ' network' }), text, LINK, 'starsky-' + k + '.png');
}
async function sharePoolCard(acct: string) {
  await ensureCards().catch(() => {});
  const pc = (MK as any).pcard; if (!pc) return;
  const r = pc.rows.find((x: any) => x.p.account === acct); if (!r || !r.s) return (window as any).toast && (window as any).toast('This pool is still loading.');
  const { p, s, a, tvlN, now } = r, n: M.Snap = pc.now, A = M.labelOf(p.a), B = M.labelOf(p.b);
  const pxB = n.px.get(akey(p.b)), usdUnit = n.usdPerNative != null && pxB != null ? pxB * n.usdPerNative : null;
  const price = now != null ? (usdUnit != null ? usd(now * usdUnit) : fmt(now)) : '–';
  const d: MC.PoolCard = { a: A, b: B, fee: p.fee, price, priceUnit: `1 ${A} = ${now != null ? fmt(now) : '–'} ${B}`, chg24: r.ch && r.ch['24h'] ? r.ch['24h'].v : null, chg7: r.ch && r.ch['7d'] ? r.ch['7d'].v : null, tvl: usdOr(tvlN, n), vol: a ? usdOr(a.vol, n) : '–', swaps: a ? String(a.swaps) : '–', fees: a ? usdOr(a.fees, n) : '–', apr: a && a.apr != null ? a.apr.toFixed(1) + '%' : '–', lp: a && a.lp != null ? String(a.lp) : '–', resA: fmt(s.ra), resB: fmt(s.rb), keyA: akey(p.a), keyB: akey(p.b), iconA: '', iconB: '', link: LINK + '/#pool=' + acct, asOf: asOf(), network: ctx.native() + ' network' };
  SH.openShare(`${A}/${B} pool`, () => MC.drawPool(d), `${A}/${B} AMM pool on Starsky\n\n• Price: ${d.price}\n• Value in pool: ${d.tvl}\n• 24h volume: ${d.vol}\n• Fees 24h: ${d.fees}\n• APR estimate: ${d.apr}\n• LP holders: ${d.lp}\n\n#LUMA #Starsky`, d.link, `starsky-pool-${A}-${B}.png`.replace(/[^\w.-]/g, '_'));
}
async function shareDaily(b: { rows: MC.BRow[]; now: M.Snap }) {
  try { await (await import('./network.ts')).networkSample(); } catch {}
  const rows = b.rows, ok = rows.filter(r => r.chg != null && isFinite(r.chg as number) && r.price !== '–');
  const nat = rows.find(r => r.key === 'native'), N: any = (window as any).__nw || {};
  const led: any[] = N.led || [], R: any[] = N.rows || [];
  const okN = R.filter((x: any) => x.result === 'tesSUCCESS').length, types: Record<string, number> = {};
  for (const x of R) types[x.type] = (types[x.type] || 0) + 1;
  const pc = (MK as any).pcard, now = b.now, tot = (v: number | null | undefined) => usdOr(v, now);
  const pools: DC.PoolLine[] = pc ? pc.rows.filter((x: any) => x.s).map((x: any) => ({ name: M.labelOf(x.p.a) + ' / ' + M.labelOf(x.p.b), tvl: tot(x.tvlN), tvlN: x.tvlN || 0, vol: x.a ? tot(x.a.vol) : '–', volN: x.a && x.a.vol || 0, apr: x.a && x.a.apr != null ? x.a.apr.toFixed(1) + '%' : '–', chg: x.ch && x.ch['24h'] ? x.ch['24h'].v : null })).sort((a: any, z: any) => z.tvlN - a.tvlN).slice(0, 7) : [];
  const tvlSum = pc ? pc.rows.reduce((s: number, x: any) => s + (x.tvlN || 0), 0) : null, volSum = pc ? pc.rows.reduce((s: number, x: any) => s + ((x.a && x.a.vol) || 0), 0) : null, feeSum = pc ? pc.rows.reduce((s: number, x: any) => s + ((x.a && x.a.fees) || 0), 0) : null, swSum = pc ? pc.rows.reduce((s: number, x: any) => s + ((x.a && x.a.swaps) || 0), 0) : null;
  const span = led.length > 1 ? (led[led.length - 1].ms - led[0].ms) / 1000 : 0, tx = led.slice(1).reduce((s: number, l: any) => s + l.txs.length, 0);
  const d: DC.Daily = {
    date: new Date().toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }), network: ctx.native() + ' network', native: ctx.native(), link: LINK,
    price: nat ? nat.price : '–', chg24: nat ? nat.chg : null, chg7: nat ? nat.chg7 : null, tvl: tot(tvlSum), vol24: tot(volSum), swaps24: swSum != null ? String(swSum) : '–', fees24: tot(feeSum), poolsN: String(b.now.pools.length), tokensN: String(rows.length),
    ledger: led.length ? '#' + fmt(led[led.length - 1].seq, 0) : '–', closeSec: led.length > 1 ? (span / (led.length - 1)).toFixed(1) : '–', tps: span > 0 ? (tx / span).toFixed(2) : '', txSample: R.length ? String(R.length) : '–', okPct: R.length ? (okN / R.length) * 100 : null,
    burned24: N.burned != null ? fmt(N.burned, 4) + ' ' + ctx.native() : '–', ledgers24: N.ledgers24 || '–', types: Object.entries(types).sort((a, z) => z[1] - a[1]), perLedger: led.map((l: any) => l.txs.length), payN: N.payN != null ? String(N.payN) : '–', payVol: N.payVol != null ? fmt(N.payVol, 2) + ' ' + ctx.native() : '–', newAcc: N.newAcc != null ? String(N.newAcc) : '–', supply: '', tvlN: tvlSum || 0, volN: volSum || 0, extra: [['Successful payments', N.payN != null ? String(N.payN) : '–'], ['Payment value', N.payVol != null ? fmt(N.payVol, 4) + ' ' + ctx.native() : '–'], ['Failed transactions', R.length ? String(R.length - okN) + ' (' + (((R.length - okN) / R.length) * 100).toFixed(1) + '%)' : '–'], ['Average fee', R.length ? fmt(R.reduce((q: number, x: any) => q + (x.fee || 0), 0) / R.length, 6) + ' ' + ctx.native() : '–'], ['Busiest ledger', led.length ? Math.max(...led.map((l: any) => l.txs.length)) + ' txs' : '–']],
    breadth: { up: ok.filter(r => (r.chg as number) > 0.005).length, down: ok.filter(r => (r.chg as number) < -0.005).length, flat: ok.filter(r => Math.abs(r.chg as number) <= 0.005).length, tokens: rows.length, pools: b.now.pools.length },
    gainers: ok.filter(r => (r.chg as number) > 0).sort((a, z) => (z.chg as number) - (a.chg as number)).slice(0, 5), losers: ok.filter(r => (r.chg as number) < 0).sort((a, z) => (a.chg as number) - (z.chg as number)).slice(0, 5), volume: rows.filter(r => r.volN > 0).sort((a, z) => z.volN - a.volN).slice(0, 10), pools,
  };
  SH.openShare('Daily LUMA report', () => DC.drawDaily(d), `Daily ${ctx.native()} network report on Starsky\n\n• ${ctx.native()} price: ${d.price} (${MC.pct(d.chg24 ?? null)})\n• Value in pools: ${d.tvl}\n• 24h DEX volume: ${d.vol24}\n• Throughput: ${d.tps || '–'} tx/s\n• Success rate: ${d.okPct != null ? d.okPct.toFixed(1) + '%' : '–'}\n\n#LUMA #Starsky`, LINK, 'starsky-daily-report.png');
}

export function tokenCardFor(k: string, pos?: MC.TokenCard['pos']): MC.TokenCard | null {
  const c = (MK as any).card; if (!c) return null;
  const x = c.rows.find((q: any) => q.r.key === k); if (!x) return null;
  const r = x.r as M.TokenRow, n: M.Snap = c.now, nat = ctx.native(), un = n.usdPerNative;
  const inPool = (() => { let v = 0; for (const p of n.pools) { if (akey(p.a) === k) v += p.ra; else if (akey(p.b) === k) v += p.rb; } return v; })();
  const lines: any[] = []; let tot = 0;
  for (const p of n.pools) { const mine = akey(p.a) === k ? p.ra : akey(p.b) === k ? p.rb : 0; if (!mine) continue; tot += mine; lines.push({ name: M.labelOf(p.a) + ' / ' + M.labelOf(p.b), mine, tvlN: (n.px.get(akey(p.a)) ?? 0) * p.ra * 2 }); }
  const counter: { name: string; price: string }[] = [];
  for (const p of n.pools) { const isA = akey(p.a) === k, isB = akey(p.b) === k; if (!isA && !isB) continue; const o = isA ? p.b : p.a, pr = M.poolPrice(p, isA ? p.a : p.b); if (pr != null && isFinite(pr)) counter.push({ name: M.labelOf(o), price: fmt(pr, pr < 1 ? 6 : 4), w: isA ? p.ra : p.rb } as any); }
  counter.sort((a: any, z: any) => z.w - a.w);
  const tvlNum = r.tvlUsd != null ? r.tvlUsd : null;
  const poolLines = lines.sort((a, z) => z.mine - a.mine).map(l => ({ name: l.name, tvl: usdOr(l.tvlN, n), share: ((l.mine / (tot || 1)) * 100).toFixed(0) + '%', shareN: l.mine }));
  return { name: r.name, sub: isNative(r.a) ? 'Native coin of the network' : 'Issuer ' + short(ctx.show(r.issuer), 8, 5), key: k, icon: '', native: nat, price: r.usdPx != null ? usd(r.usdPx) : r.nativePx != null ? fmt(r.nativePx) + ' ' + nat : '–', priceNative: r.nativePx != null ? fmt(r.nativePx, 6) : '–', usdPerNative: un != null ? usd(un) : '–', chg: r.chg, supply: r.supply != null ? fmt(r.supply, 0) : '–', mcap: r.mcapUsd != null ? usd(r.mcapUsd) : r.mcapNative != null ? fmt(r.mcapNative, 0) + ' ' + nat : '–', tvl: r.tvlUsd != null ? usd(r.tvlUsd) : fmt(r.tvlNative, 0) + ' ' + nat, pooled: r.supply ? (() => { const f = (inPool / r.supply) * 100; return (f >= 10 ? f.toFixed(0) : f >= 0.1 ? f.toFixed(1) : f >= 0.001 ? f.toFixed(3) : f.toFixed(5)) + '%'; })() : '–', swaps: String(x.swaps ?? '–'), fees: x.feesN != null ? (un != null ? usd(x.feesN) : fmt(x.feesN, 2)) : '–', turnover: tvlNum ? ((x.volN / tvlNum) * 100).toFixed(1) + '%' : '–', counter: counter.slice(0, 4), vol: x.volN > 0 ? (un != null ? usd(x.volN) : fmt(x.volN, 0)) : '–', pools: String(r.pools), poolLines, pos, link: LINK + '/#token=' + encodeURIComponent(k), asOf: asOf(), network: nat + ' network', isNative: isNative(r.a) };
}
async function shareTokenCard(k: string) {
  await ensureCards().catch(() => {});
  const d = tokenCardFor(k); if (!d) return (window as any).toast && (window as any).toast('Markets are still loading. Try again in a moment.');
  await SH.openShare(d.name + ' card', () => MC.drawTokenCard(d), `${d.name} on Starsky\n\n• Price: ${d.price}\n• 24h: ${MC.pct(d.chg['24h'] ?? null)}  ·  7d: ${MC.pct(d.chg['7d'] ?? null)}\n• Market cap: ${d.mcap}\n• Value in pools: ${d.tvl}\n• 24h volume: ${d.vol}\n\n#LUMA #Starsky`, d.link, `starsky-${d.name.toLowerCase().replace(/[^a-z0-9]+/g, '')}.png`);
}

/** Makes sure the share cards have market data even when the Markets page was never opened (e.g. from Home or Portfolio). */
let ensuring: Promise<void> | null = null;
export function ensureCards(): Promise<void> {
  const c = (MK as any).card;
  if (c && Date.now() - (c.at || 0) < 180000) return Promise.resolve();
  if (ensuring) return ensuring;
  ensuring = Promise.race([(async () => {
    try {
      await loadLines().catch(() => {});
      const [regList, bl, refs] = await Promise.all([TK.registry().catch(() => [] as TK.TokenMeta[]), import('./bridge.ts').then(m => m.laneAssets()).catch(() => [] as Asset[]), M.poolRefs()]);
      const lineAssets: Asset[] = (MK.bal ? MK.bal.lines : []).map((l: any) => ({ c: l.currency, i: l.account }));
      const t = await M.tokenTable([...lineAssets, ...regList.map(x => x.a), ...bl], true);
      const acts = new Map<string, Act>();
      await poolMap(refs, 6, async (p: M.PoolRef) => { const s = t.now.pools.find(x => x.account === p.account); const pa = s ? t.now.px.get(akey(p.a)) : null; acts.set(p.account, await poolActivity(p, t.now, s && pa != null ? s.ra * pa * 2 : null)); });
      const poolSum = (k: string) => { let vol = 0; for (const p of refs) if (akey(p.a) === k || akey(p.b) === k) vol += (acts.get(p.account) || ({} as Act)).vol || 0; return { vol }; };
      const vis = t.rows.filter(r => isNative(r.a) || !M.isOldUsd(r.a));
      (MK as any).card = { rows: vis.map(r => { const ax = actsFor(r.key, refs, acts), u = t.now.usdPerNative || 1; return { r, volN: (poolSum(r.key).vol || 0) * u, swaps: ax.swaps, feesN: ax.fees * u }; }), now: t.now, nat: ctx.native(), at: Date.now() };
      (MK as any).pcard = { rows: refs.map(p => { const s = t.now.pools.find((x: M.PoolState) => x.account === p.account); const pa = t.now.px.get(akey(p.a)); return { p, s, tvlN: s && pa != null ? s.ra * pa * 2 : null, now: s ? M.poolPrice(s, p.a) : null, a: acts.get(p.account), ch: null }; }), now: t.now, at: Date.now() };
    } finally { ensuring = null; }
  })(), new Promise<void>(res => setTimeout(res, 15000))]).then(() => { ensuring = null; });
  return ensuring;
}
