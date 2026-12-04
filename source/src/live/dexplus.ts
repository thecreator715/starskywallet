// DEX trade desk: estimates and planners shown under the ticket. Everything here is computed from the quote, the pool reserves and the
// wallet balance on screen. Nothing in this file sends a transaction.
import * as M from './market.ts';
import { esc, fmt, usd, akey } from './util.ts';

export interface AdvIn {
  m: M.Market;
  buy: boolean;
  type: 'market' | 'limit';
  x: number; // amount typed (pay side)
  price: number; // limit price typed (0 if none)
  q: M.Quote | null;
  slip: number;
  bal: number; // balance of the pay asset
  lp: number | null; // market price, quote per base
  uq: number | null; // USD per 1 quote asset
  nmPay: string;
  nmGet: string;
  nmBase: string;
  nmQuote: string;
  payNative: boolean;
}

const S: { open: boolean; dca: number; want: string; auto: boolean; at: number; last: AdvIn | null; timer: any; cb: (() => void) | null; ps: { k: string; t: number; v: any } | null } = {
  open: true, dca: 5, want: '', auto: false, at: 0, last: null, timer: 0, cb: null, ps: null,
};

async function poolOf(m: M.Market): Promise<{ rBase: number; rQuote: number; fee: number } | null> {
  const k = akey(m.base) + '|' + akey(m.quote);
  if (S.ps && S.ps.k === k && Date.now() - S.ps.t < 15000) return S.ps.v;
  let v: any = null;
  try {
    const refs = await M.poolRefs();
    const dp = M.directPool(refs, m.base, m.quote);
    const s = dp ? await M.poolState(dp) : null;
    if (s) {
      const aIsBase = akey(s.a) === akey(m.base);
      v = { ra: s.ra, rb: s.rb, fee: s.fee, aIsBase, rBase: aIsBase ? s.ra : s.rb, rQuote: aIsBase ? s.rb : s.ra };
    }
  } catch { /* no pool */ }
  S.ps = { k, t: Date.now(), v };
  return v;
}

const kv = (k: string, v: string, tip = '') => `<div class="dxkv"${tip ? ` title="${esc(tip)}"` : ''}><span class="mut">${k}</span><span>${v}</span></div>`;
const chip = (label: string, on: string, cls = '') => `<button class="dxachip ${cls}" onclick="${on}">${label}</button>`;
const pct = (v: number, d = 2) => (isFinite(v) ? v.toFixed(d) + '%' : '–');

/** the constant-product maths behind the planners (fee as a fraction) */
const outFor = (x: number, rin: number, rout: number, f: number) => { const e = x * (1 - f); return (rout * e) / (rin + e); };
const impactFor = (x: number, rin: number, rout: number, f: number) => { const o = outFor(x, rin, rout, f); return x > 0 ? Math.max(0, 1 - o / x / (rout / rin)) : 0; };
/** the largest pay amount that keeps the price impact at or under `target` (fraction) */
const maxFor = (target: number, rin: number, f: number) => (target > 0 && target < 1 - f ? (rin * ((1 - f) / (1 - target) - 1)) / (1 - f) : 0);

