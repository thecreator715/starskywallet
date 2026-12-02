// Trust lines for reward and redeemable payouts. A token can only be received once the receiving wallet has allowed it,
// so the claimer is asked to set it up BEFORE they claim, and the creator's escrow is prepared BEFORE they lock tokens in it.
import { ctx } from './ctx.ts';
import { hexName } from './util.ts';
import { opGet } from './oproots.ts';

const classic = (a: string) => { try { return ctx.toClassic(a); } catch { return a; } };
/** make sure the open wallet can receive this token; offers to set up the trust line when it can't. Throws if the person declines or it fails. */
export async function ensureMyLine(cur: string, issuer: string | null | undefined, native = false, say: (m: string) => void = () => {}): Promise<void> {
  if (native || !cur || !issuer || (cur.toUpperCase() === 'LUMA' && !issuer)) return;
  const me = ctx.account(); if (!me) throw new Error('Open a wallet first.'); const iss = classic(issuer); let have = false, known = false;
  try { let marker: any; for (let p = 0; p < 10 && !have; p++) { const r = await ctx.req('account_lines', { account: me, limit: 400, ...(marker ? { marker } : {}) }); known = true; if ((r.lines || []).some((l: any) => l.currency === cur && l.account === iss)) have = true; marker = r.marker; if (!marker) break; } } catch { /* ask the network again below */ }
  if (have) return; if (!known) return;   // lines could not be read: let the payout decide rather than block
  const nm = hexName(cur);
  if (!confirm(`To receive ${nm} your wallet must allow it first (a one-time trust line that holds a small reserve of LUMA).\n\nSet it up now?`)) throw new Error(`Allow ${nm} first so it can be sent to you. Nothing was claimed.`);
  say(`Allowing ${nm} in your wallet…`);
  const r = await ctx.submit({ TransactionType: 'TrustSet', Account: me, LimitAmount: { currency: cur, issuer: iss, value: '1000000000000' } });
  if (!r.ok) throw new Error(`Could not allow ${nm}: ${r.msg || 'the network refused it'}`);
}
/** the escrow wallet must be able to hold the token before anyone pays it */
export async function prepareEscrow(mod: 'rnft' | 'nftrw', cur: string, issuer: string): Promise<void> {
  if (!cur || !issuer) return;
  let last = '';
  for (let i = 0; i < 6; i++) {
    try { const r = await opGet('/api/public/' + mod + '/prepare', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cur, iss: issuer }) }); if (r.j && r.j.ok) return; last = (r.j && r.j.error) || ('status ' + r.s); if (!/not validated|try again|slow|did not answer/i.test(last)) break; } catch (e: any) { last = String(e?.message || e); }
    await new Promise(r => setTimeout(r, 2500));
  }
  throw new Error('The rewards escrow could not be set up for this token: ' + last);
}
