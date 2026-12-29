// Share cards for the Markets page: top 5 gainers, top 5 losers, top 10 by volume, and one for each AMM pool.
// Drawn on a canvas with real data, then handed to the same share box the Sportsbook and Portfolio use (Share to X, Save PNG, copy link).
import * as SH from './sportsshare.ts';
import { tokColors } from './tokenshare.ts';
const { rr, F, hexA, fit, png, img, qrSmall } = SH;

export interface BRow { name: string; sub: string; key: string; price: string; chg: number | null; chg7: number | null; vol: string; volN: number; icon: string }
export type BKind = 'gainers' | 'losers' | 'volume';
export interface BMeta { kind: BKind; tiles: [string, string][]; asOf: string; link: string; network: string }
export interface PoolCard { a: string; b: string; fee: number; price: string; priceUnit: string; chg24: number | null; chg7: number | null; tvl: string; vol: string; swaps: string; fees: string; apr: string; lp: string; resA: string; resB: string; keyA: string; keyB: string; iconA: string; iconB: string; link: string; asOf: string; network: string }

const GREEN = '#4ade80', RED = '#f87171', GOLD = '#f5b84b', INK = '#f4f7fb', MUT = '#8b929e';
export const pct = (v: number | null, d = 2) => (v == null || !isFinite(v) ? '–' : (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(Math.abs(v) >= 100 ? 0 : d) + '%');
const tone = (v: number | null) => (v == null ? MUT : v >= 0 ? GREEN : RED);

function backdrop(c: CanvasRenderingContext2D, W: number, H: number, acc: string) {
  c.fillStyle = '#090c0e'; c.fillRect(0, 0, W, H);
  let g = c.createRadialGradient(W * 0.85, 0, 0, W * 0.85, 0, W * 0.8); g.addColorStop(0, hexA(acc, 0.34)); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(0, 0, W, H);
  g = c.createRadialGradient(0, H * 0.85, 0, 0, H * 0.85, W * 0.7); g.addColorStop(0, 'rgba(90,60,14,.55)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(0, 0, W, H);
  rr(c, 24, 24, W - 48, H - 48, 34); c.strokeStyle = 'rgba(255,255,255,.14)'; c.lineWidth = 2; c.stroke();
}
function star(c: CanvasRenderingContext2D, cx: number, cy: number, R: number, r: number) { c.beginPath(); for (let k = 0; k < 10; k++) { const rad = k % 2 ? r : R, a = -Math.PI / 2 + (k * Math.PI) / 5; c.lineTo(cx + rad * Math.cos(a), cy + rad * Math.sin(a)); } c.closePath(); c.fillStyle = GOLD; c.fill(); }
function brand(c: CanvasRenderingContext2D, W: number, y: number) {
  rr(c, W - 300, y, 228, 66, 33); c.fillStyle = '#141a1c'; c.fill(); c.strokeStyle = 'rgba(255,255,255,.2)'; c.lineWidth = 2; c.stroke();
  star(c, W - 262, y + 33, 17, 7); c.fillStyle = INK; c.font = `800 27px ${F}`; c.textBaseline = 'middle'; c.textAlign = 'left'; c.fillText('STARSKY', W - 232, y + 34);
}
function tint(key: string, name: string): [string, string] { return tokColors(key || name); }
async function badge(c: CanvasRenderingContext2D, cx: number, cy: number, r: number, name: string, key: string, icon: string) {
  const [c1, c2] = tint(key, name), im = icon ? await img(icon) : null;
  c.save(); c.beginPath(); c.arc(cx, cy, r, 0, 7); c.closePath();
  if (im) { c.clip(); c.drawImage(im, cx - r, cy - r, r * 2, r * 2); } else { const g = c.createLinearGradient(cx - r, cy - r, cx + r, cy + r); g.addColorStop(0, c1); g.addColorStop(1, c2); c.fillStyle = g; c.fill(); c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = `900 ${Math.round(r * (name.length > 3 ? 0.6 : 0.78))}px ${F}`; c.fillText(name.slice(0, 4).toUpperCase(), cx, cy + 2); }
  c.restore(); c.beginPath(); c.arc(cx, cy, r, 0, 7); c.strokeStyle = 'rgba(255,255,255,.22)'; c.lineWidth = 2; c.stroke();
}

export async function drawBoard(rows: BRow[], m: BMeta): Promise<Blob> {
  const W = 1080, n = rows.length, big = n > 6, rowH = big ? 96 : 146, gap = big ? 10 : 14, top = 396, foot = 170, H = top + n * (rowH + gap) + 16 + foot + 40;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d') as CanvasRenderingContext2D;
  const up = m.kind === 'gainers', down = m.kind === 'losers', acc = up ? GREEN : down ? RED : GOLD, title = up ? 'TOP 5 GAINERS' : down ? 'TOP 5 LOSERS' : 'TOP 10 BY VOLUME';
  backdrop(c, W, H, acc);
  c.textBaseline = 'middle'; c.textAlign = 'left'; c.fillStyle = INK; c.font = `900 58px ${F}`; c.fillText(title, 72, 92);
  c.fillStyle = MUT; c.font = `600 23px ${F}`; c.fillText(`LAST 24H  ·  STARSKY MARKETS  ·  ${m.network.toUpperCase()}`, 72, 150); brand(c, W, 62);
  c.fillStyle = 'rgba(255,255,255,.12)'; c.fillRect(24, 186, W - 48, 2);
  // stat tiles
  const tw = (W - 120 - 42) / 4;
  m.tiles.slice(0, 4).forEach(([k, v], i) => { const x = 60 + i * (tw + 14); rr(c, x, 214, tw, 116, 24); c.fillStyle = i === 0 ? hexA(acc, 0.12) : '#121719'; c.fill(); c.strokeStyle = i === 0 ? hexA(acc, 0.55) : 'rgba(255,255,255,.14)'; c.lineWidth = 2; c.stroke(); c.textAlign = 'center'; c.fillStyle = MUT; c.font = `700 16px ${F}`; c.fillText(k, x + tw / 2, 246); c.fillStyle = i === 0 ? acc : INK; fit(c, v, 28, tw - 24, 800); c.fillText(v, x + tw / 2, 291); });
  // column headers
  c.font = `700 15px ${F}`; c.fillStyle = '#6e7580'; c.textAlign = 'left'; c.fillText('RANK', 96, 372); c.fillText('TOKEN', 312, 372); c.textAlign = 'center'; c.fillText(m.kind === 'volume' ? 'SHARE OF VOLUME' : '7D CHANGE', 660, 372); c.textAlign = 'right'; c.fillText(m.kind === 'volume' ? '24H VOLUME · PRICE' : '24H CHANGE · PRICE', W - 92, 372);
  const maxV = Math.max(...rows.map(r => r.volN), 1e-12), totV = rows.reduce((s, r) => s + r.volN, 0) || 1;
  for (let i = 0; i < n; i++) {
    const r = rows[i], y = top + i * (rowH + gap), mid = y + rowH / 2, R = big ? 28 : 36;
    rr(c, 60, y, W - 120, rowH, big ? 22 : 28); c.fillStyle = '#121719'; c.fill(); c.strokeStyle = 'rgba(255,255,255,.14)'; c.lineWidth = 2; c.stroke();
    // rank
    c.beginPath(); c.arc(122, mid, big ? 22 : 30, 0, 7); c.fillStyle = hexA(acc, 0.2); c.fill(); c.strokeStyle = hexA(acc, 0.65); c.stroke(); c.fillStyle = acc; c.textAlign = 'center'; c.font = `800 ${big ? 22 : 30}px ${F}`; c.fillText(String(i + 1), 122, mid + 1);
    await badge(c, 204, mid, R, r.name, r.key, r.icon);
    c.textAlign = 'left'; c.fillStyle = INK; fit(c, r.name, big ? 26 : 32, 250, 800); c.fillText(r.name, 258 + (big ? 0 : 14), mid - (big ? 12 : 16));
    c.fillStyle = MUT; fit(c, r.sub, 15, 250, 500); c.fillText(r.sub, 258 + (big ? 0 : 14), mid + (big ? 14 : 18));
    if (m.kind === 'volume') {
      const bx = 540, bw = 220, share = r.volN / totV; rr(c, bx, mid - 8, bw, 16, 8); c.fillStyle = 'rgba(255,255,255,.1)'; c.fill(); rr(c, bx, mid - 8, Math.max(10, (bw * r.volN) / maxV), 16, 8); const g = c.createLinearGradient(bx, 0, bx + bw, 0); g.addColorStop(0, '#b45309'); g.addColorStop(1, GOLD); c.fillStyle = g; c.fill();
      c.textAlign = 'center'; c.fillStyle = '#c9ced8'; c.font = `700 ${big ? 16 : 18}px ${F}`; c.fillText((share * 100).toFixed(share < 0.1 ? 1 : 0) + '%', bx + bw / 2, mid + (big ? 24 : 30));
    } else { c.textAlign = 'center'; c.fillStyle = tone(r.chg7); c.font = `800 ${big ? 24 : 30}px ${F}`; c.fillText(pct(r.chg7, 1), 660, mid - 6); c.fillStyle = MUT; c.font = `600 15px ${F}`; c.fillText('past week', 660, mid + 24); }
    // right block
    c.textAlign = 'right';
    if (m.kind === 'volume') { c.fillStyle = INK; fit(c, r.vol, big ? 26 : 32, 190, 900); c.fillText(r.vol, W - 92, mid - (big ? 12 : 16)); c.fillStyle = tone(r.chg); c.font = `700 ${big ? 16 : 19}px ${F}`; c.fillText(`${pct(r.chg)}  ·  ${r.price}`, W - 92, mid + (big ? 16 : 22)); }
    else { const t = pct(r.chg); c.font = `900 ${big ? 24 : 30}px ${F}`; const pw = c.measureText(t).width + 40; rr(c, W - 92 - pw, mid - 36, pw, 40, 20); c.fillStyle = hexA(acc, 0.22); c.fill(); c.strokeStyle = hexA(acc, 0.65); c.stroke(); c.fillStyle = acc; c.textAlign = 'center'; c.fillText(t, W - 92 - pw / 2, mid - 15); c.textAlign = 'right'; c.fillStyle = '#c9ced8'; c.font = `700 19px ${F}`; c.fillText(r.price + (r.vol ? `  ·  vol ${r.vol}` : ''), W - 92, mid + 28); }
    // bottom accent
    if (m.kind !== 'volume') { const wBar = (W - 126) * Math.min(1, Math.abs(r.chg || 0) / Math.max(1e-9, Math.abs(rows[0].chg || 1))); rr(c, 63, y + rowH - 12, Math.max(14, wBar * 0.94), 3, 1.5); c.fillStyle = acc; c.fill(); }
  }
  // footer with QR
  const fy = top + n * (rowH + gap) + 6, fh = H - 60 - fy; rr(c, 60, fy, W - 120, fh, 30); c.fillStyle = '#121719'; c.fill(); c.strokeStyle = 'rgba(255,255,255,.14)'; c.lineWidth = 2; c.stroke();
  const qs = fh - 44; rr(c, 84 - 8, fy + 22 - 8, qs + 16, qs + 16, 18); c.fillStyle = '#f4f7fb'; c.fill(); await qrSmall(c, m.link, 84, fy + 22, qs);
  const tx = 84 + qs + 36, cy = fy + fh / 2; c.textAlign = 'left'; c.fillStyle = INK; c.font = `800 34px ${F}`; c.fillText('Trade these on Starsky', tx, cy - 40); c.fillStyle = '#c0c6d0'; c.font = `600 22px ${F}`; c.fillText('Scan the code or visit starsky-luma.org', tx, cy + 4);
  c.fillStyle = '#6e7580'; c.font = `500 15px ${F}`; c.fillText(`Prices from on-chain pools · ${m.asOf} · digital assets are volatile and may result in loss. Not financial advice.`, tx, cy + 44, W - 60 - tx - 24);
  return png(cv);
}

export async function drawPool(d: PoolCard): Promise<Blob> {
  const W = 1200, H = 675, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d') as CanvasRenderingContext2D, acc = d.chg24 != null && d.chg24 < 0 ? RED : GREEN;
  backdrop(c, W, H, acc);
  c.textBaseline = 'middle'; c.textAlign = 'left'; c.fillStyle = GOLD; c.font = `800 17px ${F}`; c.fillText('AMM LIQUIDITY POOL', 72, 74); brand(c, W, 44);
  await badge(c, 118, 168, 46, d.a, d.keyA, d.iconA); await badge(c, 184, 168, 46, d.b, d.keyB, d.iconB);
  c.fillStyle = INK; fit(c, `${d.a} / ${d.b}`, 58, 520, 900); c.fillText(`${d.a} / ${d.b}`, 256, 150); c.fillStyle = MUT; c.font = `600 22px ${F}`; c.fillText(`Trading fee ${d.fee}%  ·  ${d.network}  ·  ${d.asOf}`, 256, 196);
  // price block
  c.fillStyle = MUT; c.font = `700 15px ${F}`; c.fillText('PRICE', 72, 262); const g = c.createLinearGradient(72, 0, 560, 0); g.addColorStop(0, '#fff'); g.addColorStop(1, acc); c.fillStyle = g; fit(c, d.price, 76, 520, 900); c.fillText(d.price, 72, 322);
  c.fillStyle = '#c9ced8'; c.font = `600 21px ${F}`; c.fillText(d.priceUnit, 72, 372);
  const chip = (t: string, v: number | null, x: number) => { const s = `${t} ${pct(v)}`; c.font = `800 20px ${F}`; const w = c.measureText(s).width + 34; rr(c, x, 400, w, 40, 20); c.fillStyle = hexA(v == null ? '#8b929e' : v >= 0 ? '#4ade80' : '#f87171', 0.2); c.fill(); c.fillStyle = tone(v); c.textAlign = 'center'; c.fillText(s, x + w / 2, 421); c.textAlign = 'left'; return w; };
  const w1 = chip('24h', d.chg24, 72); chip('7d', d.chg7, 72 + w1 + 12);
  // reserves
  rr(c, 72, 466, 470, 94, 22); c.fillStyle = 'rgba(255,255,255,.06)'; c.fill(); c.strokeStyle = 'rgba(255,255,255,.14)'; c.lineWidth = 1.5; c.stroke();
  c.fillStyle = MUT; c.font = `700 13px ${F}`; c.fillText('INSIDE THE POOL', 92, 488); c.fillStyle = INK; fit(c, `${d.resA} ${d.a}`, 24, 430, 800); c.fillText(`${d.resA} ${d.a}`, 92, 517); fit(c, `${d.resB} ${d.b}`, 24, 430, 800); c.fillText(`${d.resB} ${d.b}`, 92, 546);
  // stats grid
  const stats: [string, string, string?][] = [['VALUE IN POOL', d.tvl], ['24H VOLUME', d.vol], ['FEES 24H', d.fees], ['APR ESTIMATE', d.apr, GREEN], ['SWAPS 24H', d.swaps], ['LP HOLDERS', d.lp]];
  stats.forEach(([k, v, col], i) => { const x = 600 + (i % 2) * 288, y = 150 + Math.floor(i / 2) * 130; rr(c, x, y, 270, 112, 22); c.fillStyle = 'rgba(255,255,255,.07)'; c.fill(); c.strokeStyle = 'rgba(255,255,255,.14)'; c.lineWidth = 1.5; c.stroke(); c.fillStyle = MUT; c.font = `700 14px ${F}`; c.fillText(k, x + 22, y + 30); c.fillStyle = col || INK; fit(c, v, 34, 226, 900); c.fillText(v, x + 22, y + 74); });
  // QR + footer
  rr(c, 600, 548, 90, 90, 14); c.fillStyle = '#fff'; c.fill(); await qrSmall(c, d.link, 608, 556, 74);
  c.fillStyle = INK; c.font = `800 22px ${F}`; c.fillText('Add liquidity on Starsky', 708, 576); c.fillStyle = '#c0c6d0'; c.font = `600 17px ${F}`; c.fillText('Scan the code or visit starsky-luma.org', 708, 604);
  c.fillStyle = '#6e7580'; c.font = `500 13px ${F}`; c.fillText('Pool figures from on-chain data · liquidity providers can lose value · not financial advice.', 72, H - 52);
  return png(cv);
}

// ---- one token, with the full market picture (and the holder's position when there is one) ----
export interface TokenCard { name: string; sub: string; key: string; icon: string; native: string; price: string; priceNative: string; usdPerNative: string; chg: Record<string, number | null>; supply: string; mcap: string; tvl: string; pooled: string; vol: string; pools: string; poolLines: { name: string; tvl: string; share: string; shareN: number }[]; pos?: { amount: string; value: string; avg: string; pnl: string; pnlPct: string; pnlTone: number | null; realized: string; share: number }; link: string; asOf: string; network: string; isNative: boolean }
export async function drawTokenCard(d: TokenCard): Promise<Blob> {
  const W = 1200, hasPos = !!d.pos, H = hasPos ? 1040 : 900, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d') as CanvasRenderingContext2D;
  const [c1, c2] = tint(d.key, d.name), acc = d.chg['24h'] != null && (d.chg['24h'] as number) < 0 ? RED : GREEN;
  backdrop(c, W, H, c2); c.textBaseline = 'middle';
  const T = (t: string, x: number, y: number, px: number, col = INK, wt = 700, al: CanvasTextAlign = 'left', max = 0) => { c.font = `${wt} ${px}px ${F}`; c.fillStyle = col; c.textAlign = al; if (max) fit(c, t, px, max, wt); c.fillText(t, x, y); c.textAlign = 'left'; };
  const box = (x: number, y: number, w: number, h: number, r = 22, f = '#121719') => { rr(c, x, y, w, h, r); c.fillStyle = f; c.fill(); c.strokeStyle = 'rgba(255,255,255,.14)'; c.lineWidth = 2; c.stroke(); };
  T(d.isNative ? 'NATIVE COIN' : 'TOKEN', 72, 70, 17, GOLD, 800); brand(c, W, 40);
  await badge(c, 136, 178, 62, d.name, d.key, d.icon);
  T(d.name, 224, 156, 62, INK, 900, 'left', 520); T(d.sub, 224, 208, 22, MUT, 600, 'left', 520);
  // price
  T(`PRICE  ·  ${d.asOf}`, 72, 296, 15, MUT, 800); const g = c.createLinearGradient(72, 0, 600, 0); g.addColorStop(0, '#fff'); g.addColorStop(1, c2); c.fillStyle = g; c.font = `900 80px ${F}`; fit(c, d.price, 80, 560, 900); c.textAlign = 'left'; c.fillText(d.price, 72, 362);
  T(`${d.priceNative} ${d.native}   ·   1 ${d.native} = ${d.usdPerNative}`, 72, 418, 21, '#c9ced8', 600, 'left', 600);
  // change pills
  ['1h', '24h', '7d', 'all'].forEach((k, i) => { const v = d.chg[k] ?? null, x = 72 + i * 150; box(x, 448, 138, 78, 18, hexA(v == null ? '#8b929e' : v >= 0 ? '#4ade80' : '#f87171', 0.13)); T(k === 'all' ? 'SINCE START' : k.toUpperCase(), x + 69, 472, 13, MUT, 800, 'center'); T(pct(v, 1), x + 69, 505, 26, tone(v), 900, 'center'); });
  // stats grid right
  const st: [string, string, string?][] = [['MARKET CAP', d.mcap], ['SUPPLY', d.supply], ['VALUE IN POOLS', d.tvl], ['% OF SUPPLY POOLED', d.pooled], ['24H VOLUME', d.vol], ['AMM POOLS', d.pools]];
  st.forEach(([k, v], i) => { const x = 700 + (i % 2) * 238, y = 270 + Math.floor(i / 2) * 100; box(x, y, 224, 88, 18); T(k, x + 18, y + 24, 12, MUT, 800); T(v, x + 18, y + 58, 28, INK, 900, 'left', 190); });
  // pool breakdown
  let y = 580; T('WHERE IT TRADES', 72, y, 17, INK, 800); T('share of the token held in each pool', 300, y, 15, MUT, 600);
  const pl = d.poolLines.slice(0, 5); const pm = Math.max(1e-9, ...pl.map(p => p.shareN));
  if (!pl.length) T('No AMM pool holds this token yet.', 72, y + 52, 19, MUT, 500);
  pl.forEach((p, i) => { const yy = y + 48 + i * 40; T(p.name, 72, yy, 20, '#e6e9f0', 700, 'left', 330); rr(c, 420, yy - 8, 460, 16, 8); c.fillStyle = 'rgba(255,255,255,.09)'; c.fill(); rr(c, 420, yy - 8, Math.max(10, 460 * p.shareN / pm), 16, 8); const gg = c.createLinearGradient(420, 0, 880, 0); gg.addColorStop(0, c1); gg.addColorStop(1, c2); c.fillStyle = gg; c.fill(); T(p.tvl, W - 72, yy, 20, INK, 700, 'right'); T(p.share, 920, yy, 17, MUT, 600, 'left'); });
  y = 580 + 48 + 5 * 40 + 24;
  if (d.pos) {
    const P = d.pos; box(72, y, W - 144, 160, 24, hexA(c2, 0.1)); T('YOUR POSITION', 100, y + 28, 14, GOLD, 800);
    const cols: [string, string, string?][] = [['YOU HOLD', P.amount], ['VALUE', P.value], ['AVERAGE COST', P.avg], ['PROFIT / LOSS', P.pnl, P.pnlTone == null ? INK : P.pnlTone >= 0 ? GREEN : RED], ['REALIZED', P.realized]];
    cols.forEach(([k, v, col], i) => { const x = 100 + i * 208; T(k, x, y + 70, 12, MUT, 800); T(v, x, y + 108, 25, col || INK, 900, 'left', 196); if (i === 3) T(P.pnlPct, x, y + 138, 16, col || MUT, 700, 'left', 196); });
    y += 184;
  }
  // footer
  const fh = H - 56 - y; box(72, y, W - 144, fh, 24); const qs = fh - 36; rr(c, 96 - 6, y + 18 - 6, qs + 12, qs + 12, 12); c.fillStyle = '#f4f7fb'; c.fill(); await qrSmall(c, d.link, 96, y + 18, qs);
  T(`Trade ${d.name} on Starsky`, 96 + qs + 28, y + fh / 2 - 14, 28, INK, 800, 'left', 760); T('Scan the code or visit starsky-luma.org', 96 + qs + 28, y + fh / 2 + 20, 18, '#c0c6d0', 600);
  T(`${d.network}  ·  prices from on-chain pools  ·  not financial advice`, W - 96, y + fh - 14, 13, '#6e7580', 500, 'right');
  return png(cv);
}
