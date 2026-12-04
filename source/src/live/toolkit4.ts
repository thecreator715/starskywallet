// Toolkit "Labs": paper trading, a DCA / what-if simulator and an income auto-split planner. Nothing here signs or sends; everything is local to this browser.
import { esc } from './util.ts';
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
export const tabs: [string, string][] = [['paper', 'Paper trading'], ['dca', 'DCA & what-if'], ['split', 'Income split']];
export const html = (v: string) => (v === 'paper' ? paperHtml() : v === 'dca' ? dcaHtml() : splitHtml());
const val = (id: string) => ((document.getElementById(id) as HTMLInputElement | null)?.value || '').trim();
export function makeApi(repaint: () => void) {
  return {
    ppTrade(side: 'buy' | 'sell') { const p: Paper = rd(PK, paperNew()); MSG = paperTrade(p, side, val('pp_s'), Number(val('pp_q')), Number(val('pp_p'))); if (!MSG) { wr(PK, p); const s = val('pp_s').toUpperCase(); if (!MARK[s]) MARK[s] = val('pp_p'); } repaint(); },
    ppMark(sym: string, v: string) { MARK[sym] = v; repaint(); }, ppReset() { wr(PK, paperNew()); MARK = {}; MSG = ''; repaint(); },
    dcaRun() { DCA = { per: val('dc_a'), prices: val('dc_p') }; repaint(); },
    spAdd() { const l = val('sp_l'), pc = Number(val('sp_p')), a = val('sp_a'); const rules: Rule[] = rd(SK, [{ label: 'Savings', pct: 10 }, { label: 'Giving', pct: 5 }]);
      if (!l || !(pc > 0 && pc <= 100)) MSG = 'Give the rule a name and a percentage between 0 and 100.'; else if (a && !/^(r[1-9A-HJ-NP-Za-km-z]{24,34}|L[1-9A-HJ-NP-Za-km-z]{24,34})$/.test(a)) MSG = 'That address does not look right.'; else if (rules.reduce((s, x) => s + x.pct, 0) + pc > 100) MSG = 'Your rules would add up to more than 100%.'; else { rules.push({ label: l, pct: pc, addr: a || undefined }); wr(SK, rules); MSG = ''; } repaint(); },
    spRm(i: number) { const rules: Rule[] = rd(SK, []); rules.splice(i, 1); wr(SK, rules); repaint(); },
    spRun() { SPL = { amt: val('sp_x') }; repaint(); },
    spCopy() { const rules: Rule[] = rd(SK, []), r = splitIncoming(Number(SPL.amt), rules); const txt = r.parts.filter(x => x.addr && x.amt > 0).map(x => `${x.addr}, ${x.amt}`).join('\n'); try { void navigator.clipboard.writeText(txt); MSG = 'Copied. Paste it into Bulk pay.'; } catch { MSG = txt; } repaint(); },
  };
}
