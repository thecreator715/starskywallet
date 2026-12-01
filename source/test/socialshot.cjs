const { chromium } = require('playwright'); const fs = require('fs'), http = require('http'), path = require('path'); const { webcrypto: C } = require('crypto');
const seed = JSON.parse(fs.readFileSync(__dirname + '/.run/seed-main.json')), b64 = u => Buffer.from(u).toString('base64');
const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'));
const srv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end(html); }).listen(4198);
(async () => {
  const salt = C.getRandomValues(new Uint8Array(16)), iv = C.getRandomValues(new Uint8Array(12)), km = await C.subtle.importKey('raw', Buffer.from('testpass123'), 'PBKDF2', false, ['deriveKey']);
  const key = await C.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' }, km, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const data = { accounts: [{ id: 'a1', label: 'Trader', seed: seed.trader.master_seed, address: seed.trader.account_id, type: 'luma' }], active: 'a1' };
  const vault = JSON.stringify({ v: 1, iter: 250000, salt: b64(salt), iv: b64(iv), ct: b64(new Uint8Array(await C.subtle.encrypt({ name: 'AES-GCM', iv }, key, Buffer.from(JSON.stringify(data))))) });
  const br = await chromium.launch(), errs = [], pg = await br.newPage({ viewport: { width: 1500, height: 940 } });
  pg.on('pageerror', e => errs.push(String(e).slice(0, 200)));
  await pg.addInitScript(([v]) => { if (!localStorage.getItem('starsky.vault')) { localStorage.setItem('starsky.vault', v); localStorage.setItem('starsky.cfg', JSON.stringify({ net: 'main', urls: { main: 'ws://127.0.0.1:6006' }, usd: {}, book: [], lockMin: 15 })); } }, [vault]);
  await pg.goto('http://127.0.0.1:4198/?luma=ws://127.0.0.1:6006'); await pg.fill('#pw', 'testpass123'); await pg.press('#pw', 'Enter'); await pg.waitForTimeout(3500);
  await pg.evaluate(() => window.goTab('social')); await pg.waitForTimeout(5000);
  const log=[]; pg.on('console',m=>log.push(m.text().slice(0,160)));
  const posts=["Just moved my first 100 LUMA to USD with SWAP. Best route picked for me. $LUMA #starsky","Poll: which token should I split my next swap into? #swap $USD $GOLD"];
  for (const t of posts){
    await pg.click('textarea, .sc-comp textarea, [contenteditable]').catch(()=>{});
    await pg.keyboard.type(t,{delay:5});
    await pg.waitForTimeout(500);
    await pg.click('#sc-go').catch(e=>log.push('noclick '+e.message.slice(0,80)));
    await pg.waitForTimeout(7000);
  }
  fs.mkdirSync('/tmp/luma-site/shots',{recursive:true});
  await pg.screenshot({path:'/tmp/luma-site/shots/social_feed.png'});
  console.log(JSON.stringify({errs,log:log.slice(-8)}));
  await br.close(); srv.close();
})();
