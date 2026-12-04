// MERCHANT SHOP: a storefront for everything listed for sale in Social, with checkout where the customer pays in ANY token and the merchant receives LUMA in the same ledger step.
// Admin for sellers (products, stock, orders, revenue, fulfilment) and order history for buyers. Orders are ordinary payments with a small order memo, so anyone can verify them on the ledger.
import * as LK from './lkstyle.ts';
import { ctx } from './ctx.ts';
import * as M from './market.ts';
import { req } from './chain.ts';
import { shopApi, ShopItem } from './social.ts';
import * as SM from './shopmath.ts';
import { hexOf } from './tokens.ts';
import { esc, fmt, hexName, short, usd } from './util.ts';

const T_ORDER = 'luma-shop-order';
interface Src { key: string; sym: string; cur?: string; iss?: string; px: number; have: number }
const LS = { get: <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } }, set: (k: string, v: any) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
const S = { items: [] as ShopItem[], snap: null as any, view: 'store' as 'store' | 'admin' | 'orders', q: '', cat: '', sort: 'new', seller: '', open: '', cart: LS.get<Record<string, number>>('ms.cart', {}), cartOpen: false, srcs: [] as Src[], pay: 'native', slip: LS.get<number>('ms.slip', 1), note: '', loaded: false, err: '', mine: [] as SM.Order[], bought: [] as SM.Order[], sold: new Map<string, { at: number; m: Map<string, number> }>(), ful: LS.get<Record<string, { s: string; t: string }>>('ms.ful', {}), quotes: new Map<string, { src: number; paths?: any; err?: string }>(), busy: false };
let timer: any = 0;
const $ = (id: string) => document.getElementById(id);
const me = () => ctx.account() as string;
const nat = () => ctx.native();
const lumaUsd = () => (S.snap && S.snap.usdPerNative) || 0;
const pxL = (it: ShopItem): number | null => (it.sym === 'LUMA' || it.cur === 'LUMA' || it.cur === 'native' ? 1 : S.snap ? S.snap.px.get(it.cur + '|' + it.iss) ?? null : null);
const priceL = (it: ShopItem) => SM.priceInLuma(it.price, pxL(it));
const stockOf = (it: ShopItem) => Math.max(0, it.stock - ((S.sold.get(it.seller) || { m: new Map() }).m.get(it.id.toUpperCase()) || 0));
const CSS = `<style>
.ms{--bg:#07080c;--p:#10131b;--p2:#171c28;--l:#262d3e;--t:#f4f6fb;--m:#909ab2;--a:#ff8a3d;--a2:#ffc08a;--g:#34d399;--r:#ff6b7a;--b:#5aa9ff;width:100%;max-width:none;padding:1.1rem clamp(.8rem,3vw,2.2rem) 5rem;color:var(--t);min-height:100%;background:radial-gradient(900px 520px at 90% -10%,#ff8a3d1f,transparent),radial-gradient(700px 500px at -5% 20%,#5aa9ff14,transparent),var(--bg)}
.ms h2{margin:0;font-size:1.55rem}.ms .mut{color:var(--m)}.ms .up{color:var(--g)}.ms .dn{color:var(--r)}
.ms .top{display:flex;gap:.6rem;flex-wrap:wrap;align-items:center;justify-content:space-between}.ms .nav{display:flex;gap:.3rem;background:#ffffff10;border-radius:99px;padding:3px}.ms .nav button{background:none;border:0;color:var(--t);border-radius:99px;padding:.5rem 1.1rem;font-weight:700;cursor:pointer}.ms .nav button.on{background:var(--a);color:#1b0c00}
.ms .banner{position:relative;border-radius:30px;padding:1.8rem 1.8rem;margin:1rem 0;background:linear-gradient(135deg,#2a1204,#a3420a 55%,#ff8a3d);border:1px solid #ffffff40;box-shadow:0 30px 60px #000a,inset 0 1px #fff5;overflow:hidden;color:#1b0c00}.ms .banner:after{content:"";position:absolute;right:-60px;top:-60px;width:260px;height:260px;border-radius:50%;background:radial-gradient(circle,#ffffff38,transparent 70%)}
.ms .banner h3{margin:0;font-size:clamp(1.4rem,3vw,2.2rem)}.ms .banner p{margin:.4rem 0 0;max-width:60ch;opacity:.85}
.ms .tools{display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;margin:.6rem 0}.ms input,.ms select,.ms textarea{background:#0007;border:1px solid var(--l);border-radius:14px;color:var(--t);padding:.6rem .9rem;font:inherit}.ms .tools input{flex:1;min-width:200px}
.ms button{border:0;border-radius:14px;padding:.6rem 1.1rem;font-weight:700;cursor:pointer;background:#ffffff14;color:var(--t)}.ms button.pri{background:var(--a);color:#1b0c00}.ms button.crit{background:#ff6b7a22;color:var(--r)}.ms button:disabled{opacity:.45;cursor:not-allowed}
.ms .chips{display:flex;gap:.4rem;flex-wrap:wrap;margin:.3rem 0 .8rem}.ms .chip{padding:.35rem .8rem;border-radius:99px;background:#ffffff10;cursor:pointer;font-size:.82rem}.ms .chip.on{background:var(--a2);color:#1b0c00;font-weight:700}
.ms .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:1rem}.ms .pc{border-radius:24px;overflow:hidden;background:linear-gradient(160deg,var(--p2),var(--p));border:1px solid var(--l);display:flex;flex-direction:column}.ms .pc:hover{border-color:var(--a)}
.ms .im{aspect-ratio:1;background:#ffffff0c;display:grid;place-items:center;cursor:pointer;position:relative;overflow:hidden}.ms .im img{width:100%;height:100%;object-fit:cover}.ms .im .badge{position:absolute;left:.6rem;top:.6rem;background:#000a;border-radius:99px;padding:.15rem .6rem;font-size:.72rem}
.ms .pb{padding:.8rem .9rem 1rem;display:flex;flex-direction:column;gap:.3rem;flex:1}.ms .pb .pr{font-size:1.15rem;font-weight:800}.ms .pb .row{margin-top:auto;display:flex;gap:.4rem}
.ms .tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:.8rem;margin:.8rem 0}.ms .t{border-radius:22px;padding:1rem 1.1rem;background:linear-gradient(160deg,var(--p2),var(--p));border:1px solid var(--l)}.ms .t .k{color:var(--m);font-size:.78rem}.ms .t .v{font-size:1.4rem;font-weight:800;margin-top:.2rem}
.ms .card{border-radius:24px;padding:1.1rem 1.2rem;background:linear-gradient(160deg,var(--p2),var(--p));border:1px solid var(--l);margin-top:1rem}.ms table{width:100%;border-collapse:collapse;font-size:.86rem}.ms th{color:var(--m);font-weight:600;text-align:left;padding:.45rem .5rem;font-size:.74rem}.ms td{padding:.6rem .5rem;border-top:1px solid #ffffff0f;vertical-align:top}
.ms .ov{position:fixed;inset:0;background:#000b;z-index:60;display:flex;justify-content:flex-end}.ms .dr{width:min(520px,100%);height:100%;overflow:auto;background:var(--p);border-left:1px solid var(--l);padding:1.2rem}.ms .dr.mid{margin:auto;height:auto;max-height:92vh;border-radius:26px;border:1px solid var(--l)}
.ms .pill{display:inline-block;padding:.1rem .55rem;border-radius:99px;font-size:.72rem;font-weight:700;background:#ffffff14}.ms .pill.g{background:#34d39926;color:var(--g)}.ms .pill.r{background:#ff6b7a26;color:var(--r)}.ms .pill.w{background:#f5b84b26;color:#f5b84b}
.ms{overflow-x:hidden}@media(max-width:700px){.ms .grid{grid-template-columns:1fr 1fr;gap:.6rem}.ms .pb{padding:.6rem}.ms .pb .row{flex-direction:column}.ms .tools>*{flex:1 1 100%}.ms .card{overflow-x:auto;padding:.9rem}.ms .banner{padding:1.2rem;border-radius:22px}.ms .nav button{padding:.45rem .7rem}.ms .dr{padding:.9rem}.ms table{font-size:.78rem}}@media(max-width:360px){.ms .grid{grid-template-columns:1fr}}.ms .kv{display:flex;justify-content:space-between;gap:1rem;padding:.35rem 0;border-top:1px solid #ffffff0d;font-size:.86rem}
</style>`;
export const shell = () => `${CSS}${LK.LK_CSS}<div class="ms lk lk-orange fullpg" id="ms"><h2>Merchant Shop</h2><div class="mut">Loading the store…</div></div>`;
const img = (it: ShopItem) => (it.img[0] ? `<img src="${esc(it.img[0])}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : '<span class="mut">No photo</span>');
const priceTxt = (it: ShopItem) => { const l = priceL(it); return it.price === 0 ? 'Free' : l == null ? `${fmt(it.price, 4)} ${esc(it.sym)}` : `${fmt(l, 4)} ${esc(nat())}`; };
const usdTxt = (it: ShopItem) => { const l = priceL(it); return l != null && lumaUsd() ? usd(l * lumaUsd()) : ''; };
const cartLines = (): SM.Line[] => Object.entries(S.cart).flatMap(([id, q]) => { const it = S.items.find(x => x.id === id); if (!it) return []; const p = priceL(it); return p == null ? [] : [{ id, seller: it.seller, title: it.title, qty: q, priceLuma: p }]; });
const cartN = () => Object.values(S.cart).reduce((a, b) => a + b, 0);
// ---------------- data ----------------
async function loadSources() {
  const acc = me(); if (!acc) return;
  const [ai, lines] = await Promise.all([req('account_info', { account: acc, ledger_index: 'validated' }).catch(() => null), req('account_lines', { account: acc, ledger_index: 'validated', limit: 400 }).catch(() => null)]);
  const out: Src[] = [{ key: 'native', sym: nat(), px: 1, have: ai ? Math.max(0, Number(ai.account_data.Balance) / 1e6 - 2) : 0 }];
  for (const l of (lines && lines.lines) || []) { const key = l.currency + '|' + l.account, px = S.snap ? S.snap.px.get(key) : null, bal = Number(l.balance || 0); if (px > 0 && bal > 0) out.push({ key, sym: hexName(l.currency), cur: l.currency, iss: l.account, px, have: bal }); }
  S.srcs = out; if (!out.some(s => s.key === S.pay)) S.pay = 'native';
}
const memoOf = (t: any): string => { for (const m of t.Memos || []) { const mm = m.Memo || {}; try { if (new TextDecoder().decode(Uint8Array.from((mm.MemoType.match(/../g) || []).map((h: string) => parseInt(h, 16)))) === T_ORDER) return new TextDecoder().decode(Uint8Array.from((mm.MemoData.match(/../g) || []).map((h: string) => parseInt(h, 16)))); } catch {} } return ''; };
async function paymentsOf(acct: string, dir: 'in' | 'out'): Promise<SM.Paid[]> {
  const r: any = await req('account_tx', { account: acct, ledger_index_min: -1, ledger_index_max: -1, limit: 200 }).catch(() => ({ transactions: [] })), out: SM.Paid[] = [];
  for (const x of r.transactions || []) { const t = x.tx || x.tx_json || {}, meta = x.meta || x.metaData || {}; if (t.TransactionType !== 'Payment' || (dir === 'in' ? t.Destination !== acct : t.Account !== acct)) continue; const memo = memoOf(t); if (!memo) continue; const dl = meta.delivered_amount ?? t.Amount; out.push({ hash: t.hash || x.hash || '', ms: t.date ? (t.date + 946684800) * 1000 : 0, from: t.Account, to: t.Destination, lumaDelivered: typeof dl === 'string' ? Number(dl) / 1e6 : 0, memo, ok: meta.TransactionResult === 'tesSUCCESS' }); }
  return out;
}
const priceById = (id: string) => { const it = S.items.find(x => x.id.toUpperCase() === id.toUpperCase()); return it ? priceL(it) : null; };
async function soldFor(sellers: string[]) {
  const todo = sellers.filter(s => !S.sold.has(s) || Date.now() - S.sold.get(s)!.at > 60000);
  for (let i = 0; i < todo.length; i += 3) await Promise.all(todo.slice(i, i + 3).map(async s => { const o = SM.verifyOrders(await paymentsOf(s, 'in'), priceById); S.sold.set(s, { at: Date.now(), m: SM.soldOf(o) }); }));
}
async function loadAll() {
  try { await shopApi.load(); S.snap = await M.snapshot().catch(() => null); S.items = shopApi.items(); S.err = ''; await loadSources(); } catch (e: any) { S.err = String(e?.message || e); }
  S.loaded = true; paint();
  void soldFor([...new Set(S.items.map(i => i.seller))].slice(0, 30)).then(paint);
  if (me()) { S.mine = SM.verifyOrders(await paymentsOf(me(), 'in'), priceById); S.bought = SM.verifyOrders(await paymentsOf(me(), 'out'), priceById); paint(); }
}
// ---------------- views ----------------
function card(it: ShopItem): string {
  const st = stockOf(it), p = priceL(it), low = st > 0 && st <= 3;
  return `<div class="pc"><div class="im" onclick="window.ms.open('${esc(it.id)}')">${img(it)}<span class="badge">${st <= 0 ? 'Sold out' : low ? 'Only ' + st + ' left' : esc(it.cat || 'Item')}</span></div><div class="pb"><b onclick="window.ms.open('${esc(it.id)}')" style="cursor:pointer">${esc(it.title)}</b><div class="mut" style="font-size:.76rem">${esc(it.sellerName)}${it.verified ? ' <span style="color:#f5b73b">✓ verified</span>' : ''}${it.rating != null ? ' · ★ ' + it.rating.toFixed(1) : ''}</div><div class="pr">${priceTxt(it)} <small class="mut" style="font-weight:400">${usdTxt(it)}</small></div><div class="row"><button class="grow" ${st <= 0 || p == null ? 'disabled' : ''} onclick="window.ms.add('${esc(it.id)}')">Add to cart</button><button class="pri" ${st <= 0 || p == null ? 'disabled' : ''} onclick="window.ms.buy('${esc(it.id)}')">Buy now</button></div></div></div>`;
}
function storeView(): string {
  const items = SM.filterItems(S.items.filter(i => !S.seller || i.seller === S.seller), { q: S.q, cat: S.cat, sort: S.sort }), cats = [...new Set(S.items.map(i => i.cat).filter(Boolean))];
  return `<div class="banner"><h3>Pay with any token. The seller gets ${esc(nat())}.</h3><p>Everything listed for sale in LUMA Social, in one store. At checkout you choose which token to pay with. The swap and the payment happen in a single ledger step, so the seller always receives ${esc(nat())}.</p></div>
  ${S.items.length ? LK.kpis([['Listings', String(S.items.length)], ['Sellers', String(new Set(S.items.map(i => i.seller)).size)], ['Categories', String(cats.length)], ['In your cart', String(cartN())]]) : ''}
  <div class="tools"><input placeholder="Search products and sellers" value="${esc(S.q)}" oninput="window.ms.set('q',this.value)"><select onchange="window.ms.set('sort',this.value)">${[['new', 'Newest'], ['low', 'Price: low to high'], ['high', 'Price: high to low'], ['stock', 'Most in stock']].map(([v, l]) => `<option value="${v}" ${S.sort === v ? 'selected' : ''}>${l}</option>`).join('')}</select>${S.seller ? `<button onclick="window.ms.set('seller','')">Showing one seller ✕</button>` : ''}</div>
  <div class="chips"><span class="chip ${S.cat ? '' : 'on'}" onclick="window.ms.set('cat','')">All</span>${cats.map(c => `<span class="chip ${S.cat === c ? 'on' : ''}" onclick="window.ms.set('cat','${esc(c)}')">${esc(c)}</span>`).join('')}</div>
  ${!S.loaded ? '<div class="mut">Reading the marketplace…</div>' : S.err ? `<div class="dn">${esc(S.err)}</div>` : items.length ? `<div class="grid">${items.map(card).join('')}</div>` : `<div class="card mut" style="text-align:center">${S.items.length ? 'Nothing matches your search.' : 'Nothing is for sale yet. Sellers list items in Social, then they show here.'}</div>`}`;
}
function adminView(): string {
  if (!me()) return '<div class="card mut">Open a wallet to run your shop.</div>';
  const mine = S.items.filter(i => i.seller === me()), rv = SM.revenue(S.mine, Date.now()), sold = SM.soldOf(S.mine), t = (k: string, v: string, s = '') => `<div class="t"><div class="k">${k}</div><div class="v">${v}</div>${s ? `<div class="mut" style="font-size:.76rem">${s}</div>` : ''}</div>`, uu = (n: number) => (lumaUsd() ? usd(n * lumaUsd()) : '');
  const rows = mine.map(i => { const so = sold.get(i.id.toUpperCase()) || 0, st = stockOf(i); return `<tr><td><b>${esc(i.title)}</b><div class="mut" style="font-size:.74rem">${esc(i.cat)} · ${esc(i.cond)}</div></td><td>${priceTxt(i)}<div class="mut" style="font-size:.74rem">${usdTxt(i)}</div></td><td>${st <= 0 ? '<span class="pill r">Sold out</span>' : st <= 3 ? `<span class="pill w">${st} left</span>` : st}</td><td>${so}</td><td>${fmt((priceL(i) || 0) * so, 2)}</td><td><button onclick="window.ms.copy('${esc(i.link)}')">Copy link</button> <button onclick="window.ms.edit()">Edit in Social</button></td></tr>`; }).join('');
  const ord = S.mine.slice(0, 60).map(o => { const f = S.ful[o.hash] || { s: 'new', t: '' }; return `<tr><td>${new Date(o.ms).toLocaleString()}</td><td class="mono">${esc(short(ctx.showL(o.buyer), 8, 6))}</td><td>${o.items.map(([id, q]) => `${esc((S.items.find(x => x.id.toUpperCase() === id) || { title: 'item' }).title)} ×${q}`).join('<br>')}${o.note ? `<div class="mut" style="font-size:.74rem">“${esc(o.note)}”</div>` : ''}</td><td>${fmt(o.luma, 4)} ${esc(nat())}</td><td>${o.ok ? '<span class="pill g">Paid</span>' : '<span class="pill r">Underpaid</span>'}</td><td><select onchange="window.ms.ful('${esc(o.hash)}',this.value)">${['new', 'packed', 'shipped', 'done'].map(s => `<option ${f.s === s ? 'selected' : ''}>${s}</option>`).join('')}</select><input placeholder="tracking / note" value="${esc(f.t)}" style="margin-top:.3rem;width:100%" onchange="window.ms.ful('${esc(o.hash)}',null,this.value)"></td></tr>`; }).join('');
  const days = Array.from({ length: 14 }, (_, i) => { const d = new Date(Date.now() - (13 - i) * 864e5); d.setHours(0, 0, 0, 0); return { s: d.getTime(), x: d.toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' }), y: 0 }; });
  for (const o of S.mine) for (const d of days) if (o.ms >= d.s && o.ms < d.s + 864e5) d.y += o.luma;
  const top = mine.map(i => ({ l: i.title, v: String(sold.get(i.id.toUpperCase()) || 0) + ' sold', n: sold.get(i.id.toUpperCase()) || 0 })).sort((x, y) => y.n - x.n).slice(0, 6), okN = S.mine.filter(o => o.ok).length;
  const lkAdmin = `<div class="lkg three">${LK.panel('Revenue', 'last 14 days, ' + nat(), LK.area(days, n => fmt(n, 2)))}${LK.panel('Best sellers', 'units sold', LK.hbars(top))}${LK.panel('Order checks', S.mine.length + ' orders', LK.donut([{ l: 'Paid in full', v: String(okN), n: okN }, { l: 'Underpaid', v: String(S.mine.length - okN), n: S.mine.length - okN }], String(S.mine.length)))}</div>`;
  return `<div class="tiles">${t('Revenue today', fmt(rv.d1.luma, 2) + ' ' + esc(nat()), uu(rv.d1.luma) + ' · ' + rv.d1.n + ' orders')}${t('Last 7 days', fmt(rv.d7.luma, 2) + ' ' + esc(nat()), uu(rv.d7.luma) + ' · ' + rv.d7.n + ' orders')}${t('All time', fmt(rv.all.luma, 2) + ' ' + esc(nat()), uu(rv.all.luma) + ' · ' + rv.all.n + ' orders')}${t('Customers', String(rv.customers))}${t('Average order', fmt(rv.avg, 2) + ' ' + esc(nat()))}${t('Products', String(mine.length), mine.filter(i => stockOf(i) <= 3).length + ' low or sold out')}</div>
  ${lkAdmin}<div class="card"><div style="display:flex;justify-content:space-between;gap:.6rem;flex-wrap:wrap"><h3 style="margin:0">Your products</h3><div><button class="pri" onclick="window.ms.edit()">Add a product</button> <button onclick="window.ms.set('seller','${esc(me())}');window.ms.view('store')">View my storefront</button></div></div><div class="mut" style="font-size:.8rem;margin:.3rem 0 .6rem">Products are your listings in Social. Add or edit them there; they appear here by themselves. Customers can pay in any token and you receive ${esc(nat())}.</div><table><thead><tr><th>Product</th><th>Price</th><th>Stock</th><th>Sold</th><th>Revenue</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="6" class="mut">You have nothing listed yet.</td></tr>'}</tbody></table></div>
  <div class="card"><div style="display:flex;justify-content:space-between;gap:.6rem;flex-wrap:wrap"><h3 style="margin:0">Orders</h3><button onclick="window.ms.csv()">Download CSV</button></div><div class="mut" style="font-size:.8rem;margin:.3rem 0 .6rem">Read from your ledger: a payment counts as an order when ${esc(nat())} really arrived with an order note. Fulfilment status and tracking notes are kept in this browser only.</div><table><thead><tr><th>When</th><th>Buyer</th><th>Items</th><th>Paid</th><th>Check</th><th>Fulfilment</th></tr></thead><tbody>${ord || '<tr><td colspan="6" class="mut">No orders yet.</td></tr>'}</tbody></table></div>`;
}
function ordersView(): string {
  if (!me()) return '<div class="card mut">Open a wallet to see your orders.</div>';
  const rows = S.bought.slice(0, 60).map(o => `<tr><td>${new Date(o.ms).toLocaleString()}</td><td class="mono">${esc(short(ctx.showL(o.merchant), 8, 6))}</td><td>${o.items.map(([id, q]) => `${esc((S.items.find(x => x.id.toUpperCase() === id) || { title: 'item' }).title)} ×${q}`).join('<br>')}</td><td>${fmt(o.luma, 4)} ${esc(nat())}</td><td>${o.ok ? '<span class="pill g">Delivered</span>' : '<span class="pill r">Check</span>'}</td><td class="mono mut">${esc(short(o.hash, 8, 6))}</td></tr>`).join('');
  return `<div class="card"><h3 style="margin:0 0 .4rem">My purchases</h3><table><thead><tr><th>When</th><th>Seller</th><th>Items</th><th>Seller received</th><th>Status</th><th>Receipt</th></tr></thead><tbody>${rows || '<tr><td colspan="6" class="mut">You have not bought anything here yet.</td></tr>'}</tbody></table></div>`;
}
function productDrawer(): string {
  const it = S.items.find(x => x.id === S.open); if (!it) return '';
  const st = stockOf(it), p = priceL(it);
  return `<div class="ov" onclick="window.ms.close()"><div class="dr" onclick="event.stopPropagation()"><button onclick="window.ms.close()" style="float:right">Close</button><div class="im" style="border-radius:20px;margin:2.4rem 0 .8rem">${img(it)}</div>${it.img.length > 1 ? `<div style="display:flex;gap:.4rem;overflow:auto">${it.img.slice(1, 6).map(u => `<img src="${esc(u)}" style="width:70px;height:70px;object-fit:cover;border-radius:12px" referrerpolicy="no-referrer">`).join('')}</div>` : ''}
  <h2 style="margin-top:.8rem">${esc(it.title)}</h2><div style="font-size:1.4rem;font-weight:800;margin:.3rem 0">${priceTxt(it)} <small class="mut" style="font-weight:400">${usdTxt(it)}</small></div>${it.price > 0 && it.sym !== 'LUMA' ? `<div class="mut" style="font-size:.78rem">Listed at ${fmt(it.price, 4)} ${esc(it.sym)}, shown in ${esc(nat())} at today's price.</div>` : ''}
  <div class="kv"><span class="mut">Seller</span><b style="cursor:pointer" onclick="window.ms.set('seller','${esc(it.seller)}');window.ms.close()">${esc(it.sellerName)}${it.verified ? ' ✓' : ''}</b></div><div class="kv"><span class="mut">In stock</span><b>${st}</b></div><div class="kv"><span class="mut">Condition</span><b>${esc(it.cond || '–')}</b></div><div class="kv"><span class="mut">Location</span><b>${esc(it.loc || '–')}</b></div>${it.rating != null ? `<div class="kv"><span class="mut">Rating</span><b>★ ${it.rating.toFixed(1)} (${it.nRatings})</b></div>` : ''}
  <p style="white-space:pre-wrap;margin:.8rem 0">${esc(it.desc)}</p><div style="display:flex;gap:.5rem;flex-wrap:wrap"><button class="grow" ${st <= 0 || p == null ? 'disabled' : ''} onclick="window.ms.add('${esc(it.id)}')">Add to cart</button><button class="pri grow" ${st <= 0 || p == null ? 'disabled' : ''} onclick="window.ms.buy('${esc(it.id)}')">Buy now</button><button onclick="window.ms.copy('${esc(it.link)}')">Copy link</button></div></div></div>`;
}
function cartDrawer(): string {
  const lines = cartLines(), groups = SM.groupBySeller(lines), total = groups.reduce((a, g) => a + g.total, 0), src = S.srcs.find(s => s.key === S.pay) || S.srcs[0];
  const body = !lines.length ? '<div class="mut" style="padding:1rem">Your cart is empty.</div>' : groups.map(g => { const q = S.quotes.get(g.seller), it0 = S.items.find(x => x.seller === g.seller); return `<div class="card" style="margin-top:.6rem"><div class="mut" style="font-size:.78rem">Sold by ${esc(it0 ? it0.sellerName : short(g.seller))}</div>${g.lines.map(l => `<div style="display:flex;gap:.5rem;align-items:center;justify-content:space-between;padding:.4rem 0;border-top:1px solid #ffffff0d"><div style="min-width:0"><b>${esc(l.title)}</b><div class="mut" style="font-size:.76rem">${fmt(l.priceLuma, 4)} ${esc(nat())} each</div></div><div style="display:flex;gap:.3rem;align-items:center"><button onclick="window.ms.qty('${esc(l.id)}',-1)">−</button><b>${l.qty}</b><button onclick="window.ms.qty('${esc(l.id)}',1)">+</button></div></div>`).join('')}<div class="kv"><span>Seller receives</span><b>${fmt(g.total, 4)} ${esc(nat())}</b></div>${src && src.key !== 'native' ? `<div class="kv"><span>You pay about</span><b>${q ? (q.err ? `<span class="dn">${esc(q.err)}</span>` : fmt(q.src, 6) + ' ' + esc(src.sym)) : '…'}</b></div>` : ''}</div>`; }).join('');
  return `<div class="ov" onclick="window.ms.cart(false)"><div class="dr" onclick="event.stopPropagation()"><button onclick="window.ms.cart(false)" style="float:right">Close</button><h2>Checkout</h2>${body}
  ${lines.length ? `<div class="card"><div class="mut" style="font-size:.8rem;margin-bottom:.3rem">Pay with</div><select style="width:100%" onchange="window.ms.pay(this.value)">${S.srcs.map(s => `<option value="${esc(s.key)}" ${s.key === S.pay ? 'selected' : ''}>${esc(s.sym)} · you hold ${fmt(s.have, 4)}</option>`).join('')}</select>${src && src.key !== 'native' ? `<div class="mut" style="font-size:.76rem;margin-top:.4rem">Your ${esc(src.sym)} is swapped to ${esc(nat())} inside the same payment. If the price moves more than ${S.slip}% before it lands, the payment fails and nothing is taken.</div><div style="display:flex;gap:.5rem;align-items:center;margin-top:.5rem"><span class="mut" style="font-size:.8rem">Price protection</span><input value="${S.slip}" style="width:5rem" inputmode="decimal" onchange="window.ms.slip(this.value)"><span class="mut">%</span></div>` : ''}<textarea placeholder="Note for the seller (public on the ledger: do not put your address here)" maxlength="140" style="width:100%;margin-top:.6rem" oninput="window.ms.note(this.value)">${esc(S.note)}</textarea>
  <div class="kv" style="font-size:1rem"><span>Order total</span><b>${fmt(total, 4)} ${esc(nat())} ${lumaUsd() ? '<small class="mut">' + usd(total * lumaUsd()) + '</small>' : ''}</b></div><button class="pri" style="width:100%;margin-top:.6rem" ${S.busy ? 'disabled' : ''} onclick="window.ms.checkout(this)">${S.busy ? 'Paying…' : 'Pay now'}</button><div id="ms_err" class="dn" style="font-size:.84rem;margin-top:.4rem"></div></div>` : ''}</div></div>`;
}
function paint() {
  const el = $('ms'); if (!el) return;
  const nav = [['store', 'Store'], ['admin', 'My shop'], ['orders', 'My purchases']] as const, a = document.activeElement as HTMLInputElement | null, keep = a && a.tagName === 'INPUT' && el.contains(a) ? { v: a.value, p: a.selectionStart || 0, ph: a.placeholder } : null;
  el.innerHTML = `<div class="top"><div><h2>Merchant Shop</h2><div class="mut" style="font-size:.86rem">Buy and sell with any token. Sellers always receive ${esc(nat())}.</div></div><div style="display:flex;gap:.5rem;align-items:center;flex-wrap:wrap"><div class="nav">${nav.map(([k, n]) => `<button class="${S.view === k ? 'on' : ''}" onclick="window.ms.view('${k}')">${n}</button>`).join('')}</div><button class="pri" onclick="window.ms.cart(true)">Cart (${cartN()})</button></div></div>${S.view === 'store' ? storeView() : S.view === 'admin' ? adminView() : ordersView()}${S.open ? productDrawer() : ''}${S.cartOpen ? cartDrawer() : ''}`;
  if (keep) { const n = Array.from(el.querySelectorAll('input')).find(i => (i as HTMLInputElement).placeholder === keep.ph) as HTMLInputElement | undefined; if (n && n.value === keep.v) { n.focus(); n.setSelectionRange(keep.p, keep.p); } }
}
// ---------------- checkout ----------------
async function quote(seller: string, total: number) {
  const src = S.srcs.find(s => s.key === S.pay); if (!src || src.key === 'native') { S.quotes.set(seller, { src: total }); return; }
  try {
    const r: any = await req('ripple_path_find', { source_account: me(), destination_account: seller, destination_amount: SM.toDrops(total), source_currencies: [{ currency: src.cur, issuer: src.iss }] });
    const alt = (r.alternatives || []).find((x: any) => x.source_amount && typeof x.source_amount === 'object'); if (!alt) throw new Error('No route');
    S.quotes.set(seller, { src: Number(alt.source_amount.value), paths: alt.paths_computed });
  } catch (e: any) { S.quotes.set(seller, { src: 0, err: /No route|noPath|path/i.test(String(e?.message || e)) ? `No route from ${src.sym}. Pick another token.` : 'Could not price this.' }); }
}
const quoteAll = async () => { for (const g of SM.groupBySeller(cartLines())) await quote(g.seller, g.total); if (S.cartOpen) paint(); };
async function checkout(b: HTMLButtonElement) {
  const err = (t: string) => { const e = $('ms_err'); if (e) e.textContent = t; }, groups = SM.groupBySeller(cartLines()), src = S.srcs.find(s => s.key === S.pay); if (!groups.length || !src) return err('Your cart is empty.');
  if (!SM.slippageOk(S.slip)) return err('Price protection must be between 0.1% and 20%.');
  for (const g of groups) { await quote(g.seller, g.total); const q = S.quotes.get(g.seller)!; if (q.err) return err(q.err); }
  const need = groups.reduce((a, g) => a + (S.quotes.get(g.seller)!.src), 0); if (need > src.have + 1e-9) return err(`You need about ${fmt(need, 4)} ${src.sym} but hold ${fmt(src.have, 4)}.`);
  if (!confirm(`Pay ${groups.length} seller${groups.length > 1 ? 's' : ''}?\n\n${groups.map(g => `${fmt(g.total, 4)} ${nat()} to ${short(ctx.showL(g.seller), 8, 6)}${src.key === 'native' ? '' : ' (about ' + fmt(S.quotes.get(g.seller)!.src, 6) + ' ' + src.sym + ')'}`).join('\n')}\n\nThis cannot be undone.`)) return;
  S.busy = true; b.disabled = true; paint();
  const done: string[] = [];
  for (const g of groups) {
    const m = SM.encodeOrder(g.lines.map(l => ({ id: l.id, qty: l.qty })), S.note); if (m.err) { err(m.err); break; }
    const q = S.quotes.get(g.seller)!, tx: any = { TransactionType: 'Payment', Account: me(), Destination: g.seller, Amount: SM.toDrops(g.total), Memos: [{ Memo: { MemoType: hexOf(T_ORDER), MemoFormat: hexOf('application/json'), MemoData: hexOf(m.json) } }] };
    if (src.key !== 'native') { tx.SendMax = { currency: src.cur, issuer: src.iss, value: String(SM.sendMaxOf(q.src, S.slip)) }; if (q.paths && q.paths.length) tx.Paths = q.paths; }
    const r = await ctx.submit(tx);
    if (!r.ok) { err(`Payment to ${short(ctx.showL(g.seller), 8, 6)} failed: ${r.msg || 'unknown error'}. ${done.length ? 'Earlier payments went through.' : 'Nothing was taken.'}`); break; }
    for (const l of g.lines) delete S.cart[l.id]; done.push(g.seller); LS.set('ms.cart', S.cart);
  }
  S.busy = false; if (done.length) { ctx.toast(`✓ Paid ${done.length} seller${done.length > 1 ? 's' : ''}. They received ${nat()}.`); S.note = ''; S.sold.clear(); S.cartOpen = !!cartN(); void loadAll(); } paint();
}
export const msApi = {
  view: (v: 'store' | 'admin' | 'orders') => { S.view = v; paint(); }, set: (k: string, v: string) => { (S as any)[k] = v; paint(); }, open: (id: string) => { S.open = id; paint(); }, close: () => { S.open = ''; paint(); },
  add: (id: string) => { const it = S.items.find(x => x.id === id); if (!it) return; S.cart[id] = SM.clampQty((S.cart[id] || 0) + 1, stockOf(it)); LS.set('ms.cart', S.cart); ctx.toast('Added to cart'); paint(); },
  buy: (id: string) => { const it = S.items.find(x => x.id === id); if (!it) return; S.cart = { ...S.cart, [id]: S.cart[id] || 1 }; LS.set('ms.cart', S.cart); S.open = ''; S.cartOpen = true; paint(); void quoteAll(); },
  cart: (o: boolean) => { S.cartOpen = o; paint(); if (o) void quoteAll(); },
  qty: (id: string, d: number) => { const it = S.items.find(x => x.id === id), q = (S.cart[id] || 0) + d; if (q <= 0) delete S.cart[id]; else if (it) S.cart[id] = SM.clampQty(q, stockOf(it)); LS.set('ms.cart', S.cart); paint(); void quoteAll(); },
  pay: (k: string) => { S.pay = k; S.quotes.clear(); paint(); void quoteAll(); }, slip: (v: string) => { const n = parseFloat(v); if (SM.slippageOk(n)) { S.slip = n; LS.set('ms.slip', n); } paint(); }, note: (v: string) => { S.note = v; },
  checkout, edit: () => shopApi.newListing(), copy: (t: string) => { try { void navigator.clipboard.writeText(t); ctx.toast('Link copied'); } catch { ctx.toast('Could not copy', true); } },
  ful: (h: string, s: string | null, t?: string) => { const f = S.ful[h] || { s: 'new', t: '' }; if (s != null) f.s = s; if (t != null) f.t = t; S.ful[h] = f; LS.set('ms.ful', S.ful); },
  csv: () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([SM.ordersCsv(S.mine)], { type: 'text/csv' })); a.download = 'shop-orders.csv'; a.click(); },
};
export function mount() { clearInterval(timer); paint(); void loadAll(); timer = setInterval(() => { if (!$('ms')) { clearInterval(timer); return; } if (!S.cartOpen && !S.open && !S.busy) void loadAll(); }, 60000); }
export function unmount() { clearInterval(timer); }
