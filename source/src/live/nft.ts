// NFT Marketplace + My NFTs. Everything is read from the connected node (XLS-20): pages, offers, sales, history.
// Mint stores the file on IPFS (your own Kubo node, set below); the on-chain URI is the ipfs:// address of the metadata (max 256 bytes).
import * as xrpl from 'xrpl';
import { ctx } from './ctx.ts';
import * as M from './market.ts';
import { Asset, akey, esc, fmt, hexName, rippleToMs, short, usd, ago } from './util.ts';
import { cached, pool as poolMap, tryReq, info } from './chain.ts';
import * as NC from './nftcache.ts';
import * as NP from './nftplus.ts';
import * as Rd from './rnft.ts';
import * as NRW from './nftrw.ts';

const $ = (id: string) => document.getElementById(id);
const setHtml = (id: string, h: string) => {
  const e = $(id) as any;
  if (e && e.__h !== h) {
    e.innerHTML = h;
    e.__h = h;
  }
};
export const MAXFILE = 5 * 1024 * 1024;
const TF_BURN = 1,
  TF_TRANSFER = 8;

export interface Item {
  id: string;
  owner: string;
  issuer: string;
  taxon: number;
  flags: number;
  fee: number;
  serial: number;
  uri: string;
}
export interface Offer {
  id: string;
  nft: string;
  owner: string;
  sell: boolean;
  amt: { native: boolean; cur: string; issuer: string; v: number };
  dest: string;
  exp: number;
}
interface Meta {
  name: string;
  desc: string;
  image: string;
  attrs: { k: string; v: string }[];
  coll: string;
  mime: string;
  cdesc?: string;
  cover?: boolean;
  mint?: any;
  total?: number;
}
interface Act {
  type: string;
  nft: string;
  amt: string;
  amtN: number | null;
  from: string;
  to: string;
  seq: number;
  ms: number;
  hash: string;
  ok: boolean;
  sale: boolean;
}
export const NF: any = {
  items: [] as Item[],
  offers: [] as Offer[],
  act: [] as Act[],
  meta: new Map<string, Meta | null>(),
  offerAmt: new Map<string, Offer['amt']>(),
  px: null as M.Snap | null,
  tab: 'items',
  q: '',
  sort: 'new',
  sdir: -1,
  st: 'all',
  pmin: '',
  pmax: '',
  per: 50,
  csort: 'vol',
  cdir: -1,
  coll: '',
  loadedAt: 0,
  busy: false,
  timer: null,
  hist: [] as Act[],
  histAt: 0,
  loading: false,
  loadStart: 0,
  diag: null as any,
  err: '',
};
const nat = () => ctx.native();
// Same storage node as the LUMA control panel (Kubo): Mainnet API 5001 / gateway 8081, Testnet API 5101 / gateway 8181.
// The browser reaches the API through Starsky's own server (/kubo/main, /kubo/test), so no CORS setup is needed.
// The site's own node address (STARSKY_CONFIG) also serves the node's IPFS gateway under /ipfs/ (see luma-gateway.js), so NFT pictures come from the LUMA node itself.
const siteBase = (test: boolean): string => {
  try {
    const c: any = (window as any).STARSKY_CONFIG || {};
    const u = String((c[test ? 'test' : 'main'] || {}).url || '');
    return /^wss?:\/\//.test(u) ? u.replace(/^ws/, 'http').replace(/\/+$/, '') : '';
  } catch {
    return '';
  }
};
const siteGw = (test: boolean): string => {
  try {
    const c: any = (window as any).STARSKY_CONFIG || {};
    const u = String((c[test ? 'test' : 'main'] || {}).url || '');
    return /^wss?:\/\//.test(u) ? u.replace(/^ws/, 'http').replace(/\/+$/, '') + '/ipfs/' : '';
  } catch {
    return '';
  }
};
const PUBLIC_GW = ['https://ipfs.io/ipfs/', 'https://dweb.link/ipfs/', 'https://w3s.link/ipfs/'];
const IP = () => {
  const t = ctx.netKey() === 'test';
  const local = /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(location.hostname);
  // On a public site (GitHub Pages, a phone) 127.0.0.1 is the visitor's own device and https pages cannot load http gateways, so read through a public IPFS gateway.
  const d = { api: (local ? location.origin : siteBase(t) || location.origin) + (t ? '/kubo/test' : '/kubo/main'), gw: local ? (t ? 'http://127.0.0.1:8181/ipfs/' : 'http://127.0.0.1:8081/ipfs/') : siteGw(t) || PUBLIC_GW[0] };
  try {
    return { ...d, ...JSON.parse(localStorage.getItem('starsky.ipfs.' + ctx.netKey()) || '{}') };
  } catch {
    return d;
  }
};
const TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/svg+xml'];
async function sniff(f: File): Promise<boolean> {
  const h = new Uint8Array(await f.slice(0, 16).arrayBuffer());
  const t = (a: number, b: number) => String.fromCharCode(...h.slice(a, b));
  switch (f.type) {
    case 'image/png': return h[0] === 0x89 && t(1, 4) === 'PNG';
    case 'image/jpeg': return h[0] === 0xff && h[1] === 0xd8;
    case 'image/gif': return /^GIF8[79]a/.test(t(0, 6));
    case 'image/webp': return t(0, 4) === 'RIFF' && t(8, 12) === 'WEBP';
    case 'image/avif': return t(4, 8) === 'ftyp';
    case 'image/svg+xml': { const x = await f.text(); return /<svg[\s>]/i.test(x) && !/<script|onload\s*=|onerror\s*=|javascript:/i.test(x); }
  }
  return false;
}
const hexToStr = (h: string) => {
  try {
    return new TextDecoder().decode(new Uint8Array((h.match(/../g) || []).map(x => parseInt(x, 16))));
  } catch {
    return '';
  }
};
const strToHex = (s: string) => Array.from(new TextEncoder().encode(s)).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
const resolve = (u: string, gw?: string) => {
  if (!u) return '';
  if (u.startsWith('ipfs://')) return (gw || IP().gw).replace(/\/?$/, '/') + u.slice(7).replace(/^ipfs\//, '');
  return u;
};
const acctOf = (hex40: string) => xrpl.encodeAccountID(new Uint8Array((hex40.match(/../g) || []).map(x => parseInt(x, 16))) as any);
const amtOf = (a: any): Offer['amt'] => (typeof a === 'string' ? { native: true, cur: nat(), issuer: '', v: Number(a) / 1e6 } : { native: false, cur: hexName(a.currency), issuer: a.issuer, v: Number(a.value) });
const priceTxt = (a: Offer['amt']) => (a.v === 0 ? 'free (transfer)' : `${fmt(a.v)} ${a.cur}`);
const priceN = (a: Offer['amt']): number | null => {
  if (a.native) return a.v;
  const sn: M.Snap | null = NF.px;
  const p = sn ? sn.px.get(akey({ c: a.cur.length === 3 ? a.cur : a.cur, i: a.issuer } as Asset)) : null;
  if (p != null) return a.v * p;
  const usdK = sn ? sn.usdKey : null;
  if (sn && usdK && usdK.endsWith('|' + a.issuer)) return sn.usdPerNative ? a.v / sn.usdPerNative : null;
  return null;
};
const usdTxt = (n: number | null) => (n == null || !NF.px || NF.px.usdPerNative == null ? '' : usd(n * NF.px.usdPerNative));
const giftOf = (attrs: { k: string; v: string }[]) => { const t = attrs.find(a => /^token$/i.test(a.k)), n = attrs.find(a => /^amount$/i.test(a.k)); return t && n && +n.v >= 0 && n.v !== '' ? { tok: t.v, n: +n.v } : null; };
/** live USD worth of the tokens inside a redeemable card, from the current pool prices */
const giftUsd = (tok: string, n: number): number | null => {
  const sn: M.Snap | null = NF.px; if (!sn || sn.usdPerNative == null) return null;
  if (tok.toUpperCase() === nat().toUpperCase()) return n * sn.usdPerNative;
  if (tok.toUpperCase() === 'USD') return n;
  for (const [k, pv] of sn.px) { if (hexName(k.split('|')[0]).toUpperCase() === tok.toUpperCase() && pv != null) return n * (pv as number) * sn.usdPerNative; }
  return null;
};
const giftTxt = (tok: string, n: number) => { const u = giftUsd(tok, n); return u == null ? 'pricing…' : '≈ ' + usd(u); };
const me = () => ctx.account() || '';
const sh = (a: string) => short(ctx.show(a), 7, 5);
const rnow = () => Math.floor(Date.now() / 1000) - 946684800;
const live = (o: Offer) => !o.exp || o.exp > rnow();

/* ------------------------------ XRPL mode ------------------------------ */
// On XRPL there is no way (and no need) to read every NFT of the ledger. The marketplace shows what was minted through Starsky:
// every mint pays 0.05 XRP to the fee wallet with a memo, and that public payment list is the registry. Listing and buying cost no fee.
export const FEE_WALLET = 'rphatRpwXcPAo7CVm46dC78JAQ6kLMqb2M';
export const MINT_FEE_DROPS = '50000';   // 0.05 XRP per mint
const MEMO_T = 'starsky/mint';
const xr = () => ctx.xrpl();
interface RegEntry { i: string; t: number; u: string; ms: number; hash: string }
const mintedId = (meta: any): string => {
  if (meta && meta.nftoken_id) return String(meta.nftoken_id).toUpperCase();
  for (const n of (meta && meta.AffectedNodes) || []) {
    const d = n.CreatedNode || n.ModifiedNode;
    if (!d || d.LedgerEntryType !== 'NFTokenPage') continue;
    const now = ((d.FinalFields || d.NewFields || {}).NFTokens || []).map((z: any) => String((z.NFToken || z).NFTokenID).toUpperCase());
    const before = new Set((((d.PreviousFields || {}).NFTokens) || []).map((z: any) => String((z.NFToken || z).NFTokenID).toUpperCase()));
    const add = now.filter((x: string) => !before.has(x));
    if (add.length === 1) return add[0];
  }
  return '';
};
async function feeRegistry(): Promise<RegEntry[]> {
  return cached('xreg' + ctx.netKey(), 45000, async () => {
    const out: RegEntry[] = [];
    let marker: any;
    for (let p = 0; p < 8; p++) {
      const r: any = await tryReq('account_tx', { account: FEE_WALLET, limit: 200, ledger_index_min: -1, ledger_index_max: -1, ...(marker ? { marker } : {}) });
      if (!r) break;
      for (const x of r.transactions || []) {
        const t = x.tx_json || x.tx || {};
        const meta = x.meta || x.metaData || {};
        if (t.TransactionType !== 'Payment' || t.Destination !== FEE_WALLET || meta.TransactionResult !== 'tesSUCCESS') continue;
        const paid = Number(typeof meta.delivered_amount === 'string' ? meta.delivered_amount : t.Amount);
        if (!(paid >= Number(MINT_FEE_DROPS))) continue;
        for (const m of t.Memos || []) {
          const mm = m.Memo || {};
          if (hexToStr(mm.MemoType || '') !== MEMO_T) continue;
          try { const j = JSON.parse(hexToStr(mm.MemoData || '')); if (j.i && j.u) out.push({ i: String(j.i), t: Number(j.t || 0), u: String(j.u), ms: t.date != null ? rippleToMs(t.date) : 0, hash: t.hash || x.hash || '' }); } catch {}
        }
      }
      marker = r.marker;
      if (!marker) break;
    }
    return out;
  });
}
/** the mint transactions of every registered issuer whose URI was paid for */
async function registeredMints(reg: RegEntry[]): Promise<{ id: string; issuer: string; uri: string; ms: number; hash: string }[]> {
  const byIssuer = new Map<string, Set<string>>();
  for (const e of reg) { if (!byIssuer.has(e.i)) byIssuer.set(e.i, new Set()); byIssuer.get(e.i)!.add(e.u); }
  const res: { id: string; issuer: string; uri: string; ms: number; hash: string }[] = [];
  await poolMap([...byIssuer.entries()].slice(0, 200), 4, async ([issuer, uris]) => {
    let marker: any;
    for (let p = 0; p < 6; p++) {
      const r: any = await tryReq('account_tx', { account: issuer, limit: 200, ledger_index_min: -1, ledger_index_max: -1, ...(marker ? { marker } : {}) });
      if (!r) break;
      for (const x of r.transactions || []) {
        const t = x.tx_json || x.tx || {};
        const meta = x.meta || x.metaData || {};
        if (t.TransactionType !== 'NFTokenMint' || t.Account !== issuer || meta.TransactionResult !== 'tesSUCCESS') continue;
        const uri = hexToStr(t.URI || '');
        if (!uris.has(uri)) continue;
        const id = mintedId(meta);
        if (id) res.push({ id, issuer, uri, ms: t.date != null ? rippleToMs(t.date) : 0, hash: t.hash || x.hash || '' });
      }
      marker = r.marker;
      if (!marker) break;
    }
  });
  return res;
}
const offerOf = (o: any, nft: string, sell: boolean): Offer => ({ id: o.nft_offer_index, nft, owner: o.owner, sell, amt: amtOf(o.amount), dest: o.destination || '', exp: o.expiration || 0 });
async function xindex(force: boolean) {
  if (NF.loading && Date.now() - (NF.loadStart || 0) < 60000) return;
  if (!force && Date.now() - NF.loadedAt < 8000) return;
  NF.loading = true;
  NF.loadStart = Date.now();
  const ck = NF.ck;
  try {
    const acc = me();
    const reg = await feeRegistry();
    const mints = await registeredMints(reg);
    const map = new Map<string, Item>();
    for (const m of mints) { const it = mkItem(m.id, m.issuer, strToHex(m.uri)); if (it && !map.has(it.id)) map.set(it.id, it); }
    const mineIds = new Set<string>();
    if (acc) for (const n of await nftsOf(acc).catch(() => [])) { const it = mkItem(n.NFTokenID, acc, n.URI); if (it) { map.set(it.id, it); mineIds.add(it.id); } }
    // anything minted by an issuer that still holds it is owned by that issuer; the rest is read from its offers
    const items = [...map.values()];
    const ids = items.map(i => i.id).slice(0, 600);
    const offers: Offer[] = [];
    await poolMap(ids, 8, async id => {
      const [sl, by] = await Promise.all([tryReq('nft_sell_offers', { nft_id: id, ledger_index: 'validated' }), mineIds.has(id) ? tryReq('nft_buy_offers', { nft_id: id, ledger_index: 'validated' }) : Promise.resolve(null)]);
      for (const o of (sl && sl.offers) || []) offers.push(offerOf(o, id, true));
      for (const o of (by && by.offers) || []) offers.push(offerOf(o, id, false));
    });
    for (const it of items) { if (!mineIds.has(it.id)) { const sl = offers.find(o => o.nft === it.id && o.sell); it.owner = sl ? sl.owner : it.issuer; } }
    for (const o of offers) NF.offerAmt.set(o.id, o.amt);
    if (NF.ck !== ck) return;
    noteSeen(items);
    NF.items = items;
    NF.offers = offers;
    NF.px = null;
    NF.xmints = mints;
    NF.diag = null;
    NF.loadedAt = Date.now();
    NF.err = '';
    metaFill(items.slice(0, 600));
  } catch (e: any) {
    NF.err = String(e?.message || e);
  }
  NF.loading = false;
}
function xactivity() {
  NF.histAt = Date.now();
  NF.act = ((NF.xmints || []) as any[]).map(m => ({ type: 'NFTokenMint', nft: m.id, amt: '', amtN: null, from: m.issuer, to: '', seq: 0, ms: m.ms, hash: m.hash, ok: true, sale: false } as Act)).sort((a, b) => b.ms - a.ms);
}
/** XRPL mint: the 0.05 XRP fee goes to the fee wallet first, with a memo that registers the NFT in the marketplace */
async function payMintFee(issuer: string, taxon: number, uri: string) {
  const memo = { Memo: { MemoType: strToHex(MEMO_T), MemoData: strToHex(JSON.stringify({ i: issuer, t: taxon, u: uri })) } };
  const r = await ctx.submit({ TransactionType: 'Payment', Account: issuer, Destination: FEE_WALLET, Amount: MINT_FEE_DROPS, Memos: [memo] });
  if (!r.ok) throw new Error('The 0.05 XRP mint fee was rejected: ' + (r.msg || 'failed') + ' (nothing was minted)');
}

/* ------------------------------ indexing ------------------------------ */
async function pages(type: string, max = 40) {
  const out: any[] = [];
  let marker: any;
  for (let i = 0; i < max; i++) {
    const r: any = await ctx.req('ledger_data', { type, ledger_index: 'validated', limit: 200, ...(marker ? { marker } : {}) });
    out.push(...(r.state || []));
    marker = r.marker;
    if (!marker) break;
  }
  return out;
}
// NFTokenID = flags(2) fee(2) issuer(20) scrambled taxon(4) serial(4); parsed by hand so one odd ID can never drop an NFT
function parseId(id: string) {
  const h = String(id).toUpperCase();
  if (!/^[0-9A-F]{64}$/.test(h)) return null;
  const serial = parseInt(h.slice(56, 64), 16) >>> 0;
  const scr = parseInt(h.slice(48, 56), 16) >>> 0;
  const taxon = (scr ^ ((Math.imul(384160001, serial) + 2459) >>> 0)) >>> 0;
  return { flags: parseInt(h.slice(0, 4), 16), fee: parseInt(h.slice(4, 8), 16), issuer: acctOf(h.slice(8, 48)), taxon, serial };
}
const mkItem = (id: string, owner: string, uri: any): Item | null => {
  const d = parseId(id);
  return d ? { id: String(id).toUpperCase(), owner, issuer: d.issuer, taxon: d.taxon, flags: d.flags, fee: d.fee, serial: d.serial, uri: uri ? hexToStr(uri) : '' } : null;
};
const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T> => Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error('the node did not answer in time')), ms))]);
/** every account that ever minted, and how many NFTs are expected to exist (minted - burned), read from the account roots */
async function accountsOverview() {
  const roots: any[] = [];
  let marker: any;
  for (let i = 0; i < 60; i++) {
    const r: any = await withTimeout(ctx.req('ledger_data', { type: 'account', ledger_index: 'validated', limit: 200, ...(marker ? { marker } : {}) }), 15000);
    roots.push(...(r.state || []));
    marker = r.marker;
    if (!marker) break;
  }
  let minted = 0, burned = 0;
  const issuers: string[] = [], holders: string[] = [];
  for (const a of roots) {
    const m = Number(a.MintedNFTokens || 0), bu = Number(a.BurnedNFTokens || 0);
    minted += m;
    burned += bu;
    if (m > 0) issuers.push(a.Account);
    if (Number(a.OwnerCount || 0) > 0) holders.push(a.Account);
  }
  return { expected: Math.max(0, minted - burned), minted, burned, issuers, holders, accounts: roots.length, complete: !marker };
}
async function nftsOf(acct: string): Promise<any[]> {
  const out: any[] = [];
  let marker: any;
  for (let i = 0; i < 20; i++) {
    const r: any = await ctx.req('account_nfts', { account: acct, ledger_index: 'validated', limit: 400, ...(marker ? { marker } : {}) });
    out.push(...(r.account_nfts || []));
    marker = r.marker;
    if (!marker) break;
  }
  return out;
}
export async function index(force = false) {
  if (xr()) return xindex(force);
  if (NF.loading && Date.now() - (NF.loadStart || 0) < 90000) return;
  if (!force && Date.now() - NF.loadedAt < 6000) return;
  NF.loading = true;
  NF.loadStart = Date.now();
  const ck = NF.ck;
  try {
    const [pgR, ofR, sn, ovR] = await Promise.allSettled([withTimeout(pages('nft_page', 120), 60000), withTimeout(pages('nft_offer', 120), 60000), M.snapshot(), accountsOverview()]);
    const pg = pgR.status === 'fulfilled' ? pgR.value : [];
    const of = ofR.status === 'fulfilled' ? ofR.value : [];
    const ov: any = ovR.status === 'fulfilled' ? ovR.value : null;
    const map = new Map<string, Item>();
    for (const p of pg) {
      const owner = acctOf(String(p.index || p.LedgerIndex).slice(0, 40));
      for (const t of p.NFTokens || []) {
        const n = t.NFToken || t;
        const it = n.NFTokenID ? mkItem(n.NFTokenID, owner, n.URI) : null;
        if (it) map.set(it.id, it);
      }
    }
    const fromPages = map.size;
    let fromAccounts = 0;
    // second source: ask each minting account (and, when the total still does not add up, every account that owns objects) directly
    if (ov) {
      const need = (list: string[]) => poolMap(list, 8, async (a: string) => { try { for (const n of await nftsOf(a)) { const it = mkItem(n.NFTokenID, n.Owner || a, n.URI); if (it && !map.has(it.id)) { map.set(it.id, it); fromAccounts++; } } } catch {} });
      await need(ov.issuers.slice(0, 300));
      if (map.size < ov.expected) await need(ov.holders.filter((a: string) => !ov.issuers.includes(a)).slice(0, 600));
    }
    if (!map.size && pgR.status === 'rejected') throw new Error(String((pgR as any).reason?.message || (pgR as any).reason));
    const items = [...map.values()];
    const offers: Offer[] = of.map((o: any) => ({ id: o.index || o.LedgerIndex, nft: o.NFTokenID, owner: o.Owner, sell: !!((o.Flags || 0) & 1), amt: amtOf(o.Amount), dest: o.Destination || '', exp: o.Expiration || 0 }));
    for (const o of offers) NF.offerAmt.set(o.id, o.amt);
    if (NF.ck !== ck) return;
    noteSeen(items);
    NF.items = items;
    NF.offers = offers;
    NF.px = sn.status === 'fulfilled' ? sn.value : NF.px;
    NF.diag = { fromPages, fromAccounts, found: items.length, expected: ov ? ov.expected : null, minted: ov ? ov.minted : null, burned: ov ? ov.burned : null, pageErr: pgR.status === 'rejected' ? String((pgR as any).reason?.message || (pgR as any).reason) : '', at: Date.now() };
    NF.loadedAt = Date.now();
    NF.err = !items.length && pgR.status === 'rejected' ? NF.diag.pageErr : '';
    metaFill(items.slice(0, 3000));
  } catch (e: any) {
    NF.err = String(e?.message || e);
  }
  NF.loading = false;
}
let metaBusy = false;
const metaFails = new Map<string, number>();
let metaWarned = false;
async function metaFill(list: Item[]) {
  if (metaBusy) return;
  metaBusy = true;
  const todo = list.filter(i => !NF.meta.has(i.id) && (metaFails.get(i.id) || 0) < 4);
  let ok = 0;
  await poolMap(todo, 5, async it => {
    const m = await loadMeta(it);
    if (m) { NF.meta.set(it.id, m); if (++ok % 12 === 0) { paint(); saveCopy(); } }
    else metaFails.set(it.id, (metaFails.get(it.id) || 0) + 1);
  });
  if (todo.length && !ok && !metaWarned) {
    metaWarned = true;
    ctx.toast('NFT images load from the node\'s IPFS through the tunnel. If they stay blank, the node tunnel needs the updated gateway (luma-tunnel).', true);
  }
  metaBusy = false;
  if (todo.length) { paint(); saveCopy(); }
  void NC.store(mineFirst().map(imgUrl).filter(Boolean));
}
/* ------------------------------ saved copy ------------------------------ */
const copyKey = () => (xr() ? 'x:' : 'l:') + ctx.netKey() + (xr() ? ':' + me() : '');
/* Newest-first needs a real clock: the serial in an NFT id only counts mints of ONE issuer, so a brand-new wallet's 100 mints would rank below an old issuer's thousandth. Remember when this device first saw each NFT; the very first scan has no history and counts as old. */
const SEEN = new Map<string, number>(); let seenOn = false;
const seenKey = () => 'nf_seen_v1';
function noteSeen(items: Item[]) {
  try { if (!seenOn) { seenOn = true; const raw = JSON.parse(localStorage.getItem(seenKey()) || 'null'); if (raw && typeof raw === 'object') for (const k of Object.keys(raw)) SEEN.set(k, raw[k]); }
    const had = SEEN.size > 0, now = Date.now(); let add = 0; for (const i of items) if (!SEEN.has(i.id)) { SEEN.set(i.id, had ? now : 1); add++; }
    if (add) { if (SEEN.size > 30000) { const k = [...SEEN.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20000); SEEN.clear(); for (const [x, y] of k) SEEN.set(x, y); } localStorage.setItem(seenKey(), JSON.stringify(Object.fromEntries(SEEN))); } } catch { /* storage unavailable: fall back to serial order */ }
}
let mintMs = new Map<string, number>(), mintFor: any = null;
const newestFirst = (a: Item, b: Item): number => { if (mintFor !== NF.act) { mintFor = NF.act; mintMs = new Map(); for (const x of NF.act as Act[]) if (x.type === 'NFTokenMint' && x.ms) mintMs.set(x.nft, x.ms); } const x = Math.max(SEEN.get(a.id) || 0, mintMs.get(a.id) || 0), y = Math.max(SEEN.get(b.id) || 0, mintMs.get(b.id) || 0); return (y - x) || b.serial - a.serial; };
const mineFirst = (): Item[] => { const a = me(); return [...NF.items].sort((x: Item, y: Item) => Number(y.owner === a) - Number(x.owner === a)); };
function saveCopy() { if (NF.ck === copyKey() && NF.items.length) void NC.save(NF.ck, NF.items, NF.offers, NF.meta); }
/** shows what was saved last time, once per network */
async function hydrate() {
  const k = copyKey();
  if (NF.ck === k) return;
  const switched = !!NF.ck;
  NF.ck = k;
  if (switched) { NF.items = []; NF.offers = []; NF.hist = []; NF.act = []; NF.loadedAt = 0; NF.histAt = 0; NF.loading = false; NF.lastTx = ''; }
  const c = await NC.load(k);
  if (!c || NF.ck !== k || NF.loadedAt) return;
  NF.items = c.items || [];
  NF.offers = c.offers || [];
  for (const o of NF.offers) NF.offerAmt.set(o.id, o.amt);
  const uri = new Map(NF.items.map((i: Item) => [i.id, i.uri]));
  for (const [id, u, m] of c.meta || []) if (uri.get(id) === u) NF.meta.set(id, m);
  NF.savedAt = c.at;
  await NC.warm(mineFirst().map(imgUrl).filter(Boolean));
}
/** your own NFTs need one request, so they are read before the network-wide scan */
async function quickMine() {
  const a = me(), k = NF.ck;
  if (!a) return;
  let list: any[];
  try { list = await withTimeout(nftsOf(a), 15000); } catch { return; }
  if (NF.ck !== k || me() !== a) return;
  const had = new Map<string, Item>(NF.items.map((i: Item) => [i.id, i]));
  const mine = list.map(n => mkItem(n.NFTokenID, a, n.URI)).filter(Boolean) as Item[];
  const ids = new Set(mine.map(i => i.id));
  for (const i of mine) if (had.has(i.id) && had.get(i.id)!.uri !== i.uri) NF.meta.delete(i.id);
  NF.items = [...mine, ...NF.items.filter((i: Item) => i.owner !== a && !ids.has(i.id))];
  NF.mineAt = Date.now();
  NF.mineFor = a;
  paint();
  saveCopy();
  void metaFill(mine);
}
/** a new transaction on this wallet means something may have changed */
async function watch() {
  const a = me();
  if (!a || document.hidden || !($('nm') || $('mn'))) return;
  const r: any = await tryReq('account_tx', { account: a, limit: 1, ledger_index_min: -1, ledger_index_max: -1 });
  const t = r && r.transactions && r.transactions[0];
  const h = a + ':' + ((t && (t.hash || (t.tx_json || t.tx || {}).hash)) || '');
  const old = NF.lastTx;
  NF.lastTx = h;
  if (old && old !== h && old.startsWith(a + ':')) { NF.loadedAt = 0; NF.histAt = 0; await refresh(true); }
}
// ngrok's free tunnel puts a warning page in front of plain <img> requests; a fetch with the skip header gets the real file, shown from a local blob
async function viaBlob(u: string, resp?: Response): Promise<string> {
  if (!u || !/ngrok/.test(u)) return u;
  try {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 15000);
    const r = resp && resp.ok ? resp : await fetch(u, { signal: c.signal, headers: { 'ngrok-skip-browser-warning': '1' } });
    const b = await r.blob();
    clearTimeout(t);
    if (!r.ok || !/^(image|video|audio)\//.test(b.type)) return '';
    return URL.createObjectURL(b);
  } catch {
    return '';
  }
}
async function loadMeta(it: Item): Promise<Meta | null> {
  const gws = it.uri.startsWith('ipfs://') ? [IP().gw, ...PUBLIC_GW.filter(g => g !== IP().gw)] : [''];
  const m = await NC.race(gws.map(gw => () => loadMetaVia(it, gw)));
  if (m) return m;
  return it.uri.startsWith('ipfs://') ? null : { name: '', desc: '', image: '', attrs: [], coll: '', mime: '' };
}
async function loadMetaVia(it: Item, gw: string): Promise<Meta | null> {
  const u = resolve(it.uri, gw);
  const base: Meta = { name: '', desc: '', image: '', attrs: [], coll: '', mime: '' };
  if (!u) return base;
  try {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 5000);
    const r = await fetch(u, { signal: c.signal, headers: /ngrok/.test(u) ? { 'ngrok-skip-browser-warning': '1' } : {} });
    clearTimeout(t);
    const ct = r.headers.get('content-type') || '';
    if (ct.startsWith('image/') || ct.startsWith('video/') || ct.startsWith('audio/')) return { ...base, image: await viaBlob(u, r), mime: ct };
    const j: any = await r.json();
    const attrs = Array.isArray(j.attributes) ? j.attributes.map((a: any) => ({ k: String(a.trait_type ?? a.key ?? ''), v: String(a.value ?? '') })) : [];
    return { name: String(j.name || ''), desc: String(j.description || ''), image: await viaBlob(resolve(String(j.image || j.animation_url || ''), gw)), attrs, coll: String((j.collection && (j.collection.name || j.collection)) || ''), mime: String(j.mime || ''), cdesc: String((j.collection && j.collection.description) || ''), cover: !!(j.collection && j.collection.cover), mint: j.collection && j.collection.mint, total: Number((j.collection && j.collection.total) || 0) };
  } catch {
    return null;
  }
}
const nameOf = (i: Item) => (NF.meta.get(i.id) || ({} as Meta)).name || `NFT #${i.serial}`;
const collKey = (i: Item) => i.issuer + ':' + i.taxon;
const collName = (list: Item[]) => {
  for (const i of list) {
    const m: Meta | null = NF.meta.get(i.id);
    if (m && m.coll) return m.coll;
  }
  return `${short(ctx.show(list[0].issuer), 6, 4)} · #${list[0].taxon}`;
};
function listingOf(id: string): Offer | null {
  const ls = NF.offers.filter((o: Offer) => o.nft === id && o.sell && !o.dest && live(o));
  if (!ls.length) return null;
  return ls.sort((a: Offer, b: Offer) => (priceN(a.amt) ?? 1e18) - (priceN(b.amt) ?? 1e18))[0];
}
const img = (i: Item, cls = '') => {
  const m: Meta | null = NF.meta.get(i.id);
  const u = m && m.image;
  const isV = m && /^video\//.test(m.mime);
  const ph = `<div class="nfph">${esc((nameOf(i)[0] || '#').toUpperCase())}</div>`;
  return `<div class="nfimg ${cls}">${u ? (isV ? `<video src="${esc(u)}" muted loop playsinline></video>` : `<img loading="lazy" decoding="async" src="${esc(NC.src(u))}" alt="" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'nfph',textContent:'${esc((nameOf(i)[0] || '#').toUpperCase())}'}))">`) : ph}</div>`;
};

