// LUMA faucet service: pays each activated wallet 0.00001 LUMA and 0.01 USD once per 24 hours, from the genesis wallet. LUMA Mainnet only.
//   GENESIS_SEED=s... NODE_URL=ws://127.0.0.1:6006 npm run faucet
// Safer: keep the master key offline and sign with a regular key:  GENESIS_ADDRESS=r... GENESIS_SEED=<regular key seed>
// The seed stays on this machine. Wallets prove ownership by signing a short message; they never send a key.
import * as xrpl from 'xrpl';
import { verify, deriveAddress } from 'ripple-keypairs';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import path from 'node:path';

const E = process.env;
const NETID = 4242, DAY = 86400e3;
const LUMA_DROPS = '10';                       // 0.00001 LUMA
const USD_VALUE = '0.01', USD_CODE = E.USD_CODE || 'USD';
const MAX_DAY = +(E.DAILY_MAX_CLAIMS || 500);  // network-wide ceiling per 24 h, because new wallets are free to make
const MAX_IP = +(E.IP_MAX_CLAIMS || 3), MAX_NET = +(E.NET_MAX_CLAIMS || 8);
const POW_BITS = +(E.POW_BITS || 16), POW_MAX = +(E.POW_MAX || 22);   // proof of work per claim: rises by itself when claims arrive fast or a network already claimed
const subnet = (ip: string) => { const v4 = ip.replace(/^::ffff:/, ''); return /^\d+\.\d+\.\d+\.\d+$/.test(v4) ? v4.split('.').slice(0, 3).join('.') : ip.split(':').slice(0, 3).join(':'); };
const leadBits = (b: Buffer) => { let n = 0; for (const x of b) { if (x === 0) { n += 8; continue; } n += Math.clz32(x) - 24; break; } return n; };
const CH = new Map<string, { addr: string; nonce: string; bits: number; ip: string; exp: number }>();
const PORT = +(E.FAUCET_PORT || 8092), HOST = E.FAUCET_HOST || '127.0.0.1';
const urls = (E.NODE_URL || 'ws://127.0.0.1:6006').split(',').map(x => x.trim()).filter(Boolean);   // tried in order until one connects
const file = E.FAUCET_FILE || path.join(os.homedir(), '.starsky-faucet.json');
if (!E.GENESIS_SEED) { console.error('Set GENESIS_SEED (it is read from the environment only, never put it in a file in this repository).'); process.exit(1); }
const signer = xrpl.Wallet.fromSeed(E.GENESIS_SEED);
const FROM = E.GENESIS_ADDRESS || signer.classicAddress;
const ISSUER = E.USD_ISSUER || FROM;

interface Claim { addr: string; at: number; ip: string; luma: boolean; usd: boolean; hashes: string[]; note?: string }
let claims: Claim[] = [];
try { claims = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e: any) { if (e.code !== 'ENOENT') { console.error('Cannot read ' + file + '. Fix or move it first, so nobody is paid twice.'); process.exit(1); } }
const save = () => { fs.writeFileSync(file + '.tmp', JSON.stringify(claims)); fs.renameSync(file + '.tmp', file); };

let client: xrpl.Client = new xrpl.Client(urls[0]);
let linking: Promise<void> | null = null;
function connectAny(): Promise<void> {   // one reconnect at a time; every caller waits for the same attempt
  if (linking) return linking;
  linking = (async () => {
    let last: any;
    for (let round = 0; round < 3; round++) {
      for (const u of urls) {
        const c = new xrpl.Client(u, { connectionTimeout: 8000 });
        try {
          await c.connect(); const old = client; client = c; try { old.removeAllListeners(); old.disconnect().catch(() => {}); } catch {}
          c.on('disconnected', () => { console.error('node link dropped, reconnecting'); setTimeout(() => { if (client === c || !client.isConnected()) void connectAny().catch(() => {}); }, 1000); });
          c.on('error', () => {});
          console.log('connected to node ' + u); return;
        } catch (e: any) { last = e; console.error('node ' + u + ': ' + String(e?.message || e)); try { c.removeAllListeners(); c.disconnect().catch(() => {}); } catch {} }
      }
      await new Promise(r => setTimeout(r, 1500));
    }
    throw last || new Error('no node answered');
  })().finally(() => { linking = null; });
  return linking;
}
const dead = (e: any) => /websocket|closed|disconnect|not connected|timeout|threshold|ECONN|socket/i.test(String(e?.message || e));
async function node(command: string, p: any = {}): Promise<any> {   // reads are safe to repeat: a dropped link is rebuilt and the read asked again
  let err: any;
  for (let i = 0; i < 4; i++) {
    try { if (!client.isConnected()) await connectAny(); return (await client.request({ command, ...p } as any)).result; }
    catch (e: any) { err = e; if (!dead(e) && client.isConnected()) throw e; try { client.disconnect().catch(() => {}); } catch {} await new Promise(r => setTimeout(r, 400 * (i + 1))); }
  }
  throw err;
}
setInterval(() => { node('ping').catch(() => {}); }, 20000);   // keeps the link warm and rebuilds it before anyone needs it
let netOk = 0;
async function mainnet() { if (Date.now() - netOk < 600e3) return; const id = (await node('server_info')).info.network_id; if (id !== NETID) throw new Error('This faucet runs on LUMA Mainnet only (network ' + NETID + ', node says ' + id + ').'); netOk = Date.now(); }
async function account(a: string) { try { return (await node('account_info', { account: a, ledger_index: 'validated' })).account_data; } catch (e: any) { if (/actNotFound|not found/i.test(String(e?.data?.error || e?.message))) return null; throw e; } }
async function usdLine(a: string) { const r = await node('account_lines', { account: a, peer: ISSUER, ledger_index: 'validated' }); return (r.lines || []).find((l: any) => l.currency === USD_CODE) || null; }

