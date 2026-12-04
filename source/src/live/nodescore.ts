// Network scoring for the Node center: an overall health score, a reliability score for every node, a leaderboard and the answer-time spread of light nodes.
// All pure functions of the public node list, so they are tested without a browser.
export interface SNode { badge?: string; streakDays?: number; id: string; name: string; tier: string; online: boolean; ledger: number | null; peers: number | null; uptime24: number | null; day?: number[]; earnedDrops: string; txs: number }
export interface SLight { lat: number | null; bad: number; led: number }
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));

/** Reliability of one node, 0..100: 50 uptime over the last day, 30 how close it is to the newest ledger, 20 peers. */
export function nodeScore(n: SNode, top: number | null): { score: number; parts: { k: string; v: number; max: number }[] } {
  if (!n.online) return { score: 0, parts: [{ k: 'Uptime 24h', v: Math.round(clamp(n.uptime24 ?? 0) * 50), max: 50 }, { k: 'In step', v: 0, max: 30 }, { k: 'Peers', v: 0, max: 20 }] };
  const up = Math.round(clamp(n.uptime24 ?? 0.5) * 50), lag = top != null && n.ledger != null ? Math.max(0, top - n.ledger) : 0, sync = n.ledger == null ? 10 : Math.round(clamp(1 - lag / 40) * 30), pe = Math.round(clamp((n.peers ?? 0) / 10) * 20);
  return { score: up + sync + pe, parts: [{ k: 'Uptime 24h', v: up, max: 50 }, { k: 'In step', v: sync, max: 30 }, { k: 'Peers', v: pe, max: 20 }] };
}

/** Whole-network health, 0..100: validators online 30, partial nodes online 20, light-node reach 15, ledgers in step 25, no bad ledgers 10. */
export function netScore(nodes: SNode[], lights: SLight[], lightOnline: number): { score: number; label: string; parts: { k: string; v: number; max: number }[] } {
  const val = nodes.filter(n => n.tier === 'validator'), par = nodes.filter(n => n.tier === 'partial'), on = (a: SNode[]) => a.filter(n => n.online).length;
  const ratio = (a: SNode[]) => (a.length ? on(a) / a.length : 0);
  const led = nodes.filter(n => n.online && n.ledger != null).map(n => n.ledger as number), top = led.length ? Math.max(...led) : 0, inStep = led.length ? led.filter(l => top - l <= 5).length / led.length : 0;
  const bad = lights.reduce((a, l) => a + (l.bad || 0), 0), tot = lights.reduce((a, l) => a + (l.led || 0), 0), clean = tot > 0 ? 1 - clamp(bad / tot * 20) : 1;
  const parts = [{ k: 'Validators online', v: Math.round(ratio(val) * 30), max: 30 }, { k: 'Partial nodes online', v: Math.round(ratio(par) * 20), max: 20 }, { k: 'Light-node reach', v: Math.round(clamp(Math.log10(1 + lightOnline) / 2) * 15), max: 15 }, { k: 'Ledgers in step', v: Math.round(inStep * 25), max: 25 }, { k: 'No bad ledgers', v: Math.round(clean * 10), max: 10 }];
  const score = parts.reduce((a, p) => a + p.v, 0);
  return { score, label: score >= 85 ? 'Excellent' : score >= 65 ? 'Healthy' : score >= 40 ? 'Degraded' : 'At risk', parts };
}

/** Top nodes by LUMA earned (ties: more transactions, then name). */
export function leaderboard(nodes: SNode[], n = 10): SNode[] {
  return nodes.slice().sort((a, b) => (Number(b.earnedDrops) || 0) - (Number(a.earnedDrops) || 0) || b.txs - a.txs || a.name.localeCompare(b.name)).slice(0, n);
}

/** How fast light nodes get answers: counts per bucket. */
export const LAT_EDGES = [50, 100, 200, 400];
export function latBuckets(lights: SLight[]): { label: string; n: number }[] {
  const lab = ['under 50 ms', '50–100 ms', '100–200 ms', '200–400 ms', 'over 400 ms'], c = [0, 0, 0, 0, 0];
  for (const l of lights) { if (l.lat == null) continue; let i = LAT_EDGES.findIndex(e => l.lat! < e); if (i < 0) i = 4; c[i]++; }
  return lab.map((label, i) => ({ label, n: c[i] }));
}

/** Light nodes grouped by country. A region earns the bonus when it holds under 5% of the light nodes and the network has at least 10. */
export function regionStats(lights: { rg?: string; online?: boolean }[]): { rg: string; n: number; pct: number; bonus: boolean }[] {
  const c = new Map<string, number>(); let tot = 0; for (const l of lights) { if (l.online === false) continue; tot++; const r = (l.rg || '').toUpperCase(); if (r) c.set(r, (c.get(r) || 0) + 1); }
  return [...c].map(([rg, n]) => ({ rg, n, pct: tot ? n / tot * 100 : 0, bonus: tot >= 10 && n / tot < 0.05 })).sort((a, b) => b.n - a.n || a.rg.localeCompare(b.rg));
}