/* ------------------------------ activity ------------------------------ */
interface Led {
  seq: number;
  ms: number;
  txs: any[];
}
async function ledgerFull(seq: number): Promise<Led | null> {
  try {
    return await cached('lf' + seq, Infinity, async () => {
      const l = (await ctx.req('ledger', { ledger_index: seq, transactions: true, expand: true })).ledger;
      if (!l) throw new Error('none');
      return { seq: Number(l.ledger_index), ms: rippleToMs(l.close_time || 0), hash: l.ledger_hash || '', txs: (l.transactions || []).filter((t: any) => typeof t === 'object') } as any;
    });
  } catch {
    return null;
  }
}
const NFT_T = /^NFToken/;
function toAct(t: any, seq: number, ms: number): Act | null {
  const x = t.tx_json || t.tx || t;
  const type = x.TransactionType || '';
  if (!NFT_T.test(type)) return null;
  const meta = t.meta || t.metaData || {};
  let amt: Offer['amt'] | null = x.Amount != null ? amtOf(x.Amount) : null;
  let sale = false;
  let to = x.Destination || x.Owner || '';
  const id = x.NFTokenID || '';
  let nft = id;
  if (type === 'NFTokenAcceptOffer') {
    sale = true;
    const oid = x.NFTokenSellOffer || x.NFTokenBuyOffer;
    amt = NF.offerAmt.get(oid) || null;
    for (const n of meta.AffectedNodes || []) {
      const d = n.DeletedNode;
      if (d && d.LedgerEntryType === 'NFTokenOffer' && d.FinalFields) {
        if (d.FinalFields.Amount != null) amt = amtOf(d.FinalFields.Amount);
        nft = d.FinalFields.NFTokenID || nft;
        to = d.FinalFields.Owner || to;
      }
    }
  }
  return { type, nft, amt: amt ? priceTxt(amt) : '', amtN: amt ? priceN(amt) : null, from: x.Account, to, seq, ms, hash: t.hash || x.hash || '', ok: (meta.TransactionResult || 'tesSUCCESS') === 'tesSUCCESS', sale: sale && (meta.TransactionResult || 'tesSUCCESS') === 'tesSUCCESS' };
}
async function loadActivity() {
  if (xr()) return xactivity();
  if (Date.now() - NF.histAt < 15000) return;
  NF.histAt = Date.now();
  const i = await info();
  const seqs = Array.from({ length: 120 }, (_, k) => i.seq - k).filter(s => s >= i.minSeq);
  const led = ((await poolMap(seqs, 6, ledgerFull)).filter(Boolean) as Led[]).sort((a, b) => b.seq - a.seq);
  const out: Act[] = [];
  for (const l of led) for (const t of [...l.txs].reverse()) { const a = toAct(t, l.seq, l.ms); if (a) out.push(a); }
  NF.act = out;
}
async function loadMine() {
  const acc = me();
  if (!acc || Date.now() - NF.histAt < 15000) return;
  const r: any = await tryReq('account_tx', { account: acc, limit: 250, ledger_index_min: -1, ledger_index_max: -1 });
  const out: Act[] = [];
  for (const t of (r && r.transactions) || []) {
    const x = t.tx_json || t.tx || {};
    const ms = x.date != null ? rippleToMs(x.date) : Date.now();
    const a = toAct({ ...t, hash: t.hash || x.hash, tx: x, meta: t.meta }, Number(x.ledger_index || t.ledger_index || 0), ms);
    if (a) out.push(a);
  }
  NF.hist = out;
}

/* ------------------------------ market page ------------------------------ */
export function nftUnmount() {
  clearInterval(NF.watch);
  clearInterval(NF.timer);
  clearInterval(NF.rot);
}
async function refresh(force: boolean) {
  await hydrate();
  paint();
  if (force || NF.mineFor !== me() || Date.now() - (NF.mineAt || 0) > 6000) await quickMine();
  await index(force);
  saveCopy();
  if ($('nm')) loadActivity().then(paint).catch(() => {});
  if ($('mn')) loadMine().then(paint).catch(() => {});
  paint();
}
const priceCell = (o: Offer | null) => (o ? `<b>${esc(priceTxt(o.amt))}</b> <small class="mut">${usdTxt(priceN(o.amt))}</small>` : '<span class="mut">not listed</span>');
const card = (i: Item) => {
  const o = listingOf(i.id);
  const rk = RAR().get(i.id), fv = favs().includes(i.id), us = o ? usdTxt(priceN(o.amt)) : '';
  void us;
  return `<div class="nfcard" onclick="window.nm.open('${i.id}')"><div class="nfimgw">${img(i)}<button class="nffav ${fv ? 'on' : ''}" title="${fv ? 'Remove from favorites' : 'Add to favorites'}" onclick="event.stopPropagation();window.nm.fav('${i.id}')">${fv ? '♥' : '♡'}</button>${rk && rk.pct <= 10 ? `<span class="nfrar">Top ${Math.max(1, Math.round(rk.pct))}%</span>` : ''}${o ? '<span class="nfsale">For sale</span>' : ''}${(() => { const fresh = i.owner === i.issuer, st = fresh ? (o ? ['Available', 'ok'] : ['Not listed', 'no']) : (o ? ['Resale', 'rs'] : ['Minted', 'no']); return `<span class="nfst ${st[1]}" title="${fresh ? (o ? 'Still with the creator and open to mint' : 'Still with the creator, not open yet') : 'Already minted: it has an owner'}">${st[0]}</span>`; })()}</div><div class="nfb"><b>${esc(nameOf(i))}</b><small class="mut">${esc(collName(NF.items.filter((x: Item) => collKey(x) === collKey(i))))}</small><div class="nfp">${priceCell(o)}</div></div></div>`;
};
function filtered(): Item[] {
  const q = NF.q.trim().toLowerCase();
  let l: Item[] = visItems().filter((i: Item) => !NF.coll || collKey(i) === NF.coll);
  if (q) l = l.filter(i => { const o = listingOf(i.id); return (nameOf(i) + ' ' + collName(NF.items.filter((x: Item) => collKey(x) === collKey(i))) + ' ' + i.id + ' ' + i.owner + ' ' + (o ? o.amt.cur + ' ' + o.amt.v : 'not listed')).toLowerCase().includes(q); });
  if (NF.st === 'fav') l = l.filter(i => favs().includes(i.id));
  if (NF.traits && Object.keys(NF.traits).length) { const want: Record<string, string[]> = NF.traits; l = l.filter(i => Object.entries(want).every(([k, vs]) => !vs.length || ((NF.meta.get(i.id) as Meta | null)?.attrs || []).some(a => a.k === k && vs.includes(a.v)))); }
  if (NF.st === 'listed') l = l.filter(i => !!listingOf(i.id)); else if (NF.st === 'unlisted') l = l.filter(i => !listingOf(i.id)); else if (NF.st === 'mine') l = l.filter(i => i.owner === me());
  const lo = parseFloat(NF.pmin), hi = parseFloat(NF.pmax);
  if (lo >= 0 || hi >= 0) l = l.filter(i => { const o = listingOf(i.id), p = o ? priceN(o.amt) : null; return p != null && (!(lo >= 0) || p >= lo) && (!(hi >= 0) || p <= hi); });
  const pr = (i: Item) => { const o = listingOf(i.id); return o ? priceN(o.amt) ?? 1e17 : null; };
  const D = NF.sdir || -1;
  const key = (i: Item): any => {
    const o = listingOf(i.id);
    switch (NF.sort) {
      case 'name': return nameOf(i).toLowerCase();
      case 'coll': return collName(NF.items.filter((x: Item) => collKey(x) === collKey(i))).toLowerCase();
      case 'price': return o ? priceN(o.amt) ?? 1e17 : null;
      case 'tok': return o ? o.amt.cur : null;
      case 'owner': return i.owner;
      case 'roy': return i.fee;
      case 'rarity': return RAR().get(i.id)?.rank ?? 1e9;
      default: return i.serial;
    }
  };
  l.sort((a, b) => { const x = key(a), y = key(b); if (x == null && y == null) return b.serial - a.serial; if (x == null) return 1; if (y == null) return -1; return (x < y ? -1 : x > y ? 1 : 0) * D || b.serial - a.serial; });
  return l;
}
function collections() {
  const g = new Map<string, Item[]>();
  for (const i of NF.items as Item[]) (g.get(collKey(i)) || g.set(collKey(i), []).get(collKey(i))!).push(i);
  const sales: Act[] = NF.act.filter((a: Act) => a.sale);
  return [...g.entries()].map(([k, full]) => {
    const list = full.filter(vis).length ? full.filter(vis) : full;
    const owners = new Map<string, number>();
    for (const i of list) owners.set(i.owner, (owners.get(i.owner) || 0) + 1);
    const listed = list.map(i => listingOf(i.id)).filter(Boolean) as Offer[];
    const prices = listed.map(o => priceN(o.amt)).filter(x => x != null) as number[];
    const ids = new Set(list.map(i => i.id));
    const vol = sales.filter(s => ids.has(s.nft)).reduce((t, s) => t + (s.amtN || 0), 0);
    const avg = prices.length ? prices.reduce((a, b) => a + b, 0) / prices.length : null;
    const floor = prices.length ? Math.min(...prices) : null;
    const cv = full.find(isCover); return { k, cover: cv || list[0], name: collName(list), list, owners: owners.size, top: Math.max(...owners.values()) / list.length, listed: listed.length, floor, avg, vol, sales: sales.filter(s => ids.has(s.nft)).length };
  });
}
export function paint() {
  if ($('nm')) paintMarket();
  if ($('mn')) paintMine();
  if ($('ndp')) paintDetail();
}
function diagHtml() {
  const d = NF.diag;
  if (!d) return '';
  const short = d.expected != null && d.found < d.expected;
  const ok = !short && d.found > 0;
  return `<div class="card" style="margin-bottom:.8rem;border-color:${ok ? 'rgba(0,255,140,.25)' : 'rgba(255,196,0,.4)'}"><div class="row" style="justify-content:space-between;gap:.6rem;flex-wrap:wrap"><div><b>${fmt(d.found, 0)} NFT${d.found === 1 ? '' : 's'} found on this network</b> <span class="mut" style="font-size:.8rem">${d.expected != null ? `· ${fmt(d.minted, 0)} minted, ${fmt(d.burned, 0)} burned, ${fmt(d.expected, 0)} should exist` : ''}${d.fromAccounts ? ` · ${d.fromAccounts} recovered by asking accounts directly` : ''}</span>${short ? `<div class="crit" style="font-size:.82rem">${fmt(d.expected - d.found, 0)} not visible yet. The node may be behind or not keep that state; press Rescan, or point Starsky at an API node.</div>` : ''}${d.pageErr ? `<div class="mut" style="font-size:.78rem">ledger scan: ${esc(d.pageErr)}</div>` : ''}</div><button class="sm" onclick="window.nm.refresh()">Rescan everything</button></div></div>`;
}
const isCover = (i: Item) => { const m: Meta | null = NF.meta.get(i.id); return !!(m && m.cover); };
const vis = (i: Item) => !isCover(i);   // cover NFTs are the collection's picture: hidden in the marketplace, still yours in My NFTs
const visItems = (): Item[] => (NF.items as Item[]).filter(vis);
NF.view = (() => { try { return localStorage.getItem('starsky.nft.view2') || 'list'; } catch { return 'grid'; } })();
NF.page = 0;
NF.feat = '';
NF.featAt = 0;
const setView = (v: string) => { NF.view = v; try { localStorage.setItem('starsky.nft.view2', v); } catch {} };
const viewToggle = () => `<div class="seg" style="margin-left:.2rem"><button class="${NF.view === 'grid' ? 'on' : ''}" onclick="window.nm.view('grid')">▦ Grid</button><button class="${NF.view === 'list' ? 'on' : ''}" onclick="window.nm.view('list')">☰ List</button></div>`;
const imgUrl = (i: Item) => { const m: Meta | null = NF.meta.get(i.id); return m && m.image ? m.image : ''; };
const i2 = (a: string) => (a === me() ? 'you' : esc(sh(a)));

