// AI Hunter: scans every pool and order book for profitable loops, picks the best one with the brain in botai.ts, and trades it leg by leg.
// Everything here either reads the ledger or sends a real signed transaction from the connected wallet. Paper mode sends nothing.
import { ctx } from './ctx.ts';
import * as M from './market.ts';
import * as AI from './botai.ts';
import { Asset, akey, amtTx, esc, fmt, fromKey, hexName, isNative, short, usd as usdFmt } from './util.ts';

export interface Host {
  BT: any;
  send(tx: any, kind: 'trade' | 'lp' | 'arb' | 'note' | 'warn', tag: string, msg: string, route?: string, size?: string): Promise<{ ok: boolean; msg?: string; hash?: string }>;
  note(kind: 'trade' | 'lp' | 'arb' | 'note' | 'warn', tag: string, msg: string, st?: 'pending' | 'ok' | 'fail' | 'info', route?: string, size?: string): any;
  balOf(a: Asset): Promise<number>;
  ensureTrust(a: Asset): Promise<boolean>;
  snap(force?: boolean): Promise<any>;
  wallet(): Promise<any>;
  pxN(a: Asset): number | null;
  nm(a: Asset): string;
  saveAcct(): void;
  bump(k: string, n?: number): void;
  sleep(ms: number): Promise<void>;
  paint(): void;
  stop(why: string): void;
}
export interface BoardRow { key: string; route: string; venues: string; pct: number; usd: number | null; x: number; start: string; p: number; conf: number; ev: number; legs: number; impact: number; why: string[]; blocked: string[]; ok: boolean; run: number }

