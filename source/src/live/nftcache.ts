// Saved copy of the NFT index and pictures, so the NFT pages open at once and then update when the ledger changes.
const DB = 'starsky-nft', ST = 'kv', PICS = 'starsky-nft-pics';
const MAX_PIC = 8 * 1024 * 1024;
const blobs = new Map<string, string>();
const open = () => new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(ST); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
export async function load(key: string): Promise<any> {
  try {
    const db = await open();
    return await new Promise(ok => { const r = db.transaction(ST).objectStore(ST).get(key); r.onsuccess = () => { db.close(); ok(r.result || null); }; r.onerror = () => { db.close(); ok(null); }; });
  } catch { return null; }
}
export async function save(key: string, items: any[], offers: any[], meta: Map<string, any>) {
  try {
    const m: any[] = [];
    for (const it of items) { const v = meta.get(it.id); if (v && it.uri.startsWith('ipfs://') && !String(v.image).startsWith('blob:')) m.push([it.id, it.uri, v]); }
    const db = await open();
    const t = db.transaction(ST, 'readwrite');
    t.objectStore(ST).put({ items, offers, meta: m, at: Date.now() }, key);
    t.oncomplete = t.onerror = () => db.close();
  } catch {}
}
const keep = (u: string) => /^https?:.*\/ipfs\//.test(u);
/** the saved picture when there is one, else the address itself */
export const src = (u: string) => blobs.get(u) || u;
/** reads saved pictures into memory */
export async function warm(urls: string[]) {
  try {
    const c = await caches.open(PICS);
    await Promise.all(urls.filter(u => keep(u) && !blobs.has(u)).slice(0, 200).map(async u => { const r = await c.match(u); if (r) blobs.set(u, URL.createObjectURL(await r.blob())); }));
  } catch {}
}
let storing = false;
/** downloads pictures not saved yet; IPFS addresses never change content, so they are kept */
export async function store(urls: string[]) {
  if (storing) return;
  storing = true;
  try {
    const c = await caches.open(PICS);
    const todo = urls.filter(keep).slice(0, 200);
    let n = 0;
    await Promise.all([0, 1, 2].map(async () => {
      while (n < todo.length) {
        const u = todo[n++];
        try {
          if (await c.match(u)) continue;
          const r = await fetch(u);
          if (!r.ok || !/^image\//.test(r.headers.get('content-type') || '')) continue;
          const b = await r.clone().blob();
          if (b.size <= MAX_PIC) await c.put(u, r);
        } catch {}
      }
    }));
  } catch {}
  storing = false;
}
/** first good answer wins: the later gateways start only if the first is slow */
export function race<T>(tries: (() => Promise<T | null>)[], headStart = 1200): Promise<T | null> {
  return new Promise(ok => {
    let left = tries.length, done = false, started = false;
    const run = (f: () => Promise<T | null>) => f().catch(() => null).then(v => {
      if (done) return;
      if (v) { done = true; ok(v); return; }
      if (--left === 0) { done = true; ok(null); } else rest();
    });
    const rest = () => { if (started || done) return; started = true; tries.slice(1).forEach(run); };
    if (!tries.length) return ok(null);
    run(tries[0]);
    setTimeout(rest, headStart);
  });
}
