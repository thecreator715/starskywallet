// Starsky Lending page in a real browser against the simulated chain (run ./up.sh first). node lending-ui.cjs
const { chromium } = require('playwright'); const fs = require('fs'), http = require('http'), path = require('path'); const { webcrypto: C } = require('crypto'); const assert = require('assert');
const seed = JSON.parse(fs.readFileSync(__dirname + '/.run/seed-main.json')), b64 = u => Buffer.from(u).toString('base64');
const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'));
const srv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end(html); }).listen(4193);
let pass = 0; const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { console.log('  FAIL ' + n + '\n       ' + String(e.message || e).split('\n')[0] + ' @' + (String(e.stack).match(/pairpick-ui.cjs:(\d+)/) || [])[1]); process.exitCode = 1; } };
var rpc; rpc = async (m, p) => (await (await fetch('http://127.0.0.1:5006', { method: 'POST', body: JSON.stringify({ method: m, params: [p] }) })).json()).result;
(async () => {
  const salt = C.getRandomValues(new Uint8Array(16)), iv = C.getRandomValues(new Uint8Array(12)), km = await C.subtle.importKey('raw', Buffer.from('testpass123'), 'PBKDF2', false, ['deriveKey']);
  const key = await C.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' }, km, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const mk = async active => { const data = { accounts: [{ id: 'a1', label: 'Trader', seed: seed.trader.master_seed, address: seed.trader.account_id, type: 'luma' }, { id: 'a2', label: 'LP', seed: seed.lp.master_seed, address: seed.lp.account_id, type: 'luma' }], active };
    return JSON.stringify({ v: 1, iter: 250000, salt: b64(salt), iv: b64(iv), ct: b64(new Uint8Array(await C.subtle.encrypt({ name: 'AES-GCM', iv }, key, Buffer.from(JSON.stringify(data))))) }); };
  const br = await chromium.launch(), errs = [], prompts = []; let promptAnswer = null;
  const open = async active => { const vault = await mk(active), pg = await br.newPage({ viewport: { width: 390, height: 844 } });
    pg.on('pageerror', e => errs.push(String(e).slice(0, 200))); pg.on('dialog', d => { prompts.push(d.message()); d.accept(d.type() === 'prompt' ? (promptAnswer != null ? String(promptAnswer) : d.defaultValue()) : undefined); });
    await pg.addInitScript(([v]) => { if (!localStorage.getItem('starsky.vault')) { localStorage.setItem('starsky.vault', v); localStorage.setItem('starsky.cfg', JSON.stringify({ net: 'main', urls: { main: 'ws://127.0.0.1:6006' }, usd: {}, book: [], lockMin: 15 })); } }, [vault]);
    await pg.goto('http://127.0.0.1:4193/?luma=ws://127.0.0.1:6006'); await pg.fill('#pw', 'testpass123'); await pg.press('#pw', 'Enter'); await pg.waitForTimeout(4000);
    return pg; };
  const body = async pg => (await pg.innerText('body')).replace(/\s+/g, ' ');
  const confirmModal = async (pg, done = true) => { await pg.waitForSelector('.pm .pm-go', { timeout: 8000 }); await pg.click('.pm .pm-go'); if (!done) return; await pg.waitForFunction(() => !document.querySelector('.pm .pm-go'), null, { timeout: 8000 }); await pg.waitForSelector('.pm .pm-done, .pm .pm-warn', { timeout: 20000 }); const bad = await pg.$('.pm .pm-warn'); if (bad && !(await pg.$('.pm .pm-done'))) throw new Error('tx failed: ' + (await bad.innerText())); };
  const closeModal = pg => pg.evaluate(() => window.closeModal && window.closeModal());
  const checksOf = async addr => (await rpc('account_objects', { account: addr, type: 'check' })).account_objects;

  const A = await open('a1'); await A.evaluate(() => goTab('dex')); await A.waitForTimeout(8000); await A.screenshot({ path: '.run/dbg.png' }); console.log(errs.join('|'), (await A.innerText('body')).slice(0,200).replace(/\n/g,' ')); await A.waitForSelector('#dx_head .dxpb', { timeout: 20000 }); await A.waitForTimeout(6000);
  console.log(JSON.stringify(await A.evaluate(() => Array.from(document.querySelector('#dx_head').children).map(e => [e.className || e.tagName, getComputedStyle(e).order, getComputedStyle(e).display, Math.round(e.getBoundingClientRect().y), Math.round(e.getBoundingClientRect().width)])))); console.log(await A.evaluate(() => getComputedStyle(document.querySelector('#dx_head')).display + ' ' + getComputedStyle(document.querySelector('#dx_head')).flexWrap)); await br.close(); srv.close(); process.exit(0);
})();
