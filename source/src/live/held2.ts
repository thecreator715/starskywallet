// One robust reader for "what does this wallet hold", shared by the NFT and token reward pages.
// It pages through every trust line, retries when the node is slow, and keeps the last good answer so a dropdown is never empty.
import { ctx } from './ctx.ts';
export type Held = { k: string; name: string; cur: string; iss: string; bal: number };
const KEY = 'starsky.held.';
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const tryReq = async (cmd: string, p: any, tries = 3): Promise<any> => { let e: any; for (let i = 0; i < tries; i++) { try { return await ctx.req(cmd, p); } catch (x) { e = x; await sleep(600 * (i + 1)); } } throw e; };
const cacheGet = (me: string): Held[] | null => { try { const j = JSON.parse(localStorage.getItem(KEY + ctx.netKey() + '.' + me) || 'null'); return Array.isArray(j) && j.length ? j : null; } catch { return null; } };
const cacheSet = (me: string, v: Held[]) => { try { localStorage.setItem(KEY + ctx.netKey() + '.' + me, JSON.stringify(v)); } catch { /* storage blocked */ } };
export async function loadHeld(me: string, name: (c: string) => string, prev: Held[] = []): Promise<{ list: Held[]; ok: boolean }> {
  const native: Held = { k: 'native', name: ctx.native(), cur: '', iss: '', bal: 0 }; let ok = true;
  try { const r = await tryReq('account_info', { account: me, ledger_index: 'validated' }); native.bal = Number(r.account_data.Balance) / 1e6; } catch { ok = false; }
  const out: Held[] = [native];
  try { let marker: any, pg = 0; do { const r = await tryReq('account_lines', { account: me, limit: 400, ...(marker ? { marker } : {}) }); for (const l of r.lines || []) if (+l.balance > 0) out.push({ k: l.currency + '|' + l.account, name: name(l.currency), cur: l.currency, iss: l.account, bal: +l.balance }); marker = r.marker; pg++; } while (marker && pg < 25); } catch { ok = false; }
  if (ok) { cacheSet(me, out); return { list: out, ok }; }
  const old = prev.length > 1 ? prev : cacheGet(me);   // the node did not answer fully: keep what we knew, but still show fresh numbers for anything we did read
  if (old) { const m = new Map(out.map(x => [x.k, x])); return { list: [native.bal || !old.length ? native : { ...native, bal: (old.find(x => x.k === 'native') || native).bal }, ...old.filter(x => x.k !== 'native').map(x => m.get(x.k) || x)], ok }; }
  return { list: out, ok };
}

/** Run a read again when the node is slow or briefly unreachable (it waits a little longer each time). */
export async function withRetry<T>(fn: () => Promise<T>, tries = 4, base = 900): Promise<T> {
  let e: any; for (let i = 0; i < tries; i++) { try { return await fn(); } catch (x: any) { e = x; if (/Too many/.test(String(x?.message))) throw x; await sleep(base * (i + 1)); } } throw e;
}
/** After a failed load, try again on its own (4s, 8s, 12s … up to `max` times) so the page fills in without a tap. */
export function autoRetry(key: string, run: () => Promise<void>, failed: () => boolean, max = 8) {
  const T = ((autoRetry as any).t ||= {} as Record<string, any>), N = ((autoRetry as any).n ||= {} as Record<string, number>);
  clearTimeout(T[key]); if (!failed()) { N[key] = 0; return; } const n = (N[key] = (N[key] || 0) + 1); if (n > max) return;
  T[key] = setTimeout(() => { void run(); }, Math.min(30000, 4000 * n));
}
