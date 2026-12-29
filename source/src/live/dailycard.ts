// "Daily LUMA report": one US-Letter (8.5 x 11 in) sheet with the day's network activity and market analytics, drawn at 200 dpi (1700 x 2200).
import * as SH from './sportsshare.ts';
import { pct, EDGE, halo, type BRow } from './marketcards.ts';
const { rr, F, hexA, fit, png, qrSmall } = SH;

export interface PoolLine { name: string; tvl: string; tvlN: number; vol: string; volN: number; apr: string; chg: number | null }
export interface Daily {
  date: string; network: string; native: string; link: string;
  // network side (any of these may be missing when the Network page has not been opened yet)
  ledger?: string; ledgers24?: string; closeSec?: string; tps?: string; txSample?: string; okPct?: number | null; burned24?: string; supply?: string; newAcc?: string; payVol?: string; payN?: string; types?: [string, number][]; perLedger?: number[]; extra?: [string, string][]; breadth?: { up: number; down: number; flat: number; tokens: number; pools: number }; tvlN?: number; volN?: number;
  // market side
  price?: string; chg24?: number | null; chg7?: number | null; tvl?: string; vol24?: string; swaps24?: string; fees24?: string; poolsN?: string; tokensN?: string; usdNote?: string;
  gainers?: BRow[]; losers?: BRow[]; volume?: BRow[]; pools?: PoolLine[];
}
const GREEN = '#4ade80', RED = '#f87171', GOLD = '#f5b84b', INK = '#f4f7fb', MUT = '#8b929e', CARD = '#0e1326', LINE = 'rgba(255,255,255,.14)';
const tone = (v: number | null | undefined) => (v == null ? MUT : v >= 0 ? GREEN : RED);

