// Toolkit "Labs": paper trading, a DCA / what-if simulator and an income auto-split planner. Nothing here signs or sends; everything is local to this browser.
import { esc } from './util.ts';
import { buildLink, costBasis, toCsv } from './safety.ts';
import { ctx } from './ctx.ts';
const rd = (k: string, d: any) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch { return d; } };
const wr = (k: string, v: any) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* blocked */ } };
const f = (n: number, d = 2) => (isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: d }) : '–');

// ---------- pure helpers (tested) ----------
export interface Paper { cash: number; pos: Record<string, { qty: number; cost: number }>; log: { t: number; side: 'buy' | 'sell'; sym: string; qty: number; px: number }[] }
export const paperNew = (cash = 10000): Paper => ({ cash, pos: {}, log: [] });
/** Virtual trade; returns an error text or '' and mutates p. */
export function paperTrade(p: Paper, side: 'buy' | 'sell', sym: string, qty: number, px: number, now = Date.now()): string {
  sym = sym.trim().toUpperCase(); if (!sym) return 'Enter a symbol.'; if (!(qty > 0) || !(px > 0)) return 'Quantity and price must be above zero.';
  if (side === 'buy') { const cost = qty * px; if (cost > p.cash + 1e-9) return `Not enough practice cash: this costs ${f(cost)} and you have ${f(p.cash)}.`; p.cash -= cost; const o = p.pos[sym] || { qty: 0, cost: 0 }; o.qty += qty; o.cost += cost; p.pos[sym] = o; }
  else { const o = p.pos[sym]; if (!o || o.qty + 1e-12 < qty) return `You hold ${f(o ? o.qty : 0, 6)} ${sym}, so you cannot sell ${f(qty, 6)}.`; const avg = o.cost / o.qty; o.cost -= avg * qty; o.qty -= qty; p.cash += qty * px; if (o.qty < 1e-12) delete p.pos[sym]; }
  p.log.unshift({ t: now, side, sym, qty, px }); if (p.log.length > 200) p.log.length = 200; return '';
}
export function paperValue(p: Paper, marks: Record<string, number>): { value: number; pl: number; rows: { sym: string; qty: number; avg: number; mark: number; pl: number }[] } {
  let v = p.cash, cost = 0; const rows = Object.entries(p.pos).map(([sym, o]) => { const mark = marks[sym] > 0 ? marks[sym] : o.cost / o.qty; v += o.qty * mark; cost += o.cost; return { sym, qty: o.qty, avg: o.cost / o.qty, mark, pl: o.qty * mark - o.cost }; });
  return { value: v, pl: rows.reduce((a, r) => a + r.pl, 0), rows };
}
/** Buying `per` every period at these prices versus putting everything in at the first price. */
export function dca(per: number, prices: number[]): { invested: number; units: number; avg: number; value: number; ret: number; lumpUnits: number; lumpValue: number; lumpRet: number } | null {
  const p = prices.filter(x => x > 0); if (!(per > 0) || p.length < 2) return null;
  const invested = per * p.length, units = p.reduce((a, x) => a + per / x, 0), last = p[p.length - 1], lumpUnits = invested / p[0];
  return { invested, units, avg: invested / units, value: units * last, ret: units * last / invested - 1, lumpUnits, lumpValue: lumpUnits * last, lumpRet: lumpUnits * last / invested - 1 };
}
export const parsePrices = (txt: string): number[] => txt.split(/[\s,;]+/).map(Number).filter(x => isFinite(x) && x > 0);
export interface Rule { label: string; pct: number; addr?: string }
/** Split an incoming amount by percentage rules. Whatever is not allocated stays with you. Rounds down so the parts never exceed the whole. */
export function splitIncoming(amount: number, rules: Rule[], dp = 6): { parts: { label: string; addr?: string; amt: number }[]; kept: number; err: string } {
  const tot = rules.reduce((a, r) => a + (r.pct > 0 ? r.pct : 0), 0); if (!(amount > 0)) return { parts: [], kept: 0, err: 'Enter an amount above zero.' }; if (tot > 100 + 1e-9) return { parts: [], kept: amount, err: `Your rules add up to ${f(tot, 2)}%. They must be 100% or less.` };
  const k = 10 ** dp, parts = rules.filter(r => r.pct > 0).map(r => ({ label: r.label, addr: r.addr, amt: Math.floor(amount * r.pct / 100 * k) / k })), used = parts.reduce((a, x) => a + x.amt, 0);
  return { parts, kept: Math.round((amount - used) * k) / k, err: '' };
}

