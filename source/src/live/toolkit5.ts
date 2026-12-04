// Toolkit "Pay+": offline payment queue, streaming payments (payment channels), milestone escrow, cash-back, name claims and a creator page.
// The planners are pure and tested. Anything that moves money is switched off until turned on in Settings, shows a summary first, and sends only after an explicit Confirm.
import * as xrpl from 'xrpl';
import { esc } from './util.ts';
import { buildLink } from './safety.ts';
import { ctx } from './ctx.ts';
const rd = (k: string, d: any) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch { return d; } };
const wr = (k: string, v: any) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* blocked */ } };
const f = (n: number, d = 2) => (isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: d }) : '–');
const ADDR = /^r[1-9A-HJ-NP-Za-km-z]{24,34}$/;
export const drops = (luma: number): string => String(Math.round(luma * 1e6));

// ---------- 28. offline payments ----------
export interface Queued { id: string; to: string; amount: number; memo: string; made: number; expires: number; state: 'waiting' | 'sent' | 'expired' | 'cancelled'; hash?: string }
/** Validate a payment to queue. A queued payment is a prepared intent: it is signed and sent only when the wallet is online and you confirm, so a stale one cannot go out late. */
export function queueCheck(to: string, amount: number, hours: number): string {
  if (!ADDR.test(to)) return 'That address does not look right. It should start with r.'; if (!(amount > 0) || amount > 1e9) return 'Enter an amount above zero.';
  if (!(hours >= 1 && hours <= 168)) return 'Choose how long it stays valid: 1 to 168 hours.'; return '';
}
export const queueSweep = (q: Queued[], now: number): Queued[] => q.map(x => (x.state === 'waiting' && x.expires <= now ? { ...x, state: 'expired' as const } : x));
/** The payment to send for a queued item. LastLedgerSequence is set from the CURRENT ledger so it either lands within about a minute or fails safely. */
export function queueTx(x: Queued, account: string, ledger: number, now: number): { tx: any } | { err: string } {
  if (x.state !== 'waiting') return { err: 'This payment is already ' + x.state + '.' }; if (x.expires <= now) return { err: 'This payment expired. Make a new one.' }; if (!(ledger > 0)) return { err: 'No ledger number yet. Try again when you are online.' };
  const tx: any = { TransactionType: 'Payment', Account: account, Destination: x.to, Amount: drops(x.amount), LastLedgerSequence: ledger + 20 };
  if (x.memo) tx.Memos = [{ Memo: { MemoData: Array.from(new TextEncoder().encode(x.memo.slice(0, 200))).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase() } }]; return { tx };
}

// ---------- 19. streaming payments (payment channels) ----------
/** Amount earned so far by a per-second stream, never above what the channel holds. */
export const streamed = (ratePerSec: number, startMs: number, nowMs: number, cap: number): number => Math.min(cap, Math.max(0, (nowMs - startMs) / 1000) * (ratePerSec > 0 ? ratePerSec : 0));
export function chanCheck(to: string, total: number, rate: number, settleHours: number): string {
  if (!ADDR.test(to)) return 'That address does not look right.'; if (!(total > 0)) return 'Enter how much to put in the channel.'; if (!(rate > 0)) return 'Enter an amount per second.';
  if (rate * 1 > total) return 'The channel would be empty in one second. Put in more or lower the rate.'; if (!(settleHours >= 1 && settleHours <= 720)) return 'Settle delay must be 1 to 720 hours.'; return '';
}
export const chanCreateTx = (account: string, to: string, total: number, settleHours: number, publicKey: string) =>
  ({ TransactionType: 'PaymentChannelCreate', Account: account, Destination: to, Amount: drops(total), SettleDelay: Math.round(settleHours * 3600), PublicKey: publicKey });
export const chanClaimTx = (account: string, channel: string, balance: number, sig: string, publicKey: string) =>
  ({ TransactionType: 'PaymentChannelClaim', Account: account, Channel: channel, Balance: drops(balance), Amount: drops(balance), Signature: sig, PublicKey: publicKey });
