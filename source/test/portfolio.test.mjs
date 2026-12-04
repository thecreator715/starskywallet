import assert from 'node:assert';
globalThis.window = globalThis; globalThis.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {} }; globalThis.document = { getElementById() { return null; } };
const P = await import('../.tmp/pf.mjs'); let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const near = (a, b) => Math.abs(a - b) < 1e-6;
const E = (ledger, native, tok, o = {}) => ({ ms: ledger * 1000, ledger, hash: 'h' + ledger, ok: true, native, fee: 0.00001, tok, type: 'OfferCreate', ...o });
// buy 100 T for 50 LUMA, buy 100 T for 150 LUMA, sell 150 T for 300 LUMA
const R = P.build([E(3, 300, { 'T|i': -150 }), E(1, -50, { 'T|i': 100 }), E(2, -150, { 'T|i': 100 })]);
const sale = R.disp[0]; ok(near(sale.basis, 125) && near(sale.gain, 175), 'fifo gain: ' + JSON.stringify(sale));
ok(near(R.lots['T|i'][0].qty, 50) && near(R.lots["T|i"][0].cost, 75), "remaining lot");
ok(near(R.fees, 0.00003), 'fees');
const H = P.holdings(R, { native: 10, 'T|i': 50 }, { native: 1, 'T|i': 3 }); const t = H.find(h => h.key === 'T|i');
ok(near(t.value, 150) && near(t.unreal, 75) && near(t.unrealPct, 100) && near(t.avg, 1.5) && near(t.realized, 175), 'holding: ' + JSON.stringify(t));
ok(near(P.coverage(H), 100), 'coverage full');
// received without cost = unknown; selling it gives no gain; coverage drops
const R2 = P.build([E(1, 0, { 'U|i': 100 }), E(2, 40, { 'U|i': -60 })]);
ok(R2.disp[0].gain === null && R2.disp[0].basis === null, 'unknown basis'); const H2 = P.holdings(R2, { 'U|i': 40 }, { 'U|i': 1 }); ok(H2[0].unknownQty === 40 && P.coverage(H2) === 0, 'unknown held');
// token for token carries cost
const R3 = P.build([E(1, -100, { 'A|i': 10 }), E(2, 0, { 'A|i': -10, 'B|i': 500 })]);
ok(near(R3.lots['B|i'][0].cost, 100) && R3.disp[0].how === 'swap' && R3.disp[0].gain === null, 'swap carries cost');
// partial: sells more than the lots found
const R4 = P.build([E(1, -10, { 'C|i': 5 }), E(2, 30, { 'C|i': -8 })]); ok(R4.disp[0].gain === null, 'oversold unknown');
// failed tx only counts the fee, and never changes lots
const R5 = P.build([E(1, -10, { 'D|i': 5 }, { ok: false })]); ok(R5.skipped === 1 && !R5.lots['D|i'] && R5.fees > 0, 'failed');
// send out: consumes lots, no gain
const R6 = P.build([E(1, -10, { 'F|i': 5 }), E(2, 0, { 'F|i': -5 })]); ok(R6.disp[0].how === 'sent' && R6.disp[0].gain === null && R6.lots['F|i'].length === 0, 'sent');
ok(/transaction/.test(P.realizedCsv(R.disp, k => k)) && P.realizedCsv(R.disp, k => k).split('\n').length === 2, 'csv');
// toEvent with ledger metadata
const me = 'rMe', iss = 'rIss';
const x = { hash: 'AB', ledger_index: 5, tx_json: { TransactionType: 'OfferCreate', Account: me, Fee: '12', date: 1000 }, meta: { TransactionResult: 'tesSUCCESS', AffectedNodes: [
  { ModifiedNode: { LedgerEntryType: 'AccountRoot', FinalFields: { Account: me, Balance: '49999988' }, PreviousFields: { Balance: '100000000' } } },
  { ModifiedNode: { LedgerEntryType: 'RippleState', FinalFields: { Balance: { currency: 'TST', value: '-20' }, HighLimit: { currency: 'TST', issuer: iss, value: '0' }, LowLimit: { currency: 'TST', issuer: me, value: '1000' } }, PreviousFields: { Balance: { currency: 'TST', value: '0' } } } }] } }; x.meta.AffectedNodes[1].ModifiedNode.FinalFields.Balance.value = '20';
const ev = P.toEvent(x, me); ok(ev && near(ev.native, -50) && near(ev.tok['TST|rIss'], 20) && near(ev.fee, 0.000012), 'toEvent ' + JSON.stringify(ev));
console.log(n + ' checks passed');
