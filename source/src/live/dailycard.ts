// "Daily LUMA report": one US-Letter (8.5 x 11 in) sheet with the day's network activity and market analytics, drawn at 200 dpi (1700 x 2200).
import * as SH from './sportsshare.ts';
import { pct, type BRow } from './marketcards.ts';
const { rr, F, hexA, fit, png, qrSmall } = SH;

export interface PoolLine { name: string; tvl: string; tvlN: number; vol: string; volN: number; apr: string; chg: number | null }
export interface Daily {
  date: string; network: string; native: string; link: string;
  // network side (any of these may be missing when the Network page has not been opened yet)
  ledger?: string; ledgers24?: string; closeSec?: string; tps?: string; txSample?: string; okPct?: number | null; burned24?: string; supply?: string; newAcc?: string; payVol?: string; payN?: string; types?: [string, number][]; perLedger?: number[];
  // market side
  price?: string; chg24?: number | null; chg7?: number | null; tvl?: string; vol24?: string; swaps24?: string; fees24?: string; poolsN?: string; tokensN?: string; usdNote?: string;
  gainers?: BRow[]; losers?: BRow[]; volume?: BRow[]; pools?: PoolLine[];
}
const GREEN = '#4ade80', RED = '#f87171', GOLD = '#f5b84b', INK = '#f4f7fb', MUT = '#8b929e', CARD = '#111618', LINE = 'rgba(255,255,255,.14)';
const tone = (v: number | null | undefined) => (v == null ? MUT : v >= 0 ? GREEN : RED);