export const chanCloseTx = (account: string, channel: string) => ({ TransactionType: 'PaymentChannelClaim', Account: account, Channel: channel, Flags: 0x00020000 });
/** Sign a claim for `amount` LUMA off-ledger. The receiver redeems it any time; it costs nothing until then. */
export const signClaim = (channel: string, amount: number, privateKey: string): string => xrpl.signPaymentChannelClaim(channel, String(drops(amount)), privateKey);

// ---------- 30. escrow with milestones ----------
const hex = (u: Uint8Array) => Array.from(u).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
/** A PREIMAGE-SHA-256 crypto-condition. Funds can only be released with the matching fulfillment, which the payer keeps until the work is accepted. */
export async function makeCondition(preimage?: Uint8Array): Promise<{ condition: string; fulfillment: string }> {
  const p = preimage || globalThis.crypto.getRandomValues(new Uint8Array(32)), d = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', p as BufferSource));
  return { condition: 'A0258020' + hex(d) + '810120', fulfillment: 'A0228020' + hex(p) };
}
export interface Milestone { label: string; amount: number; days: number }
const RIPPLE_EPOCH = 946684800;
export const rippleTime = (ms: number): number => Math.floor(ms / 1000) - RIPPLE_EPOCH;
export function milestoneCheck(payee: string, ms: Milestone[], graceDays: number): string {
  if (!ADDR.test(payee)) return 'The freelancer address does not look right.'; if (!ms.length) return 'Add at least one milestone.'; if (ms.length > 12) return 'Up to 12 milestones.';
  let last = 0; for (const m of ms) { if (!m.label.trim()) return 'Every milestone needs a name.'; if (!(m.amount > 0)) return `"${m.label}" needs an amount above zero.`; if (!(m.days > last)) return `"${m.label}" must be due after the one before it.`; last = m.days; }
  if (!(graceDays >= 1 && graceDays <= 365)) return 'The dispute window must be 1 to 365 days.'; return '';
}
/** One escrow per milestone. The payer releases it with the fulfillment; if the payer never does, the money returns after the due date plus the dispute window. */
export function milestoneTxs(payer: string, payee: string, ms: Milestone[], graceDays: number, conds: string[], now: number): any[] {
  return ms.map((m, i) => ({ TransactionType: 'EscrowCreate', Account: payer, Destination: payee, Amount: drops(m.amount), Condition: conds[i], CancelAfter: rippleTime(now + (m.days + graceDays) * 86400000), DestinationTag: undefined, Memos: [{ Memo: { MemoData: Array.from(new TextEncoder().encode(('Milestone: ' + m.label).slice(0, 100))).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase() } }] })).map(t => { delete t.DestinationTag; return t; });
}
export const finishTx = (account: string, owner: string, seq: number, cond: string, fulfillment: string) => ({ TransactionType: 'EscrowFinish', Account: account, Owner: owner, OfferSequence: seq, Condition: cond, Fulfillment: fulfillment });

// ---------- 26. cash-back ----------
export interface CashPolicy { pct: number; perPayment: number; perPayerDay: number }
export const CASH_DEFAULT: CashPolicy = { pct: 2, perPayment: 50, perPayerDay: 100 };
/** The cash-back for one payment, after the merchant's limits. */
export function cashback(amount: number, pol: CashPolicy, paidToday: number): { cash: number; note: string; err: string } {
  if (!(amount > 0)) return { cash: 0, note: '', err: 'Enter the payment amount.' }; if (!(pol.pct > 0 && pol.pct <= 10)) return { cash: 0, note: '', err: 'Cash-back must be above 0 and at most 10%.' };
  let c = amount * pol.pct / 100, note = ''; if (c > pol.perPayment) { c = pol.perPayment; note = 'Capped at the per-payment limit.'; }
  const room = Math.max(0, pol.perPayerDay - paidToday); if (c > room) { c = room; note = room ? 'Capped at this customer’s daily limit.' : 'This customer reached the daily limit.'; }
  return { cash: Math.floor(c * 1e6) / 1e6, note, err: '' };
}
/** The two payments of one purchase, to send as a pair. */
export const cashbackTxs = (merchant: string, buyer: string, cash: number) => ({ TransactionType: 'Payment', Account: merchant, Destination: buyer, Amount: drops(cash), Memos: [{ Memo: { MemoData: Array.from(new TextEncoder().encode('LUMA cash-back')).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase() } }] });

