// LUMA-PQ: post-quantum signing toolkit for LUMA accounts (reference implementation).
// Real ML-DSA (FIPS 204) and SLH-DSA (FIPS 205) from @noble/post-quantum, plus a hybrid with ed25519.
import { ml_dsa44, ml_dsa65, ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha512 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';

export const ALGS = {
  1: { name: 'ML-DSA-44', lib: ml_dsa44, level: 'NIST 2' },
  2: { name: 'ML-DSA-65', lib: ml_dsa65, level: 'NIST 3 (recommended)' },
  3: { name: 'ML-DSA-87', lib: ml_dsa87, level: 'NIST 5' },
  4: { name: 'SLH-DSA-SHA2-128s', lib: slh_dsa_sha2_128s, level: 'NIST 1, hash-only' },
};
export const HYBRID = 0x80; // flag: ed25519 + the chosen PQ algorithm, both must verify
const enc = new TextEncoder();
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
const hex = u => [...u].map(b => b.toString(16).padStart(2, '0')).join('');
/** Domain separation: a signature made for one purpose is never valid for another. */
export const domain = (purpose, msg) => cat(enc.encode('LUMA-PQ/v1/' + purpose + '\0'), msg);
/** 32-byte (256-bit) account id committing to algorithm and key. Today's ids are 20 bytes (about 80-bit quantum collision strength). */
export const accountId = (alg, pub) => sha512(cat(enc.encode('LUMA-PQ/acct\0'), Uint8Array.of(alg), pub)).slice(0, 32);

export function keygen(alg = 2, hybrid = true) {
  const a = ALGS[alg]; if (!a) throw new Error('Unknown algorithm');
  const pq = a.lib.keygen();
  let edSk = null, edPk = new Uint8Array(0);
  if (hybrid) { edSk = ed25519.utils.randomSecretKey(); edPk = ed25519.getPublicKey(edSk); }
  const algByte = alg | (hybrid ? HYBRID : 0);
  const pub = cat(Uint8Array.of(algByte), Uint8Array.of(edPk.length), edPk, pq.publicKey);
  return { alg: algByte, pub, id: accountId(algByte, pub), secret: { pq: pq.secretKey, ed: edSk } };
}
function parsePub(pub) { const alg = pub[0], n = pub[1]; return { alg, ed: pub.slice(2, 2 + n), pq: pub.slice(2 + n) }; }
export function sign(kp, purpose, msg) {
  const m = domain(purpose, msg), a = ALGS[kp.alg & 0x7f], pq = a.lib.sign(m, kp.secret.pq);
  const ed = kp.alg & HYBRID ? ed25519.sign(m, kp.secret.ed) : new Uint8Array(0);
  return cat(Uint8Array.of(kp.alg), Uint8Array.of(ed.length), ed, pq);
}
export function verify(pub, purpose, msg, sig) {
  try {
    const P = parsePub(pub), a = ALGS[P.alg & 0x7f]; if (!a || sig[0] !== P.alg) return false;
    const m = domain(purpose, msg), n = sig[1], ed = sig.slice(2, 2 + n), pq = sig.slice(2 + n);
    if (P.alg & HYBRID) { if (P.ed.length !== 32 || n !== 64 || !ed25519.verify(ed, m, P.ed)) return false; } else if (n !== 0) return false;
    return a.lib.verify(pq, m, P.pq);
  } catch { return false; }
}
/** Sizes and the fee multiplier a size-based fee model would charge (today's secp256k1 signature is about 72 bytes). */
export function sizes(alg = 2, hybrid = true) {
  const kp = keygen(alg, hybrid), sig = sign(kp, 'tx', enc.encode('x'));
  return { name: ALGS[alg & 0x7f].name + (hybrid ? ' + ed25519' : ''), pub: kp.pub.length, sig: sig.length, feeX: Math.round(sig.length / 72 * 10) / 10 };
}
/** One-time-key plan that works on today's ledger: sign each payment with a key that is replaced right after. */
export function rotationPlan(sends) { return Array.from({ length: sends }, (_, i) => ({ step: i + 1, tx: ['Payment signed by key #' + (i + 1), 'SetRegularKey to key #' + (i + 2)], exposedFor: 'about one ledger close (a few seconds)' })); }
export { hex };
