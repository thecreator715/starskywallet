// Share cards for the Sportsbook: a 1200x675 PNG (the size X shows in full) of a game's odds or of a bet slip, shared to X or LUMA Social with a link back to the page.
import { ctx } from './ctx.ts';
import { ipfsAdd } from './nft.ts';
import { esc } from './util.ts';
import QRCode from 'qrcode';

export interface ShTeam { name: string; abbr: string; logo: string; rec: string; score: number | null; color: string }
export interface ShGame { id: string; sport: string; ico: string; title: string; when: string; state: 'pre' | 'in' | 'post'; detail: string; away: ShTeam; home: ShTeam; ml: [string, string] | null; sp: [string, string, string] | null; tot: [string, string, string] | null; chance: [number, number] | null; accent: string; fmt: string }
export interface ShLeg { label: string; match: string; kind: string; price: string; res: string; color: string; logo: string }
export interface ShBet { id: string; asset: string; stake: string; priceTxt: string; toWin: string; payout: string; status: string; tone: 'win' | 'lose' | 'open' | 'push'; when: string; legs: ShLeg[]; link: string }
export const linkFor = (gameId: string) => 'https://www.starsky-luma.org/#sb=' + gameId;
const rr = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); };
const F = '-apple-system, "SF Pro Display", Inter, "Segoe UI", Helvetica, Arial, sans-serif';
const img = (u: string) => new Promise<HTMLImageElement | null>(res => { if (!u) return res(null); const i = new Image(); i.crossOrigin = 'anonymous'; i.referrerPolicy = 'no-referrer'; const t = setTimeout(() => res(null), 4000); i.onload = () => { clearTimeout(t); res(i); }; i.onerror = () => { clearTimeout(t); res(null); }; i.src = u; });
function frame(c: CanvasRenderingContext2D, W: number, H: number, a: string, b: string) {
  let g: CanvasGradient = c.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#070a18'); g.addColorStop(1, '#17103b'); c.fillStyle = g; c.fillRect(0, 0, W, H);
  for (const [x, y, r, col] of [[1000, 60, 560, b + '55'], [110, 640, 520, a + '44'], [900, 620, 360, a + '22']] as const) { const rg = c.createRadialGradient(x, y, 0, x, y, r); rg.addColorStop(0, col); rg.addColorStop(1, 'transparent'); c.fillStyle = rg; c.fillRect(0, 0, W, H); }
  let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; for (let i = 0; i < 90; i++) { c.fillStyle = `rgba(255,255,255,${(0.08 + rnd() * 0.35).toFixed(2)})`; c.beginPath(); c.arc(rnd() * W, rnd() * H, rnd() * 1.6 + 0.3, 0, 7); c.fill(); }
  rr(c, 36, 36, W - 72, H - 72, 34); c.fillStyle = 'rgba(12,15,40,0.64)'; c.fill(); c.lineWidth = 2.5; g = c.createLinearGradient(36, 36, W, H); g.addColorStop(0, a + 'cc'); g.addColorStop(1, b + 'cc'); c.strokeStyle = g; c.stroke();
  c.beginPath(); c.arc(92, 92, 13, 0, 7); c.fillStyle = '#62f2b4'; c.fill(); c.beginPath(); c.arc(92, 92, 24, 0, 7); c.lineWidth = 4; c.strokeStyle = '#8b7cff'; c.stroke();
  c.textBaseline = 'middle'; c.fillStyle = '#f2f4ff'; c.font = `800 28px ${F}`; c.fillText('STARSKY', 130, 84); c.fillStyle = '#9aa3d0'; c.font = `600 17px ${F}`; c.fillText('LUMA Sportsbook', 130, 111);
}
async function qr(c: CanvasRenderingContext2D, url: string, x: number, y: number, cap = 'Scan to open') { try { const q = document.createElement('canvas'); await QRCode.toCanvas(q, url, { margin: 1, width: 132, color: { dark: '#0b0f26', light: '#ffffff' } }); rr(c, x, y, 152, 180, 16); c.fillStyle = '#fff'; c.fill(); c.drawImage(q, x + 10, y + 10, 132, 132); c.fillStyle = '#0b0f26'; c.font = `700 14px ${F}`; c.textAlign = 'center'; c.fillText(cap, x + 76, y + 160); c.textAlign = 'left'; } catch { /* */ } }
function badge(c: CanvasRenderingContext2D, im: HTMLImageElement | null, t: { abbr: string; color: string }, cx: number, cy: number, r: number) {
  c.save(); c.beginPath(); c.arc(cx, cy, r, 0, 7); c.fillStyle = 'rgba(255,255,255,.08)'; c.fill(); c.lineWidth = 3; c.strokeStyle = t.color; c.shadowColor = t.color; c.shadowBlur = 24; c.stroke(); c.restore();
  if (im) { const s = r * 1.5, k = Math.min(s / im.width, s / im.height); c.drawImage(im, cx - im.width * k / 2, cy - im.height * k / 2, im.width * k, im.height * k); } else { c.fillStyle = '#fff'; c.font = `800 ${Math.round(r * 0.6)}px ${F}`; c.textAlign = 'center'; c.fillText(t.abbr.slice(0, 3), cx, cy); c.textAlign = 'left'; }
}
const png = (cv: HTMLCanvasElement) => new Promise<Blob>((res, rej) => cv.toBlob(b => (b ? res(b) : rej(new Error('Could not draw the image.'))), 'image/png'));
export async function drawGame(d: ShGame): Promise<Blob> {
  const W = 1200, H = 675, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d') as CanvasRenderingContext2D;
  const [ia, ih] = await Promise.all([img(d.away.logo), img(d.home.logo)]); frame(c, W, H, d.away.color, d.home.color);
  const tag = (d.ico + ' ' + d.sport + (d.title ? ' · ' + d.title : '')).trim(); c.font = `800 22px ${F}`; const tw = c.measureText(tag).width + 40; rr(c, W - 80 - tw, 70, tw, 44, 22); c.fillStyle = d.accent + '26'; c.fill(); c.strokeStyle = d.accent; c.lineWidth = 2; c.stroke(); c.fillStyle = d.accent; c.textAlign = 'center'; c.fillText(tag, W - 80 - tw / 2, 93); c.textAlign = 'left';
  badge(c, ia, d.away, 230, 240, 74); badge(c, ih, d.home, 700, 240, 74);
  c.textAlign = 'center'; c.fillStyle = '#fff'; c.font = `800 34px ${F}`; c.fillText(d.away.name, 230, 346, 380); c.fillText(d.home.name, 700, 346, 380); c.fillStyle = '#9aa3d0'; c.font = `600 20px ${F}`; c.fillText(d.away.rec, 230, 376); c.fillText(d.home.rec, 700, 376);
  if (d.state !== 'pre') { c.fillStyle = '#fff'; c.font = `900 80px ${F}`; c.fillText(String(d.away.score ?? 0), 345, 255); c.fillText(String(d.home.score ?? 0), 585, 255); }
  c.fillStyle = '#9aa3d0'; c.font = `800 26px ${F}`; c.fillText(d.state === 'in' ? 'LIVE' : 'VS', 465, 235); c.font = `600 19px ${F}`; c.fillText(d.state === 'in' ? d.detail : d.when, 465, 267, 220); c.textAlign = 'left';
  // odds row
  const cols: [string, string, string][] = [['Winner', d.ml ? d.ml[0] : '–', d.ml ? d.ml[1] : '–'], ['Spread', d.sp ? d.sp[0] + '  ' + d.sp[1] : '–', d.sp ? d.sp[2] : ''], ['Total', d.tot ? d.tot[0] + '  ' + d.tot[1] : '–', d.tot ? d.tot[2] : '']];
  const rowY = 490, bw = 320, gap = 14, x0 = 80; cols.forEach((k, i) => { const x = x0 + i * (bw + gap); rr(c, x, rowY, bw, 120, 20); c.fillStyle = 'rgba(255,255,255,.07)'; c.fill(); c.strokeStyle = 'rgba(255,255,255,.14)'; c.lineWidth = 1.5; c.stroke(); c.fillStyle = '#9aa3d0'; c.font = `700 16px ${F}`; c.fillText(k[0], x + 22, rowY + 26); c.fillStyle = '#fff'; c.font = `800 30px ${F}`; c.fillText(i === 0 ? d.away.abbr + ' ' + k[1] + '   ' + d.home.abbr + ' ' + k[2] : k[1], x + 22, rowY + 64, bw - 40); if (i && k[2]) { c.fillStyle = '#c4b5fd'; c.font = `700 20px ${F}`; c.fillText(k[2], x + 22, rowY + 98, bw - 40); } });
  if (d.chance) { const x = 80, w = 700, y = 442; rr(c, x, y, w, 10, 5); c.fillStyle = 'rgba(255,255,255,.12)'; c.fill(); rr(c, x, y, Math.max(10, w * d.chance[0] / 100), 10, 5); c.fillStyle = d.away.color; c.fill(); c.fillStyle = '#9aa3d0'; c.font = `600 15px ${F}`; c.fillText(d.away.abbr + ' ' + Math.round(d.chance[0]) + '%', x, y - 12); c.textAlign = 'right'; c.fillText(d.home.abbr + ' ' + Math.round(d.chance[1]) + '%', x + w, y - 12); c.textAlign = 'left'; }
  await qr(c, linkFor(d.id), W - 80 - 152, 150, 'Bet this game');
  c.fillStyle = '#7f89bd'; c.font = `500 17px ${F}`; c.fillText('Odds shown in ' + d.fmt + '. Paid in USD or LUMA. 18+ and where legal.', 80, 636); c.textAlign = 'right'; c.fillStyle = '#62f2b4'; c.font = `700 20px ${F}`; c.fillText('starsky-luma.org', W - 80, 636); c.textAlign = 'left';
  return png(cv);
}
export async function drawBet(d: ShBet): Promise<Blob> {
  const W = 1200, H = 675, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d') as CanvasRenderingContext2D;
  const tone = { win: '#34f5a4', lose: '#ff5c6c', open: '#7c9cff', push: '#fbbf24' }[d.tone], tone2 = { win: '#7c6cff', lose: '#ff9a4d', open: '#c084fc', push: '#fb923c' }[d.tone];
  const shown = d.legs.slice(0, 5), ims = await Promise.all(shown.map(l => img(l.logo))); frame(c, W, H, tone, tone2);
  const tg = d.status.toUpperCase(); c.font = `800 22px ${F}`; const tw = c.measureText(tg).width + 44; rr(c, W - 80 - tw, 70, tw, 46, 23); c.fillStyle = tone + '26'; c.fill(); c.strokeStyle = tone; c.lineWidth = 2; c.stroke(); c.fillStyle = tone; c.textAlign = 'center'; c.fillText(tg, W - 80 - tw / 2, 94); c.textAlign = 'left';
  c.fillStyle = '#fff'; c.font = `800 54px ${F}`; c.fillText(d.legs.length > 1 ? d.legs.length + '-leg parlay' : 'Single bet', 80, 178);
  const g = c.createLinearGradient(80, 200, 500, 300); g.addColorStop(0, tone); g.addColorStop(1, tone2); c.fillStyle = g; c.font = `900 82px ${F}`; c.fillText(d.priceTxt, 78, 262); c.fillStyle = '#c9d0f5'; c.font = `700 26px ${F}`; c.fillText(d.stake + ' stake', 80, 318);
  c.fillStyle = '#9aa3d0'; c.font = `600 18px ${F}`; c.fillText(d.tone === 'win' ? 'PAID' : d.tone === 'lose' ? 'RESULT' : 'TO WIN', 80, 374); c.fillStyle = tone; c.font = `800 44px ${F}`; c.fillText(d.tone === 'lose' ? '−' + d.stake : d.tone === 'win' ? d.payout : d.toWin, 80, 418);
  if (d.tone === 'open') { c.fillStyle = '#9aa3d0'; c.font = `600 20px ${F}`; c.fillText('pays ' + d.payout, 80, 458); }
  // legs
  const lx = 500, ly = 158, rh = shown.length > 4 ? 66 : 76; shown.forEach((l, i) => { const y = ly + i * (rh + 8); rr(c, lx, y, 460, rh, 16); c.fillStyle = 'rgba(255,255,255,.07)'; c.fill(); badge(c, ims[i], { abbr: l.kind === 'Total' ? (/^over/i.test(l.label) ? 'O' : 'U') : l.label.slice(0, 3), color: l.color }, lx + 40, y + rh / 2, 24); c.fillStyle = '#fff'; c.font = `800 22px ${F}`; c.fillText(l.label, lx + 80, y + rh / 2 - 11, 270); c.fillStyle = '#9aa3d0'; c.font = `600 15px ${F}`; c.fillText(l.match + ' · ' + l.kind, lx + 80, y + rh / 2 + 15, 270); c.fillStyle = l.res === 'win' ? '#34f5a4' : l.res === 'lose' ? '#ff5c6c' : '#c4b5fd'; c.font = `800 26px ${F}`; c.textAlign = 'right'; c.fillText((l.res === 'win' ? '✓ ' : l.res === 'lose' ? '✕ ' : '') + l.price, lx + 444, y + rh / 2); c.textAlign = 'left'; });
  if (d.legs.length > shown.length) { c.fillStyle = '#9aa3d0'; c.font = `700 18px ${F}`; c.fillText('+ ' + (d.legs.length - shown.length) + ' more picks', lx + 8, ly + shown.length * (rh + 8) + 20); }
  await qr(c, d.link, W - 80 - 152, 150, 'Open the game');
  c.fillStyle = '#7f89bd'; c.font = `500 17px ${F}`; c.fillText(d.when + ' · on-chain ticket ' + d.id.slice(0, 8) + '…', 80, 636); c.textAlign = 'right'; c.fillStyle = '#62f2b4'; c.font = `700 20px ${F}`; c.fillText('starsky-luma.org', W - 80, 636); c.textAlign = 'left';
  return png(cv);
}
let CUR: { blob: Blob; url: string; text: string; link: string; name: string } | null = null;
const say = (m: string) => { const e = document.getElementById('shr_msg'); if (e) e.textContent = m; };
const save = () => { if (!CUR) return; const a = document.createElement('a'); a.href = CUR.url; a.download = CUR.name; a.click(); };
export async function openShare(title: string, make: () => Promise<Blob>, text: string, link: string, name: string) {
  ctx.modal(`<h2>${esc(title)}</h2><div class="mut" style="padding:1rem">Drawing the card…</div>`);
  try {
    const blob = await make(); if (CUR) URL.revokeObjectURL(CUR.url); CUR = { blob, url: URL.createObjectURL(blob), text, link, name };
    ctx.modal(`<h2>${esc(title)}</h2><img src="${CUR.url}" style="width:100%;border-radius:14px;display:block;margin:.5rem 0" alt="Share card">
      <div class="row" style="gap:.5rem;flex-wrap:wrap"><button class="pri acc grow" onclick="window.sbShare.x()">Share to X</button><button class="pri grow" onclick="window.sbShare.social(this)">Post to LUMA Social</button><button class="grow" onclick="window.sbShare.copy()">Copy link</button><button class="grow" onclick="window.sbShare.save()">Save PNG</button></div>
      <div id="shr_msg" class="mut" style="font-size:.78rem;margin-top:.5rem;min-height:1.2rem">On a phone, Share to X opens your share sheet with the picture attached. On a computer it saves the picture and opens X with the text and link ready: attach the saved picture to your post.</div>
      <div class="row" style="margin-top:.5rem"><button class="grow" onclick="window.closeModal()">Close</button></div>`);
  } catch (e: any) { ctx.modal(`<h2>${esc(title)}</h2><div class="crit">${esc(String(e?.message || e))}</div><button class="grow" onclick="window.closeModal()">Close</button>`); }
}
(window as any).sbShare = {
  save,
  copy() { if (!CUR) return; try { void navigator.clipboard.writeText(CUR.link); say('Link copied: ' + CUR.link); } catch { say(CUR.link); } },
  async x() {
    if (!CUR) return; const f = new File([CUR.blob], CUR.name, { type: 'image/png' }), n: any = navigator;
    try { if (n.canShare && n.canShare({ files: [f] })) { await n.share({ files: [f], text: CUR.text, url: CUR.link }); return; } } catch (e: any) { if (e && e.name === 'AbortError') return; }
    save(); window.open('https://twitter.com/intent/tweet?text=' + encodeURIComponent(CUR.text) + '&url=' + encodeURIComponent(CUR.link), '_blank', 'noopener'); say('Picture saved. Attach it to your post on X.');
  },
  async social(b: HTMLButtonElement) {
    if (!CUR) return; b.disabled = true; say('Uploading the picture…');
    try { const cid = await ipfsAdd(CUR.blob, CUR.name), sc = await import('./social.ts'); await sc.postExternal(CUR.text + ' ' + CUR.link, 'ipfs://' + cid); say('Posted to LUMA Social.'); } catch (e: any) { say(String(e?.message || e)); b.disabled = false; }
  },
};
