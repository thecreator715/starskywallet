// LOCKSAFE inside Starsky: the self-custody savings vault as a full page. The app is a separate file (locksafe/index.html)
// loaded on demand. Its frame lives outside #app so a re-render or a tab switch never reloads it (and never drops an open vault).
let host: HTMLDivElement | null = null;
let timer: any = null;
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
export function mount(): void {
  if (!host) {
    host = document.createElement('div');
    host.id = 'ls_host';
    host.style.cssText = 'position:fixed;z-index:30;overflow:hidden;background:#05070f';
    host.innerHTML = '<iframe title="LOCKSAFE" src="./locksafe/index.html?v=3" style="width:100%;height:100%;border:0"></iframe>';
    document.body.appendChild(host);
    addEventListener('resize', place);
  }
  clearInterval(timer);
  timer = setInterval(place, 300);
  place();
}
export function unmount(): void { clearInterval(timer); if (host) host.style.display = 'none'; }
