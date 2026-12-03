// Redeemable NFTs: design a PNG card, mint it as NFTs, and lock tokens behind each one. Burning a card pays out its tokens.
// The tokens sit in an escrow wallet run by the control panel operator (custody, not a smart contract).
import { ctx } from './ctx.ts';
import { esc, fmt, hexName } from './util.ts';
import { ensureMyLine, prepareEscrow } from './trust.ts';
import { opGet } from './oproots.ts';
import { ipfsAdd } from './nft.ts';
import * as NRW from './nftrw.ts';
import QRCode from 'qrcode';

const $ = (id: string) => document.getElementById(id) as HTMLInputElement | null;
const hex = (s: string) => Array.from(new TextEncoder().encode(s)).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
const THEMES: [string, string, string, string][] = [['Aurora', '#34f5a4', '#7c6cff', '#0a0d1f'], ['Sunset', '#ff9a4d', '#ff4d8d', '#1d0b17'], ['Ocean', '#4dd2ff', '#3a6bff', '#06142b'], ['Gold', '#ffd45e', '#ff9d2e', '#1a1405'], ['Rose', '#ff7ab8', '#b06cff', '#1b0a22'], ['Mint', '#7dffc4', '#2fd6a3', '#04180f']];
const D: any = { taxon: '', title: 'Gift card', line: 'Burn this NFT to claim the tokens inside.', foot: 'Redeemable on LUMA', theme: 0, one: false, sell: false, price: '', ptok: 'native', c1: THEMES[0][1], c2: THEMES[0][2], bg: THEMES[0][3], tok: 'native', amt: '10', qty: '1' };
const linkOf = (code: string) => 'https://www.starsky-luma.org/#rdm=' + code;
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(5))).map(b => b.toString(16).padStart(2, '0')).join('');
let FOCUS: any = null, SAMPLE = 'a1b2c3d4e5';
let CLAIMED: string[] = [];
let TAB: 'create' | 'redeem' = 'create', INFO: any = null, MINE: any[] = [], OWN: any[] = [], BUSY = '', LOG = '', PREV = '', toks: Array<{ k: string; name: string; cur: string; iss: string; bal: number }> = [], loaded = false, PT: any = 0;
const rr = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); };

