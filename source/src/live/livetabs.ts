// Live indicator tabs for the DEX table: Pressure, Depth, Tape, Spread, Volatility.
// Everything reads data the page already loaded; nothing is fetched here.
import * as DP from './dexpro.ts';
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
const f = (n: number, d = 2) => (Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: d }) : '–');
export const TABS: [string, string][] = [['pressure', 'Pressure'], ['depth', 'Depth'], ['tape', 'Tape'], ['spread', 'Spread'], ['vol', 'Volatility']];
export const isLive = (k: string) => TABS.some(t => t[0] === k);
const wait = '<div class="mut" style="padding:1.2rem">Waiting for the order book and trades to load…</div>';
const bar = (pct: number, cls: string) => `<div style="background:rgba(255,255,255,.07);border-radius:4px;height:.7rem;overflow:hidden"><i class="${cls}" style="display:block;height:100%;width:${Math.max(0, Math.min(100, pct))}%;background:currentColor"></i></div>`;
const card = (h: string, body: string) => `<div style="padding:.5rem .3rem"><div class="mut" style="font-size:.78rem;margin-bottom:.4rem">${h}</div>${body}</div>`;
const prices = (l: DP.Live) => l.trades.filter(t => (t.kind === 'buy' || t.kind === 'sell') && t.price).slice().reverse().map(t => t.price as number);
const spark = (v: number[]) => { if (v.length < 2) return ''; const lo = Math.min(...v), hi = Math.max(...v), w = 300, h = 50, s = hi - lo || 1; return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;max-width:420px;height:50px"><polyline fill="none" stroke="currentColor" stroke-width="1.5" points="${v.map((x, i) => `${(i / (v.length - 1) * w).toFixed(1)},${(h - (x - lo) / s * (h - 4) - 2).toFixed(1)}`).join(' ')}"/></svg>`; };

export function html(tab: string, l: DP.Live | null): string {
  if (!l || (!l.asks.length && !l.bids.length && !l.trades.length)) return wait;
  const sp = l.trades.filter(t => t.kind === 'buy' || t.kind === 'sell');
  if (tab === 'pressure') {
    const d = DP.depthWithin(l.asks, l.bids, [1, 5]), r5 = d.rows[1], book = DP.pressure(r5.bid, r5.ask);
    const recent = sp.slice(0, 30), bq = recent.filter(t => t.kind === 'buy').reduce((a, t) => a + t.quote, 0), sq = recent.filter(t => t.kind === 'sell').reduce((a, t) => a + t.quote, 0), flow = DP.pressure(bq, sq);
    const word = (p: number) => (p > 0.2 ? 'Buyers ahead' : p < -0.2 ? 'Sellers ahead' : 'Balanced');
    const g = (t: string, p: number) => card(t, `<div style="font-size:1.1rem;font-weight:700" class="${p > 0.2 ? 'up' : p < -0.2 ? 'dn' : ''}">${word(p)} <span class="mut" style="font-size:.8rem">(${f(p * 100, 0)})</span></div>${bar((p + 1) * 50, p >= 0 ? 'up' : 'dn')}<div class="mut" style="font-size:.72rem;display:flex;justify-content:space-between"><span>sellers</span><span>buyers</span></div>`);
    return `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:.6rem">${g('Resting orders within 5% of price', book)}${g('Last ' + recent.length + ' trades, by value', flow)}</div>`;
  }
  if (tab === 'depth') {
    if (!l.asks.length || !l.bids.length) return wait;
    const d = DP.depthWithin(l.asks, l.bids, [0.5, 1, 2, 5, 10]), mx = Math.max(...d.rows.map(r => Math.max(r.ask, r.bid))) || 1;
    const rows = d.rows.map(r => `<tr><td>±${r.pct}%</td><td style="width:38%" class="up">${bar(r.bid / mx * 100, 'up')}<small>${f(r.bid, 0)}</small></td><td style="width:38%" class="dn">${bar(r.ask / mx * 100, 'dn')}<small>${f(r.ask, 0)}</small></td></tr>`).join('');
    return card(`Quantity resting near the middle price (${f(d.mid, 6)}). Gap between best buy and best sell: ${f(d.spreadPct, 3)}%`, `<table style="width:100%"><thead><tr><th></th><th>Buy side</th><th>Sell side</th></tr></thead><tbody>${rows}</tbody></table>`) + card('Biggest order that moves the price under…', [0.5, 1, 2].map(p => `<span style="margin-right:1rem">${p}%: <b>${f(DP.maxSize(l.asks, p), 0)}</b></span>`).join(''));
  }
  if (tab === 'tape') {
    const big = DP.bigTrades(sp, 3), z = DP.unusual(sp.map(t => t.quote)), net = DP.netFlow(sp.slice(0, 50));
    const li = big.slice(0, 12).map(t => `<tr><td>${Math.max(0, Math.round((Date.now() - t.ms) / 60000))}m ago</td><td class="${t.kind === 'buy' ? 'up' : 'dn'}"><b>${t.kind.toUpperCase()}</b></td><td>${f(t.base, 2)}</td><td>${f(t.quote, 0)}</td><td class="mut">${esc(t.who.slice(0, 6))}…${esc(t.who.slice(-4))}</td></tr>`).join('');
    return card(`Net flow of the last 50 trades: <b class="${net >= 0 ? 'up' : 'dn'}">${net >= 0 ? 'more buying' : 'more selling'} (${f(Math.abs(net), 2)})</b> · ${z.length} unusual trade${z.length === 1 ? '' : 's'} in this history`, li ? `<table style="width:100%"><thead><tr><th>When</th><th>Side</th><th>Amount</th><th>Value</th><th>Trader</th></tr></thead><tbody>${li}</tbody></table>` : '<div class="mut">No trades much larger than usual right now.</div>');
  }
  if (tab === 'spread') {
    const s = DP.snaps(), cur = s[s.length - 1], series = s.map(x => x.gap), stat = DP.spreads(s.map(x => ({ bid: x.mid * (1 - x.gap / 200), ask: x.mid * (1 + x.gap / 200) })));
    return card('Gap between best buy and best sell, sampled each time the book refreshes', `<div style="font-size:1.1rem;font-weight:700">${cur ? f(cur.gap, 3) + '%' : '–'}</div>${spark(series)}${stat ? `<div class="mut" style="font-size:.78rem">${stat.n} samples · average ${f(stat.avg, 3)}% · widest ${f(stat.max, 3)}% · tightest ${f(stat.min, 3)}%</div>` : '<div class="mut">Collecting samples… keep this page open.</div>'}`) + (l.price && cur ? card('Pool price against book middle', `<b>${f(DP.venueGap(l.price, cur.mid), 2)}%</b> <span class="mut">(a large gap means a trade between the two may pay)</span>`) : '');
  }
  const p = prices(l); if (p.length < 5) return card('Volatility', '<div class="mut">Needs a few more trades to measure.</div>');
  const v = DP.volatility(p), vp = DP.volProfile(sp.map(t => ({ px: t.price as number, qty: t.base })).filter(t => t.px), 8), mxv = Math.max(...vp.map(x => x.vol)) || 1;
  return card('Price moves between trades (standard deviation)', `<div style="font-size:1.1rem;font-weight:700">${f(v, 3)}% <span class="mut" style="font-size:.8rem">${v > 2 ? 'wild' : v > 0.5 ? 'active' : 'calm'}</span></div>${spark(p)}`) + card('Where the volume traded', vp.slice().reverse().map(x => `<div style="display:flex;gap:.5rem;align-items:center"><span class="mut" style="width:7rem;font-size:.75rem">${f(x.from, 4)}</span><div style="flex:1">${bar(x.vol / mxv * 100, 'up')}</div></div>`).join(''));
}
