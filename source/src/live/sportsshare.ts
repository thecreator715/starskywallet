// Share cards for the Sportsbook: a 1200x675 PNG (the size X shows in full) of a game's odds or of a bet slip, shared to X or LUMA Social with a link back to the page.
import { ctx } from './ctx.ts';
import { ipfsAdd } from './nft.ts';
import { esc } from './util.ts';
import QRCode from 'qrcode';

export interface ShTeam { name: string; abbr: string; logo: string; rec: string; score: number | null; color: string }
export interface ShPrice { line: string; p: string; am: string }
export interface ShOpen { label: string; stake: string; stakeUsd: string; price: string; toWin: string; toWinUsd: string; kind: string; parlay: number }
export interface ShGame { id: string; sport: string; ico: string; title: string; when: string; whenLong: string; state: 'pre' | 'in' | 'post'; detail: string; away: ShTeam; home: ShTeam; ml: [ShPrice, ShPrice] | null; sp: [ShPrice, ShPrice] | null; tot: [ShPrice, ShPrice] | null; chance: [number, number] | null; accent: string; fmt: string; open: ShOpen[]; openMore: number; lumaPx: string }
export interface ShLeg { label: string; match: string; kind: string; price: string; res: string; color: string; logo: string; status: string; g: { away: ShTeam; home: ShTeam; state: 'pre' | 'in' | 'post'; detail: string } | null }
export interface ShBet { id: string; asset: string; stake: string; priceTxt: string; toWin: string; payout: string; status: string; tone: 'win' | 'lose' | 'open' | 'push'; when: string; legs: ShLeg[]; link: string; chance: string; settled: string; american: string; stakeUsd: string; toWinUsd: string; payoutUsd: string; lumaPx: string }
export const linkFor = (gameId: string) => 'https://www.starsky-luma.org/#sb=' + gameId;
export const rr = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); };
export const F = '-apple-system, "SF Pro Display", Inter, "Segoe UI", Helvetica, Arial, sans-serif';
export const hiRes = (u: string) => u.replace(/\/scoreboard\//, '/').replace(/([?&])w=\d+/, '$1w=500').replace(/([?&])h=\d+/, '$1h=500');
export const img = (u0: string) => new Promise<HTMLImageElement | null>(res => { if (!u0) return res(null); const u = hiRes(u0); const i0 = new Image(); void i0; const i = new Image(); i.crossOrigin = 'anonymous'; i.referrerPolicy = 'no-referrer'; const t = setTimeout(() => res(null), 4000); i.onload = () => { clearTimeout(t); res(i); }; i.onerror = () => { clearTimeout(t); res(null); }; i.onerror = () => { if (u !== u0) { const j = new Image(); j.crossOrigin = 'anonymous'; j.referrerPolicy = 'no-referrer'; j.onload = () => { clearTimeout(t); res(j); }; j.onerror = () => { clearTimeout(t); res(null); }; j.src = u0; } else { clearTimeout(t); res(null); } }; i.src = u; });
function frame(c: CanvasRenderingContext2D, W: number, H: number, a: string, b: string) {
  let g: CanvasGradient = c.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#070a18'); g.addColorStop(1, '#17103b'); c.fillStyle = g; c.fillRect(0, 0, W, H);
  for (const [x, y, r, col] of [[1000, 60, 560, b + '55'], [110, 640, 520, a + '44'], [900, 620, 360, a + '22']] as const) { const rg = c.createRadialGradient(x, y, 0, x, y, r); rg.addColorStop(0, col); rg.addColorStop(1, 'transparent'); c.fillStyle = rg; c.fillRect(0, 0, W, H); }
  let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; for (let i = 0; i < 90; i++) { c.fillStyle = `rgba(255,255,255,${(0.08 + rnd() * 0.35).toFixed(2)})`; c.beginPath(); c.arc(rnd() * W, rnd() * H, rnd() * 1.6 + 0.3, 0, 7); c.fill(); }
  rr(c, 36, 36, W - 72, H - 72, 34); c.fillStyle = 'rgba(12,15,40,0.64)'; c.fill(); c.lineWidth = 2.5; g = c.createLinearGradient(36, 36, W, H); g.addColorStop(0, a + 'cc'); g.addColorStop(1, b + 'cc'); c.strokeStyle = g; c.stroke();
  c.beginPath(); c.arc(92, 92, 13, 0, 7); c.fillStyle = '#62f2b4'; c.fill(); c.beginPath(); c.arc(92, 92, 24, 0, 7); c.lineWidth = 4; c.strokeStyle = '#8b7cff'; c.stroke();
  c.textBaseline = 'middle'; c.fillStyle = '#f2f4ff'; c.font = `800 28px ${F}`; c.fillText('STARSKY', 130, 84); c.fillStyle = '#9aa3d0'; c.font = `600 17px ${F}`; c.fillText('LUMA Sportsbook', 130, 111);
}
async function qr(c: CanvasRenderingContext2D, url: string, x: number, y: number, cap = 'Scan to open') { try { const q = document.createElement('canvas'); await QRCode.toCanvas(q, url, { margin: 1, width: 132, color: { dark: '#0b0f26', light: '#ffffff' } }); rr(c, x, y, 152, 180, 16); c.fillStyle = '#fff'; c.fill(); c.drawImage(q, x + 10, y + 10, 132, 132); c.fillStyle = '#0b0f26'; c.font = `700 14px ${F}`; c.textAlign = 'center'; c.fillText(cap, x + 76, y + 160); c.textAlign = 'left'; } catch { /* */ } }
export function badge(c: CanvasRenderingContext2D, im: HTMLImageElement | null, t: { abbr: string; color: string }, cx: number, cy: number, r: number) {
  c.save(); c.beginPath(); c.arc(cx, cy, r, 0, 7); c.fillStyle = 'rgba(255,255,255,.08)'; c.fill(); c.lineWidth = 3; c.strokeStyle = t.color; c.shadowColor = t.color; c.shadowBlur = 24; c.stroke(); c.restore();
  if (im) { c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high'; const s = r * 1.5, k = Math.min(s / im.width, s / im.height); c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high'; c.drawImage(im, cx - im.width * k / 2, cy - im.height * k / 2, im.width * k, im.height * k); } else { c.fillStyle = '#fff'; c.font = `800 ${Math.round(r * 0.6)}px ${F}`; c.textAlign = 'center'; c.fillText(t.abbr.slice(0, 3), cx, cy); c.textAlign = 'left'; }
}
export const png = (cv: HTMLCanvasElement) => new Promise<Blob>((res, rej) => cv.toBlob(b => (b ? res(b) : rej(new Error('Could not draw the image.'))), 'image/png'));
export const hexA = (h: string, a: number) => { const m = /^#?([0-9a-f]{6})$/i.exec(h); if (!m) return `rgba(139,124,255,${a})`; const n = parseInt(m[1], 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
export function fit(c: CanvasRenderingContext2D, t: string, px: number, max: number, wt = 800) { let z = px; c.font = `${wt} ${z}px ${F}`; while (c.measureText(t).width > max && z > 12) { z -= 1; c.font = `${wt} ${z}px ${F}`; } return t; }
/** the card background: the two team colors fade into each other left to right, under a dark veil, with glows, sheen and the logos as a faint watermark */
export function bg2(c: CanvasRenderingContext2D, W: number, H: number, ca: string, cb: string, ia: HTMLImageElement | null, ib: HTMLImageElement | null, sub = 'LUMA Sportsbook') {
  c.fillStyle = '#05070f'; c.fillRect(0, 0, W, H);
  let g: CanvasGradient = c.createLinearGradient(0, 0, W, 0); g.addColorStop(0, hexA(ca, .95)); g.addColorStop(.5, 'rgba(18,14,44,.9)'); g.addColorStop(1, hexA(cb, .95)); c.fillStyle = g; c.fillRect(0, 0, W, H);
  g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, 'rgba(5,7,15,.35)'); g.addColorStop(.55, 'rgba(5,7,15,.62)'); g.addColorStop(1, 'rgba(5,7,15,.9)'); c.fillStyle = g; c.fillRect(0, 0, W, H);
  for (const [x, y, r, col] of [[160, 230, 520, hexA(ca, .55)], [1040, 230, 520, hexA(cb, .55)], [600, 700, 520, 'rgba(124,108,255,.18)']] as const) { const rg = c.createRadialGradient(x, y, 0, x, y, r); rg.addColorStop(0, col); rg.addColorStop(1, 'transparent'); c.fillStyle = rg; c.fillRect(0, 0, W, H); }
  for (const [im, cx] of [[ia, 210], [ib, 990]] as const) if (im) { c.save(); c.globalAlpha = .09; const k = Math.min(520 / im.width, 520 / im.height); c.drawImage(im, cx - im.width * k / 2, 330 - im.height * k / 2, im.width * k, im.height * k); c.restore(); }
  c.save(); c.globalAlpha = .06; for (let i = -H; i < W; i += 26) { c.beginPath(); c.moveTo(i, H); c.lineTo(i + H, 0); c.lineWidth = 1; c.strokeStyle = '#fff'; c.stroke(); } c.restore();
  let seed = 9; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; for (let i = 0; i < 80; i++) { c.fillStyle = `rgba(255,255,255,${(0.08 + rnd() * 0.32).toFixed(2)})`; c.beginPath(); c.arc(rnd() * W, rnd() * H, rnd() * 1.5 + 0.3, 0, 7); c.fill(); }
  rr(c, 30, 30, W - 60, H - 60, 34); c.fillStyle = 'rgba(8,10,28,0.5)'; c.fill(); c.lineWidth = 3; g = c.createLinearGradient(30, 0, W - 30, 0); g.addColorStop(0, hexA(ca, 1)); g.addColorStop(.5, 'rgba(255,255,255,.55)'); g.addColorStop(1, hexA(cb, 1)); c.strokeStyle = g; c.stroke();
  c.beginPath(); c.arc(86, 84, 12, 0, 7); c.fillStyle = '#62f2b4'; c.fill(); c.beginPath(); c.arc(86, 84, 22, 0, 7); c.lineWidth = 4; c.strokeStyle = '#8b7cff'; c.stroke(); c.textBaseline = 'middle'; c.fillStyle = '#f2f4ff'; c.font = `800 26px ${F}`; c.fillText('STARSKY', 122, 76); c.fillStyle = '#b4bbe3'; c.font = `600 16px ${F}`; c.fillText(sub, 122, 102);
}
export async function qrSmall(c: CanvasRenderingContext2D, url: string, x: number, y: number, s = 78) { try { const q = document.createElement('canvas'); await QRCode.toCanvas(q, url, { margin: 0, width: s, color: { dark: '#0b0f26', light: '#ffffff' } }); rr(c, x - 6, y - 6, s + 12, s + 12, 12); c.fillStyle = '#fff'; c.fill(); c.drawImage(q, x, y, s, s); } catch { /* */ } }
export function chip(c: CanvasRenderingContext2D, t: string, x: number, y: number, col: string, px = 20) { c.font = `800 ${px}px ${F}`; const w = c.measureText(t).width + 34, h = px + 22; rr(c, x - w, y, w, h, h / 2); c.fillStyle = hexA(col, .18); c.fill(); c.lineWidth = 2; c.strokeStyle = col; c.stroke(); c.fillStyle = col; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(t, x - w / 2, y + h / 2 + 1); c.textAlign = 'left'; return w; }
export async function drawGame(d: ShGame): Promise<Blob> {
  const W = 1200, H = 675, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d') as CanvasRenderingContext2D;
  const [ia, ih] = await Promise.all([img(d.away.logo), img(d.home.logo)]); bg2(c, W, H, d.away.color, d.home.color, ia, ih);
  const hb = d.open.length > 0, by = hb ? 192 : 232, br = hb ? 66 : 80, ny = by + br + 38;
  const tag = (d.ico + ' ' + d.sport + (d.title ? ' · ' + d.title : '')).trim(); chip(c, tag, W - 80 - 104, 62, d.accent, 19);
  await qrSmall(c, linkFor(d.id), W - 80 - 78, 56, 78);
  badge(c, ia, d.away, 230, by, br); badge(c, ih, d.home, 970, by, br);
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#fff'; fit(c, d.away.name, hb ? 34 : 40, 340); c.fillText(d.away.name, 230, ny); fit(c, d.home.name, hb ? 34 : 40, 340); c.fillText(d.home.name, 970, ny);
  c.fillStyle = '#c3c9ee'; c.font = `700 ${hb ? 19 : 22}px ${F}`; c.fillText(d.away.rec || 'Away', 230, ny + (hb ? 28 : 34)); c.fillText(d.home.rec || 'Home', 970, ny + (hb ? 28 : 34));
  const live = d.state === 'in', fin = d.state === 'post';
  if (d.state !== 'pre') { c.fillStyle = '#fff'; c.font = `900 ${hb ? 78 : 96}px ${F}`; c.fillText(String(d.away.score ?? 0), 470, by - 6); c.fillText(String(d.home.score ?? 0), 730, by - 6); c.fillStyle = 'rgba(255,255,255,.5)'; c.font = `900 40px ${F}`; c.fillText('–', 600, by - 8); } else { c.fillStyle = '#fff'; c.font = `900 ${hb ? 54 : 64}px ${F}`; c.fillText('VS', 600, by - 8); }
  if (live) { chip(c, '● LIVE', 600 + 56, by + 40, '#fb7185', 18); c.textAlign = 'center'; c.fillStyle = '#e3e7ff'; c.font = `700 19px ${F}`; c.fillText(d.detail, 600, by + 94); } else { c.textAlign = 'center'; c.fillStyle = fin ? '#fbbf24' : '#e3e7ff'; c.font = `700 ${hb ? 20 : 22}px ${F}`; c.fillText(fin ? 'FINAL' : d.whenLong, 600, by + (hb ? 44 : 52)); }
  c.textAlign = 'left';
  // win chance bar in team colors
  const cy = ny + (hb ? 72 : 76), bx = 90, bw = W - 180;
  if (d.chance) { const pa = Math.max(4, Math.min(96, d.chance[0])); rr(c, bx, cy, bw, 12, 6); c.fillStyle = 'rgba(255,255,255,.12)'; c.fill(); const g = c.createLinearGradient(bx, 0, bx + bw, 0); g.addColorStop(0, d.away.color); g.addColorStop(pa / 100, d.away.color); g.addColorStop(Math.min(1, pa / 100 + .02), d.home.color); g.addColorStop(1, d.home.color); rr(c, bx, cy, bw, 12, 6); c.fillStyle = g; c.fill(); c.fillStyle = '#fff'; c.beginPath(); c.arc(bx + bw * pa / 100, cy + 6, 9, 0, 7); c.fill(); c.font = `800 17px ${F}`; c.textBaseline = 'middle'; c.fillText(`${d.away.abbr} ${Math.round(d.chance[0])}% to win`, bx, cy - 16); c.textAlign = 'right'; c.fillText(`${Math.round(d.chance[1])}% ${d.home.abbr}`, bx + bw, cy - 16); c.textAlign = 'left'; }
  // three markets, each side with decimal + American
  const ry = cy + 30, rh = hb ? 112 : 132, gap = 14, bwid = (W - 180 - gap * 2) / 3;
  const mk: Array<[string, ShPrice | null, ShPrice | null, string, string]> = [['WINNER', d.ml ? d.ml[0] : null, d.ml ? d.ml[1] : null, d.away.abbr, d.home.abbr], ['SPREAD', d.sp ? d.sp[0] : null, d.sp ? d.sp[1] : null, d.away.abbr, d.home.abbr], ['TOTAL', d.tot ? d.tot[0] : null, d.tot ? d.tot[1] : null, 'Over', 'Under']];
  mk.forEach((m, i) => { const x = 90 + i * (bwid + gap); rr(c, x, ry, bwid, rh, 20); c.fillStyle = 'rgba(255,255,255,.075)'; c.fill(); c.strokeStyle = 'rgba(255,255,255,.16)'; c.lineWidth = 1.5; c.stroke(); c.fillStyle = '#aab2dc'; c.font = `800 14px ${F}`; c.textBaseline = 'middle'; c.fillText(m[0], x + 20, ry + 20);
    ([[m[1], m[3], d.away.color], [m[2], m[4], d.home.color]] as const).forEach(([p, nm, col], k) => { const yy = ry + 48 + k * ((rh - 58) / 2); c.fillStyle = col; c.beginPath(); c.arc(x + 26, yy, 5, 0, 7); c.fill(); c.fillStyle = '#fff'; c.font = `800 ${hb ? 20 : 23}px ${F}`; c.fillText(p ? ((i ? p.line + ' ' : nm + ' ')).trim() : nm, x + 40, yy, 150); c.textAlign = 'right'; c.font = `900 ${hb ? 23 : 27}px 'SF Mono', Menlo, monospace`; c.fillStyle = '#fff'; c.fillText(p ? p.p : '–', x + bwid - 92, yy); c.fillStyle = '#c4b5fd'; c.font = `700 ${hb ? 16 : 18}px ${F}`; c.fillText(p ? p.am : '', x + bwid - 20, yy); c.textAlign = 'left'; }); });
  // open bets on this game
  if (hb) { const yy = ry + rh + 14, bh = 78, n = Math.min(3, d.open.length), cw = (W - 180 - gap * (n - 1)) / n; c.textBaseline = 'middle'; d.open.slice(0, 3).forEach((o, i) => { const x = 90 + i * (cw + gap); rr(c, x, yy, cw, bh, 18); const g = c.createLinearGradient(x, 0, x + cw, 0); g.addColorStop(0, 'rgba(124,156,255,.28)'); g.addColorStop(1, 'rgba(192,132,252,.2)'); c.fillStyle = g; c.fill(); c.strokeStyle = 'rgba(160,180,255,.7)'; c.lineWidth = 2; c.stroke(); c.fillStyle = '#9fb4ff'; c.font = `800 13px ${F}`; c.fillText(o.parlay > 1 ? `MY OPEN ${o.parlay}-LEG PARLAY` : 'MY OPEN BET', x + 18, yy + 19); c.fillStyle = '#fff'; fit(c, o.label, 21, cw - 36); c.fillText(o.label, x + 18, yy + 42); c.fillStyle = '#d6dbff'; const ln = `${o.stake}${o.stakeUsd ? ' (' + o.stakeUsd + ')' : ''} @ ${o.price} · wins ${o.toWin}${o.toWinUsd ? ' (' + o.toWinUsd + ')' : ''}`; fit(c, ln, 16, cw - 36, 700); c.fillText(ln, x + 18, yy + 63); }); if (d.openMore > 0) { c.fillStyle = '#9aa3d0'; c.font = `700 15px ${F}`; c.textAlign = 'right'; c.fillText(`+${d.openMore} more open`, W - 90, yy - 6); c.textAlign = 'left'; } }
  c.textBaseline = 'middle'; c.fillStyle = 'rgba(210,216,245,.75)'; c.font = `500 15px ${F}`; { const ft = `Odds in ${d.fmt} · paid in USD or LUMA${d.lumaPx ? ' · ' + d.lumaPx : ''} · 18+ and where legal`; fit(c, ft, 15, 800, 500); c.fillText(ft, 90, H - 46); } c.textAlign = 'right'; c.fillStyle = '#62f2b4'; c.font = `800 18px ${F}`; c.fillText('starsky-luma.org', W - 90, H - 46); c.textAlign = 'left';
  return png(cv);
}
export async function drawBet(d: ShBet): Promise<Blob> {
  const W = 1200, H = 675, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d') as CanvasRenderingContext2D;
  const tone = { win: '#34f5a4', lose: '#ff5c6c', open: '#8fa8ff', push: '#fbbf24' }[d.tone];
  if (d.legs.length === 1 && d.legs[0].g) {
    const l = d.legs[0], gm = l.g!, [ia, ih] = await Promise.all([img(gm.away.logo), img(gm.home.logo)]);
    bg2(c, W, H, gm.away.color, gm.home.color, ia, ih);
    chip(c, d.status.toUpperCase(), W - 80 - 104, 62, tone, 19); await qrSmall(c, d.link, W - 80 - 78, 56, 78);
    const by = 200, br = 62, ny = by + br + 34;
    badge(c, ia, gm.away, 230, by, br); badge(c, ih, gm.home, 970, by, br);
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#fff';
    fit(c, gm.away.name, 34, 340); c.fillText(gm.away.name, 230, ny); fit(c, gm.home.name, 34, 340); c.fillText(gm.home.name, 970, ny);
    if (gm.state !== 'pre') { c.fillStyle = '#fff'; c.font = `900 82px ${F}`; c.fillText(String(gm.away.score ?? 0), 470, by - 6); c.fillText(String(gm.home.score ?? 0), 730, by - 6); c.fillStyle = 'rgba(255,255,255,.5)'; c.font = `900 38px ${F}`; c.fillText('–', 600, by - 8); } else { c.fillStyle = '#fff'; c.font = `900 58px ${F}`; c.fillText('VS', 600, by - 8); }
    c.fillStyle = gm.state === 'post' ? '#fbbf24' : gm.state === 'in' ? '#fb7185' : '#e3e7ff'; c.font = `800 21px ${F}`; c.fillText(gm.state === 'post' ? 'FINAL' : gm.state === 'in' ? '● LIVE · ' + gm.detail : l.status, 600, by + 56);
    // the pick, glowing in the outcome color
    const pk = (l.res === 'win' ? '✓ ' : l.res === 'lose' ? '✕ ' : '') + l.label + ' · ' + l.price, py = ny + 52; c.font = `900 30px ${F}`; const pw = Math.min(760, c.measureText(pk).width + 70);
    rr(c, 600 - pw / 2, py - 28, pw, 56, 28); c.fillStyle = hexA(tone, .2); c.fill(); c.lineWidth = 2.5; c.strokeStyle = tone; c.stroke(); c.fillStyle = tone; fit(c, pk, 30, pw - 50, 900); c.fillText(pk, 600, py + 1);
    // four glass boxes
    const bx = 90, gap = 14, bw = (W - 180 - gap * 3) / 4, byy = py + 48, bh = 128, tl = d.tone === 'win' ? 'PAID' : d.tone === 'lose' ? 'LOST' : 'TO WIN';
    const box = (i: number, k: string, v: string, u: string, col = '#fff') => { const x = bx + i * (bw + gap); rr(c, x, byy, bw, bh, 20); c.fillStyle = 'rgba(255,255,255,.075)'; c.fill(); c.strokeStyle = 'rgba(255,255,255,.18)'; c.lineWidth = 1.5; c.stroke(); c.textAlign = 'left'; c.fillStyle = '#aab2dc'; c.font = `800 14px ${F}`; c.fillText(k, x + 20, byy + 26); c.fillStyle = col; fit(c, v, 32, bw - 36, 900); c.fillText(v, x + 20, byy + 66); if (u) { c.fillStyle = '#9fe9c8'; fit(c, u, 17, bw - 36, 700); c.fillText(u, x + 20, byy + 100); } };
    box(0, 'STAKE', d.stake, d.stakeUsd ? '≈ ' + d.stakeUsd : '');
    box(1, 'PRICE', d.priceTxt, `${d.american.replace(' American', '')} · ${d.chance} chance`, '#c4b5fd');
    box(2, tl, d.tone === 'lose' ? '−' + d.stake : d.tone === 'win' ? d.payout : d.toWin, d.tone === 'lose' ? (d.stakeUsd ? '≈ ' + d.stakeUsd : '') : d.tone === 'win' ? (d.payoutUsd ? '≈ ' + d.payoutUsd : '') : (d.toWinUsd ? '≈ ' + d.toWinUsd : ''), tone);
    box(3, d.tone === 'open' ? 'PAYS IF IT WINS' : 'PAYOUT', d.tone === 'lose' ? '–' : d.payout, d.tone === 'lose' ? '' : d.payoutUsd ? '≈ ' + d.payoutUsd : '');
    c.textAlign = 'left'; c.fillStyle = 'rgba(210,216,245,.8)'; c.font = `600 15px ${F}`; { const t1 = `${d.when} · Ticket ${d.id.slice(0, 10)}… · ${d.asset}${d.lumaPx ? ' · ' + d.lumaPx : ''}`; fit(c, t1, 15, 820, 600); c.fillText(t1, 90, H - 70); }
    c.fillStyle = 'rgba(210,216,245,.75)'; c.font = `500 15px ${F}`; c.fillText('On-chain ticket · paid in USD or LUMA · 18+ and where legal', 90, H - 46); c.textAlign = 'right'; c.fillStyle = '#62f2b4'; c.font = `800 18px ${F}`; c.fillText('starsky-luma.org', W - 90, H - 46); c.textAlign = 'left';
    return png(cv);
  }
  const shown = d.legs.slice(0, 5), ims = await Promise.all(shown.map(l => img(l.logo))), first = shown[0], last = shown[shown.length - 1];
  bg2(c, W, H, first ? first.color : tone, last && shown.length > 1 ? last.color : '#7c6cff', ims[0], shown.length > 1 ? ims[shown.length - 1] : null);
  chip(c, d.status.toUpperCase(), W - 80 - 104, 62, tone, 19); await qrSmall(c, d.link, W - 80 - 78, 56, 78);
  c.textBaseline = 'middle'; c.fillStyle = '#fff'; c.font = `800 50px ${F}`; c.fillText(d.legs.length > 1 ? d.legs.length + '-leg parlay' : 'Single bet', 80, 176);
  const g = c.createLinearGradient(80, 200, 520, 300); g.addColorStop(0, tone); g.addColorStop(1, '#c4b5fd'); c.fillStyle = g; c.font = `900 96px ${F}`; c.fillText(d.priceTxt, 76, 262); c.fillStyle = '#c9d0f5'; c.font = `700 22px ${F}`; c.fillText(`${d.american} · ${d.chance} chance`, 80, 318);
  const stat = (k: string, v: string, x: number, y: number, col = '#fff', u = '') => { c.fillStyle = '#aab2dc'; c.font = `800 14px ${F}`; c.fillText(k, x, y); c.fillStyle = col; fit(c, v, 30, 200); c.fillText(v, x, y + 34); if (u) { c.fillStyle = '#9fe9c8'; fit(c, '≈ ' + u, 17, 200, 700); c.fillText('≈ ' + u, x, y + 60); } };
  stat('STAKE', d.stake, 80, 366, '#fff', d.stakeUsd); stat(d.tone === 'win' ? 'PAID' : d.tone === 'lose' ? 'LOST' : 'TO WIN', d.tone === 'lose' ? '−' + d.stake : d.tone === 'win' ? d.payout : d.toWin, 300, 366, tone, d.tone === 'lose' ? d.stakeUsd : d.tone === 'win' ? d.payoutUsd : d.toWinUsd); stat(d.tone === 'open' ? 'PAYS IF IT WINS' : 'PAYOUT', d.tone === 'lose' ? '–' : d.payout, 80, 454, '#fff', d.tone === 'lose' ? '' : d.payoutUsd); stat('PICKS SETTLED', d.settled, 300, 452);
  c.fillStyle = '#aab2dc'; c.font = `700 16px ${F}`; c.fillText(`${d.when}${d.lumaPx ? ' · ' + d.lumaPx : ''}`, 80, 542, 400); c.fillText(`Ticket ${d.id.slice(0, 10)}… · ${d.asset}`, 80, 566);
  const lx = 520, ly = 150, rh = shown.length > 4 ? 78 : 92, lw = W - 80 - lx;
  shown.forEach((l, i) => { const y = ly + i * (rh + 10); rr(c, lx, y, lw, rh, 18); c.fillStyle = 'rgba(255,255,255,.075)'; c.fill(); c.strokeStyle = hexA(l.color, .8); c.lineWidth = 2; c.stroke(); badge(c, ims[i], { abbr: l.kind === 'Total' ? (/^over/i.test(l.label) ? 'O' : 'U') : l.label.slice(0, 3), color: l.color }, lx + 46, y + rh / 2, 28); c.fillStyle = '#fff'; fit(c, l.label, 25, lw - 280); c.fillText(l.label, lx + 92, y + rh / 2 - 17); c.fillStyle = '#c3c9ee'; fit(c, l.match + ' · ' + l.kind, 16, lw - 280, 700); c.fillText(l.match + ' · ' + l.kind, lx + 92, y + rh / 2 + 7); c.fillStyle = l.res === 'win' ? '#34f5a4' : l.res === 'lose' ? '#ff6b7a' : '#9fb4ff'; fit(c, l.status, 15, lw - 280, 800); c.fillText(l.status, lx + 92, y + rh / 2 + 28); c.textAlign = 'right'; c.fillStyle = l.res === 'win' ? '#34f5a4' : l.res === 'lose' ? '#ff6b7a' : '#fff'; c.font = `900 30px 'SF Mono', Menlo, monospace`; c.fillText(l.price, lx + lw - 20, y + rh / 2 - 8); c.font = `800 14px ${F}`; c.fillStyle = l.res === 'win' ? '#34f5a4' : l.res === 'lose' ? '#ff6b7a' : '#aab2dc'; c.fillText(l.res === 'win' ? '✓ WON' : l.res === 'lose' ? '✕ LOST' : l.res === 'push' ? '= PUSH' : l.res === 'void' ? '↺ VOID' : 'OPEN', lx + lw - 20, y + rh / 2 + 22); c.textAlign = 'left'; });
  if (d.legs.length > shown.length) { c.fillStyle = '#b4bbe3'; c.font = `700 17px ${F}`; c.fillText('+ ' + (d.legs.length - shown.length) + ' more picks on the ticket', lx + 8, ly + shown.length * (rh + 10) + 14); }
  c.fillStyle = 'rgba(210,216,245,.75)'; c.font = `500 15px ${F}`; c.fillText('On-chain ticket · paid in USD or LUMA · 18+ and where legal', 80, H - 46); c.textAlign = 'right'; c.fillStyle = '#62f2b4'; c.font = `800 18px ${F}`; c.fillText('starsky-luma.org', W - 80, H - 46); c.textAlign = 'left';
  return png(cv);
}
let CUR: { blob: Blob; url: string; text: string; link: string; name: string } | null = null;
const say = (m: string) => { const e = document.getElementById('shr_msg'); if (e) e.textContent = m; };
const save = () => { if (!CUR) return; const a = document.createElement('a'); a.href = CUR.url; a.download = CUR.name; a.click(); };
export async function openShare(title: string, make: () => Promise<Blob>, text: string, link: string, name: string) {
  ctx.modal(`<h2>${esc(title)}</h2><div class="mut" style="padding:1rem">Drawing the card…</div>`);
  try {
    const blob = await make(); if (CUR) URL.revokeObjectURL(CUR.url); CUR = { blob, url: URL.createObjectURL(blob), text, link, name };
    ctx.modal(`<h2 style="margin:0 0 .6rem">${esc(title)}</h2><img src="${CUR.url}" style="width:100%;border-radius:16px;display:block;margin:0 0 .8rem;box-shadow:0 14px 44px #0008,0 0 0 1px #ffffff22" alt="Share card">
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:.55rem">
        <button class="pri acc" style="min-height:3rem;font-weight:800" onclick="window.sbShare.x()">𝕏 &nbsp;Share to X</button>
        <button class="pri" style="min-height:3rem;font-weight:800" onclick="window.sbShare.social(this)">✦ &nbsp;LUMA Social</button>
        <button style="min-height:3rem;font-weight:700" onclick="window.sbShare.copy()">🔗 &nbsp;Copy link</button>
        <button style="min-height:3rem;font-weight:700" onclick="window.sbShare.save()">⬇ &nbsp;Save PNG</button>
        <button style="min-height:3rem;font-weight:700" onclick="window.sbShare.pic()">▣ &nbsp;Copy picture</button></div>
      <div id="shr_msg" class="mut" style="font-size:.76rem;margin:.65rem 0 .5rem;min-height:1.1rem;line-height:1.4">Computer: Share to X opens X with your text and link filled in and copies the picture, so press Cmd+V in the post box to add it. Phone: it opens your share sheet with the picture attached.</div>
      <button style="width:100%;min-height:2.6rem" onclick="window.closeModal()">Close</button>`);
  } catch (e: any) { ctx.modal(`<h2>${esc(title)}</h2><div class="crit">${esc(String(e?.message || e))}</div><button class="grow" onclick="window.closeModal()">Close</button>`); }
}
(window as any).sbShare = {
  save,
  async pic() { if (!CUR) return; try { await (navigator as any).clipboard.write([new (window as any).ClipboardItem({ 'image/png': CUR.blob })]); say('Picture copied. Go to the X post box and press Cmd+V.'); } catch { say('Your browser blocked copying the picture. Use Save PNG and attach it with the picture icon in X.'); } },
  copy() { if (!CUR) return; try { void navigator.clipboard.writeText(CUR.link); say('Link copied: ' + CUR.link); } catch { say(CUR.link); } },
  async x() {
    if (!CUR) return; const n: any = navigator, phone = /iPhone|iPad|iPod|Android/i.test(n.userAgent) || (n.maxTouchPoints > 1 && /Mac/.test(n.platform));
    const url = 'https://twitter.com/intent/tweet?text=' + encodeURIComponent(CUR.text) + '&url=' + encodeURIComponent(CUR.link);
    if (phone) {   // phones: the share sheet has X in it and takes the picture along
      const f = new File([CUR.blob], CUR.name, { type: 'image/png' });
      try { if (n.canShare && n.canShare({ files: [f] })) { await n.share({ files: [f], text: CUR.text, url: CUR.link }); return; } } catch (e: any) { if (e && e.name === 'AbortError') return; }
    }
    // computers: open X's post box with the text and link filled in and put the picture on the clipboard, so one paste adds it
    // Both calls happen in the same instant as the click: the copy starts while this tab still has focus, and the window opens while the click still counts as a user action.
    let cp: Promise<boolean>;
    try { cp = n.clipboard.write([new (window as any).ClipboardItem({ 'image/png': Promise.resolve(CUR.blob) })]).then(() => true, () => false); } catch { cp = Promise.resolve(false); }
    const w = window.open(url, '_blank'); if (!w) say('Your browser blocked the X window. Allow pop-ups for this site, then press Share to X again.');
    const copied = await cp;
    save();   // always keep a copy in Downloads too, so the picture can be attached by hand if the paste does not take
    say(copied ? 'X is open. Click in the post box and press Cmd+V (Ctrl+V on Windows). If nothing appears, click the picture icon in X and choose the file just saved to Downloads, or come back here and press Copy picture.' : 'X is open with your text and link. The picture was saved to your downloads: attach it with the picture icon in X.');
  },
  async social(b: HTMLButtonElement) {
    if (!CUR) return; b.disabled = true; say('Uploading the picture…');
    try { const cid = await ipfsAdd(CUR.blob, CUR.name), sc = await import('./social.ts'); await sc.postExternal(CUR.text + ' ' + CUR.link, 'ipfs://' + cid); say('Posted to LUMA Social.'); } catch (e: any) { say(String(e?.message || e)); b.disabled = false; }
  },
};
