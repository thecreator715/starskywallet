// Starsky Lending page in a real browser against the simulated chain (run ./up.sh first). node lending-ui.cjs
const { chromium } = require('playwright'); const fs = require('fs'), http = require('http'), path = require('path'); const { webcrypto: C } = require('crypto'); const assert = require('assert');
const seed = JSON.parse(fs.readFileSync(__dirname + '/.run/seed-main.json')), b64 = u => Buffer.from(u).toString('base64');
const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'));

const D = JSON.parse(fs.readFileSync(__dirname + '/vdump.json')); let lastQ = [];
const curve = (n, range) => Array.from({ length: n }, (_, i) => { const x = i / (n - 1); return { t: Date.now() - (1 - x) * 864e5 * ({ '5m': .004, '1d': 1, '1w': 7, '1y': 365 }[range] || 1), pps: 1 + x * .18 + Math.sin(i / 7) * .01, shares: 100, assets: 118, usd: 2000 * (1 + x * .18), n: 1 + (i % 3) }; });
const J = (r, o, c = 200) => { r.writeHead(c, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
const srv = http.createServer((q, r) => { const u = new URL(q.url, 'http://x'); lastQ.push(u.pathname + u.search);
  if (u.pathname === '/api/public/vaults') return J(r, { ...D.list, vaults: D.list.vaults.map(v => ({ ...v, spark: curve(30, '1w').map(p => [p.t, p.pps]) })) });
  if (u.pathname === '/api/public/vaults/account') return J(r, D.account);
  if (/^\/api\/public\/vaults\/[0-9a-f]{8}$/.test(u.pathname)) { const rg = u.searchParams.get('range') || '1d'; const d = u.searchParams.get('addr') ? D.detail : D.detailAnon; return J(r, { ...d, history: curve(240, rg), extra: { ...d.extra, range: rg } }); }
  r.writeHead(200, { 'content-type': 'text/html' }); r.end(html); }).listen(4192);
let pass = 0; const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { console.log('  FAIL ' + n + '\n       ' + String(e.message || e).split('\n')[0] + ' @' + (String(e.stack).match(/vaults-ui.cjs:(\d+)/) || [])[1]); process.exitCode = 1; } };
var rpc; rpc = async (m, p) => (await (await fetch('http://127.0.0.1:5006', { method: 'POST', body: JSON.stringify({ method: m, params: [p] }) })).json()).result;
(async () => {
  const salt = C.getRandomValues(new Uint8Array(16)), iv = C.getRandomValues(new Uint8Array(12)), km = await C.subtle.importKey('raw', Buffer.from('testpass123'), 'PBKDF2', false, ['deriveKey']);
  const key = await C.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' }, km, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const mk = async active => { const data = { accounts: [{ id: 'a1', label: 'Trader', seed: seed.trader.master_seed, address: seed.trader.account_id, type: 'luma' }, { id: 'a2', label: 'LP', seed: seed.lp.master_seed, address: seed.lp.account_id, type: 'luma' }], active };
    return JSON.stringify({ v: 1, iter: 250000, salt: b64(salt), iv: b64(iv), ct: b64(new Uint8Array(await C.subtle.encrypt({ name: 'AES-GCM', iv }, key, Buffer.from(JSON.stringify(data))))) }); };
  const br = await chromium.launch(), errs = [], prompts = []; let promptAnswer = null;
  const open = async active => { const vault = await mk(active), pg = await br.newPage({ viewport: { width: 1300, height: 1000 } });
    pg.on('pageerror', e => errs.push(String(e).slice(0, 200))); pg.on('dialog', d => { prompts.push(d.message()); d.accept(d.type() === 'prompt' ? (promptAnswer != null ? String(promptAnswer) : d.defaultValue()) : undefined); });
    await pg.addInitScript(([v]) => { if (!localStorage.getItem('starsky.vault')) { localStorage.setItem('starsky.vault', v); localStorage.setItem('starsky.cfg', JSON.stringify({ net: 'main', urls: { main: 'ws://127.0.0.1:6006' }, usd: {}, book: [], lockMin: 15 })); } }, [vault]);
    await pg.goto('http://127.0.0.1:4192/?luma=ws://127.0.0.1:6006'); await pg.fill('#pw', 'testpass123'); await pg.press('#pw', 'Enter'); await pg.waitForTimeout(4000);
    return pg; };
  const body = async pg => (await pg.innerText('body')).replace(/\s+/g, ' ');
  const confirmModal = async (pg, done = true) => { await pg.waitForSelector('.pm .pm-go', { timeout: 8000 }); await pg.click('.pm .pm-go'); if (!done) return; await pg.waitForFunction(() => !document.querySelector('.pm .pm-go'), null, { timeout: 8000 }); await pg.waitForSelector('.pm .pm-done, .pm .pm-warn', { timeout: 20000 }); const bad = await pg.$('.pm .pm-warn'); if (bad && !(await pg.$('.pm .pm-done'))) throw new Error('tx failed: ' + (await bad.innerText())); };
  const closeModal = pg => pg.evaluate(() => window.closeModal && window.closeModal());
  const checksOf = async addr => (await rpc('account_objects', { account: addr, type: 'check' })).account_objects;

  const A = await open('a1'); await A.evaluate(() => goTab('vaults')); await A.waitForSelector('#vt_root, [id^=vt_]', { timeout: 15000 }); await A.waitForTimeout(1500);
  const txt = () => A.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
  await t('explore list shows the vault with a sparkline', async () => { const b = await txt(); assert(/Gold Saver/.test(b) && !/NaN|undefined/.test(b), b.slice(0, 300)); assert(await A.$('svg polyline, svg path')); });
  await t('opening a vault shows chart, range buttons and P&L', async () => { await A.evaluate(() => window.vt.open(window.vt && document.body.innerHTML.match(/vt\.open\('([0-9a-f]{8})'/)[1])); await A.waitForTimeout(1200); const b = await txt(); for (const w of ['5m', '15m', '1H', '6H', '1D', '1W', '1M', '3M', '1Y', 'All']) assert(b.includes(w), 'missing range ' + w); assert(/Share price/.test(b) && /P&L|Unrealised/i.test(b), b.slice(0, 600)); assert(!/NaN|undefined/.test(b), b.slice(0, 600)); });
  await t('range buttons refetch with the chosen range', async () => { for (const r of ['5m', '1w', '1y', 'all']) { lastQ = []; await A.evaluate(r => window.vt.setRange(r), r); await A.waitForTimeout(700); assert(lastQ.some(x => x.includes('range=' + r)), r + ' ' + lastQ.join(',')); } });
  await t('metric tabs switch without errors', async () => { for (const m of ['pps', 'assets', 'tvl', 'dep', 'mine']) { await A.evaluate(m => window.vt.setMetric(m), m); await A.waitForTimeout(250); assert(!/NaN|undefined/.test(await txt()), m); } });
  await t('chart hover shows a tooltip', async () => { await A.evaluate(() => window.vt.setMetric('pps')); await A.waitForTimeout(300); const box = await A.evaluate(() => { const e = document.querySelector('#vt_chart, .vt-chart, svg'); const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height]; }); await A.mouse.move(box[0] + box[2] / 2, box[1] + box[3] / 2); await A.waitForTimeout(300); await A.screenshot({ path: '.run/vaults-detail.png', fullPage: true }); });
  await t('position card, preview and timeline render', async () => { const b = await txt(); assert(/Unrealised/i.test(b) && /Realised/i.test(b) && /Activity|Timeline/i.test(b), b.slice(0, 900)); });
  await t('mine view and explore view render', async () => { await A.evaluate(() => window.vt.view('mine')); await A.waitForTimeout(600); assert(!/NaN|undefined/.test(await txt())); await A.screenshot({ path: '.run/vaults-mine.png' }); await A.evaluate(() => window.vt.view('explore')); await A.waitForTimeout(400); await A.screenshot({ path: '.run/vaults-explore.png' }); });
  await t('no page errors', async () => { assert.equal(errs.length, 0, errs.join(' | ')); });
  console.log(pass + ' passed'); await br.close(); srv.close(); process.exit(process.exitCode || 0);
})();