export function makeHunter(h: Host) {
  const BT = h.BT;
  const BK = () => 'starsky.bot2.brain.' + ctx.netKey();
  const S = (): AI.Settings => ({ ...AI.defaults(), ...(BT.cfg.ai || {}) });
  const label = (k: string) => { try { return h.nm(fromKey(k)); } catch { return k; } };
  const routeName = (o: AI.Opp) => [o.start, ...o.path.map(x => x.to)].map(label).join(' → ');
  const isUsdKey = (k: string) => { try { const a = fromKey(k); return !isNative(a) && hexName(a.c).toUpperCase() === ctx.usdName().toUpperCase(); } catch { return false; } };
  const usdOf = (k: string, v: number): number | null => {
    const sn = BT.SN; if (!sn || sn.usdPerNative == null) return null;
    const p = k === 'native' ? 1 : sn.px.get(k); return p == null ? null : v * p * sn.usdPerNative;
  };
  const dayKey = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
  const startOfDay = () => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); return d.getTime(); };

  const init = () => {
    if (!BT.hunt) BT.hunt = { board: [] as BoardRow[], skipped: {} as Record<string, number>, pending: [] as any[], paper: { n: 0, usd: 0 }, loops: 0, work: 0, found: 0, scanAt: 0, hist: null as any, toasted: {} as Record<string, number>, gas: { day: dayKey(), v: 0, last: 0 }, books: { at: 0, list: [] as AI.BookIn[] }, g: null as any, busy: false, lastScanMs: 0, probes: 0 };
    if (!BT.brain) BT.brain = new AI.Brain();
    if (!BT.txTimes) BT.txTimes = [] as number[];
    if (!BT.placedMid) BT.placedMid = {} as Record<string, number>;
  };
  const loadBrain = () => { init(); try { const j = JSON.parse(localStorage.getItem(BK()) || 'null'); if (j) BT.brain = AI.Brain.from(j); } catch {} };
  const saveBrain = () => { try { if (AI.on(S(), 'saveBrain')) localStorage.setItem(BK(), JSON.stringify(BT.brain)); } catch {} };

  /* ---------- reading the market ---------- */
  async function readBooks(sn: any, s: AI.Settings, force: boolean): Promise<AI.BookIn[]> {
    const n = Math.round(AI.num(s, 'bookPairs'));
    if (!AI.on(s, 'book') || n <= 0) return [];
    if (!force && Date.now() - BT.hunt.books.at < 4000) return BT.hunt.books.list;
    const ranked = (sn.pools as M.PoolState[]).filter(p => !M.isOldUsd(p.a) && !M.isOldUsd(p.b) && p.ra > 0 && p.rb > 0)
      .map(p => ({ p, t: (usdOf(akey(p.a), p.ra) ?? 0) + (usdOf(akey(p.b), p.rb) ?? 0) || p.ra * p.rb })).sort((a, b) => b.t - a.t).slice(0, n);
    const depth = Math.round(AI.num(s, 'bookDepth'));
    const out: AI.BookIn[] = [];
    await Promise.all(ranked.map(async ({ p }) => {
      try {
        const mk: M.Market = { id: M.marketId(p.a, p.b), base: p.a, quote: p.b, label: h.nm(p.a) + '/' + h.nm(p.b), pool: p };
        const b = await M.book(mk, depth);
        if (b.asks.length || b.bids.length) out.push({ id: p.account, base: akey(p.a), quote: akey(p.b), asks: b.asks, bids: b.bids });
      } catch {}
    }));
    BT.hunt.books = { at: Date.now(), list: out };
    return out;
  }
  /** parallel pools between the same two assets: use whichever pays more at this size */
  function improveHops(path: AI.Edge[], x: number, g: Map<string, AI.Edge[]>): AI.Edge[] {
    const res = path.slice(); let v = x;
    for (let i = 0; i < res.length; i++) {
      const e = res[i]; let best = e, bo = AI.edgeOut(e, v);
      for (const q of g.get(e.from) || []) {
        if (q.to !== e.to || q.kind !== 'amm' || q === e) continue;
        if (res.some((r, j) => j !== i && r.pool === q.pool)) continue;
        const o = AI.edgeOut(q, v); if (o > bo) { best = q; bo = o; }
      }
      res[i] = best; v = bo;
    }
    return res;
  }

  /** one full scan: returns every loop worth a look, scored and gated */
  async function scan(sn: any, W: any, force = false) {
    init();
    const s = S(), br: AI.Brain = BT.brain, now = Date.now(), t0 = performance.now();
    const pools: AI.PoolIn[] = [], tvl = new Map<string, number>();
    for (const p of sn.pools as M.PoolState[]) {
      if (M.isOldUsd(p.a) || M.isOldUsd(p.b) || !(p.ra > 0 && p.rb > 0)) continue;
      const ka = akey(p.a), kb = akey(p.b);
      pools.push({ id: p.account, a: ka, b: kb, ra: p.ra, rb: p.rb, fee: p.fee });
      const ua = usdOf(ka, p.ra), ub = usdOf(kb, p.rb); if (ua != null && ub != null) tvl.set(p.account, ua + ub);
    }
    const anomalies = br.observe(pools, now, s) || [];
    for (const id of anomalies) h.note('warn', 'RESERVE JUMP', `A pool's reserves moved a lot between scans, so the hunter is leaving it alone for ${AI.num(s, 'anomalySec')}s.`, 'info', id.slice(0, 10));
    const books = await readBooks(sn, s, force);
    const allow = (k: string) => !BT.cfg.off.includes(k) && (!AI.on(s, 'stableOnly') || k === 'native' || isUsdKey(k));
    const g = AI.buildGraph(pools, books, { book: AI.on(s, 'book'), own: ctx.account() || undefined, skipOwn: AI.on(s, 'skipOwn'), bookDepth: Math.round(AI.num(s, 'bookDepth')), bestHop: AI.on(s, 'bestHop'), allow });
    BT.hunt.g = g;
    const held: string[] = []; for (const [k, v] of W.lines as Map<string, number>) if (v > 0 && g.has(k) && W.avail(fromKey(k)) > 0) held.push(k);
    let starts = AI.on(s, 'anybase') ? [...new Set([...(BT.cfg.tri as string[]), ...held, 'native'])] : (BT.cfg.tri as string[]).slice();
    starts = starts.filter(k => g.has(k) && allow(k) && W.avail(fromKey(k)) > 0);
    const cy = AI.findCycles(g, starts, { maxLen: Math.round(AI.num(s, 'maxLegs')), len2: AI.on(s, 'cyc2'), len3: AI.on(s, 'cyc3'), len4: AI.on(s, 'cyc4'), budget: Math.round(AI.num(s, 'maxIter')), both: AI.on(s, 'bothdir'), prefer: BT.cfg.tri });
    BT.hunt.loops = cy.paths.length; BT.hunt.work = cy.work;
    const eq = BT.view ? BT.view.eq * (sn.usdPerNative || 0) : 0, feeUsd = (sn.usdPerNative || 0) * BT.feeN;
    const day = startOfDay();
    const gx: AI.Gx = {
      now, usd: usdOf, equityUsd: eq, tvlUsd: id => tvl.get(id) ?? null, feeUsd, gasToday: BT.hunt.gas.v,
      pnlTodayUsd: br.hist.filter(x => x.t >= day).reduce((a, x) => a + x.real, 0), txRecent: (BT.txTimes as number[]).filter(t => now - t < 60000).length,
      hourUtc: new Date().getUTCHours(), stale: !pools.length, held: Object.fromEntries(W.lines), owner: ctx.account() || undefined,
    };
    const ranked = cy.paths.map(p => ({ p, prod: p.reduce((a, e) => a * e.spot, 1) })).sort((a, b) => b.prod - a.prod).slice(0, 320);
    const keys: string[] = [], rows: { o: AI.Opp; e: AI.Ev; run: number; blocked: string[] }[] = [];
    const evs: { o: AI.Opp; e: AI.Ev }[] = [];
    for (const { p } of ranked) {
      const startK = p[0].from, A = fromKey(startK), avail = W.avail(A), pxs = usdOf(startK, 1);
      let cap = avail; const rin0 = p[0].rin;
      if (!AI.on(s, 'reserveKeep') && isNative(A)) cap = Math.max(0, W.native - 0.5);
      if (pxs && AI.num(s, 'maxUsd') > 0) cap = Math.min(cap, AI.num(s, 'maxUsd') / pxs);
      if (pxs && eq > 0) cap = Math.min(cap, (eq * AI.num(s, 'maxEq') / 100) / pxs);
      cap = Math.min(cap, rin0 * 0.5);
      cap = AI.capByDepth(p, cap, AI.num(s, 'poolShare'));
      if (!(cap > 0)) continue;
      const pa = h.pxN(A), feeStart = AI.on(s, 'feeAware') ? (isNative(A) ? BT.feeN * p.length : pa ? (BT.feeN * p.length) / pa : 0) : 0;
      let x = AI.on(s, 'optSize') ? AI.bestSize(p, cap).x : Math.min(cap, rin0 * 0.02);
      if (!(x > 0)) continue;
      let path = p;
      if (AI.on(s, 'bestHop')) path = improveHops(p, x, g);
      const trial = (xx: number) => { const o = AI.makeOpp(path, xx, usdOf, feeStart); return { o, e: br.evaluate(o, s, gx) }; };
      let best = trial(x);
      if (AI.on(s, 'sizeLadder')) for (const f of [0.75, 0.5, 0.25]) { const t = trial(x * f); if (t.o.profit > 0 && t.e.score > best.e.score) best = t; }
      if (!(best.o.profit > 0)) continue;
      evs.push(best); keys.push(best.o.key);
    }
    const run = AI.on(s, 'track') || AI.on(s, 'persist') ? br.track(keys, now) : {};
    for (const { o, e } of evs) rows.push({ o, e, run: (run as any)[o.key] || 1, blocked: [] });
    const byKey = new Map<string, { o: AI.Opp; e: AI.Ev }>();
    const pass: { o: AI.Opp; e: AI.Ev }[] = [];
    for (const r of rows) {
      r.blocked = br.gate(r.o, r.e, s, gx, r.run);
      byKey.set(r.o.key, { o: r.o, e: r.e });
      if (!r.blocked.length) pass.push({ o: r.o, e: r.e });
    }
    rows.sort((a, b) => b.e.score - a.e.score);
    const boardN = Math.round(AI.num(s, 'boardN'));
    const board: BoardRow[] = rows.slice(0, boardN).map(r => ({ key: r.o.key, route: routeName(r.o), venues: r.o.venues, pct: r.o.pct, usd: r.o.usd, x: r.o.x, start: r.o.start, p: r.e.p, conf: r.e.conf, ev: r.e.ev, legs: r.o.legs, impact: r.o.impact, why: r.e.why, blocked: r.blocked, ok: !r.blocked.length, run: r.run }));
    const sk: Record<string, number> = {};
    for (const r of rows) for (const w of r.blocked) { const k = w.replace(/[0-9.$,%-]+/g, '#').replace(/\s+/g, ' '); sk[k] = (sk[k] || 0) + 1; }
    Object.assign(BT.hunt, { board, skipped: sk, scanAt: now, lastScanMs: Math.round(performance.now() - t0), found: rows.length });
    return { pass, byKey, rows, gx, s };
  }

  /* ---------- sending ---------- */
  async function sendLeg(W: any, s: AI.Settings, fromK: string, toK: string, amt: number, expect: number, slip: number, tag: string, route: string, cnt: { tx: number }): Promise<{ ok: boolean; got: number; err?: string }> {
    const acc = ctx.account() as string, from = fromKey(fromK), to = fromKey(toK);
    if (!(amt > 0) || !(expect > 0)) return { ok: false, got: 0, err: 'nothing to send' };
    const before = await h.balOf(to);
    const minOut = expect * (1 - (AI.on(s, 'minOut') ? slip : AI.num(s, 'slipCap')) / 100);
    const flags = (AI.on(s, 'limitSell') ? 0x00080000 : 0) | (AI.on(s, 'fok') ? 0x00040000 : 0x00020000);
    const tx = { TransactionType: 'OfferCreate', Account: acc, TakerGets: amtTx(from, amt), TakerPays: amtTx(to, minOut), Flags: flags };
    const msg = `${fmt(amt, 6)} ${label(fromK)} → ~${fmt(expect, 6)} ${label(toK)}`;
    cnt.tx++;
    let r = await h.send(tx, 'arb', tag, msg, route, `${fmt(amt, 6)} ${label(fromK)}`);
    if (!r.ok && AI.on(s, 'retryLeg') && !/tecUNFUNDED|tecNO_AUTH|tefPAST_SEQ|temBAD/i.test(r.msg || '')) {
      await h.sleep(900); cnt.tx++;
      r = await h.send(tx, 'arb', tag + ' RETRY', msg, route, `${fmt(amt, 6)} ${label(fromK)}`);
    }
    if (!r.ok) return { ok: false, got: 0, err: r.msg || 'rejected' };
    await h.sleep(AI.num(s, 'legDelay'));
    const got = AI.on(s, 'settle') ? (await h.balOf(to)) - before : expect * 0.999;
    if (!(got > 0)) return { ok: false, got: 0, err: 'the leg sent but no coins arrived (the offer did not cross)' };
    return { ok: true, got };
  }

  async function exec(o: AI.Opp, e: AI.Ev, s: AI.Settings, W: any): Promise<boolean> {
    const br: AI.Brain = BT.brain, c = BT.cfg, startA = fromKey(o.start), route = routeName(o), cnt = { tx: 0 };
    const slip = br.slip(s, c.slip);
    if (AI.on(s, 'trustFirst')) for (const ed of o.path) { const t = fromKey(ed.to); if (!isNative(t) && !W.has(t) && !(await h.ensureTrust(t))) { h.note('warn', 'HUNT SKIPPED', `Could not open a trust line for ${h.nm(t)}.`, 'info', route); return false; } }
    const b0 = await h.balOf(startA);
    let have = o.x, heldK = o.start, ok = true, err = '';
    const done: AI.Edge[] = [];
    for (let i = 0; i < o.path.length; i++) {
      const ed = o.path[i], out = AI.edgeOut(ed, have);
      const t = fromKey(ed.to); if (!isNative(t) && !W.has(t) && !(await h.ensureTrust(t))) { ok = false; err = 'no trust line'; break; }
      const r = await sendLeg(W, s, ed.from, ed.to, have, out, slip, `HUNT LEG ${i + 1}/${o.path.length}`, route, cnt);
      if (!r.ok) { ok = false; err = r.err || ''; break; }
      done.push(ed); h.bump('vol', (h.pxN(fromKey(ed.from)) || 0) * have);
      have = r.got * (isNative(t) ? 0.999 : 0.9995); heldK = ed.to;
    }
    if (!ok && heldK !== o.start) {
      if (AI.on(s, 'smartUnwind')) {
        const held = await h.balOf(fromKey(heldK)), amt = Math.min(have, held), u = amt > 0 && BT.hunt.g ? AI.bestUnwind(BT.hunt.g, heldK, o.start, amt, 3) : null;
        if (u) {
          h.note('warn', 'HUNT UNWIND', `A leg failed while holding ${label(heldK)}. Taking the best way back to ${label(o.start)} (${u.path.length} legs).`, 'info', route);
          let v = amt, at = heldK;
          for (let i = 0; i < u.path.length; i++) { const ed = u.path[i], out = AI.edgeOut(ed, v), r = await sendLeg(W, s, ed.from, ed.to, v, out, Math.max(slip, 2), `HUNT UNWIND ${i + 1}/${u.path.length}`, route, cnt); if (!r.ok) { h.note('warn', 'HUNT UNWIND', `The way back stopped at ${label(at)}; the coins stay in your wallet.`, 'info', route); break; } v = r.got * 0.9995; at = ed.to; }
        } else h.note('warn', 'HUNT UNWIND', `No safe way back from ${label(heldK)} was found; the coins stay in your wallet.`, 'info', route);
      } else h.note('warn', 'HUNT BROKEN', `A leg failed while holding ${label(heldK)}. Smart unwind is off, so the coins stay in your wallet.`, 'info', route);
    }
    const b1 = await h.balOf(startA), delta = b1 - b0, feesN = cnt.tx * BT.feeN;
    const gross = delta + (isNative(startA) ? feesN : 0);
    const realNetUsd = (usdOf(o.start, delta) ?? 0) - (isNative(startA) ? 0 : feesN * (BT.SN?.usdPerNative || 0));
    const win = ok && realNetUsd > 0;
    h.bump('arb', h.pxN(startA) != null ? gross * (h.pxN(startA) as number) : 0); if (ok) h.bump('arbs');
    br.learn(o.key, o.usd ?? 0, realNetUsd, ok, Date.now(), s, ok ? '' : err);
    br.fade(Date.now(), s); saveBrain(); h.saveAcct();
    h.note('arb', ok ? 'HUNT COMPLETE' : 'HUNT FAILED', ok ? `${route} returned ${realNetUsd >= 0 ? '+' : '-'}$${Math.abs(realNetUsd).toFixed(4)} after fees (predicted $${(o.usd ?? 0).toFixed(4)}).` : `${route}: ${err}`, win ? 'ok' : 'fail', route, `${fmt(o.x, 6)} ${label(o.start)}`);
    return ok;
  }

  /** the safety check, the size from the brain, the fresh re-read, then the trades */
  async function trade(c0: { o: AI.Opp; e: AI.Ev }, s: AI.Settings, sn: any, W: any, forced = false): Promise<boolean> {
    const br: AI.Brain = BT.brain;
    let { o, e } = c0;
    // size from confidence and trust
    if ((AI.on(s, 'kelly') || AI.on(s, 'trustRamp')) && e.mult < 1) {
      const fee = o.out - o.x - o.profit, x2 = o.x * e.mult; if (x2 > 0) o = AI.makeOpp(o.path, x2, usdOf, fee);
    }
    const pxs = h.pxN(fromKey(o.start)); const minN = Math.max(0.01, BT.feeN * 20);
    if (pxs != null && o.x * pxs < minN) { if (AI.on(s, 'explain')) h.note('note', 'HUNT SKIPPED', `${routeName(o)}: after sizing the trade is too small to be worth its fees.`); return false; }
    if (AI.on(s, 'explain')) h.note('arb', 'HUNT PICK', AI.explain(o, e, label), 'info', routeName(o));
    // the dollar alert
    const bt = AI.num(s, 'bigToast'); if (bt > 0 && (o.usd ?? 0) >= bt && Date.now() - (BT.hunt.toasted[o.key] || 0) > 300000) { BT.hunt.toasted[o.key] = Date.now(); h.note('warn', 'BIG EDGE', `${routeName(o)} is worth about $${(o.usd ?? 0).toFixed(2)}.`, 'info', routeName(o)); }
    // approvals
    const ap = AI.num(s, 'approveAbove');
    if (!forced && ap > 0 && (o.usd ?? 0) > ap && !AI.on(s, 'paper')) {
      if (!BT.hunt.pending.some((p: any) => p.key === o.key)) { BT.hunt.pending.push({ id: Date.now() + Math.random(), key: o.key, route: routeName(o), usd: o.usd ?? 0, x: o.x, start: o.start, ts: Date.now() }); h.note('warn', 'NEEDS APPROVAL', `${routeName(o)} is worth about $${(o.usd ?? 0).toFixed(2)}, over your $${ap} limit. Approve it in the Hunter tab.`, 'info', routeName(o)); }
      return false;
    }
    if (AI.on(s, 'paper')) { BT.hunt.paper.n++; BT.hunt.paper.usd += (o.usd ?? 0) * Math.max(0.2, Math.min(1, e.p)); h.note('arb', 'PAPER TRADE', `Would trade ${routeName(o)}: +$${(o.usd ?? 0).toFixed(4)} predicted. Nothing was sent.`, 'info', routeName(o), `${fmt(o.x, 6)} ${label(o.start)}`); return true; }
    // fresh read just before sending
    if (AI.on(s, 'requote')) {
      const fresh = await h.snap(true), W2 = (await h.wallet()) || W;
      const r2 = await scan(fresh, W2, true), again = r2.byKey.get(o.key);
      if (!again || !(again.o.profit > 0)) { h.note('warn', 'HUNT CANCELLED', `${routeName(o)} was gone when re-read, nothing was sent.`, 'info', routeName(o)); return false; }
      const keep = AI.num(s, 'requoteKeep') / 100, scaled = (again.o.x > 0 ? (o.x / again.o.x) : 1);
      const freshAtSize = AI.makeOpp(again.o.path, o.x, usdOf, o.profit >= 0 ? (o.out - o.x - o.profit) : 0);
      void scaled;
      if (freshAtSize.profit < o.profit * keep) { h.note('warn', 'HUNT CANCELLED', `${routeName(o)}: the edge shrank to ${((freshAtSize.profit / Math.max(1e-12, o.profit)) * 100).toFixed(0)}% of the prediction (you asked to keep ${(keep * 100).toFixed(0)}%). Nothing was sent.`, 'info', routeName(o)); return false; }
      o = { ...freshAtSize, usd: freshAtSize.usd }; W = W2; e = again.e;
    }
    return exec(o, e, s, W);
  }

  /* ---------- one engine tick for the Hunter strategy ---------- */
  async function tick(sn: any, W: any, canSwap: boolean) {
    init();
    const s = S(), now = Date.now();
    if (!canSwap) { h.note('warn', 'HUNT OFF', 'The hunter needs "Matching swaps" turned on in Safety.'); return; }
    // fee budget for the day
    const g = BT.hunt.gas, dk = dayKey(); if (g.day !== dk) { g.day = dk; g.v = 0; g.last = BT.sess.gas; }
    g.v += Math.max(0, BT.sess.gas - g.last); g.last = BT.sess.gas;
    const over = AI.sessionOver(s, BT.startedAt || now, now, BT.sess.arbs + BT.hunt.paper.n); if (over && BT.running) { h.stop(over); return; }
    const r = await scan(sn, W);
    const th = BT.brain.regime(s);
    if (!r.pass.length) {
      const b = BT.hunt.board[0];
      h.note('note', 'HUNT SCAN', `Checked ${BT.hunt.loops} loops across ${(sn.pools as any[]).length} pools${AI.on(s, 'book') ? ' and the order books' : ''} in ${BT.hunt.lastScanMs} ms (${th} market). ${b ? `Best: ${b.route} +${b.pct.toFixed(3)}%, held back: ${b.blocked[0] || 'none'}.` : 'No profitable loop right now.'}`);
      return;
    }
    let left = Math.round(AI.num(s, 'multi')), tried = new Set<string>(), W2 = W, pool = r.pass;
    while (left > 0 && pool.length) {
      const pick = BT.brain.select(pool, s);
      if (!pick) break;
      tried.add(pick.o.key); left--;
      await trade(pick, s, sn, W2);
      if (left > 0) { const sn2 = await h.snap(true); W2 = (await h.wallet()) || W2; const r2 = await scan(sn2, W2, true); pool = r2.pass.filter(x => !tried.has(x.o.key)); sn = sn2; }
    }
  }
  async function approve(id: number) {
    init(); const i = BT.hunt.pending.findIndex((p: any) => String(p.id) === String(id)); if (i < 0) return;
    const p = BT.hunt.pending.splice(i, 1)[0], s = S();
    try {
      const sn = await h.snap(true), W = await h.wallet(); if (!W) return;
      const r = await scan(sn, W, true), c = r.byKey.get(p.key);
      if (!c) { h.note('warn', 'APPROVAL EXPIRED', `${p.route} is no longer open.`); return; }
      await trade(c, s, sn, W, true);
    } catch (x: any) { h.note('warn', 'ENGINE', String(x?.message || x)); }
    saveBrain(); h.paint();
  }
  const reject = (id: number) => { init(); BT.hunt.pending = BT.hunt.pending.filter((p: any) => String(p.id) !== String(id)); };

  /** on start: read a handful of earlier ledgers to learn how often loops appear and how fast prices move */
  async function history() {
    init(); const s = S(); if (!AI.on(s, 'histScan') || BT.hunt.hist) return;
    BT.hunt.hist = { pts: 0, with: 0, best: 0, running: true };
    try {
      const sn0 = await h.snap(); const n = Math.round(AI.num(s, 'histPts')), step = Math.max(20, Math.floor(3000 / n));
      const br: AI.Brain = BT.brain; let pts = 0, withLoops = 0, best = 0;
      for (let i = n; i >= 1; i--) {
        const seq = sn0.seq - i * step; if (seq <= 0) continue;
        const sn: any = await M.snapshot(seq).catch(() => null); if (!sn || !sn.pools.length) continue;
        const pools: AI.PoolIn[] = (sn.pools as M.PoolState[]).filter(p => !M.isOldUsd(p.a) && !M.isOldUsd(p.b) && p.ra > 0 && p.rb > 0).map(p => ({ id: p.account, a: akey(p.a), b: akey(p.b), ra: p.ra, rb: p.rb, fee: p.fee }));
        br.observe(pools, Date.now(), { ...s, anomaly: false });
        const g = AI.buildGraph(pools, [], { book: false, skipOwn: false, bookDepth: 1, bestHop: false, allow: k => !BT.cfg.off.includes(k) });
        const cy = AI.findCycles(g, ['native'].filter(k => g.has(k)), { maxLen: 3, len2: true, len3: true, len4: false, budget: 20000, both: true, prefer: ['native'] });
        pts++; let pb = 0;
        for (const p of cy.paths.slice(0, 80)) { const b = AI.bestSize(p, p[0].rin * 0.01); if (b.x > 0) pb = Math.max(pb, (b.profit / b.x) * 100); }
        if (pb > 0.05) withLoops++; best = Math.max(best, pb);
        BT.hunt.hist = { pts, with: withLoops, best, running: true };
      }
      br.prev = {}; br.cool = {};
      BT.hunt.hist = { pts, with: withLoops, best, running: false };
      h.note('note', 'HISTORY', pts ? `Replayed ${pts} earlier ledgers: loops over 0.05% were open in ${withLoops} of them, the best ${best.toFixed(2)}%.` : 'Earlier ledgers could not be read from this node, so the hunter starts with no history.');
    } catch { BT.hunt.hist = { pts: 0, with: 0, best: 0, running: false }; }
    h.paint();
  }

  /* ---------- maker upgrades ---------- */
  const offerHas = (o: any, a: Asset) => { const k = (x: any) => (typeof x === 'string' ? 'native' : `${x.currency}|${x.issuer}`); return k(o.taker_gets) === akey(a) || k(o.taker_pays) === akey(a); };

  /* ---------- screens ---------- */
  const tabs = { hunter: () => hunterPane(), ai: () => aiPane() };
  function hunterPane(): string {
    init(); const s = S(), br: AI.Brain = BT.brain, H = BT.hunt, sm = br.summary();
    const rg = br.regime(s), rgc = rg === 'hot' ? '#ff5a5a' : rg === 'calm' ? 'var(--ok)' : '#f5a623';
    const tile = (k: string, v: string, sub = '') => `<div class="tile kvt"><div class="k">${k}</div><div class="big2" style="font-size:1.15rem">${v}</div><div class="mut" style="font-size:.75rem">${sub}</div></div>`;
    const life = br.edgeLifeMedian();
    let html = `<div class="row btlh"><div class="k" style="margin:0">◎ AI Hunter ${AI.on(s, 'regimeChip') ? `<span class="chip" style="color:${rgc}">${rg.toUpperCase()} MARKET</span>` : ''} ${AI.on(s, 'paper') ? '<span class="chip">PAPER MODE</span>' : ''}</div>
      <div class="row" style="gap:.5rem"><button class="sm ghost" onclick="window.bt.huntNow(this)">Scan now</button>${AI.on(s, 'csv') ? `<button class="sm ghost" onclick="window.bt.csv()">Export trades</button>` : ''}</div></div>
      <div class="mut sm" style="margin:.2rem 0 .7rem">Scans every pool and order book for loops that end with more than they start, solves the best size, scores the risk, and trades the best one only if every safety check passes. Switch the strategy to <b>AI Hunter</b> and press Start.</div>`;
    if (AI.on(s, 'summary')) html += `<div class="btgrid5" style="margin-bottom:.8rem">${tile('Loops open now', String(H.loops || 0), `${H.found || 0} worth scoring · ${H.lastScanMs || 0} ms`)}${tile('Win rate', sm.n ? (sm.winRate * 100).toFixed(0) + '%' : '–', `${sm.n} trades learned`)}${tile('Profit factor', sm.n ? (isFinite(sm.profitFactor) ? sm.profitFactor.toFixed(2) : '∞') : '–', 'wins over losses')}${tile('Average per trade', sm.n ? '$' + sm.avg.toFixed(4) : '–', 'after fees')}${tile('Loop lifetime', life != null ? life + ' scans' : '–', 'how long a loop stays open')}</div>`;
    if (AI.on(s, 'paper') || H.paper.n) html += `<div class="btbox"><b>Paper tally</b> <span class="mut sm">${H.paper.n} trades the hunter would have sent, about $${H.paper.usd.toFixed(4)} expected. Nothing was sent.</span></div>`;
    if (BT.hunt.pending.length) html += `<div class="btsub">Waiting for you</div>${BT.hunt.pending.map((p: any) => `<div class="btbox row btlh"><div><b>${esc(p.route)}</b><div class="mut sm">worth about $${p.usd.toFixed(2)} · found ${new Date(p.ts).toLocaleTimeString()}</div></div><div class="row" style="gap:.4rem"><button class="sm pri" onclick="window.bt.approve('${p.id}')">Approve and trade</button><button class="sm ghost" onclick="window.bt.reject('${p.id}')">Dismiss</button></div></div>`).join('')}`;
    if (AI.on(s, 'board')) {
      html += `<div class="btsub">Opportunity board</div>`;
      html += H.board.length ? `<div class="nwscroll"><table class="dxt"><thead><tr><th>Route</th><th class="r">Edge</th><th class="r">Profit</th><th class="r">Odds</th><th class="r">Conf.</th><th>Verdict</th></tr></thead><tbody>${H.board.map((b: BoardRow) => `<tr title="${esc(b.why.join(' · '))}"><td>${esc(b.route)}<div class="mut" style="font-size:.7rem">${esc(b.venues)} · ${b.legs} legs · size ${fmt(b.x, 4)} ${esc(label(b.start))}</div></td><td class="r">${b.pct >= 0 ? '+' : ''}${b.pct.toFixed(3)}%</td><td class="r">${b.usd != null ? '$' + b.usd.toFixed(4) : '–'}</td><td class="r">${(b.p * 100).toFixed(0)}%</td><td class="r">${b.conf}</td><td>${b.ok ? '<span class="chip">READY</span>' : `<span class="mut sm">${esc(b.blocked[0] || '')}${b.blocked.length > 1 ? ` +${b.blocked.length - 1}` : ''}</span>`}</td></tr>`).join('')}</tbody></table></div>` : `<div class="mut sm">${BT.running ? 'No profitable loop in the last scan.' : 'Press Scan now, or start the bot, to fill the board.'}</div>`;
    }
    if (AI.on(s, 'whyNot') && Object.keys(H.skipped).length) html += `<div class="btsub">Why loops were skipped</div><div class="btchips">${Object.entries(H.skipped as Record<string, number>).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `<span class="btchip on" style="cursor:default"><i></i>${esc(k)}<small>${n}</small></span>`).join('')}</div>`;
    if (AI.on(s, 'leader')) { const lb = br.leaderboard(k => k.split('>').map(x => x.slice(0, 6)).join('›'), 8); if (lb.length) html += `<div class="btsub">Route leaderboard</div><div class="nwscroll"><table class="dxt"><thead><tr><th>Route</th><th class="r">Trades</th><th class="r">Win</th><th class="r">Profit</th><th class="r">Delivers</th></tr></thead><tbody>${lb.map(r => `<tr><td class="mono">${esc(r.name)}</td><td class="r">${r.n}</td><td class="r">${(r.win * 100).toFixed(0)}%</td><td class="r">${r.pnl >= 0 ? '+' : '-'}$${Math.abs(r.pnl).toFixed(4)}</td><td class="r">${(r.ratio * 100).toFixed(0)}%</td></tr>`).join('')}</tbody></table></div>`; }
    if (AI.on(s, 'ratioChart') && br.hist.length >= 2) {
      const hs = br.hist.slice(-40), mx = Math.max(1e-9, ...hs.map(x => Math.max(Math.abs(x.pred), Math.abs(x.real)))), W = 300, Hh = 70, bw = W / hs.length;
      html += `<div class="btsub">Predicted (grey) against real (green or red)</div><svg viewBox="0 0 ${W} ${Hh}" style="width:100%;max-width:520px;height:90px;background:rgba(255,255,255,.03);border-radius:8px">${hs.map((x, i) => { const hp = (Math.abs(x.pred) / mx) * (Hh / 2 - 3), hr = (Math.abs(x.real) / mx) * (Hh / 2 - 3); return `<rect x="${(i * bw + 1).toFixed(1)}" y="${(Hh / 2 - (x.pred >= 0 ? hp : 0)).toFixed(1)}" width="${(bw / 2 - 1).toFixed(1)}" height="${hp.toFixed(1)}" fill="#8a93ad" opacity=".7"/><rect x="${(i * bw + bw / 2).toFixed(1)}" y="${(Hh / 2 - (x.real >= 0 ? hr : 0)).toFixed(1)}" width="${(bw / 2 - 1).toFixed(1)}" height="${hr.toFixed(1)}" fill="${x.real >= 0 ? '#3ddc84' : '#ff5a5a'}"/>`; }).join('')}<line x1="0" x2="${W}" y1="${Hh / 2}" y2="${Hh / 2}" stroke="#555" stroke-width=".5"/></svg>`;
    }
    if (H.hist) html += `<div class="mut sm" style="margin-top:.6rem">History scan: ${H.hist.running ? 'reading earlier ledgers…' : H.hist.pts ? `${H.hist.with} of ${H.hist.pts} earlier ledgers had a loop over 0.05% (best ${H.hist.best.toFixed(2)}%).` : 'no earlier ledgers were readable.'}</div>`;
    return html;
  }
  function aiPane(): string {
    init(); const s = S(), groups = [...new Set(AI.FEATURES.map(f => f.g))];
    const gdesc: Record<string, string> = { Find: 'Where loops come from', Size: 'How much to trade', Gates: 'When to say no', Learn: 'How the brain improves', Execute: 'How trades are sent', Maker: 'Smarter limit orders (all strategies that place orders)', Show: 'What you see' };
    const row = (f: AI.Feat) => {
      const v = s[f.id];
      const ctl = typeof f.def === 'boolean' ? `<input type="checkbox" ${v ? 'checked' : ''} onchange="window.bt.aiSet('${f.id}',this.checked)">` : `<span class="btnum"><input type="number" step="${f.step ?? 1}" min="${f.min ?? ''}" max="${f.max ?? ''}" value="${v}" onchange="window.bt.aiSet('${f.id}',this.value)">${f.u ? `<em>${esc(f.u)}</em>` : ''}</span>`;
      return `<label class="btfld" style="align-items:flex-start;gap:.8rem"><span style="flex:1"><b style="font-weight:600">${esc(f.n)}</b><br><small class="mut">${esc(f.d)}</small></span>${ctl}</label>`;
    };
    let html = `<div class="row btlh"><div class="k" style="margin:0">✦ AI settings <span class="mut sm">${AI.FEATURE_COUNT} features</span></div><button class="sm ghost" onclick="window.bt.aiReset()">Reset all</button></div>
      <div class="mut sm" style="margin:.2rem 0 .6rem">"AI" here means statistics that run in this browser: win-rate beliefs that update after every trade, a random draw that tries new routes, calibration of predicted against real profit, and volatility tracking. Nothing is sent anywhere, and every trade still has to pass your safety settings.</div>`;
    if (AI.on(s, 'presetBar')) html += `<div class="btchips" style="margin-bottom:.6rem">${Object.entries(AI.PRESETS).map(([k, p]) => `<button class="btchip" title="${esc(p.d)}" onclick="window.bt.aiPreset('${k}')"><i></i>${esc(p.name)}<small>${esc(p.d)}</small></button>`).join('')}<button class="btchip" onclick="window.bt.brainReset()"><i></i>Forget what it learned<small>routes, wins, losses</small></button></div>`;
    for (const g of groups) html += `<details class="btbox" ${g === 'Find' || g === 'Gates' ? 'open' : ''}><summary><b>${g}</b> <span class="mut sm">${gdesc[g] || ''} · ${AI.FEATURES.filter(f => f.g === g).length}</span></summary><div style="display:grid;gap:.7rem;margin-top:.7rem">${AI.FEATURES.filter(f => f.g === g).map(row).join('')}</div></details>`;
    return html;
  }
  /* ---------- API for the page ---------- */
  const api = {
    aiSet(id: string, v: string | boolean | number) {
      const f = AI.FEATURES.find(x => x.id === id); if (!f) return;
      BT.cfg.ai = BT.cfg.ai || {};
      if (typeof f.def === 'boolean') BT.cfg.ai[id] = !!v; else { const n = parseFloat(String(v)); if (!(n === n)) return; BT.cfg.ai[id] = AI.clampF(id, n); }
    },
    aiPreset(k: string) { const p = AI.PRESETS[k]; if (!p) return; BT.cfg.ai = { ...AI.defaults(), ...p.set }; },
    aiReset() { BT.cfg.ai = {}; },
    brainReset() { BT.brain = new AI.Brain(); BT.hunt && (BT.hunt.board = []); try { localStorage.removeItem(BK()); } catch {} },
    reject,
    approve,
    csv() {
      const txt = AI.toCsv(BT.brain.hist); try { const b = new Blob([txt], { type: 'text/csv' }), a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'starsky-hunter-trades.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); } catch {}
    },
    async scanNow(btn?: HTMLButtonElement) {
      if (btn) btn.disabled = true;
      try { const sn = await h.snap(true), W = await h.wallet(); if (!W) { h.note('warn', 'HUNT SCAN', 'The wallet is not funded on this network.'); return; } BT.W = W; await scan(sn, W, true); h.note('note', 'HUNT SCAN', `Checked ${BT.hunt.loops} loops in ${BT.hunt.lastScanMs} ms. ${BT.hunt.board[0] ? `Best: ${BT.hunt.board[0].route} +${BT.hunt.board[0].pct.toFixed(3)}%.` : 'No profitable loop right now.'}`); }
      catch (x: any) { h.note('warn', 'HUNT SCAN', String(x?.message || x)); }
      if (btn) btn.disabled = false; h.paint();
    },
  };
  void short; void usdFmt;
  return { S, scan, tick, history, loadBrain, saveBrain, init, offerHas, tabs, api, hunterPane, aiPane, usdOf };
}
