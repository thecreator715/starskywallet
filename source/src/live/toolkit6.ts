// Toolkit "Planners": trading planners (routing, ladders, depth, slippage, compounding), node tools (failover, validator checks, ledger replay, watchdog),
// and people tools (encrypted notes, signed access challenges, share math). Pure and tested; nothing here sends money.
import * as xrpl from 'xrpl';
import { verify, sign } from 'ripple-keypairs';
import { esc } from './util.ts';
const f = (n: number, d = 2) => (isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: d }) : '–');
const hex = (u: Uint8Array) => Array.from(u).map(b => b.toString(16).padStart(2, '0')).join('');
const unhex = (s: string) => new Uint8Array((s.match(/../g) || []).map(h => parseInt(h, 16)));
const B = (u: Uint8Array) => u as unknown as BufferSource;

// ---------- 54. smart order routing ----------
export interface Lvl { px: number; qty: number }
export interface Amm { x: number; y: number; fee: number } // x = asset you buy, y = asset you pay with
/** Buy `qty` units, splitting between the order book and a constant-product pool so each small step takes the cheaper price. */
export function route(qty: number, asks: Lvl[], amm: Amm | null, steps = 200): { book: number; pool: number; cost: number; avg: number; bookCost: number; poolCost: number; err: string } {
  if (!(qty > 0)) return { book: 0, pool: 0, cost: 0, avg: 0, bookCost: 0, poolCost: 0, err: 'Enter how much to buy.' };
  const a = asks.filter(l => l.px > 0 && l.qty > 0).map(l => ({ ...l })).sort((p, q) => p.px - q.px); let x = amm ? amm.x : 0, y = amm ? amm.y : 0; const fee = amm ? amm.fee : 0, step = qty / steps; let book = 0, pool = 0, bc = 0, pc = 0;
  for (let i = 0; i < steps; i++) {
    const bp = a.length ? a[0].px : Infinity, pcost = amm && x > step * 1.0001 && y > 0 ? ((y * x / (x - step)) - y) / (1 - fee) : Infinity, pp = pcost / step;
    if (bp <= pp && isFinite(bp)) { let need = step; while (need > 1e-12 && a.length) { const t = Math.min(need, a[0].qty); bc += t * a[0].px; book += t; a[0].qty -= t; need -= t; if (a[0].qty <= 1e-12) a.shift(); } }
    else if (isFinite(pp)) { pc += pcost; pool += step; y += pcost * (1 - fee); x -= step; } else break;
  }
  const got = book + pool, cost = bc + pc; if (got + 1e-6 < qty) return { book, pool, cost, avg: got ? cost / got : 0, bookCost: bc, poolCost: pc, err: `Only ${f(got, 6)} of ${f(qty, 6)} is available at any price.` };
  return { book, pool, cost, avg: cost / got, bookCost: bc, poolCost: pc, err: '' };
}
// ---------- 55. ladders ----------
/** Spread `total` over `n` price levels from `lo` to `hi`. Sizes add up to exactly `total`. */
export function ladder(total: number, lo: number, hi: number, n: number, dp = 6): { rows: { px: number; qty: number }[]; err: string } {
  if (!(total > 0) || !(lo > 0) || !(hi >= lo)) return { rows: [], err: 'Enter a total and a price range (low to high).' }; if (!(n >= 2 && n <= 40)) return { rows: [], err: 'Use 2 to 40 levels.' };
  const k = 10 ** dp, each = Math.floor(total / n * k) / k, rows = Array.from({ length: n }, (_, i) => ({ px: +(lo + (hi - lo) * i / (n - 1)).toFixed(8), qty: each })); rows[n - 1].qty = Math.round((total - each * (n - 1)) * k) / k; return { rows, err: '' };
}
// ---------- 56. depth ----------
export const depth = (levels: Lvl[], asc = true): { px: number; cum: number }[] => { let c = 0; return levels.filter(l => l.px > 0 && l.qty > 0).sort((a, b) => (asc ? a.px - b.px : b.px - a.px)).map(l => ({ px: l.px, cum: (c += l.qty) })); };
// ---------- 61. slippage ----------
/** Price impact of buying `qty` against the asks, against the best price. */
export function impact(qty: number, asks: Lvl[]): { avg: number; best: number; pct: number; filled: number } {
  const a = asks.filter(l => l.px > 0 && l.qty > 0).sort((p, q) => p.px - q.px); let need = qty, cost = 0; for (const l of a) { const t = Math.min(need, l.qty); cost += t * l.px; need -= t; if (need <= 1e-12) break; }
  const filled = qty - Math.max(0, need), best = a.length ? a[0].px : 0; return { avg: filled ? cost / filled : 0, best, pct: best && filled ? (cost / filled / best - 1) * 100 : 0, filled };
}
export const slipVerdict = (pct: number, limit: number): string => (pct > limit ? `Blocked: this moves the price ${f(pct, 2)}%, more than your ${f(limit, 2)}% limit.` : pct > limit * 0.5 ? `Careful: ${f(pct, 2)}% price impact.` : `OK: ${f(pct, 2)}% price impact.`);
// ---------- 58. auto-compound ----------
export function compound(rewards: number, minSize: number, fee: number): { go: boolean; amt: number; why: string } {
  if (!(rewards > 0)) return { go: false, amt: 0, why: 'No rewards yet.' }; if (rewards < minSize) return { go: false, amt: 0, why: `Wait until rewards reach ${f(minSize, 6)}. You have ${f(rewards, 6)}.` };
  if (fee > rewards * 0.01) return { go: false, amt: 0, why: 'The fee would be more than 1% of the amount.' }; return { go: true, amt: Math.floor((rewards - fee) * 1e6) / 1e6, why: 'Add to the pool.' };
}
// ---------- 70. bridge status ----------
export const bridgeNote = (feePct: number, delayMin: number | null): string => (feePct >= 0 ? `Fee ${f(feePct, 3)}%` : 'Fee unknown') + ' · ' + (delayMin == null ? 'delay unknown' : `about ${f(delayMin, 0)} min`);
// ---------- 68. whale moves ----------
export const whales = (moves: { from: string; to: string; amount: number }[], supply: number, pct: number) => moves.filter(m => supply > 0 && m.amount / supply * 100 >= pct).map(m => ({ ...m, share: m.amount / supply * 100 }));