export function marketShell() {
  return `<div id="nm" class="nwpage nmpro">
    <div id="nm_stats" class="pgrid nwk" style="margin-bottom:1rem"></div>
    <div id="nm_pro"></div>
    <div id="nm_diag"></div>
    <div id="nm_hero"><div class="mut" style="padding:1rem">Reading NFTs from the ledger…</div></div>
    <div class="nmh"><h3>Trending now</h3><small class="mut">listed pieces, highest first</small></div><div id="nm_four" class="nfrail"></div>
    <div class="nmh"><h3>Top collections</h3><small class="mut">by volume and size</small></div><div id="nm_cols" class="nfrail"></div>
    <div class="nmh"><h3>Latest NFTs</h3><small class="mut">newest mints on the network</small></div><div id="nm_new" class="nfrail"></div>
    <div class="card" style="margin-top:1.4rem">
      <div class="row nmtb" style="gap:.45rem;flex-wrap:nowrap;align-items:center;overflow-x:auto;padding-bottom:.2rem">
        <div class="seg" id="nm_tabs" style="flex:none">${[['items', 'All NFTs'], ['collections', 'Collections'], ['activity', 'Sales & activity']].map(([k, l]) => `<button data-k="${k}" class="${NF.tab === k ? 'on' : ''}" onclick="window.nm.tab('${k}')">${l}</button>`).join('')}</div>
        <input id="nm_q" placeholder="Search name, collection, ID, owner" value="${esc(NF.q)}" oninput="window.nm.search(this.value)" style="flex:1 1 11rem;min-width:9rem">
        <span id="nm_flt" style="display:contents">
          <select id="nm_st" title="Status" onchange="window.nm.fl('st',this.value)" style="flex:none">${[['all', 'All items'], ['listed', 'Listed'], ['unlisted', 'Not listed'], ['mine', 'Mine'], ['fav', 'Favorites']].map(([k, t]) => `<option value="${k}" ${NF.st === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
          <input id="nm_pmin" placeholder="Min" value="${esc(NF.pmin)}" inputmode="decimal" style="width:4.2rem;flex:none" onchange="window.nm.fl('pmin',this.value)"><input id="nm_pmax" placeholder="Max" value="${esc(NF.pmax)}" inputmode="decimal" style="width:4.2rem;flex:none" onchange="window.nm.fl('pmax',this.value)">
          <select id="nm_per" title="Rows per page" onchange="window.nm.fl('per',this.value)" style="flex:none">${[25, 50, 100, 200].map(n => `<option value="${n}" ${+NF.per === n ? 'selected' : ''}>${n}/page</option>`).join('')}</select>
        </span>
        <select title="Sort" onchange="window.nm.sort(this.value)" style="flex:none">${[['new:-1', 'Newest'], ['new:1', 'Oldest'], ['price:1', 'Price ↑'], ['price:-1', 'Price ↓'], ['name:1', 'Name A–Z'], ['rarity:1', 'Rarest first']].map(([k, l]) => `<option value="${k}" ${NF.sort + ':' + NF.sdir === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <span id="nm_vt" style="flex:none">${viewToggle()}</span><input type="range" min="150" max="320" step="10" value="${NF.dens || 200}" title="Card size" style="width:80px;flex:none" oninput="window.nm.dens(this.value)">
        <button class="sm ghost" style="flex:none" title="Export the filtered list as CSV" onclick="window.nm.csv()">⇩ CSV</button><button class="sm ghost" style="flex:none" onclick="window.nm.reset()">Reset</button>
        <button class="sm ghost" style="flex:none" onclick="window.nm.refresh()">Refresh</button><button class="sm pri acc" style="flex:none" onclick="window.nm.mint()">+ Mint</button><button class="sm pri acc" style="flex:none" onclick="window.nm.redeemable()">+ Redeemable</button></div>
      <div id="nm_tr"></div><div id="nm_list" style="margin-top:.8rem"></div><div id="nm_pager" class="nmpg"></div></div></div>`;
}
export function marketMount() {
  clearInterval(NF.watch);
  NF.watch = setInterval(() => void watch(), 10000);
  clearInterval(NF.timer);
  clearInterval(NF.rot);
  NF.timer = setInterval(() => ($('nm') || $('mn') ? (document.hidden || refresh(false)) : clearInterval(NF.timer)), 60000);
  NF.rot = setInterval(() => { if (!$('nm')) return clearInterval(NF.rot); rotateFeat(); }, 60000);
  refresh(false);
}
function pickFeat(avoid = ''): Item | null {
  const pool = visItems().filter(i => i.id !== avoid);
  if (!pool.length) return null;
  const withImg = pool.filter(i => imgUrl(i));
  const p = withImg.length ? withImg : pool;
  return p[Math.floor(Math.random() * p.length)];
}
function rotateFeat() {
  const next = pickFeat(NF.feat);
  const el = $('nm_hero');
  if (!next || !el) return;
  el.classList.add('fo');
  setTimeout(() => { NF.feat = next.id; NF.featAt = Date.now(); paintHero(); el.classList.remove('fo'); }, 650);
}
function paintHero() {
  const items = visItems();
  let feat = items.find(i => i.id === NF.feat);
  if (!feat) { feat = pickFeat() || undefined; if (feat) { NF.feat = feat.id; NF.featAt = Date.now(); } }
  if (!feat) {
    setHtml('nm_hero', `<div class="card" style="text-align:center;padding:2.4rem"><b style="font-size:1.3rem">No NFTs on this network yet</b><p class="mut">Mint the first one from the studio.</p><button class="pri acc" onclick="window.nm.mint()">+ Mint</button></div>`);
    return;
  }
  const fo = listingOf(feat.id), fm: Meta | null = NF.meta.get(feat.id), u = imgUrl(feat), col = items.filter(x => collKey(x) === collKey(feat!));
  const left = Math.max(1, 60 - Math.floor((Date.now() - NF.featAt) / 1000));
  setHtml('nm_hero', `<div class="nfhero2" onclick="window.nm.open('${feat.id}')">${u ? `<div class="nfh_bg" style="background-image:url('${esc(u)}')"></div>` : ''}<div class="nfh_in"><div class="nfh_img">${img(feat, 'big')}<button class="nfh_fs" title="Full screen" onclick="event.stopPropagation();window.nm.full('${feat.id}')">⛶</button></div>
    <div class="nfh_t"><div class="row" style="gap:.5rem"><span class="chip">FEATURED</span>${fo ? '<span class="chip" style="background:rgba(0,255,140,.2);color:#00ff8c">FOR SALE</span>' : ''}</div><h2>${esc(nameOf(feat))}</h2>
      <div class="mut">${esc(collName(col))} · ${col.length} item${col.length === 1 ? '' : 's'} · by <span class="mono">${esc(sh(feat.issuer))}</span></div>
      <p class="mut nfh_d">${esc((fm && fm.desc) || 'Native XLS-20 NFT on ' + nat() + '.')}</p>
      <div class="row" style="gap:1.8rem;flex-wrap:wrap;margin:.6rem 0"><div><div class="k">${fo ? 'Price' : 'Status'}</div><div class="nfh_pr">${fo ? `${esc(fmt(fo.amt.v))} <span>${esc(fo.amt.cur)}</span>` : 'Not listed'}</div><small class="mut">${fo ? usdTxt(priceN(fo.amt)) : ''}</small></div><div><div class="k">Owner</div><div class="mono">${i2(feat.owner)}</div></div><div><div class="k">Royalty</div><div>${(feat.fee / 1000).toFixed(1)}%</div></div><div><div class="k">Serial</div><div>#${feat.serial}</div></div></div>
      <div class="row" style="gap:.6rem">${fo && fo.owner !== me() ? `<button class="pri acc" onclick="event.stopPropagation();window.nm.buy('${fo.id}',this)">Buy now</button>` : ''}<button onclick="event.stopPropagation();window.nm.open('${feat.id}')">View details</button><button class="ghost" onclick="event.stopPropagation();window.nm.nextFeat()">Next ›</button></div>
      <div class="nfh_prog"><i style="animation-duration:${left}s"></i></div></div></div></div>`);
}
const colCard = (c: any) => `<div class="nfcol" onclick="window.nm.coll('${esc(c.k)}')"><div class="nfcol_i">${img(c.cover)}</div><div class="nfb"><b>${esc(c.name)}</b><small class="mut">${c.list.length} items · ${c.owners} owners</small><small>${c.floor != null ? 'Floor <b>' + esc(fmt(c.floor)) + '</b> ' + nat() : '<span class="mut">none listed</span>'}</small></div></div>`;
function paintMarket() {
  loadHeld();
  const dg = $('nm_diag');
  if (dg) dg.innerHTML = diagHtml();
  const items = visItems();
  const cols = collections();
  const listings = (NF.offers as Offer[]).filter(o => o.sell && !o.dest && live(o) && items.some(i => i.id === o.nft));
  const day = NF.act.filter((a: Act) => a.sale && Date.now() - a.ms < 86400e3);
  const vol = day.reduce((t: number, a: Act) => t + (a.amtN || 0), 0);
  const floors = listings.map(o => priceN(o.amt)).filter(x => x != null) as number[];
  setHtml('nm_stats', [
    ['Items', fmt(items.length, 0), `${new Set(items.map(i => i.owner)).size} owners`],
    ['Collections', fmt(cols.length, 0), ''],
    ['Listed', fmt(listings.length, 0), items.length ? ((listings.length / items.length) * 100).toFixed(1) + '% of items' : ''],
    ['Lowest price', floors.length ? fmt(Math.min(...floors)) + ' ' + nat() : '–', floors.length ? usdTxt(Math.min(...floors)) : ''],
    ['Sales 24h', fmt(day.length, 0), 'from the last ' + (NF.act.length ? '120' : '–') + ' ledgers'],
    ['Volume 24h', vol ? fmt(vol) + ' ' + nat() : '–', vol ? usdTxt(vol) : ''],
  ].map(([k, v, s]) => `<div class="tile kvt"><div class="k">${k}</div><div class="big2">${v}</div><div class="mut" style="font-size:.78rem">${s}</div></div>`).join(''));
  paintHero();
  if (!items.length) { setHtml('nm_four', ''); setHtml('nm_cols', ''); setHtml('nm_new', ''); setHtml('nm_list', ''); setHtml('nm_pager', ''); return; }
  const ranked = items.slice().sort((a, b) => { const x = listingOf(a.id), y = listingOf(b.id); return (y ? priceN(y.amt) ?? 0 : -1) - (x ? priceN(x.amt) ?? 0 : -1) || b.serial - a.serial; });
  setHtml('nm_four', ranked.filter(i => i.id !== NF.feat).slice(0, 32).map(card).join(''));
  setHtml('nm_cols', cols.slice().sort((a, b) => (b.vol - a.vol) || b.list.length - a.list.length).slice(0, 32).map(colCard).join('') || '<div class="mut">No collections yet.</div>');
  setHtml('nm_new', items.slice().sort(newestFirst).slice(0, 100).map(card).join(''));
  document.querySelectorAll('#nm_tabs button').forEach(b => b.classList.toggle('on', (b as HTMLElement).dataset.k === NF.tab));
  const vt = $('nm_vt'); if (vt) vt.innerHTML = viewToggle();
  const fl = $('nm_flt'); if (fl) fl.style.display = NF.tab === 'items' ? 'contents' : 'none';
  let pager = '';
  if (NF.tab === 'items') {
    const l = filtered();
    const per = +NF.per || 50, pages = Math.max(1, Math.ceil(l.length / per));
    if (NF.page >= pages) NF.page = pages - 1;
    const slice = l.slice(NF.page * per, NF.page * per + per);
    const body = NF.view === 'grid'
      ? `<div class="nf5 nfgrid">${slice.map(card).join('') || '<div class="mut" style="padding:1rem">No NFTs match.</div>'}</div>`
      : `<div style="overflow:auto"><table class="dxt nmtab"><colgroup><col style="width:3.6rem"><col style="width:20%"><col style="width:17%"><col style="width:15%"><col style="width:8%"><col style="width:14%"><col style="width:8%"><col style="width:8%"><col style="width:6rem"></colgroup><thead><tr><th></th>${[['name', 'Name', ''], ['coll', 'Collection', ''], ['price', 'Price', 'r'], ['tok', 'Token', ''], ['owner', 'Owner', ''], ['roy', 'Royalty', 'r'], ['new', 'Serial / latest', 'r']].map(([k, l, c]) => `<th class="${c} srt" style="cursor:pointer;user-select:none" title="Double-click to sort" ondblclick="window.nm.hs('${k}')">${l}${NF.sort === k ? (NF.sdir < 0 ? ' ▼' : ' ▲') : ''}</th>`).join('')}<th></th></tr></thead><tbody>${slice.map(i => { const o = listingOf(i.id), mine = i.owner === me(); return `<tr class="clk" onclick="window.nm.open('${i.id}')"><td style="width:3.4rem">${img(i, 'sm')}</td><td><b>${esc(nameOf(i))}</b></td><td class="mut">${esc(collName(items.filter(x => collKey(x) === collKey(i))))}</td><td class="r">${o ? `<b>${esc(fmt(o.amt.v))}</b> <small class="mut">${usdTxt(priceN(o.amt))}</small>` : '<span class="mut">not listed</span>'}</td><td>${o ? `<span class="chip">${esc(o.amt.cur)}</span>` : '–'}</td><td class="mono">${i2(i.owner)}</td><td class="r">${(i.fee / 1000).toFixed(1)}%</td><td class="r mono">${i.serial}</td><td class="r">${o && !mine ? `<button class="sm pri acc" onclick="event.stopPropagation();window.nm.buy('${o.id}',this)">Buy</button>` : mine ? '<span class="chip">yours</span>' : ''}</td></tr>`; }).join('') || '<tr><td colspan="9" class="mut" style="padding:1rem">No NFTs match.</td></tr>'}</tbody></table></div>`;
    setHtml('nm_list', (NF.coll ? `<div style="margin-bottom:.5rem"><button class="sm ghost" onclick="window.nm.coll('')">× Clear collection filter</button></div>` : '') + body);
    const win = (p: number) => { const a = new Set([0, pages - 1, p - 2, p - 1, p, p + 1, p + 2].filter(x => x >= 0 && x < pages)); const s = [...a].sort((x, y) => x - y); let out = '', prev = -1; for (const x of s) { if (prev >= 0 && x - prev > 1) out += '<span class="mut">…</span>'; out += `<button class="sm ${x === p ? 'pri acc' : 'ghost'}" onclick="window.nm.pg(${x})">${x + 1}</button>`; prev = x; } return out; };
    pager = l.length > per ? `<span class="mut">${NF.page * per + 1}–${Math.min(l.length, NF.page * per + per)} of ${fmt(l.length, 0)}</span><button class="sm ghost" ${NF.page === 0 ? 'disabled' : ''} onclick="window.nm.pg(${NF.page - 1})">‹ Prev</button>${win(NF.page)}<button class="sm ghost" ${NF.page >= pages - 1 ? 'disabled' : ''} onclick="window.nm.pg(${NF.page + 1})">Next ›</button>` : `<span class="mut">${fmt(l.length, 0)} NFT${l.length === 1 ? '' : 's'}</span>`;
  } else if (NF.tab === 'collections') {
    const q = NF.q.trim().toLowerCase();
    const ck: any = { name: (c: any) => c.name.toLowerCase(), items: (c: any) => c.list.length, owners: (c: any) => c.owners, listed: (c: any) => c.listed, floor: (c: any) => c.floor ?? 1e18, avg: (c: any) => c.avg ?? 1e18, top: (c: any) => c.top, sales: (c: any) => c.sales, vol: (c: any) => c.vol };
    const kf = ck[NF.csort] || ck.vol, cd = NF.cdir || -1;
    const l = cols.filter(c => !q || c.name.toLowerCase().includes(q)).sort((a, b) => { const x = kf(a), y = kf(b); return (x < y ? -1 : x > y ? 1 : 0) * cd || (b.vol - a.vol) || b.list.length - a.list.length; });
    setHtml('nm_list', NF.view === 'grid' ? `<div class="nf6 nfgrid">${l.map(colCard).join('')}</div>` : `<div style="overflow:auto"><table class="dxt nmtab"><colgroup><col style="width:3.6rem"><col style="width:24%"><col span="8"></colgroup><thead><tr><th></th>${[['name', 'Collection', ''], ['items', 'Items', 'r'], ['owners', 'Owners', 'r'], ['listed', 'Listed', 'r'], ['floor', 'Floor', 'r'], ['avg', 'Avg listed', 'r'], ['top', 'Top holder', 'r'], ['sales', 'Sales', 'r'], ['vol', 'Volume', 'r']].map(([k, t, c]) => `<th class="${c}" style="cursor:pointer;user-select:none" title="Double-click to sort" ondblclick="window.nm.cs('${k}')">${t}${NF.csort === k ? (NF.cdir < 0 ? ' ▼' : ' ▲') : ''}</th>`).join('')}</tr></thead><tbody>${l.map(c => `<tr class="clk" onclick="window.nm.coll('${esc(c.k)}')"><td style="width:3.4rem">${img(c.cover, 'sm')}</td><td><b>${esc(c.name)}</b><br><small class="mut mono">${esc(sh(c.list[0].issuer))}</small></td><td class="r">${c.list.length}</td><td class="r">${c.owners}</td><td class="r">${c.listed}</td><td class="r">${c.floor != null ? fmt(c.floor) + ' ' + nat() : '–'}</td><td class="r">${c.avg != null ? fmt(c.avg) : '–'}</td><td class="r">${(c.top * 100).toFixed(0)}%</td><td class="r">${c.sales}</td><td class="r">${c.vol ? fmt(c.vol) + ' ' + nat() : '–'}</td></tr>`).join('')}</tbody></table></div>`);
    pager = `<span class="mut">${l.length} collection${l.length === 1 ? '' : 's'}</span>`;
  } else {
    setHtml('nm_list', `<div style="overflow:auto">${actTable(NF.act.slice(0, 200))}</div>`);
  }
  setHtml('nm_pager', pager);
  proEnhance();
}

/* ------------------------------ NFT detail: full page ------------------------------ */
NF.cur = '';
NF.nh = new Map();
async function nftHist(id: string) {
  const it = (NF.items as Item[]).find(x => x.id === id);
  if (!it) return;
  const accs = [...new Set([it.owner, it.issuer, ...(NF.offers as Offer[]).filter(o => o.nft === id).map(o => o.owner)])].slice(0, 6);
  const out: Act[] = [];
  const seen = new Set<string>();
  for (const a of accs) {
    const r: any = await tryReq('account_tx', { account: a, limit: 300, ledger_index_min: -1, ledger_index_max: -1 }, 6000);
    for (const t of (r && r.transactions) || []) {
      const x = t.tx_json || t.tx || {};
      const hash = t.hash || x.hash || '';
      if (seen.has(hash) || !/^NFToken/.test(x.TransactionType || '')) continue;
      const act = toAct({ ...t, hash, tx: x, meta: t.meta }, Number(x.ledger_index || t.ledger_index || 0), x.date != null ? rippleToMs(x.date) : Date.now());
      const isMint = x.TransactionType === 'NFTokenMint' && x.Account === it.issuer && hexToStr(x.URI || '') === it.uri;
      if (!act) continue;
      if (act.nft === id || (isMint && Number(x.NFTokenTaxon) === it.taxon)) { seen.add(hash); out.push(isMint ? { ...act, nft: id } : act); }
    }
  }
  NF.nh.set(id, out.sort((a, b) => b.ms - a.ms));
  if ($('ndp') && NF.cur === id) paintDetail();
}
function detail(id: string) {
  const i = (NF.items as Item[]).find(x => x.id === id);
  if (!i) return;
  if (!$('ndp')) NF.prev = $('ncp') ? { t: 'coll', v: CP.key } : $('mn') ? { t: 'tab', v: 'nfts' } : { t: 'tab', v: 'nftmarket' };
  NF.cur = id;
  if (!$('ndp')) swapRoot('', 'ndp');
  window.scrollTo?.({ top: 0 });
  paintDetail();
  nftHist(id).catch(() => {});
}
function paintDetail() {
  const r = $('ndp');
  const i = (NF.items as Item[]).find(x => x.id === NF.cur);
  if (!r || !i) return;
  const m: Meta = NF.meta.get(i.id) || { name: '', desc: '', image: '', attrs: [], coll: '', mime: '' };
  const offers = (NF.offers as Offer[]).filter(o => o.nft === i.id && live(o));
  const mine = i.owner === me();
  const lst = listingOf(i.id);
  const colItems = (NF.items as Item[]).filter(x => collKey(x) === collKey(i));
  const more = colItems.filter(x => x.id !== i.id && vis(x)).slice(0, 5);
  const hist: Act[] = (NF.nh.get(i.id) || NF.act.filter((a: Act) => a.nft === i.id)) as Act[];
  const u = m.image;
  const rows = offers.map(o => `<tr><td><span class="chip ${o.sell ? '' : 'b'}">${o.sell ? 'Listing' : 'Offer'}</span></td><td class="r"><b>${esc(fmt(o.amt.v))}</b> ${esc(o.amt.cur)} <small class="mut">${usdTxt(priceN(o.amt))}</small></td><td class="mono mut">${esc(o.owner === me() ? 'you' : sh(o.owner))}</td><td class="mut">${o.exp ? 'expires ' + new Date(rippleToMs(o.exp)).toLocaleDateString() : 'no expiry'}${o.dest ? ' · private' : ''}</td><td class="r">${o.owner === me() ? `<button class="sm" onclick="window.nm.cancel('${o.id}',this)">Cancel</button>` : o.sell && (!o.dest || o.dest === me()) ? `<button class="sm pri acc" onclick="window.nm.buy('${o.id}',this)">Buy</button>` : mine && !o.sell ? `<button class="sm pri acc" onclick="window.nm.accept('${o.id}',false,this)">Accept</button>` : ''}</td></tr>`).join('');
  const evLbl = (a: Act) => a.sale ? 'Sale' : a.type === 'NFTokenMint' ? 'Minted' : a.type.replace('NFToken', '').replace('CreateOffer', 'Listing / offer').replace('CancelOffer', 'Cancelled').replace('AcceptOffer', 'Accepted').replace('Burn', 'Burned');
  r.innerHTML = `<div class="row" style="margin-bottom:.8rem;gap:.5rem"><button class="ghost" onclick="window.nm.dback()">← Back</button><span class="mut">${esc(collName(colItems))}</span><span style="flex:1"></span><button class="sm ghost" onclick="window.nm.refresh()">Refresh</button></div>
  <div class="ndp"><div class="ndp_l"><div class="ndp_img" onclick="window.nm.full('${i.id}')">${img(i, 'big')}<button class="nfh_fs" title="Full screen">⛶</button></div>${u ? `<div class="row" style="gap:.4rem;margin-top:.5rem"><button class="sm" onclick="window.nm.full('${i.id}')">Full screen</button><a class="sm btnlike" href="${esc(u)}" target="_blank" rel="noopener">Open original</a></div>` : ''}</div>
  <div class="ndp_r"><div class="row" style="gap:.5rem"><a class="chip" href="#" onclick="window.nm.coll('${esc(collKey(i))}');return false">${esc(collName(colItems))}</a>${isCover(i) ? '<span class="chip">COVER</span>' : ''}${lst ? '<span class="chip" style="background:rgba(0,255,140,.2);color:#00ff8c">FOR SALE</span>' : ''}</div>
    <h1 style="margin:.3rem 0">${esc(nameOf(i))}</h1><div class="mut">Owned by <b class="mono">${mine ? 'you' : esc(sh(i.owner))}</b> · created by <span class="mono">${esc(sh(i.issuer))}</span></div>
    <div class="card ndp_buy"><div class="k">${lst ? 'Current price' : 'Not listed'}</div><div class="nfh_pr">${lst ? `${esc(fmt(lst.amt.v))} <span>${esc(lst.amt.cur)}</span>` : '–'}</div><small class="mut">${lst ? usdTxt(priceN(lst.amt)) : ''}</small>
      <div class="row" style="margin-top:.7rem;gap:.5rem;flex-wrap:wrap">${mine ? `<button class="pri acc" onclick="window.nm.list('${i.id}')">${lst ? 'Change listing' : 'List for sale'}</button><button onclick="window.nm.send('${i.id}')">Send</button><button class="ghost" onclick="window.nm.burn('${i.id}',this)">Burn</button>` : `${lst && (!lst.dest || lst.dest === me()) ? `<button class="pri acc" onclick="window.nm.buy('${lst.id}',this)">Buy now</button>` : ''}<button onclick="window.nm.offer('${i.id}')">Make an offer</button>`}</div></div>
    ${m.desc ? `<p class="mut" style="margin:.8rem 0">${esc(m.desc)}</p>` : ''}
    ${(() => { const g = giftOf(m.attrs); if (!g) return ''; setTimeout(() => { const tick = async () => { const e = document.getElementById('nd_gift'); if (!e) return; try { NF.px = await M.snapshot(); } catch {} const e2 = document.getElementById('nd_gift'); if (e2) e2.textContent = giftTxt(g.tok, g.n); setTimeout(tick, 15000); }; void tick(); }, 0); return `<div class="card" style="margin:.6rem 0;border-color:#34f5a4"><div class="k">Value inside · live</div><div class="nfh_pr">${esc(fmt(g.n))} <span>${esc(g.tok)}</span></div><b id="nd_gift" style="font-size:1.15rem;color:#34f5a4">${esc(giftTxt(g.tok, g.n))}</b><small class="mut" style="display:block">Priced from the live pool, updates every 15 s</small></div>`; })()}
    ${m.attrs.length ? `<div class="nwh" style="font-size:1rem">Traits</div><div class="row" style="gap:.4rem;flex-wrap:wrap">${m.attrs.map(a => `<div class="trait"><small>${esc(a.k)}</small><b>${esc(a.v)}</b></div>`).join('')}</div>` : ''}
    <div class="nwh" style="font-size:1rem">Details</div><div class="kvl"><div><span>Royalty</span><b>${(i.fee / 1000).toFixed(1)}%</b></div><div><span>Transferable</span><b>${i.flags & TF_TRANSFER ? 'yes' : 'no'}</b></div><div><span>Burnable</span><b>${i.flags & TF_BURN ? 'yes' : 'no'}</b></div><div><span>Serial · taxon</span><b>${i.serial} · ${i.taxon}</b></div><div style="grid-column:1/-1"><span>Token ID</span><b class="mono" style="font-size:.72rem;word-break:break-all">${esc(i.id)}</b></div>${i.uri ? `<div style="grid-column:1/-1"><span>Metadata URI</span><b class="mono" style="font-size:.72rem;word-break:break-all">${esc(i.uri)}</b></div>` : ''}</div></div></div>
  ${nftAnalytics(i, m, colItems, hist, lst || undefined)}
  <div class="nwh">Listings and offers</div><div class="card">${rows ? `<table class="dxt"><tbody>${rows}</tbody></table>` : '<div class="mut">No listings or offers.</div>'}</div>
  <div class="nwh">Activity <small class="mut">mints, listings, offers, sales, transfers and burns of this NFT</small></div><div class="card nwscroll" style="max-height:24rem">${hist.length ? `<table class="dxt"><thead><tr><th>Event</th><th class="r">Price</th><th>From</th><th>To</th><th class="r">Time</th><th>Tx</th></tr></thead><tbody>${hist.map(a => `<tr><td><span class="chip ${a.sale ? '' : 'b'}">${esc(evLbl(a))}</span></td><td class="r">${esc(a.amt || '–')}</td><td class="mono">${a.from ? i2(a.from) : '–'}</td><td class="mono">${a.to ? i2(a.to) : '–'}</td><td class="r mut">${a.ms ? ago(Date.now() - a.ms) : '–'}</td><td><a class="mut" href="#" onclick="window.inspectTx&&window.inspectTx('${esc(a.hash)}');return false">${esc(short(a.hash, 6, 4))}</a></td></tr>`).join('')}</tbody></table>` : `<div class="mut">${NF.nh.has(i.id) ? 'No recorded activity yet.' : 'Reading this NFT’s history from the ledger…'}</div>`}</div>
  ${more.length ? `<div class="nwh">More from this collection</div><div class="nf5">${more.map(card).join('')}</div>` : ''}`;
}
function fullscreen(id: string) {
  const i = (NF.items as Item[]).find(x => x.id === id);
  if (!i) return;
  const m: Meta | null = NF.meta.get(id);
  const u = m && m.image;
  if (!u) return ctx.toast('This NFT has no image to show.', true);
  const isV = /^video\//.test((m && m.mime) || '');
  const d = document.createElement('div');
  d.id = 'nf_full';
  d.innerHTML = `<div class="nff_top"><b>${esc(nameOf(i))}</b><span style="flex:1"></span><button class="sm" id="nff_z">Zoom</button><button class="sm" id="nff_x">✕ Close</button></div>${isV ? `<video src="${esc(u)}" controls autoplay loop></video>` : `<img src="${esc(u)}" alt="">`}`;
  document.body.appendChild(d);
  const close = () => { document.removeEventListener('keydown', key); if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}); d.remove(); };
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', key);
  d.querySelector('#nff_x')!.addEventListener('click', close);
  const im = d.querySelector('img');
  d.querySelector('#nff_z')!.addEventListener('click', () => im && im.classList.toggle('z'));
  im && im.addEventListener('click', () => im.classList.toggle('z'));
  d.addEventListener('click', e => { if (e.target === d) close(); });
  try { d.requestFullscreen?.().catch(() => {}); } catch {}
}

function actTable(rows: Act[]) {
  return `<table class="dxt"><thead><tr><th>Event</th><th>NFT</th><th class="r">Price</th><th>From</th><th>To</th><th>Result</th><th class="r">Ledger</th><th class="r">Time</th></tr></thead><tbody>${
    rows.map(a => { const it = (NF.items as Item[]).find(i => i.id === a.nft); const lbl = a.sale ? 'Sale' : a.type.replace('NFToken', '').replace('CreateOffer', 'Offer / listing').replace('CancelOffer', 'Cancel offer').replace('AcceptOffer', 'Accept'); return `<tr><td><span class="chip ${a.sale ? '' : 'b'}">${esc(lbl)}</span></td><td>${it ? `<a href="#" class="who" onclick="window.nm.open('${it.id}');return false">${esc(nameOf(it))}</a>` : `<span class="mono mut">${esc(short(a.nft, 6, 4)) || '–'}</span>`}</td><td class="r">${esc(a.amt)}</td><td class="mono mut">${esc(sh(a.from || ''))}</td><td class="mono mut">${a.to ? esc(sh(a.to)) : ''}</td><td><span class="chip ${a.ok ? '' : 'bad'}">${a.ok ? 'ok' : 'failed'}</span></td><td class="r mut">${a.seq || ''}</td><td class="r mut">${a.ms ? ago(Date.now() - a.ms) : ''}</td></tr>`; }).join('') || '<tr><td colspan="8" class="mut" style="padding:1rem">No NFT activity in the recent ledgers.</td></tr>'
  }</tbody></table>`;
}

/* ------------------------------ My NFTs ------------------------------ */
export function myShell() {
  return `<div id="mn" class="nwpage">
    <div class="card" style="margin-bottom:1rem"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:.6rem"><div><div class="k" style="margin:0">My NFTs</div><div class="mut" style="font-size:.82rem;margin-top:.3rem">Everything you own, list, offer and claim, with full history.</div></div>
      <div class="row" style="gap:.5rem"><button class="pri acc" onclick="window.nm.mint()">+ Mint NFT / collection</button><button class="pri acc" onclick="window.nm.redeemable()">+ Redeemable NFT</button><button onclick="window.goTab('nftmarket')">Open marketplace</button><button class="ghost" onclick="window.nm.refresh()">Refresh</button></div></div></div>
    <div id="mn_stats" class="pgrid nwk"></div>
    <div class="nwh">Claims &amp; offers for you</div><div class="card nwscroll" id="mn_claims" style="max-height:20rem"></div>
    <div class="nwh">Owned</div><div id="mn_bulk"></div><div id="mn_owned" class="nf4 many"></div>
    <div class="nwh">Your listings and offers</div><div class="card nwscroll" id="mn_offers" style="max-height:20rem"></div>
    <div class="nwh">History</div><div class="card nwscroll" id="mn_hist" style="max-height:26rem"></div></div>`;
}
let rdmOpened = false;
function paintMine() {
  loadHeld();
  if (!rdmOpened && /#rdm=/.test(location.hash)) { rdmOpened = true; setTimeout(() => (window as any).nm.redeemable(), 300); }
  const acc = me();
  const mine: Item[] = NF.items.filter((i: Item) => i.owner === acc);
  const myOffers: Offer[] = NF.offers.filter((o: Offer) => o.owner === acc);
  const mineIds = new Set(mine.map(i => i.id));
  const claims: Offer[] = NF.offers.filter((o: Offer) => live(o) && ((o.sell && o.dest === acc && o.owner !== acc) || (!o.sell && mineIds.has(o.nft) && o.owner !== acc)));
  setHtml(
    'mn_stats',
    [
      ['Owned', fmt(mine.length, 0), `${new Set(mine.map(i => collKey(i))).size} collections`],
      ['Listed by you', fmt(myOffers.filter(o => o.sell).length, 0), ''],
      ['Offers you made', fmt(myOffers.filter(o => !o.sell).length, 0), ''],
      ['To claim', fmt(claims.length, 0), 'offers and transfers for you'],
      ['Minted by you', fmt((NF.items as Item[]).filter(i => i.issuer === acc).length, 0), 'across the network'],
    ]
      .map(([k, v, s]) => `<div class="tile kvt"><div class="k">${k}</div><div class="big2">${v}</div><div class="mut" style="font-size:.78rem">${s}</div></div>`)
      .join('')
  );
  const item = (id: string) => (NF.items as Item[]).find(i => i.id === id);
  setHtml(
    'mn_claims',
    claims.length
      ? `<table class="dxt"><thead><tr><th>Type</th><th>NFT</th><th class="r">Amount</th><th>From</th><th></th></tr></thead><tbody>${claims.map(o => { const it = item(o.nft); return `<tr><td><span class="chip ${o.sell ? '' : 'b'}">${o.sell ? (o.amt.v === 0 ? 'Transfer to you' : 'Sale offer for you') : 'Buy offer on yours'}</span></td><td>${it ? `<a class="who" href="#" onclick="window.nm.open('${it.id}');return false">${esc(nameOf(it))}</a>` : esc(short(o.nft, 6, 4))}</td><td class="r">${esc(priceTxt(o.amt))}</td><td class="mono mut">${esc(sh(o.owner))}</td><td class="r"><button class="sm pri acc" onclick="window.nm.accept('${o.id}',${o.sell},this)">${o.sell ? (o.amt.v === 0 ? 'Claim' : 'Buy') : 'Accept offer'}</button></td></tr>`; }).join('')}</tbody></table>`
      : '<div class="mut" style="padding:.8rem">Nothing waiting for you.</div>'
  );
  setHtml('mn_owned', mine.length ? mine.map(i => { const o = listingOf(i.id); const mo = myOffers.find(x => x.sell && x.nft === i.id); return `<div class="nfcard" onclick="window.nm.${NF.selMode ? 'pick' : 'open'}('${i.id}')" style="${NF.sel && NF.sel.has(i.id) ? 'outline:2px solid #00ff8c;outline-offset:2px;' : ''}">${img(i)}<div class="nfb"><b>${esc(nameOf(i))}</b><small class="mut">${esc(collName(NF.items.filter((x: Item) => collKey(x) === collKey(i))))}</small><div class="nfp">${priceCell(mo || o)}</div><div class="row" style="gap:.3rem;margin-top:.4rem" onclick="event.stopPropagation()">${mo ? `<button class="sm" onclick="window.nm.cancel('${mo.id}',this)">Unlist</button>` : `<button class="sm pri" onclick="window.nm.list('${i.id}')">List</button>`}<button class="sm" onclick="window.nm.send('${i.id}')">Send</button></div></div></div>`; }).join('') : `<div class="card mut" style="grid-column:1/-1;padding:1rem">${NF.loadedAt || NF.mineAt ? 'You do not own any NFTs yet. Mint one, or buy from the marketplace.' : 'Reading your NFTs…'}</div>`);
  setHtml(
    'mn_offers',
    myOffers.length
      ? `<table class="dxt"><thead><tr><th>Type</th><th>NFT</th><th class="r">Amount</th><th>For</th><th>Expires</th><th></th></tr></thead><tbody>${myOffers.map(o => { const it = item(o.nft); return `<tr><td><span class="chip ${o.sell ? '' : 'b'}">${o.sell ? 'Listing' : 'Your offer'}</span></td><td>${it ? esc(nameOf(it)) : esc(short(o.nft, 6, 4))}</td><td class="r">${esc(priceTxt(o.amt))}</td><td class="mono mut">${o.dest ? esc(sh(o.dest)) : 'anyone'}</td><td class="mut">${o.exp ? new Date(rippleToMs(o.exp)).toLocaleString() : 'never'}</td><td class="r"><button class="sm" onclick="window.nm.cancel('${o.id}',this)">Cancel</button></td></tr>`; }).join('')}</tbody></table>`
      : '<div class="mut" style="padding:.8rem">No open listings or offers.</div>'
  );
  setHtml('mn_hist', actTable(NF.hist.slice(0, 250)));
  const sel: Set<string> = NF.sel || (NF.sel = new Set()); for (const id of [...sel]) if (!mineIds.has(id)) sel.delete(id);
  setHtml('mn_bulk', mine.length < 1 ? '' : NF.selMode
    ? `<div class="card row" style="gap:.5rem;flex-wrap:wrap;align-items:center;margin-bottom:.6rem"><b>${sel.size} selected</b><button class="sm" onclick="window.nm.pickAll()">Select all ${mine.length}</button><button class="sm ghost" onclick="window.nm.pickNone()">Clear</button><span class="grow"></span><button class="sm pri" ${sel.size ? '' : 'disabled'} onclick="window.nm.bulk('list')">List selected</button><button class="sm" ${sel.size ? '' : 'disabled'} onclick="window.nm.bulk('send')">Send selected</button><button class="sm dng" ${sel.size ? '' : 'disabled'} onclick="window.nm.bulk('burn')">Burn selected</button><button class="sm ghost" onclick="window.nm.selMode(false)">Done</button></div>`
    : `<div class="row" style="justify-content:flex-end;gap:.4rem;margin-bottom:.4rem"><button class="sm dng" onclick="window.nm.burnPick()">Burn a collection</button><button class="sm" onclick="window.nm.selMode(true)">Select several</button></div>`);
}

/* ------------------------------ detail + actions ------------------------------ */
async function tx(t: any, btn?: HTMLButtonElement | null, ok = 'Done') {
  if (btn) btn.disabled = true;
  try {
    const r = await ctx.submit({ ...t, Account: me() });
    if (!r.ok) {
      ctx.toast('Rejected: ' + (r.msg || 'failed'), true);
      if (btn) btn.disabled = false;
      return false;
    }
    ctx.toast('✓ ' + ok);
    ctx.closeModal();
    NF.loadedAt = 0;
    NF.histAt = 0;
    await refresh(true);
    return true;
  } catch (e: any) {
    ctx.toast(String(e?.message || e), true);
    if (btn) btn.disabled = false;
    return false;
  }
}
let heldAt = 0;
function loadHeld() { const me = ctx.account(); if (!me || Date.now() - heldAt < 60000) return; heldAt = Date.now(); void ctx.req('account_lines', { account: me, limit: 400 }).then((r: any) => { NF.held = (r.lines || []).map((l: any) => l.currency + '|' + l.account); }).catch(() => { heldAt = 0; }); }
const tokOpts = () => {
  const o: { k: string; l: string }[] = [{ k: 'native', l: nat() }];
  const seen = new Set(['native']);
  const px: M.Snap | null = NF.px;
  const add = (k: string) => { if (!k || seen.has(k)) return; seen.add(k); o.push({ k, l: hexName(k.split('|')[0]) }); };
  if (px) { if (px.usdKey) add(px.usdKey); for (const k of px.px.keys()) add(k); }
  for (const k of (NF.held || []) as string[]) add(k);   // any token the wallet holds can be a price
  return o;
};
const tokSelect = (id: string, sel = 'native') => `<select id="${id}">${tokOpts().map(t => `<option value="${esc(t.k)}" ${t.k === sel ? 'selected' : ''}>${esc(t.l)}</option>`).join('')}</select>`;
const priceInput = (id: string) => `<div class="row" style="gap:.5rem"><input id="${id}" class="grow" placeholder="Price" inputmode="decimal">${tokSelect(id + '_c')}</div>`;
const readAmt = (id: string, allowZero = false) => {
  const v = parseFloat(($(id) as HTMLInputElement).value);
  const c = ($(id + '_c') as HTMLSelectElement).value;
  if (!(v > 0) && !(allowZero && v === 0)) throw new Error('Enter a price.');
  if (c === 'native') return String(Math.round(v * 1e6));
  const a = c.split('|');
  return { currency: a[0], issuer: a[1], value: String(v) };
};
const expiry = (id: string) => {
  const d = parseFloat((($(id) as HTMLInputElement) || { value: '' }).value);
  return d > 0 ? { Expiration: rnow() + Math.round(d * 86400) } : {};
};
/* ------------------------------ mint studio (full page) + collection page ------------------------------ */
const stem = (n: string) => n.replace(/\.[^.]+$/, '');
const natCmp = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
const ST: any = { items: [], cover: null, coverUrl: '', coll: '', cdesc: '', pat: '{coll} {n}', dpat: '', start: 1, pad: 0, roy: 5, taxon: '', tr: true, bu: true, price: '', ptok: 'native', sale: true, rd: false, rdAmt: '', rtok: 'native', rdOne: false, rdBatch: '', busy: false, stop: false, log: '', prog: 0, from: 'nfts' };
const fillPat = (p: string, n: number, f: string, total: number) =>
  p.replace(/\{coll\}/g, ST.coll || 'NFT').replace(/\{n\}/g, ST.pad > 0 ? String(n).padStart(ST.pad, '0') : String(n)).replace(/\{file\}/g, f).replace(/\{total\}/g, String(total));
const swapRoot = (html: string, id: string) => {
  const root = $('nm') || $('mn') || $('nms') || $('ncp') || $('ndp');
  if (!root) return null;
  const d = document.createElement('div');
  d.id = id;
  d.className = 'nwpage';
  d.innerHTML = html;
  root.replaceWith(d);
  return d;
};
function nameFor(i: number) {
  return fillPat(ST.pat || '{coll} {n}', (+ST.start || 1) + i, stem(ST.items[i].f.name), ST.items.length);
}
function applyNames(force: boolean) {
  ST.items.forEach((it: any, i: number) => {
    if (force || !it.ed) it.name = nameFor(i);
    if (ST.dpat && (force || !it.dd)) it.desc = fillPat(ST.dpat, (+ST.start || 1) + i, stem(it.f.name), ST.items.length);
    const e = $('ni_' + i) as HTMLInputElement | null;
    if (e) e.value = it.name;
    const d = $('nd_' + i) as HTMLInputElement | null;
    if (d) d.value = it.desc;
  });
  const pv = $('ns_prev');
  if (pv && ST.items.length) pv.textContent = `${ST.items[0].name} … ${ST.items[ST.items.length - 1].name}`;
}
async function fileOk(f: File): Promise<string> {
  if (f.size > MAXFILE) return `${f.name}: over 5 MB`;
  if (!TYPES.includes(f.type)) return `${f.name}: only PNG, JPEG, GIF, WebP, AVIF or SVG`;
  if (!(await sniff(f))) return `${f.name}: contents do not match its type (or SVG contains scripts)`;
  return '';
}
function studioHtml() {
  const n = ST.items.length;
  const rows = ST.items.map((it: any, i: number) => `<div class="nsr ${it.minted ? 'done' : ''}"><img src="${it.url}" alt=""><div class="nsf"><div class="row" style="gap:.4rem"><span class="mut mono" style="min-width:2.4rem">#${(+ST.start || 1) + i}</span><input id="ni_${i}" value="${esc(it.name)}" placeholder="Name" oninput="window.ns.ed(${i},'name',this.value)"></div><input id="nd_${i}" value="${esc(it.desc)}" placeholder="Description (optional)" oninput="window.ns.ed(${i},'desc',this.value)"><input value="${esc(it.attrs)}" placeholder="Traits: background=blue, hat=red" oninput="window.ns.ed(${i},'attrs',this.value)"><input type="number" min="0" max="50" step="0.1" value="${esc(it.roy ?? '')}" placeholder="Royalty % for this NFT (empty = ${esc(String(ST.roy))}% collection default)" oninput="window.ns.ed(${i},'roy',this.value)"></div><div class="nsx">${it.minted ? '<b class="up">✓</b>' : `<button class="sm ghost" title="Remove" onclick="window.ns.rm(${i})">✕</button>`}</div></div>`).join('');
  const price = parseFloat(ST.price);
  return `<div class="card" style="margin-bottom:1rem"><div class="row" style="justify-content:space-between;gap:.6rem;flex-wrap:wrap"><div><div class="k" style="margin:0">Mint studio</div><div class="mut" style="font-size:.82rem;margin-top:.3rem">One image for a single NFT, or a whole collection: name, number, describe and price every piece, add a cover, then mint. Files are stored on your NFT storage node; each NFT holds the ipfs:// address of its metadata.</div></div><button class="ghost" onclick="window.ns.back()">← Back</button></div></div>
  <div class="nsgrid"><div>
   <div class="card"><div class="k">1 · Images</div>
    <div class="nsdrop" id="ns_drop"><input id="ns_f" type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/avif,image/svg+xml" multiple onchange="window.ns.add(this.files);this.value=''"><div><b>Drop images here</b> or choose files <span class="mut">(up to 500, each 5 MB)</span></div></div>
    <div id="ns_msg0" class="mut" style="font-size:.8rem;margin-top:.4rem"></div></div>
   <div class="card" style="margin-top:1rem"><div class="k">2 · Collection &amp; numbering</div>
    <div class="btgrid">
     <label class="btf"><span>Collection name (empty = single NFT)</span><input id="ns_c" value="${esc(ST.coll)}" placeholder="MAGICMINT" oninput="ST_set('coll',this.value)"></label>
     <label class="btf"><span>Name pattern ({n} number · {coll} · {file})</span><input id="ns_p" value="${esc(ST.pat)}" oninput="ST_set('pat',this.value)"></label>
     <label class="btf"><span>Start number</span><input id="ns_s" type="number" min="0" value="${ST.start}" oninput="ST_set('start',this.value)"></label>
     <label class="btf"><span>Zero padding (3 → 001)</span><input id="ns_z" type="number" min="0" max="6" value="${ST.pad}" oninput="ST_set('pad',this.value)"></label>
     <label class="btf" style="grid-column:1/-1"><span>Description for all (same tokens; optional)</span><input id="ns_dp" value="${esc(ST.dpat)}" oninput="ST_set('dpat',this.value)"></label>
     <label class="btf" style="grid-column:1/-1"><span>Collection description (shown on the collection page)</span><input id="ns_cd" value="${esc(ST.cdesc)}" oninput="ST_set('cdesc',this.value)"></label>
    </div>
    <div class="row" style="gap:.5rem;margin-top:.5rem;flex-wrap:wrap"><button class="sm" onclick="window.ns.apply(true)">Apply to every item</button><button class="sm ghost" onclick="window.ns.sort()">Sort by file name</button><span id="ns_prev" class="mut mono" style="font-size:.78rem"></span></div>
    <div class="mut" style="font-size:.76rem;margin-top:.3rem">Example: pattern “MAGICMINT {n}”, start 1 with 500 images gives MAGICMINT 1 … MAGICMINT 500. Names you edit by hand are kept when you change the pattern, unless you press Apply to every item.</div></div>
   <div class="card" style="margin-top:1rem"><div class="k">3 · Cover image (minted as the collection’s NFT)</div>
    <div class="row" style="gap:.8rem;align-items:center">${ST.coverUrl ? `<img src="${ST.coverUrl}" class="nscov">` : '<div class="nscov ph">no cover</div>'}<div><input id="ns_cv" type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/avif,image/svg+xml" onchange="window.ns.cover(this.files)">${ST.coverUrl ? '<button class="sm ghost" onclick="window.ns.cover(null)">Remove</button>' : ''}<div class="mut" style="font-size:.76rem;margin-top:.3rem">It is a real NFT in the same collection: you can move, send or list it like any other. The collection page uses it as its picture.</div></div></div></div>
   <div class="card" style="margin-top:1rem"><div class="k">Redeemable for tokens (optional)</div>
    <label class="row" style="gap:.5rem"><input type="checkbox" ${ST.rd ? 'checked' : ''} style="width:auto" onchange="ST_set('rd',this.checked)"> <span>Lock tokens behind every NFT: whoever burns an NFT claims them</span></label>
    ${ST.rd ? `<div class="btgrid"><label class="btf"><span>Tokens per NFT</span><div class="row" style="gap:.4rem"><input id="ns_ra" class="grow" value="${esc(ST.rdAmt)}" inputmode="decimal" placeholder="e.g. 5" oninput="ST_set('rdAmt',this.value)">${tokSelect('ns_rt', ST.rtok).replace('<select ', '<select onchange="ST_set(\'rtok\',this.value)" ')}</div><small class="mut">You lock ${fmt((+ST.rdAmt || 0) * ST.items.length)} in total. The NFT keeps its own image.</small></label>
     <label class="row" style="gap:.5rem"><input type="checkbox" ${ST.rdOne ? 'checked' : ''} style="width:auto" onchange="ST_set('rdOne',this.checked)"> <span>Each wallet can claim only once</span></label></div>` : ''}
    ${NRW.form('studio', () => Math.max(1, ST.items.length), () => studioPaint())}</div>
   <div class="card" style="margin-top:1rem"><div class="k">4 · Rules &amp; price</div>
    <div class="btgrid"><label class="btf"><span>Royalty % for the whole collection (or the single NFT)</span><input id="ns_r" type="number" min="0" max="50" step="0.1" value="${ST.roy}" oninput="ST_set('roy',this.value)"><small class="mut">Paid to you automatically on every resale: a 100 ${esc(nat())} sale pays you ${(Math.max(0, Math.min(50, parseFloat(String(ST.roy)) || 0))).toFixed(2)} ${esc(nat())}${price > 0 ? `; at your mint price of ${esc(fmt(price))} that is ${esc(fmt(price * (Math.max(0, Math.min(50, parseFloat(String(ST.roy)) || 0)) / 100), 6))} per resale` : ''}. Set a different % on any single NFT in its row below. Fixed forever once minted.</small></label><label class="btf"><span>Collection ID (taxon, empty = auto)</span><input value="${esc(ST.taxon)}" oninput="ST_set('taxon',this.value)"></label>
     <label class="row" style="gap:.5rem"><input type="checkbox" ${ST.tr ? 'checked' : ''} style="width:auto" onchange="ST_set('tr',this.checked)"> <span>Transferable</span></label><label class="row" style="gap:.5rem"><input type="checkbox" ${ST.bu ? 'checked' : ''} style="width:auto" onchange="ST_set('bu',this.checked)"> <span>Burnable by me</span></label><label class="row" style="gap:.5rem;grid-column:1/-1"><input type="checkbox" ${ST.hide ? 'checked' : ''} style="width:auto" onchange="ST_set('hide',this.checked)"> <span><b>Hidden images (mystery mint).</b> Everyone sees a "?" card until you press Reveal on the collection page, then the images are dealt out at random. Needs dynamic NFTs on the chain.</span></label>
     <label class="btf"><span>Mint price per NFT (empty = not for sale, 0 = free)</span><div class="row" style="gap:.4rem"><input id="ns_pr" class="grow" value="${esc(ST.price)}" inputmode="decimal" placeholder="e.g. 25" oninput="ST_set('price',this.value)">${tokSelect('ns_pt', ST.ptok).replace('<select ', '<select onchange="ST_set(\'ptok\',this.value)" ')}</div></label>
     <label class="row" style="gap:.5rem;align-items:flex-start"><input type="checkbox" ${ST.sale ? 'checked' : ''} style="width:auto;margin-top:.2rem" onchange="ST_set('sale',this.checked)"> <span>Open the public mint: list every item at the mint price, so anyone can press <b>Mint</b> on the collection page and receive the next one</span></label></div></div>
  </div><div>
   <div class="card" style="position:sticky;top:.6rem"><div class="k">5 · Review &amp; mint <span class="mut">${n} item${n === 1 ? '' : 's'}${ST.cover ? ' + cover' : ''}</span></div>
    <div class="nsrows" id="ns_rows">${rows || '<div class="mut" style="padding:1rem">No images yet. Drop some on the left.</div>'}</div>
    <div class="mut" style="font-size:.76rem;margin:.5rem 0">Showing about five at a time: scroll the list to edit the rest. Traits are optional: <span class="mono">trait=value, trait=value</span>.</div>
    <div id="ns_sum" class="mut" style="font-size:.82rem"></div>
    <div class="nsbar"><i id="ns_bar" style="width:${ST.prog}%"></i></div><div id="ns_msg" class="mut" style="font-size:.8rem;margin:.4rem 0;white-space:pre-wrap">${esc(ST.log)}</div>
    <div class="row" style="gap:.5rem"><button id="ns_go" class="pri acc grow" onclick="window.ns.go(this)" ${ST.busy ? 'disabled' : ''}>${n > 1 || ST.cover ? 'Mint collection' : 'Mint NFT'}${price > 0 && ST.sale ? ' &amp; open public mint' : ''}</button>${ST.busy ? '<button onclick="window.ns.halt()">Stop</button>' : ''}</div></div>
  </div></div>`;
}
(window as any).ST_set = (k: string, v: any) => {
  ST[k] = k === 'tr' || k === 'bu' || k === 'sale' || k === 'rd' || k === 'rdOne' ? !!v : v;
  if (k === 'rd' || k === 'rtok') { studioPaint(); return; }
  if (['coll', 'pat', 'start', 'pad', 'dpat'].includes(k)) {
    if (k === 'coll' && /^\{coll\} \{n\}$/.test(ST.pat) === false && !ST.pat) ST.pat = '{coll} {n}';
    applyNames(false);
  }
  ns_sum();
};
function ns_sum() {
  const e = $('ns_sum');
  if (!e) return;
  const n = ST.items.length + (ST.cover ? 1 : 0);
  const p = parseFloat(ST.price);
  const tl = tokOpts().find(t => t.k === ST.ptok);
  e.textContent = `${n} mint transaction${n === 1 ? '' : 's'}${p === 0 && ST.sale && ST.price !== '' ? ` + ${ST.items.length} free sell offers` : p > 0 && ST.sale ? ` + ${ST.items.length} sell offers at ${fmt(p)} ${tl ? tl.l : ''} each (total ${fmt(p * ST.items.length)} ${tl ? tl.l : ''} if everything sells)` : ''}. Each costs a small network fee.`;
}
function studioPaint() {
  const r = $('nms');
  if (!r) return;
  r.innerHTML = studioHtml();
  applyNames(false);
  ns_sum();
  const d = $('ns_drop');
  if (d) {
    d.ondragover = e => { e.preventDefault(); d.classList.add('on'); };
    d.ondragleave = () => d.classList.remove('on');
    d.ondrop = e => { e.preventDefault(); d.classList.remove('on'); nsApi.add((e as DragEvent).dataTransfer!.files); };
  }
}
const nsApi: any = {
  open(from = 'nfts') {
    ST.from = from;
    if (xr()) { if (ST.roy === 5) { ST.roy = 0; ST.royAuto = true; } } else if (ST.royAuto) { ST.roy = 5; ST.royAuto = false; }   // XRPL marketplace: no royalty by default (no sale fee)
    if (!me()) return ctx.toast('Select or create a wallet first.', true);
    if (!swapRoot('', 'nms')) return;
    studioPaint();
  },
  back() { ST.items.forEach((i: any) => URL.revokeObjectURL(i.url)); ST.items = []; ST.cover = null; ST.coverUrl = ''; ST.log = ''; ST.prog = 0; (window as any).goTab(ST.from || 'nfts'); },
  ed(i: number, k: string, v: string) { const it = ST.items[i]; if (!it) return; if (k === 'name') { it.name = v; it.ed = true; } else if (k === 'desc') { it.desc = v; it.dd = true; } else if (k === 'roy') it.roy = v; else it.attrs = v; },
  rm(i: number) { URL.revokeObjectURL(ST.items[i].url); ST.items.splice(i, 1); applyNames(false); studioPaint(); },
  apply(force: boolean) { if (force) ST.items.forEach((i: any) => { i.ed = false; i.dd = false; }); applyNames(true); },
  sort() { ST.items.sort((a: any, b: any) => natCmp(a.f.name, b.f.name)); applyNames(false); studioPaint(); },
  async add(fl: FileList | null) {
    const files = Array.from(fl || []).sort((a, b) => natCmp(a.name, b.name));
    const bad: string[] = [];
    for (const f of files) {
      if (ST.items.length >= 500) { bad.push('limit of 500 items reached'); break; }
      const e = await fileOk(f);
      if (e) { bad.push(e); continue; }
      ST.items.push({ f, url: URL.createObjectURL(f), name: '', desc: '', attrs: '', ed: false, dd: false });
    }
    applyNames(false);
    studioPaint();
    const m = $('ns_msg0');
    if (m) m.innerHTML = bad.length ? `<span class="crit">${bad.slice(0, 5).map(esc).join('<br>')}${bad.length > 5 ? `<br>and ${bad.length - 5} more` : ''}</span>` : '';
  },
  async cover(fl: FileList | null) {
    if (ST.coverUrl) URL.revokeObjectURL(ST.coverUrl);
    ST.cover = null;
    ST.coverUrl = '';
    const f = fl && fl[0];
    if (f) { const e = await fileOk(f); if (e) ctx.toast(e, true); else { ST.cover = f; ST.coverUrl = URL.createObjectURL(f); } }
    studioPaint();
  },
  halt() { ST.stop = true; },
  async go(btn: HTMLButtonElement) {
    const msg = (t: string, p?: number) => { ST.log = t; if (p != null) ST.prog = p; const e = $('ns_msg'); if (e) e.textContent = t; const b = $('ns_bar'); if (b) b.style.width = ST.prog + '%'; };
    const ip = IP(), api = ip.api.replace(/\/$/, '');
    const n = ST.items.length;
    if (!n && !ST.cover) return msg('Add at least one image.');
    const roy = Math.round(parseFloat(String(ST.roy || 0)) * 1000);
    if (!(roy >= 0 && roy <= 50000)) return msg('Royalty must be between 0 and 50%.');
    const price = parseFloat(ST.price);
    const sale = ST.price !== '' && price >= 0 && ST.sale;
    if (ST.price !== '' && !(price >= 0)) return msg('The mint price must be a number (0 = free) or empty.');
    if (ST.rd && !(+ST.rdAmt > 0)) return msg('Enter how many tokens each NFT holds, or switch off “Redeemable for tokens”.');
    const coll = String(ST.coll || '').trim();
    if (sale && !coll && n > 1) return msg('Give the collection a name so the public mint has a collection page.');
    let taxon = parseInt(ST.taxon, 10);
    if (!(taxon >= 0)) { let h = 7; for (const ch of coll || me() + Date.now()) h = (h * 31 + ch.charCodeAt(0)) >>> 1; taxon = h % 2147483647; }
    const flags = (ST.tr ? TF_TRANSFER : 0) | (ST.bu ? TF_BURN : 0) | (ST.hide ? 16 : 0);   // 16 = mutable, so the image can be revealed later
    if (sale && !(flags & TF_TRANSFER)) return msg('A public mint needs “Transferable” switched on.');
    const add = async (blob: Blob, name: string): Promise<string> => {
      const fd = new FormData();
      fd.append('file', blob, name);
      let r: Response;
      try { r = await fetch(`${api}/api/v0/add?pin=true&cid-version=1&raw-leaves=true`, { method: 'POST', body: fd, headers: { 'ngrok-skip-browser-warning': '1' } }); }
      catch { throw new Error(`Cannot reach the NFT storage node (${api}).\nOpen the LUMA control panel → NFT storage → Start (Docker must be running), then press Mint again: nothing is lost, finished items are skipped.`); }
      if (!r.ok) throw new Error('IPFS add failed: HTTP ' + r.status);
      const lines = (await r.text()).trim().split('\n');
      return JSON.parse(lines[lines.length - 1]).Hash;
    };
    const tl = tokOpts().find(t => t.k === ST.ptok);
    const tokObj = ST.ptok === 'native' ? { cur: nat(), issuer: '' } : { cur: ST.ptok.split('|')[0], issuer: ST.ptok.split('|')[1] };
    ST.busy = true;
    ST.stop = false;
    studioPaint();
    const total = n + (ST.cover ? 1 : 0) + (sale ? n : 0);
    let done = 0;
    const step = () => Math.round((done / total) * 100);
    try {
      const transient = (e: any) => /websocket|connecting|still in|closed|disconnect|not connected|timeout|threshold|socket|reach|fetch|network|abort|ECONN|50\d|429|busy|too many|offline|load failed/i.test(String(e?.message || e));
      // never give up on a dropped connection: wait, check what already happened, and carry on until it is done (only a real rejection or Stop ends it)
      const robust = async <T>(what: string, f: () => Promise<T>, done?: () => Promise<T | undefined>): Promise<T> => {
        for (let n = 1; ; n++) {
          if (ST.stop) throw new Error(`Stopped after ${done0()} of ${total}. Press Mint to continue where it left off.`);
          try { return await f(); }
          catch (e: any) {
            if (!transient(e)) throw e;
            const w = Math.min(15000, 1500 * n); msg(`${what}: connection dropped, retrying in ${Math.round(w / 1000)}s (try ${n})…`, step());
            await new Promise(r => setTimeout(r, w));
            if (done) { try { const d = await done(); if (d !== undefined) return d; } catch {} }
          }
        }
      };
      const done0 = () => done;
      // 1) upload everything first (3 at a time): a storage problem stops the run before anything is minted
      const queue = ST.items.filter((i: any) => !i.uri);
      let up = 0;
      const doUp = async (it: any, idx: number) => {
        if (ST.stop) throw new Error('Stopped. Nothing is lost: press Mint to continue.');
        const cid = it.cid || (it.cid = await robust('Uploading', () => add(it.f, it.f.name)));
        const attrs = String(it.attrs || '').split(',').map(x => x.trim()).filter(Boolean).map(x => { const [k, ...v] = x.split('='); return { trait_type: k.trim(), value: v.join('=').trim() }; }).filter(a => a.trait_type && a.value);
        const meta = { name: it.name || stem(it.f.name), description: it.desc || '', image: 'ipfs://' + cid, attributes: attrs, edition: (+ST.start || 1) + ST.items.indexOf(it), ...(coll ? { collection: { name: coll, description: ST.cdesc || '' } } : {}) };
        const mc = await robust('Uploading', () => add(new Blob([JSON.stringify(meta)], { type: 'application/json' }), 'metadata.json'));
        it.uri = 'ipfs://' + mc;
        if (ST.hide) {   // the chain only ever shows a "?" card until the reveal; the real metadata is kept here and dealt out at random later
          it.real = it.uri;
          if (!ST.hideCid) ST.hideCid = await robust('Uploading', () => add(hideCard(), 'mystery.png'));
          const hm = { name: (coll || 'Mystery') + ' · Mystery #' + ((+ST.start || 1) + ST.items.indexOf(it)), description: 'Hidden until the creator reveals the collection.', image: 'ipfs://' + ST.hideCid, attributes: [{ trait_type: 'Status', value: 'Hidden' }], edition: (+ST.start || 1) + ST.items.indexOf(it), ...(coll ? { collection: { name: coll, description: ST.cdesc || '' } } : {}) };
          it.uri = 'ipfs://' + (await robust('Uploading', () => add(new Blob([JSON.stringify(hm)], { type: 'application/json' }), 'metadata.json')));
          try { const k = 'nm.hid.' + me(); const m = JSON.parse(localStorage.getItem(k) || '{}'); m[it.uri] = it.real; localStorage.setItem(k, JSON.stringify(m)); } catch {}
        }
        up++;
        msg(`Uploading ${up}/${queue.length}…`, Math.round((up / Math.max(1, queue.length)) * 8));
      };
      let k = 0;
      await Promise.all(Array.from({ length: Math.min(3, queue.length) }, async () => { while (k < queue.length) { const it = queue[k++]; await doUp(it, 0); } }));
      if (ST.cover && !ST.coverUri) {
        const cid = await robust('Uploading the cover', () => add(ST.cover, ST.cover.name));
        const meta = { name: `${coll || 'NFT'} · Cover`, description: ST.cdesc || '', image: 'ipfs://' + cid, attributes: [], collection: { name: coll, description: ST.cdesc || '', cover: true, total: n, mint: sale ? { price, token: tokObj, public: true } : { public: false } } };
        ST.coverUri = 'ipfs://' + (await robust('Uploading the cover', () => add(new Blob([JSON.stringify(meta)], { type: 'application/json' }), 'metadata.json')));
      }
      const haveUri = async (uri: string) => { const l = (await nftsOf(me())) as any[]; return l.some(x => hexToStr(x.URI || '') === uri); };
      const mintOne = async (uri: string, itRoy?: any) => {
        const rr = itRoy !== undefined && itRoy !== '' && itRoy != null ? Math.round(parseFloat(String(itRoy)) * 1000) : roy;
        if (!(rr >= 0 && rr <= 50000)) throw new Error('Royalty must be between 0 and 50%.');
        // after any dropout the wallet is checked first, so a mint that already landed is never minted twice
        return await robust('Minting', async () => {
          if (xr()) await payMintFee(me(), taxon, uri);
          const r = await ctx.submit({ TransactionType: 'NFTokenMint', Account: me(), NFTokenTaxon: taxon, Flags: flags, TransferFee: flags & TF_TRANSFER ? rr : 0, URI: strToHex(uri) });
          if (!r.ok) throw new Error('Mint was rejected: ' + r.msg);
          return '';
        }, async () => (await haveUri(uri)) ? '' : undefined);
      };
      // 2) cover first (lowest serial), then the items in order
      if (ST.cover && !ST.coverId) { msg('Minting the cover NFT…', step()); ST.coverId = (await mintOne(ST.coverUri)) || 'minted'; done++; }
      else if (ST.cover) done++;
      for (let i = 0; i < ST.items.length; i++) {
        const it = ST.items[i];
        if (it.minted) { done++; continue; }
        if (ST.stop) throw new Error(`Stopped after ${done} of ${total}. Press Mint to continue where it left off.`);
        msg(`Minting ${i + 1}/${n}: ${it.name}`, step());
        it.id = await mintOne(it.uri, it.roy);
        it.minted = true;
        done++;
      }
      if (ST.rd && +ST.rdAmt > 0) {
        ST.rdBatch = await Rd.backNfts({ amt: +ST.rdAmt, tok: ST.rtok, one: !!ST.rdOne, name: coll || 'NFT', uris: ST.items.map((i: any) => i.uri), batch: ST.rdBatch, log: (m: string) => msg(m, step()) });
      }
      // 3) public mint: sell offers at the mint price in the chosen token
      if (sale) {
        if (ST.ptok !== 'native' && price > 0) { try { await ctx.submit({ TransactionType: 'TrustSet', Account: me(), LimitAmount: { currency: tokObj.cur, issuer: tokObj.issuer, value: '1000000000000' } }); } catch {} }
        const amount: any = price === 0 ? '0' : ST.ptok === 'native' ? String(Math.round(price * 1e6)) : { currency: tokObj.cur, issuer: tokObj.issuer, value: String(price) };
        const byUri = new Map<string, string>();
        for (const x of (await robust('Reading your wallet', () => nftsOf(me()))) as any[]) byUri.set(hexToStr(x.URI || ''), String(x.NFTokenID));
        for (let i = 0; i < ST.items.length; i++) {
          const it = ST.items[i];
          if (it.listed) { done++; continue; }
          if (ST.stop) throw new Error(`Stopped while opening the public mint (${i}/${n} listed). Press Mint to continue.`);
          if (!it.id) it.id = byUri.get(it.uri) || '';
          if (!it.id) throw new Error(`Could not find ${it.name} in your wallet to list it.`);
          msg(`Listing ${i + 1}/${n} at ${fmt(price)} ${tl ? tl.l : ''}`, step());
          await robust('Listing', async () => { const r = await ctx.submit({ TransactionType: 'NFTokenCreateOffer', Account: me(), NFTokenID: it.id, Amount: amount, Flags: 1 }); if (!r.ok) throw new Error('Listing was rejected: ' + r.msg); return ''; }, async () => { const o: any[] = await ctx.req('nft_sell_offers', { nft_id: it.id, ledger_index: 'current' }).then((x: any) => x.offers || []).catch(() => []); return o.some(x => x.owner === me()) ? '' : undefined; });
          it.listed = true;
          done++;
        }
      }
      ST.prog = 100;
      ctx.toast(`✓ Minted ${n + (ST.cover ? 1 : 0)} NFT${n > 0 ? 's' : ''}${sale ? ' and opened the public mint' : ''}`);
      NF.loadedAt = 0;
      try { await NRW.createFor('studio', { taxon }, Math.max(1, ST.items.length), coll || (ST.items[0] && ST.items[0].name) || 'NFT', m => msg(m, 99)); } catch (e: any) { ctx.toast('Your NFTs are minted, but holder rewards were not set up: ' + String(e?.message || e), true); }   // a rewards problem never undoes a finished mint
      await refresh(true);
      ST.busy = false;
      const key = me() + ':' + taxon;
      const shareId: string = (ST.coverId && ST.coverId !== 'minted' ? ST.coverId : '') || (ST.items.find((x: any) => x.id) || {}).id || '', shareName: string = ST.items[0] ? ST.items[0].name : (ST.coll || 'NFT');
      ST.items = []; ST.cover = null; ST.coverId = ''; ST.coverUri = ''; ST.coverUrl = ''; ST.log = ''; ST.prog = 0;
      if (coll) collPage(key); else (window as any).goTab('nfts');
      if (shareId && (window as any).sc && !xr()) setTimeout(() => ctx.modal(`<h2>Minted!</h2><p class="mut">Share <b>${esc(shareName)}</b> on your LUMA Social profile? Followers will see it with a check that you own it.</p><div class="row" style="gap:.5rem"><button class="pri acc grow" onclick="window.nm.shareSoc('${shareId}')">Share to my profile</button><button class="grow" onclick="window.nm.shareSoc('')">Not now</button></div>`), 400);
    } catch (e: any) {
      ST.busy = false;
      msg(String(e?.message || e));
      studioPaint();
      NF.loadedAt = 0;
      refresh(true);
    }
  },
};
(window as any).ns = nsApi;

/* ---- collection page: cover, details, public Mint button, items ---- */
const CP: any = { key: '', timer: 0, qty: 1 };
function collData(k: string) {
  const list: Item[] = (NF.items as Item[]).filter(i => collKey(i) === k);
  const metas = list.map(i => ({ i, m: NF.meta.get(i.id) as Meta | null }));
  const cover = metas.find(x => x.m && x.m.cover);
  const info = cover ? cover.m! : (metas.find(x => x.m && x.m.coll)?.m || null);
  const items = list.filter(i => !cover || i.id !== cover.i.id).sort((a, b) => a.serial - b.serial);
  const creator = list.length ? list[0].issuer : '';
  const avail = items.map(i => ({ i, o: (NF.offers as Offer[]).filter(o => o.nft === i.id && o.sell && !o.dest && live(o) && o.owner === creator && i.owner === creator).sort((a, b) => a.amt.v - b.amt.v)[0] })).filter(x => x.o) as { i: Item; o: Offer }[];
  const owners = new Set(items.map(i => i.owner));
  const sales: Act[] = (NF.act as Act[]).filter(a => a.sale && items.some(i => i.id === a.nft));
  return { list, items, cover, info, creator, avail, owners, sales, name: (info && info.coll) || collName(list) };
}

/* ---- analytics: collection pages and single NFTs ---- */
const aBars = (v: number[], lab: string[], h = 90) => { const mx = Math.max(...v, 1e-9), w = 100 / Math.max(1, v.length); return `<svg viewBox="0 0 100 ${h}" preserveAspectRatio="none" style="width:100%;height:${h}px">${v.map((x, k) => `<rect x="${(k * w + w * 0.12).toFixed(2)}" y="${(h - 4 - (x / mx) * (h - 8)).toFixed(1)}" width="${(w * 0.76).toFixed(2)}" height="${((x / mx) * (h - 8) + (x > 0 ? 2 : 0)).toFixed(1)}" rx="1" fill="var(--acc,#00ff8c)" opacity=".85"><title>${esc(lab[k] || '')}: ${esc(fmt(x, 4))}</title></rect>`).join('')}</svg><div class="row mut" style="justify-content:space-between;font-size:.68rem"><span>${esc(lab[0] || '')}</span><span>${esc(lab[lab.length - 1] || '')}</span></div>`; };
const aLine = (v: number[], h = 90) => { if (v.length < 2) return '<div class="mut" style="padding:1rem;font-size:.8rem">Needs at least two sales to draw a price line.</div>'; const lo = Math.min(...v), hi = Math.max(...v), sp = hi - lo || 1, pts = v.map((y, k) => `${((k / (v.length - 1)) * 100).toFixed(2)},${(h - 6 - ((y - lo) / sp) * (h - 12)).toFixed(1)}`).join(' '); return `<svg viewBox="0 0 100 ${h}" preserveAspectRatio="none" style="width:100%;height:${h}px"><polyline points="${pts}" fill="none" stroke="var(--acc,#00ff8c)" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg><div class="row mut" style="justify-content:space-between;font-size:.68rem"><span>low ${esc(fmt(lo, 4))}</span><span>high ${esc(fmt(hi, 4))}</span></div>`; };
const medianOf = (a: number[]) => { if (!a.length) return null; const s2 = a.slice().sort((x, y) => x - y), m = Math.floor(s2.length / 2); return s2.length % 2 ? s2[m] : (s2[m - 1] + s2[m]) / 2; };
const atile = (k: string, v: string, sub = '') => `<div class="tile kvt"><div class="k">${k}</div><div class="big2" style="font-size:1.15rem">${v}</div><div class="mut" style="font-size:.74rem">${sub}</div></div>`;
const both = (n: number | null) => (n == null ? '–' : `${esc(fmt(n, 4))} ${esc(nat())}${usdTxt(n) ? ` <small class="mut">${esc(usdTxt(n))}</small>` : ''}`);
function traitStats(items: Item[]) {
  const freq = new Map<string, Map<string, number>>(); let counted = 0;
  for (const it of items) { const m: Meta | null = NF.meta.get(it.id); if (!m || !m.attrs || !m.attrs.length) continue; counted++; for (const a of m.attrs) { const km = freq.get(a.k) || new Map<string, number>(); km.set(a.v, (km.get(a.v) || 0) + 1); freq.set(a.k, km); } }
  return { freq, counted };
}
function rarityOf(items: Item[]) {
  const { freq, counted } = traitStats(items), score = new Map<string, number>();
  if (!counted) return { rank: new Map<string, number>(), score, counted, freq };
  for (const it of items) { const m: Meta | null = NF.meta.get(it.id); if (!m || !m.attrs || !m.attrs.length) continue; score.set(it.id, m.attrs.reduce((t, a) => t + counted / ((freq.get(a.k) as Map<string, number>).get(a.v) || 1), 0)); }
  const order = [...score.entries()].sort((a, b) => b[1] - a[1]), rank = new Map<string, number>(); order.forEach(([id], n) => rank.set(id, n + 1));
  return { rank, score, counted, freq };
}
function collAnalytics(d: ReturnType<typeof collData>): string {
  const items = d.items, n = items.length, now = Date.now();
  const sales = d.sales.filter(x => x.amtN != null), vals = sales.map(x => x.amtN as number), vol = vals.reduce((t, x) => t + x, 0);
  const v24 = sales.filter(x => now - x.ms < 864e5).reduce((t, x) => t + (x.amtN as number), 0), v7 = sales.filter(x => now - x.ms < 7 * 864e5).reduce((t, x) => t + (x.amtN as number), 0);
  const listed = (NF.offers as Offer[]).filter(o => o.sell && live(o) && items.some(i => i.id === o.nft)), lp = listed.map(o => priceN(o.amt)).filter((x): x is number => x != null), floor = lp.length ? Math.min(...lp) : null;
  const roy = items.length ? items.reduce((t, i) => t + i.fee, 0) / items.length / 1000 : 0, royEarned = vol * (roy / 100);
  const cnt = new Map<string, number>(); for (const i of items) cnt.set(i.owner, (cnt.get(i.owner) || 0) + 1);
  const holders = [...cnt.entries()].sort((a, b) => b[1] - a[1]), top10 = holders.slice(0, 10).reduce((t, x) => t + x[1], 0);
  const days = Array.from({ length: 14 }, (_, k) => { const t0 = new Date(); t0.setHours(0, 0, 0, 0); const a = t0.getTime() - (13 - k) * 864e5; return { a, vol: sales.filter(x => x.ms >= a && x.ms < a + 864e5).reduce((t, x) => t + (x.amtN as number), 0), lab: new Date(a).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) }; });
  const ordered = sales.slice().sort((a, b) => a.ms - b.ms), { freq, counted } = traitStats(items);
  const traits = [...freq.entries()].slice(0, 6).map(([k, mm]) => `<div class="tile"><div class="k">${esc(k)}</div>${[...mm.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([v, c]) => `<div class="nwbar"><span>${esc(v)}</span><i style="width:${((c / counted) * 100).toFixed(0)}%"></i><b>${c} <small class="mut">${((c / counted) * 100).toFixed(0)}%</small></b></div>`).join('')}</div>`).join('');
  const nm2 = (id: string) => { const it = items.find(x => x.id === id); return it ? nameOf(it) : sh(id); };
  return `<div class="nwh">Collection analytics</div>
  <div class="pgrid nwk">${atile('Total volume', both(vol), `${sales.length} sale${sales.length === 1 ? '' : 's'}`)}${atile('Volume 24h / 7d', `${esc(fmt(v24, 4))} / ${esc(fmt(v7, 4))} ${esc(nat())}`, 'from recorded sales')}${atile('Average sale', both(vals.length ? vol / vals.length : null), 'median ' + (medianOf(vals) != null ? fmt(medianOf(vals) as number, 4) : '–'))}${atile('Highest sale', both(vals.length ? Math.max(...vals) : null), '')}
  ${atile('Floor price', both(floor), `${listed.length} listed · ${n ? ((listed.length / n) * 100).toFixed(1) : 0}% of items`)}${atile('Market cap at floor', both(floor != null ? floor * n : null), `${fmt(n, 0)} items`)}${atile('Royalty', roy.toFixed(1) + '%', `creator earned about ${fmt(royEarned, 4)} ${esc(nat())} so far`)}${atile('Holders', fmt(cnt.size, 0), `top 10 hold ${n ? ((top10 / n) * 100).toFixed(0) : 0}% · largest ${holders[0] ? ((holders[0][1] / n) * 100).toFixed(1) : 0}%`)}</div>
  <div class="nwg3" style="margin-top:.8rem"><div class="tile"><div class="k">Daily sales volume (14 days)</div>${aBars(days.map(x => x.vol), days.map(x => x.lab))}</div><div class="tile"><div class="k">Sale prices over time</div>${aLine(ordered.map(x => x.amtN as number))}</div>
  <div class="tile"><div class="k">Top holders</div>${holders.slice(0, 8).map(([a, c]) => `<div class="dxkv"><span class="mono">${esc(sh(a))}${a === d.creator ? ' <small class="mut">creator</small>' : ''}</span><span>${c} <small class="mut">${((c / Math.max(1, n)) * 100).toFixed(1)}%</small></span></div>`).join('') || '<div class="mut">No holders yet.</div>'}</div></div>
  ${traits ? `<div class="nwh" style="font-size:1rem">Trait rarity <small class="mut">${counted} of ${n} items have traits</small></div><div class="nwg3">${traits}</div>` : ''}
  <div class="nwh" style="font-size:1rem">Recent sales</div><div class="card nwscroll" style="max-height:18rem">${sales.length ? `<table class="dxt"><thead><tr><th>NFT</th><th class="r">Price</th><th>From</th><th>To</th><th>When</th></tr></thead><tbody>${sales.slice().sort((a, b) => b.ms - a.ms).slice(0, 15).map(x => `<tr><td><a href="#" class="who" onclick="window.nm.open('${esc(x.nft)}');return false">${esc(nm2(x.nft))}</a></td><td class="r"><b>${esc(fmt(x.amtN as number, 4))}</b> ${esc(nat())}</td><td class="mono mut">${esc(sh(x.from))}</td><td class="mono mut">${esc(sh(x.to))}</td><td class="mut">${esc(ago(x.ms))}</td></tr>`).join('')}</tbody></table>` : '<div class="mut" style="padding:.8rem">No sales yet.</div>'}</div>`;
}
function nftAnalytics(i: Item, m: Meta, colItems: Item[], hist: Act[], lst: Offer | undefined): string {
  const items = colItems.filter(vis), r = rarityOf(items), rk = r.rank.get(i.id), tot = r.rank.size;
  const sales = hist.filter(a => a.sale && a.amtN != null).sort((a, b) => a.ms - b.ms), vals = sales.map(a => a.amtN as number);
  const listed = (NF.offers as Offer[]).filter(o => o.sell && live(o) && items.some(x => x.id === o.nft)).map(o => priceN(o.amt)).filter((x): x is number => x != null), floor = listed.length ? Math.min(...listed) : null;
  const price = lst ? priceN(lst.amt) : null, last = sales.length ? sales[sales.length - 1] : null, roy = i.fee / 1000, owners: string[] = [];
  for (const a of hist.slice().sort((x, y) => x.ms - y.ms)) { if (a.type === 'NFTokenMint' && a.from && !owners.includes(a.from)) owners.push(a.from); if ((a.sale || a.type === 'NFTokenAcceptOffer') && a.to && owners[owners.length - 1] !== a.to) owners.push(a.to); }
  if (!owners.includes(i.owner)) owners.push(i.owner);
  const cs = (NF.act as Act[]).filter(a => a.sale && a.amtN != null && items.some(x => x.id === a.nft)), avgC = cs.length ? cs.reduce((t, a) => t + (a.amtN as number), 0) / cs.length : null;
  const tr = (m.attrs || []).map(a => { const c = (r.freq.get(a.k) || new Map()).get(a.v) || 1; return `<tr><td>${esc(a.k)}</td><td><b>${esc(a.v)}</b></td><td class="r">${c} of ${r.counted}</td><td class="r"><span class="${c / r.counted < 0.1 ? 'up' : ''}">${((c / Math.max(1, r.counted)) * 100).toFixed(1)}%</span></td></tr>`; }).join('');
  const ex = price ?? last?.amtN ?? 100;
  return `<div class="nwh">Analytics</div><div class="pgrid nwk">${atile('Rarity rank', rk ? '#' + rk + ' <small class="mut">of ' + tot + '</small>' : '–', rk ? 'top ' + ((rk / tot) * 100).toFixed(1) + '% by trait rarity' : 'needs traits in the metadata')}${atile('Last sale', both(last ? (last.amtN as number) : null), last ? ago(last.ms) : 'never sold')}${atile('Listed price vs floor', price != null && floor ? (((price / floor - 1) * 100) >= 0 ? '+' : '') + ((price / floor - 1) * 100).toFixed(1) + '%' : '–', 'collection floor ' + (floor != null ? fmt(floor, 4) + ' ' + nat() : '–'))}${atile('Vs collection average', price != null && avgC ? (((price / avgC - 1) * 100) >= 0 ? '+' : '') + ((price / avgC - 1) * 100).toFixed(1) + '%' : '–', 'average sale ' + (avgC != null ? fmt(avgC, 4) + ' ' + nat() : '–'))}
  ${atile('Royalty', roy.toFixed(1) + '%', `a ${fmt(ex, 4)} ${esc(nat())} sale pays the creator ${fmt(ex * roy / 100, 6)} ${esc(nat())}`)}${atile('Times sold', String(sales.length), sales.length > 1 ? 'price change ' + (((vals[vals.length - 1] / vals[0] - 1) * 100) >= 0 ? '+' : '') + ((vals[vals.length - 1] / vals[0] - 1) * 100).toFixed(1) + '% first to last' : '')}${atile('Owners so far', String(owners.length), 'distinct wallets that held it')}${atile('Edition', '#' + i.serial, `${fmt(colItems.length, 0)} in the collection`)}</div>
  <div class="nwg3" style="margin-top:.8rem"><div class="tile"><div class="k">Sale price history</div>${aLine(vals)}</div><div class="tile"><div class="k">Trait rarity</div>${tr ? `<table class="dxt"><thead><tr><th>Trait</th><th>Value</th><th class="r">Count</th><th class="r">Share</th></tr></thead><tbody>${tr}</tbody></table>` : '<div class="mut">No traits in this NFT’s metadata.</div>'}</div>
  <div class="tile"><div class="k">Ownership history</div>${owners.map((o, k) => `<div class="dxkv"><span class="mono">${esc(sh(o))}${o === i.owner ? ' <small class="up">current</small>' : ''}${o === i.issuer && k === 0 ? ' <small class="mut">creator</small>' : ''}</span></div>`).join('')}</div></div>`;
}
function collHtml() {
  const d = collData(CP.key);
  if (!d.list.length) return `<div class="card"><button class="ghost" onclick="window.cp.back()">← Back</button><div class="mut" style="padding:1.5rem">Reading this collection from the ledger…</div></div>`;
  const first = d.avail[0];
  const mp = (d.info && d.info.mint && d.info.mint.price) || (first ? first.o.amt.v : null);
  const unit = first ? first.o.amt.cur : d.info && d.info.mint && d.info.mint.token ? d.info.mint.token.cur : '';
  const minted = d.items.length, total = (d.info && d.info.total) || minted, mine = d.creator === me();
  const heroImg = d.cover ? img(d.cover.i, 'big') : d.items[0] ? img(d.items[0], 'big') : '';
  const q = Math.max(1, Math.min(CP.qty, Math.min(20, d.avail.length || 1)));
  const stat = (k: string, v: string, s = '') => `<div class="tile kvt"><div class="k">${k}</div><div class="big2">${v}</div><div class="mut" style="font-size:.78rem">${s}</div></div>`;
  const floor = d.avail.length ? Math.min(...d.avail.map(x => priceN(x.o.amt) ?? 1e18)) : null;
  const vol = d.sales.reduce((t, s) => t + (s.amtN || 0), 0);
  return `<div class="row" style="margin-bottom:.8rem"><button class="ghost" onclick="window.cp.back()">← Back</button><button class="sm ghost" onclick="window.cp.refresh()">Refresh</button></div>
  <div class="card cpmain"><div class="cpimg">${heroImg}</div><div class="cpinfo"><span class="chip">COLLECTION</span><h1 style="margin:.3rem 0">${esc(d.name)}</h1><div class="mut">by <span class="mono">${esc(sh(d.creator))}</span>${mine ? ' · you' : ''}</div>
    <p class="mut">${esc((d.info && d.info.cdesc) || 'A native XLS-20 NFT collection.')}</p>
    <div class="row" style="gap:1.4rem;flex-wrap:wrap"><div><div class="k">Mint price</div><div class="big2">${mp != null ? esc(fmt(mp) + ' ' + unit) : 'not for sale'}</div><small class="mut">${first ? usdTxt(priceN(first.o.amt)) : ''}</small></div><div><div class="k">Minted</div><div class="big2">${minted - d.avail.length} / ${total}</div></div><div><div class="k">Available</div><div class="big2">${d.avail.length}</div></div></div>
    <div class="nsbar" style="margin:.8rem 0"><i style="width:${total ? Math.round(((minted - d.avail.length) / total) * 100) : 0}%"></i></div>
    <div class="row" style="gap:.6rem;flex-wrap:wrap;align-items:center">${d.avail.length && !mine ? `<input id="cp_q" type="number" min="1" max="${Math.min(20, d.avail.length)}" value="${q}" style="width:5rem" oninput="window.cp.qty(this.value)"><button id="cp_mint" class="pri acc" onclick="window.cp.mint(this)">Mint ${q}${mp != null ? ' for ' + esc(fmt(mp * q) + ' ' + unit) : ''}</button>` : mine ? '<span class="mut">You created this collection. Others can mint from this page.</span>' : '<b class="mut">Sold out or not open for minting</b>'}</div>
    <div class="mut" style="font-size:.76rem;margin-top:.5rem">Minting buys the next available NFT straight from the creator at the mint price. The creator’s royalty is built into the NFT; nothing else is charged.</div>
    ${mine ? `<div class="card" style="margin-top:.8rem"><div class="k">Creator tools</div><div class="row" style="gap:.5rem;flex-wrap:wrap">${priceInput('cp_np')}<button class="sm" onclick="window.cp.reprice(this)">Set price for the ${d.items.filter(i => i.owner === d.creator).length} unsold</button><button class="sm ghost" onclick="window.cp.unlist(this)">Close the mint (cancel listings)</button>${(() => { try { const m = JSON.parse(localStorage.getItem('nm.hid.' + me()) || '{}'); return d.items.some(i => i.uri && m[i.uri]) ? '<button class="sm" style="background:#a78bfa;color:#10051f" onclick="window.cp.reveal(this)">Reveal all hidden images</button>' : ''; } catch { return ''; } })()}</div></div>` : ''}</div></div>
  <div class="pgrid nwk" style="margin-top:1rem">${stat('Items', fmt(minted, 0), d.cover ? '+ cover' : '')}${stat('Owners', fmt(d.owners.size, 0), minted ? ((d.owners.size / minted) * 100).toFixed(0) + '% unique' : '')}${stat('Floor', floor != null && floor < 1e17 ? fmt(floor) + ' ' + nat() : '–', floor != null && floor < 1e17 ? usdTxt(floor) : '')}${stat('Sales', fmt(d.sales.length, 0), '')}${stat('Volume', vol ? fmt(vol) + ' ' + nat() : '–', vol ? usdTxt(vol) : '')}${stat('Royalty', d.list[0] ? (d.list[0].fee / 1000).toFixed(1) + '%' : '–', '')}</div>
  ${collAnalytics(d)}
  <div class="nwh">Items (${minted})</div><div class="nf4 many" style="max-height:60vh;overflow:auto">${d.items.map(card).join('') || '<div class="mut">No items.</div>'}</div>`;
}
function collPage(k: string) {
  CP.key = k;
  const r = swapRoot('', 'ncp');
  if (!r) return;
  const paintC = () => { const e = $('ncp'); if (!e) { clearInterval(CP.timer); return; } const h = collHtml(); if ((e as any).__h !== h) { e.innerHTML = h; (e as any).__h = h; } };
  paintC();
  clearInterval(CP.timer);
  CP.timer = setInterval(async () => { if (!$('ncp')) return clearInterval(CP.timer); await index(false); paintC(); }, 8000);
  CP.paint = paintC;
  index(true).then(() => metaFill(NF.items.filter((i: Item) => collKey(i) === k)).then(paintC));
}
/** the shared "?" card shown for hidden mints */
function hideCard(): Blob {
  const c = document.createElement('canvas'); c.width = c.height = 800; const g = c.getContext('2d')!;
  const gr = g.createLinearGradient(0, 0, 800, 800); gr.addColorStop(0, '#1a1040'); gr.addColorStop(1, '#4a1a6b'); g.fillStyle = gr; g.fillRect(0, 0, 800, 800);
  g.strokeStyle = '#a78bfa'; g.lineWidth = 10; g.strokeRect(40, 40, 720, 720);
  g.fillStyle = '#e9e4ff'; g.font = '800 420px system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('?', 400, 380);
  g.font = '600 46px system-ui,sans-serif'; g.fillStyle = '#b9a8ff'; g.fillText('MYSTERY', 400, 660);
  const d = atob(c.toDataURL('image/png').split(',')[1]), u = new Uint8Array(d.length); for (let i = 0; i < d.length; i++) u[i] = d.charCodeAt(i);
  return new Blob([u], { type: 'image/png' });
}
const isTransient = (m: any) => /websocket|connecting|still in|closed|disconnect|not connected|timeout|threshold|socket|reach|fetch|network|abort|ECONN|50\d|429|busy|too many|offline|load failed|tefPAST_SEQ|terQUEUED|telCAN/i.test(String(m || ''));
/** a modal that keeps working through a long list, survives dropped connections and shows live progress */
async function bulkRun(title: string, jobs: { label: string; run: () => Promise<{ ok: boolean; msg?: string }>; has?: () => Promise<boolean> }[]): Promise<{ ok: number; bad: string[] }> {
  let stop = false, ok = 0; const bad: string[] = [];
  (window as any).cpStop = () => { stop = true; const b = document.getElementById('bk_stop'); if (b) (b as HTMLButtonElement).disabled = true; };
  ctx.modal(`<h2>${esc(title)}</h2><div class="mut" id="bk_msg" style="margin:.4rem 0">Starting…</div><div style="height:10px;border-radius:8px;background:rgba(255,255,255,.1);overflow:hidden;margin:.6rem 0"><div id="bk_bar" style="height:100%;width:0;background:linear-gradient(90deg,#34f5a4,#7aa2ff);transition:width .25s"></div></div><div class="mut" id="bk_n" style="font-size:.85rem"></div><div class="row" style="gap:.5rem;margin-top:.8rem"><button id="bk_stop" class="sm ghost" onclick="window.cpStop()">Stop</button></div>`);
  const paint = (m: string) => { const a = document.getElementById('bk_msg'), b = document.getElementById('bk_bar') as HTMLElement | null, n = document.getElementById('bk_n'); if (a) a.textContent = m; if (b) b.style.width = Math.round(((ok + bad.length) / jobs.length) * 100) + '%'; if (n) n.textContent = `${ok} done${bad.length ? ' · ' + bad.length + ' failed' : ''} · ${jobs.length - ok - bad.length} left`; };
  for (let i = 0; i < jobs.length && !stop; i++) {
    const j = jobs[i]; paint(j.label);
    for (let t = 1; !stop; t++) {
      let r: { ok: boolean; msg?: string };
      try { r = await j.run(); } catch (e: any) { r = { ok: false, msg: String(e?.message || e) }; }
      if (r.ok) { ok++; break; }
      if (!isTransient(r.msg)) { bad.push(r.msg || 'rejected'); break; }
      paint(`${j.label} · connection dropped, retrying (try ${t})…`);
      await new Promise(x => setTimeout(x, Math.min(12000, 1200 * t)));
      try { if (j.has && await j.has()) { ok++; break; } } catch {}   // it may have landed before the drop
    }
  }
  paint(stop ? 'Stopped. Run it again to carry on.' : bad.length ? 'Finished with errors.' : 'All done.');
  const sb = document.getElementById('bk_stop') as HTMLButtonElement | null; if (sb) { sb.disabled = false; sb.textContent = 'Close'; sb.onclick = () => ctx.closeModal(); }
  return { ok, bad };
}
const cpApi: any = {
  back() { clearInterval(CP.timer); (window as any).goTab('nftmarket'); },
  refresh() { NF.loadedAt = 0; index(true).then(() => CP.paint && CP.paint()); },
  qty(v: string) { CP.qty = Math.max(1, parseInt(v, 10) || 1); const d = collData(CP.key), b = $('cp_mint'); if (b) { const f = d.avail[0]; b.textContent = `Mint ${CP.qty}` + (f ? ' for ' + fmt(f.o.amt.v * CP.qty) + ' ' + f.o.amt.cur : ''); } },
  async mint(btn: HTMLButtonElement) {
    const d = collData(CP.key);
    const n = Math.max(1, Math.min(CP.qty, d.avail.length, 20));
    const picks = d.avail.slice(0, n);
    if (!picks.length) return ctx.toast('Nothing left to mint.', true);
    const tot = picks.reduce((t, p) => t + p.o.amt.v, 0);
    if (!confirm(`Mint ${n} for ${fmt(tot)} ${picks[0].o.amt.cur}? The price goes to the creator.`)) return;
    btn.disabled = true;
    let ok = 0;
    for (const p of picks) {
      const r = await ctx.submit({ TransactionType: 'NFTokenAcceptOffer', Account: me(), NFTokenSellOffer: p.o.id });
      if (!r.ok) { ctx.toast(`Stopped after ${ok}: ${r.msg || 'rejected'} (someone else may have minted it first)`, true); break; }
      ok++;
    }
    if (ok) ctx.toast(`✓ Minted ${ok} NFT${ok > 1 ? 's' : ''}: find them in My NFTs`);
    NF.loadedAt = 0;
    await index(true);
    CP.paint && CP.paint();
  },
  async unlist(btn: HTMLButtonElement) {
    const d = collData(CP.key);
    const ids = d.avail.map(x => x.o.id);
    if (!ids.length || !confirm(`Cancel ${ids.length} listings and close the public mint?`)) return;
    btn.disabled = true;
    for (let i = 0; i < ids.length; i += 100) { const r = await ctx.submit({ TransactionType: 'NFTokenCancelOffer', Account: me(), NFTokenOffers: ids.slice(i, i + 100) }); if (!r.ok) { ctx.toast('Rejected: ' + r.msg, true); break; } }
    NF.loadedAt = 0; await index(true); CP.paint && CP.paint();
  },
  async reprice(btn: HTMLButtonElement) {
    const d = collData(CP.key);
    let amt: any;
    try { amt = readAmt('cp_np', true); } catch (e: any) { return ctx.toast(e.message, true); }
    const free = typeof amt === 'string' ? amt === '0' : +amt.value === 0; if (free) amt = '0';   // free = a zero-price sell offer, always in the native coin
    const mine = d.items.filter(i => i.owner === d.creator);
    if (!mine.length || !confirm(`List ${mine.length} unsold NFTs ${free ? 'for FREE (anyone can mint them at no cost)' : 'at the new price'}? Old listings are cancelled first.`)) return;
    btn.disabled = true;
    try {
      const old = d.avail.map(x => x.o.id), jobs: any[] = [];
      for (let i = 0; i < old.length; i += 100) { const part = old.slice(i, i + 100); jobs.push({ label: `Closing old listings ${i + 1}–${Math.min(old.length, i + 100)}…`, run: async () => { const r = await ctx.submit({ TransactionType: 'NFTokenCancelOffer', Account: me(), NFTokenOffers: part }); return r.ok || /tecNO_ENTRY|tecOBJECT_NOT_FOUND/.test(String(r.msg)) ? { ok: true } : r; } }); }
      if (typeof amt !== 'string') jobs.push({ label: 'Setting up the payment token…', run: async () => { try { await ctx.submit({ TransactionType: 'TrustSet', Account: me(), LimitAmount: { currency: amt.currency, issuer: amt.issuer, value: '1000000000000' } }); } catch {} return { ok: true }; } });
      mine.forEach((it, k) => {
        const mineOffer = async () => ((await ctx.req('nft_sell_offers', { nft_id: it.id, ledger_index: 'current' }).then((x: any) => x.offers || []).catch(() => [])) as any[]).some(o => o.owner === me() && (typeof o.amount === 'string' ? o.amount === amt : JSON.stringify(o.amount) === JSON.stringify(amt)));
        jobs.push({ label: `Listing ${k + 1} of ${mine.length}${free ? ' (free)' : ''}…`, has: mineOffer, run: async () => (await mineOffer()) ? { ok: true } : ctx.submit({ TransactionType: 'NFTokenCreateOffer', Account: me(), NFTokenID: it.id, Amount: amt, Flags: 1 }) });
      });
      const r = await bulkRun('Listing for mint', jobs);
      ctx.toast(r.bad.length ? `${r.bad.length} failed: ${r.bad[0]}. Press again to list the rest.` : `✓ ${mine.length} listed`, !!r.bad.length);
    } finally { btn.disabled = false; }
    NF.loadedAt = 0; await index(true); CP.paint && CP.paint();
  },
  async reveal(btn: HTMLButtonElement) {
    const d = collData(CP.key);
    let map: Record<string, string> = {}; try { map = JSON.parse(localStorage.getItem('nm.hid.' + me()) || '{}'); } catch {}
    const hidden = d.items.filter(i => i.uri && map[i.uri]);
    if (!hidden.length) return ctx.toast('Nothing hidden here on this device. The hidden list is kept on the device that minted the collection.', true);
    if (!confirm(`Reveal ${hidden.length} hidden NFTs? The images are dealt out at random and this cannot be undone.`)) return;
    btn.disabled = true;
    try {
      const reals = hidden.map(i => map[i.uri]); for (let i = reals.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [reals[i], reals[j]] = [reals[j], reals[i]]; }
      const deal = new Map(hidden.map((it, k) => [it.id, reals[k]] as const));   // the dealing is fixed before the first transaction so a retry never reshuffles
      const jobs = hidden.map((it, k) => ({
        label: `Revealing ${k + 1} of ${hidden.length}…`,
        has: async () => { const l = (await nftsOf(it.owner)) as any[]; const x = l.find(y => String(y.NFTokenID) === it.id); return !!x && hexToStr(x.URI || '') === deal.get(it.id); },
        run: async () => { const t: any = { TransactionType: 'NFTokenModify', Account: me(), NFTokenID: it.id, URI: strToHex(deal.get(it.id)!) }; if (it.owner !== me()) t.Owner = it.owner; return ctx.submit(t); },
      }));
      const r = await bulkRun('Revealing the collection', jobs);
      if (!r.bad.length) { try { const m2 = { ...map }; for (const i of hidden) delete m2[i.uri]; localStorage.setItem('nm.hid.' + me(), JSON.stringify(m2)); } catch {} }
      ctx.toast(r.bad.length ? `${r.bad.length} could not be revealed: ${r.bad[0]}` : '✓ Revealed', !!r.bad.length);
    } finally { btn.disabled = false; }
    NF.loadedAt = 0; await index(true); CP.paint && CP.paint();
  },
};
(window as any).cp = cpApi;


/* ------------------------------ marketplace pro layer: ticker, chips, traits, favorites, rarity ------------------------------ */
const favs = (): string[] => { try { return JSON.parse(localStorage.getItem('nm.fav') || '[]') || []; } catch { return []; } };
let RARC: { n: number; m: Map<string, { score: number; rank: number; pct: number }> } | null = null;
const RAR = (): Map<string, { score: number; rank: number; pct: number }> => {
  const items = visItems(), key = items.length + ':' + NF.meta.size;
  if (RARC && (RARC as any).key === key) return RARC.m;
  const g = new Map<string, Item[]>(); for (const i of items) (g.get(collKey(i)) || g.set(collKey(i), []).get(collKey(i))!).push(i);
  const out = new Map<string, { score: number; rank: number; pct: number }>();
  for (const [, l] of g) { if (l.length < 5) continue; const r = NP.rarity(l.map(i => ({ id: i.id, meta: { attrs: ((NF.meta.get(i.id) as Meta | null)?.attrs || []).map(a => ({ trait_type: a.k, value: a.v })) } }))); if (![...r.values()].some(x => x.score !== l.length)) continue; for (const [id, v] of r) out.set(id, v); }
  RARC = { n: items.length, m: out }; (RARC as any).key = key; return out;
};
function proEnhance() {
  try { const d = localStorage.getItem('nm.dens'); if (d && !NF.dens) { NF.dens = +d; document.documentElement.style.setProperty('--nfmin', d + 'px'); } } catch {}
  const items = visItems(), sales: Act[] = (NF.act as Act[]).filter(a => a.sale).slice(0, 14), cols = collections().sort((a, b) => b.vol - a.vol || b.list.length - a.list.length).slice(0, 12), by = new Map(items.map(i => [i.id, i] as const));
  const tick = sales.length ? `<div class="nftick"><span class="nftk_l">LIVE SALES</span><div class="nftk_r"><div class="nftk_t">${[...sales, ...sales].map(s => { const it = by.get(s.nft); return `<span class="nftk_i" onclick="window.nm.open('${s.nft}')"><b>${esc(it ? nameOf(it) : 'NFT')}</b> sold for <b>${esc(s.amt)}</b> <small class="mut">${ago(s.ms)}</small></span>`; }).join('')}</div></div></div>` : '';
  const chips = `<div class="nfchips"><button class="${!NF.coll ? 'on' : ''}" onclick="window.nm.collf('')">All collections</button>${cols.map(c => `<button class="${NF.coll === c.k ? 'on' : ''}" onclick="window.nm.collf('${esc(c.k)}')">${esc(c.name)}<small>${c.list.length}</small></button>`).join('')}</div>`;
  let bar = '';
  if (NF.coll) { const c = collections().find(x => x.k === NF.coll); if (c) bar = `<div class="nfcbar"><div class="nfcb_i">${img(c.cover)}</div><div><b style="font-size:1.15rem">${esc(c.name)}</b><div class="nfcb_s"><span><small>Floor</small><b>${c.floor != null ? esc(fmt(c.floor)) + ' ' + esc(nat()) : '–'}</b></span><span><small>Items</small><b>${c.list.length}</b></span><span><small>Owners</small><b>${c.owners}</b></span><span><small>Listed</small><b>${c.listed}</b></span><span><small>Volume</small><b>${c.vol ? esc(fmt(c.vol)) : '–'}</b></span><span><small>Sales</small><b>${c.sales}</b></span></div></div></div>`; }
  setHtml('nm_pro', tick + chips + bar);
  const tr = $('nm_tr'); if (!tr) return;
  const pool = items.filter(i => !NF.coll || collKey(i) === NF.coll), tc = NP.traitCounts(pool.map(i => ({ id: i.id, meta: { attrs: ((NF.meta.get(i.id) as Meta | null)?.attrs || []).map(a => ({ trait_type: a.k, value: a.v })) } })));
  const keys = Object.keys(tc).filter(k => k && Object.keys(tc[k]).length > 1).slice(0, 12), act = Object.values(NF.traits || {}).reduce((n: number, a: any) => n + a.length, 0);
  if (NF.tab !== 'items' || !keys.length) { setHtml('nm_tr', ''); return; }
  setHtml('nm_tr', `<div style="margin-top:.7rem"><button class="sm ghost" onclick="window.nm.trOpen()">Traits${act ? ' (' + act + ')' : ''} ${NF.trOpen ? '▴' : '▾'}</button>${act ? '<button class="sm ghost" style="margin-left:.4rem" onclick="window.nm.traitsClear()">Clear traits</button>' : ''}${NF.trOpen ? `<div class="nftr">${keys.map(k => `<div><div class="k">${esc(k)}</div><div class="nftr_v">${Object.entries(tc[k]).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([v, n]) => `<button class="${((NF.traits || {})[k] || []).includes(v) ? 'on' : ''}" onclick="window.nm.trait(${JSON.stringify(k).replace(/"/g, '&quot;')},${JSON.stringify(v).replace(/"/g, '&quot;')})">${esc(v)}<small>${n}</small></button>`).join('')}</div></div>`).join('')}</div>` : ''}</div>`);
}
export const nmApi = {
  shareSoc(id: string) { ctx.closeModal(); if (id) (window as any).sc.shareNft(id); },
  fav(id: string) { const f = favs(), i = f.indexOf(id); if (i >= 0) f.splice(i, 1); else f.unshift(id); try { localStorage.setItem('nm.fav', JSON.stringify(f.slice(0, 500))); } catch {} paintMarket(); },
  trait(k: string, v: string) { const w: Record<string, string[]> = (NF.traits = NF.traits || {}); const a = w[k] || (w[k] = []), i = a.indexOf(v); if (i >= 0) a.splice(i, 1); else a.push(v); if (!a.length) delete w[k]; NF.page = 0; paintMarket(); },
  traitsClear() { NF.traits = {}; NF.page = 0; paintMarket(); },
  trOpen() { NF.trOpen = !NF.trOpen; paintMarket(); },
  collf(k: string) { NF.coll = NF.coll === k ? '' : k; NF.traits = {}; NF.tab = 'items'; NF.page = 0; paintMarket(); },
  dens(v: string) { NF.dens = +v; try { localStorage.setItem('nm.dens', v); } catch {} document.documentElement.style.setProperty('--nfmin', v + 'px'); },
  tab(k: string) { NF.tab = k; NF.page = 0; paint(); },
  search(v: string) { NF.q = v; NF.page = 0; paintMarket(); },
  sort(v: string) { const [k, d] = v.split(':'); NF.sort = k; NF.sdir = +d || 1; NF.page = 0; paintMarket(); },
  fl(k: string, v: string) { (NF as any)[k] = k === 'per' ? +v : v; NF.page = 0; paintMarket(); },
  reset() { Object.assign(NF, { q: '', st: 'all', pmin: '', pmax: '', coll: '', sort: 'new', sdir: -1, page: 0 }); const q = $('nm_q') as HTMLInputElement | null; if (q) q.value = ''; for (const [id, v] of [['nm_st', 'all'], ['nm_pmin', ''], ['nm_pmax', '']]) { const e = $(id) as HTMLInputElement | null; if (e) e.value = v; } paintMarket(); },
  cs(k: string) { if (NF.csort === k) NF.cdir = -NF.cdir; else { NF.csort = k; NF.cdir = k === 'name' ? 1 : -1; } paintMarket(); },
  csv() { const l = filtered(), q = (v: any) => '"' + String(v ?? '').replace(/"/g, '""') + '"'; const rows = [['Name', 'Collection', 'Price', 'Token', 'Owner', 'Royalty %', 'Serial', 'NFT ID']].concat(l.map((i: Item) => { const o = listingOf(i.id); return [nameOf(i), collName(NF.items.filter((x: Item) => collKey(x) === collKey(i))), o ? String(o.amt.v) : '', o ? o.amt.cur : '', i.owner, (i.fee / 1000).toFixed(1), String(i.serial), i.id]; })); const blob = new Blob([rows.map(r => r.map(q).join(',')).join('\n')], { type: 'text/csv' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'nfts.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); },
  hs(k: string) { if (NF.sort === k) NF.sdir = -NF.sdir; else { NF.sort = k; NF.sdir = k === 'new' || k === 'roy' ? -1 : 1; } NF.page = 0; paintMarket(); },
  view(v: string) { setView(v); paintMarket(); const m = $('mn'); if (m) paint(); },
  pg(p: number) { NF.page = Math.max(0, p); paintMarket(); $('nm_list')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); },
  full: (id: string) => fullscreen(id),
  nextFeat() { rotateFeat(); NF.featAt = Date.now(); },
  dback() { const p = NF.prev || { t: 'tab', v: 'nftmarket' }; if (p.t === 'coll') collPage(p.v); else (window as any).goTab(p.v); },
  coll(k: string) { if (!k) { NF.coll = ''; paintMarket(); return; } collPage(k); },
  items(k: string) { NF.coll = k; NF.tab = 'items'; NF.page = 0; paintMarket(); },
  refresh() { NF.histAt = 0; refresh(true); },
  open: (id: string) => detail(id),
  selMode(on: boolean) { NF.selMode = on; if (!on) NF.sel = new Set(); paintMine(); },
  pick(id: string) { const s: Set<string> = NF.sel || (NF.sel = new Set()); s.has(id) ? s.delete(id) : s.add(id); paintMine(); },
  pickAll() { NF.sel = new Set((NF.items as Item[]).filter(i => i.owner === me()).map(i => i.id)); paintMine(); },
  pickNone() { NF.sel = new Set(); paintMine(); },
  bulk(kind: string) {
    const n = (NF.sel as Set<string>)?.size || 0; if (!n) return;
    if (kind === 'list') ctx.modal(`<h2>List ${n} NFTs</h2><p class="mut">Every selected NFT is listed at the same price. Creator royalties are taken automatically on each sale.</p>${priceInput('bl_p')}<div class="row" style="margin-top:1rem"><button class="grow" onclick="window.closeModal()">Cancel</button><button class="pri acc grow" onclick="window.nm.doBulk('list',this)">List ${n}</button></div>`);
    else if (kind === 'send') ctx.modal(`<h2>Send ${n} NFTs</h2><p class="mut">Creates a free transfer offer for each one that only the receiver can accept.</p><input id="bl_to" placeholder="Receiver address (L… / T… / r…)"><div class="row" style="margin-top:1rem"><button class="grow" onclick="window.closeModal()">Cancel</button><button class="pri grow" onclick="window.nm.doBulk('send',this)">Send ${n}</button></div>`);
    else if (confirm(`Burn ${n} NFTs forever? This cannot be undone.`) && confirm(`Really burn ${n} NFTs? Last chance.`)) this.doBulk('burn', null as any);
  },
  burnPick() {
    const g = new Map<string, Item[]>();
    for (const i of (NF.items as Item[]).filter(i => i.owner === me())) { const k = collKey(i); if (!g.has(k)) g.set(k, []); g.get(k)!.push(i); }
    ctx.modal(`<h2>Burn a collection</h2><p class="mut">Destroys every NFT you own in that collection. Burned NFTs cannot be recovered. Pieces owned by other wallets stay.</p><div style="max-height:45vh;overflow:auto">${[...g].map(([k, l]) => `<div class="row" style="gap:.5rem;align-items:center;margin:.4rem 0"><span class="grow"><b>${esc(collName(l))}</b> <small class="mut">${l.length} owned</small></span><button class="sm dng" onclick="window.nm.burnColl('${k}')">Burn ${l.length}</button></div>`).join('')}</div><div class="row" style="margin-top:1rem"><button class="grow" onclick="window.closeModal()">Cancel</button></div>`);
  },
  burnColl(k: string) {
    const l = (NF.items as Item[]).filter(i => i.owner === me() && collKey(i) === k);
    if (!l.length) return;
    if ((prompt(`Burn all ${l.length} NFTs you own in "${collName(l)}" forever?\n\nType BURN to confirm.`) || '').trim() !== 'BURN') return ctx.toast('Nothing was burned');
    NF.sel = new Set(l.map(i => i.id));
    ctx.closeModal();
    void this.doBulk('burn', null);
  },
  async doBulk(kind: string, btn: HTMLButtonElement | null) {
    const ids = [...((NF.sel as Set<string>) || [])]; if (!ids.length) return;
    let base: any = {}, to = '';
    try {
      if (kind === 'list') base = { Amount: readAmt('bl_p', true) };
      if (kind === 'send') { to = ctx.toClassic((($('bl_to') as HTMLInputElement).value || '').trim()); }
    } catch (e: any) { return ctx.toast(e.message || 'Check the inputs', true); }
    if (btn) btn.disabled = true;
    let ok = 0, fail = ''; const bad: string[] = [];
    for (const id of ids) {
      const t: any = kind === 'burn' ? { TransactionType: 'NFTokenBurn', NFTokenID: id } : kind === 'list' ? { TransactionType: 'NFTokenCreateOffer', NFTokenID: id, Amount: base.Amount, Flags: 1 } : { TransactionType: 'NFTokenCreateOffer', NFTokenID: id, Amount: '0', Destination: to, Flags: 1 };
      let r: any = null;
      for (let n = 0; n < 3; n++) { try { r = await ctx.submit({ ...t, Account: me() }); } catch (e: any) { r = { ok: false, msg: String(e?.message || e) }; } if (r.ok || !/websocket|connecting|still in|closed|disconnect|not connected|timeout|threshold|socket|reach/i.test(r.msg || '')) break; await new Promise(x => setTimeout(x, 1500 * (n + 1))); }
      if (r.ok || (kind === 'burn' && /tecNO_ENTRY/.test(r.msg || ''))) ok++;   // already burned counts as done
      else { bad.push(id); fail = r.msg || 'rejected'; }   // one failure no longer stops the rest
      ctx.toast(`${ok} of ${ids.length} done…`);
    }
    ctx.closeModal(); ctx.toast(fail ? `${ok} done, ${bad.length} failed: ${fail}. The failed ones stay selected, tap again to retry.` : `✓ ${ok} NFTs ${kind === 'list' ? 'listed' : kind === 'send' ? 'offered for transfer' : 'burned'}`, !!fail);
    NF.sel = new Set(bad); NF.loadedAt = 0; NF.histAt = 0; await refresh(true);
  },
  async buy(offerId: string, btn: HTMLButtonElement) {
    const o = (NF.offers as Offer[]).find(x => x.id === offerId);
    if (!o) return ctx.toast('That listing is gone.', true);
    if (!confirm(`Buy for ${priceTxt(o.amt)}? Royalties are paid automatically.`)) return;
    tx({ TransactionType: 'NFTokenAcceptOffer', NFTokenSellOffer: offerId }, btn, 'NFT bought');
  },
  accept(offerId: string, sell: boolean, btn: HTMLButtonElement) {
    tx({ TransactionType: 'NFTokenAcceptOffer', ...(sell ? { NFTokenSellOffer: offerId } : { NFTokenBuyOffer: offerId }) }, btn, sell ? 'Done' : 'Offer accepted');
  },
  cancel(offerId: string, btn: HTMLButtonElement) {
    tx({ TransactionType: 'NFTokenCancelOffer', NFTokenOffers: [offerId] }, btn, 'Cancelled');
  },
  burn(id: string, btn: HTMLButtonElement) {
    if (!confirm('Burn this NFT forever?')) return;
    tx({ TransactionType: 'NFTokenBurn', NFTokenID: id }, btn, 'Burned');
  },
  list(id: string) {
    ctx.modal(`<h2>List for sale</h2><p class="mut">${esc(nameOf((NF.items as Item[]).find(i => i.id === id)!))}. The buyer pays the price; the creator royalty is taken automatically. Enter 0 to list it for free (the first person to take it gets it).</p>${priceInput('nl_p')}<label class="mut" style="font-size:.8rem;display:block;margin:.6rem 0 .2rem">Expires after (days, empty = never)</label><input id="nl_e" inputmode="decimal"><div class="row" style="margin-top:1rem"><button class="grow" onclick="window.closeModal()">Cancel</button><button class="pri acc grow" onclick="window.nm.doList('${id}',this)">List</button></div>`);
  },
  doList(id: string, btn: HTMLButtonElement) {
    try { tx({ TransactionType: 'NFTokenCreateOffer', NFTokenID: id, Amount: readAmt('nl_p', true), Flags: 1, ...expiry('nl_e') }, btn, 'Listed'); } catch (e: any) { ctx.toast(e.message, true); }
  },
  offer(id: string) {
    const i = (NF.items as Item[]).find(x => x.id === id)!;
    ctx.modal(`<h2>Make an offer</h2><p class="mut">Your offer stays open until the owner accepts or you cancel it. Cancelling is free.</p>${priceInput('no_p')}<label class="mut" style="font-size:.8rem;display:block;margin:.6rem 0 .2rem">Expires after (days, empty = never)</label><input id="no_e" inputmode="decimal"><div class="row" style="margin-top:1rem"><button class="grow" onclick="window.closeModal()">Cancel</button><button class="pri acc grow" onclick="window.nm.doOffer('${id}','${i.owner}',this)">Send offer</button></div>`);
  },
  doOffer(id: string, owner: string, btn: HTMLButtonElement) {
    try { tx({ TransactionType: 'NFTokenCreateOffer', NFTokenID: id, Amount: readAmt('no_p'), Owner: owner, Flags: 0, ...expiry('no_e') }, btn, 'Offer sent'); } catch (e: any) { ctx.toast(e.message, true); }
  },
  send(id: string) {
    ctx.modal(`<h2>Send NFT</h2><p class="mut">Creates a free transfer offer that only the receiver can accept (they claim it under My NFTs).</p><input id="ns_to" placeholder="Receiver address (L… / T… / r…)"><div class="row" style="margin-top:1rem"><button class="grow" onclick="window.closeModal()">Cancel</button><button class="pri acc grow" onclick="window.nm.doSend('${id}',this)">Send</button></div>`);
  },
  doSend(id: string, btn: HTMLButtonElement) {
    let to = '';
    try { to = ctx.toClassic(($('ns_to') as HTMLInputElement).value.trim()); } catch { return ctx.toast('That is not a valid address.', true); }
    tx({ TransactionType: 'NFTokenCreateOffer', NFTokenID: id, Amount: '0', Destination: to, Flags: 1 }, btn, 'Transfer offered');
  },
  /* ---- mint: full page ---- */
  mint() { nsApi.open($('mn') ? 'nfts' : 'nftmarket'); },
  redeemable() {
    if (!me()) return ctx.toast('Select or create a wallet first.', true);
    const from = $('mn') ? 'nfts' : 'nftmarket';
    if (!swapRoot('', 'nmr')) return;
    const paint = () => {
      const r = $('nmr'); if (!r) return;
      const ae = document.activeElement as HTMLElement | null; if (ae && /^(INPUT|SELECT)$/.test(ae.tagName) && r.contains(ae)) return;
      r.innerHTML = `<div class="card" style="margin-bottom:.8rem"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:.6rem"><div><div class="k" style="margin:0">Redeemable NFTs</div><div class="mut" style="font-size:.82rem;margin-top:.3rem">Design a PNG card, lock tokens behind it, burn to claim. Sell them for any token.</div></div><button onclick="window.goTab('${from}')">← Back</button></div></div>${Rd.html()}`;
    };
    Rd.mount(paint); paint();
  }
};

