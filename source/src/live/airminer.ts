// AIRMINER inside Starsky: airminer.app shown in a frame as its own page, with a link to open the site itself.
// The frame lives outside #app (like LockSafe) so switching tabs never reloads it.
let host: HTMLDivElement | null = null;
let timer: any = null;
const URL_ = 'https://thecreator715.github.io/airminer/';
export function shell(): string { return `<div id="am_slot" class="fullpg"></div>`; }
function place() {
  const slot = document.getElementById('am_slot');
  if (!host) return;
  if (!slot) { host.style.display = 'none'; return; }
  const r = slot.getBoundingClientRect();
  Object.assign(host.style, { display: 'flex', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
}
export function mount(): void {
  if (!host) {
    host = document.createElement('div'); host.id = 'am_host';
    host.style.cssText = 'position:fixed;z-index:30;overflow:hidden;background:#05070f;flex-direction:column;border-radius:14px';
    host.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 14px;background:linear-gradient(90deg,#ffffff10,#ffffff05);border-bottom:1px solid #ffffff1f;font:700 .85rem system-ui,sans-serif;color:#fff"><span>AIRMINER</span><a href="${URL_}" target="_blank" rel="noopener" style="color:#fff;text-decoration:none;padding:6px 14px;border-radius:99px;background:linear-gradient(135deg,#7c5cff,#38bdf8)">Open Airminer ↗</a></div><iframe title="AIRMINER" src="${URL_}" allow="clipboard-write; fullscreen" referrerpolicy="no-referrer" style="flex:1;width:100%;border:0;background:#fff"></iframe>`;
    document.body.appendChild(host); addEventListener('resize', place);
  }
  clearInterval(timer); timer = setInterval(place, 300); place();
}
export function unmount(): void { clearInterval(timer); if (host) host.style.display = 'none'; }
