// LOCKSAFE inside Starsky: the self-custody savings vault as a full page. The app is a separate file (locksafe/index.html)
// loaded on demand. Its frame lives outside #app so a re-render or a tab switch never reloads it (and never drops an open vault).
let host: HTMLDivElement | null = null;
let timer: any = null;
export function shell(): string {
  return `<div class="row" style="gap:.6rem;justify-content:space-between;align-items:center;margin-bottom:.6rem;flex-wrap:wrap"><span class="mut" style="font-size:.8rem">LOCKSAFE keeps its own wallet. Starsky never passes it your keys.</span><a class="mut" href="./locksafe/" target="_blank" rel="noopener" style="font-size:.8rem">Open in its own tab</a></div><div id="ls_slot" style="height:calc(100vh - 10rem);min-height:560px"></div>`;
}
function place() {
  const slot = document.getElementById('ls_slot');
  if (!host) return;
  if (!slot) { host.style.display = 'none'; return; }
  const r = slot.getBoundingClientRect();
  Object.assign(host.style, { display: 'block', left: r.left + scrollX + 'px', top: r.top + scrollY + 'px', width: r.width + 'px', height: r.height + 'px' });
}
export function mount(): void {
  if (!host) {
    host = document.createElement('div');
    host.id = 'ls_host';
    host.style.cssText = 'position:absolute;z-index:2;border-radius:14px;overflow:hidden;border:1px solid rgba(255,255,255,.1);background:#05070f';
    host.innerHTML = '<iframe title="LOCKSAFE" src="./locksafe/index.html" style="width:100%;height:100%;border:0"></iframe>';
    document.body.appendChild(host);
    addEventListener('resize', place);
  }
  clearInterval(timer);
  timer = setInterval(place, 300);
  place();
}
export function unmount(): void { clearInterval(timer); if (host) host.style.display = 'none'; }