/** Upload one file to the network IPFS (the same storage NFT minting uses). Returns its CID. */
export async function ipfsAdd(blob: Blob, name: string): Promise<string> {
  const api = IP().api, fd = new FormData(); fd.append('file', blob, name);
  let r: Response;
  try { r = await fetch(`${api}/api/v0/add?pin=true&cid-version=1&raw-leaves=true`, { method: 'POST', body: fd, headers: { 'ngrok-skip-browser-warning': '1' } }); }
  catch { throw new Error('Cannot reach the picture storage on the LUMA node. Make sure the control panel is running with NFT storage started, then try again.'); }
  if (!r.ok) throw new Error('Picture storage answered ' + r.status + '. Try again in a moment.');
  const lines = (await r.text()).trim().split('\n'); const h = JSON.parse(lines[lines.length - 1]).Hash;
  if (!h) throw new Error('Picture storage did not return an address.'); return String(h);
}

/** open the mint studio with one image already loaded (used by Social: "Mint this picture as an NFT") */
export async function mintFromImage(file: File, name: string, back = 'social') {
  (window as any).goTab('nfts');
  for (let i = 0; i < 30 && !($('nm') || $('mn') || $('nms')); i++) await new Promise(r => setTimeout(r, 100));
  nsApi.open(back);
  ST.coll = ''; ST.pat = name || '{coll} {n}';
  await nsApi.add({ 0: file, length: 1, item: (k: number) => (k ? null : file), [Symbol.iterator]: function* () { yield file; } } as any);
}