export async function paint(c: AdvIn | null, repaint?: () => void) {
  const el = document.getElementById('dx_adv');
  if (!el) return;
  S.cb = repaint || S.cb;
  if (c) S.last = c;
  c = c || S.last;
  if (!c) { el.innerHTML = ''; return; }
  S.at = S.at || Date.now();
  const { m, buy, x, q, slip } = c;
  const ps = await poolOf(m);
  const head = `<summary><b>Trade desk</b> <span class="mut" style="font-size:.76rem">estimates, risk checks and planners</span></summary>`;
  const keep = (document.getElementById('dx_adv') as any)?.querySelector('details');
  const isOpen = keep ? keep.open : S.open;
  const out: string[] = [];

  const lp = c.lp, uq = c.uq;
  const vuPay = (n: number) => (uq == null ? null : buy ? n * uq : lp != null ? n * lp * uq : null);
  const vuGet = (n: number) => (uq == null ? null : buy ? (lp != null ? n * lp * uq : null) : n * uq);
  const u = (v: number | null) => (v == null ? '' : ` <small class="mut">≈ ${usd(v)}</small>`);

  // quick controls: always shown
  const pcts = [25, 50, 75, 100].map(p => chip(p + '%', `window.dxa.pct(${p})`)).join('');
  const slips = [0.1, 0.5, 1, 3].map(p => chip(p + '%', `window.dxa.slip(${p})`, slip === p ? 'on' : '')).join('');
  out.push(`<div class="dxarow"><span class="mut">Amount</span>${pcts}</div><div class="dxarow"><span class="mut">Slippage</span>${slips}<input class="dxain" inputmode="decimal" placeholder="custom %" onchange="window.dxa.slip(this.value)"></div>`);

  if (c.type === 'limit') {
    const p = c.price;
    if (p > 0 && lp && lp > 0) {
      const dist = (p / lp - 1) * 100;
      const fills = buy ? p >= lp : p <= lp;
      const rec = c.x > 0 ? (buy ? c.x / p : c.x * p) : 0;
      out.push(kv('Distance from market', `<span class="${(buy ? dist <= 0 : dist >= 0) ? 'up' : 'dn'}">${dist >= 0 ? '+' : ''}${dist.toFixed(2)}%</span>`)
        + kv('Fill', fills ? '<span class="dn">crosses the market: fills right away</span>' : 'rests on the book until the market reaches it')
        + (rec > 0 ? kv('You would receive', `${fmt(rec, 8)} ${esc(c.nmGet)}${u(vuGet(rec))}`) : '')
        + (c.x > 0 ? kv('Order value', usd(vuPay(c.x) ?? 0) || '–') : ''));
      out.push(`<div class="dxarow"><span class="mut">Set price</span>${[-5, -2, -1, 1, 2, 5].map(d => chip((d > 0 ? '+' : '') + d + '%', `window.dxa.lim(${d})`)).join('')}</div>`);
    } else out.push('<div class="mut" style="font-size:.8rem">Enter a limit price to see how far it is from the market.</div>');
  }

  if (c.type === 'market' && x > 0 && q) {
    const feeFrac = q.src === 'AMM pool' ? q.feePct / 100 : 0;
    const impFrac = q.impact;
    const worst = feeFrac + impFrac + slip / 100;
    const exec = buy ? x / q.out : q.out / x;
    const payUsd = vuPay(x), outUsd = vuGet(q.out);
    const lost = payUsd != null && outUsd != null ? payUsd - outUsd : null;
    const breakEven = (feeFrac + impFrac) * 2 * 100;
    const grade = impFrac > 0.05 ? ['High', 'dn'] : impFrac > 0.01 ? ['Medium', 'warn'] : ['Low', 'up'];

    // 1. cost and risk
    out.push('<div class="dxah">Cost and risk</div>');
    out.push(kv('Risk', `<b class="${grade[1]}">${grade[0]}</b> <small class="mut">price impact ${pct(impFrac * 100)}</small>`)
      + kv('Worst-case total cost', `${pct(worst * 100)} <small class="mut">fee + impact + slippage</small>`)
      + kv('Value lost to costs', lost == null ? '–' : `${usd(Math.max(0, lost))} <small class="mut">${payUsd ? pct((lost / payUsd) * 100) : ''}</small>`)
      + kv('Break-even move', `${pct(breakEven)} <small class="mut">price must move this far for a round trip to cover fee and impact on both legs</small>`)
      + kv('Round-trip cost', payUsd == null ? '–' : usd(payUsd * (feeFrac + impFrac) * 2)));

    // 2. pool depth and size
    if (ps) {
      const rin = buy ? ps.rQuote : ps.rBase, rout = buy ? ps.rBase : ps.rQuote, f = feeFrac;
      const newRin = rin + x * (1 - f), newRout = rout - q.out;
      const before = rin / rout, after = newRin / newRout; // price of the get asset in pay asset
      const shift = (after / before - 1) * 100;
      const tvlQ = ps.rQuote * 2, tvlUsd = uq != null ? tvlQ * uq : null;
      const m5 = maxFor(0.005, rin, f), m1 = maxFor(0.01, rin, f);
      out.push('<div class="dxah">Pool and size</div>');
      out.push(kv('Pool reserves', `${fmt(ps.rBase, 4)} ${esc(c.nmBase)} · ${fmt(ps.rQuote, 4)} ${esc(c.nmQuote)}`)
        + kv('Pool value', tvlUsd != null ? usd(tvlUsd) : `${fmt(tvlQ, 2)} ${esc(c.nmQuote)}`)
        + kv('Your size vs pool', `${pct((x / rin) * 100, 3)} <small class="mut">of the ${esc(c.nmPay)} side</small>`)
        + kv('Pool price after your trade', `${fmt(buy ? after : 1 / after, 8)} <small class="${shift > 0 === buy ? 'dn' : 'up'}">${shift >= 0 ? '+' : ''}${shift.toFixed(2)}%</small>`)
        + kv('Largest size for 0.5% impact', `${fmt(m5, 4)} ${esc(c.nmPay)}`)
        + kv('Largest size for 1% impact', `${fmt(m1, 4)} ${esc(c.nmPay)}`));
      if (impFrac > 0.01 && m5 > 0) {
        const n = Math.min(50, Math.ceil(x / m5));
        out.push(`<div class="dxawarn">Smart tip: ${fmt(x, 4)} ${esc(c.nmPay)} moves this pool ${pct(impFrac * 100)}. Splitting it into ${n} buys of about ${fmt(x / n, 4)} (spread over time, so the pool can settle between them) cuts the impact to about ${pct(impactFor(x / n, rin, rout, f) * 100)} each.</div>`);
      }
      // DCA planner
      const n = Math.max(2, Math.min(50, S.dca | 0));
      const per = x / n, impN = impactFor(per, rin, rout, f), saved = x * (impFrac - impN);
      out.push('<div class="dxah">Split into smaller orders</div>');
      out.push(`<div class="dxarow"><span class="mut">Parts</span>${[3, 5, 10, 20].map(v => chip(String(v), `window.dxa.dca(${v})`, n === v ? 'on' : '')).join('')}</div>`
        + kv(`${n} orders of`, `${fmt(per, 6)} ${esc(c.nmPay)}${u(vuPay(per))}`)
        + kv('Impact each', pct(impN * 100, 3))
        + kv('Saved vs one order', `${fmt(Math.max(0, saved), 6)} ${esc(c.nmPay)}${u(vuPay(Math.max(0, saved)))} <small class="mut">if the pool recovers between orders</small>`));
      // reverse quote
      const want = parseFloat(S.want);
      let rev = '';
      if (want > 0 && want < rout) { const e = (rin * want) / (rout - want); rev = kv('You would pay', `${fmt(e / (1 - f), 8)} ${esc(c.nmPay)}`); }
      else if (want >= rout) rev = '<div class="dn" style="font-size:.8rem">The pool does not hold that much.</div>';
      out.push('<div class="dxah">Reverse quote</div>'
        + `<div class="dxarow"><span class="mut">I want to receive</span><input class="dxain" inputmode="decimal" value="${esc(S.want)}" placeholder="amount" oninput="window.dxa.want(this.value)"><span class="mut">${esc(c.nmGet)}</span></div>` + rev);
    }

    // 3. wallet
    const left = c.bal - x;
    out.push('<div class="dxah">Your wallet</div>');
    out.push(kv('Balance after', `${fmt(Math.max(0, left), 6)} ${esc(c.nmPay)}`)
      + kv('Share of balance used', c.bal > 0 ? pct((x / c.bal) * 100, 1) : '–')
      + (c.payNative ? kv('Left for network fees', left > 1 ? '<span class="up">enough</span>' : '<span class="dn">very little left: keep some for fees and reserves</span>') : '')
      + kv('Minimum received', `${fmt(q.out * (1 - slip / 100), 8)} ${esc(c.nmGet)}${u(vuGet(q.out * (1 - slip / 100)))}`)
      + kv('Execution price', `${fmt(exec, 8)} ${esc(c.nmQuote)}`));
    if (x > c.bal && c.bal >= 0) out.push(`<div class="dxawarn dnb">You are paying more than your balance (${fmt(c.bal, 4)} ${esc(c.nmPay)}).</div>`);
    else if (c.bal > 0 && x / c.bal > 0.5) out.push('<div class="dxawarn">This uses more than half of your balance. Check the amount before you confirm.</div>');
    if (impFrac > 0.05) out.push(`<div class="dxawarn dnb">Very high price impact (${pct(impFrac * 100)}). You would get a much worse rate than the market price.</div>`);

    // 4. scenarios
    const mv = [-25, -10, -5, 5, 10, 25];
    out.push('<div class="dxah">What if the market moves</div>');
    out.push(`<table class="dxat"><thead><tr><th>Move</th><th class="r">${buy ? 'Value of what you bought' : 'Buy back the same value'}</th><th class="r">Result</th></tr></thead><tbody>${mv.map(d => {
      const g = 1 + d / 100;
      if (buy) { const val = q.out * g * (lp ?? exec); const pnl = ((val * (1 - feeFrac)) / x - 1) * 100; return `<tr><td>${d > 0 ? '+' : ''}${d}%</td><td class="r">${fmt(val, 6)} ${esc(c.nmQuote)}</td><td class="r ${pnl >= 0 ? 'up' : 'dn'}">${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}%</td></tr>`; }
      const back = (q.out * (1 - feeFrac)) / ((lp ?? exec) * g); const pnl = (back / x - 1) * 100;
      return `<tr><td>${d > 0 ? '+' : ''}${d}%</td><td class="r">${fmt(back, 6)} ${esc(c.nmBase)}</td><td class="r ${pnl >= 0 ? 'up' : 'dn'}">${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}%</td></tr>`;
    }).join('')}</tbody></table>`);
    // 5. target prices
    if (buy) {
      const exitCost = feeFrac + impFrac;
      out.push('<div class="dxah">Price needed to make a profit</div>' + [2, 5, 10, 25, 50, 100].map(p => kv(`+${p}% profit`, `${fmt((exec * (1 + p / 100)) / (1 - exitCost), 6)} ${esc(c.nmQuote)} <small class="mut">${pct(((exec * (1 + p / 100)) / (1 - exitCost) / (lp ?? exec) - 1) * 100, 1)} from now</small>`)).join(''));
    }
    out.push(`<div class="dxarow" style="margin-top:.5rem">${chip('Copy trade summary', 'window.dxa.copy()')}${chip(S.auto ? 'Auto refresh: on' : 'Auto refresh: off', 'window.dxa.auto()', S.auto ? 'on' : '')}<span class="mut" id="dx_qage" style="font-size:.74rem"></span></div>`);
  } else if (c.type === 'market') {
    out.push('<div class="mut" style="font-size:.8rem;margin-top:.4rem">Type an amount, or press 25% to 100%, to see costs, risk, pool depth, scenarios and target prices.</div>');
  }
  el.innerHTML = `<details ${isOpen ? 'open' : ''} ontoggle="window.dxa.tog(this.open)">${head}<div class="dxabody">${out.join('')}</div></details>`;
  S.at = Date.now();
  tickAge();
  startAuto();
}

