// Wallet activity: the account's latest transactions, 10 to a page with paging, in the style of an explorer's account page.
import { ctx } from './ctx.ts';
import { req } from './chain.ts';
import { esc, fmt, short } from './util.ts';
import { toRow, type Row } from './history.ts';

const WA: any = { acct: '', page: 0, markers: [null] as any[], rows: [] as Row[], next: false, busy: false, err: '', t: 0, net: '' };
const PER = 10, $ = (id: string) => document.getElementById(id);
const sh = (a: string) => (a ? short(ctx.show(a), 7, 5) : '');
const KIND = (r: Row): [string, string, string] => {
  if (!r.ok) return ['Failed', '#ff5c6c', '✕'];
  if (r.type === 'Payment') return r.out ? ['Sent', '#ff8a3d', '↑'] : ['Received', '#34d399', '↓'];
  if (r.type.startsWith('Offer')) return ['DEX', '#a78bfa', '⇄'];
  if (r.type.startsWith('AMM')) return ['Pool', '#3fa2ff', '◍'];
  if (r.type === 'TrustSet') return ['Trust line', '#52e5d6', '⛓'];
  if (r.type.startsWith('NFToken')) return ['NFT', '#f0b6ff', '◆'];
  if (/Escrow|Check|PaymentChannel/.test(r.type)) return ['Lock / check', '#f5b84b', '⏳'];
  return ['Account', '#8b929e', '•'];
};
const ago = (ms: number) => { if (!ms) return '–'; const s = Math.max(0, (Date.now() - ms) / 1000); return s < 60 ? Math.floor(s) + 's ago' : s < 3600 ? Math.floor(s / 60) + 'm ago' : s < 86400 ? Math.floor(s / 3600) + 'h ago' : Math.floor(s / 86400) + 'd ago'; };
async function load(p: number) {
  const me = ctx.account(); if (!me || WA.busy) return;
  WA.busy = true; WA.err = ''; paint();
  try {
    const r: any = await req('account_tx', { account: me, ledger_index_min: -1, ledger_index_max: -1, limit: PER, ...(WA.markers[p] ? { marker: WA.markers[p] } : {}) });
    const rows: Row[] = []; for (const x of r.transactions || []) { const row = toRow(x, me); if (row) rows.push(row); }
    WA.rows = rows; WA.page = p; WA.next = !!r.marker; if (r.marker) WA.markers[p + 1] = r.marker; WA.t = Date.now();
  } catch (e: any) { WA.err = String(e?.message || e); }
  WA.busy = false; paint();
}
export function shell() {
  return `<div class="card c12 lk lk-violet wa" id="wa"></div>`;
}
export function mount() {
  const me = ctx.account() || '', net = ctx.netKey();
  if (WA.acct !== me || WA.net !== net) Object.assign(WA, { acct: me, net, page: 0, markers: [null], rows: [], next: false, err: '', t: 0 });
  if (!WA.t || Date.now() - WA.t > 20000) void load(WA.page); else paint();
}
const CSS = `<style id="wa-css">.wa{padding:18px 20px!important;background:linear-gradient(160deg,#ffffff0d,#ffffff04)!important;border:1px solid #ffffff1f!important;border-radius:22px!important;position:relative;overflow:hidden}.wa::before{content:'';position:absolute;left:18px;right:18px;top:0;height:2px;background:linear-gradient(90deg,transparent,var(--a),var(--c),transparent)}
.wa-h{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:10px}.wa-h b{font-size:1.15rem;font-weight:800;background:linear-gradient(90deg,#fff,var(--c));-webkit-background-clip:text;background-clip:text;color:transparent}.wa-h small{display:block;color:var(--m);font-size:.74rem;margin-top:2px}
.wa-l{display:grid;gap:8px}.wa-r{display:grid;grid-template-columns:150px 1fr auto 160px;align-items:center;gap:12px;padding:11px 14px;border-radius:14px;background:#ffffff08;border:1px solid #ffffff12;cursor:pointer;transition:border-color .15s,transform .15s}.wa-r:hover{border-color:color-mix(in srgb,var(--a) 60%,transparent);transform:translateY(-1px)}
.wa-k{display:inline-flex;align-items:center;gap:8px;font-weight:800;font-size:.82rem}.wa-k i{width:28px;height:28px;border-radius:50%;display:grid;place-items:center;font-style:normal;font-size:.9rem;background:color-mix(in srgb,var(--k) 22%,transparent);color:var(--k);border:1px solid color-mix(in srgb,var(--k) 55%,transparent)}
.wa-d{min-width:0}.wa-d b{display:block;font-weight:700;font-size:.88rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.wa-d small{color:var(--m);font:600 .72rem 'JetBrains Mono',monospace}.wa-a{font:800 .92rem 'JetBrains Mono',monospace;text-align:right;white-space:nowrap}.wa-a.in{color:#34d399}.wa-a.out{color:#ff8a3d}.wa-a small{display:block;color:var(--m);font-weight:600;font-size:.68rem}
.wa-m{text-align:right;font-size:.74rem;color:var(--m)}.wa-m a{color:var(--a);font:700 .72rem 'JetBrains Mono',monospace;text-decoration:none}.wa-pg{display:flex;align-items:center;justify-content:center;gap:10px;margin-top:12px;flex-wrap:wrap}.wa-pg button{all:unset;cursor:pointer;padding:8px 16px;border-radius:99px;font-weight:800;font-size:.82rem;background:#ffffff10;border:1px solid #ffffff22;color:#fff}.wa-pg button:hover{background:linear-gradient(135deg,var(--a),var(--b))}.wa-pg button[disabled]{opacity:.35;cursor:default;pointer-events:none}.wa-pg span{font:700 .8rem 'JetBrains Mono',monospace;color:var(--m)}
.whero{border:1px solid #ffffff22!important;border-radius:26px!important;overflow:hidden;position:relative;padding:22px 24px!important;box-shadow:0 20px 60px #0007,0 0 0 1px #ffffff0a inset}.whero::before{content:'';position:absolute;left:22px;right:22px;top:0;height:2px;background:linear-gradient(90deg,transparent,var(--c),var(--a),transparent);display:block!important}.whero .big{font-family:'JetBrains Mono',monospace!important;font-weight:800;letter-spacing:-.02em}.whero .big span{background:linear-gradient(90deg,#fff,var(--c));-webkit-background-clip:text;background-clip:text;color:transparent}.whero .big small{font-family:Sora,system-ui,sans-serif;color:var(--a)}.whero .actions{display:grid!important;grid-template-columns:repeat(auto-fit,minmax(112px,1fr));gap:10px!important;margin-top:16px;position:relative;z-index:1}.whero .actions button{all:unset;box-sizing:border-box;cursor:pointer;text-align:center;padding:12px 10px;border-radius:16px;font-weight:800;font-size:.86rem;color:#fff;background:linear-gradient(160deg,#ffffff14,#ffffff06);border:1px solid #ffffff24;display:flex;align-items:center;justify-content:center;gap:8px;transition:transform .15s,border-color .15s,box-shadow .15s}.whero .actions button i{font-style:normal;width:24px;height:24px;border-radius:50%;display:grid;place-items:center;background:color-mix(in srgb,var(--a) 28%,transparent);font-size:.8rem}.whero .actions button:hover{transform:translateY(-2px);border-color:var(--a);box-shadow:0 10px 28px color-mix(in srgb,var(--a) 30%,transparent)}.whero .actions button.pri{background:linear-gradient(135deg,var(--a),var(--b));border-color:#ffffff55}.whero .actions button.acc{background:linear-gradient(135deg,var(--c),var(--a));color:#10051f}
@media(max-width:760px){.wa-r{grid-template-columns:1fr auto;gap:6px 10px}.wa-r .wa-k{grid-column:1}.wa-r .wa-a{grid-column:2;grid-row:1}.wa-r .wa-d{grid-column:1/3}.wa-r .wa-m{grid-column:1/3;text-align:left;display:flex;gap:10px;flex-wrap:wrap}}</style>`;
function paint() {
  const el = $('wa'); if (!el) return;
  if (!document.getElementById('wa-css')) { const t = document.createElement('div'); t.innerHTML = CSS; document.head.appendChild(t.firstElementChild as HTMLElement); }
  const rows = WA.rows as Row[], nat = ctx.native();
  const line = (r: Row) => { const [k, col, ic] = KIND(r), dir = r.type === 'Payment' ? (r.out ? 'out' : 'in') : '';
    return `<div class="wa-r" onclick="window.wa.open('${esc(r.hash)}')"><span class="wa-k" style="--k:${col}"><i>${ic}</i>${k}</span><div class="wa-d"><b>${esc(r.sum)}</b><small>${esc(r.type)}${r.cp ? ' · ' + esc(sh(r.cp)) : ''}</small></div><div class="wa-a ${dir}">${r.amt ? (dir === 'out' ? '−' : dir === 'in' ? '+' : '') + esc(r.amt) : '–'}${r.out && r.fee ? `<small>fee ${fmt(r.fee, 6)} ${esc(nat)}</small>` : ''}</div><div class="wa-m" title="${r.ms ? esc(new Date(r.ms).toLocaleString()) : ''}"><a href="#" onclick="event.stopPropagation();window.wa.open('${esc(r.hash)}');return false">${esc(r.hash.slice(0, 8))}…${esc(r.hash.slice(-4))}</a><div>${esc(ago(r.ms))} · ledger ${r.ledger || '–'}</div></div></div>`; };
  el.innerHTML = `<div class="wa-h"><div><b>Activity</b><small>${esc(sh(ctx.account() || ''))} · latest transactions, ${PER} to a page</small></div><button class="sm" onclick="window.wa.reload()" ${WA.busy ? 'disabled' : ''}>${WA.busy ? 'Loading…' : '↻ Refresh'}</button></div>
  ${WA.err ? `<div class="crit" style="margin:.4rem 0">${esc(WA.err)}</div>` : ''}<div class="wa-l">${rows.length ? rows.map(line).join('') : `<div class="mut" style="padding:1.2rem;text-align:center">${WA.busy ? 'Reading the ledger…' : 'No transactions yet.'}</div>`}</div>
  <div class="wa-pg"><button ${WA.page > 0 && !WA.busy ? '' : 'disabled'} onclick="window.wa.go(0)">« Newest</button><button ${WA.page > 0 && !WA.busy ? '' : 'disabled'} onclick="window.wa.go(${WA.page - 1})">‹ Newer</button><span>Page ${WA.page + 1}</span><button ${WA.next && !WA.busy ? '' : 'disabled'} onclick="window.wa.go(${WA.page + 1})">Older ›</button><button onclick="window.goTab('activity')">Full history & export →</button></div>`;
}
(window as any).wa = {
  go(p: number) { if (p >= 0 && (p === 0 || WA.markers[p])) void load(p); },
  reload() { WA.markers = [null]; void load(0); },
  open(h: string) { const w = window as any; w.goTab('scan'); void import('./scan.ts').then(m => setTimeout(() => m.query(h), 150)); },
};