/** Trades that bring holdings (value in dollars) to target percentages. Positive = buy, negative = sell. Targets are scaled if they do not add to 100. */
export function rebalance(hold: Record<string, number>, target: Record<string, number>, minTrade = 1): { total: number; rows: { sym: string; now: number; nowPct: number; goal: number; goalPct: number; trade: number }[]; err: string } {
  const syms = Array.from(new Set([...Object.keys(hold), ...Object.keys(target)])), total = syms.reduce((a, s) => a + Math.max(0, hold[s] || 0), 0), tsum = syms.reduce((a, s) => a + Math.max(0, target[s] || 0), 0);
  if (!(total > 0)) return { total: 0, rows: [], err: 'Enter what you hold first.' }; if (!(tsum > 0)) return { total, rows: [], err: 'Enter your target percentages.' };
  const rows = syms.map(s => { const now = Math.max(0, hold[s] || 0), goalPct = Math.max(0, target[s] || 0) / tsum * 100, goal = total * goalPct / 100, d = goal - now; return { sym: s, now, nowPct: now / total * 100, goal, goalPct, trade: Math.abs(d) < minTrade ? 0 : d }; });
  return { total, rows, err: '' };
}
/** Share a list as a link and read it back. Only well-formed entries come back. */
export const shareList = (items: string[], base = ''): string => base + '#list=' + encodeURIComponent(items.join(','));
export const readList = (s: string): string[] => { const m = /#list=([^&]*)/.exec(s); if (!m) return []; try { return decodeURIComponent(m[1]).split(',').map(x => x.trim()).filter(x => /^[A-Za-z0-9_.:\-]{1,60}$/.test(x)).slice(0, 100); } catch { return []; } };

/** Realized gains by calendar year from lines "YYYY-MM-DD, qty, price" (negative qty = sell), using average cost. */
export function taxYears(txt: string): { years: { year: number; gain: number; sells: number }[]; csv: string; bad: string[]; left: number } {
  const fills: { t: number; qty: number; price: number }[] = [], bad: string[] = [];
  for (const l of txt.split(/\n/).map(x => x.trim()).filter(Boolean)) { const m = /^(\d{4}-\d{2}-\d{2})[\s,;]+(-?[\d.]+)[\s,;]+([\d.]+)$/.exec(l), t0 = m ? Date.parse(m[1] + 'T00:00:00Z') : NaN; if (!m || !isFinite(t0) || !(Number(m[2]) !== 0) || !(Number(m[3]) >= 0)) { bad.push(l); continue; } fills.push({ t: t0, qty: Number(m[2]), price: Number(m[3]) }); }
  const cb = costBasis(fills), by: Record<number, { gain: number; sells: number }> = {};
  for (const r of cb.rows) if (r.qty < 0) { const y = new Date(r.t).getUTCFullYear(), o = by[y] || (by[y] = { gain: 0, sells: 0 }); o.gain += r.gain; o.sells++; }
  const years = Object.keys(by).map(Number).sort().map(y => ({ year: y, gain: by[y].gain, sells: by[y].sells }));
  return { years, csv: toCsv([['date', 'quantity', 'price', 'realized gain'], ...cb.rows.map(r => [new Date(r.t).toISOString().slice(0, 10), r.qty, r.price, r.qty < 0 ? Math.round(r.gain * 100) / 100 : ''])]), bad, left: cb.qty };
}
/** An HTML button a website can paste in to take a LUMA payment. Everything is escaped; the link only carries what the buyer will see. */
export function checkoutSnippet(to: string, amount: string, label: string, base: string): string {
  const link = buildLink({ to, amount: amount || undefined, memo: label.slice(0, 80) || undefined }, base), a = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return `<a href="${a(link)}" target="_blank" rel="noopener" style="display:inline-block;padding:.7rem 1.2rem;border-radius:10px;background:#00c070;color:#04110a;font:600 16px system-ui,sans-serif;text-decoration:none">${a(label || 'Pay with LUMA')}</a>`;
}

/** Sort transactions into categories by keyword rules. Lines: "date, description, amount" (negative = money out). First matching rule wins. */
export const DEFAULT_CATS: { cat: string; words: string[] }[] = [{ cat: 'Food', words: ['cafe', 'coffee', 'pizza', 'restaurant', 'grocery', 'food'] }, { cat: 'Bills', words: ['rent', 'electric', 'internet', 'phone', 'insurance'] }, { cat: 'Travel', words: ['uber', 'lyft', 'flight', 'hotel', 'gas'] }, { cat: 'Income', words: ['salary', 'invoice', 'payment from', 'refund'] }];
export function categorize(txt: string, cats = DEFAULT_CATS): { rows: { date: string; desc: string; amt: number; cat: string }[]; totals: { cat: string; total: number; n: number }[]; bad: string[] } {
  const rows: { date: string; desc: string; amt: number; cat: string }[] = [], bad: string[] = [], by: Record<string, { total: number; n: number }> = {};
  for (const l of txt.split(/\n/).map(x => x.trim()).filter(Boolean)) { const m = /^([^,;]+)[,;]\s*(.+?)[,;]\s*(-?[\d.]+)$/.exec(l); if (!m || !isFinite(Number(m[3]))) { bad.push(l); continue; } const d = m[2].toLowerCase(), c = cats.find(x => x.words.some(w => d.includes(w)))?.cat || (Number(m[3]) >= 0 ? 'Other income' : 'Other spending'); rows.push({ date: m[1].trim(), desc: m[2].trim(), amt: Number(m[3]), cat: c }); const o = by[c] || (by[c] = { total: 0, n: 0 }); o.total += Number(m[3]); o.n++; }
  return { rows, totals: Object.entries(by).map(([cat, v]) => ({ cat, total: Math.round(v.total * 1e6) / 1e6, n: v.n })).sort((a, b) => a.total - b.total), bad };
}
export interface Persona { name: string; color: string; limit: number; note: string }
export function personaOk(list: Persona[], p: Persona): string { const n = p.name.trim(); if (!n) return 'Give the persona a name.'; if (list.some(x => x.name.toLowerCase() === n.toLowerCase())) return 'You already have a persona with that name.'; if (!/^#[0-9a-fA-F]{6}$/.test(p.color)) return 'Pick a colour.'; if (!(p.limit >= 0)) return 'The daily limit cannot be negative.'; if (list.length >= 12) return 'Twelve personas is the most.'; return ''; }

// ---------- screens ----------
const PK = 'starsky.labs.paper', SK = 'starsky.labs.split';
let MSG = '', DCA = { per: '100', prices: '1.00, 0.90, 0.80, 0.95, 1.10, 1.20' }, SPL = { amt: '1000' }, MARK: Record<string, string> = {};
const card = (h: string) => `<div class="card c12">${h}</div>`;
const note = () => (MSG ? `<div class="mut" style="margin:.4rem 0;color:#ffb020">${esc(MSG)}</div>` : '');
export function paperHtml(): string {
  const p: Paper = rd(PK, paperNew()), marks: Record<string, number> = {}; for (const k in MARK) marks[k] = Number(MARK[k]); const v = paperValue(p, marks), col = v.pl >= 0 ? '#00ff8c' : '#ff453a';
  return card(`<div class="k">Paper trading</div><div class="mut" style="font-size:.84rem;margin:.2rem 0 .6rem">Practice with 10,000 pretend dollars. Type any symbol and the price you want, so you can try an idea with no risk. Nothing is sent to the network.</div>
  <div class="row" style="gap:.4rem;flex-wrap:wrap"><input id="pp_s" placeholder="Symbol (e.g. LUMA)" style="width:9rem"><input id="pp_q" type="number" placeholder="Quantity" style="width:8rem"><input id="pp_p" type="number" placeholder="Price" style="width:8rem"><button class="pri acc" onclick="window.tkt.ppTrade('buy')">Buy</button><button onclick="window.tkt.ppTrade('sell')">Sell</button><button onclick="window.tkt.ppReset()">Start over</button></div>${note()}
  <div class="row" style="gap:1.4rem;margin:.7rem 0;flex-wrap:wrap"><div><div class="mut" style="font-size:.76rem">Practice cash</div><b>${f(p.cash)}</b></div><div><div class="mut" style="font-size:.76rem">Total value</div><b>${f(v.value)}</b></div><div><div class="mut" style="font-size:.76rem">Profit or loss</div><b style="color:${col}">${v.pl >= 0 ? '+' : ''}${f(v.pl)}</b></div></div>
  ${v.rows.length ? `<table style="width:100%;font-size:.86rem"><tr class="mut"><td>Holding</td><td>Qty</td><td>Avg price</td><td>Current price</td><td>Profit</td></tr>${v.rows.map(r => `<tr><td>${esc(r.sym)}</td><td>${f(r.qty, 6)}</td><td>${f(r.avg, 6)}</td><td><input type="number" value="${esc(MARK[r.sym] ?? String(r.mark))}" style="width:6rem" onchange="window.tkt.ppMark('${esc(r.sym)}',this.value)"></td><td style="color:${r.pl >= 0 ? '#00ff8c' : '#ff453a'}">${r.pl >= 0 ? '+' : ''}${f(r.pl)}</td></tr>`).join('')}</table>` : '<div class="mut" style="font-size:.84rem">No practice holdings yet.</div>'}
  ${p.log.length ? `<div class="k" style="margin-top:.8rem">Recent practice trades</div>${p.log.slice(0, 8).map(l => `<div class="mut" style="font-size:.8rem">${new Date(l.t).toLocaleString()} · ${l.side} ${f(l.qty, 6)} ${esc(l.sym)} at ${f(l.px, 6)}</div>`).join('')}` : ''}`);
}
export function dcaHtml(): string {
  const r = dca(Number(DCA.per), parsePrices(DCA.prices));
  return card(`<div class="k">DCA and what-if simulator</div><div class="mut" style="font-size:.84rem;margin:.2rem 0 .6rem">Dollar-cost averaging means buying the same amount on a schedule. Paste the price at each purchase and see how it compares with buying everything at the start.</div>
  <div class="row" style="gap:.4rem;flex-wrap:wrap;align-items:flex-end"><label>Amount per purchase<br><input id="dc_a" type="number" value="${esc(DCA.per)}" style="width:8rem"></label><label style="flex:1;min-width:14rem">Prices, one per purchase (comma separated)<br><input id="dc_p" value="${esc(DCA.prices)}" style="width:100%"></label><button class="pri acc" onclick="window.tkt.dcaRun()">Run</button></div>
  ${r ? `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(11rem,1fr));gap:.5rem;margin-top:.8rem">${[['Invested', f(r.invested)], ['Units bought', f(r.units, 6)], ['Average price', f(r.avg, 6)], ['Value now', f(r.value)], ['Return, spread out', (r.ret >= 0 ? '+' : '') + f(r.ret * 100, 1) + '%'], ['Return, all at once', (r.lumpRet >= 0 ? '+' : '') + f(r.lumpRet * 100, 1) + '%']].map(([k, v]) => `<div style="border:1px solid rgba(120,140,180,.25);border-radius:12px;padding:.6rem"><div class="mut" style="font-size:.74rem">${k}</div><b>${v}</b></div>`).join('')}</div><div class="mut" style="font-size:.8rem;margin-top:.5rem">${r.ret > r.lumpRet ? 'Spreading the buys beat buying everything at the first price.' : 'Buying everything at the first price did better here.'} Past prices say nothing about the future.</div>` : '<div class="mut" style="margin-top:.6rem">Enter an amount and at least two prices.</div>'}`);
}
export function splitHtml(): string {
  const rules: Rule[] = rd(SK, [{ label: 'Savings', pct: 10 }, { label: 'Giving', pct: 5 }]), r = splitIncoming(Number(SPL.amt), rules), tot = rules.reduce((a, x) => a + x.pct, 0);
  return card(`<div class="k">Income auto-split planner</div><div class="mut" style="font-size:.84rem;margin:.2rem 0 .6rem">Set your rules once (for example 10% to savings). Enter what you received and get the exact amounts, ready to paste into Bulk pay. Whatever is not allocated stays in your wallet.</div>
  ${rules.map((x, i) => `<div class="row" style="gap:.4rem;margin-bottom:.3rem;flex-wrap:wrap"><b style="width:7rem">${esc(x.label)}</b><span>${f(x.pct, 2)}%</span><span class="mut" style="flex:1;font-size:.78rem">${x.addr ? esc(x.addr) : 'no address yet'}</span><button class="sm" onclick="window.tkt.spRm(${i})">Remove</button></div>`).join('') || '<div class="mut">No rules yet.</div>'}
  <div class="row" style="gap:.4rem;flex-wrap:wrap;margin:.5rem 0"><input id="sp_l" placeholder="Name" style="width:8rem"><input id="sp_p" type="number" placeholder="%" style="width:5rem"><input id="sp_a" placeholder="Address (optional)" style="flex:1;min-width:12rem"><button onclick="window.tkt.spAdd()">Add rule</button></div>${note()}<div class="mut" style="font-size:.78rem">Rules total ${f(tot, 2)}%.</div>
  <div class="row" style="gap:.4rem;margin:.7rem 0;align-items:flex-end"><label>I received<br><input id="sp_x" type="number" value="${esc(SPL.amt)}" style="width:9rem"></label><button class="pri acc" onclick="window.tkt.spRun()">Calculate</button></div>
  ${r.err ? `<div style="color:#ffb020">${esc(r.err)}</div>` : `${r.parts.map(x => `<div class="dxkv" style="display:flex;justify-content:space-between"><span>${esc(x.label)}</span><b>${f(x.amt, 6)}</b></div>`).join('')}<div class="dxkv" style="display:flex;justify-content:space-between"><span class="mut">You keep</span><b>${f(r.kept, 6)}</b></div>${r.parts.some(x => x.addr) ? `<button style="margin-top:.5rem" onclick="window.tkt.spCopy()">Copy as Bulk pay lines</button>` : ''}`}`);
}

let TEXP = 0;
let RB = { hold: 'LUMA 500\nUSD 300\nBTC 200', tgt: 'LUMA 50\nUSD 30\nBTC 20' }, TIP = { name: '', amt: '', memo: '' }, SH = '';
const parsePairs = (txt: string): Record<string, number> => { const o: Record<string, number> = {}; for (const l of txt.split(/\n/)) { const m = /^\s*([A-Za-z0-9_.-]+)[\s,:=]+([\d.]+)%?\s*$/.exec(l); if (m) o[m[1].toUpperCase()] = Number(m[2]); } return o; };
export function rebalHtml(): string {
  const r = rebalance(parsePairs(RB.hold), parsePairs(RB.tgt));
  return card(`<div class="k">Rebalance planner</div><div class="mut" style="font-size:.84rem;margin:.2rem 0 .6rem">Enter what you hold (symbol and dollar value, one per line) and the percentages you want. It shows what to buy or sell to get there. It only plans; it never trades.</div>
  <div class="row" style="gap:.6rem;flex-wrap:wrap"><label style="flex:1;min-width:12rem">I hold<br><textarea id="rb_h" rows="5" style="width:100%">${esc(RB.hold)}</textarea></label><label style="flex:1;min-width:12rem">I want (%)<br><textarea id="rb_t" rows="5" style="width:100%">${esc(RB.tgt)}</textarea></label></div><button class="pri acc" style="margin:.5rem 0" onclick="window.tkt.rbRun()">Plan it</button>
  ${r.err ? `<div style="color:#ffb020">${esc(r.err)}</div>` : `<table style="width:100%;font-size:.86rem"><tr class="mut"><td>Asset</td><td>Now</td><td>Goal</td><td>Do this</td></tr>${r.rows.map(x => `<tr><td>${esc(x.sym)}</td><td>${f(x.now)} (${f(x.nowPct, 1)}%)</td><td>${f(x.goal)} (${f(x.goalPct, 1)}%)</td><td style="color:${x.trade > 0 ? '#00ff8c' : x.trade < 0 ? '#ff453a' : '#9aa3b2'}">${x.trade === 0 ? 'Leave as is' : (x.trade > 0 ? 'Buy ' : 'Sell ') + f(Math.abs(x.trade))}</td></tr>`).join('')}</table>`}`);
}
export function tipHtml(): string {
  const me = ctx.account() || '', link = me ? buildLink({ to: me, amount: TIP.amt || undefined, memo: TIP.memo || undefined, exp: TEXP ? Math.floor(Date.now() / 1000) + TEXP : undefined }, location.origin + location.pathname) : '';
  return card(`<div class="k">Payment and tip link</div><div class="mut" style="font-size:.84rem;margin:.2rem 0 .6rem">Make a link anyone can open to pay you. Leave the amount empty so they choose, or set one for an invoice or a tip. It opens the payment screen already filled in.</div>
  <div class="row" style="gap:.4rem;flex-wrap:wrap"><input id="tp_a" type="number" placeholder="Amount (optional)" value="${esc(TIP.amt)}" style="width:10rem"><input id="tp_m" placeholder="Note shown to the payer" value="${esc(TIP.memo)}" style="flex:1;min-width:12rem" maxlength="80"><select id="tp_e" title="How long the link works"><option value="0">Never expires</option><option value="3600" ${TEXP === 3600 ? 'selected' : ''}>1 hour</option><option value="86400" ${TEXP === 86400 ? 'selected' : ''}>1 day</option><option value="604800" ${TEXP === 604800 ? 'selected' : ''}>7 days</option></select><button class="pri acc" onclick="window.tkt.tipRun()">Make link</button></div>
  ${link ? `<div style="margin-top:.7rem;word-break:break-all;font-size:.82rem" class="mut">${esc(link)}</div><button style="margin-top:.4rem" onclick="window.tkt.tipCopy()">Copy link</button>${note()}` : '<div class="mut" style="margin-top:.6rem">Open a wallet first, then this makes a link to it.</div>'}`);
}
export function shareHtml(): string {
  return card(`<div class="k">Share a list</div><div class="mut" style="font-size:.84rem;margin:.2rem 0 .6rem">Turn a list of symbols into a link a friend can open, or load a link someone sent you.</div>
  <div class="row" style="gap:.4rem;flex-wrap:wrap"><input id="sh_i" placeholder="LUMA, BTC, ETH" style="flex:1;min-width:14rem"><button class="pri acc" onclick="window.tkt.shMake()">Make link</button></div>${SH ? `<div style="margin-top:.6rem;word-break:break-all;font-size:.82rem" class="mut">${esc(SH)}</div>` : ''}
  <div class="row" style="gap:.4rem;flex-wrap:wrap;margin-top:.8rem"><input id="sh_l" placeholder="Paste a shared link" style="flex:1;min-width:14rem"><button onclick="window.tkt.shRead()">Read it</button></div>${note()}`);
}

let TAX = '2025-01-10, 100, 1.00\n2025-06-01, -40, 1.50\n2026-02-01, -30, 2.00', WG = { amt: '', label: 'Pay with LUMA' };
export function taxHtml(): string {
  const r = taxYears(TAX);
  return card(`<div class="k">Tax summary</div><div class="mut" style="font-size:.84rem;margin:.2rem 0 .6rem">Paste your buys and sells for one asset: date, quantity (negative for a sell) and price. It uses average cost and shows realized gains per year. It is a helper for your records, not tax advice.</div>
  <textarea id="tx_t" rows="6" style="width:100%">${esc(TAX)}</textarea><div class="row" style="gap:.4rem;margin:.5rem 0"><button class="pri acc" onclick="window.tkt.taxRun()">Calculate</button>${r.years.length ? '<button onclick="window.tkt.taxCsv()">Copy CSV</button>' : ''}</div>
  ${r.bad.length ? `<div style="color:#ffb020;font-size:.82rem">Skipped ${r.bad.length} line(s) I could not read: ${esc(r.bad.slice(0, 2).join(' | '))}</div>` : ''}${note()}
  ${r.years.length ? r.years.map(y => `<div class="dxkv" style="display:flex;justify-content:space-between"><span>${y.year} · ${y.sells} sale${y.sells === 1 ? '' : 's'}</span><b style="color:${y.gain >= 0 ? '#00ff8c' : '#ff453a'}">${y.gain >= 0 ? '+' : ''}${f(y.gain)}</b></div>`).join('') + `<div class="mut" style="font-size:.8rem;margin-top:.4rem">Still holding ${f(r.left, 6)} units.</div>` : '<div class="mut">No sales yet, so no realized gains.</div>'}`);
}
export function widgetHtml(): string {
  const me = ctx.account() || '', code = me ? checkoutSnippet(me, WG.amt, WG.label, location.origin + location.pathname) : '';
  return card(`<div class="k">Checkout button for your website</div><div class="mut" style="font-size:.84rem;margin:.2rem 0 .6rem">Paste one line of HTML into any site and customers can pay you in LUMA. It opens Starsky with the payment filled in.</div>
  <div class="row" style="gap:.4rem;flex-wrap:wrap"><input id="wg_l" value="${esc(WG.label)}" placeholder="Button text" style="width:12rem" maxlength="80"><input id="wg_a" type="number" value="${esc(WG.amt)}" placeholder="Fixed amount (optional)" style="width:11rem"><button class="pri acc" onclick="window.tkt.wgRun()">Make button</button></div>
  ${code ? `<div style="margin:.7rem 0">${code}</div><textarea readonly rows="4" style="width:100%;font-size:.78rem">${esc(code)}</textarea><button style="margin-top:.4rem" onclick="window.tkt.wgCopy()">Copy code</button>${note()}` : '<div class="mut" style="margin-top:.6rem">Open a wallet first.</div>'}`);
}

let BK = '2026-12-01, Coffee shop, -4.5\n2026-12-02, Invoice 1042, 250\n2026-12-03, Rent, -900\n2026-12-03, Gift to Sam, -20', PK2 = 'starsky.labs.personas';
export function booksHtml(): string {
  const r = categorize(BK);
  return card(`<div class="k">Bookkeeping labels</div><div class="mut" style="font-size:.84rem;margin:.2rem 0 .6rem">Paste lines of date, description, amount (negative for money out). It sorts them into Food, Bills, Travel, Income or Other and totals each group.</div><textarea id="bk_t" rows="6" style="width:100%">${esc(BK)}</textarea><button class="pri acc" style="margin:.5rem 0" onclick="window.tkt.bkRun()">Sort them</button>
  ${r.bad.length ? `<div style="color:#ffb020;font-size:.82rem">Skipped ${r.bad.length} line(s) I could not read.</div>` : ''}${r.totals.map(x => `<div class="dxkv" style="display:flex;justify-content:space-between"><span>${esc(x.cat)} <span class="mut">(${x.n})</span></span><b style="color:${x.total >= 0 ? '#00ff8c' : '#ff453a'}">${x.total >= 0 ? '+' : ''}${f(x.total)}</b></div>`).join('') || '<div class="mut">Nothing to sort yet.</div>'}`);
}
export function personasHtml(): string {
  const l: Persona[] = rd(PK2, []);
  return card(`<div class="k">Personas</div><div class="mut" style="font-size:.84rem;margin:.2rem 0 .6rem">Name the different ways you use money (Work, Personal, Trading), each with a colour, a note and a daily limit you want to stay under. This is a reminder list in this browser; it does not change what the wallet allows.</div>
  ${l.map((x, i) => `<div class="row" style="gap:.5rem;align-items:center;margin-bottom:.3rem"><i style="width:.8rem;height:.8rem;border-radius:50%;background:${esc(x.color)}"></i><b style="width:8rem">${esc(x.name)}</b><span class="mut" style="flex:1;font-size:.8rem">${x.limit ? 'limit ' + f(x.limit) + ' a day · ' : ''}${esc(x.note)}</span><button class="sm" onclick="window.tkt.psRm(${i})">Remove</button></div>`).join('') || '<div class="mut">No personas yet.</div>'}
  <div class="row" style="gap:.4rem;flex-wrap:wrap;margin-top:.6rem"><input id="ps_n" placeholder="Name" style="width:9rem" maxlength="30"><input id="ps_c" type="color" value="#4f7cff"><input id="ps_l" type="number" placeholder="Daily limit" style="width:8rem"><input id="ps_o" placeholder="Note" style="flex:1;min-width:10rem" maxlength="80"><button onclick="window.tkt.psAdd()">Add</button></div>${note()}`);
}
export const tabs: [string, string][] = [['paper', 'Paper trading'], ['dca', 'DCA & what-if'], ['split', 'Income split'], ['rebal', 'Rebalance'], ['tip', 'Payment link'], ['share', 'Share a list'], ['tax', 'Tax summary'], ['widget', 'Checkout button'], ['books', 'Bookkeeping'], ['personas', 'Personas']];
export const html = (v: string) => (v === 'paper' ? paperHtml() : v === 'dca' ? dcaHtml() : v === 'rebal' ? rebalHtml() : v === 'tip' ? tipHtml() : v === 'share' ? shareHtml() : v === 'books' ? booksHtml() : v === 'personas' ? personasHtml() : v === 'tax' ? taxHtml() : v === 'widget' ? widgetHtml() : splitHtml());
const val = (id: string) => ((document.getElementById(id) as HTMLInputElement | null)?.value || '').trim();
export function makeApi(repaint: () => void) {
  return {
    ppTrade(side: 'buy' | 'sell') { const p: Paper = rd(PK, paperNew()); MSG = paperTrade(p, side, val('pp_s'), Number(val('pp_q')), Number(val('pp_p'))); if (!MSG) { wr(PK, p); const s = val('pp_s').toUpperCase(); if (!MARK[s]) MARK[s] = val('pp_p'); } repaint(); },
    ppMark(sym: string, v: string) { MARK[sym] = v; repaint(); }, ppReset() { wr(PK, paperNew()); MARK = {}; MSG = ''; repaint(); },
    dcaRun() { DCA = { per: val('dc_a'), prices: val('dc_p') }; repaint(); },
    spAdd() { const l = val('sp_l'), pc = Number(val('sp_p')), a = val('sp_a'); const rules: Rule[] = rd(SK, [{ label: 'Savings', pct: 10 }, { label: 'Giving', pct: 5 }]);
      if (!l || !(pc > 0 && pc <= 100)) MSG = 'Give the rule a name and a percentage between 0 and 100.'; else if (a && !/^(r[1-9A-HJ-NP-Za-km-z]{24,34}|L[1-9A-HJ-NP-Za-km-z]{24,34})$/.test(a)) MSG = 'That address does not look right.'; else if (rules.reduce((s, x) => s + x.pct, 0) + pc > 100) MSG = 'Your rules would add up to more than 100%.'; else { rules.push({ label: l, pct: pc, addr: a || undefined }); wr(SK, rules); MSG = ''; } repaint(); },
    spRm(i: number) { const rules: Rule[] = rd(SK, []); rules.splice(i, 1); wr(SK, rules); repaint(); },
    rbRun() { RB = { hold: (document.getElementById('rb_h') as HTMLTextAreaElement | null)?.value || '', tgt: (document.getElementById('rb_t') as HTMLTextAreaElement | null)?.value || '' }; repaint(); },
    tipRun() { TIP = { name: '', amt: val('tp_a'), memo: val('tp_m') }; TEXP = Number(val('tp_e') || 0); MSG = ''; repaint(); },
    tipCopy() { const me = ctx.account() || '', l = buildLink({ to: me, amount: TIP.amt || undefined, memo: TIP.memo || undefined, exp: TEXP ? Math.floor(Date.now() / 1000) + TEXP : undefined }, location.origin + location.pathname); try { void navigator.clipboard.writeText(l); MSG = 'Copied.'; } catch { MSG = 'Select the link above and copy it.'; } repaint(); },
    shMake() { const items = val('sh_i').split(/[,\s]+/).filter(Boolean); SH = items.length ? shareList(items, location.origin + location.pathname) : ''; repaint(); },
    shRead() { const l = readList(val('sh_l')); MSG = l.length ? 'Found: ' + l.join(', ') : 'No list found in that link.'; repaint(); },
    taxRun() { TAX = (document.getElementById('tx_t') as HTMLTextAreaElement | null)?.value || ''; MSG = ''; repaint(); },
    taxCsv() { try { void navigator.clipboard.writeText(taxYears(TAX).csv); MSG = 'CSV copied.'; } catch { MSG = 'Could not copy.'; } repaint(); },
    wgRun() { WG = { amt: val('wg_a'), label: val('wg_l') || 'Pay with LUMA' }; MSG = ''; repaint(); },
    wgCopy() { try { void navigator.clipboard.writeText(checkoutSnippet(ctx.account() || '', WG.amt, WG.label, location.origin + location.pathname)); MSG = 'Copied.'; } catch { MSG = 'Select the code and copy it.'; } repaint(); },
    bkRun() { BK = (document.getElementById('bk_t') as HTMLTextAreaElement | null)?.value || ''; repaint(); },
    psAdd() { const l: Persona[] = rd(PK2, []), p: Persona = { name: val('ps_n'), color: val('ps_c') || '#4f7cff', limit: Number(val('ps_l') || 0), note: val('ps_o') }; MSG = personaOk(l, p); if (!MSG) { l.push({ ...p, name: p.name.trim() }); wr(PK2, l); } repaint(); },
    psRm(i: number) { const l: Persona[] = rd(PK2, []); l.splice(i, 1); wr(PK2, l); repaint(); },
    spRun() { SPL = { amt: val('sp_x') }; repaint(); },
    spCopy() { const rules: Rule[] = rd(SK, []), r = splitIncoming(Number(SPL.amt), rules); const txt = r.parts.filter(x => x.addr && x.amt > 0).map(x => `${x.addr}, ${x.amt}`).join('\n'); try { void navigator.clipboard.writeText(txt); MSG = 'Copied. Paste it into Bulk pay.'; } catch { MSG = txt; } repaint(); },
  };
}