export interface CardData { title: string; line: string; foot: string; c1: string; c2: string; bg: string; amount: string; token: string; url?: string }
/** the square 1200x1200 PNG card (it fills a square marketplace tile exactly): gradient border, colors and every text come from the form */
export async function drawCard(d: CardData): Promise<Blob> {
  const W = 1200, H = 1200, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d') as CanvasRenderingContext2D, F = '-apple-system, "SF Pro Display", Inter, "Segoe UI", Helvetica, Arial, sans-serif';
  c.fillStyle = d.bg; c.fillRect(0, 0, W, H);
  for (const [x, y, r, col] of [[1050, 120, 760, d.c2 + '66'], [120, 1100, 720, d.c1 + '44'], [980, 900, 520, d.c1 + '30']] as const) { const g = c.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, col); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(0, 0, W, H); }
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; for (let i = 0; i < 110; i++) { c.fillStyle = `rgba(255,255,255,${(0.08 + rnd() * 0.35).toFixed(2)})`; c.beginPath(); c.arc(rnd() * W, rnd() * H, rnd() * 1.8 + 0.3, 0, 7); c.fill(); }
  const M = 44; rr(c, M, M, W - 2 * M, H - 2 * M, 56); c.fillStyle = 'rgba(8,10,28,.55)'; c.fill(); c.lineWidth = 8; const sg = c.createLinearGradient(M, M, W - M, H - M); sg.addColorStop(0, d.c1); sg.addColorStop(1, d.c2); c.strokeStyle = sg; c.stroke();
  const L = 110, TW = W - 2 * L; c.textBaseline = 'middle'; c.textAlign = 'left';
  c.fillStyle = d.c1; c.beginPath(); c.arc(L + 22, 160, 20, 0, 7); c.fill(); c.beginPath(); c.arc(L + 22, 160, 36, 0, 7); c.lineWidth = 5; c.strokeStyle = d.c2; c.stroke();
  c.fillStyle = '#f2f4ff'; c.font = `800 38px ${F}`; c.fillText('STARSKY', L + 80, 148); c.fillStyle = '#9aa3d0'; c.font = `500 24px ${F}`; c.fillText('Redeemable NFT', L + 80, 184);
  const fit = (t: string, px: number, max: number, wt = 800) => { let z = px; c.font = `${wt} ${z}px ${F}`; while (c.measureText(t).width > max && z > 22) { z -= 2; c.font = `${wt} ${z}px ${F}`; } return t; };
  c.fillStyle = '#fff'; c.fillText(fit(d.title || 'Redeemable NFT', 104, TW), L, 420);
  const amt = d.amount + ' ' + d.token, g2 = c.createLinearGradient(L, 500, W - L, 640); g2.addColorStop(0, d.c1); g2.addColorStop(1, d.c2); c.fillStyle = g2; c.fillText(fit(amt, 170, TW), L, 560);
  c.fillStyle = '#c9d0f5'; c.fillText(fit(d.line, 40, TW, 600), L, 690);
  rr(c, L, 790, 420, 74, 37); c.fillStyle = d.c1 + '26'; c.fill(); c.strokeStyle = d.c1; c.lineWidth = 3; c.stroke(); c.fillStyle = d.c1; c.font = `800 28px ${F}`; c.fillText('BURN TO CLAIM', L + 40, 828);
  c.fillStyle = '#9aa3d0'; c.fillText(fit(d.foot, 28, 560, 600), L, 1040);
  if (d.url) { try { const qc = document.createElement('canvas'); await QRCode.toCanvas(qc, d.url, { margin: 1, width: 190, color: { dark: '#0b0f26', light: '#ffffff' } }); const qx = W - L - 230, qy = H - 100 - 290; rr(c, qx, qy, 230, 290, 26); c.fillStyle = '#ffffff'; c.fill(); c.drawImage(qc, qx + 20, qy + 20, 190, 190); c.fillStyle = '#0b0f26'; c.textAlign = 'center'; c.font = `800 22px ${F}`; c.fillText('Scan to view', qx + 115, qy + 236); c.font = `500 16px ${F}`; c.fillText('this card on Starsky', qx + 115, qy + 262); c.textAlign = 'left'; } catch { /* QR unavailable */ } }
  return await new Promise<Blob>((res, rej) => cv.toBlob(b => (b ? res(b) : rej(new Error('Could not draw the image.'))), 'image/png'));
}
const cardOf = (): CardData => { const t = toks.find(x => x.k === D.tok); return { title: D.title, line: D.line, foot: D.foot, c1: D.c1, c2: D.c2, bg: D.bg, amount: String(+D.amt || 0), token: t ? t.name : ctx.native(), url: linkOf(SAMPLE) }; };
async function preview() { try { const b = await drawCard(cardOf()); if (PREV) URL.revokeObjectURL(PREV); PREV = URL.createObjectURL(b); const i = document.getElementById('rd_pv') as HTMLImageElement | null; if (i) i.src = PREV; } catch { /* canvas unavailable */ } }
const sched = () => { clearTimeout(PT); PT = setTimeout(preview, 120); };
async function loadToks() {
  const me = ctx.account(); if (!me) return; const out: typeof toks = [{ k: 'native', name: ctx.native(), cur: '', iss: '', bal: 0 }];
  try { const r = await ctx.req('account_info', { account: me, ledger_index: 'validated' }); out[0].bal = Number(r.account_data.Balance) / 1e6; } catch { /* ignore */ }
  try { const r = await ctx.req('account_lines', { account: me, limit: 400 }); for (const l of r.lines || []) if (+l.balance > 0) out.push({ k: l.currency + '|' + l.account, name: hexName(l.currency), cur: l.currency, iss: l.account, bal: +l.balance }); } catch { /* ignore */ }
  toks = out;
}
async function load() {
  const me = ctx.account();
  try { const r = await opGet('/api/public/rnft' + (me ? '?addr=' + encodeURIComponent(me) : '')); INFO = r.j && r.j.ok ? r.j : { ok: false, error: (r.j && r.j.error) || 'status ' + r.s }; MINE = (INFO.mine || []); } catch (e: any) { INFO = { ok: false, error: String(e.message || e) }; }
  if (me) { try { const ids: any[] = []; let marker: any; for (let p = 0; p < 5; p++) { const r = await ctx.req('account_nfts', { account: me, limit: 400, ...(marker ? { marker } : {}) }); ids.push(...(r.account_nfts || [])); marker = r.marker; if (!marker) break; }
      const q = ids.map(x => x.NFTokenID).slice(0, 400); const r = q.length ? await opGet('/api/public/rnft?ids=' + q.join(',')) : { j: { backed: {} } }; const b = (r.j && r.j.backed) || {}; CLAIMED = (await opGet('/api/public/rnft?addr=' + me).then((x: any) => x.j && x.j.claimed).catch(() => null)) || [];
      OWN = q.filter(i => b[i] && b[i].state === 'live').map(i => ({ ...b[i], id: i, batch: b[i].id })); } catch { OWN = []; } }
  const hm = /#rdm=([0-9a-f]{6,16})/i.exec(location.hash); if (hm) { TAB = 'redeem'; try { const r = await opGet('/api/public/rnft?code=' + hm[1]); FOCUS = r.j && r.j.card ? r.j.card : { missing: hm[1] }; } catch { FOCUS = null; } }
  await loadToks(); loaded = true;
}
const log = (m: string) => { LOG = m; const e = document.getElementById('rd_log'); if (e) e.textContent = m; };
const batchRow = (b: any) => `<div class="row" style="gap:.6rem;align-items:center;flex-wrap:wrap;padding:.5rem 0;border-top:1px solid var(--line,#2a2f4a)"><b>${esc(b.name || 'Redeemable NFT')}</b><span class="mut">${fmt(+b.amount)} ${esc(b.token)} each</span><span class="mut">${b.registered}/${b.qty} backed · ${b.redeemed} redeemed</span>${b.one ? '<span class="mut">one claim per wallet</span>' : ''}${b.registered < b.qty ? `<button class="sm" onclick="window.rd.finish('${b.id}')">Finish minting</button>` : ''}${b.uri && b.uri !== 'multi' ? `<button class="sm ghost" onclick="window.rd.list('${b.id}')">List on marketplace</button>` : ''}</div>`;
export function html(): string {
  if (!ctx.account()) return '<div class="card" style="margin-top:.8rem">Open a wallet to create or redeem NFTs.</div>';
  const seg = `<div class="seg" style="margin:.2rem 0 .8rem">${([['create', 'Create'], ['redeem', 'Redeem']] as const).map(([k, l]) => `<button class="${TAB === k ? 'on' : ''}" onclick="window.rd.tab('${k}')">${l}${k === 'redeem' && OWN.length ? ` (${OWN.length})` : ''}</button>`).join('')}</div>`;
  const note = INFO && INFO.ok === false ? `<div class="card" style="border-color:#ff6b6b;margin-bottom:.6rem">The control panel did not answer: ${esc(INFO.error || '')}</div>` : '';
  if (TAB === 'redeem') return `<div style="margin-top:.8rem">${seg}${note}${FOCUS ? `<div class="card" style="margin-bottom:.6rem;border-color:#34f5a4">${FOCUS.missing ? 'No redeemable card found for this link.' : `<b>${esc(FOCUS.name || 'Redeemable NFT')}</b> · ${fmt(+FOCUS.amount)} ${esc(FOCUS.token)} per NFT<br><span class="mut">${FOCUS.registered} backed, ${FOCUS.redeemed} already redeemed. Burn an NFT from this card below to claim.</span>`}</div>` : ''}<div class="card"><h3 style="margin:0 0 .3rem">Redeem</h3><div class="mut" style="margin-bottom:.6rem">Burning one of your redeemable NFTs sends you the tokens locked behind it. You can also sell it for any token you hold: the buyer gets the right to burn it and claim.</div>${!loaded ? '<div class="mut">Loading…</div>' : OWN.length ? OWN.map(n => `<div class="row" style="gap:.6rem;align-items:center;flex-wrap:wrap;padding:.5rem 0;border-top:1px solid var(--line,#2a2f4a)"><b>${esc(n.name || 'Redeemable NFT')}</b><span style="color:${esc(n.color || '#34f5a4')}">${fmt(+n.amount)} ${esc(n.token)}</span><span class="mut">${esc(n.id.slice(0, 10))}…</span><span style="flex:1"></span><button class="sm" onclick="window.nm.list('${n.id}')">Sell</button><button class="pri acc sm" ${BUSY ? 'disabled' : ''} onclick="window.rd.redeem('${n.id}')">Burn and claim</button></div>`).join('') : '<div class="mut">You hold no redeemable NFTs.</div>'}<div id="rd_log" class="mut" style="margin-top:.5rem">${esc(LOG)}</div></div></div>`;
  const t = toks.find(x => x.k === D.tok), total = (+D.amt || 0) * (+D.qty || 0);
  const inp = (id: string, l: string, v: string, extra = '') => `<label class="mut" style="display:block;flex:1 1 8rem;min-width:0;margin-top:.5rem">${l}<input id="${id}" value="${esc(v)}" style="width:100%;max-width:100%;box-sizing:border-box" oninput="window.rd.set('${id.slice(3)}',this.value)" ${extra}></label>`;
  return `<div style="margin-top:.8rem">${seg}${note}<div class="row" style="gap:1rem;align-items:flex-start;flex-wrap:wrap">
    <div class="card" style="flex:1 1 20rem;min-width:min(16rem,100%);max-width:100%;box-sizing:border-box;overflow-wrap:anywhere"><h3 style="margin:0 0 .2rem">Create redeemable NFTs</h3><div class="mut">Each NFT is a PNG card with tokens locked behind it. Whoever burns the NFT receives the tokens.</div>
      <label class="mut" style="display:block;margin-top:.5rem">Token<select id="rd_tok" style="width:100%;max-width:100%;box-sizing:border-box" onchange="window.rd.set('tok',this.value)">${toks.map(x => `<option value="${esc(x.k)}" ${x.k === D.tok ? 'selected' : ''}>${esc(x.name)}${x.bal ? ' · ' + fmt(x.bal) : ''}</option>`).join('')}</select></label>
      <div class="row" style="gap:.5rem;flex-wrap:wrap">${inp('rd_amt', 'Tokens per NFT', D.amt, 'inputmode="decimal"')}${inp('rd_qty', 'How many NFTs', D.qty, 'inputmode="numeric"')}</div>
      <div id="rd_tot" class="mut" style="margin-top:.3rem;overflow-wrap:anywhere">You lock <b>${fmt(total)} ${esc(t ? t.name : ctx.native())}</b> in total${INFO && INFO.maxQty ? ` (up to ${INFO.maxQty} NFTs)` : ''}.</div>
      <div style="margin-top:.6rem"><div class="mut">Color</div><div class="row" style="gap:.4rem;flex-wrap:wrap;margin-top:.25rem">${THEMES.map((th, i) => `<button class="sm ${D.theme === i ? 'pri' : 'ghost'}" title="${th[0]}" onclick="window.rd.theme(${i})"><span style="display:inline-block;width:.9rem;height:.9rem;border-radius:50%;vertical-align:-2px;background:linear-gradient(135deg,${th[1]},${th[2]})"></span> ${th[0]}</button>`).join('')}</div>
      <div class="mut" style="margin-top:.7rem">Custom colors <span style="font-size:.78rem">(pick, or type a hex like #ff8a3d)</span></div><div class="row" style="gap:.6rem;margin-top:.3rem;flex-wrap:wrap">${([['c1', 'Main'], ['c2', 'Second'], ['bg', 'Background']] as const).map(([k, l]) => `<label class="mut" style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;min-width:0">${l}<input type="color" style="width:2.6rem;height:2.2rem;padding:0;border:0;background:none;cursor:pointer" id="rd_${k}" value="${D[k]}" oninput="window.rd.color('${k}',this.value)"><input id="rd_${k}h" value="${D[k]}" maxlength="7" style="width:5.6rem;max-width:40vw;box-sizing:border-box" oninput="window.rd.color('${k}',this.value)"></label>`).join('')}</div></div>
      <label class="mut" style="display:flex;gap:.5rem;align-items:center;margin-top:.7rem"><input type="checkbox" style="width:1.1rem;height:1.1rem;flex:none;margin:0" ${D.one ? 'checked' : ''} onchange="window.rd.set('one',this.checked)"> Each wallet can claim only once</label><div class="mut" style="font-size:.78rem">A wallet that already claimed from this batch gets nothing from a second NFT.</div>
      <label class="mut" style="display:flex;gap:.5rem;align-items:center;margin-top:.7rem"><input type="checkbox" style="width:1.1rem;height:1.1rem;flex:none;margin:0" ${D.sell ? 'checked' : ''} onchange="window.rd.set('sell',this.checked)"> List them on the marketplace</label>
      ${NRW.form('rd', () => Math.max(1, Math.floor(+D.qty) || 1), re)}
      ${D.sell ? `<div class="row" style="gap:.5rem;flex-wrap:wrap"><label class="mut" style="display:block;flex:1 1 8rem;min-width:0;margin-top:.5rem">Price per NFT (0 = free)<input id="rd_price" value="${esc(D.price)}" inputmode="decimal" style="width:100%;max-width:100%;box-sizing:border-box" oninput="window.rd.set('price',this.value)"></label><label class="mut" style="display:block;flex:1 1 8rem;min-width:0;margin-top:.5rem">Paid in<select style="width:100%;max-width:100%;box-sizing:border-box" onchange="window.rd.set('ptok',this.value)">${toks.map(x => `<option value="${esc(x.k)}" ${x.k === D.ptok ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label></div>` : ''}
      ${inp('rd_title', 'Title', D.title, 'maxlength="40"')}${inp('rd_line', 'Message', D.line, 'maxlength="70"')}${inp('rd_foot', 'Footer', D.foot, 'maxlength="50"')}${inp('rd_taxon', 'Collection number (blank = a new collection)', D.taxon, 'inputmode="numeric" placeholder="automatic" maxlength="10"')}
      <div class="row" style="gap:.5rem;margin-top:.8rem;align-items:center"><button class="pri acc" ${BUSY ? 'disabled' : ''} onclick="window.rd.create()">${BUSY ? 'Working…' : 'Mint and lock tokens'}</button><span id="rd_log" class="mut">${esc(LOG)}</span></div></div>
    <div class="card" style="flex:1 1 20rem;min-width:min(16rem,100%);max-width:100%;box-sizing:border-box;overflow-wrap:anywhere"><div class="mut" style="margin-bottom:.4rem">Live preview</div><img id="rd_pv" src="${PREV}" alt="Card preview" style="width:100%;border-radius:14px;display:block">
      <div class="mut" style="margin-top:.7rem;font-size:.82rem">The tokens are held by the control panel operator in an escrow wallet and paid out once per NFT when it is burned.</div></div></div>
    ${MINE.length ? `<div class="card" style="margin-top:.8rem"><h3 style="margin:0 0 .3rem">My batches</h3>${MINE.map(batchRow).join('')}</div>` : ''}</div>`;
}
let loading = false;
let repaint: () => void = () => {};
const re = () => repaint();
const post = async (p: string, b: any) => (await opGet(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).j;
const retry = async (p: string, b: any) => { let last: any; for (let i = 0; i < 10; i++) { last = await post(p, b); if (last && last.ok) return last; if (!/not validated|try again/i.test(String(last && last.error))) break; await new Promise(r => setTimeout(r, 2500)); } throw new Error((last && last.error) || 'The control panel did not answer.'); };
const taxOf = (code: string) => { const v = parseInt(String(code || '').slice(0, 7), 16); return Number.isFinite(v) ? v % 2147483647 : 0; };
const mintN = async (uri: string, n: number, taxon = 0) => { for (let i = 0; i < n; i++) { for (let t = 1; ; t++) { log(`Minting ${i + 1} of ${n}${t > 1 ? ` (reconnecting, try ${t})` : ''}…`); let r: any; try { r = await ctx.submit({ TransactionType: 'NFTokenMint', Account: ctx.account(), NFTokenTaxon: taxon, Flags: 8, TransferFee: 0, URI: hex(uri) }); } catch (e: any) { r = { ok: false, msg: String(e?.message || e) }; } if (r.ok) break; if (!/websocket|connecting|still in|closed|disconnect|not connected|timeout|threshold|socket|reach|fetch|network/i.test(r.msg || '')) throw new Error('Mint was rejected: ' + r.msg); await new Promise(x => setTimeout(x, Math.min(15000, 1500 * t))); } } };
async function guard(fn: () => Promise<void>) { if (BUSY) return; BUSY = 'x'; re(); try { await fn(); } catch (e: any) { log(String(e.message || e)); ctx.toast(String(e.message || e), true); } BUSY = ''; await load(); re(); }
export const api = {
  tab(k: 'create' | 'redeem') { TAB = k; re(); if (k === 'create') sched(); },
  set(k: string, v: any) { D[k] = v; if (k === 'tok' || k === 'sell') re(); else if (k === 'amt' || k === 'qty') { const e = document.getElementById('rd_tot'), tk = toks.find(x => x.k === D.tok); if (e) e.innerHTML = `You lock <b>${fmt((+D.amt || 0) * (+D.qty || 0))} ${esc(tk ? tk.name : ctx.native())}</b> in total${INFO && INFO.maxQty ? ` (up to ${INFO.maxQty} NFTs)` : ''}.`; } sched(); },
  color(k: string, v: string) { v = v.trim(); if (!/^#[0-9a-fA-F]{6}$/.test(v)) return; D[k] = v.toLowerCase(); const c = $('rd_' + k), h = $('rd_' + k + 'h'); if (c && c.value !== D[k]) c.value = D[k]; if (h && document.activeElement !== h) h.value = D[k]; sched(); },
  theme(i: number) { D.theme = i; [, D.c1, D.c2, D.bg] = THEMES[i] as any; re(); sched(); },
  create: () => guard(async () => {
    const me = ctx.account(), t = toks.find(x => x.k === D.tok), a = +D.amt, q = Math.floor(+D.qty); if (!me || !t) throw new Error('Open a wallet first.');
    if (!(a > 0) || !(q >= 1)) throw new Error('Enter an amount and a number of NFTs.'); if (D.sell && (String(D.price).trim() === '' || !(+D.price >= 0))) throw new Error('Enter a marketplace price (0 = free), or switch off “List them on the marketplace”.'); if (q > Math.min(100, (INFO && INFO.maxQty) || 100)) throw new Error('Create up to 100 NFTs at a time.');
    if (!INFO || !INFO.escrow) throw new Error('The control panel has no escrow wallet yet. Try again in a moment.'); if (!INFO.on) throw new Error('Redeemable NFTs are switched off by the node operator.');
    if (t.k !== 'native' && a * q > t.bal + 1e-9) throw new Error('You do not hold enough of that token.');
    log('Drawing and uploading the card…'); const code = newCode(); const card = { ...cardOf(), url: linkOf(code) }; const img = await ipfsAdd(await drawCard(card), 'redeemable.png');
    const meta = { name: `${D.title} · ${card.amount} ${card.token}`, description: `${D.line} Holds ${card.amount} ${card.token}.`, collection: { name: D.title, description: `${D.line} Each NFT holds ${card.amount} ${card.token}.` }, image: 'ipfs://' + img, attributes: [{ trait_type: 'Token', value: card.token }, { trait_type: 'Amount', value: card.amount }], redeemable: { code, link: linkOf(code), token: card.token, issuer: t.iss || null, amount: card.amount } };
    const uri = 'ipfs://' + await ipfsAdd(new Blob([JSON.stringify(meta)], { type: 'application/json' }), 'metadata.json');
    log(`Locking ${fmt(a * q)} ${card.token} in escrow…`); const total = Math.round(a * q * 1e6) / 1e6;
    const memo = { u: uri, a, q, n: D.title, c2: D.c1, k: code, ...(D.one ? { o: 1 } : {}), ...(t.k === 'native' ? {} : { c: t.cur, i: t.iss }) };
    if (t.k !== 'native') await prepareEscrow('rnft', t.cur, t.iss);
    const r = await ctx.submit({ TransactionType: 'Payment', Account: me, Destination: INFO.escrowClassic, Amount: t.k === 'native' ? String(Math.round(total * 1e6)) : { currency: t.cur, issuer: t.iss, value: String(total) }, Memos: [{ Memo: { MemoType: hex('luma-rnft-create'), MemoData: hex(JSON.stringify(memo)) } }] });
    if (!r.ok || !r.hash) throw new Error('The payment to escrow failed: ' + (r.msg || 'no hash'));
    log('Registering the batch…'); const b = await retry('/api/public/rnft/create', { hash: r.hash });
    try { localStorage.setItem('rd_sell_' + b.batch, JSON.stringify(D.sell ? { price: +D.price, ptok: D.ptok } : null)); } catch {}
    const tx0 = /^\d{1,10}$/.test(String(D.taxon).trim()) ? parseInt(String(D.taxon).trim(), 10) : -1, tax = tx0 >= 0 && tx0 < 2147483647 ? tx0 : taxOf(code); try { localStorage.setItem('rd_tx_' + b.batch, String(tax)); } catch {}
    await mintN(uri, q, tax); log('Linking the NFTs to their tokens…'); await retry('/api/public/rnft/register', { batch: b.batch });
    try { const ids: string[] = []; let marker: any; for (let pg = 0; pg < 10; pg++) { const rr2 = await ctx.req('account_nfts', { account: me, limit: 400, ...(marker ? { marker } : {}) }); for (const x of rr2.account_nfts || []) if (String(x.URI || '').toUpperCase() === hex(uri)) ids.push(String(x.NFTokenID).toUpperCase()); marker = rr2.marker; if (!marker) break; }
      if (ids.length) await NRW.createFor('rd', { nfts: ids.slice(0, 2000) }, ids.length, D.title, log); } catch (e: any) { ctx.toast('Your NFTs are created, but holder rewards were not set up: ' + String(e?.message || e), true); }
    if (D.sell) { try { await listOnMarket([uri], +D.price, D.ptok, log); } catch (e: any) { ctx.toast(String(e?.message || e), true); log(String(e?.message || e)); BUSY = ''; re(); return; } }
    log(`Done: ${q} NFT${q > 1 ? 's' : ''} created${D.sell ? ' and listed' : ''}.`); ctx.toast('Redeemable NFTs created.');
  }),
  finish: (id: string) => guard(async () => { const b = MINE.find(x => x.id === id); if (!b) return; log('Linking minted NFTs…'); let r = await retry('/api/public/rnft/register', { batch: id }); if (r.left > 0) { let tx = 0; try { tx = parseInt(localStorage.getItem('rd_tx_' + id) || '0', 10) || 0; } catch {} await mintN(b.uri, r.left, tx); r = await retry('/api/public/rnft/register', { batch: id }); }
    let sp: any = null; try { sp = JSON.parse(localStorage.getItem('rd_sell_' + id) || 'null'); } catch {} if (sp && b.uri && b.uri !== 'multi') { await listOnMarket([b.uri], +sp.price || 0, sp.ptok || 'native', log); } log('Done.'); }),
  list: (id: string) => guard(async () => { const b = MINE.find(x => x.id === id); if (!b || !b.uri || b.uri === 'multi') return; const v = prompt('Price per NFT to list on the marketplace (0 = free):', '0'); if (v === null) return; const pr = parseFloat(v); if (!(pr >= 0)) throw new Error('Enter a price, 0 for free.'); const n = await listOnMarket([b.uri], pr, 'native', log); log(n ? `Listed ${n} NFT${n === 1 ? '' : 's'}.` : 'Everything is already listed.'); ctx.toast(n ? `Listed ${n} NFTs` : 'Already listed'); }),
  redeem: (id: string) => guard(async () => {
    const n = OWN.find(x => x.id === id), me = ctx.account(); if (!n || !me) return;
    if (n.one && CLAIMED.includes(n.batch)) throw new Error('This wallet already claimed from this batch. The creator allows one claim per wallet, so burning would destroy the NFT for nothing.');
    if (!confirm(`Burn this NFT and claim ${n.amount} ${n.token}? The NFT is destroyed.`)) return;
    await ensureMyLine(String(n.token), n.issuer, !!n.native, log);
    log('Burning the NFT…'); const r = await ctx.submit({ TransactionType: 'NFTokenBurn', Account: me, NFTokenID: id }); if (!r.ok || !r.hash) throw new Error('The burn failed: ' + (r.msg || 'no hash'));
    log('Claiming the tokens…'); const j = await retry('/api/public/rnft/redeem', { hash: r.hash }); log(`Claimed ${j.amount} ${j.token}.`); ctx.toast(`Claimed ${j.amount} ${j.token}.`);
  }),
};
/** back a set of ordinary NFTs (already minted, each with its own image) with tokens: the same escrow, claim and one-per-wallet rules as redeemable cards */
export async function backNfts(o: { amt: number; tok: string; one: boolean; name: string; uris: string[]; batch?: string; log?: (m: string) => void }): Promise<string> {
  const say = o.log || (() => {}), me = ctx.account(); if (!me) throw new Error('Open a wallet first.');
  let batch = o.batch || '';
  if (!batch) {
    await load(); await loadToks(); const t = toks.find(x => x.k === o.tok), q = o.uris.length;
    if (!t) throw new Error('You do not hold that token.'); if (!(o.amt > 0) || q < 1) throw new Error('Enter the tokens per NFT.');
    if (!INFO || !INFO.escrow) throw new Error('The control panel has no escrow wallet yet. Try again in a moment.'); if (!INFO.on) throw new Error('Redeemable NFTs are switched off by the node operator.');
    if (q > ((INFO && INFO.maxQty) || 100)) throw new Error(`The control panel allows up to ${INFO.maxQty} backed NFTs per batch.`);
    const total = Math.round(o.amt * q * 1e6) / 1e6; if (t.bal + 1e-9 < total) throw new Error(`You need ${fmt(total)} ${t.name} to back ${q} NFTs.`);
    say(`Locking ${fmt(total)} ${t.name} in escrow…`);
    const memo = { u: 'multi', a: o.amt, q, n: o.name.slice(0, 40), c2: '#34f5a4', k: '', ...(o.one ? { o: 1 } : {}), ...(t.k === 'native' ? {} : { c: t.cur, i: t.iss }) };
    if (t.k !== 'native') await prepareEscrow('rnft', t.cur, t.iss);
    const r = await ctx.submit({ TransactionType: 'Payment', Account: me, Destination: INFO.escrowClassic, Amount: t.k === 'native' ? String(Math.round(total * 1e6)) : { currency: t.cur, issuer: t.iss, value: String(total) }, Memos: [{ Memo: { MemoType: hex('luma-rnft-create'), MemoData: hex(JSON.stringify(memo)) } }] });
    if (!r.ok || !r.hash) throw new Error('The payment to escrow failed: ' + (r.msg || 'no hash'));
    batch = (await retry('/api/public/rnft/create', { hash: r.hash })).batch;
  }
  say('Linking the NFTs to their tokens…'); await retry('/api/public/rnft/register', { batch, uris: o.uris });
  return batch;
}
/** put minted NFTs (found by their image link) on the marketplace at a fixed price; skips ones already listed */
const trans = (m: any) => /websocket|connecting|still in|closed|disconnect|not connected|timeout|threshold|socket|reach|fetch|network|abort|ECONN|50\d|429|busy|too many|offline|load failed|tefPAST_SEQ|terQUEUED|telCAN/i.test(String(m || ''));
export async function listOnMarket(uris: string[], price: number, tokK: string, log: (m: string) => void = () => {}): Promise<number> {
  const me = ctx.account(); if (!me) return 0; if (!(price >= 0)) throw new Error('Enter a price for the marketplace listing (0 = free).');
  await loadToks(); const t = toks.find(x => x.k === tokK) || toks[0];
  const want = new Set(uris.map(u => hex(u))), ids: string[] = []; let marker: any;
  for (let p = 0; p < 40; p++) { let r: any; for (let k = 0; k < 5; k++) { try { r = await ctx.req('account_nfts', { account: me, limit: 400, ...(marker ? { marker } : {}) }); break; } catch (e: any) { if (k === 4 || !trans(e?.message || e)) throw e; await new Promise(x => setTimeout(x, 1500 * (k + 1))); } } for (const n of r.account_nfts || []) if (want.has(String(n.URI || '').toUpperCase())) ids.push(n.NFTokenID); marker = r.marker; if (!marker) break; }
  const amount: any = price === 0 ? '0' : t.k === 'native' ? String(Math.round(price * 1e6)) : { currency: t.cur, issuer: t.iss, value: String(price) };
  if (t.k !== 'native' && price > 0) { try { await ctx.submit({ TransactionType: 'TrustSet', Account: me, LimitAmount: { currency: t.cur, issuer: t.iss, value: '1000000000000' } }); } catch { /* already set */ } }
  // every NFT gets its own tries; one that keeps failing is counted and skipped, so the rest still list
  let n = 0; const bad: string[] = [];
  for (let i = 0; i < ids.length; i++) {
    let done = false;
    for (let k = 1; k <= 8 && !done; k++) {
      log(`Listing ${i + 1} of ${ids.length} on the marketplace${k > 1 ? ` (try ${k})` : ''}…`);
      try { const r = await ctx.req('nft_sell_offers', { nft_id: ids[i] }); if ((r.offers || []).some((o: any) => o.owner === me)) { done = true; break; } } catch (e: any) { if (trans(e?.message || e)) { await new Promise(x => setTimeout(x, 1500 * k)); continue; } /* no offers yet */ }
      let r: any; try { r = await ctx.submit({ TransactionType: 'NFTokenCreateOffer', Account: me, NFTokenID: ids[i], Amount: amount, Flags: 1 }); } catch (e: any) { r = { ok: false, msg: String(e?.message || e) }; }
      if (r.ok) { n++; done = true; } else if (trans(r.msg)) await new Promise(x => setTimeout(x, Math.min(12000, 1500 * k))); else { bad.push(r.msg || 'rejected'); break; }
    }
    if (!done && !bad.length) bad.push('the network did not answer');
  }
  if (bad.length) throw new Error(`Listed ${n} of ${ids.length}. ${bad.length} were not listed (${bad[0]}). Press “List on marketplace” on the batch to finish.`);
  return n;
}
export function mount(rp: () => void) { repaint = rp; (window as any).rd = api; if (!loaded && !loading) { loading = true; void load().then(() => { loading = false; rp(); sched(); }); } else sched(); }
// a scanned card link (#rdm=code) opens this wallet on the NFT page once the wallet is unlocked
let hashDone = false;
const hashWatch = setInterval(() => { if (hashDone || !/#rdm=/.test(location.hash)) { if (hashDone) clearInterval(hashWatch); return; } if (ctx.account()) { hashDone = true; (window as any).goTab && (window as any).goTab('nfts'); } }, 1000);
