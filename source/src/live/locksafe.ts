// LOCKSAFE inside Starsky: the self-custody savings vault as a full page. The app is a separate file (locksafe/index.html)
// loaded on demand. Its frame lives outside #app so a re-render or a tab switch never reloads it (and never drops an open vault).
import { ctx } from './ctx.ts';
import * as M from './market.ts';
let host: HTMLDivElement | null = null;
let timer: any = null;
// hand LockSafe the wallet Starsky already unlocked, so it never asks for a second password. Same-origin frame only; nothing is stored or sent anywhere.
function keyFor(): string {
  try { const me = ctx.toClassic(ctx.account() || ''); const w = ctx.wallets().find(x => { try { return x.seed && ctx.toClassic(x.address) === me; } catch { return false; } }); return w ? String(w.seed) : ''; } catch { return ''; }
}
function sendKey() {
  const f = host && (host.firstChild as HTMLIFrameElement), seed = keyFor();
  if (f && f.contentWindow && seed) f.contentWindow.postMessage({ type: 'starsky-key', seed }, location.origin);
}
// the USD token Starsky prices LUMA against (the issuer most pools use), so LockSafe shows the same dollar values
async function sendUsd() {
  try {
    await M.poolRefs();
    const f = host && (host.firstChild as HTMLIFrameElement);
    if (f && f.contentWindow && M.MAIN_USD) f.contentWindow.postMessage({ type: 'starsky-usd', iss: M.MAIN_USD }, location.origin);
  } catch {}
}
addEventListener('message', e => { if (e.origin === location.origin && e.data && e.data.type === 'ls-ready' && host && e.source === (host.firstChild as HTMLIFrameElement).contentWindow) { sendKey(); sendUsd(); } });
export function shell(): string {
  return `<div id="ls_slot" class="fullpg"></div>`;
}
function place() {
  const slot = document.getElementById('ls_slot');
  if (!host) return;
  if (!slot) { host.style.display = 'none'; return; }
  const r = slot.getBoundingClientRect();
  Object.assign(host.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
}
export function mount(net = '#luma'): void {
  const url = './locksafe/index.html?v=9-' + Date.now().toString(36).slice(0,-3) + net;
  if (!host) {
    host = document.createElement('div');
    host.id = 'ls_host';
    host.style.cssText = 'position:fixed;z-index:30;overflow:hidden;background:#05070f';
    host.innerHTML = '<iframe title="LOCKSAFE" allow="camera; clipboard-write" style="width:100%;height:100%;border:0"></iframe>';
    document.body.appendChild(host);
    addEventListener('resize', place);
  }
  // follow Starsky's LUMA / XRPL selection; only navigate when that selection changes, so tab switches keep an open vault
  if (host.dataset.net !== net) {
    host.dataset.net = net;
    (host.firstChild as HTMLIFrameElement).src = url;
  }
  clearInterval(timer);
  timer = setInterval(() => { place(); }, 300);
  sendKey();
  sendUsd();
  place();
}
export function unmount(): void { clearInterval(timer); if (host) host.style.display = 'none'; }
