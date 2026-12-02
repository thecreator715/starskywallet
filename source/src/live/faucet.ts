// Faucet page: 0.00001 LUMA and 0.01 USD per wallet per day from the genesis wallet, with auto collect and analytics. LUMA Mainnet only.
// The payout service (npm run faucet) holds the key and decides; this page only signs a short ownership message.
import { sign } from 'ripple-keypairs';
import * as xrpl from 'xrpl';
import { ctx } from './ctx.ts';
import { esc, fmt } from './util.ts';
import { base } from './nodelink.ts';
import * as M from './market.ts';
let px: number | null = null;   // USD per LUMA from the pool

const $ = (id: string) => document.getElementById(id);
const live = () => !ctx.xrpl() && ctx.netKey() === 'main';
const roots = (): string[] => { const c = (window as any).STARSKY_CONFIG || {}, q = new URLSearchParams(location.search).get('faucet'); return [q, c.main?.faucetApi, base() ? base() + '/faucet' : '', 'https://node.starsky-luma.org/faucet', 'https://node.lumanetwork.org/faucet', 'http://127.0.0.1:8092'].filter(Boolean).map(s => String(s).replace(/\/+$/, '')).filter((x, i, l) => l.indexOf(x) === i); };
let good = '';   // the address that answered the status read; claims go only there
const hit = async (r: string, p: string, body: any, ms: number) => {   // one request with a hard time limit: a hung connection never freezes the page
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
  try { const res = await fetch(r + '/api/faucet/' + p, { ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' }), signal: ac.signal }); const j = await res.json(); if (j && typeof j.ok === 'boolean') { good = r; return j; } throw new Error('bad answer'); }
  finally { clearTimeout(t); }
};
async function call(p: string, body?: any): Promise<any> {
  const all = roots().filter(r => !(location.protocol === 'https:' && /^http:\/\/(127\.|localhost)/.test(r)));   // a secure page cannot reach a loopback http address
  try {
    if (body) return await hit(good || all[0], p, body, 45000);
    return await Promise.any(all.map(r => hit(r, p, null, 8000)));   // ask every address at once, take the first clear answer
  } catch { throw new Error(body ? 'No clear answer from the faucet. Check Activity before trying again.' : 'The faucet is busy. Tap Try again in a moment.'); }
}
const S: any = { d: null, err: '', busy: false, done: null, addr: '' };
const mine = () => { try { return ctx.account() || ''; } catch { return ''; } };
const keyOf = (a: string) => ctx.wallets().find(x => { try { return ctx.toClassic(x.address) === a && x.type !== 'xrpl' && x.seed; } catch { return false; } });
const AK = (a: string) => 'starsky.faucet.auto.' + a;
const autoOn = (a: string) => { try { return localStorage.getItem(AK(a)) === '1'; } catch { return false; } };
const wait: Record<string, number> = {};

async function load() {
  const a = mine(); S.addr = a;
  try { let d: any; for (let i = 0; i < 4; i++) { try { d = await call('status?addr=' + encodeURIComponent(a)); if (d.ok) break; } catch (e) { if (i === 3) throw e; } await new Promise(r => setTimeout(r, 1200 * (i + 1))); } if (a !== mine()) return; if (!d || !d.ok) throw new Error(d?.error || 'Faucet busy'); S.d = d; S.err = ''; try { const sn: any = await M.snapshot(); px = sn && sn.usdPerNative != null ? sn.usdPerNative : px; } catch {} } catch (e: any) { if (!S.d) S.err = String(e?.message || e); }
}
const lead = (b: Uint8Array) => { let n = 0; for (const x of b) { if (x === 0) { n += 8; continue; } n += Math.clz32(x) - 24; break; } return n; };
async function solve(nonce: string, addr: string, bits: number): Promise<number> {
  const enc = new TextEncoder(), B = 256; let n = 0;
  for (;;) {
    const hs = await Promise.all(Array.from({ length: B }, (_, i) => crypto.subtle.digest('SHA-256', enc.encode(`${nonce}|${addr}|${n + i}`))));
    for (let i = 0; i < B; i++) if (lead(new Uint8Array(hs[i])) >= bits) return n + i;
    n += B; if ((n / B) % 8 === 0) await new Promise(r => setTimeout(r));
  }
}
async function claimNow(a: string) {
  const w = keyOf(a); if (!w) throw new Error('Unlock a wallet that has its key to collect');
  const ch = await call('challenge', { address: a }); if (!ch.ok) throw new Error(ch.error || 'No challenge');
  const counter = await solve(ch.nonce, a, ch.bits);
  const kw = xrpl.Wallet.fromSeed(w.seed), time = Date.now();
  const msg = Array.from(new TextEncoder().encode(`starsky-faucet:4242:${a}:${time}`)).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  const r = await call('claim', { id: ch.id, counter: String(counter), address: a, time, publicKey: kw.publicKey, signature: sign(msg, kw.privateKey) });
  if (!r.ok) throw new Error(r.error || 'Not paid');
  return r;
}
async function collect(auto = false) {
  const a = mine(); if (S.busy || !a || !live()) return;
  S.busy = true; S.done = null; S.err = ''; paint();
  try { const r = await claimNow(a); S.done = r.results; ctx.toast((auto ? 'Auto collect: ' : '') + 'faucet paid', false); await load(); }
  catch (e: any) { const m = String(e?.message || e); wait[a] = Date.now() + 3600e3; await load(); S.err = m; }
  S.busy = false; paint();
}
async function trust() {
  const d = S.d, a = mine(); if (!d || S.busy || !live()) return;
  S.busy = true; S.err = ''; paint();
  const r = await ctx.submit({ TransactionType: 'TrustSet', Account: a, LimitAmount: { currency: d.usdCode, issuer: d.usdIssuer, value: '1000000' } });
  if (!r.ok) S.err = r.msg || 'Trust line failed'; else await load();
  S.busy = false; paint();
}
/** auto collect for the open wallet, while Starsky is open */
async function tick() {
  const a = mine(); if (!a || !live() || S.busy || !autoOn(a) || !keyOf(a) || Date.now() < (wait[a] || 0)) return;
  wait[a] = Date.now() + 600e3; await load();
  const m = S.d?.me; if (!m || !m.active || m.nextAt > Date.now()) return;
  await collect(true);
}
setInterval(() => { void tick(); }, 60000); setTimeout(() => { void tick(); }, 12000);

const worth = (d: any) => '$' + fmt(d.usd + (px ? d.luma * px : 0), 4);
const worth0 = (m: any, d: any) => '$' + fmt((m.usd || 0) + (px ? (m.luma || 0) * px : 0), 2);
const earn = (d: any, m: any) => `<div style="margin-top:.8rem" class="muted"><div class="row" style="justify-content:space-between;font-size:.82rem"><span>Earning now</span><span id="fc-v" class="mono" style="color:#2fbf8f;font-weight:700">$0.0000</span></div><div style="height:8px;border-radius:6px;background:rgba(255,255,255,.1);margin-top:.3rem;overflow:hidden"><div id="fc-b" style="height:100%;width:0;background:linear-gradient(90deg,#2fbf8f,#60a5fa)"></div></div><div id="fc-t" style="font-size:.76rem;margin-top:.25rem"></div></div>`;
function ticker() {
  const d = S.d, m = d && d.me, v = $('fc-v'); if (!v || !m) return;
  const full = d.usd + (px ? d.luma * px : 0), DAY = 864e5, ready = !m.nextAt || m.nextAt <= Date.now();
  const f = ready ? 1 : Math.min(1, Math.max(0, 1 - (m.nextAt - Date.now()) / DAY));
  v.textContent = '$' + (full * f).toFixed(6); const b = $('fc-b'); if (b) b.style.width = (f * 100).toFixed(2) + '%';
  const t = $('fc-t'); if (t) t.textContent = ready ? 'Ready to claim' + (autoOn(mine()) ? ' · auto-claim will take it' : '') : 'Full in ' + left(m.nextAt) + (autoOn(mine()) ? ' · auto-claims then' : '');
}
setInterval(ticker, 1000);
const left = (t: number) => { const s = Math.max(0, t - Date.now()); return Math.floor(s / 3600e3) + 'h ' + Math.floor((s % 3600e3) / 60e3) + 'm'; };
const tile = (k: string, v: string, s = '') => `<div class="card c3"><div class="k">${k}</div><div style="font-size:1.4rem;font-weight:800;margin-top:.2rem">${v}</div><div class="muted" style="font-size:.78rem">${s}</div></div>`;
function chart(days: any[]) {
  const max = Math.max(1, ...days.map(d => d.n));
  return `<div style="display:flex;align-items:flex-end;gap:2px;height:130px;margin-top:.8rem">${days.map(d => `<div title="${d.day}: ${d.n} collections" style="flex:1;height:${Math.max(2, (d.n / max) * 100)}%;border-radius:4px 4px 0 0;background:${d.n ? '#2fbf8f' : 'rgba(255,255,255,.08)'}"></div>`).join('')}</div><div class="row muted" style="justify-content:space-between;font-size:.72rem"><span>${days[0]?.day || ''}</span><span>peak ${Math.max(0, ...days.map(d => d.n))} a day</span><span>today</span></div>`;
}
export function shell() { return `<div id="fc" class="grid"><div class="card c12"><div class="k">Faucet</div><div class="muted" style="margin-top:.4rem">Loading…</div></div></div>`; }
function paint() {
  const el = $('fc'); if (!el) return;
  const note = (t: string, more = '') => { el.innerHTML = `<div class="card c12"><div class="k">Faucet</div><div class="muted" style="margin-top:.4rem">${esc(t)}</div>${more}</div>`; };
  if (!live()) return note('The faucet runs on LUMA Mainnet only. Switch to LUMA Mainnet to collect.');
  if (!mine()) return note('Create or open a LUMA wallet to collect.');
  const d = S.d; if (!d) return note(S.err || 'Loading…', '<div style="margin-top:.6rem"><button class="sm" onclick="window.fc.load()">Try again</button></div>');
  const m = d.me || {}, st = d.stats, can = m.active && !(m.nextAt > Date.now()) && !!keyOf(mine());
  const act = !m.active ? '<div class="muted">Activate this wallet first.</div>' : !keyOf(mine()) ? '<div class="muted">A watch-only wallet cannot collect.</div>' : `<button class="pri" ${S.busy || !can ? 'disabled' : ''} onclick="window.fc.collect()">${S.busy ? 'Working…' : can ? 'Collect now' : 'Next in ' + left(m.nextAt)}</button>${m.line ? '' : ` <button ${S.busy ? 'disabled' : ''} onclick="window.fc.trust()">Add ${esc(d.usdCode)} trust line</button><div class="muted" style="font-size:.78rem;margin-top:.3rem">Needed to receive the ${esc(d.usdCode)}. It sets aside a small LUMA reserve.</div>`}
    ${earn(d, m)}
    <label class="row" style="gap:.5rem;margin-top:.7rem;align-items:center;cursor:pointer"><input type="checkbox" ${autoOn(mine()) ? 'checked' : ''} onchange="window.fc.auto(this.checked)"><span><b>Auto-claim every 24 hours</b><span class="muted" style="display:block;font-size:.78rem">Stays on for this wallet. It claims by itself each time the 24 hours are up while Starsky is open and unlocked.</span></span></label>`;
  el.innerHTML = `<div class="card c12" style="background:linear-gradient(135deg,rgba(52,211,153,.14),rgba(96,165,250,.10))"><div class="row" style="gap:1rem;justify-content:space-between;align-items:center;flex-wrap:wrap"><div><div class="k">Daily faucet · from the genesis wallet</div><div style="font-size:2.1rem;font-weight:800;line-height:1.2">${fmt(d.luma, 5)} LUMA<br>+ ${fmt(d.usd, 2)} ${esc(d.usdCode)}</div><div style="margin-top:.5rem;font-size:.95rem">Worth <b>${worth(d)}</b> per claim${px ? ' · 1 LUMA = $' + fmt(px, 6) : ''}</div><div class="muted">one claim per wallet every 24 hours</div></div><div style="max-width:340px">${act}${(S.done || []).map((x: any) => `<div class="${x.ok ? 'up' : 'dn'}" style="font-size:.82rem">${x.kind === 'luma' ? 'LUMA' : esc(d.usdCode)}: ${x.ok ? 'paid' : esc(x.error || 'not paid')}</div>`).join('')}${S.err ? `<div class="dn" style="margin-top:.5rem">${esc(S.err)}</div>` : ''}</div></div></div>
    ${tile('You collected', worth0(m, d), `${fmt(m.claims || 0, 0)} claims · ${fmt(m.luma || 0, 5)} LUMA · ${fmt(m.usd || 0, 2)} ${esc(d.usdCode)}`)}${tile('Wallets served', fmt(st.wallets, 0), `${fmt(st.claims, 0)} collections`)}${tile('Paid out', fmt(st.luma, 5) + ' LUMA', `${fmt(st.usd, 2)} ${esc(d.usdCode)}`)}${tile('Last 24 hours', fmt(st.today, 0), `of ${fmt(st.maxDay, 0)} allowed`)}
    <div class="card c12"><div class="k">Collections, last 30 days</div>${chart(st.days)}</div>
    <div class="card c4"><div class="k">Genesis wallet</div><div style="font-size:1.3rem;font-weight:800">${fmt(d.treasury.luma, 2)} LUMA</div><div class="muted" style="font-size:.8rem">${d.treasury.usd === null ? 'issues the ' + esc(d.usdCode) : fmt(d.treasury.usd, 2) + ' ' + esc(d.usdCode)}</div><div class="muted mono" style="font-size:.72rem;word-break:break-all">${esc(ctx.show(d.treasury.address))}</div></div>
    <div class="card c8"><div class="k">Latest collections</div>${st.recent.length ? st.recent.map((r: any) => `<div class="row" style="justify-content:space-between;gap:.6rem;padding:.4rem 0;border-top:1px solid rgba(255,255,255,.07);font-size:.84rem"><span class="mono">${esc(ctx.show(r.addr).slice(0, 8))}…${esc(ctx.show(r.addr).slice(-5))}</span><span>${r.luma ? fmt(d.luma, 5) + ' LUMA' : ''}${r.usd ? ' + ' + fmt(d.usd, 2) + ' ' + esc(d.usdCode) : ''}</span><span class="muted">${new Date(r.at).toLocaleString()}</span></div>`).join('') : '<div class="muted">No collections yet.</div>'}</div>`;
}
let timer: any = 0;
export function mount() {
  (window as any).fc = { load: async () => { await load(); paint(); }, collect: () => collect(), trust, auto: (on: boolean) => { try { localStorage.setItem(AK(mine()), on ? '1' : '0'); } catch {} wait[mine()] = 0; paint(); if (on) void tick(); } };
  if (S.addr !== mine()) { S.d = null; S.done = null; S.err = ''; }
  paint(); ticker(); if (live() && mine()) void load().then(() => { paint(); ticker(); });
  if (!timer) timer = setInterval(() => { if (!$('fc')) return unmount(); if (live() && mine() && !S.busy) void load().then(paint); }, 30000);
}
export function unmount() { clearInterval(timer); timer = 0; }