const recent = (since: number) => claims.filter(c => c.at > since && (c.luma || c.usd || c.note === 'pending'));
const lastOf = (a: string) => recent(Date.now() - DAY).filter(c => c.addr === a).pop();
function stats() {
  const paid = claims.filter(c => c.luma || c.usd), today = recent(Date.now() - DAY), days: Record<string, { n: number; luma: number; usd: number }> = {};
  for (let i = 29; i >= 0; i--) days[new Date(Date.now() - i * DAY).toISOString().slice(0, 10)] = { n: 0, luma: 0, usd: 0 };
  for (const c of paid) { const d = days[new Date(c.at).toISOString().slice(0, 10)]; if (d) { d.n++; if (c.luma) d.luma += Number(LUMA_DROPS) / 1e6; if (c.usd) d.usd += Number(USD_VALUE); } }
  return { claims: paid.length, wallets: new Set(paid.map(c => c.addr)).size, luma: paid.filter(c => c.luma).length * Number(LUMA_DROPS) / 1e6, usd: paid.filter(c => c.usd).length * Number(USD_VALUE), today: today.length, maxDay: MAX_DAY,
    days: Object.entries(days).map(([day, v]) => ({ day, ...v })), recent: paid.slice(-15).reverse().map(c => ({ addr: c.addr, at: c.at, luma: c.luma, usd: c.usd, hash: c.hashes[0] })) };
}
async function treasury() {
  const a = await account(FROM); let usd: number | null = null;
  if (ISSUER !== FROM) { const l = await usdLine(FROM); usd = l ? Number(l.balance) : 0; }
  return { address: FROM, luma: a ? Number(a.Balance) / 1e6 : 0, usd };   // usd null: genesis issues the token itself
}
async function status(addr: string) {
  await mainnet();
  const out: any = { ok: true, luma: Number(LUMA_DROPS) / 1e6, usd: Number(USD_VALUE), usdCode: USD_CODE, usdIssuer: ISSUER, treasury: await treasury(), stats: stats() };
  if (addr && xrpl.isValidClassicAddress(addr)) {
    const mine = claims.filter(c => c.addr === addr && (c.luma || c.usd)), last = lastOf(addr), active = !!(await account(addr));
    out.me = { active, line: active && !!(await usdLine(addr)), nextAt: last ? last.at + DAY : 0, claims: mine.length, luma: mine.filter(c => c.luma).length * out.luma, usd: mine.filter(c => c.usd).length * out.usd };
  }
  return out;
}
async function pay(to: string, Amount: any) {
  if (!client.isConnected()) await connectAny();
  const p: any = await client.autofill({ TransactionType: 'Payment', Account: FROM, Destination: to, Amount } as any);
  p.NetworkID = NETID;
  if (Number(p.Fee) > 1000) throw new Error('Network fee is unusually high');
  const s = signer.sign(p), r: any = await client.submitAndWait(s.tx_blob);
  return { ok: r.result.meta?.TransactionResult === 'tesSUCCESS', hash: s.hash, code: r.result.meta?.TransactionResult };
}
const used = new Set<string>();
let queue: Promise<any> = Promise.resolve();
const serial = <T>(f: () => Promise<T>): Promise<T> => { const r = queue.then(f, f); queue = r.catch(() => {}); return r; };
function powBits(ip: string) {
  const rate = recent(Date.now() - 3600e3).length, up = Math.min(4, Math.floor(Math.log2(1 + rate / 20)));
  const rep = recent(Date.now() - DAY).some(c => subnet(c.ip) === subnet(ip)) ? 2 : 0;
  return Math.min(POW_MAX, POW_BITS + up + rep);
}
function challenge(b: any, ip: string) {
  const addr = String(b.address || ''); if (!xrpl.isValidClassicAddress(addr)) throw new Error('Bad address');
  for (const [k, v] of CH) if (v.exp < Date.now()) CH.delete(k);
  if (CH.size > 5000) throw new Error('Busy, try again in a minute');
  const id = crypto.randomBytes(12).toString('hex'), nonce = crypto.randomBytes(16).toString('hex'), bits = powBits(ip);
  CH.set(id, { addr, nonce, bits, ip, exp: Date.now() + 300e3 }); return { ok: true, id, nonce, bits };
}
async function claim(b: any, ip: string) {
  const addr = String(b.address || ''), time = Number(b.time);
  if (!xrpl.isValidClassicAddress(addr)) throw new Error('Bad address');
  if (!(Math.abs(Date.now() - time) < 300000)) throw new Error('The request expired. Check this device clock and try again.');
  const msg = Buffer.from(`starsky-faucet:${NETID}:${addr}:${time}`).toString('hex').toUpperCase();
  let good = false; try { good = deriveAddress(String(b.publicKey)) === addr && verify(msg, String(b.signature), String(b.publicKey)); } catch {}
  if (!good) throw new Error('Signature does not match this wallet');
  const ch = CH.get(String(b.id || '')); CH.delete(String(b.id || ''));   // a challenge works once
  if (!ch || ch.exp < Date.now() || ch.addr !== addr) throw new Error('This claim request expired, start again');
  if (subnet(ch.ip) !== subnet(ip)) throw new Error('Your network changed during the claim, start again');
  if (!/^\d{1,24}$/.test(String(b.counter ?? '')) || leadBits(crypto.createHash('sha256').update(`${ch.nonce}|${addr}|${b.counter}`).digest()) < ch.bits) throw new Error('The proof of work was not valid, try again');
  if (used.has(b.signature)) throw new Error('This request was already used');
  used.add(b.signature);
  return serial(async () => {
    await mainnet();
    if (addr === FROM) throw new Error('The genesis wallet cannot claim from itself');
    if (!(await account(addr))) throw new Error('Activate this wallet first');
    if (lastOf(addr)) throw new Error('Already collected in the last 24 hours');
    const today = recent(Date.now() - DAY);
    if (today.length >= MAX_DAY) throw new Error('The faucet reached its limit for today');
    if (today.filter(c => subnet(c.ip) === subnet(ip)).length >= MAX_NET) throw new Error('Too many wallets from this network today');
    if (today.filter(c => c.ip === ip).length >= MAX_IP) throw new Error('Too many wallets from this network today');
    const line = await usdLine(addr);
    const c: Claim = { addr, at: Date.now(), ip, luma: false, usd: false, hashes: [], note: 'pending' };
    claims.push(c); save();   // recorded before paying: an unclear result is never paid a second time
    const results: any[] = [];
    const one = async (kind: 'luma' | 'usd', amount: any) => {
      try { const r = await pay(addr, amount); c[kind] = r.ok; if (r.ok) c.hashes.push(r.hash); results.push({ kind, ok: r.ok, hash: r.hash, error: r.ok ? undefined : r.code }); }
      catch (e: any) { c.note = 'check ' + kind; results.push({ kind, ok: false, error: String(e?.message || e) }); }
      save();
    };
    await one('luma', LUMA_DROPS);
    if (line) await one('usd', { currency: USD_CODE, issuer: ISSUER, value: USD_VALUE });
    else results.push({ kind: 'usd', ok: false, error: 'Add the USD trust line first' });
    if (!c.note?.startsWith('check')) delete c.note;
    if (!c.luma && !c.usd && !c.note) claims.splice(claims.indexOf(c), 1);   // the ledger refused both: allow another try
    save();
    return { ok: results.some(r => r.ok), results, error: results.some(r => r.ok) ? undefined : results[0].error };
  });
}


