// LUMA faucet service: pays each activated wallet 0.00001 LUMA and 0.01 USD once per 24 hours, from the genesis wallet. LUMA Mainnet only.
//   GENESIS_SEED=s... NODE_URL=ws://127.0.0.1:6006 npm run faucet
// Safer: keep the master key offline and sign with a regular key:  GENESIS_ADDRESS=r... GENESIS_SEED=<regular key seed>
// The seed stays on this machine. Wallets prove ownership by signing a short message; they never send a key.
import * as xrpl from 'xrpl';
import { verify, deriveAddress } from 'ripple-keypairs';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const E = process.env;
const NETID = 4242, DAY = 86400e3;
const LUMA_DROPS = '10';                       // 0.00001 LUMA
const USD_VALUE = '0.01', USD_CODE = E.USD_CODE || 'USD';
const MAX_DAY = +(E.DAILY_MAX_CLAIMS || 500);  // network-wide ceiling per 24 h, because new wallets are free to make
const MAX_IP = +(E.IP_MAX_CLAIMS || 5);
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
async function connectAny() {
  let last: any;
  for (const u of urls) {
    const c = new xrpl.Client(u, { connectionTimeout: 8000 });
    try { await c.connect(); try { client.disconnect().catch(() => {}); } catch {} client = c; console.log('connected to node ' + u); return; }
    catch (e: any) { last = e; console.error('node ' + u + ': ' + String(e?.message || e)); try { c.disconnect().catch(() => {}); } catch {} }
  }
  throw last || new Error('no node answered');
}
async function node(command: string, p: any = {}): Promise<any> {
  if (!client.isConnected()) await connectAny();
  return (await client.request({ command, ...p } as any)).result;
}
async function mainnet() { const id = (await node('server_info')).info.network_id; if (id !== NETID) throw new Error('This faucet runs on LUMA Mainnet only (network ' + NETID + ', node says ' + id + ').'); }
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
  const p: any = await client.autofill({ TransactionType: 'Payment', Account: FROM, Destination: to, Amount } as any);
  p.NetworkID = NETID;
  if (Number(p.Fee) > 1000) throw new Error('Network fee is unusually high');
  const s = signer.sign(p), r: any = await client.submitAndWait(s.tx_blob);
  return { ok: r.result.meta?.TransactionResult === 'tesSUCCESS', hash: s.hash, code: r.result.meta?.TransactionResult };
}
const used = new Set<string>();
let queue: Promise<any> = Promise.resolve();
const serial = <T>(f: () => Promise<T>): Promise<T> => { const r = queue.then(f, f); queue = r.catch(() => {}); return r; };
async function claim(b: any, ip: string) {
  const addr = String(b.address || ''), time = Number(b.time);
  if (!xrpl.isValidClassicAddress(addr)) throw new Error('Bad address');
  if (!(Math.abs(Date.now() - time) < 300000)) throw new Error('The request expired. Check this device clock and try again.');
  const msg = Buffer.from(`starsky-faucet:${NETID}:${addr}:${time}`).toString('hex').toUpperCase();
  let good = false; try { good = deriveAddress(String(b.publicKey)) === addr && verify(msg, String(b.signature), String(b.publicKey)); } catch {}
  if (!good) throw new Error('Signature does not match this wallet');
  if (used.has(b.signature)) throw new Error('This request was already used');
  used.add(b.signature);
  return serial(async () => {
    await mainnet();
    if (addr === FROM) throw new Error('The genesis wallet cannot claim from itself');
    if (!(await account(addr))) throw new Error('Activate this wallet first');
    if (lastOf(addr)) throw new Error('Already collected in the last 24 hours');
    const today = recent(Date.now() - DAY);
    if (today.length >= MAX_DAY) throw new Error('The faucet reached its limit for today');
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

http.createServer((req, res) => {
  const send = (code: number, j: any) => { res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type,ngrok-skip-browser-warning', 'access-control-allow-private-network': 'true', 'cache-control': 'no-store' }); res.end(JSON.stringify(j)); };
  if (req.method === 'OPTIONS') return send(204, {});
  const u = new URL(req.url || '/', 'http://x');
  // behind your own proxy set TRUST_PROXY=1 so the per-network limit sees the visitor, not the proxy
  const ip = (E.TRUST_PROXY ? String(req.headers['x-forwarded-for'] || '').split(',').pop()!.trim() : '') || req.socket.remoteAddress || '';
  const fail = (e: any) => send(400, { ok: false, error: String(e?.message || e) });
  if (req.method === 'GET' && u.pathname.endsWith('/api/faucet/status')) return void status(u.searchParams.get('addr') || '').then(j => send(200, j), fail);
  if (req.method === 'POST' && u.pathname.endsWith('/api/faucet/claim')) {
    let body = ''; req.on('data', d => { body += d; if (body.length > 4000) req.destroy(); });
    return void req.on('end', () => { Promise.resolve().then(() => claim(JSON.parse(body), ip)).then(j => send(200, j), fail); });
  }
  send(404, { ok: false, error: 'not found' });
}).listen(PORT, HOST, () => {
  console.log(`LUMA faucet on http://${HOST}:${PORT} paying from ${FROM}`);
  if (FROM === 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh' && !E.GENESIS_ADDRESS) console.log('WARNING: this is the standard genesis account. If its default seed still works, anyone can empty it. Set a private regular key and disable the master key.');
});