export async function drawDaily(d: Daily): Promise<Blob> {
  const W = 1700, H = 2200, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d') as CanvasRenderingContext2D;
  c.fillStyle = '#090c0e'; c.fillRect(0, 0, W, H);
  let g = c.createRadialGradient(W * 0.9, 0, 0, W * 0.9, 0, W * 0.9); g.addColorStop(0, 'rgba(120,80,255,.30)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(0, 0, W, H);
  g = c.createRadialGradient(0, H, 0, 0, H, W * 0.8); g.addColorStop(0, 'rgba(90,60,14,.55)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(0, 0, W, H);
  const M = 70, IW = W - 2 * M; c.textBaseline = 'middle'; c.textAlign = 'left';
  const T = (t: string, x: number, y: number, px: number, col = INK, wt = 700, al: CanvasTextAlign = 'left', max = 0) => { c.font = `${wt} ${px}px ${F}`; c.fillStyle = col; c.textAlign = al; if (max) fit(c, t, px, max, wt); c.fillText(t, x, y); c.textAlign = 'left'; };
  const box = (x: number, y: number, w: number, h: number, r = 26, fill = CARD) => { rr(c, x, y, w, h, r); c.fillStyle = fill; c.fill(); c.strokeStyle = LINE; c.lineWidth = 2; c.stroke(); };
  const head = (t: string, x: number, y: number, right = '') => { T(t, x, y, 24, INK, 800); if (right) T(right, x + 0, y, 17, MUT, 600, 'left'); };
  // header
  T('DAILY LUMA REPORT', M, 104, 76, INK, 900); T(`${d.date}  ·  ${d.network.toUpperCase()}  ·  NETWORK ACTIVITY AND MARKET ANALYTICS`, M, 176, 25, MUT, 600);
  rr(c, W - M - 280, 70, 280, 84, 42); c.fillStyle = '#141a1c'; c.fill(); c.strokeStyle = 'rgba(255,255,255,.2)'; c.stroke();
  c.beginPath(); for (let k = 0; k < 10; k++) { const r = k % 2 ? 9 : 22, a = -Math.PI / 2 + (k * Math.PI) / 5; c.lineTo(W - M - 232 + r * Math.cos(a), 112 + r * Math.sin(a)); } c.closePath(); c.fillStyle = GOLD; c.fill(); T('STARSKY', W - M - 190, 113, 34, INK, 800);
  c.fillStyle = 'rgba(255,255,255,.12)'; c.fillRect(M, 214, IW, 2);
  // KPI strip: 2 rows x 4
  const k: [string, string, string?, string?][] = [
    [`${d.native} PRICE`, d.price || '–', `24h ${pct(d.chg24 ?? null)} · 7d ${pct(d.chg7 ?? null)}`, tone(d.chg24)], ['VALUE IN POOLS', d.tvl || '–', `${d.poolsN || '–'} pools`], ['24H DEX VOLUME', d.vol24 || '–', `${d.swaps24 || '–'} swaps`], ['FEES TO LPS 24H', d.fees24 || '–', 'estimated'],
    ['VALIDATED LEDGER', d.ledger || '–', `${d.ledgers24 || '–'} ledgers in 24h`], ['THROUGHPUT', d.tps ? d.tps + ' tx/s' : '–', `${d.closeSec || '–'} s per ledger`], ['SUCCESS RATE', d.okPct != null ? d.okPct.toFixed(1) + '%' : '–', `${d.txSample || '–'} transactions sampled`], [`${d.native} BURNED 24H`, d.burned24 || '–', 'in fees'],
  ];
  const kw = (IW - 3 * 18) / 4;
  k.forEach(([lab, val, sub, col], i) => { const x = M + (i % 4) * (kw + 18), y = 244 + Math.floor(i / 4) * 160; box(x, y, kw, 142, 28, i === 0 ? hexA('#8b5cf6', 0.16) : CARD); T(lab, x + 28, y + 34, 17, MUT, 700); T(val, x + 28, y + 80, 44, i === 0 ? INK : INK, 900, 'left', kw - 56); T(sub || '', x + 28, y + 116, 18, col || MUT, 600, 'left', kw - 56); });
  // activity panels: tx mix | outcome donut | per-ledger bars
  let y = 590; const pw3 = (IW - 2 * 18) / 3, ph = 410;
  box(M, y, pw3, ph); head('TRANSACTION MIX', M + 28, y + 38);
  const types = (d.types || []).slice(0, 8), tmax = Math.max(1, ...types.map(t => t[1])), tsum = (d.types || []).reduce((s, t) => s + t[1], 0) || 1;
  types.forEach(([n, v], i) => { const yy = y + 86 + i * 39; T(n, M + 28, yy, 18, '#c9ced8', 600, 'left', 190); rr(c, M + 230, yy - 8, pw3 - 330, 16, 8); c.fillStyle = 'rgba(255,255,255,.09)'; c.fill(); rr(c, M + 230, yy - 8, Math.max(8, (pw3 - 330) * v / tmax), 16, 8); const gg = c.createLinearGradient(M + 230, 0, M + pw3, 0); gg.addColorStop(0, '#6d28d9'); gg.addColorStop(1, '#22d3ee'); c.fillStyle = gg; c.fill(); T(((v / tsum) * 100).toFixed(0) + '%', M + pw3 - 28, yy, 18, INK, 700, 'right'); });
  if (!types.length) T('Open the Network page once to load this.', M + 28, y + 120, 18, MUT, 500);
  const x2 = M + pw3 + 18; box(x2, y, pw3, ph); head('OUTCOME OF TRANSACTIONS', x2 + 28, y + 38);
  const okp = d.okPct ?? null, cx = x2 + pw3 / 2, cy = y + 230, R = 104; c.lineWidth = 30; c.strokeStyle = 'rgba(248,113,113,.55)'; c.beginPath(); c.arc(cx, cy, R, 0, 7); c.stroke(); if (okp != null) { c.strokeStyle = GREEN; c.lineCap = 'round'; c.beginPath(); c.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + (okp / 100) * Math.PI * 2); c.stroke(); c.lineCap = 'butt'; }
  T(okp != null ? okp.toFixed(0) + '%' : '–', cx, cy - 6, 50, INK, 900, 'center'); T('succeeded', cx, cy + 34, 18, MUT, 600, 'center');
  T(`Payments ${d.payN || '–'}  ·  value ${d.payVol || '–'}`, cx, y + ph - 46, 18, '#c9ced8', 600, 'center', pw3 - 40);
  const x3 = M + 2 * (pw3 + 18); box(x3, y, pw3, ph); head('TRANSACTIONS PER LEDGER', x3 + 28, y + 38);
  const pl = (d.perLedger || []).slice(-40), pm = Math.max(1, ...pl), bw = (pw3 - 56) / Math.max(1, pl.length);
  pl.forEach((v, i) => { const hh = (v / pm) * (ph - 160); rr(c, x3 + 28 + i * bw + 1.5, y + ph - 70 - hh, Math.max(3, bw - 3), Math.max(4, hh), 3); const gg = c.createLinearGradient(0, y + ph - 70 - hh, 0, y + ph - 70); gg.addColorStop(0, '#22d3ee'); gg.addColorStop(1, '#6d28d9'); c.fillStyle = gg; c.fill(); });
  T(`New accounts in sample: ${d.newAcc || '–'}  ·  supply ${d.supply || '–'}`, x3 + pw3 / 2, y + ph - 30, 17, MUT, 600, 'center', pw3 - 40);
  // movers
  y += ph + 22; const mh = 480, mw = (IW - 2 * 18) / 3;
  const list = (title: string, rows: BRow[] | undefined, x: number, mode: 'chg' | 'vol', col: string) => {
    box(x, y, mw, mh); head(title, x + 28, y + 38); const r = (rows || []).slice(0, mode === 'vol' ? 10 : 5), rh = mode === 'vol' ? 38 : 76, y0 = y + 76;
    if (!r.length) T('Open Markets once to load this.', x + 28, y0 + 30, 18, MUT, 500);
    r.forEach((row, i) => { const yy = y0 + i * rh + rh / 2; T(String(i + 1), x + 40, yy, mode === 'vol' ? 18 : 24, col, 800, 'center'); T(row.name, x + 76, yy - (mode === 'vol' ? 0 : 12), mode === 'vol' ? 20 : 26, INK, 800, 'left', 190); if (mode === 'chg') T(row.price, x + 76, yy + 20, 16, MUT, 600, 'left', 190); T(mode === 'vol' ? row.vol : pct(row.chg), x + mw - 28, yy - (mode === 'vol' ? 0 : 12), mode === 'vol' ? 20 : 26, mode === 'vol' ? INK : col, 800, 'right'); if (mode === 'chg') T('vol ' + (row.vol || '–'), x + mw - 28, yy + 20, 16, MUT, 600, 'right'); else T(pct(row.chg, 1), x + mw - 150, yy, 16, tone(row.chg), 700, 'right'); });
  };
  list('TOP 5 GAINERS · 24H', d.gainers, M, 'chg', GREEN); list('TOP 5 LOSERS · 24H', d.losers, M + mw + 18, 'chg', RED); list('TOP 10 BY VOLUME', d.volume, M + 2 * (mw + 18), 'vol', GOLD);
  // pools table
  y += mh + 22; const th = 372; box(M, y, IW, th); head('BIGGEST AMM POOLS', M + 28, y + 38, '');
  const cols = [M + 28, M + 640, M + 960, M + 1260, M + IW - 28]; ['POOL', 'VALUE IN POOL', '24H VOLUME', 'APR EST.', '24H PRICE'].forEach((t, i) => T(t, cols[i], y + 82, 15, '#6e7580', 700, i === 4 ? 'right' : 'left'));
  const pls = (d.pools || []).slice(0, 7); if (!pls.length) T('Open Markets once to load this.', M + 28, y + 140, 18, MUT, 500);
  pls.forEach((p, i) => { const yy = y + 126 + i * 34; if (i % 2 === 0) { rr(c, M + 14, yy - 16, IW - 28, 32, 10); c.fillStyle = 'rgba(255,255,255,.035)'; c.fill(); } T(p.name, cols[0], yy, 20, INK, 700, 'left', 560); T(p.tvl, cols[1], yy, 20, '#c9ced8', 600); T(p.vol, cols[2], yy, 20, '#c9ced8', 600); T(p.apr, cols[3], yy, 20, GREEN, 700); T(pct(p.chg, 1), cols[4], yy, 20, tone(p.chg), 800, 'right'); });
  // footer
  y += th + 22; const fh = H - 60 - y; box(M, y, IW, fh, 26); const qs = fh - 40; rr(c, M + 24 - 6, y + 20 - 6, qs + 12, qs + 12, 14); c.fillStyle = '#f4f7fb'; c.fill(); await qrSmall(c, d.link, M + 24, y + 20, qs);
  T('Live data, trades and pools on Starsky', M + qs + 64, y + fh / 2 - 22, 30, INK, 800); T('Scan the code or visit starsky-luma.org', M + qs + 64, y + fh / 2 + 16, 20, '#c0c6d0', 600);
  T('Figures come from this network’s node and on-chain pools at the time of drawing; network counts use the latest sampled ledgers. Not financial advice.', M + qs + 64, y + fh - 14, 13, '#6e7580', 500, 'left', IW - qs - 100);
  return png(cv);
}
