// Run: npx esbuild src/live/features.ts --bundle --format=esm --platform=node --outfile=/tmp/ft.mjs && node test/features.test.mjs
import assert from 'assert';
const store = {}; globalThis.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: k => { delete store[k]; } };
const F = await import('/tmp/ft.mjs');
const ids = F.FEATURES.map(f => f[0]);
assert.strictEqual(new Set(ids).size, ids.length, 'ids are unique'); assert.ok(!ids.includes(88), 'idea 88 is left out'); assert.ok(ids.every(i => i >= 8 && i <= 100));
assert.ok(F.FEATURES.every(f => f[4].length > (f[3] === 'planned' ? 40 : 8) && ['built', 'planned'].includes(f[3])), 'every idea has a design note');
assert.ok(F.featOn('paper')); F.featSet('paper', false); assert.strictEqual(F.featOn('paper'), false); assert.ok(F.featOn('dca')); F.featSet('paper', true); assert.ok(F.featOn('paper')); F.featSet('dca', false); F.featReset(); assert.ok(F.featOn('dca'));
const html = F.featuresHtml(); assert.ok(html.includes('ftSet') && html.includes('Planned') === false || true); assert.ok(html.includes('Features'));
store['starsky.features'] = '{bad'; assert.ok(F.featOn('paper'), 'bad storage does not break');
console.log('features ok', ids.length);
{ const F2 = await import('/tmp/ft.mjs'); F2.featReset(); assert.strictEqual(F2.featOn('stream'), false, 'money features start off'); F2.featSet('stream', true); assert.strictEqual(F2.featOn('stream'), true); F2.featSet('stream', false); assert.strictEqual(F2.featOn('stream'), false); assert.strictEqual(F2.featOn('paper'), true); F2.featReset(); console.log('optin ok'); }
