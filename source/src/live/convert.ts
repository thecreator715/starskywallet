// Convert all tokens to the native coin (LUMA). Pure planning functions are exported and tested; the card lives on Portfolio.
// Each token is its own swap, signed in order. Nothing runs without a preview. NFTs are never touched.
import { ctx } from './ctx.ts';
import { esc, hexName, NATIVE, amtTx, akey, type Asset } from './util.ts';
import * as M from './market.ts';
import * as More from './more.ts';

export interface Hold { key: string; name: string; bal: number; a: Asset; lp?: boolean }
export interface Q { out: number; impact: number; src: string }
export type RowState = 'ok' | 'impact' | 'none' | 'dust';
export interface Row { key: string; name: string; bal: number; out: number; impact: number; src: string; state: RowState; reason: string; run: boolean }
export const DEFAULT_SLIP = 1;

/** Decide what happens to each token. impactLimit is a percent; a token over it is skipped unless named in override. */
export function planConvert(holds: Hold[], quotes: Record<string, Q | null>, impactLimit = DEFAULT_SLIP, override: Set<string> = new Set(), unchecked: Set<string> = new Set()): { rows: Row[]; total: number; count: number } {
  const rows: Row[] = holds.map(h => {
    const q = quotes[h.key];
    const base = { key: h.key, name: h.name, bal: h.bal, out: 0, impact: 0, src: '', run: false };
    if (!(h.bal > 0)) return { ...base, state: 'dust' as RowState, reason: 'Nothing to convert.' };
    if (h.lp) return { ...base, state: 'none' as RowState, reason: 'This is a pool share. Withdraw it from the Pools page instead.' };
    if (!q || !(q.out > 0)) return { ...base, state: 'none' as RowState, reason: 'No route to LUMA or not enough liquidity.' };
    const imp = q.impact * 100, over = imp > impactLimit;
    const st: RowState = over && !override.has(h.key) ? 'impact' : 'ok';
    return { ...base, out: q.out, impact: imp, src: q.src, state: st, reason: st === 'impact' ? `Price impact ${imp.toFixed(2)}% is above your ${impactLimit}% limit.` : '', run: st === 'ok' && !unchecked.has(h.key) };
  });
  const sel = rows.filter(r => r.run);
  return { rows, total: sel.reduce((t, r) => t + r.out, 0), count: sel.length };
}
/** the least the swap may return: quote minus the slippage allowance, never zero */
export const minOut = (out: number, slipPct: number) => Math.max(1e-9, out * (1 - slipPct / 100));
/** big conversions need a typed word, like big payments */
export const needsTyping = (total: number, threshold: number) => threshold > 0 && total >= threshold;
/** network fees for n swaps (one transaction each) plus optional line removals */
export const feeTotal = (n: number, fee: number, removals = 0) => +(fee * (n + removals)).toFixed(8);

const CV: any = { amt: {} as Record<string, number>, usdPx: null as number | null, holds: [] as Hold[], quotes: {} as Record<string, Q | null>, slip: DEFAULT_SLIP, over: new Set<string>(), off: new Set<string>(), clean: false, busy: false, log: [] as string[], loaded: false };
const $ = (id: string) => document.getElementById(id);
const num = (n: number, d = 4) => Number(n).toLocaleString('en', { maximumFractionDigits: d });

