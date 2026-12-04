// MERCHANT SHOP: pure maths and rules. A customer pays in any token; the payment is one ledger step that converts it and delivers LUMA to the merchant.
export interface Line { id: string; seller: string; title: string; qty: number; priceLuma: number }
export const MAX_QTY = 99, MEMO_MAX = 800;
export const priceInLuma = (price: number, tokenLumaPx: number | null): number | null => (price === 0 ? 0 : tokenLumaPx != null && tokenLumaPx > 0 ? price * tokenLumaPx : null);
export function groupBySeller(lines: Line[]): { seller: string; lines: Line[]; total: number }[] {
  const m = new Map<string, Line[]>(); for (const l of lines) (m.get(l.seller) || m.set(l.seller, []).get(l.seller)!).push(l);
  return [...m].map(([seller, ls]) => ({ seller, lines: ls, total: round6(ls.reduce((a, l) => a + l.qty * l.priceLuma, 0)) }));
}
export const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
export const clampQty = (q: number, stock: number) => Math.max(1, Math.min(MAX_QTY, Math.floor(stock > 0 ? Math.min(q, stock) : q) || 1));
/** The most the customer allows to be taken from their token: the quote plus a slippage allowance. */
export const sendMaxOf = (quoted: number, slippagePct: number) => Math.ceil(quoted * (1 + slippagePct / 100) * 1e6) / 1e6;
export const slippageOk = (s: number) => s >= 0.1 && s <= 20;
export const feeBuffer = (n: number) => n; // the ledger takes nothing from the merchant: they receive exactly the order total in LUMA
export const toDrops = (luma: number) => String(Math.round(luma * 1e6));
export interface OrderMemo { v: 1; i: [string, number][]; n?: string }
export function encodeOrder(lines: { id: string; qty: number }[], note: string): { json: string; err: string } {
  if (!lines.length) return { json: '', err: 'The cart is empty.' };
  const o: OrderMemo = { v: 1, i: lines.map(l => [l.id.toUpperCase(), l.qty]), ...(note ? { n: note.slice(0, 140) } : {}) };
  const json = JSON.stringify(o); return new TextEncoder().encode(json).length > MEMO_MAX ? { json: '', err: 'Too many different items for one payment. Pay for this seller in two orders.' } : { json, err: '' };
}
export function decodeOrder(s: string): OrderMemo | null {
  try { const j = JSON.parse(s); if (!j || j.v !== 1 || !Array.isArray(j.i) || !j.i.length || j.i.length > 12) return null; const i = j.i.map((x: any) => [String(x[0]).toUpperCase(), Math.floor(Number(x[1]))] as [string, number]); if (i.some(([h, q]: [string, number]) => !/^[0-9A-F]{64}$/.test(h) || !(q >= 1 && q <= MAX_QTY))) return null; return { v: 1, i, ...(j.n ? { n: String(j.n).slice(0, 140) } : {}) }; } catch { return null; }
}
export interface Paid { hash: string; ms: number; from: string; to: string; lumaDelivered: number; memo: string; ok: boolean }
export interface Order { hash: string; ms: number; buyer: string; merchant: string; luma: number; items: [string, number][]; note: string; ok: boolean; expected: number | null }
/** An order counts only if LUMA really arrived and it covers the listed prices (prices looked up by listing id). */
export function verifyOrders(paid: Paid[], priceOf: (id: string) => number | null): Order[] {
  const out: Order[] = [];
  for (const p of paid) { const m = decodeOrder(p.memo); if (!m) continue; let exp: number | null = 0; for (const [id, q] of m.i) { const pr = priceOf(id); if (pr == null) { exp = null; break; } exp += pr * q; }
    out.push({ hash: p.hash, ms: p.ms, buyer: p.from, merchant: p.to, luma: p.lumaDelivered, items: m.i, note: m.n || '', ok: p.ok && p.lumaDelivered > 0 && (exp == null ? true : p.lumaDelivered + 1e-6 >= exp * 0.98), expected: exp }); }
  return out;
}
export const soldOf = (orders: Order[]): Map<string, number> => { const m = new Map<string, number>(); for (const o of orders) if (o.ok) for (const [id, q] of o.items) m.set(id, (m.get(id) || 0) + q); return m; };
export function revenue(orders: Order[], now: number) { const ok = orders.filter(o => o.ok), w = (ms: number) => ok.filter(o => now - o.ms <= ms), sum = (l: Order[]) => round6(l.reduce((a, o) => a + o.luma, 0)); return { all: { n: ok.length, luma: sum(ok) }, d1: { n: w(864e5).length, luma: sum(w(864e5)) }, d7: { n: w(6048e5).length, luma: sum(w(6048e5)) }, customers: new Set(ok.map(o => o.buyer)).size, avg: ok.length ? round6(sum(ok) / ok.length) : 0 }; }
export const ordersCsv = (os: Order[]) => ['time,buyer,luma,items,note,hash,verified'].concat(os.map(o => [new Date(o.ms).toISOString(), o.buyer, o.luma, o.items.map(i => i.join('x')).join(' '), '"' + o.note.replace(/"/g, '""') + '"', o.hash, o.ok].join(','))).join('\n');
export const filterItems = <T extends { title: string; desc: string; sellerName: string; cat: string; price: number; stock: number; t: number }>(l: T[], f: { q: string; cat: string; sort: string }) => {
  const q = f.q.trim().toLowerCase(), r = l.filter(x => (!f.cat || x.cat === f.cat) && (!q || (x.title + ' ' + x.desc + ' ' + x.sellerName).toLowerCase().includes(q)));
  const by: Record<string, (a: T, b: T) => number> = { new: (a, b) => b.t - a.t, low: (a, b) => a.price - b.price, high: (a, b) => b.price - a.price, stock: (a, b) => b.stock - a.stock };
  return r.sort(by[f.sort] || by.new);
};
