import * as P from './luma-pq.mjs';
import assert from 'node:assert';
const msg = new TextEncoder().encode('send 10 LUMA to rX');
let n = 0; const ok = (c, t) => { assert(c, t); n++; };
for (const alg of [1, 2, 3, 4]) for (const hy of [true, false]) {
  const kp = P.keygen(alg, hy), s = P.sign(kp, 'tx', msg);
  ok(P.verify(kp.pub, 'tx', msg, s), 'valid ' + alg + hy);
  ok(!P.verify(kp.pub, 'tx', new TextEncoder().encode('send 99 LUMA to rX'), s), 'tampered msg');
  ok(!P.verify(kp.pub, 'check', msg, s), 'wrong domain');
  const bad = s.slice(); bad[bad.length - 5] ^= 1; ok(!P.verify(kp.pub, 'tx', msg, bad), 'tampered sig');
  ok(kp.id.length === 32, '256-bit id');
  const other = P.keygen(alg, hy); ok(!P.verify(other.pub, 'tx', msg, s), 'wrong key');
}
// hybrid: breaking only one half must fail
const h = P.keygen(2, true), s = P.sign(h, 'tx', msg); const x = s.slice(); x[5] ^= 1; ok(!P.verify(h.pub, 'tx', msg, x), 'classical half altered');
ok(!P.verify(h.pub, 'tx', msg, new Uint8Array(10)), 'garbage');
ok(P.rotationPlan(3).length === 3, 'plan');
for (const a of [1, 2, 3, 4]) console.log(JSON.stringify(P.sizes(a, true)));
console.log(n + ' checks passed');