// ---------- LockSafe rewards: escrows locked for 365 days or more earn 10% of their USD value, paid in USD (1% fee on each collection) ----------
const REWARD_PCT = 10, REWARD_DAYS = 365, REWARD_FEE = 1, RIPPLE_EPOCH = 946684800;
const REWARD_DAY_MAX = Number(E.REWARD_DAILY_USD || 100000);   // ceiling for all collections together per 24 h
const rfile = E.REWARDS_FILE || path.join(path.dirname(file), 'faucet-rewards.json');
interface RPay { id: string; addr: string; at: number; gross: number; fee: number; net: number; hash?: string; note?: string }
let rpaid: RPay[] = [];
try { rpaid = JSON.parse(fs.readFileSync(rfile, 'utf8')); } catch (e: any) { if (e.code !== 'ENOENT') { console.error('Cannot read ' + rfile + '. Fix or move it first, so nobody is paid twice.'); process.exit(1); } }
const rsave = () => { fs.writeFileSync(rfile + '.tmp', JSON.stringify(rpaid)); fs.renameSync(rfile + '.tmp', rfile); };
const paidFor = (id: string) => rpaid.filter(x => x.id === id && (x.hash || x.note)).reduce((s, x) => s + x.gross, 0);   // an unclear payment counts as paid: never paid twice
async function lumaUsd(): Promise<number> {
  const r = await node('amm_info', { asset: { currency: 'LUMA' }, asset2: { currency: USD_CODE, issuer: ISSUER } });
  const a = r.amm, x = [a.amount, a.amount2], n = x.find((v: any) => typeof v === 'string'), u = x.find((v: any) => typeof v === 'object');
  const px = n && u && Number(n) > 0 ? Number(u.value) / (Number(n) / 1e6) : 0;
  if (!(px > 0)) throw new Error('No LUMA price right now');
  return px;
}
async function rewardsOf(addr: string) {
  const px = await lumaUsd(), out: any[] = [];
  let marker: any;
  for (let page = 0; page < 10; page++) {
    const r = await node('account_objects', { account: addr, type: 'escrow', ledger_index: 'validated', limit: 200, ...(marker ? { marker } : {}) });
    for (const o of r.account_objects || []) {
      if (typeof o.Amount !== 'string') continue;          // LUMA escrows only for now
      const end = o.FinishAfter || o.CancelAfter; if (!end) continue;
      const t = (await node('tx', { transaction: o.PreviousTxnID })), tj = t.tx_json || t;
      if (tj.TransactionType !== 'EscrowCreate' || tj.Account !== addr || !t.date) continue;
      const start = t.date, term = end - start, id = String(o.PreviousTxnID);
      if (term / 86400 < REWARD_DAYS - 1) continue;
      const value = Number(o.Amount) / 1e6 * px, total = value * REWARD_PCT / 100, pc = Math.min(1, Math.max(0, (Date.now() / 1000 - RIPPLE_EPOCH - start) / term));
      const earned = total * pc, paid = paidFor(id);
      out.push({ id, luma: Number(o.Amount) / 1e6, usdValue: value, total, earned, paid, collectable: Math.max(0, earned - paid), endsAt: (end + RIPPLE_EPOCH) * 1000 });
    }
    marker = r.marker; if (!marker) break;
  }
  return { px, pct: REWARD_PCT, days: REWARD_DAYS, fee: REWARD_FEE, items: out };
}
function proof(b: any, kind: string): string {
  const addr = String(b.address || ''), time = Number(b.time);
  if (!xrpl.isValidClassicAddress(addr)) throw new Error('Bad address');
  if (!(Math.abs(Date.now() - time) < 300000)) throw new Error('The request expired. Check this device clock and try again.');
  // the wallet signs a never-submitted transaction that carries the message: Sequence 0, no fee, so it cannot be used on the ledger
  const blob = String(b.blob || ''); let tx: any;
  try { tx = xrpl.decode(blob); } catch { throw new Error('Bad signature'); }
  const want = Buffer.from(`starsky-${kind}:${NETID}:${addr}:${time}`).toString('hex').toUpperCase();
  const memo = String(tx.Memos?.[0]?.Memo?.MemoData || '').toUpperCase();
  let good = false; try { good = tx.Account === addr && tx.Sequence === 0 && String(tx.Fee) === '0' && memo === want && deriveAddress(tx.SigningPubKey) === addr && xrpl.verifySignature(blob); } catch {}
  if (!good) throw new Error('Signature does not match this wallet');
  if (used.has(blob)) throw new Error('This request was already used');
  used.add(blob);
  return addr;
}
async function rewardsCollect(b: any) {
  const addr = proof(b, 'reward');
  return serial(async () => {
    await mainnet();
    const info = await rewardsOf(addr), line = await usdLine(addr);
    if (!line) throw new Error('Add the USD trust line first');
    const items = info.items.filter(i => i.collectable >= 0.01);
    const gross = items.reduce((s, i) => s + i.collectable, 0);
    if (!(gross >= 0.01)) throw new Error('Nothing to collect yet');
    const todayUsd = rpaid.filter(x => x.at > Date.now() - DAY).reduce((s, x) => s + x.gross, 0);
    if (todayUsd + gross > REWARD_DAY_MAX) throw new Error('The rewards wallet reached its daily limit. Try again tomorrow.');
    const fee = gross * REWARD_FEE / 100, net = Math.floor((gross - fee) * 1e6) / 1e6;
    const t = await treasury(); if ((t.usd || 0) < net) throw new Error('The rewards wallet has no USD to pay with yet');
    const rec: RPay[] = items.map(i => ({ id: i.id, addr, at: Date.now(), gross: i.collectable, fee: i.collectable * REWARD_FEE / 100, net: i.collectable * (1 - REWARD_FEE / 100), note: 'pending' }));
    rpaid.push(...rec); rsave();   // recorded before paying
    try {
      const r = await pay(addr, { currency: USD_CODE, issuer: ISSUER, value: String(net) });
      if (r.ok) rec.forEach(x => { x.hash = r.hash; delete x.note; }); else rec.forEach(x => { x.note = 'failed ' + r.code; });
      rsave();
      if (!r.ok) { rpaid = rpaid.filter(x => !rec.includes(x)); rsave(); throw new Error('The ledger refused the payment (' + r.code + ')'); }
      return { ok: true, gross, fee, net, hash: r.hash, escrows: items.length };
    } catch (e: any) { if (!/ledger refused/.test(String(e?.message))) rec.forEach(x => { x.note = 'check payment'; }); rsave(); throw e; }
  });
}