async function holdings(): Promise<Hold[]> {
  const r: any = await ctx.req('account_lines', { account: ctx.account(), limit: 400 });
  return ((r && r.lines) || []).filter((l: any) => Number(l.balance) > 0).map((l: any) => ({ key: akey({ c: l.currency, i: l.account }), name: (() => { const lp = M.lpPoolOf({ c: l.currency, i: l.account }); return lp ? `${lp.a.c === 'native' ? ctx.native() : hexName(lp.a.c)}/${lp.b.c === 'native' ? ctx.native() : hexName(lp.b.c)} LP` : hexName(l.currency); })(), bal: Number(l.balance), a: { c: l.currency, i: l.account }, lp: !!M.lpPoolOf({ c: l.currency, i: l.account }) }));
}
const amountOf = (h: Hold): number => { const a = CV.amt[h.key]; return a == null ? h.bal : Math.max(0, Math.min(h.bal, a)); };
const quoteOneRaw = async (h: Hold) => { const amt = amountOf(h); if (h.lp || !(amt > 0)) return null; try { const q = await M.quote({ id: h.key + '/native', base: h.a, quote: NATIVE, label: h.name, pool: null } as any, 'sell', amt); return q ? { out: q.out, impact: q.impact, src: q.src } : null; } catch { return null; } };
const reqTimers: Record<string, any> = {};
function requote(h: Hold) { clearTimeout(reqTimers[h.key]); reqTimers[h.key] = setTimeout(async () => { CV.quotes[h.key] = await quoteOneRaw(h); paint(); }, 250); }
async function quoteAll() {
  CV.quotes = {};
  await Promise.all(CV.holds.map(async (h: Hold) => {
    CV.quotes[h.key] = await quoteOneRaw(h);
  }));
}
function plan() { return planConvert(CV.holds.map((h: Hold) => ({ ...h, bal: amountOf(h) })), CV.quotes, CV.slip, CV.over, CV.off); }
function html(): string {
  if (!CV.loaded) return `<div class="k" style="margin:0">Convert to ${esc(ctx.native())}</div><div class="mut" style="margin-top:.4rem">Reading your tokens and live prices…</div>`;
  if (!CV.holds.length) return `<div class="k" style="margin:0">Convert to ${esc(ctx.native())}</div><div class="mut" style="margin-top:.4rem">You hold no tokens, so there is nothing to convert. NFTs are never converted.</div>`;
  const p = plan(), n = ctx.native();
  const canRun = (r: Row) => r.state === 'ok' || r.state === 'impact';
  const conv = p.rows.filter(canRun), allOn = conv.length > 0 && conv.every(r => r.run), single = conv.filter(r => r.run).length === 1 && !allOn ? conv.find(r => r.run) : null;
  const selVal = conv.length === 1 ? (conv[0].run ? conv[0].key : '') : allOn ? '*' : single ? single.key : conv.some(r => r.run) ? '*' : '';
  const sum = conv.reduce((t, r) => t + r.out, 0);
  const opts = (conv.length > 1 ? `<option value="*" ${selVal === '*' ? 'selected' : ''}>All convertible tokens (${conv.length}) · about ${esc(num(sum))} ${esc(n)}</option>` : '') + p.rows.map(r => canRun(r)
    ? `<option value="${esc(r.key)}" ${selVal === r.key ? 'selected' : ''}>${esc(r.name)} · ${esc(num(r.bal))} → about ${esc(num(r.out))} ${esc(n)}${r.state === 'impact' ? ' (high impact)' : ''}</option>`
    : `<option value="${esc(r.key)}" disabled>${esc(r.name)} · ${esc(r.reason.slice(0, 40))}</option>`).join('');
  const sel = p.rows.filter(r => r.run), fee = feeTotal(p.count, 0.00001, CV.clean ? p.count : 0);
  const rows = p.rows.map(r => `<tr style="${r.state === 'ok' ? '' : 'opacity:.55'}"><td><b>${esc(r.name)}</b></td><td class="mono" style="text-align:right">${esc(num(heldOf(r.key)))}</td><td style="text-align:right">${r.state === 'none' ? '–' : `<input value="${esc(String(+r.bal.toPrecision(10)))}" inputmode="decimal" style="width:8rem;text-align:right" onchange="window.xcv.amt('${esc(r.key)}',this.value)"> <a href="#" onclick="window.xcv.pct('${esc(r.key)}',100);return false">max</a>`}</td><td class="mono" style="text-align:right">${r.out ? esc(num(r.out)) + ' ' + esc(n) : '–'}</td><td style="font-size:.76rem">${r.state === 'ok' ? `<span class="mut">impact ${r.impact.toFixed(2)}% · ${esc(r.src)}</span>` : `<span class="${r.state === 'impact' ? 'warnc' : 'dn'}">${esc(r.reason)}</span>${r.state === 'impact' ? ` <a href="#" onclick="window.xcv.over('${esc(r.key)}');return false">Convert anyway</a>` : ''}`}</td></tr>`).join('');
  return `<div class="row" style="gap:.5rem;align-items:center;flex-wrap:wrap"><div class="k" style="margin:0">Convert to ${esc(n)}</div>
    <select id="xcv_pick" aria-label="Token to convert" onchange="window.xcv.pick(this.value)" style="flex:1 1 15rem;min-width:11rem;max-width:100%">${opts}</select>
    <button class="pri" id="xcv_go" ${p.count && !CV.busy ? '' : 'disabled'} onclick="window.xcv.go()">${CV.busy ? 'Converting…' : p.count ? `Convert ${p.count === 1 ? sel[0].name : p.count + ' tokens'}` : 'Convert'}</button>
    <button class="sm ghost" title="Refresh prices" onclick="window.xcv.load()">↻</button></div>
  ${amtBox(p, sel, n)}
  <div class="mut" style="font-size:.78rem;margin-top:.35rem">${p.count ? `You get about <b>${esc(num(p.total))} ${esc(n)}</b>${CV.usdPx != null ? ` (about ${esc(usd(p.total * CV.usdPx))})` : ''} · fees about ${esc(String(fee))} ${esc(n)}` : 'Nothing selected.'}</div>
  ${est(p, sel, n, fee)}
  <details ${CV.open ? 'open' : ''} ontoggle="window.xcv.tg(this.open)" style="margin-top:.35rem"><summary class="mut" style="font-size:.78rem;cursor:pointer">Details and options</summary>
    <div style="overflow:auto;margin-top:.4rem"><table class="hxt" style="width:100%;font-size:.8rem"><thead><tr><th>Token</th><th style="text-align:right">Held</th><th style="text-align:right">Amount to convert</th><th style="text-align:right">You get</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="row" style="gap:.8rem;align-items:center;flex-wrap:wrap;margin-top:.5rem"><label style="font-size:.78rem">Price impact limit <input id="xcv_slip" type="number" min="0.1" max="50" step="0.1" value="${CV.slip}" style="width:4.2rem" onchange="window.xcv.slip(this.value)"> %</label><label style="font-size:.78rem"><input type="checkbox" ${CV.clean ? 'checked' : ''} onchange="window.xcv.clean(this.checked)"> Remove emptied token lines afterwards</label></div>
    <div class="mut" style="font-size:.74rem;margin-top:.3rem">Swaps cannot be undone once validated. Tokens with no market are left alone.</div></details>
  <div id="xcv_log" class="mut" style="font-size:.8rem;margin-top:.4rem">${CV.log.map((l: string) => `<div>${esc(l)}</div>`).join('')}</div>`;
}
const heldOf = (k: string) => (CV.holds.find((x: Hold) => x.key === k) || { bal: 0 }).bal;
const usd = (v: number) => '$' + Number(v).toLocaleString('en', { maximumFractionDigits: v < 1 ? 4 : 2 });
const kv = (k: string, v: string) => `<div style="display:flex;justify-content:space-between;gap:.8rem;padding:.2rem 0;border-bottom:1px solid #ffffff10"><span class="mut">${k}</span><span>${v}</span></div>`;
/** one token selected: type or pick the exact amount to convert */
function amtBox(p: any, sel: Row[], n: string): string {
  if (sel.length !== 1) return '';
  const r = sel[0], h = CV.holds.find((x: Hold) => x.key === r.key) as Hold; if (!h) return '';
  const a = amountOf(h), pc = h.bal > 0 ? (a / h.bal) * 100 : 0;
  const chips = [25, 50, 75, 100].map(v => `<button class="sm ${Math.abs(pc - v) < 0.01 ? 'pri' : ''}" onclick="window.xcv.pct('${esc(h.key)}',${v})">${v === 100 ? 'MAX' : v + '%'}</button>`).join(' ');
  return `<div class="row" style="gap:.5rem;align-items:center;flex-wrap:wrap;margin-top:.5rem"><span class="mut" style="font-size:.78rem">Amount of ${esc(h.name)}</span><input id="xcv_amt" inputmode="decimal" value="${esc(String(+a.toPrecision(12)))}" onchange="window.xcv.amt('${esc(h.key)}',this.value)" style="width:11rem">${chips}<span class="mut" style="font-size:.76rem">of ${esc(num(h.bal, 8))} held (${pc.toFixed(1)}%)</span></div>`;
}
/** full estimates for the selection */
function est(p: any, sel: Row[], n: string, fee: number): string {
  if (!sel.length) return '';
  const minTot = sel.reduce((t, r) => t + minOut(r.out, CV.slip), 0), worst = Math.max(...sel.map(r => r.impact)), avg = p.total > 0 ? sel.reduce((t, r) => t + r.impact * r.out, 0) / p.total : 0;
  const u = (v: number) => (CV.usdPx != null ? ` <small class="mut">about ${esc(usd(v * CV.usdPx))}</small>` : '');
  let one = '';
  if (sel.length === 1) {
    const r = sel[0], h = CV.holds.find((x: Hold) => x.key === r.key) as Hold, a = amountOf(h);
    one = kv('Rate', `1 ${esc(r.name)} = ${esc(num(r.out / a, 8))} ${esc(n)}`) + kv('Route', esc(r.src)) + kv('Left in your wallet', `${esc(num(h.bal - a, 8))} ${esc(r.name)}`);
  } else one = kv('Tokens', String(sel.length));
  return `<div style="margin-top:.5rem;padding:.55rem .8rem;border:1px solid #ffffff1c;border-radius:14px;background:#ffffff06;font-size:.8rem">${one}
    ${kv('You get (estimate)', `<b>${esc(num(p.total, 6))} ${esc(n)}</b>${u(p.total)}`)}${kv(`Minimum you get (${CV.slip}% allowance)`, `${esc(num(minTot, 6))} ${esc(n)}${u(minTot)}`)}
    ${kv('Price impact', `${sel.length > 1 ? 'average ' + avg.toFixed(2) + '%, worst ' : ''}<span class="${worst > CV.slip ? 'warnc' : ''}">${worst.toFixed(2)}%</span>`)}${kv('Network fees', `about ${esc(String(fee))} ${esc(n)}${u(fee)}`)}
    ${kv('You keep after fees', `${esc(num(Math.max(0, p.total - fee), 6))} ${esc(n)}`)}</div>`;
}
const paint = () => { const e = $('xconv'); if (e) e.innerHTML = html(); };
async function load() { CV.loaded = false; paint(); try { if (!ctx.account() || !ctx.online()) { CV.holds = []; CV.loaded = true; paint(); return; } CV.holds = await holdings(); await quoteAll(); try { CV.usdPx = (await M.snapshot()).usdPerNative ?? null; } catch { CV.usdPx = null; } } catch { CV.holds = []; } CV.loaded = true; paint(); }
const say = (m: string) => { CV.log.push(m); const e = $('xcv_log'); if (e) e.innerHTML = CV.log.map((l: string) => `<div>${esc(l)}</div>`).join(''); };