export async function drawDaily(d: Daily): Promise<Blob> {
  const W = 1700, H = 2200, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d') as CanvasRenderingContext2D;
  c.fillStyle = '#060914'; c.fillRect(0, 0, W, H);
  let g = c.createRadialGradient(W * 0.9, 0, 0, W * 0.9, 0, W * 0.9); g.addColorStop(0, 'rgba(124,92,255,.28)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(0, 0, W, H);
  g = c.createRadialGradient(0, H, 0, 0, H, W * 0.8); g.addColorStop(0, 'rgba(60,90,255,.26)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(0, 0, W, H);
  halo(c, W, H); const M = 70, IW = W - 2 * M; c.textBaseline = 'middle'; c.textAlign = 'left';
  const T = (t: string, x: number, y: number, px: number, col = INK, wt = 700, al: CanvasTextAlign = 'left', max = 0) => { c.font = `${wt} ${px}px ${F}`; c.fillStyle = col; c.textAlign = al; if (max) fit(c, t, px, max, wt); c.fillText(t, x, y); c.textAlign = 'left'; };
  const box = (x: number, y: number, w: number, h: number, r = 26, fill = CARD) => { rr(c, x, y, w, h, r); c.fillStyle = fill; c.fill(); c.strokeStyle = EDGE(c, 0.5); c.lineWidth = 2; c.stroke(); };
  const head = (t: string, x: number, y: number, right = '') => { T(t, x, y, 24, INK, 800); if (right) T(right, x + 0, y, 17, MUT, 600, 'left'); };
  // header
  { const tg = c.createLinearGradient(M, 0, M + 900, 0); tg.addColorStop(0, '#ffffff'); tg.addColorStop(1, '#b9a4ff'); c.font = `900 76px ${F}`; c.fillStyle = tg; c.fillText('DAILY LUMA REPORT', M, 104); } T(`${d.date}  ·  ${d.network.toUpperCase()}  ·  NETWORK ACTIVITY AND MARKET ANALYTICS`, M, 176, 25, MUT, 600);
  rr(c, W - M - 280, 70, 280, 84, 42); c.fillStyle = '#10162b'; c.fill(); c.strokeStyle = 'rgba(255,255,255,.2)'; c.stroke();
  c.beginPath(); for (let k = 0; k < 10; k++) { const r = k % 2 ? 9 : 22, a = -Math.PI / 2 + (k * Math.PI) / 5; c.lineTo(W - M - 232 + r * Math.cos(a), 112 + r * Math.sin(a)); } c.closePath(); c.fillStyle = GOLD; c.fill(); T('STARSKY', W - M - 190, 113, 34, INK, 800);
  c.fillStyle = 'rgba(255,255,255,.12)'; c.fillRect(M, 214, IW, 2);
  // KPI strip: 2 rows x 4
  const k: [string, string, string?, string?][] = [
    [`${d.native} PRICE`, d.price || '–', `24h ${pct(d.chg24 ?? null)} · 7d ${pct(d.chg7 ?? null)}`, tone(d.chg24)], ['VALUE IN POOLS', d.tvl || '–', `${d.poolsN || '–'} pools`], ['24H DEX VOLUME', d.vol24 || '–', `${d.swaps24 || '–'} swaps`], ['FEES TO LPS 24H', d.fees24 || '–', 'estimated'],
    ['VALIDATED LEDGER', d.ledger || '–', `${d.ledgers24 || '–'} ledgers in 24h`], ['THROUGHPUT', d.tps ? d.tps + ' tx/s' : '–', `${d.closeSec || '–'} s per ledger`], ['SUCCESS RATE', d.okPct != null ? d.okPct.toFixed(1) + '%' : '–', `${d.txSample || '–'} transactions sampled`], [`${d.native} BURNED 24H`, d.burned24 || '–', 'in fees'],
  ];
  const kw = (IW - 3 * 18) / 4;
  const ACC = ['#7c5cff', '#5b7bff', '#3f9bff', '#38bdf8', '#7c5cff', '#5b7bff', '#4ade80', '#f87171'];
  k.forEach(([lab, val, sub, col], i) => { const x = M + (i % 4) * (kw + 18), y = 244 + Math.floor(i / 4) * 160; { const gf = c.createLinearGradient(x, y, x + kw, y + 142); gf.addColorStop(0, hexA(ACC[i], 0.28)); gf.addColorStop(0.6, CARD); gf.addColorStop(1, CARD); box(x, y, kw, 142, 28, gf as any); const ab = c.createLinearGradient(x + 28, 0, x + kw - 28, 0); ab.addColorStop(0, ACC[i]); ab.addColorStop(1, hexA(ACC[i], 0)); rr(c, x + 28, y + 8, kw - 56, 4, 2); c.fillStyle = ab; c.fill(); } T(lab, x + 28, y + 34, 17, MUT, 700); T(val, x + 28, y + 80, 44, i === 0 ? INK : INK, 900, 'left', kw - 56); T(sub || '', x + 28, y + 116, 18, col || MUT, 600, 'left', kw - 56); });
  // activity panels: tx mix | outcome donut | per-ledger bars
  let y = 590; const pw3 = (IW - 2 * 18) / 3, ph = 410;
  box(M, y, pw3, ph); head('TRANSACTION MIX', M + 28, y + 38);
  const types = (d.types || []).slice(0, 8), tmax = Math.max(1, ...types.map(t => t[1])), tsum = (d.types || []).reduce((s, t) => s + t[1], 0) || 1;
  types.forEach(([n, v], i) => { const yy = y + 86 + i * 39; T(n, M + 28, yy, 18, '#c9ced8', 600, 'left', 190); rr(c, M + 230, yy - 8, pw3 - 330, 16, 8); c.fillStyle = 'rgba(130,150,255,.14)'; c.fill(); rr(c, M + 230, yy - 8, Math.max(8, (pw3 - 330) * v / tmax), 16, 8); const gg = c.createLinearGradient(M + 230, 0, M + pw3, 0); gg.addColorStop(0, '#6d28d9'); gg.addColorStop(1, '#22d3ee'); c.fillStyle = gg; c.fill(); T(((v / tsum) * 100).toFixed(0) + '%', M + pw3 - 28, yy, 18, INK, 700, 'right'); });
  if (!types.length) T('Open the Network page once to load this.', M + 28, y + 120, 18, MUT, 500);
  { const ex = d.extra || [], y0 = y + 86 + Math.min(types.length, 8) * 39 + 14; c.fillStyle = 'rgba(130,150,255,.16)'; c.fillRect(M + 28, y0 - 14, pw3 - 56, 1.5); ex.slice(0, Math.max(0, Math.floor((y + ph - 20 - y0) / 34))).forEach(([a, b2], i) => { const yy = y0 + 14 + i * 34; T(a, M + 28, yy, 17, MUT, 600); T(b2, M + pw3 - 28, yy, 19, INK, 800, 'right', pw3 - 220); }); }
  const x2 = M + pw3 + 18; box(x2, y, pw3, ph); head('OUTCOME OF TRANSACTIONS', x2 + 28, y + 38);
  const okp = d.okPct ?? null, cx = x2 + pw3 / 2, cy = y + 192, R = 88; c.lineWidth = 26; { const fg = c.createLinearGradient(cx - R, cy - R, cx + R, cy + R); fg.addColorStop(0, '#fb7185'); fg.addColorStop(0.55, '#f43f5e'); fg.addColorStop(1, '#a855f7'); c.strokeStyle = fg; } c.beginPath(); c.arc(cx, cy, R, 0, 7); c.stroke(); if (okp != null) { { const sg = c.createLinearGradient(cx - R, cy - R, cx + R, cy + R); sg.addColorStop(0, '#86efac'); sg.addColorStop(1, '#22d3ee'); c.strokeStyle = sg; } c.lineCap = 'round'; c.beginPath(); c.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + (okp / 100) * Math.PI * 2); c.stroke(); c.lineCap = 'butt'; }
  T(okp != null ? okp.toFixed(0) + '%' : '–', cx, cy - 6, 50, INK, 900, 'center'); T('succeeded', cx, cy + 34, 18, MUT, 600, 'center');
  { const okc = d.okPct != null && d.txSample && d.txSample !== '–' ? Math.round(Number(d.txSample) * d.okPct / 100) : null, fl = okc != null ? Number(d.txSample) - okc : null; const lx = x2 + 40; ([['Succeeded', okc, '#4ade80'], ['Failed', fl, '#f43f5e']] as [string, number | null, string][]).forEach(([n, v, col], i) => { const xx = lx + i * ((pw3 - 80) / 2); c.beginPath(); c.arc(xx + 8, y + ph - 66, 7, 0, 7); c.fillStyle = col; c.fill(); T(`${n}  ${v ?? '–'}`, xx + 24, y + ph - 66, 18, INK, 700, 'left', (pw3 - 80) / 2 - 30); }); }
  T(`Payments ${d.payN || '–'}  ·  value ${d.payVol || '–'}`, cx, y + ph - 28, 17, '#c9ced8', 600, 'center', pw3 - 40);
  const x3 = M + 2 * (pw3 + 18); box(x3, y, pw3, ph); head('TRANSACTIONS PER LEDGER', x3 + 28, y + 38);
  const pl = (d.perLedger || []).slice(-40), pm = Math.max(1, ...pl), bw = (pw3 - 56) / Math.max(1, pl.length);
  pl.forEach((v, i) => { const hh = (v / pm) * (ph - 160); rr(c, x3 + 28 + i * bw + 1.5, y + ph - 70 - hh, Math.max(3, bw - 3), Math.max(4, hh), 3); const gg = c.createLinearGradient(0, y + ph - 70 - hh, 0, y + ph - 70); gg.addColorStop(0, '#22d3ee'); gg.addColorStop(1, '#6d28d9'); c.fillStyle = gg; c.fill(); });
  { const avg = pl.length ? pl.reduce((q, v) => q + v, 0) / pl.length : 0; [['PEAK', String(pl.length ? Math.max(...pl) : '–')], ['AVERAGE', avg.toFixed(1)], ['LEDGERS', String(pl.length)]].forEach(([k, v], i) => { const xx = x3 + 28 + i * ((pw3 - 56) / 3); T(k, xx, y + 70, 13, MUT, 800); T(v, xx, y + 98, 24, INK, 900); }); }
  T(`New accounts in sample: ${d.newAcc || '–'}`, x3 + pw3 / 2, y + ph - 30, 17, MUT, 600, 'center', pw3 - 40);
  // movers
  y += ph + 22; const mh = 480, mw = (IW - 2 * 18) / 3;
  const list = (title: string, rows: BRow[] | undefined, x: number, mode: 'chg' | 'vol', col: string) => {
    box(x, y, mw, mh); head(title, x + 28, y + 38); const r = (rows || []).slice(0, mode === 'vol' ? 10 : 5), rh = mode === 'vol' ? 38 : 76, y0 = y + 76;
    if (!r.length) T('Open Markets once to load this.', x + 28, y0 + 30, 18, MUT, 500);
    const maxA = Math.max(1e-9, ...r.map(z => Math.abs(z.chg || 0))), totV = (rows || []).reduce((q, z) => q + z.volN, 0) || 1, maxV = Math.max(1e-9, ...r.map(z => z.volN));
    r.forEach((row, i) => { const yy = y0 + i * rh + rh / 2; T(String(i + 1), x + 40, yy, mode === 'vol' ? 18 : 24, col, 800, 'center');
      if (mode === 'vol') { T(row.name, x + 76, yy - 4, 20, INK, 800, 'left', 150); T(((row.volN / totV) * 100).toFixed(row.volN / totV < 0.1 ? 1 : 0) + '%', x + mw - 200, yy - 4, 18, GOLD, 800, 'right'); T(row.vol, x + mw - 28, yy - 4, 20, INK, 800, 'right', 160); const bg = c.createLinearGradient(x + 76, 0, x + mw - 28, 0); bg.addColorStop(0, '#5b4bff'); bg.addColorStop(1, GOLD); rr(c, x + 76, yy + 12, (mw - 104) * row.volN / maxV, 4, 2); c.fillStyle = bg; c.fill(); }
      else { T(row.name, x + 76, yy - 14, 26, INK, 800, 'left', 190); T(row.price, x + 76, yy + 12, 16, MUT, 600, 'left', 190); T(pct(row.chg), x + mw - 28, yy - 14, 26, col, 800, 'right'); T('7d ' + pct(row.chg7, 1) + '  ·  vol ' + (row.vol || '–'), x + mw - 28, yy + 12, 15, MUT, 600, 'right', 260); const bg = c.createLinearGradient(x + 76, 0, x + mw - 28, 0); bg.addColorStop(0, hexA(col, 0.25)); bg.addColorStop(1, col); rr(c, x + 76, yy + 28, Math.max(10, (mw - 104) * Math.abs(row.chg || 0) / maxA), 5, 2.5); c.fillStyle = bg; c.fill(); } });
  };
  list('TOP 5 GAINERS · 24H', d.gainers, M, 'chg', GREEN); list('TOP 5 LOSERS · 24H', d.losers, M + mw + 18, 'chg', RED); list('TOP 10 BY VOLUME', d.volume, M + 2 * (mw + 18), 'vol', GOLD);
  if (d.breadth) { const bx = M + 2 * (mw + 18), by = y + mh - 150, B = d.breadth, tot = Math.max(1, B.up + B.down + B.flat); c.fillStyle = 'rgba(130,150,255,.16)'; c.fillRect(bx + 28, by - 16, mw - 56, 1.5); T('MARKET BREADTH · 24H', bx + 28, by + 6, 15, MUT, 800);
    let xx = bx + 28; const bw = mw - 56; ([[B.up, GREEN], [B.flat, '#6b7390'], [B.down, RED]] as [number, string][]).forEach(([v, col]) => { const w = (bw * v) / tot; if (w > 0) { rr(c, xx, by + 26, Math.max(4, w - 3), 16, 8); c.fillStyle = col; c.fill(); xx += w; } });
    ([['Up', B.up, GREEN], ['Flat', B.flat, '#9aa3c4'], ['Down', B.down, RED]] as [string, number, string][]).forEach(([n, v, col], i) => { T(String(v), bx + 28 + i * 150, by + 74, 30, col, 900); T(`${n} (${Math.round((v / tot) * 100)}%)`, bx + 28 + i * 150, by + 104, 15, MUT, 700); });
    T(`${B.tokens} tokens · ${B.pools} pools`, bx + mw - 28, by + 6, 15, MUT, 700, 'right'); }
  // pools table
  y += mh + 22; const th = 372; box(M, y, IW, th); head('BIGGEST AMM POOLS', M + 28, y + 38, '');
  const cols = [M + 28, M + 400, M + 640, M + 960, M + 1150, M + 1290, M + IW - 28]; ['POOL', 'VALUE IN POOL', 'SHARE OF ALL POOL VALUE', '24H VOLUME', '% OF VOLUME', 'APR EST.', '24H PRICE'].forEach((t, i) => T(t, cols[i], y + 82, 15, '#6e7580', 700, i === 6 ? 'right' : 'left'));
  const pls = (d.pools || []).slice(0, 7); if (!pls.length) T('Open Markets once to load this.', M + 28, y + 140, 18, MUT, 500);
  const tv = d.tvlN || pls.reduce((q, p) => q + p.tvlN, 0) || 1, vv = d.volN || pls.reduce((q, p) => q + p.volN, 0) || 1;
  pls.forEach((p, i) => { const yy = y + 126 + i * 34; if (i % 2 === 0) { rr(c, M + 14, yy - 16, IW - 28, 32, 10); c.fillStyle = 'rgba(120,140,255,.06)'; c.fill(); } T(p.name, cols[0], yy, 20, INK, 700, 'left', 360); T(p.tvl, cols[1], yy, 20, '#c9ced8', 600, 'left', 220);
    const sh = p.tvlN / tv; rr(c, cols[2], yy - 6, 220, 12, 6); c.fillStyle = 'rgba(130,150,255,.14)'; c.fill(); const gg = c.createLinearGradient(cols[2], 0, cols[2] + 220, 0); gg.addColorStop(0, '#6d28d9'); gg.addColorStop(1, '#22d3ee'); rr(c, cols[2], yy - 6, Math.max(6, 220 * Math.min(1, sh)), 12, 6); c.fillStyle = gg; c.fill(); T((sh * 100).toFixed(sh < 0.1 ? 1 : 0) + '%', cols[2] + 232, yy, 17, INK, 700);
    T(p.vol, cols[3], yy, 20, '#c9ced8', 600, 'left', 180); const vs = p.volN / vv; T((vs * 100).toFixed(vs < 0.1 ? 1 : 0) + '%', cols[4], yy, 20, vs > 0 ? GOLD : MUT, 700); T(p.apr, cols[5], yy, 20, GREEN, 700); T(pct(p.chg, 1), cols[6], yy, 20, tone(p.chg), 800, 'right'); });
  // footer
  y += th + 22; const fh = H - 60 - y; box(M, y, IW, fh, 26); const qs = fh - 40; rr(c, M + 24 - 6, y + 20 - 6, qs + 12, qs + 12, 14); c.fillStyle = '#f4f7fb'; c.fill(); await qrSmall(c, d.link, M + 24, y + 20, qs);
  T('Live data, trades and pools on Starsky', M + qs + 64, y + fh / 2 - 22, 30, INK, 800); T('Scan the code or visit starsky-luma.org', M + qs + 64, y + fh / 2 + 16, 20, '#c0c6d0', 600);
  T('Figures come from this network’s node and on-chain pools at the time of drawing; network counts use the latest sampled ledgers. Not financial advice.', M + qs + 64, y + fh - 14, 13, '#6e7580', 500, 'left', IW - qs - 100);
  return png(cv);
}