// ---------- 8. names ----------
export const PROTECTED = ['luma', 'starsky', 'admin', 'support', 'wallet', 'node', 'validator', 'team', 'official', 'bank', 'exchange', 'root', 'mod', 'help'];
export function nameOk(n: string): string {
  const s = n.trim().toLowerCase().replace(/\.luma$/, ''); if (s.length < 3 || s.length > 24) return 'A name is 3 to 24 characters.'; if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])$/.test(s)) return 'Use letters, numbers and hyphens, and do not start or end with a hyphen.';
  if (/--/.test(s)) return 'No double hyphens.'; if (PROTECTED.includes(s)) return 'That name is reserved.'; return '';
}
export const nameNorm = (n: string): string => n.trim().toLowerCase().replace(/\.luma$/, '');
export interface Claim { name: string; owner: string; ledgerTime: number; years?: number }
/** First come, first served, in ledger order. A claim lasts one year per renewal. Returns who holds each name now. */
export function resolveNames(claims: Claim[], now: number): Record<string, { owner: string; until: number }> {
  const out: Record<string, { owner: string; until: number }> = {}, YEAR = 365 * 86400000;
  for (const c of [...claims].sort((a, b) => a.ledgerTime - b.ledgerTime)) {
    const n = nameNorm(c.name); if (nameOk(n)) continue; const cur = out[n], len = (c.years && c.years > 0 ? Math.min(c.years, 5) : 1) * YEAR;
    if (!cur || cur.until <= c.ledgerTime) out[n] = { owner: c.owner, until: c.ledgerTime + len }; else if (cur.owner === c.owner) cur.until += len;
  }
  for (const k of Object.keys(out)) if (out[k].until <= now) delete out[k]; return out;
}
export const claimTx = (account: string, registry: string, name: string, years: number) =>
  ({ TransactionType: 'Payment', Account: account, Destination: registry, Amount: drops(Math.max(1, years) * 1), Memos: [{ Memo: { MemoType: Array.from(new TextEncoder().encode('luma/name')).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase(), MemoData: Array.from(new TextEncoder().encode(JSON.stringify({ n: nameNorm(name), y: years }))).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase() } }] });

// ---------- 29. creator page ----------
export interface Creator { name: string; bio: string; accent: string; amounts: number[]; to: string; thanks: string }
/** A self-contained web page for a creator, with tip buttons that open Starsky with the payment filled in. Everything is escaped. */
export function creatorPage(c: Creator, base: string): string {
  const a = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;'), acc = /^#[0-9a-fA-F]{6}$/.test(c.accent) ? c.accent : '#00c070';
  const btn = (amt?: number) => `<a class="b" href="${a(buildLink({ to: c.to, amount: amt ? String(amt) : undefined, memo: ('Tip for ' + c.name).slice(0, 80) }, base))}">${amt ? a(String(amt)) + ' LUMA' : 'Choose amount'}</a>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${a(c.name)}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0f14;color:#eef3f8;font:16px/1.5 system-ui,sans-serif}main{max-width:30rem;padding:2rem;text-align:center}h1{margin:.2rem 0;font-size:2rem}p{color:#a9b6c4}.g{display:flex;gap:.6rem;flex-wrap:wrap;justify-content:center;margin:1.4rem 0}.b{padding:.7rem 1.2rem;border-radius:10px;background:${acc};color:#04110a;font-weight:700;text-decoration:none}.b:focus-visible{outline:3px solid #fff}small{color:#7f8da0}</style></head><body><main><h1>${a(c.name)}</h1><p>${a(c.bio)}</p><div class="g">${c.amounts.filter(x => x > 0).slice(0, 6).map(btn).join('')}${btn()}</div><p>${a(c.thanks)}</p><small>Payments open in Starsky wallet and go straight to ${a(c.name)}.</small></main></body></html>`;
}
export const creatorOk = (c: Creator): string => (!c.name.trim() ? 'Add your name.' : !ADDR.test(c.to) ? 'Open a wallet first: the page pays to your address.' : '');

