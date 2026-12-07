// Share card for one token on the Portfolio: price, holding, value, cost, profit and loss, drawn like the Sportsbook cards.
import QRCode from 'qrcode';
import * as SH from './sportsshare.ts';
const { bg2, rr, F, hexA, fit, chip, png } = SH;
export interface ShToken { name: string; issuer: string; native: string; amount: string; value: string; valueUsd: string; priceNative: string; priceUsd: string; usdPerNative: string; avg: string; unreal: string; unrealPct: string; unrealTone: 'win' | 'lose' | 'flat'; realized: string; share: number; asOf: string; link: string; c1: string; c2: string; isNative: boolean }
export const tokColors = (key: string): [string, string] => { let h = 7; for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0; const a = h % 360, b = (a + 70 + (h >> 9) % 80) % 360; const hs = (x: number) => { const k = (n: number) => (n + x / 30) % 12, f = (n: number) => 0.5 - 0.42 * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))); return '#' + [f(0), f(8), f(4)].map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join(''); }; return [hs(a), hs(b)]; };
export async function drawToken(d: ShToken): Promise<Blob> {
  const W = 1200, H = 675, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d') as CanvasRenderingContext2D;
  bg2(c, W, H, d.c1, d.c2, null, null, 'Portfolio');
  const tone = d.unrealTone === 'win' ? '#34f5a4' : d.unrealTone === 'lose' ? '#ff5c6c' : '#aab2dc';
  chip(c, d.isNative ? 'NATIVE COIN' : 'TOKEN', W - 80 - 104, 62, d.c2, 19);
  try { const q = document.createElement('canvas'); await QRCode.toCanvas(q, d.link, { margin: 0, width: 78, color: { dark: '#0b0f26', light: '#ffffff' } }); rr(c, W - 158 - 6, 56 - 6, 90, 90, 12); c.fillStyle = '#fff'; c.fill(); c.drawImage(q, W - 158, 56, 78, 78); } catch { /* */ }
  // big badge
  const bx = 190, by = 300, r = 92; c.save(); c.beginPath(); c.arc(bx, by, r, 0, 7); const g = c.createLinearGradient(bx - r, by - r, bx + r, by + r); g.addColorStop(0, d.c1); g.addColorStop(1, d.c2); c.fillStyle = g; c.shadowColor = d.c2; c.shadowBlur = 40; c.fill(); c.restore(); c.lineWidth = 4; c.strokeStyle = 'rgba(255,255,255,.7)'; c.beginPath(); c.arc(bx, by, r, 0, 7); c.stroke();
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#fff'; c.font = `900 ${d.name.length > 3 ? 54 : 70}px ${F}`; c.fillText(d.name.slice(0, 4).toUpperCase(), bx, by + 3);
  fit(c, d.name, 40, 330, 800); c.fillStyle = '#fff'; c.fillText(d.name, bx, 436); c.fillStyle = '#c3c9ee'; fit(c, d.issuer, 17, 330, 600); c.fillText(d.issuer, bx, 470); c.textAlign = 'left';
  // price block
  const px = 380; c.fillStyle = '#aab2dc'; c.font = `800 15px ${F}`; c.fillText(`PRICE · ${d.asOf}`, px, 180);
  const pg = c.createLinearGradient(px, 200, px + 500, 280); pg.addColorStop(0, '#fff'); pg.addColorStop(1, hexA(d.c2, 1)); c.fillStyle = pg; fit(c, d.priceUsd, 84, 520, 900); c.fillText(d.priceUsd, px, 238);
  c.fillStyle = '#c9d0f5'; fit(c, `${d.priceNative} ${d.native} · 1 ${d.native} = ${d.usdPerNative}`, 22, 520, 700); c.fillText(`${d.priceNative} ${d.native} · 1 ${d.native} = ${d.usdPerNative}`, px, 292);
  // stats grid
  const stat = (k: string, v: string, s: string, x: number, y: number, col = '#fff') => { rr(c, x, y, 250, 108, 18); c.fillStyle = 'rgba(255,255,255,.075)'; c.fill(); c.strokeStyle = 'rgba(255,255,255,.16)'; c.lineWidth = 1.5; c.stroke(); c.fillStyle = '#aab2dc'; c.font = `800 13px ${F}`; c.fillText(k, x + 18, y + 22); c.fillStyle = col; fit(c, v, 28, 215, 800); c.fillText(v, x + 18, y + 55); c.fillStyle = '#9fe9c8'; fit(c, s, 16, 215, 700); c.fillText(s, x + 18, y + 85); };
  const gy = 330, gx = px; stat('YOU HOLD', d.amount, d.value ? '≈ ' + d.value : '', gx, gy); stat('VALUE', d.valueUsd, d.value, gx + 264, gy); stat('AVERAGE COST', d.avg, d.isNative ? '' : 'per token, in ' + d.native, gx + 528, gy);
  stat('PROFIT / LOSS', d.unreal, d.unrealPct, gx, gy + 122, tone); stat('REALIZED', d.realized, 'from sales', gx + 264, gy + 122); 
  // share ring
  const rx = gx + 528 + 125, ry = gy + 122 + 54, rr_ = 40, pct = Math.max(0, Math.min(100, d.share)); rr(c, gx + 528, gy + 122, 250, 108, 18); c.fillStyle = 'rgba(255,255,255,.075)'; c.fill(); c.strokeStyle = 'rgba(255,255,255,.16)'; c.stroke();
  c.lineWidth = 12; c.strokeStyle = 'rgba(255,255,255,.14)'; c.beginPath(); c.arc(rx - 62, ry, rr_ - 6, 0, 7); c.stroke(); c.strokeStyle = d.c2; c.lineCap = 'round'; c.beginPath(); c.arc(rx - 62, ry, rr_ - 6, -Math.PI / 2, -Math.PI / 2 + pct / 100 * Math.PI * 2); c.stroke(); c.lineCap = 'butt';
  c.fillStyle = '#fff'; c.textAlign = 'center'; c.font = `800 17px ${F}`; c.fillText(Math.round(pct) + '%', rx - 62, ry); c.textAlign = 'left'; c.fillStyle = '#aab2dc'; c.font = `800 13px ${F}`; c.fillText('OF PORTFOLIO', rx - 8, ry - 10); c.fillStyle = '#fff'; c.font = `700 16px ${F}`; c.fillText('by value', rx - 8, ry + 12);
  c.fillStyle = 'rgba(210,216,245,.75)'; c.font = `500 15px ${F}`; c.fillText('Prices from on-chain pools at the time of sharing · not financial advice', 90, H - 46); c.textAlign = 'right'; c.fillStyle = '#62f2b4'; c.font = `800 18px ${F}`; c.fillText('starsky-luma.org', W - 90, H - 46); c.textAlign = 'left';
  return png(cv);
}