// ---------- 39. failover ----------
export interface NodeRow { url: string; ok: boolean; ms: number; fails: number }
export const rankNodes = (n: NodeRow[]): NodeRow[] => [...n].sort((a, b) => Number(b.ok) - Number(a.ok) || a.fails - b.fails || a.ms - b.ms);
/** Switch only after two failures in a row, and only to a node that works. */
export function nextNode(cur: string, rows: NodeRow[]): { use: string; switched: boolean; note: string } {
  const me = rows.find(r => r.url === cur); if (me && me.fails < 2 && me.ok) return { use: cur, switched: false, note: '' };
  const alt = rankNodes(rows.filter(r => r.url !== cur && r.ok))[0]; return alt ? { use: alt.url, switched: true, note: `Switched to ${alt.url} because ${cur} failed twice.` } : { use: cur, switched: false, note: 'No other node is answering. Staying on ' + cur + '.' };
}
// ---------- 46. validator checks ----------
export function validatorChecks(i: { ledger: number | null; netLedger: number | null; version: string; minVersion: string; reachable: boolean; peers: number | null }): { checks: { name: string; ok: boolean; note: string }[]; pass: boolean } {
  const cmp = (a: string, b: string) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let k = 0; k < 3; k++) { if ((x[k] || 0) !== (y[k] || 0)) return (x[k] || 0) - (y[k] || 0); } return 0; };
  const lag = i.ledger != null && i.netLedger != null ? i.netLedger - i.ledger : null, checks = [
    { name: 'In sync', ok: lag != null && lag >= -1 && lag <= 3, note: lag == null ? 'No ledger numbers yet.' : `${lag} ledger${lag === 1 ? '' : 's'} behind` },
    { name: 'Version', ok: /^\d+\.\d+\.\d+/.test(i.version) && cmp(i.version, i.minVersion) >= 0, note: i.version || 'unknown' },
    { name: 'Reachable', ok: i.reachable, note: i.reachable ? 'Answers from outside' : 'Cannot be reached from outside' },
    { name: 'Peers', ok: (i.peers || 0) >= 5, note: `${i.peers ?? 0} peers` }];
  return { checks, pass: checks.every(c => c.ok) };
}
// ---------- 37. ledger replay ----------
export const stepLedger = (idx: number, dir: -1 | 1, len: number): number => Math.min(Math.max(0, len - 1), Math.max(0, idx + dir));
// ---------- 50. watchdog script ----------
export function watchdogScript(url = 'http://127.0.0.1:5005', maxLag = 20, restart = 'docker restart rippled', report = ''): string {
  const safe = (s: string) => s.replace(/[^A-Za-z0-9_:\/.\- ]/g, '');
  return `#!/bin/sh\n# Restarts the node if it stops moving forward. Run it every minute (cron) or in a loop.\nURL=${safe(url)}\nA=$(curl -s -m 8 -d '{"method":"server_info"}' $URL | grep -o '"seq":[0-9]*' | head -1 | cut -d: -f2)\nsleep ${Math.max(5, Math.min(120, Math.round(maxLag)))}\nB=$(curl -s -m 8 -d '{"method":"server_info"}' $URL | grep -o '"seq":[0-9]*' | head -1 | cut -d: -f2)\nif [ -z "$B" ] || [ "$A" = "$B" ]; then echo "$(date) node stalled at $A, restarting"; ${safe(restart)};${/^https:\/\/[A-Za-z0-9._\-\/:]+$/.test(report) ? ` curl -s -m 8 -X POST -H 'content-type: application/json' -d '{"event":"restart","seq":"'"$A"'"}' ${report} >/dev/null;` : ''} fi\n`;
}

