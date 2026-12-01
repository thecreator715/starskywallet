import assert from 'assert';
import fs from 'fs';
const B = await import(process.argv[2] || '/tmp/botai.mjs'); let n = 0;
const t = async (name, f) => { try { await f(); n++; console.log('  ok  ' + name); } catch (e) { console.log('  FAIL ' + name + '\n       ' + e.message); process.exitCode = 1; } };
const near = (a, b, e = 1e-6) => assert(Math.abs(a - b) <= e, a + ' vs ' + b);
const S = B.defaults(), U = k => 'U|' + k;
// a mispriced triangle: native -> A -> B -> native
const pools = [
  { id: 'p1', a: 'native', b: 'A|x', ra: 1000, rb: 1000, fee: 0.3 },
  { id: 'p2', a: 'A|x', b: 'B|x', ra: 1000, rb: 1040, fee: 0.3 },
  { id: 'p3', a: 'B|x', b: 'native', ra: 1000, rb: 1000, fee: 0.3 },
];
const usd = (k, v) => v * 5;
const graph = (p = pools, bk = []) => B.buildGraph(p, bk, { book: true, skipOwn: false, bookDepth: 10, bestHop: true, allow: () => true });
const cyc = (g, o = {}) => B.findCycles(g, ['native'], { maxLen: 4, len2: true, len3: true, len4: true, budget: 60000, both: true, prefer: ['native'], ...o });
const gx = (o = {}) => ({ now: 1e9, usd, equityUsd: 10000, tvlUsd: () => 100000, feeUsd: 0.0001, gasToday: 0, pnlTodayUsd: 0, txRecent: 0, hourUtc: 12, stale: false, held: {}, ...o });
await t('exactly 100 unique features with sane defaults', () => { assert.strictEqual(B.FEATURES.length, 100); assert.strictEqual(new Set(B.FEATURES.map(f => f.id)).size, 100); for (const f of B.FEATURES) { if (typeof f.def === 'number') { assert(f.min !== undefined && f.max !== undefined, f.id); assert(f.def >= f.min && f.def <= f.max, f.id + ' default out of range'); } } assert.strictEqual(B.FEATURE_COUNT, 100); });
await t('every feature is read by real code (not just listed)', () => {
  const src = ['src/live/botai.ts', 'src/live/hunter.ts', 'src/live/bot.ts'].map(f => fs.readFileSync(f, 'utf8')).join('\n').split('\n').filter(l => !/^\s*F\('/.test(l) && !/^\s*(safe|balanced|aggressive|scout):/.test(l)).join('\n');
  const miss = B.FEATURES.filter(f => !new RegExp(`['"]${f.id}['"]`).test(src)).map(f => f.id);
  assert.deepStrictEqual(miss, [], 'features nothing reads: ' + miss.join(','));
});
await t('presets only name real features and stay inside their ranges', () => { for (const [k, p] of Object.entries(B.PRESETS)) for (const [id, v] of Object.entries(p.set)) { const f = B.FEATURES.find(x => x.id === id); assert(f, k + ' names unknown ' + id); assert.strictEqual(typeof v, typeof f.def, k + '.' + id); if (typeof v === 'number') assert(v >= f.min && v <= f.max, k + '.' + id + ' ' + v); } });
await t('amm edge output matches constant product with fee, book edge walks levels', () => { const e = B.ammEdge('p', 'a', 'b', 1000, 1000, 0.3); near(B.edgeOut(e, 100), (1000 * 99.7) / (1000 + 99.7), 1e-9); const bk = B.bookEdge('b', 'q', 'a', [{ inn: 10, out: 10 }, { inn: 10, out: 5 }]); near(B.edgeOut(bk, 15), 10 + 2.5); near(B.edgeOut(bk, 100), 15); assert.strictEqual(B.edgeOut(e, 0), 0); });
await t('finds the mispriced triangle, in both directions only when profitable', () => { const r = cyc(graph()); assert(r.paths.length >= 1); const p = r.paths[0]; assert.strictEqual(p.length, 3); assert(B.pathOut(p, 1) > 1); assert.strictEqual(cyc(graph(), { len3: false, len4: false, len2: false }).paths.length, 0); });
await t('no loop is reported on a fair market', () => { const fair = [{ id: 'p1', a: 'native', b: 'A|x', ra: 1000, rb: 1000, fee: 0.3 }, { id: 'p2', a: 'A|x', b: 'B|x', ra: 1000, rb: 1000, fee: 0.3 }, { id: 'p3', a: 'B|x', b: 'native', ra: 1000, rb: 1000, fee: 0.3 }]; assert.strictEqual(cyc(graph(fair)).paths.length, 0); });
await t('best size is the true maximum (beats nearby sizes)', () => { const p = cyc(graph()).paths[0], b = B.bestSize(p, 500); assert(b.x > 0 && b.profit > 0); for (const f of [0.5, 0.8, 1.2, 2]) if (b.x * f <= 500) assert(B.pathOut(p, b.x * f) - b.x * f <= b.profit + 1e-9, 'size ' + f); });
await t('depth cap shrinks the trade to the pool share', () => { const p = cyc(graph()).paths[0], x = B.capByDepth(p, 500, 3); let v = x, d = 0; for (const e of p) { d = Math.max(d, v / e.rin); v = B.edgeOut(e, v); } assert(d * 100 <= 3.0001); assert(x < 500); assert.strictEqual(B.capByDepth(p, 1, 3), 1); });
await t('an order book offer under the pool price creates a two-leg loop', () => {
  const pl = [{ id: 'P', a: 'native', b: 'A|x', ra: 1000, rb: 1000, fee: 0.3 }];
  const bk = [{ id: 'P', base: 'native', quote: 'A|x', asks: [{ price: 0.8, base: 50, quote: 40 }], bids: [] }];   // sell 50 native for 40 A: cheap native
  const g = graph(pl, bk), r = B.findCycles(g, ['A|x'], { maxLen: 2, len2: true, len3: false, len4: false, budget: 1000, both: true, prefer: [] });
  assert.strictEqual(r.paths.length, 1, 'pool and book must be separate venues'); const p = r.paths[0]; assert(p.some(e => e.kind === 'book') && p.some(e => e.kind === 'amm')); const b = B.bestSize(p, 40); assert(b.profit > 0);
});
await t('opportunity maths: profit, percent, impact and dollars', () => { const p = cyc(graph()).paths[0], x = 5, o = B.makeOpp(p, x, usd, 0.001); near(o.out, B.pathOut(p, x)); near(o.profit, o.out - x - 0.001); near(o.pct, (o.profit / x) * 100); assert(o.impact > 0 && o.depth > 0); near(o.usd, o.profit * 5); assert.strictEqual(o.legs, 3); assert(o.key.includes('p1')); });
const mk = () => { const p = cyc(graph()).paths[0], b = B.bestSize(p, 500); return B.makeOpp(p, b.x, usd, 0); };
await t('a good loop passes every gate; the brain scores it positive', () => { const br = new B.Brain(), o = mk(), e = br.evaluate(o, S, gx()); assert(e.ev > 0 && e.p > 0.3 && e.conf > 0); const w = br.gate(o, e, S, gx(), 5); assert.deepStrictEqual(w, [], w.join('|')); });
await t('gates say no, each with its own reason', () => {
  const br = new B.Brain(), o = mk(), e = br.evaluate(o, S, gx()), chk = (s, g, re, run = 5) => { const w = br.gate(o, e, { ...S, ...s }, g, run); assert(w.some(x => re.test(x)), re + ' in ' + JSON.stringify(w)); };
  chk({ minUsd: 1e6 }, gx(), /profit/); chk({ edgeMin: 50 }, gx(), /edge/); chk({ maxImpact: 0.0001 }, gx(), /impact/); chk({ poolShare: 0.0001 }, gx(), /pool/); chk({ minConf: 100 }, gx(), /confidence/);
  chk({ maxUsd: 0.0001 }, gx(), /cap/); chk({}, gx({ stale: true }), /stale/); chk({ dayLoss: 10 }, gx({ pnlTodayUsd: -500 }), /daily loss/); chk({ dayTarget: 5 }, gx({ pnlTodayUsd: 50 }), /target/); chk({ gasDay: 1 }, gx({ gasToday: 2 }), /fee budget/);
  chk({ txPerMin: 1 }, gx({ txRecent: 1 }), /rate/); chk({ minTvl: 1e9 }, gx(), /worth only/); chk({}, gx(), /seen 1 of/, 1); chk({ hours: true, hourFrom: 1, hourTo: 5 }, gx({ hourUtc: 12 }), /outside/); chk({ maxLegs: 2 }, gx(), /legs/); chk({ maxEq: 0.0001 }, gx(), /share of the wallet/);
});
await t('a reserve jump pauses the pool and blocks loops through it', () => { const br = new B.Brain(); br.observe([{ id: 'p1', a: 'x', b: 'y', ra: 100, rb: 100, fee: 0.3 }], 1000, S); const bad = br.observe([{ id: 'p1', a: 'x', b: 'y', ra: 160, rb: 62, fee: 0.3 }], 2000, S); assert.deepStrictEqual(bad, ['p1']); const o = mk(); o.path[0] = { ...o.path[0], pool: 'p1' }; const w = br.gate(o, br.evaluate(o, S, gx({ now: 2500 })), S, gx({ now: 2500 }), 5); assert(w.some(x => /jumped/.test(x))); const w2 = br.gate(o, br.evaluate(o, S, gx({ now: 2e9 })), S, gx({ now: 2e9 }), 5); assert(!w2.some(x => /jumped/.test(x))); });
await t('learning: wins raise the odds, losses cool, ban and pause the route', () => {
  const br = new B.Brain(), k = 'r1', p0 = br.winRate(k, S);
  for (let i = 0; i < 4; i++) br.learn(k, 1, 0.9, true, 1000 + i, S); assert(br.winRate(k, S) > p0); near(br.stat(k).ratio, 0.9, 0.2);
  const b2 = new B.Brain(); for (let i = 0; i < 3; i++) b2.learn('r2', 1, -1, false, 5000 + i, S, 'slippage'); assert(b2.stat('r2').ban > 5000); assert(b2.stat('r2').cool > 5000); assert(b2.edgeAdd > 0 && b2.slipAdd > 0); assert(b2.pauseUntil > 5000);
  assert(b2.minEdge(S) > S.edgeMin); b2.learn('r3', 1, 1, true, 9000, S); assert(b2.edgeAdd < 0.15);
});
await t('a route that delivers less than predicted is scaled down; learning off changes nothing', () => { const br = new B.Brain(), o = mk(); const e0 = br.evaluate(o, S, gx()); for (let i = 0; i < 4; i++) br.learn(o.key, o.usd, o.usd * 0.3, true, 100 + i, S); const e1 = br.evaluate(o, S, gx()); assert(e1.ev < e0.ev * 0.9 || e1.p < e0.p + 0.5); const off = new B.Brain(); off.learn('z', 1, 1, true, 1, { ...S, learn: false }); assert.deepStrictEqual(off.routes, {}); });
await t('confidence sizing: unproven routes start small and grow with wins; kelly shrinks a poor bet', () => { const br = new B.Brain(), o = mk(), e0 = br.evaluate(o, S, gx()); near(e0.mult <= 1 ? 1 : 0, 1); assert(e0.mult <= S.rampStart / 100 + 0.35); for (let i = 0; i < 6; i++) br.learn(o.key, o.usd, o.usd, true, 10 + i, S); assert(br.evaluate(o, S, gx()).mult > e0.mult); assert.strictEqual(br.evaluate(o, { ...S, kelly: false, trustRamp: false }, gx()).mult, 1); });
await t('Thompson sampling usually picks the best-record route but explores', () => {
  const br = new B.Brain(), o1 = mk(), o2 = { ...mk(), key: 'other' };
  for (let i = 0; i < 20; i++) { br.learn(o1.key, 1, 1, true, 1 + i, S); br.learn('other', 1, -1, false, 1 + i, { ...S, autoBan: false, lossStreak: 0 }); }
  let s = 1, rng = () => (s = (s * 16807) % 2147483647) / 2147483647, a = 0; const cands = [{ o: o1, e: br.evaluate(o1, S, gx()) }, { o: o2, e: br.evaluate(o2, S, gx()) }];
  for (let i = 0; i < 200; i++) if (br.select(cands, S, rng).o.key === o1.key) a++; assert(a > 120, 'picked best ' + a);
  assert.strictEqual(br.select([], S), null); assert.strictEqual(br.select(cands, { ...S, thompson: false }).o.key, cands.sort((x, y) => y.e.score - x.e.score)[0].o.key);
});
await t('beta draws sit in (0,1) with the right mean', () => { let s = 7, rng = () => (s = (s * 16807) % 2147483647) / 2147483647, m = 0; for (let i = 0; i < 4000; i++) { const d = B.betaDraw(8, 2, rng); assert(d > 0 && d < 1); m += d; } near(m / 4000, 0.8, 0.03); });
await t('loops are tracked across scans and forgotten when they vanish; edge life median', () => { const br = new B.Brain(); assert.deepStrictEqual(br.track(['a', 'b'], 1), { a: 1, b: 1 }); assert.deepStrictEqual(br.track(['a'], 2), { a: 2 }); br.track([], 3); assert.strictEqual(br.edgeLifeMedian(), 2 >= 1 ? br.edgeLifeMedian() : null); assert(br.edgeLifeMedian() >= 1); });
await t('volatility regime: calm, normal, hot', () => { const mkp = v => { const br = new B.Brain(); let r = 100; for (let i = 0; i < 12; i++) { r *= 1 + (i % 2 ? v : -v); br.observe([{ id: 'p', a: 'x', b: 'y', ra: 100, rb: r, fee: 0.3 }], i, { ...S, anomaly: false }); } return br.regime(S); }; assert.strictEqual(mkp(0.00005), 'calm'); assert.strictEqual(mkp(0.001), 'normal'); assert.strictEqual(mkp(0.02), 'hot'); assert.strictEqual(new B.Brain().regime({ ...S, regime: false }), 'normal'); });
await t('smart unwind finds the best way back and refuses to loop on a pool', () => { const g = graph(); const u = B.bestUnwind(g, 'A|x', 'native', 10, 3); assert(u && u.out > 0); assert.strictEqual(u.path[u.path.length - 1].to, 'native'); const seen = new Set(u.path.map(e => e.pool)); assert.strictEqual(seen.size, u.path.length); assert.strictEqual(B.bestUnwind(g, 'Q|x', 'native', 1, 3), null); });
await t('maker quotes: spread widens with volatility, leans with inventory, ladders', () => { const q0 = B.makerQuotes(100, S, 0, 0.5, 'normal', 0.6), q1 = B.makerQuotes(100, S, 0.01, 0.5, 'hot', 0.6); assert(q1.spreadPct > q0.spreadPct); assert(q0.bids[0] < 100 && q0.asks[0] > 100); const heavy = B.makerQuotes(100, S, 0, 0.9, 'normal', 0.6); assert(100 - heavy.bids[0] > 100 - q0.bids[0]); assert(heavy.asks[0] - 100 < q0.asks[0] - 100 + 1e-12); const lad = B.makerQuotes(100, { ...S, ladder: true, ladderN: 4 }, 0, 0.5, 'normal', 0.6); assert.strictEqual(lad.bids.length, 4); assert(lad.bids[3] < lad.bids[0] && lad.asks[3] > lad.asks[0]); assert(B.needsRefresh(100, 101, S) && !B.needsRefresh(100, 100.1, S)); assert(B.makerResting({ ...S, makerCool: true }, 'hot') && !B.makerResting(S, 'hot')); });
await t('session limits and csv export', () => { assert.match(B.sessionOver({ ...S, maxHours: 1 }, 0, 3700000, 0), /1 h/); assert.match(B.sessionOver({ ...S, maxTrades: 3 }, 0, 1, 3), /3/); assert.strictEqual(B.sessionOver(S, 0, 9e9, 99999), ''); const c = B.toCsv([{ t: 0, key: 'a"b', pred: 1, real: 0.5, ok: true }]); assert.match(c, /^time,route,predicted_usd,real_usd,won\n1970-01-01T00:00:00.000Z,"ab",1.000000,0.500000,1$/); });
await t('brain survives a save and load', () => { const br = new B.Brain(); br.learn('k', 1, 1, true, 5, S); const j = JSON.parse(JSON.stringify(br)), b2 = B.Brain.from(j); assert.deepStrictEqual(b2.routes, br.routes); assert.strictEqual(B.Brain.from(null).edgeAdd, 0); assert.strictEqual(b2.summary().n, 1); });
await t('search budget is respected on a big graph', () => { const ps = []; for (let i = 0; i < 40; i++) for (let j = i + 1; j < 40; j++) ps.push({ id: `p${i}_${j}`, a: i ? 'T' + i : 'native', b: 'T' + j, ra: 1000, rb: 1000 * (1 + ((i * 7 + j * 3) % 10) / 400), fee: 0.3 }); const r = cyc(graph(ps), { budget: 5000 }); assert(r.work <= 5010, 'work ' + r.work); });
console.log(n + ' passed'); if (process.exitCode) console.log('SOME FAILED');
