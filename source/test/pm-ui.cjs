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

  const A = await open('a1');   await A.waitForTimeout(500); await A.waitForTimeout(6000);
  const rows = ["Order type|Market swap", "Route|AMM pool", "Rate|1 LUMA ≈ 301.04M MINT", "Execution price|0.000000003322 LUMA per MINT", "Price impact|36.31%", "Trading fee|0.3% · 0.0003 LUMA ≈ $0.1947", "Slippage tolerance|1%", "Minimum received|29,803,041.16827969 MINT ≈ $40.92", "Network fee|0.000001 LUMA", "LUMA balance after|145.0K", "MINT balance after|≈ 42.00M"];
  await A.evaluate(rows => { const m = document.createElement('div'); m.className = 'modal'; m.innerHTML = `<div class="card"><div class="pm" style="--pm:#34d399"><div class="pm-h"><span class="pm-dot"></span>Buy MINT</div><div class="pm-flow"><div class="pm-leg"><small>You pay</small><b>0.32 LUMA</b><span>≈ $64.9</span></div><div class="pm-arrow">→</div><div class="pm-leg r"><small>You receive</small><b>MINT</b><span>≈ $64.9</span></div></div><div class="pm-grid">${rows.map(r => { const [k, v] = r.split('|'); return `<div class="pm-r"><span>${k}<i>?</i></span><b>${v}</b></div>`; }).join('')}</div><div class="pm-warn">⚠ High price impact: this buy moves the price by 36.3%, so you get noticeably less than the quoted rate.</div><div class="pm-note">Signed with your wallet and sent straight to the network. Nothing is held by Starsky.</div><div class="pm-btns"><button class="grow">Cancel</button><button class="pri grow pm-go">Confirm anyway</button></div></div></div>`; document.body.appendChild(m); }, rows);
  await A.waitForTimeout(300); await A.screenshot({ path: '.run/pm.png' });
  const r = await A.evaluate(() => { const c = document.querySelector('.modal .card'), b = document.querySelector('.pm-go').getBoundingClientRect(); return [c.scrollHeight, c.clientHeight, Math.round(b.bottom), innerHeight]; }); console.log(JSON.stringify(r));
  await br.close(); srv.close(); process.exit(0);
})();