export const xcv = {
  load, tog(k: string, on: boolean) { on ? CV.off.delete(k) : CV.off.add(k); paint(); },
  tg(o: boolean) { CV.open = o; },
  pick(v: string) { if (v !== '*') CV.over.add(v);   // choosing one token by name accepts its price impact (the option says so, and the confirmation lists it)
    CV.off = new Set(v === '*' ? [] : CV.holds.map((h: Hold) => h.key).filter((k: string) => k !== v)); paint(); },
  over(k: string) { CV.over.add(k); paint(); }, slip(v: string) { const x = parseFloat(v); if (x > 0 && x <= 50) CV.slip = x; paint(); },
  clean(on: boolean) { CV.clean = on; paint(); },
  amt(k: string, v: string) { const h = CV.holds.find((x: Hold) => x.key === k); if (!h) return; const x = parseFloat(v); CV.amt[k] = x > 0 ? Math.min(h.bal, x) : 0; requote(h); paint(); },
  pct(k: string, v: number) { const h = CV.holds.find((x: Hold) => x.key === k); if (!h) return; CV.amt[k] = v >= 100 ? h.bal : +((h.bal * v) / 100).toPrecision(12); requote(h); paint(); },
  async go() {
    if (CV.busy) return; const p = plan(); if (!p.count) return;
    const lines = p.rows.filter(r => r.run).map(r => `${num(r.bal, 8)} ${r.name} → about ${num(r.out)} ${ctx.native()} (impact ${r.impact.toFixed(2)}%)`);
    if (!confirm(`Convert ${p.count} token${p.count === 1 ? '' : 's'} to ${ctx.native()}?\n\n${lines.join('\n')}\n\nTotal about ${num(p.total)} ${ctx.native()}. Each swap needs at least ${100 - CV.slip}% of the quote. This cannot be undone.`)) return;
    if (needsTyping(p.total, More.bigThreshold())) { const w = prompt(`This is a large conversion (about ${num(p.total)} ${ctx.native()}). Type CONVERT to go on:`); if (!w || w.trim().toUpperCase() !== 'CONVERT') { ctx.toast('Cancelled: nothing was converted.', true); return; } }
    CV.busy = true; CV.log = []; paint();
    let ok = 0, done: string[] = [];
    for (const r of p.rows.filter(x => x.run)) {
      const h = CV.holds.find((x: Hold) => x.key === r.key) as Hold;
      try {
        const amt = amountOf(h), q = await M.quote({ id: h.key + '/native', base: h.a, quote: NATIVE, label: h.name, pool: null } as any, 'sell', amt);
        if (!q || q.impact * 100 > Math.max(CV.slip, CV.over.has(h.key) ? 100 : 0)) { say(`${r.name}: skipped, the price moved (${q ? (q.impact * 100).toFixed(2) + '% impact' : 'no liquidity'}).`); continue; }
        const res = await ctx.submit({ TransactionType: 'OfferCreate', Account: ctx.account(), TakerGets: amtTx(h.a, amt), TakerPays: amtTx(NATIVE, minOut(q.out, CV.slip)), Flags: 0x00080000 | 0x00020000 });
        if (res.ok) { ok++; done.push(h.key); say(`✓ ${r.name} converted`); } else say(`${r.name}: not converted (${res.msg || 'rejected'}). The rest continue.`);
      } catch (e: any) { say(`${r.name}: not converted (${String(e?.message || e)}). The rest continue.`); }
    }
    if (CV.clean && done.length) {
      const bal: any = await ctx.req('account_lines', { account: ctx.account(), limit: 400 }).catch(() => null);
      for (const l of ((bal && bal.lines) || []).filter((x: any) => done.includes(akey({ c: x.currency, i: x.account })) && Number(x.balance) === 0)) {
        const res = await ctx.submit({ TransactionType: 'TrustSet', Account: ctx.account(), LimitAmount: { currency: l.currency, issuer: l.account, value: '0' }, Flags: 0x00020000 });
        say(res.ok ? `✓ ${hexName(l.currency)} line removed` : `${hexName(l.currency)} line kept (${res.msg || 'still has a balance or an open order'}).`);
      }
    }
    CV.busy = false; CV.amt = {}; ctx.toast(`${ok} of ${p.count} converted`); await load();
  }
};
export function onRender(tab: string) {
  if (tab !== 'home') return;
  if ($('xconv')) return;
  const pa = $('pa')?.closest('.card'); if (!pa) return;
  const c = document.createElement('div'); c.id = 'xconv'; c.className = 'card c12'; c.style.marginTop = '.8rem'; pa.insertAdjacentElement('afterend', c);
  (window as any).xcv = xcv; load();
}