// ---------- 74. encrypted notes ----------
/** Encrypt a message so only the holder of the recipient's key can read it. A fresh key is made for every message, so one leaked message does not open the others. */
export async function chatKeys(): Promise<{ pub: string; priv: string }> { const k = await globalThis.crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']); return { pub: hex(new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey))), priv: JSON.stringify(await crypto.subtle.exportKey('jwk', k.privateKey)) }; }
const derive = async (priv: CryptoKey, pubHex: string) => globalThis.crypto.subtle.deriveKey({ name: 'ECDH', public: await crypto.subtle.importKey('raw', B(unhex(pubHex)), { name: 'ECDH', namedCurve: 'P-256' }, false, []) }, priv, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
export async function sealNote(text: string, recipientPub: string): Promise<string> {
  const e = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']), key = await derive(e.privateKey, recipientPub), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text))); return hex(new Uint8Array(await crypto.subtle.exportKey('raw', e.publicKey))) + hex(iv) + hex(ct);
}
export async function openNote(box: string, privJwk: string): Promise<string> {
  const pub = box.slice(0, 130), iv = unhex(box.slice(130, 154)), ct = unhex(box.slice(154)), priv = await crypto.subtle.importKey('jwk', JSON.parse(privJwk), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey']);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: B(iv) }, await derive(priv, pub), B(ct)));
}
// ---------- 73 / 81. signed access challenge ----------
const hx = (t: string) => hex(new TextEncoder().encode(t)).toUpperCase();
export const challengeText = (site: string, nonce: string, exp: number): string => `Starsky access check\nsite: ${site}\nnonce: ${nonce}\nexpires: ${exp}`;
export const signChallenge = (text: string, privateKey: string): string => sign(hx(text), privateKey);
/** Check a signed challenge. A site uses this to prove you own an address before it looks at your balance or subscription. */
export function checkChallenge(text: string, sigHex: string, publicKey: string, now: number): { ok: boolean; address: string; err: string } {
  const m = /expires: (\d+)$/.exec(text); if (!m || Number(m[1]) < now) return { ok: false, address: '', err: 'The challenge expired.' };
  let ok = false; try { ok = verify(hx(text), sigHex, publicKey); } catch { ok = false; }
  return ok ? { ok, address: xrpl.deriveAddress(publicKey), err: '' } : { ok: false, address: '', err: 'The signature does not match.' };
}
// ---------- 87. fractional shares (math only) ----------
/** Split `total` sale proceeds between share holders in proportion, rounding down so the parts never exceed the whole. */
export function shareout(total: number, holders: { who: string; shares: number }[]): { rows: { who: string; amt: number }[]; left: number; err: string } {
  const sum = holders.reduce((a, h) => a + (h.shares > 0 ? h.shares : 0), 0); if (!(total > 0) || !(sum > 0)) return { rows: [], left: 0, err: 'Enter proceeds and who holds shares.' };
  const rows = holders.filter(h => h.shares > 0).map(h => ({ who: h.who, amt: Math.floor(total * h.shares / sum * 1e6) / 1e6 })); return { rows, left: Math.round((total - rows.reduce((a, r) => a + r.amt, 0)) * 1e6) / 1e6, err: '' };
}

// ---------- screens ----------
let OUT = '';
const card = (t: string, d: string, body: string) => `<div class="card c12"><div class="k">${t}</div><div class="mut" style="font-size:.84rem;margin:.2rem 0 .6rem">${d}</div>${body}<div style="margin-top:.6rem;white-space:pre-wrap;word-break:break-all">${esc(OUT)}</div></div>`;
const ta = (id: string, v: string, r = 4) => `<textarea id="${id}" rows="${r}" style="width:100%">${esc(v)}</textarea>`;
const inp = (id: string, ph: string, v = '', w = '8rem') => `<input id="${id}" placeholder="${ph}" value="${esc(v)}" style="width:${w}">`;
export const tabs: [string, string][] = [['route', 'Order routing'], ['ladder', 'Ladders & depth'], ['slip', 'Slippage guard'], ['comp', 'Auto-compound'], ['fail', 'Node failover'], ['valid', 'Validator check'], ['dog', 'Node watchdog'], ['note', 'Private notes'], ['gate', 'Access check'], ['share', 'Share payout']];
const run = (b: string) => `<button class="pri acc" onclick="window.tk6.go('${b}')">Calculate</button>`;
const ASKS = '1.00 50\n1.02 100\n1.05 200';
export const html = (v: string): string => ({
  route: () => card('Smart order routing', 'Enter the order book asks (price quantity, one per line), an optional pool (asset you buy, asset you pay, fee) and how much to buy. It splits the buy between the two to get the lowest cost. It only plans.', ta('r_a', ASKS) + `<div class="row" style="gap:.4rem;flex-wrap:wrap;margin:.4rem 0">${inp('r_q', 'Buy amount', '120')}${inp('r_x', 'Pool buy-side', '1000')}${inp('r_y', 'Pool pay-side', '1030')}${inp('r_f', 'Pool fee', '0.003')}${run('route')}</div>`),
  ladder: () => card('Limit-order ladder and depth', 'Spread a total over price levels, or turn asks into a depth table. Plans only; place the offers yourself.', `<div class="row" style="gap:.4rem;flex-wrap:wrap">${inp('l_t', 'Total', '1000')}${inp('l_l', 'Low price', '0.9')}${inp('l_h', 'High price', '1.1')}${inp('l_n', 'Levels', '5', '5rem')}${run('ladder')}</div>${ta('l_d', ASKS, 3)}<button onclick="window.tk6.go('depth')">Show depth</button>`),
  slip: () => card('Slippage guard', 'Shows how far a buy moves the price against the asks and blocks it above your limit.', ta('s_a', ASKS, 3) + `<div class="row" style="gap:.4rem;flex-wrap:wrap;margin:.4rem 0">${inp('s_q', 'Buy amount', '120')}${inp('s_l', 'Limit %', '1')}${run('slip')}</div>`),
  comp: () => card('Auto-compound check', 'Decides whether your earned rewards are big enough to add to a pool without fees eating them.', `<div class="row" style="gap:.4rem;flex-wrap:wrap">${inp('c_r', 'Rewards', '12')}${inp('c_m', 'Minimum', '10')}${inp('c_f', 'Fee', '0.00001')}${run('comp')}</div>`),
  fail: () => card('Node failover', 'Paste your nodes (url, answers yes/no, ms, failures in a row). It ranks them and says when to switch.', ta('f_t', 'https://a.example, yes, 120, 2\nhttps://b.example, yes, 80, 0') + `<div class="row" style="gap:.4rem;margin:.4rem 0">${inp('f_c', 'Current node', 'https://a.example', '14rem')}${run('fail')}</div>`),
  valid: () => card('Validator check', 'Fill what you see on your node. It checks sync, version, reachability and peers before you apply.', `<div class="row" style="gap:.4rem;flex-wrap:wrap">${inp('v_l', 'Your ledger', '1000')}${inp('v_n', 'Network ledger', '1001')}${inp('v_v', 'Version', '2.3.0')}${inp('v_m', 'Minimum version', '2.0.0')}${inp('v_p', 'Peers', '12', '5rem')}<label><input id="v_r" type="checkbox" checked> Reachable from outside</label>${run('valid')}</div>`),
  dog: () => card('Node watchdog', 'A small script that restarts your node if it stops moving forward. Copy it to the machine that runs the node and run it every minute.', `<div class="row" style="gap:.4rem;flex-wrap:wrap">${inp('d_u', 'Node URL', 'http://127.0.0.1:5005', '14rem')}${inp('d_r', 'Restart command', 'docker restart rippled', '14rem')}${run('dog')}</div>`),
  note: () => card('Private notes', 'Encrypt a note to someone’s public key so only they can read it. Make your own key pair, give them the public key, keep the private key safe.', `<button onclick="window.tk6.go('keys')">Make my key pair</button><div class="row" style="gap:.4rem;margin:.5rem 0;flex-wrap:wrap">${inp('n_p', 'Their public key', '', '18rem')}${inp('n_t', 'Message', '', '14rem')}<button onclick="window.tk6.go('seal')">Encrypt</button></div><div class="row" style="gap:.4rem;flex-wrap:wrap">${inp('n_b', 'Encrypted text', '', '18rem')}${inp('n_k', 'My private key', '', '14rem')}<button onclick="window.tk6.go('open')">Decrypt</button></div>`),
  gate: () => card('Access check', 'Prove you own an address without sending money: sign a short message a site gave you. A site checks the signature before it unlocks paid content.', `<div class="row" style="gap:.4rem;flex-wrap:wrap">${inp('g_s', 'Site', 'example.com', '12rem')}<button onclick="window.tk6.go('chal')">Make a challenge</button></div>`),
  share: () => card('Share payout', 'Split proceeds between holders of shares (name, shares). The parts never add up to more than the total.', ta('h_t', 'Ana, 60\nBo, 30\nCy, 10') + `<div class="row" style="gap:.4rem;margin:.4rem 0">${inp('h_p', 'Proceeds', '1000')}${run('share')}</div>`)
} as Record<string, () => string>)[v]?.() || '';
const val = (id: string) => ((document.getElementById(id) as HTMLInputElement | null)?.value || '').trim();
const area = (id: string) => ((document.getElementById(id) as HTMLTextAreaElement | null)?.value || '');
const lines = (id: string): number[][] => area(id).split(/\n/).map(l => l.trim().split(/[\s,;]+/).map(Number)).filter(p => p.length >= 2 && p[0] > 0 && p[1] > 0);
export function makeApi(repaint: () => void) {
  const show = (t: string) => { OUT = t; repaint(); };
  return {
    async go(k: string) {
      try {
        if (k === 'route') { const asks = lines('r_a').map(p => ({ px: p[0], qty: p[1] })), x = Number(val('r_x')), y = Number(val('r_y')), r = route(Number(val('r_q')), asks, x > 0 && y > 0 ? { x, y, fee: Number(val('r_f') || 0) } : null); show(r.err || `Cost ${f(r.cost, 6)} (average ${f(r.avg, 6)}).\nFrom the order book: ${f(r.book, 6)} for ${f(r.bookCost, 6)}.\nFrom the pool: ${f(r.pool, 6)} for ${f(r.poolCost, 6)}.`); }
        else if (k === 'ladder') { const r = ladder(Number(val('l_t')), Number(val('l_l')), Number(val('l_h')), Number(val('l_n'))); show(r.err || r.rows.map(x => `${f(x.qty, 6)} at ${f(x.px, 6)}`).join('\n')); }
        else if (k === 'depth') show(depth(lines('l_d').map(p => ({ px: p[0], qty: p[1] }))).map(d => `${f(d.px, 6)}  ${'█'.repeat(Math.max(1, Math.round(d.cum / 20)))} ${f(d.cum, 2)}`).join('\n') || 'Enter asks as price and quantity.');
        else if (k === 'slip') { const i = impact(Number(val('s_q')), lines('s_a').map(p => ({ px: p[0], qty: p[1] }))); show(!i.filled ? 'No asks to fill from.' : slipVerdict(i.pct, Number(val('s_l') || 1)) + `\nAverage price ${f(i.avg, 6)}, best ${f(i.best, 6)}, fills ${f(i.filled, 6)}.`); }
        else if (k === 'comp') { const r = compound(Number(val('c_r')), Number(val('c_m')), Number(val('c_f'))); show((r.go ? 'Yes. ' : 'Not yet. ') + r.why + (r.go ? ` Amount to add: ${f(r.amt, 6)}.` : '')); }
        else if (k === 'fail') { const rows: NodeRow[] = area('f_t').split(/\n/).map(l => l.split(',').map(s => s.trim())).filter(p => p[0]).map(p => ({ url: p[0], ok: /^y/i.test(p[1] || ''), ms: Number(p[2]) || 9999, fails: Number(p[3]) || 0 })), n = nextNode(val('f_c'), rows); show('Ranking:\n' + rankNodes(rows).map(r => `${r.url}  ${r.ok ? 'up' : 'down'}  ${r.ms} ms  ${r.fails} failures`).join('\n') + '\n\n' + (n.note || 'Stay on ' + n.use + '.')); }
        else if (k === 'valid') { const r = validatorChecks({ ledger: Number(val('v_l')), netLedger: Number(val('v_n')), version: val('v_v'), minVersion: val('v_m') || '0.0.0', reachable: (document.getElementById('v_r') as HTMLInputElement).checked, peers: Number(val('v_p')) }); show(r.checks.map(c => `${c.ok ? 'Pass' : 'Fix'}: ${c.name} — ${c.note}`).join('\n') + '\n\n' + (r.pass ? 'Ready to apply.' : 'Fix the items above first.')); }
        else if (k === 'dog') show(watchdogScript(val('d_u') || undefined, 20, val('d_r') || undefined));
        else if (k === 'keys') { const k2 = await chatKeys(); show('Public key (share it):\n' + k2.pub + '\n\nPrivate key (keep it secret, never share):\n' + k2.priv); }
        else if (k === 'seal') show(await sealNote(val('n_t'), val('n_p')));
        else if (k === 'open') show(await openNote(val('n_b'), val('n_k')));
        else if (k === 'chal') { const n = hex(crypto.getRandomValues(new Uint8Array(8))); show(challengeText(val('g_s') || 'example.com', n, Math.floor(Date.now() / 1000) + 600) + '\n\nSign this text with your wallet. It is good for 10 minutes.'); }
        else if (k === 'share') { const hs = area('h_t').split(/\n/).map(l => l.split(',').map(s => s.trim())).filter(p => p[0]).map(p => ({ who: p[0], shares: Number(p[1]) })), r = shareout(Number(val('h_p')), hs); show(r.err || r.rows.map(x => `${x.who}: ${f(x.amt, 6)}`).join('\n') + `\nLeft over: ${f(r.left, 6)}`); }
      } catch (e: any) { show('That did not work: ' + (e?.message || e)); }
    }
  };
}
