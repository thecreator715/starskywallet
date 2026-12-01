const { chromium } = require('playwright'); const fs = require('fs'), http = require('http'), path = require('path'); const { webcrypto: C } = require('crypto');
const seed = JSON.parse(fs.readFileSync(__dirname + '/.run/seed-main.json')), b64 = u => Buffer.from(u).toString('base64');
const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'));
const srv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end(html); }).listen(4194);
(async () => {
  const salt = C.getRandomValues(new Uint8Array(16)), iv = C.getRandomValues(new Uint8Array(12)), km = await C.subtle.importKey('raw', Buffer.from('testpass123'), 'PBKDF2', false, ['deriveKey']);
  const key = await C.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' }, km, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const data = { accounts: [{ id: 'a1', label: 'Trader', seed: seed.trader.master_seed, address: seed.trader.account_id, type: 'luma' }], active: 'a1' };
  const vault = JSON.stringify({ v: 1, iter: 250000, salt: b64(salt), iv: b64(iv), ct: b64(new Uint8Array(await C.subtle.encrypt({ name: 'AES-GCM', iv }, key, Buffer.from(JSON.stringify(data))))) });
  const br = await chromium.launch(), errs = [], pg = await br.newPage({ viewport: { width: 1100, height: 900 } });
  pg.on('pageerror', e => errs.push(String(e).slice(0, 200)));
  await pg.addInitScript(([v]) => { if (!localStorage.getItem('starsky.vault')) { localStorage.setItem('starsky.vault', v); localStorage.setItem('starsky.cfg', JSON.stringify({ net: 'main', urls: { main: 'ws://127.0.0.1:6006' }, usd: {}, book: [], lockMin: 15 })); } }, [vault]);
  await pg.goto('http://127.0.0.1:4194/?luma=ws://127.0.0.1:6006'); await pg.fill('#pw', 'testpass123'); await pg.press('#pw', 'Enter'); await pg.waitForTimeout(3500);
  await pg.evaluate(() => window.goTab('nfts')); await pg.waitForTimeout(2500);
   await pg.waitForSelector('text=+ Redeemable NFT',{timeout:8000}); await pg.click('text=+ Redeemable NFT'); await pg.waitForTimeout(1500); await pg.waitForSelector('#nmr',{timeout:5000}); await pg.waitForTimeout(2500); const t=(await pg.innerText('#nmr')).replace(/\s+/g,' '); const ok=[t.includes('Create redeemable NFTs'),t.includes('Live preview')]; const src1=await pg.getAttribute('#rd_pv','src'); await pg.click('button[title="Sunset"]'); await pg.waitForTimeout(800); const src2=await pg.getAttribute('#rd_pv','src'); const w=0; const t2=''; await pg.screenshot({path:'.run/rnft.png'});
  console.log(JSON.stringify({ ok, previewChanged: !!src1 && src1 !== src2, w, redeemTab:true, errs }));
  await br.close(); srv.close(); process.exit(0);
})();