// ---------- screens ----------
const QK = 'starsky.pay.queue', CK = 'starsky.pay.chan', MK = 'starsky.pay.mile', NK = 'starsky.pay.names', RK = 'starsky.pay.registry', PKY = 'starsky.pay.cash';
let MSG = '', PEND: { kind: string; sum: string; run: () => Promise<void> } | null = null, CR: Creator = { name: '', bio: 'Thanks for supporting my work.', accent: '#00c070', amounts: [1, 5, 10], to: '', thanks: 'Thank you.' }, MS: Milestone[] = [{ label: 'First draft', amount: 100, days: 7 }, { label: 'Final delivery', amount: 200, days: 14 }];
const card = (h: string) => `<div class="card c12">${h}</div>`, say = () => (MSG ? `<div style="margin:.4rem 0;color:#ffb020">${esc(MSG)}</div>` : '');
const val = (id: string) => ((document.getElementById(id) as HTMLInputElement | null)?.value || '').trim();
const confirmBox = () => (PEND ? `<div class="card" style="margin:.6rem 0;border:1px solid #ffb020"><b>Check before sending</b><div style="margin:.3rem 0">${esc(PEND.sum)}</div><button class="pri acc" onclick="window.tkp.confirm()">Confirm and send</button> <button onclick="window.tkp.cancel()">Cancel</button></div>` : '');
const intro = (t: string, d: string) => `<div class="k">${t}</div><div class="mut" style="font-size:.84rem;margin:.2rem 0 .6rem">${d}</div>`;
const FIELD = (id: string, ph: string, w = '9rem', v = '') => `<input id="${id}" placeholder="${ph}" value="${esc(v)}" style="width:${w}">`;
export function offlineHtml(): string {
  const q: Queued[] = queueSweep(rd(QK, []), Date.now());
  return card(intro('Pay later queue', 'Write payments down while offline. Each one waits here, then you confirm and send it once you are back online. It signs only at that moment, and an old one expires, so a stale payment can never go out late.') +
    `<div class="row" style="gap:.4rem;flex-wrap:wrap">${FIELD('of_t', 'Address (r…)', '16rem')}${FIELD('of_a', 'Amount', '7rem')}${FIELD('of_m', 'Note', '9rem')}${FIELD('of_h', 'Valid hours', '6rem', '24')}<button class="pri acc" onclick="window.tkp.ofAdd()">Add to queue</button></div>${say()}` +
    q.map((x, i) => `<div class="row" style="gap:.5rem;margin-top:.4rem;flex-wrap:wrap;align-items:center"><b>${f(x.amount, 6)}</b><span class="mut" style="flex:1;word-break:break-all;font-size:.8rem">to ${esc(x.to)} · ${x.state}${x.state === 'waiting' ? ' · until ' + new Date(x.expires).toLocaleString() : ''}</span>${x.state === 'waiting' ? `<button onclick="window.tkp.ofSend(${i})">Send now</button><button onclick="window.tkp.ofCancel(${i})">Cancel</button>` : `<button onclick="window.tkp.ofRm(${i})">Remove</button>`}</div>`).join('') + confirmBox());
}
export function streamHtml(): string {
  const c: any = rd(CK, null);
  return card(intro('Streaming payments', 'Pay by the second with a payment channel. You lock an amount once. The other person can collect what has built up whenever they like, and anything unused comes back to you when you close. You send a signed claim; nothing is sent on the network until they collect.') +
    (c ? `<div class="dxkv" style="display:flex;justify-content:space-between"><span>Channel</span><b style="font-size:.78rem;word-break:break-all">${esc(c.id)}</b></div><div class="dxkv" style="display:flex;justify-content:space-between"><span>Streaming to</span><b>${esc(c.to)}</b></div><div class="dxkv" style="display:flex;justify-content:space-between"><span>Built up so far</span><b>${f(streamed(c.rate, c.start, Date.now(), c.total), 6)} of ${f(c.total)}</b></div>
      <div class="row" style="gap:.4rem;margin-top:.6rem;flex-wrap:wrap"><button class="pri acc" onclick="window.tkp.stClaim()">Copy signed claim for now</button><button onclick="window.tkp.stClose()">Close channel and take the rest back</button><button onclick="window.tkp.stForget()">Forget this channel</button></div>` :
    `<div class="row" style="gap:.4rem;flex-wrap:wrap">${FIELD('st_t', 'Pay to (r…)', '16rem')}${FIELD('st_a', 'Lock amount', '8rem', '100')}${FIELD('st_r', 'Per second', '8rem', '0.01')}${FIELD('st_h', 'Settle hours', '7rem', '24')}<button class="pri acc" onclick="window.tkp.stOpen()">Open channel</button></div>`) + say() + confirmBox());
}
export function mileHtml(): string {
  const m: any[] = rd(MK, []);
  return card(intro('Milestone escrow', 'Pay a freelancer in steps. Each milestone is locked in its own escrow. You release a milestone with its release code when you accept the work. If you never release it, the money returns to you after the due date plus the dispute window.') +
    `<textarea id="ml_t" rows="4" style="width:100%">${esc(MS.map(x => `${x.label}, ${x.amount}, ${x.days}`).join('\n'))}</textarea><div class="mut" style="font-size:.78rem">One per line: name, amount, due in days.</div>
    <div class="row" style="gap:.4rem;flex-wrap:wrap;margin:.5rem 0">${FIELD('ml_p', 'Freelancer address (r…)', '16rem')}${FIELD('ml_g', 'Dispute window (days)', '9rem', '7')}<button class="pri acc" onclick="window.tkp.mlMake()">Lock the milestones</button></div>${say()}` +
    m.map((x, i) => `<div class="row" style="gap:.5rem;margin-top:.4rem;align-items:center;flex-wrap:wrap"><b>${esc(x.label)}</b> <span>${f(x.amount, 6)}</span><span class="mut" style="flex:1;font-size:.78rem">${x.state}${x.seq ? ' · escrow #' + x.seq : ''}</span>${x.state === 'locked' ? `<button onclick="window.tkp.mlRelease(${i})">Release to freelancer</button><button onclick="window.tkp.mlCopy(${i})">Copy release code</button>` : ''}</div>`).join('') + confirmBox());
}
export function cashHtml(): string {
  const p: CashPolicy = rd(PKY, CASH_DEFAULT), r = cashback(100, p, 0);
  return card(intro('Cash-back', 'For merchants: give customers a percentage back on each payment, with limits so it cannot be farmed. Up to 10%, a cap per payment and a daily cap per customer. Cash-back is a second payment you confirm after the sale.') +
    `<div class="row" style="gap:.4rem;flex-wrap:wrap;align-items:flex-end"><label>Percent<br><input id="cb_p" type="number" value="${p.pct}" style="width:6rem"></label><label>Cap per payment<br><input id="cb_c" type="number" value="${p.perPayment}" style="width:8rem"></label><label>Cap per customer per day<br><input id="cb_d" type="number" value="${p.perPayerDay}" style="width:9rem"></label><button class="pri acc" onclick="window.tkp.cbSave()">Save</button></div>${say()}
    <div class="mut" style="margin:.6rem 0">Example: a 100 payment gives ${r.err ? esc(r.err) : f(r.cash, 6) + ' back'}.</div>
    <div class="row" style="gap:.4rem;flex-wrap:wrap">${FIELD('cb_b', 'Customer address (r…)', '16rem')}${FIELD('cb_x', 'Payment received', '8rem')}${FIELD('cb_t', 'Paid back today', '8rem', '0')}<button onclick="window.tkp.cbSend()">Send cash-back</button></div>` + confirmBox());
}
export function namesHtml(): string {
  const reg = rd(RK, ''), mine: string[] = rd(NK, []);
  return card(intro('Names (chri.luma)', 'Claim a short name instead of a long address. Names are first come, first served and last one year per claim. A list of reserved names is blocked. Claims go to a registry account; set its address below once the registry exists.') +
    `<div class="row" style="gap:.4rem;flex-wrap:wrap">${FIELD('nm_r', 'Registry address (r…)', '16rem', reg)}<button onclick="window.tkp.nmReg()">Save registry</button></div>
    <div class="row" style="gap:.4rem;flex-wrap:wrap;margin-top:.5rem">${FIELD('nm_n', 'Name, e.g. chri', '12rem')}${FIELD('nm_y', 'Years', '5rem', '1')}<button class="pri acc" onclick="window.tkp.nmCheck()">Check name</button><button onclick="window.tkp.nmClaim()">Claim it</button></div>${say()}` +
    (mine.length ? `<div class="mut" style="margin-top:.5rem">Claimed from this wallet: ${mine.map(esc).join(', ')}</div>` : '') + confirmBox());
}
export function creatorHtml(): string {
  const me = ctx.account() || '', c = { ...CR, to: me }, err = creatorOk(c);
  return card(intro('Creator page', 'Make a page of your own with tip buttons. Download it and put it on any website, or share the file. It needs no server.') +
    `<div class="row" style="gap:.4rem;flex-wrap:wrap">${FIELD('cp_n', 'Your name', '11rem', CR.name)}${FIELD('cp_b', 'A line about you', '20rem', CR.bio)}<input id="cp_c" type="color" value="${esc(CR.accent)}">${FIELD('cp_a', 'Amounts, e.g. 1,5,10', '10rem', CR.amounts.join(','))}<button class="pri acc" onclick="window.tkp.cpMake()">Update preview</button></div>${err ? `<div style="color:#ffb020;margin:.4rem 0">${esc(err)}</div>` : `<div style="margin:.6rem 0"><button onclick="window.tkp.cpDown()">Download page</button> <button onclick="window.tkp.cpCopy()">Copy HTML</button></div><iframe sandbox style="width:100%;height:20rem;border:1px solid #2a3340;border-radius:10px" srcdoc="${esc(creatorPage(c, location.origin + location.pathname))}"></iframe>`}${say()}`);
}
export const tabs: [string, string][] = [['offline', 'Pay later'], ['stream', 'Streaming'], ['mile', 'Milestones'], ['cash', 'Cash-back'], ['names', 'Names'], ['creator', 'Creator page']];
export const html = (v: string) => (v === 'offline' ? offlineHtml() : v === 'stream' ? streamHtml() : v === 'mile' ? mileHtml() : v === 'cash' ? cashHtml() : v === 'names' ? namesHtml() : creatorHtml());
const send = async (tx: any, ok: string, after?: (hash?: string) => void) => { const r = await ctx.submit(tx); MSG = r.ok ? ok : 'Not sent: ' + (r.msg || 'the network refused it.'); if (r.ok && after) after(r.hash); };
const ask = (kind: string, sum: string, run: () => Promise<void>, repaint: () => void) => { PEND = { kind, sum, run: async () => { try { await run(); } catch (e: any) { MSG = 'Not sent: ' + (e?.message || e); } PEND = null; repaint(); } }; MSG = ''; repaint(); };
const copy = (t: string, ok: string) => { try { void navigator.clipboard.writeText(t); MSG = ok; } catch { MSG = 'Could not copy.'; } };
export function makeApi(repaint: () => void) {
  const me = () => ctx.account() || '', seedOf = () => (ctx.wallets().find(w => w.address === me()) || { seed: '' }).seed;
  return {
    confirm() { void PEND?.run(); }, cancel() { PEND = null; MSG = ''; repaint(); },
    ofAdd() { const to = val('of_t'), amt = Number(val('of_a')), h = Number(val('of_h') || 24), e = queueCheck(to, amt, h); if (e) { MSG = e; repaint(); return; } const q: Queued[] = rd(QK, []); q.push({ id: String(Date.now()), to, amount: amt, memo: val('of_m'), made: Date.now(), expires: Date.now() + h * 3600000, state: 'waiting' }); wr(QK, q); MSG = 'Added. It stays here until you send it.'; repaint(); },
    ofCancel(i: number) { const q: Queued[] = rd(QK, []); if (q[i]) q[i].state = 'cancelled'; wr(QK, q); repaint(); }, ofRm(i: number) { const q: Queued[] = rd(QK, []); q.splice(i, 1); wr(QK, q); repaint(); },
    async ofSend(i: number) {
      const q: Queued[] = queueSweep(rd(QK, []), Date.now()); wr(QK, q); const x = q[i]; if (!x) return; if (!me()) { MSG = 'Open a wallet first.'; repaint(); return; }
      let led = 0; try { const r = await ctx.req('ledger_current'); led = Number(r.ledger_current_index || 0); } catch { /* offline */ } const t: any = queueTx(x, me(), led, Date.now()); if (t.err) { MSG = t.err; repaint(); return; }
      ask('offline', `Send ${f(x.amount, 6)} LUMA to ${x.to}. This cannot be undone.`, async () => { await send(t.tx, 'Sent.', h => { const l: Queued[] = rd(QK, []); if (l[i]) { l[i].state = 'sent'; l[i].hash = h; wr(QK, l); } }); }, repaint);
    },
    stOpen() {
      const to = val('st_t'), tot = Number(val('st_a')), rate = Number(val('st_r')), h = Number(val('st_h') || 24), e = chanCheck(to, tot, rate, h); if (e) { MSG = e; repaint(); return; } if (!seedOf()) { MSG = 'Open a wallet that is saved in this app first.'; repaint(); return; }
      const w = xrpl.Wallet.fromSeed(seedOf());
      ask('chan', `Lock ${f(tot)} LUMA in a channel to ${to}, paying ${f(rate, 6)} per second. Unused money comes back when you close.`, async () => { await send(chanCreateTx(me(), to, tot, h, w.publicKey), 'Channel opened.', async hash => { let id = ''; try { const r = await ctx.req('tx', { transaction: hash }); const n = (r.meta?.AffectedNodes || []).map((a: any) => a.CreatedNode).find((a: any) => a?.LedgerEntryType === 'PayChannel'); id = n?.LedgerIndex || ''; } catch { /* look it up later */ } wr(CK, { id, to, total: tot, rate, start: Date.now() }); }); }, repaint);
    },
    stClaim() { const c: any = rd(CK, null); if (!c?.id) { MSG = 'The channel number was not found yet. Wait a few seconds and press Forget, then look it up in History.'; repaint(); return; } const a = Math.floor(streamed(c.rate, c.start, Date.now(), c.total) * 1e6) / 1e6, w = xrpl.Wallet.fromSeed(seedOf()); copy(JSON.stringify({ channel: c.id, amount: a, signature: signClaim(c.id, a, w.privateKey), publicKey: w.publicKey }), `Claim for ${f(a, 6)} copied. Give it to the receiver; they redeem it.`); repaint(); },
    stClose() { const c: any = rd(CK, null); if (!c?.id) return; ask('close', 'Close the channel. The receiver keeps what was claimed; the rest returns after the settle delay.', async () => { await send(chanCloseTx(me(), c.id), 'Close requested.'); }, repaint); },
    stForget() { try { localStorage.removeItem(CK); } catch { /* blocked */ } MSG = ''; repaint(); },
    async mlMake() {
      const txt = (document.getElementById('ml_t') as HTMLTextAreaElement | null)?.value || '', ms: Milestone[] = txt.split(/\n/).map(l => l.split(',').map(s => s.trim())).filter(p => p.length >= 3).map(p => ({ label: p[0], amount: Number(p[1]), days: Number(p[2]) })), payee = val('ml_p'), g = Number(val('ml_g') || 7), e = milestoneCheck(payee, ms, g); MS = ms.length ? ms : MS; if (e) { MSG = e; repaint(); return; } if (!me()) { MSG = 'Open a wallet first.'; repaint(); return; }
      const cs = await Promise.all(ms.map(() => makeCondition())), txs = milestoneTxs(me(), payee, ms, g, cs.map(c => c.condition), Date.now()), tot = ms.reduce((a, x) => a + x.amount, 0);
      ask('mile', `Lock ${f(tot, 6)} LUMA in ${ms.length} escrow${ms.length > 1 ? 's' : ''} for ${payee}. Each can be released only with its code, and returns to you after the due date plus ${g} days if you never release it.`, async () => {
        const out: any[] = []; for (let i = 0; i < txs.length; i++) { const r = await ctx.submit(txs[i]); if (!r.ok) { MSG = 'Stopped at "' + ms[i].label + '": ' + (r.msg || 'refused') + '. Earlier milestones are locked.'; break; } let seq = 0; try { const t = await ctx.req('tx', { transaction: r.hash }); seq = t.Sequence || t.tx_json?.Sequence || 0; } catch { /* seq unknown */ } out.push({ label: ms[i].label, amount: ms[i].amount, cond: cs[i].condition, ful: cs[i].fulfillment, seq, payer: me(), state: 'locked' }); }
        wr(MK, [...rd(MK, []), ...out]); if (out.length === ms.length) MSG = 'All milestones locked.';
      }, repaint);
    },
    mlRelease(i: number) { const m: any[] = rd(MK, []), x = m[i]; if (!x) return; if (!x.seq) { MSG = 'This escrow number is unknown, so it cannot be released from here.'; repaint(); return; } ask('rel', `Release "${x.label}" (${f(x.amount, 6)} LUMA) to the freelancer now.`, async () => { await send(finishTx(me(), x.payer, x.seq, x.cond, x.ful), 'Released.', () => { const l: any[] = rd(MK, []); if (l[i]) { l[i].state = 'released'; wr(MK, l); } }); }, repaint); },
    mlCopy(i: number) { const x: any = (rd(MK, []) as any[])[i]; if (x) copy(x.ful, 'Release code copied. Anyone who holds it can release this milestone, so share it only when you accept the work.'); repaint(); },
    cbSave() { const p: CashPolicy = { pct: Number(val('cb_p')), perPayment: Number(val('cb_c')), perPayerDay: Number(val('cb_d')) }, r = cashback(100, p, 0); if (r.err) MSG = r.err; else if (!(p.perPayment > 0 && p.perPayerDay > 0)) MSG = 'Both caps must be above zero.'; else { wr(PKY, p); MSG = 'Saved.'; } repaint(); },
    cbSend() { const b = val('cb_b'), x = Number(val('cb_x')), t = Number(val('cb_t') || 0), p: CashPolicy = rd(PKY, CASH_DEFAULT), r = cashback(x, p, t); if (!ADDR.test(b)) MSG = 'That customer address does not look right.'; else if (r.err) MSG = r.err; else if (!(r.cash > 0)) MSG = r.note || 'Nothing to send.'; else { if (!me()) { MSG = 'Open a wallet first.'; repaint(); return; } ask('cash', `Send ${f(r.cash, 6)} LUMA cash-back to ${b}. ${r.note}`, async () => { await send(cashbackTxs(me(), b, r.cash), 'Cash-back sent.'); }, repaint); return; } repaint(); },
    nmReg() { const r = val('nm_r'); if (r && !ADDR.test(r)) MSG = 'That address does not look right.'; else { wr(RK, r); MSG = 'Saved.'; } repaint(); },
    nmCheck() { const n = val('nm_n'), e = nameOk(n); MSG = e || `${nameNorm(n)}.luma looks valid. Press Claim it to register.`; repaint(); },
    nmClaim() { const n = val('nm_n'), y = Math.min(5, Math.max(1, Number(val('nm_y') || 1))), reg: string = rd(RK, ''), e = nameOk(n); if (e) MSG = e; else if (!ADDR.test(reg)) MSG = 'Set the registry address first. Without one there is nowhere to claim.'; else if (!me()) MSG = 'Open a wallet first.'; else { ask('name', `Claim ${nameNorm(n)}.luma for ${y} year${y > 1 ? 's' : ''}. This pays ${y} LUMA to the registry. If someone claimed it earlier, the claim does not win.`, async () => { await send(claimTx(me(), reg, n, y), 'Claim sent.', () => { const l: string[] = rd(NK, []); l.push(nameNorm(n) + '.luma'); wr(NK, l); }); }, repaint); return; } repaint(); },
    cpMake() { CR = { ...CR, name: val('cp_n'), bio: val('cp_b'), accent: val('cp_c') || CR.accent, amounts: val('cp_a').split(/[,\s]+/).map(Number).filter(x => x > 0).slice(0, 6) }; MSG = ''; repaint(); },
    cpCopy() { copy(creatorPage({ ...CR, to: me() }, location.origin + location.pathname), 'Page HTML copied.'); repaint(); },
    cpDown() { const c = { ...CR, to: me() }; if (creatorOk(c)) return; try { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([creatorPage(c, location.origin + location.pathname)], { type: 'text/html' })); a.download = 'tips.html'; a.click(); } catch { MSG = 'Could not download. Use Copy HTML.'; } repaint(); }
  };
}