function tickAge() {
  const e = document.getElementById('dx_qage');
  if (e) e.textContent = 'quote ' + Math.max(0, Math.round((Date.now() - S.at) / 1000)) + ' s old';
}
function startAuto() {
  clearInterval(S.timer);
  S.timer = setInterval(() => {
    if (!document.getElementById('dx_adv')) { clearInterval(S.timer); return; }
    tickAge();
    if (S.auto && S.cb && Date.now() - S.at > 15000 && !(document.activeElement as any)?.classList?.contains('dxain')) S.cb();
  }, 1000);
}

export const api = {
  tog(o: boolean) { S.open = o; },
  dca(n: number) { S.dca = n; void paint(null); },
  want(v: string) { S.want = v; clearTimeout((api as any)._t); (api as any)._t = setTimeout(() => { const a = document.activeElement as any; void paint(null).then(() => { const i = document.querySelector('#dx_adv .dxain[placeholder="amount"]') as HTMLInputElement | null; if (i && a && a.placeholder === 'amount') { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }); }, 350); },
  auto() { S.auto = !S.auto; void paint(null); },
  copy() {
    const c = S.last;
    if (!c || !c.q) return;
    const t = `${c.buy ? 'Buy' : 'Sell'} ${c.nmBase}/${c.nmQuote}: pay ${fmt(c.x, 6)} ${c.nmPay}, receive about ${fmt(c.q.out, 8)} ${c.nmGet} via ${c.q.src}. Price impact ${(c.q.impact * 100).toFixed(2)}%, slippage ${c.slip}%.`;
    try { void navigator.clipboard.writeText(t); } catch { /* clipboard blocked */ }
  },
};