http.createServer((req, res) => {
  const send = (code: number, j: any) => { res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type,ngrok-skip-browser-warning', 'access-control-allow-private-network': 'true', 'cache-control': 'no-store' }); res.end(JSON.stringify(j)); };
  if (req.method === 'OPTIONS') return send(204, {});
  const u = new URL(req.url || '/', 'http://x');
  // behind your own proxy set TRUST_PROXY=1 so the per-network limit sees the visitor, not the proxy
  const ip = (E.TRUST_PROXY ? String(req.headers['x-forwarded-for'] || '').split(',').pop()!.trim() : '') || req.socket.remoteAddress || '';
  const fail = (e: any) => send(400, { ok: false, error: String(e?.message || e) });
  if (req.method === 'GET' && u.pathname.endsWith('/api/faucet/status')) return void status(u.searchParams.get('addr') || '').then(j => send(200, j), fail);
  if (req.method === 'GET' && u.pathname.endsWith('/api/faucet/rewards')) { const a = u.searchParams.get('addr') || ''; return void Promise.resolve().then(async () => { if (!xrpl.isValidClassicAddress(a)) throw new Error('Bad address'); await mainnet(); return { ok: true, ...(await rewardsOf(a)), pool: (await treasury()).usd }; }).then(j => send(200, j), fail); }
  if (req.method === 'POST' && u.pathname.endsWith('/api/faucet/reward')) {
    let body = ''; req.on('data', d => { body += d; if (body.length > 8000) req.destroy(); });
    return void req.on('end', () => { Promise.resolve().then(() => rewardsCollect(JSON.parse(body))).then(j => send(200, j), fail); });
  }
  if (req.method === 'POST' && u.pathname.endsWith('/api/faucet/challenge')) {
    let body = ''; req.on('data', d => { body += d; if (body.length > 1000) req.destroy(); });
    return void req.on('end', () => { Promise.resolve().then(() => challenge(JSON.parse(body), ip)).then(j => send(200, j), fail); });
  }
  if (req.method === 'POST' && u.pathname.endsWith('/api/faucet/claim')) {
    let body = ''; req.on('data', d => { body += d; if (body.length > 4000) req.destroy(); });
    return void req.on('end', () => { Promise.resolve().then(() => claim(JSON.parse(body), ip)).then(j => send(200, j), fail); });
  }
  send(404, { ok: false, error: 'not found' });
}).listen(PORT, HOST, () => {
  console.log(`LUMA faucet on http://${HOST}:${PORT} paying from ${FROM}`);
  if (FROM === 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh' && !E.GENESIS_ADDRESS) console.log('WARNING: this is the standard genesis account. If its default seed still works, anyone can empty it. Set a private regular key and disable the master key.');
});
