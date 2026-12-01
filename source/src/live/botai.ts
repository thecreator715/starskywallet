// AI Hunter brain for the trading bot. Pure maths and learning, no DOM and no network, so every part is unit tested.
// It finds loops (pool to pool, pool to order book), solves the best size, scores each loop for risk, and learns from what really happened.
// "AI" here means on-device statistics: Bayesian win rates, Thompson sampling, calibration of predicted against realised profit, and volatility regimes.
// Nothing is sent anywhere and nothing is bought on a guess: every trade still has to pass the safety gates below.

/* ================= feature registry: 100 settings, each one read by code in this file or in bot.ts ================= */
export type FVal = boolean | number;
export interface Feat { id: string; g: string; n: string; d: string; def: FVal; min?: number; max?: number; step?: number; u?: string }
const F = (id: string, g: string, n: string, d: string, def: FVal, min?: number, max?: number, step?: number, u?: string): Feat => ({ id, g, n, d, def, min, max, step, u });
export const FEATURES: Feat[] = [
  // ---- Find: where loops come from (1-16)
  F('cyc3', 'Find', 'Three-leg loops', 'Search A to B to C and back to A.', true),
  F('cyc4', 'Find', 'Four-leg loops', 'Also search loops through four pools.', true),
  F('cyc2', 'Find', 'Two-leg loops', 'Search the same pair across two venues, such as two pools, or a pool and the order book.', true),
  F('book', 'Find', 'Order book as a venue', 'Read resting offers and use them as legs of a loop, next to the pools.', true),
  F('anybase', 'Find', 'Start from any held asset', 'Begin loops from any token you hold, not only the chosen base coins.', true),
  F('bothdir', 'Find', 'Scan both directions', 'Test every loop forwards and backwards.', true),
  F('usdBoost', 'Find', 'Favour dollar loops', 'Rank loops that touch a dollar token slightly higher, because depegs are common there.', true),
  F('stableOnly', 'Find', 'Dollar tokens only', 'Only search loops made of dollar-coded tokens and LUMA.', false),
  F('bestHop', 'Find', 'Best pool per hop', 'When two pools link the same pair, use whichever pays more at your size.', true),
  F('optSize', 'Find', 'Exact best size', 'Solve the trade size that earns the most, instead of a fixed fraction.', true),
  F('sizeLadder', 'Find', 'Compare smaller sizes', 'Also score 25, 50 and 75 percent of the best size and keep the best risk-adjusted one.', true),
  F('maxIter', 'Find', 'Search budget', 'Most loop candidates examined per scan. Lower is lighter on the browser.', 60000, 2000, 300000, 1000),
  F('bookDepth', 'Find', 'Book depth read', 'Offers read per side of each order book.', 10, 3, 30, 1),
  F('bookPairs', 'Find', 'Order books per scan', 'How many of the deepest pairs get their book read each scan.', 10, 0, 40, 1),
  F('skipOwn', 'Find', 'Ignore my own offers', 'Never trade against offers you placed yourself.', true),
  // ---- Size: how much to trade (17-26)
  F('kelly', 'Size', 'Confidence sizing', 'Trade a bigger share of the best size when the loop is more likely to fill (Kelly style).', true),
  F('kellyFrac', 'Size', 'Kelly fraction', 'How much of the full Kelly size to use. Lower is gentler.', 40, 10, 100, 5, '%'),
  F('trustRamp', 'Size', 'Trust ramp', 'Start unproven routes with small probe trades and grow as they earn.', true),
  F('rampStart', 'Size', 'Probe size', 'Share of the best size used for a route with no history.', 25, 5, 100, 5, '%'),
  F('maxUsd', 'Size', 'Largest trade', 'Never put more than this many dollars into one loop. 0 means no limit.', 250, 0, 1000000, 10, '$'),
  F('maxEq', 'Size', 'Share of wallet', 'Largest share of your wallet value one loop may use.', 20, 1, 100, 1, '%'),
  F('poolShare', 'Size', 'Pool share cap', 'A trade may use at most this share of a pool\'s reserve on any leg.', 3, 0.1, 25, 0.1, '%'),
  F('multi', 'Size', 'Loops per scan', 'How many different loops may be traded in one scan, one after another.', 1, 1, 5, 1),
  F('rampGrow', 'Size', 'Trades to full size', 'Successful trades before a route is trusted at full size.', 4, 1, 20, 1),
  F('reserveKeep', 'Size', 'Keep the reserve', 'Never spend the coins your account must keep as its reserve.', true),
  // ---- Gates: when to say no (27-52)
  F('minUsd', 'Gates', 'Smallest profit', 'Skip loops that earn less than this after every fee.', 0.05, 0, 1000, 0.01, '$'),
  F('edgeMin', 'Gates', 'Smallest edge', 'Skip loops whose net profit is below this share of the trade.', 0.25, 0.01, 10, 0.01, '%'),
  F('maxImpact', 'Gates', 'Largest price impact', 'Skip loops whose combined price impact is above this.', 3, 0.1, 20, 0.1, '%'),
  F('minTvl', 'Gates', 'Smallest pool', 'Skip pools worth less than this many dollars.', 100, 0, 1e9, 50, '$'),
  F('maxLegs', 'Gates', 'Longest loop', 'Most legs allowed in one loop.', 4, 2, 4, 1),
  F('minConf', 'Gates', 'Smallest confidence', 'Skip loops the brain scores below this confidence.', 50, 0, 100, 5),
  F('persist', 'Gates', 'Must persist', 'A loop must show up on this many scans in a row before it is traded. Filters one-off blips.', 2, 1, 6, 1),
  F('feeAware', 'Gates', 'Count network fees', 'Subtract the network fee of every leg from the profit.', true),
  F('requote', 'Gates', 'Re-check before sending', 'Read the pools again just before trading and cancel if the edge has shrunk.', true),
  F('requoteKeep', 'Gates', 'Edge to keep', 'The re-check must still show at least this share of the predicted profit.', 70, 10, 100, 5, '%'),
  F('anomaly', 'Gates', 'Reserve jump guard', 'Pause a pool whose reserves jump suddenly, which can mean a pull or an attack.', true),
  F('anomalyPct', 'Gates', 'Jump size', 'A reserve change bigger than this between scans counts as a jump.', 25, 3, 90, 1, '%'),
  F('anomalySec', 'Gates', 'Jump pause', 'Seconds a pool stays paused after a jump.', 180, 10, 3600, 10, 's'),
  F('sanity', 'Gates', 'Price sanity check', 'Skip a pool whose price is far from its own recent average.', true),
  F('sanityPct', 'Gates', 'Sanity band', 'How far from the recent average counts as suspicious.', 30, 3, 90, 1, '%'),
  F('cooldown', 'Gates', 'Cool-off after a failure', 'Seconds a loop is left alone after it fails.', 90, 0, 3600, 10, 's'),
  F('autoBan', 'Gates', 'Auto-ban losers', 'Ban a loop for an hour after it loses three times in a row.', true),
  F('lossStreak', 'Gates', 'Loss streak pause', 'Pause the hunter after this many losing trades in a row. 0 turns it off.', 3, 0, 20, 1),
  F('pauseMin', 'Gates', 'Pause length', 'Minutes the hunter rests after a loss streak.', 5, 1, 240, 1, 'min'),
  F('dayLoss', 'Gates', 'Daily loss limit', 'Stop for the day after losing this many dollars. 0 means off.', 0, 0, 1e6, 1, '$'),
  F('dayTarget', 'Gates', 'Daily profit lock', 'Stop for the day after earning this many dollars. 0 means off.', 0, 0, 1e6, 1, '$'),
  F('txPerMin', 'Gates', 'Transactions per minute', 'Most transactions the hunter may send in a minute.', 12, 1, 60, 1),
  F('gasDay', 'Gates', 'Daily fee budget', 'Stop for the day after spending this many LUMA on fees. 0 means off.', 0, 0, 1e6, 0.01),
  F('hours', 'Gates', 'Trading hours', 'Only trade between these UTC hours. Equal hours mean always.', false),
  F('hourFrom', 'Gates', 'From hour (UTC)', 'First hour of the trading window.', 0, 0, 23, 1, 'h'),
  F('hourTo', 'Gates', 'To hour (UTC)', 'Hour the trading window ends.', 0, 0, 23, 1, 'h'),
  // ---- Learn: how the brain improves (53-70)
  F('learn', 'Learn', 'Learn from results', 'Keep each route\'s record of wins, losses and predicted against real profit.', true),
  F('thompson', 'Learn', 'Explore with Thompson sampling', 'Among the best few loops, pick by a random draw from each route\'s win record, so good routes win more often and new ones still get a chance.', true),
  F('topK', 'Learn', 'Candidates to compare', 'How many top loops take part in the draw.', 3, 1, 8, 1),
  F('calib', 'Learn', 'Calibrate predictions', 'Scale predicted profit by how much of it a route really delivered.', true),
  F('adaptEdge', 'Learn', 'Adaptive edge', 'Raise the smallest edge after losses and lower it again after wins.', true),
  F('adaptSlip', 'Learn', 'Adaptive slippage', 'Widen the slippage guard a little when fills miss, and tighten it after clean fills.', true),
  F('regime', 'Learn', 'Volatility regimes', 'Classify the market as calm, normal or hot from how fast pool prices move.', true),
  F('pauseHot', 'Learn', 'Be pickier when hot', 'In a hot market, ask for double the edge before trading.', true),
  F('volWin', 'Learn', 'Volatility memory', 'How many scans the volatility estimate remembers.', 30, 5, 200, 5),
  F('decay', 'Learn', 'Fade old results', 'Days after which old results count half as much.', 14, 1, 365, 1, 'days'),
  F('track', 'Learn', 'Track edge life', 'Measure how long each loop stays open, to learn how fast arbitrage disappears.', true),
  F('confidence', 'Learn', 'Confidence score', 'Give every loop a 0 to 100 confidence from fill odds, depth and record.', true),
  F('explain', 'Learn', 'Explain each choice', 'Write the reason a loop was traded or skipped into the log.', true),
  F('priorWin', 'Learn', 'Starting belief', 'Win chance assumed for a route with no history.', 60, 10, 95, 5, '%'),
  F('ban1h', 'Learn', 'Ban length', 'Minutes an auto-banned loop stays banned.', 60, 5, 1440, 5, 'min'),
  F('histScan', 'Learn', 'Scan recent history', 'On start, replay recent ledgers to see how often loops appeared.', true),
  F('histPts', 'Learn', 'History points', 'Ledgers sampled by the history scan.', 8, 3, 24, 1),
  F('saveBrain', 'Learn', 'Remember between visits', 'Save what the brain learned in this browser.', true),
  // ---- Execute: how trades are sent (71-82)
  F('minOut', 'Execute', 'Minimum out on every leg', 'Every leg carries a limit so it cannot fill far below the quote.', true),
  F('fok', 'Execute', 'Fill or kill', 'A leg either fills completely or not at all.', false),
  F('retryLeg', 'Execute', 'Retry a failed leg', 'Send a leg once more if it is rejected for a passing reason.', true),
  F('smartUnwind', 'Execute', 'Smart unwind', 'If a loop breaks halfway, find the best way back to the start asset.', true),
  F('legDelay', 'Execute', 'Pause between legs', 'Milliseconds between legs so each is settled before the next.', 600, 0, 5000, 100, 'ms'),
  F('paper', 'Execute', 'Paper mode', 'Do everything except send. Tracks what the trades would have earned.', false),
  F('approveAbove', 'Execute', 'Ask first above', 'Loops worth more than this many dollars wait for your approval. 0 means never ask.', 0, 0, 1e6, 1, '$'),
  F('settle', 'Execute', 'Confirm by balance', 'Measure the real result from the balance change, not from the reply.', true),
  F('trustFirst', 'Execute', 'Open trust lines first', 'Open any missing trust line before the first leg, not in the middle of a loop.', true),
  F('slipCap', 'Execute', 'Largest slippage', 'The adaptive guard never goes above this.', 2, 0.1, 10, 0.1, '%'),
  F('limitSell', 'Execute', 'Sell flag on legs', 'Mark each leg as a sell so the whole input is spent.', true),
  F('maxHours', 'Execute', 'Session length', 'Stop the hunter after this many hours. 0 means no limit.', 0, 0, 720, 1, 'h'),
  F('maxTrades', 'Execute', 'Trades per session', 'Stop the hunter after this many loops. 0 means no limit.', 0, 0, 100000, 1),
  // ---- Maker: smarter order-book making (83-90)
  F('dynSpread', 'Maker', 'Spread follows volatility', 'Widen limit orders when prices move fast and tighten them when calm.', true),
  F('spreadVol', 'Maker', 'Volatility weight', 'How strongly volatility widens the spread.', 40, 0, 200, 5, '%'),
  F('invSkew', 'Maker', 'Inventory skew', 'Quote a better price on the side that rebalances what you hold.', true),
  F('skewMax', 'Maker', 'Largest skew', 'Most the quotes may lean towards rebalancing.', 50, 0, 100, 5, '%'),
  F('ladder', 'Maker', 'Laddered orders', 'Place orders at several distances instead of one.', false),
  F('ladderN', 'Maker', 'Ladder steps', 'Orders on each side of the ladder.', 3, 2, 6, 1),
  F('driftRefresh', 'Maker', 'Refresh on drift', 'Cancel and replace orders when the pool price has moved by this much.', 0.5, 0.1, 10, 0.1, '%'),
  F('makerCool', 'Maker', 'Rest in hot markets', 'Place no new limit orders while the market is hot.', false),
  // ---- Show: what you see (91-100)
  F('board', 'Show', 'Opportunity board', 'A live list of the best loops with their profit, odds and reasons.', true),
  F('boardN', 'Show', 'Rows on the board', 'How many loops the board lists.', 10, 3, 30, 1),
  F('leader', 'Show', 'Route leaderboard', 'Rank routes by profit, win rate and delivered share.', true),
  F('ratioChart', 'Show', 'Predicted against real', 'A strip chart of predicted profit against what was delivered.', true),
  F('bigToast', 'Show', 'Alert on a big edge', 'Show a notice when a loop is worth more than this many dollars. 0 means off.', 5, 0, 1e6, 1, '$'),
  F('csv', 'Show', 'Export trades', 'Download the hunter\'s trades as a spreadsheet file.', true),
  F('summary', 'Show', 'Session summary', 'Win rate, profit factor and average profit for this session.', true),
  F('regimeChip', 'Show', 'Market mood chip', 'Show the calm, normal or hot market label.', true),
  F('whyNot', 'Show', 'Why not', 'List the loops that were skipped and the reason for each.', true),
  F('presetBar', 'Show', 'Quick presets', 'Safe, balanced, aggressive and scout presets for all of the above.', true),
];
export const FEATURE_COUNT = FEATURES.length;
export type Settings = Record<string, FVal>;
export const defaults = (): Settings => { const s: Settings = {}; for (const f of FEATURES) s[f.id] = f.def; return s; };
export const clampF = (id: string, v: number): number => { const f = FEATURES.find(x => x.id === id); if (!f) return v; return Math.max(f.min ?? -Infinity, Math.min(f.max ?? Infinity, v)); };
export const on = (s: Settings, id: string): boolean => (s[id] === undefined ? !!FEATURES.find(f => f.id === id)?.def : !!s[id]);
export const num = (s: Settings, id: string): number => { const v = s[id]; return typeof v === 'number' ? v : Number(FEATURES.find(f => f.id === id)?.def ?? 0) || 0; };
export const PRESETS: Record<string, { name: string; d: string; set: Settings }> = {
  safe: { name: 'Safe', d: 'Small trades, strict gates, slow to trust.', set: { minUsd: 0.25, edgeMin: 0.6, maxImpact: 1.5, maxUsd: 50, maxEq: 5, poolShare: 1, minConf: 70, persist: 3, kellyFrac: 25, rampStart: 15, multi: 1, cyc4: false, requoteKeep: 85, lossStreak: 2 } },
  balanced: { name: 'Balanced', d: 'The default mix of reach and caution.', set: defaults() },
  aggressive: { name: 'Aggressive', d: 'Bigger trades, wider reach, quicker trust.', set: { minUsd: 0.02, edgeMin: 0.12, maxImpact: 5, maxUsd: 1000, maxEq: 40, poolShare: 6, minConf: 35, persist: 1, kellyFrac: 80, rampStart: 50, multi: 3, rampGrow: 2, requoteKeep: 55, lossStreak: 5 } },
  scout: { name: 'Scout', d: 'Paper mode: finds and learns, sends nothing.', set: { paper: true, persist: 1, minUsd: 0, edgeMin: 0.05, minConf: 0 } },
};
/* ================= graph of venues ================= */
export interface Lv { inn: number; out: number }
export interface Edge { id: string; kind: 'amm' | 'book'; from: string; to: string; fee: number; rin: number; rout: number; lv?: Lv[]; pool: string; spot: number }
export const ammEdge = (id: string, from: string, to: string, rin: number, rout: number, feePct: number, pool = id): Edge => ({ id, kind: 'amm', from, to, fee: feePct, rin, rout, pool, spot: (rout / rin) * (1 - feePct / 100) });
export const bookEdge = (id: string, from: string, to: string, lv: Lv[], pool = id): Edge => ({ id, kind: 'book', from, to, fee: 0, rin: lv.reduce((a, l) => a + l.inn, 0), rout: lv.reduce((a, l) => a + l.out, 0), lv, pool, spot: lv.length ? lv[0].out / lv[0].inn : 0 });
export function edgeOut(e: Edge, x: number): number {
  if (!(x > 0)) return 0;
  if (e.kind === 'amm') { const f = x * (1 - e.fee / 100); return (e.rout * f) / (e.rin + f); }
  let left = x, out = 0;
  for (const l of e.lv || []) { if (left <= 0) break; const t = Math.min(left, l.inn); out += l.out * (t / l.inn); left -= t; }
  return out;
}
export const pathOut = (p: Edge[], x: number) => p.reduce((v, e) => edgeOut(e, v), x);
export interface PoolIn { id: string; a: string; b: string; ra: number; rb: number; fee: number }
export interface BookIn { id: string; base: string; quote: string; asks: { price: number; base: number; quote: number; owner?: string }[]; bids: { price: number; base: number; quote: number; owner?: string }[] }
/** pools and books to a directed graph; asks are bought with the quote, bids are sold into with the base */
export function buildGraph(pools: PoolIn[], books: BookIn[], o: { book: boolean; own?: string; skipOwn: boolean; bookDepth: number; bestHop: boolean; allow: (k: string) => boolean }): Map<string, Edge[]> {
  const raw: Edge[] = [];
  for (const p of pools) {
    if (!(p.ra > 0 && p.rb > 0) || !o.allow(p.a) || !o.allow(p.b)) continue;
    raw.push(ammEdge(p.id + '>', p.a, p.b, p.ra, p.rb, p.fee, p.id), ammEdge(p.id + '<', p.b, p.a, p.rb, p.ra, p.fee, p.id));
  }
  if (o.book) for (const b of books) {
    if (!o.allow(b.base) || !o.allow(b.quote)) continue;
    const ok = (x: { owner?: string }) => !(o.skipOwn && o.own && x.owner === o.own);
    const asks = b.asks.filter(ok).slice(0, o.bookDepth).map(l => ({ inn: l.quote, out: l.base })), bids = b.bids.filter(ok).slice(0, o.bookDepth).map(l => ({ inn: l.base, out: l.quote }));
    if (asks.length) raw.push(bookEdge(b.id + ':ask', b.quote, b.base, asks, b.id + '#bk'));
    if (bids.length) raw.push(bookEdge(b.id + ':bid', b.base, b.quote, bids, b.id + '#bk'));
  }
  const g = new Map<string, Edge[]>();
  for (const e of raw) { if (!(e.spot > 0)) continue; if (!g.has(e.from)) g.set(e.from, []); (g.get(e.from) as Edge[]).push(e); }
  void o.bestHop;
  return g;
}
export interface CycleOpt { maxLen: number; len2: boolean; len3: boolean; len4: boolean; budget: number; both: boolean; prefer: string[]; keep?: (path: Edge[]) => boolean }
/** every loop whose spot rates multiply to more than one (so some size can earn), each loop once */
export function findCycles(g: Map<string, Edge[]>, starts: string[], o: CycleOpt): { paths: Edge[][]; work: number } {
  const seen = new Map<string, Edge[]>(), pref = (s: string) => { const i = o.prefer.indexOf(s); return i < 0 ? 99 : i; };
  let work = 0;
  const lens = [o.len2 ? 2 : 0, o.len3 ? 3 : 0, o.len4 ? 4 : 0].filter(n => n && n <= o.maxLen);
  const maxL = Math.max(0, ...lens);
  for (const s of starts) {
    const path: Edge[] = [], used = new Set<string>([s]);
    const dfs = (at: string, prod: number) => {
      if (work > o.budget) return;
      for (const e of g.get(at) || []) {
        if (++work > o.budget) return;
        if (path.length && e.pool === path[path.length - 1].pool) continue;
        if (path.some(q => q.pool === e.pool && q.kind === e.kind && q.from === e.to)) continue;
        const p2 = prod * e.spot, n = path.length + 1;
        if (e.to === s) {
          if (lens.includes(n) && p2 > 1.0000001) {
            const loop = [...path, e];
            if (o.keep && !o.keep(loop)) continue;
            const ids = loop.map(x => x.id), k = ids.map((_, i) => ids.slice(i).concat(ids.slice(0, i)).join('|')).sort()[0], key = o.both ? k : k;
            const old = seen.get(key);
            if (!old || pref(s) < pref(old[0].from)) seen.set(key, loop);
          }
          continue;
        }
        if (n >= maxL || used.has(e.to)) continue;
        used.add(e.to); path.push(e); dfs(e.to, p2); path.pop(); used.delete(e.to);
      }
    };
    dfs(s, 1);
  }
  let paths = [...seen.values()];
  if (!o.both) { const sig = new Set<string>(); paths = paths.filter(p => { const rev = p.map(e => e.pool).reverse().join('|'), fwd = p.map(e => e.pool).join('|'); if (sig.has(rev)) return false; sig.add(fwd); return true; }); }
  return { paths, work };
}
/** the size that earns the most. profit is concave in size, so a ternary search finds it exactly */
export function bestSize(path: Edge[], budget: number): { x: number; out: number; profit: number } {
  const f = (x: number) => pathOut(path, x) - x;
  let lo = 0, hi = budget;
  if (!(hi > 0)) return { x: 0, out: 0, profit: 0 };
  for (let i = 0; i < 90; i++) { const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3; if (f(a) < f(b)) lo = a; else hi = b; }
  const x = (lo + hi) / 2, out = pathOut(path, x);
  return { x, out, profit: out - x };
}
/* ================= opportunity ================= */
export interface Opp {
  key: string; path: Edge[]; start: string; x: number; out: number; profit: number; pct: number; legs: number; impact: number; depth: number; usd: number | null;
  venues: string; note?: string;
}
export const routeKey = (path: Edge[]) => path.map(e => e.pool + (e.kind === 'book' ? ':' + e.id.slice(-3) : '')).join('>');
export function makeOpp(path: Edge[], x: number, usd: (k: string, v: number) => number | null, feeStart = 0): Opp {
  const out = pathOut(path, x), start = path[0].from;
  let impact = 0, depth = 0, v = x;
  for (const e of path) { const o = edgeOut(e, v), rate = v > 0 ? o / v : 0; impact += Math.max(0, 1 - rate / e.spot); depth = Math.max(depth, e.rin > 0 ? v / e.rin : 0); v = o; }
  const profit = out - x - feeStart;
  const u = usd(start, profit);
  return { key: routeKey(path), path, start, x, out, profit, pct: x > 0 ? (profit / x) * 100 : 0, legs: path.length, impact: impact * 100, depth: depth * 100, usd: u, venues: path.map(e => e.kind === 'book' ? 'book' : 'pool').join('/') };
}
/** the largest size (up to x) that keeps every leg under a share of its pool, found by bisection */
export function capByDepth(path: Edge[], x: number, sharePct: number): number {
  const deep = (s: number) => { let v = s, d = 0; for (const e of path) { d = Math.max(d, e.rin > 0 ? v / e.rin : 0); v = edgeOut(e, v); } return d * 100; };
  if (deep(x) <= sharePct) return x;
  let lo = 0, hi = x;
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (deep(m) <= sharePct) lo = m; else hi = m; }
  return lo;
}
/* ================= the brain ================= */
export interface RouteStat { n: number; w: number; l: number; pnl: number; ratio: number; last: number; cool: number; streak: number; ban: number; ts: number }
export interface Ev { p: number; conf: number; ev: number; lossIfFail: number; kelly: number; mult: number; score: number; why: string[] }
export interface Gx { now: number; usd: (k: string, v: number) => number | null; equityUsd: number; tvlUsd: (pool: string) => number | null; feeUsd: number; gasToday: number; pnlTodayUsd: number; txRecent: number; hourUtc: number; stale: boolean; held: Record<string, number>; owner?: string }
export class Brain {
  routes: Record<string, RouteStat> = {};
  vol: Record<string, { ev: number; n: number; last: number; avg: number }> = {};
  prev: Record<string, { ra: number; rb: number }> = {};
  cool: Record<string, number> = {};
  seen: Record<string, { first: number; ticks: number; last: number }> = {};
  edgeAdd = 0; slipAdd = 0; lossRun = 0; pauseUntil = 0; day = '';
  hist: { t: number; key: string; pred: number; real: number; ok: boolean }[] = [];
  life: Record<number, number> = {};
  toJSON() { return { routes: this.routes, edgeAdd: this.edgeAdd, slipAdd: this.slipAdd, hist: this.hist.slice(-120), vol: this.vol }; }
  static from(j: any): Brain { const b = new Brain(); if (j && typeof j === 'object') { b.routes = j.routes || {}; b.edgeAdd = +j.edgeAdd || 0; b.slipAdd = +j.slipAdd || 0; b.hist = Array.isArray(j.hist) ? j.hist : []; b.vol = j.vol || {}; } return b; }
  /** pool prices and reserves each scan: updates volatility and finds sudden reserve jumps */
  observe(pools: PoolIn[], now: number, S: Settings): string[] {
    const bad: string[] = [], win = Math.max(5, num(S, 'volWin')), k = 2 / (win + 1), jump = num(S, 'anomalyPct') / 100;
    for (const p of pools) {
      if (!(p.ra > 0 && p.rb > 0)) continue;
      const price = p.rb / p.ra, v = this.vol[p.id], old = this.prev[p.id];
      if (v && v.last > 0) { const r = Math.abs(Math.log(price / v.last)); v.ev = v.n ? v.ev * (1 - k) + r * k : r; v.n++; v.avg = v.avg ? v.avg * (1 - k) + price * k : price; v.last = price; }
      else this.vol[p.id] = { ev: 0, n: 0, last: price, avg: price };
      if (old && on(S, 'anomaly')) {
        const da = Math.abs(p.ra / old.ra - 1), db = Math.abs(p.rb / old.rb - 1);
        if (Math.max(da, db) > jump) { this.cool[p.id] = now + num(S, 'anomalySec') * 1000; bad.push(p.id); }
      }
      this.prev[p.id] = { ra: p.ra, rb: p.rb };
    }
    return bad;
  }
  marketVol(): number { const v = Object.values(this.vol).filter(x => x.n >= 3).map(x => x.ev).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : 0; }
  regime(S: Settings): 'calm' | 'normal' | 'hot' { if (!on(S, 'regime')) return 'normal'; const m = this.marketVol(); return m < 0.0004 ? 'calm' : m > 0.004 ? 'hot' : 'normal'; }
  /** how many scans in a row each loop has been open; loops that vanish are forgotten */
  track(keys: string[], now: number): Record<string, number> {
    const set = new Set(keys), out: Record<string, number> = {};
    for (const k of Object.keys(this.seen)) if (!set.has(k)) { const s = this.seen[k]; this.life[Math.min(60, s.ticks)] = (this.life[Math.min(60, s.ticks)] || 0) + 1; delete this.seen[k]; }
    for (const k of keys) { const s = this.seen[k] || (this.seen[k] = { first: now, ticks: 0, last: now }); s.ticks++; s.last = now; out[k] = s.ticks; }
    return out;
  }
  edgeLifeMedian(): number | null { const e = Object.entries(this.life).flatMap(([t, c]) => Array(Math.min(c, 50)).fill(+t)).sort((a, b) => a - b); return e.length ? e[Math.floor(e.length / 2)] : null; }
  stat(key: string): RouteStat { return this.routes[key] || { n: 0, w: 0, l: 0, pnl: 0, ratio: 1, last: 0, cool: 0, streak: 0, ban: 0, ts: 0 }; }
  /** win chance: Beta posterior mean with a prior set by "Starting belief" */
  winRate(key: string, S: Settings): number { const r = this.stat(key), p0 = num(S, 'priorWin') / 100, k = 3; return (r.w + p0 * k) / (r.n + k); }
  minEdge(S: Settings): number { let e = num(S, 'edgeMin'); if (on(S, 'adaptEdge')) e += this.edgeAdd; if (on(S, 'pauseHot') && this.regime(S) === 'hot') e *= 2; return e; }
  slip(S: Settings, base: number): number { return on(S, 'adaptSlip') ? Math.min(num(S, 'slipCap'), Math.max(0.1, base + this.slipAdd)) : base; }
  fillProb(o: Opp, S: Settings): number {
    let p = 0.93;
    p -= Math.min(0.4, o.impact / 100 * 6);                   // heavy impact fills worse
    p -= Math.min(0.25, o.depth / 100 * 3);                   // using a big share of a pool moves it under you
    p -= (o.legs - 2) * 0.04;                                  // every leg is another chance to miss
    const vol = Math.max(...o.path.map(e => this.vol[e.pool.replace(/#bk$/, '')]?.ev || 0), 0); p -= Math.min(0.2, vol * 25);
    if (o.path.some(e => e.kind === 'book')) p -= 0.05;        // resting offers can be taken first by someone else
    const wr = this.winRate(o.key, S); p = on(S, 'learn') ? p * (0.5 + wr / 2) / (0.5 + (num(S, 'priorWin') / 100) / 2) : p;
    return Math.max(0.02, Math.min(0.99, p));
  }
  evaluate(o: Opp, S: Settings, g: Gx): Ev {
    const why: string[] = [], r = this.stat(o.key), p = this.fillProb(o, S), usd = o.usd ?? 0;
    const calib = on(S, 'calib') && r.n >= 3 ? Math.max(0.2, Math.min(1.2, r.ratio)) : 1;
    const startUsd = g.usd(o.start, o.x) ?? 0, lossIfFail = g.feeUsd * o.legs + startUsd * (0.003 + o.impact / 100 * 0.5);
    const ev = p * usd * calib - (1 - p) * lossIfFail;
    const b = lossIfFail > 0 ? (usd * calib) / lossIfFail : 20;
    const kelly = Math.max(0, p - (1 - p) / Math.max(0.01, b));
    let mult = 1;
    if (on(S, 'kelly')) mult = Math.max(0.1, Math.min(1, kelly * (num(S, 'kellyFrac') / 100) * 2.5));
    if (on(S, 'trustRamp')) { const grow = Math.max(1, num(S, 'rampGrow')), t = Math.min(1, r.w / grow), s0 = num(S, 'rampStart') / 100; mult *= s0 + (1 - s0) * t; }
    let conf = Math.round(100 * (0.45 * p + 0.25 * Math.min(1, o.pct / (this.minEdge(S) * 4 || 1)) + 0.15 * Math.max(0, 1 - o.depth / 10) + 0.15 * Math.min(1, (r.n + 1) / 8)));
    conf = Math.max(0, Math.min(100, conf));
    let score = ev * (on(S, 'usdBoost') && [o.start, ...o.path.map(e => e.to)].some(k => /\|/.test(k) && /^USD\|/i.test(k)) ? 1.1 : 1);
    why.push(`fill odds ${(p * 100).toFixed(0)}%`, `impact ${o.impact.toFixed(2)}%`, r.n ? `record ${r.w}-${r.l}, delivers ${(r.ratio * 100).toFixed(0)}% of prediction` : 'new route');
    return { p, conf, ev, lossIfFail, kelly, mult, score, why };
  }
  /** reasons to say no; empty means the loop passes every gate */
  gate(o: Opp, e: Ev, S: Settings, g: Gx, run: number): string[] {
    const w: string[] = [], now = g.now;
    if (o.legs > num(S, 'maxLegs')) w.push(`${o.legs} legs is more than your limit of ${num(S, 'maxLegs')}`);
    if (o.pct < this.minEdge(S)) w.push(`edge ${o.pct.toFixed(3)}% is under ${this.minEdge(S).toFixed(3)}%`);
    if (o.usd != null && o.usd < num(S, 'minUsd')) w.push(`profit $${o.usd.toFixed(3)} is under $${num(S, 'minUsd')}`);
    if (o.impact > num(S, 'maxImpact')) w.push(`impact ${o.impact.toFixed(2)}% is over ${num(S, 'maxImpact')}%`);
    if (o.depth > num(S, 'poolShare')) w.push(`uses ${o.depth.toFixed(2)}% of a pool, over ${num(S, 'poolShare')}%`);
    if (on(S, 'confidence') && e.conf < num(S, 'minConf')) w.push(`confidence ${e.conf} is under ${num(S, 'minConf')}`);
    const st = this.stat(o.key);
    if (st.ban > now) w.push('banned after repeated losses');
    if (st.cool > now) w.push('cooling off after a failure');
    if (on(S, 'persist') && run < num(S, 'persist')) w.push(`seen ${run} of ${num(S, 'persist')} scans`);
    for (const ed of o.path) {
      const pid = ed.pool.replace(/#bk$/, '');
      if (this.cool[pid] && this.cool[pid] > now) w.push('a pool reserve just jumped; paused');
      const tv = g.tvlUsd(pid); if (tv != null && tv < num(S, 'minTvl')) w.push(`a pool is worth only $${tv.toFixed(0)}`);
      if (on(S, 'sanity')) { const v = this.vol[pid]; if (v && v.n > 5 && v.avg > 0 && Math.abs(v.last / v.avg - 1) * 100 > num(S, 'sanityPct')) w.push('a pool price is far from its recent average'); }
    }
    if (g.stale) w.push('market data is stale');
    if (this.pauseUntil > now) w.push(`resting after a loss streak (${Math.ceil((this.pauseUntil - now) / 60000)} min)`);
    if (num(S, 'dayLoss') > 0 && g.pnlTodayUsd <= -num(S, 'dayLoss')) w.push('daily loss limit reached');
    if (num(S, 'dayTarget') > 0 && g.pnlTodayUsd >= num(S, 'dayTarget')) w.push('daily profit target reached');
    if (num(S, 'gasDay') > 0 && g.gasToday >= num(S, 'gasDay')) w.push('daily fee budget used');
    if (g.txRecent + o.legs > num(S, 'txPerMin')) w.push('transaction rate limit');
    if (on(S, 'hours') && num(S, 'hourFrom') !== num(S, 'hourTo')) { const a = num(S, 'hourFrom'), b = num(S, 'hourTo'), h = g.hourUtc, inw = a < b ? h >= a && h < b : h >= a || h < b; if (!inw) w.push('outside your trading hours'); }
    const start = g.usd(o.start, o.x);
    if (start != null && num(S, 'maxUsd') > 0 && start > num(S, 'maxUsd') * 1.0001) w.push(`size $${start.toFixed(0)} is over your $${num(S, 'maxUsd')} cap`);
    if (start != null && g.equityUsd > 0 && start > g.equityUsd * num(S, 'maxEq') / 100 * 1.0001) w.push('size is over your share of the wallet');
    if (e.ev <= 0) w.push('expected value is not positive after the risk of a miss');
    return w;
  }
  /** pick the loop to trade. Thompson sampling draws a win chance from each of the best few routes */
  select(cands: { o: Opp; e: Ev }[], S: Settings, rng: () => number = Math.random): { o: Opp; e: Ev } | null {
    if (!cands.length) return null;
    const sorted = cands.slice().sort((a, b) => b.e.score - a.e.score);
    if (!on(S, 'thompson')) return sorted[0];
    const top = sorted.slice(0, Math.max(1, num(S, 'topK')));
    let best = top[0], bv = -Infinity;
    for (const c of top) { const r = this.stat(c.o.key), p0 = num(S, 'priorWin') / 100, a = r.w + p0 * 3 + 0.5, b = r.n - r.w + (1 - p0) * 3 + 0.5, d = betaDraw(a, b, rng); const v = d * c.o.usd! - (1 - d) * c.e.lossIfFail; if (v > bv) { bv = v; best = c; } }
    return best;
  }
  /** record what really happened */
  learn(key: string, predictedUsd: number, realUsd: number, ok: boolean, now: number, S: Settings, failTag = '') {
    if (!on(S, 'learn')) return;
    const r = { ...this.stat(key) }; r.n++; r.ts = now; r.last = now;
    const win = ok && realUsd > 0;
    if (win) { r.w++; r.streak = 0; } else { r.l++; r.streak++; }
    r.pnl += realUsd;
    if (ok && predictedUsd > 0) r.ratio = r.n <= 1 ? realUsd / predictedUsd : r.ratio * 0.7 + 0.3 * Math.max(-1, Math.min(2, realUsd / predictedUsd));
    if (!ok) r.cool = now + num(S, 'cooldown') * 1000;
    if (on(S, 'autoBan') && r.streak >= 3) { r.ban = now + num(S, 'ban1h') * 60000; r.streak = 0; }
    this.routes[key] = r;
    this.hist.push({ t: now, key, pred: predictedUsd, real: realUsd, ok: win }); if (this.hist.length > 200) this.hist.shift();
    if (win) { this.lossRun = 0; if (on(S, 'adaptEdge')) this.edgeAdd = Math.max(0, this.edgeAdd * 0.8 - 0.01); if (on(S, 'adaptSlip')) this.slipAdd = Math.max(-0.2, this.slipAdd - 0.02); }
    else {
      this.lossRun++; if (on(S, 'adaptEdge')) this.edgeAdd = Math.min(2, this.edgeAdd + 0.05);
      if (on(S, 'adaptSlip') && /slip|impact|unfunded|killed|partial/i.test(failTag)) this.slipAdd = Math.min(1, this.slipAdd + 0.1);
      const ls = num(S, 'lossStreak'); if (ls > 0 && this.lossRun >= ls) { this.pauseUntil = now + num(S, 'pauseMin') * 60000; this.lossRun = 0; }
    }
  }
  /** old results count less */
  fade(now: number, S: Settings) {
    const half = num(S, 'decay') * 86400000;
    for (const k of Object.keys(this.routes)) { const r = this.routes[k]; if (!r.ts || now - r.ts < half) continue; const f = Math.pow(0.5, (now - r.ts) / half); r.n = Math.round(r.n * f); r.w = Math.round(r.w * f); r.l = Math.round(r.l * f); r.ts = now; if (r.n <= 0) delete this.routes[k]; }
  }
  leaderboard(label: (k: string) => string, n = 8) { return Object.entries(this.routes).map(([k, r]) => ({ key: k, name: label(k), n: r.n, win: r.n ? r.w / r.n : 0, pnl: r.pnl, ratio: r.ratio })).sort((a, b) => b.pnl - a.pnl).slice(0, n); }
  summary() { const h = this.hist, wins = h.filter(x => x.ok), loss = h.filter(x => !x.ok), gp = wins.reduce((a, x) => a + x.real, 0), gl = -loss.reduce((a, x) => a + Math.min(0, x.real), 0); return { n: h.length, winRate: h.length ? wins.length / h.length : 0, avg: h.length ? h.reduce((a, x) => a + x.real, 0) / h.length : 0, profitFactor: gl > 0 ? gp / gl : gp > 0 ? Infinity : 0, delivered: h.reduce((a, x) => a + Math.max(0, x.pred), 0) > 0 ? h.reduce((a, x) => a + x.real, 0) / h.reduce((a, x) => a + Math.max(0, x.pred), 0) : 0 }; }
}
/** a Beta draw from two gamma draws (Marsaglia and Tsang) */
export function betaDraw(a: number, b: number, rng: () => number): number { const x = gamma(a, rng), y = gamma(b, rng); return x / (x + y || 1); }
function gamma(k: number, rng: () => number): number {
  if (k < 1) return gamma(k + 1, rng) * Math.pow(rng() || 1e-9, 1 / k);
  const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (let i = 0; i < 100; i++) {
    let x: number, v: number;
    do { const u1 = rng() || 1e-9, u2 = rng(); x = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2); v = 1 + c * x; } while (v <= 0);
    v = v * v * v; const u = rng() || 1e-9;
    if (Math.log(u) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v;
  }
  return d;
}
/** a plain-words reason for the log */
export function explain(o: Opp, e: Ev, label: (k: string) => string): string {
  const route = [o.start, ...o.path.map(x => x.to)].map(label).join(' → ');
  return `${route} (${o.venues}): +${o.pct.toFixed(3)}% on ${o.x.toPrecision(4)} ${label(o.start)}, ${e.why.join(', ')}, confidence ${e.conf}`;
}
/** the best way back to a start asset from where a broken loop left you, up to three legs */
export function bestUnwind(g: Map<string, Edge[]>, from: string, to: string, amount: number, maxLegs = 3): { path: Edge[]; out: number } | null {
  let best: { path: Edge[]; out: number } | null = null;
  const dfs = (at: string, path: Edge[], val: number, used: Set<string>) => {
    for (const e of g.get(at) || []) {
      if (path.some(q => q.pool === e.pool)) continue;
      const o = edgeOut(e, val); if (!(o > 0)) continue;
      const p2 = [...path, e];
      if (e.to === to) { if (!best || o > best.out) best = { path: p2, out: o }; continue; }
      if (p2.length < maxLegs && !used.has(e.to)) { used.add(e.to); dfs(e.to, p2, o, used); used.delete(e.to); }
    }
  };
  dfs(from, [], amount, new Set([from]));
  return best;
}
/** limit-order prices for the maker: spread follows volatility, quotes lean towards rebalancing, optional ladder */
export function makerQuotes(mid: number, S: Settings, vol: number, skew: number, side: 'calm' | 'normal' | 'hot', baseSpreadPct: number) {
  let sp = baseSpreadPct;
  if (on(S, 'dynSpread')) sp *= 1 + Math.min(3, (vol * 100) * (num(S, 'spreadVol') / 100) * 8);
  const lean = on(S, 'invSkew') ? (skew - 0.5) * 2 * (num(S, 'skewMax') / 100) : 0;   // skew > 0.5 means you hold too much base: sell cheaper, buy lower
  const bidSp = sp * (1 + Math.max(0, lean)), askSp = sp * (1 - Math.max(0, lean) * 0.6) * (1 + Math.max(0, -lean)), n = on(S, 'ladder') ? Math.max(2, Math.round(num(S, 'ladderN'))) : 1;
  const bids: number[] = [], asks: number[] = [];
  for (let i = 0; i < n; i++) { bids.push(mid * (1 - (bidSp / 100) * (1 + i * 0.6))); asks.push(mid * (1 + (askSp / 100) * (1 + i * 0.6))); }
  void side;
  return { bids, asks, spreadPct: sp, lean };
}
export const needsRefresh = (placedMid: number, nowMid: number, S: Settings) => placedMid > 0 && Math.abs(nowMid / placedMid - 1) * 100 >= num(S, 'driftRefresh');
export const makerResting = (S: Settings, regime: 'calm' | 'normal' | 'hot') => on(S, 'makerCool') && regime === 'hot';
export const sessionOver = (S: Settings, startedMs: number, now: number, trades: number): string => {
  const mh = num(S, 'maxHours'), mt = num(S, 'maxTrades');
  if (mh > 0 && now - startedMs >= mh * 3600000) return `Session length of ${mh} h reached.`;
  if (mt > 0 && trades >= mt) return `Trade limit of ${mt} reached.`;
  return '';
};
export const toCsv = (rows: { t: number; key: string; pred: number; real: number; ok: boolean }[]) => 'time,route,predicted_usd,real_usd,won\n' + rows.map(r => `${new Date(r.t).toISOString()},"${r.key.replace(/"/g, '')}",${r.pred.toFixed(6)},${r.real.toFixed(6)},${r.ok ? 1 : 0}`).join('\n');
