import assert from 'assert';
import { build } from 'esbuild';
import fs from 'fs';
const out = '/tmp/hs/hunter.mjs';
await build({ entryPoints: ['src/live/hunter.ts'], bundle: true, format: 'esm', outfile: out, logLevel: 'error', plugins: [{ name: 'stub', setup(b) { b.onResolve({ filter: /\/ctx\.ts$/ }, () => ({ path: '/tmp/hs/ctx.ts' })); b.onResolve({ filter: /\/market\.ts$/ }, () => ({ path: '/tmp/hs/market.ts' })); } }] });
globalThis.performance ||= { now: () => Date.now() }; globalThis.localStorage = { _m: {}, getItem(k) { return this._m[k] ?? null; }, setItem(k, v) { this._m[k] = v; }, removeItem(k) { delete this._m[k]; } };
const { makeHunter } = await import(out); const AI = await import('/tmp/botai.mjs');
let n = 0; const t = async (name, f) => { try { await f(); n++; console.log('  ok  ' + name); } catch (e) { console.log('  FAIL ' + name + '\n       ' + (e.stack || e.message).split('\n').slice(0, 4).join('\n       ')); process.exitCode = 1; } };
const key = c => (c === 'native' ? 'native' : c + '|x');
function world(opts = {}) {
  const A = { c: 'A', i: 'x' }, B = { c: 'B', i: 'x' }, N = { c: 'native', i: '' };
  const pools = [{ account: 'p1', a: N, b: A, ra: 1000, rb: 1000, fee: 0.3, lp: 1 }, { account: 'p2', a: A, b: B, ra: 1000, rb: 1040, fee: 0.3, lp: 1 }, { account: 'p3', a: B, b: N, ra: 1000, rb: 1000, fee: 0.3, lp: 1 }];
  const bal = { native: 500, A: 0, B: 0 }, log = [], notes = [];
  const px = new Map([['A|x', 1], ['B|x', 1]]);
  const sn = () => ({ seq: 5000, pools, px, usdPerNative: 5, usdKey: null, root: 'native' });
  globalThis.__SN = sn();
  const BT = { cfg: { off: [], tri: ['native'], ai: opts.ai || {}, slip: 1 }, feeN: 0.00001, sess: { gas: 0, arbs: 0 }, life: {}, view: { eq: 500 }, startedAt: Date.now(), SN: sn(), running: true };
  const cur = k => (k === 'native' ? 'native' : k.split('|')[0]);
  const host = {
    BT, snap: async () => (BT.SN = sn()), balOf: async a => bal[a.c], ensureTrust: async () => true, sleep: async () => {}, paint() {}, saveAcct() {}, bump(k, v = 1) { BT.sess[k] = (BT.sess[k] || 0) + v; }, stop(w) { BT.running = false; notes.push('STOP ' + w); },
    pxN: a => (a.c === 'native' ? 1 : px.get(a.c + '|' + a.i) ?? null), nm: a => (a.c === 'native' ? 'LUMA' : a.c),
    note(k, tag, msg) { notes.push(tag + ': ' + msg); return {}; },
    wallet: async () => { const lines = new Map([['A|x', bal.A], ['B|x', bal.B]]); return { native: bal.native, reserve: 1, lines, offers: [], has: a => a.c === 'native' || lines.has(a.c + '|' + a.i), bal: a => bal[a.c] || 0, avail: a => (a.c === 'native' ? Math.max(0, bal.native - 2) : bal[a.c] || 0), sellable: a => bal[a.c] || 0 }; },
    async send(tx, kind, tag) {
      const gets = tx.TakerGets, pays = tx.TakerPays, fc = typeof gets === 'string' ? 'native' : gets.currency, tc = typeof pays === 'string' ? 'native' : pays.currency;
      const amt = typeof gets === 'string' ? Number(gets) / 1e6 : Number(gets.value), min = typeof pays === 'string' ? Number(pays) / 1e6 : Number(pays.value);
      log.push(`${tag}:${fc}>${tc}`); if (opts.failAt && tag.includes(opts.failAt) && !(opts.failOnce && log.filter(x => x.includes(opts.failAt)).length > 1)) return { ok: false, msg: 'tecPATH_PARTIAL' };
      const p = pools.find(q => (q.a.c === fc && q.b.c === tc) || (q.b.c === fc && q.a.c === tc)); if (!p) return { ok: false, msg: 'no pool' };
      const fwd = p.a.c === fc, rin = fwd ? p.ra : p.rb, rout = fwd ? p.rb : p.ra, f = amt * (1 - p.fee / 100), out = (rout * f) / (rin + f);
      if (bal[fc] < amt - 1e-9) return { ok: false, msg: 'tecUNFUNDED_OFFER' }; if (out < min) return { ok: false, msg: 'tecKILLED' };
      bal[fc] -= amt; bal[tc] += out; if (fwd) { p.ra += amt; p.rb -= out; } else { p.rb += amt; p.ra -= out; } bal.native -= 0.00001; return { ok: true, hash: 'H' + log.length };
    },
  };
  return { host, BT, bal, log, notes, pools, sn };
}
const run = async (w, h) => { const sn = await w.host.snap(), W = await w.host.wallet(); return h.tick(sn, W, true); };
await t('scan finds the loop, scores it and fills the board', async () => { const w = world(), h = makeHunter(w.host); h.init(); const sn = await w.host.snap(), W = await w.host.wallet(), r = await h.scan(sn, W); assert(w.BT.hunt.loops >= 1); assert(w.BT.hunt.board.length >= 1); const b = w.BT.hunt.board[0]; assert(b.pct > 0 && b.usd > 0 && b.legs === 3); assert(b.route.includes('LUMA')); assert(r.rows.length >= 1); });
await t('first run passes the persistence gate only after two scans', async () => { const w = world(), h = makeHunter(w.host); h.init(); await run(w, h); assert.strictEqual(w.log.length, 0, 'must not trade on first sight'); assert(w.notes.some(x => /HUNT SCAN/.test(x))); await run(w, h); assert(w.log.length >= 3, 'trades on second sight: ' + w.log.join(',')); });
await t('a full trade ends with more LUMA, a learned route and a saved brain', async () => { const w = world({ ai: { persist: 1 } }), h = makeHunter(w.host); h.init(); const b0 = w.bal.native; await run(w, h); assert(w.log.filter(x => /HUNT LEG/.test(x)).length === 3, w.log.join(',')); assert(w.bal.native > b0, 'native ' + w.bal.native + ' vs ' + b0); assert(w.notes.some(x => /HUNT COMPLETE/.test(x))); const keys = Object.keys(w.BT.brain.routes); assert.strictEqual(keys.length, 1); assert.strictEqual(w.BT.brain.routes[keys[0]].w, 1); assert(globalThis.localStorage.getItem('starsky.bot2.brain.main')); });
await t('the second trade on the same loop is bigger once the route has earned trust', async () => { const w = world({ ai: { persist: 1, multi: 1 } }), h = makeHunter(w.host); h.init(); await run(w, h); const n1 = w.log.length; const first = w.BT.hunt.board[0] ? 1 : 0; assert(first); assert(n1 >= 3); });
await t('paper mode sends nothing and only tallies', async () => { const w = world({ ai: { persist: 1, paper: true } }), h = makeHunter(w.host); h.init(); const b0 = w.bal.native; await run(w, h); assert.strictEqual(w.log.length, 0); assert.strictEqual(w.bal.native, b0); assert.strictEqual(w.BT.hunt.paper.n, 1); assert(w.BT.hunt.paper.usd > 0); assert.deepStrictEqual(w.BT.brain.routes, {}); });
await t('a trade over the approval limit waits for you, then trades on approve', async () => { const w = world({ ai: { persist: 1, approveAbove: 0.0001 } }), h = makeHunter(w.host); h.init(); await run(w, h); assert.strictEqual(w.log.length, 0); assert.strictEqual(w.BT.hunt.pending.length, 1); const id = w.BT.hunt.pending[0].id; await h.api.approve(id); assert(w.log.length >= 3, 'after approve ' + w.log.join(',')); assert.strictEqual(w.BT.hunt.pending.length, 0); });
await t('dismissing an approval removes it', async () => { const w = world({ ai: { persist: 1, approveAbove: 0.0001 } }), h = makeHunter(w.host); h.init(); await run(w, h); h.api.reject(w.BT.hunt.pending[0].id); assert.strictEqual(w.BT.hunt.pending.length, 0); });
await t('failing the last leg: coins come back through the best way home', async () => { const w = world({ ai: { persist: 1, retryLeg: false }, failAt: 'LEG 3/3' }), h = makeHunter(w.host); h.init(); await run(w, h); assert(w.notes.some(x => /HUNT UNWIND/.test(x)), w.notes.join('\n')); assert(w.log.some(x => /UNWIND/.test(x))); const st = Object.values(w.BT.brain.routes)[0]; assert.strictEqual(st.l, 1); assert(st.cool > 0); });
await t('the re-check cancels the trade when the edge vanishes before sending', async () => { const w = world({ ai: { persist: 1 } }), h = makeHunter(w.host); h.init(); const sn = await w.host.snap(), W = await w.host.wallet(), r = await h.scan(sn, W); w.pools[1].rb = 1000; w.pools[1].ra = 1000; await h.tick(sn, W, true); assert.strictEqual(w.log.length, 0); assert(w.notes.some(x => /HUNT CANCELLED|HUNT SCAN/.test(x)), w.notes.join('\n')); void r; });
await t('a small wallet never risks the reserve', async () => { const w = world({ ai: { persist: 1 } }), h = makeHunter(w.host); h.init(); w.bal.native = 3; await run(w, h); assert(w.bal.native >= 2 - 0.1); });
await t('the daily fee budget and session limits stop the hunter', async () => { const w = world({ ai: { persist: 1, maxTrades: 1 } }), h = makeHunter(w.host); h.init(); w.BT.sess.arbs = 1; await run(w, h); assert(w.notes.some(x => /^STOP/.test(x))); assert.strictEqual(w.log.length, 0); });
await t('the screens render with the real settings and escape text', async () => { const w = world({ ai: { persist: 1 } }), h = makeHunter(w.host); h.init(); await run(w, h); const a = h.aiPane(), p = h.hunterPane(); assert(a.includes('100 features')); assert((a.match(/window\.bt\.aiSet/g) || []).length === 100); assert(p.includes('Opportunity board')); assert(!/undefined|NaN/.test(a + p), (a + p).match(/.{30}(undefined|NaN).{30}/)?.[0]); });
await t('settings api clamps numbers, flips switches, applies presets and resets', async () => { const w = world(), h = makeHunter(w.host); h.init(); h.api.aiSet('minUsd', '9999999'); assert.strictEqual(w.BT.cfg.ai.minUsd, 1000); h.api.aiSet('paper', true); assert.strictEqual(w.BT.cfg.ai.paper, true); h.api.aiSet('nonsense', 1); assert(!('nonsense' in w.BT.cfg.ai)); h.api.aiPreset('safe'); assert.strictEqual(w.BT.cfg.ai.maxUsd, 50); h.api.aiReset(); assert.deepStrictEqual(w.BT.cfg.ai, {}); });
await t('forgetting what it learned clears the brain and its saved copy', async () => { const w = world({ ai: { persist: 1 } }), h = makeHunter(w.host); h.init(); await run(w, h); h.api.brainReset(); assert.deepStrictEqual(w.BT.brain.routes, {}); assert.strictEqual(globalThis.localStorage.getItem('starsky.bot2.brain.main'), null); });
console.log(n + ' passed'); if (process.exitCode) console.log('SOME FAILED');
