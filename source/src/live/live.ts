// Social live. Go live from this device (camera, screen share, camera over screen, a video file, or audio only), preview and record it,
// announce it on the feed, and watch other people's Twitch, Kick, YouTube or direct video streams inside the app.
// Honest limits: a browser cannot push RTMP, so broadcasting to Twitch, Kick or YouTube goes through their own dashboard or OBS (we never see or store a stream key).
// Viewers on LUMA see the announcement and the channel link; chat is the announcement's reply thread. There is no LUMA-hosted video server in this build.
import { esc } from './util.ts';

export interface LiveApi { me: () => string; name: (a: string) => string; posts: () => Array<{ id: string; a: string; t: number; x: string }>; announce: (text: string) => Promise<void>; thread: (id: string) => void; toast: (m: string, bad?: boolean) => void }
type Src = 'cam' | 'screen' | 'both' | 'file' | 'mic';
const L = { src: 'cam' as Src, stream: null as MediaStream | null, rec: null as MediaRecorder | null, chunks: [] as Blob[], recT: 0, title: '', link: (() => { try { return localStorage.getItem('starsky.live.link') || ''; } catch { return ''; } })(), q: '720', mic: true, cam: true, err: '', t0: 0, watch: '', fileUrl: '', raf: 0, extra: [] as MediaStream[], tab: 'watch' as 'watch' | 'go', live: false, peer: null as any, calls: [] as any[], id: '' };
let API: LiveApi | null = null, root: HTMLElement | null = null, tick = 0;
const LSK = 'sc.live.saved';
const saved = (): string[] => { try { return JSON.parse(localStorage.getItem(LSK) || '[]'); } catch { return []; } };
const setSaved = (a: string[]) => { try { localStorage.setItem(LSK, JSON.stringify(a.slice(0, 20))); } catch {} };

/** turn a pasted link into something we can play: twitch, kick, youtube, or a direct video file */
export function embedOf(u: string): { kind: 'iframe' | 'video'; src: string; label: string } | null {
  const s = String(u || '').trim(); let m: RegExpMatchArray | null;
  if ((m = s.match(/^(?:https?:\/\/)?(?:www\.|m\.)?twitch\.tv\/([A-Za-z0-9_]{3,25})(?:[/?#]|$)/i)) && !/^(videos|directory|downloads|p)$/i.test(m[1])) return { kind: 'iframe', src: `https://player.twitch.tv/?channel=${m[1]}&parent=${encodeURIComponent(location.hostname || 'localhost')}&autoplay=true`, label: 'Twitch · ' + m[1] };
  if ((m = s.match(/^(?:https?:\/\/)?(?:www\.)?kick\.com\/([A-Za-z0-9_-]{2,40})(?:[/?#]|$)/i)) && !/^(categories|dashboard|browse)$/i.test(m[1])) return { kind: 'iframe', src: `https://player.kick.com/${m[1]}`, label: 'Kick · ' + m[1] };
  if ((m = s.match(/(?:youtube\.com\/(?:watch\?(?:[^\s#]*&)?v=|live\/|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i))) return { kind: 'iframe', src: `https://www.youtube.com/embed/${m[1]}?autoplay=1`, label: 'YouTube' };
  if (/^https?:\/\/.+\.(mp4|webm|m3u8|mov)(\?|#|$)/i.test(s)) return { kind: 'video', src: s, label: 'Video stream' };
  return null;
}
const urlIn = (x: string) => (x.match(/https?:\/\/[^\s]+/g) || []).find(u => embedOf(u));
const LIVEAGO = 6 * 3600;

function endHost() { const was = L.live, id = L.id; try { for (const c of L.calls) c.close(); L.peer && L.peer.destroy(); } catch { /* */ } L.peer = null; L.calls = []; L.live = false; L.id = ''; if (was && id) void API?.announce(`Stream ended\n#liveend live:${id}`).catch(() => {}); }
function stopStream(keepHost = false) {
  if (!keepHost) endHost();
  cancelAnimationFrame(L.raf); L.raf = 0; if (L.rec && L.rec.state !== 'inactive') try { L.rec.stop(); } catch {}
  for (const s of [L.stream, ...L.extra]) s && s.getTracks().forEach(t => t.stop()); L.stream = null; L.extra = []; clearInterval(tick); tick = 0;
}
const consts = (q: string): MediaTrackConstraints => q === '1080' ? { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } } : q === '480' ? { width: { ideal: 854 }, height: { ideal: 480 }, frameRate: { ideal: 24 } } : { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
async function start() {
  L.err = ''; stopStream(L.live);
  try {
    const md = navigator.mediaDevices; if (!md) throw new Error('This browser does not allow camera or screen capture here. Open the app over https.');
    if (L.src === 'cam') L.stream = await md.getUserMedia({ video: consts(L.q), audio: { echoCancellation: true, noiseSuppression: true } });
    else if (L.src === 'mic') L.stream = await md.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    else if (L.src === 'screen') { if (!md.getDisplayMedia) throw new Error('Screen share is not supported on this device. On a phone use the camera or a video file.'); L.stream = await md.getDisplayMedia({ video: consts(L.q), audio: true }); try { const m = await md.getUserMedia({ audio: true }); L.extra.push(m); m.getAudioTracks().forEach(t => L.stream!.addTrack(t)); } catch {} }
    else if (L.src === 'both') {   // screen with the camera as a picture-in-picture, mixed on a canvas
      if (!md.getDisplayMedia) throw new Error('Screen share is not supported on this device.');
      const scr = await md.getDisplayMedia({ video: consts(L.q), audio: true }), cam = await md.getUserMedia({ video: { width: 640, height: 360 }, audio: true }); L.extra.push(scr, cam);
      const vs = document.createElement('video'), vc = document.createElement('video'); vs.srcObject = scr; vc.srcObject = cam; vs.muted = vc.muted = true; await Promise.all([vs.play(), vc.play()]);
      const cv = document.createElement('canvas'); const st = scr.getVideoTracks()[0].getSettings(); cv.width = st.width || 1280; cv.height = st.height || 720; const g = cv.getContext('2d')!;
      const draw = () => { g.drawImage(vs, 0, 0, cv.width, cv.height); const w = cv.width * 0.22, h = w * 9 / 16, x = cv.width - w - 20, y = cv.height - h - 20; g.save(); g.beginPath(); g.roundRect(x, y, w, h, 14); g.clip(); g.drawImage(vc, x, y, w, h); g.restore(); g.lineWidth = 3; g.strokeStyle = '#fff'; g.beginPath(); g.roundRect(x, y, w, h, 14); g.stroke(); L.raf = requestAnimationFrame(draw); };
      draw(); const out = (cv as any).captureStream(30) as MediaStream; const ac = new AudioContext(), dst = ac.createMediaStreamDestination(); for (const s of [scr, cam]) if (s.getAudioTracks().length) ac.createMediaStreamSource(new MediaStream(s.getAudioTracks())).connect(dst);
      dst.stream.getAudioTracks().forEach(t => out.addTrack(t)); L.stream = out;
    } else {
      if (!L.fileUrl) throw new Error('Choose a video file from this device first.');
      const v = document.getElementById('lv_file') as HTMLVideoElement | null; if (!v) throw new Error('The player is not ready.'); v.src = L.fileUrl; v.loop = true; await v.play().catch(() => {});
      const cs = (v as any).captureStream || (v as any).mozCaptureStream; if (!cs) throw new Error('This browser cannot share a video file. Try Chrome, Edge or Firefox.'); L.stream = cs.call(v) as MediaStream; v.muted = false;
    }
    L.t0 = Date.now(); L.stream!.getVideoTracks().forEach(t => t.addEventListener('ended', () => stop())); L.mic = true; L.cam = true;
    if (L.live) for (const c of L.calls) try { for (const sd of c.peerConnection.getSenders()) { const k = sd.track && sd.track.kind, nt = L.stream!.getTracks().find(t => t.kind === k); if (nt) void sd.replaceTrack(nt); } } catch { /* viewer keeps the old picture until it reconnects */ }
    tick = window.setInterval(stats, 1000);
  } catch (e: any) { L.err = e?.name === 'NotAllowedError' ? 'Permission was refused. Allow camera, microphone or screen sharing in the browser and try again.' : e?.name === 'NotFoundError' ? 'No camera or microphone was found on this device.' : String(e?.message || e); stopStream(); }
  paint();
}
function stop() { stopStream(); paint(); }
function stats() {
  const e = document.getElementById('lv_stats'); if (!e || !L.stream) return; const vt = L.stream.getVideoTracks()[0], s = vt ? vt.getSettings() : {}, sec = Math.floor((Date.now() - L.t0) / 1000);
  e.textContent = `${String(Math.floor(sec / 3600)).padStart(2, '0')}:${String(Math.floor(sec / 60) % 60).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}${s.width ? ` · ${s.width}×${s.height}` : ''}${s.frameRate ? ` · ${Math.round(s.frameRate)} fps` : ''}${L.rec && L.rec.state === 'recording' ? ' · recording' : ''}`;
}
function record() {
  if (!L.stream) return; if (L.rec && L.rec.state === 'recording') { L.rec.stop(); return; }
  const types = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']; const mt = types.find(t => (window as any).MediaRecorder && MediaRecorder.isTypeSupported(t)); if (!mt) { API?.toast('Recording is not supported in this browser.', true); return; }
  L.chunks = []; const r = new MediaRecorder(L.stream, { mimeType: mt }); L.rec = r; r.ondataavailable = e => e.data.size && L.chunks.push(e.data);
  r.onstop = () => { const b = new Blob(L.chunks, { type: mt }), a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'stream-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + (mt.includes('mp4') ? '.mp4' : '.webm'); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 20000); API?.toast('Recording saved to your device', false); paint(); };
  r.start(1000); paint();
}
function snap() { const v = document.getElementById('lv_prev') as HTMLVideoElement | null; if (!v || !v.videoWidth) return; const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d')!.drawImage(v, 0, 0); c.toBlob(b => { if (!b) return; const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'snapshot.png'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 20000); }); }
function toggle(kind: 'mic' | 'cam') { if (!L.stream) return; const tr = kind === 'mic' ? L.stream.getAudioTracks() : L.stream.getVideoTracks(); L[kind] = !L[kind]; tr.forEach(t => (t.enabled = L[kind])); paint(); }

/** The stream a person is running right now: their newest #live post of the last 6 hours, drawn as the first post on their profile. */
export function liveOn(posts: Array<{ id: string; t: number; x: string }>): { id: string; html: string } | null {
  const now = Math.floor(Date.now() / 1000);
  const ended = new Set(posts.filter(x => /#liveend\b/i.test(x.x)).map(x => (/live:(luma-live-[a-z0-9-]+)/.exec(x.x) || [])[1]));
  const p = posts.filter(x => now - x.t <= LIVEAGO && /#live\b/i.test(x.x) && /live:luma-live-[a-z0-9-]+/.test(x.x) && !ended.has((/live:(luma-live-[a-z0-9-]+)/.exec(x.x) || [])[1])).sort((a, b) => b.t - a.t)[0]; if (!p) return null;
  const pid = (/live:(luma-live-[a-z0-9-]+)/.exec(p.x) || [])[1] || '', title = p.x.split('\n')[0].replace(/#\w+/g, '').trim().slice(0, 120) || 'Live now';
  return { id: p.id, html: `<div class="sc-box sc-lvx" style="margin:10px 0;border-color:#f43f5e88"><div class="sc-row" style="justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:8px"><div style="min-width:0"><span style="color:#f43f5e;font-weight:800">● LIVE NOW</span> <b>${esc(title)}</b><div class="sc-m">started ${new Date(p.t * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div></div><button class="sc-btn sm" data-act="chat" data-v="${esc(p.id)}">Chat</button></div><div style="position:relative;padding-top:56.25%;border-radius:14px;overflow:hidden;background:#05070b"><video data-peer="${esc(pid)}" autoplay playsinline controls muted style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#000"></video><div id="lvs_${esc(pid)}" class="sc-m" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:1rem">Connecting to the stream…</div></div><div class="sc-m" style="margin-top:6px">Tap the speaker on the player to turn the sound on.</div></div>` };
}
const cards = (): Array<{ id: string; a: string; t: number; u: string; title: string }> => {
  const now = Math.floor(Date.now() / 1000); const out: any[] = [];
  for (const p of (API?.posts() || [])) { if (now - p.t > LIVEAGO || !/#live\b/i.test(p.x)) continue; const u = urlIn(p.x); if (u) out.push({ id: p.id, a: p.a, t: p.t, u, title: p.x.replace(/https?:\/\/\S+/g, '').replace(/#\w+/g, '').replace(/\s+/g, ' ').trim().slice(0, 90) || 'Live' }); }
  return out.sort((a, b) => b.t - a.t).slice(0, 12);
};
const player = (): string => {
  const e = embedOf(L.watch); if (!L.watch) return '<div class="sc-empty" style="padding:2.2rem 1rem">Pick a live stream below, or paste a Twitch, Kick or YouTube link.</div>';
  if (!e) return '<div class="sc-warn">That link is not a Twitch, Kick or YouTube address, or a direct video file.</div>';
  const box = e.kind === 'video' ? `<video src="${esc(e.src)}" controls autoplay playsinline style="width:100%;height:100%;background:#000"></video>` : `<iframe src="${esc(e.src)}" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" style="width:100%;height:100%;border:0"></iframe>`;
  return `<div style="position:relative;padding-top:56.25%;border-radius:14px;overflow:hidden;background:#000">${`<div style="position:absolute;inset:0">${box}</div>`}</div><div class="sc-row" style="justify-content:space-between;margin-top:8px;flex-wrap:wrap;gap:8px"><b>${esc(e.label)}</b><div class="sc-row" style="gap:6px"><button class="sc-btn sm ghost" onclick="window.lv.save()">Save channel</button><a class="sc-btn sm ghost" href="${esc(L.watch)}" target="_blank" rel="noopener noreferrer">Open site</a></div></div>`;
};
const srcBtn = (k: Src, l: string, d: string) => `<button class="sc-btn sm ${L.src === k ? '' : 'ghost'}" style="flex:1 1 9rem;flex-direction:column;align-items:flex-start;gap:2px;padding:10px 12px;text-align:left" onclick="window.lv.src('${k}')"><b>${l}</b><span style="font-weight:400;font-size:.76rem;opacity:.85;color:inherit">${d}</span></button>`;
function body(): string {
  const tabs = '';
  if (false as boolean) {
    const cs = cards(), sv = saved();
    return `${tabs}<div style="margin-top:12px">${player()}</div>
    <div class="sc-box" style="margin:12px 0"><h4>Watch a stream</h4><div class="sc-row" style="gap:8px"><input class="sc-in" id="lv_url" placeholder="twitch.tv/name · kick.com/name · a YouTube live link" value="${esc(L.watch)}" style="margin:0;flex:1" onkeydown="if(event.key==='Enter')window.lv.play()"><button class="sc-btn sm" onclick="window.lv.play()">Watch</button></div>
    ${sv.length ? `<div class="sc-row" style="gap:6px;flex-wrap:wrap;margin-top:8px">${sv.map((u, i) => `<span class="sc-chip" style="display:inline-flex;gap:6px;align-items:center;padding:4px 10px;border:1px solid var(--sl);border-radius:99px;font-size:.8rem"><a href="#" onclick="window.lv.open(${i});return false" style="color:inherit">${esc((embedOf(u) || { label: u }).label)}</a><a href="#" aria-label="Remove" onclick="window.lv.unsave(${i});return false" style="opacity:.6">×</a></span>`).join('')}</div>` : ''}</div>
    <div class="sc-head" style="font-size:1rem">Live on LUMA now<span class="sc-sub">posts tagged #live in the last 6 hours</span></div>
    ${cs.length ? cs.map(c => `<div class="sc-box" style="margin:8px 0"><div class="sc-row" style="justify-content:space-between;gap:8px;flex-wrap:wrap"><div style="min-width:0"><span style="color:#f43f5e;font-weight:700">● LIVE</span> <b>${esc(API?.name(c.a) || c.a.slice(0, 8))}</b><div class="sc-m" style="overflow:hidden;text-overflow:ellipsis">${esc(c.title)} · ${esc((embedOf(c.u) || { label: '' }).label)}</div></div><div class="sc-row" style="gap:6px"><button class="sc-btn sm" onclick="window.lv.watchUrl('${esc(c.u)}')">Watch</button><button class="sc-btn sm ghost" onclick="window.lv.chat('${esc(c.id)}')">Chat</button></div></div></div>`).join('') : '<div class="sc-empty">Nobody has announced a live stream in the last 6 hours. Go live and be the first.</div>'}`;
  }
  const live = !!L.stream;
  const ctl = live ? `<div class="sc-row" style="gap:6px;flex-wrap:wrap;margin-top:10px"><button class="sc-btn sm ghost" onclick="window.lv.toggle('mic')">${L.mic ? 'Mute mic' : 'Unmute mic'}</button>${L.src !== 'mic' && L.src !== 'file' ? `<button class="sc-btn sm ghost" onclick="window.lv.toggle('cam')">${L.cam ? 'Hide video' : 'Show video'}</button>` : ''}<button class="sc-btn sm ghost" onclick="window.lv.rec()">${L.rec && L.rec.state === 'recording' ? 'Stop and save recording' : 'Record to device'}</button><button class="sc-btn sm ghost" onclick="window.lv.snap()">Snapshot</button><button class="sc-btn sm" style="background:#f43f5e" onclick="window.lv.stop()">End</button></div>` : '';
  const fileIn = L.src === 'file' ? `<div style="margin-top:10px"><input type="file" accept="video/*,audio/*" onchange="window.lv.file(this)"><video id="lv_file" playsinline style="display:none"></video></div>` : '';
  const prev = `<div style="position:relative;padding-top:56.25%;border-radius:14px;overflow:hidden;background:#05070b;margin-top:12px"><video id="lv_prev" autoplay playsinline muted style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain"></video>${live ? '' : `<div class="sc-m" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:1rem">Your preview shows here. Nothing leaves your device until you share it.</div>`}${live ? `<span style="position:absolute;left:10px;top:10px;background:#f43f5e;color:#fff;font-weight:700;font-size:.74rem;padding:3px 8px;border-radius:6px">LIVE PREVIEW</span><span id="lv_stats" style="position:absolute;right:10px;top:10px;background:rgba(0,0,0,.6);color:#fff;font-size:.74rem;padding:3px 8px;border-radius:6px"></span>` : ''}</div>`;
  const dest = (n: string, url: string, tip: string) => `<div class="sc-box" style="margin:8px 0"><div class="sc-row" style="justify-content:space-between;gap:8px;flex-wrap:wrap"><div style="min-width:0"><b>${n}</b><div class="sc-m">${tip}</div></div><a class="sc-btn sm ghost" href="${url}" target="_blank" rel="noopener noreferrer">Open dashboard</a></div></div>`;
  return `${tabs}<div class="sc-box" style="margin:12px 0;border-color:#f43f5e88"><div class="sc-row" style="justify-content:space-between;gap:10px;flex-wrap:wrap"><div style="min-width:0;flex:1 1 16rem"><b>${esc(API ? API.name(API.me()) : 'You')} · go live</b><div class="sc-m">${L.live ? 'You are live. People who open your profile see this stream as your first post and can chat in its replies. Keep this page open while you stream.' : 'Starts your camera or screen and posts the stream as the first post on your profile. Viewers watch it straight from your profile, no other service needed.'}</div></div>${L.live ? '<button class="sc-btn" style="background:#f43f5e" onclick="window.lv.stop()">End stream</button>' : '<button class="sc-btn" style="background:#f43f5e" onclick="window.lv.goNow()">● Go live now</button>'}</div></div><div class="sc-box" style="margin:12px 0"><h4>What to share</h4><div class="sc-row" style="gap:8px;flex-wrap:wrap">${srcBtn('cam', 'Camera', 'Front or back camera and mic')}${srcBtn('screen', 'Screen', 'A window, tab or whole screen')}${srcBtn('both', 'Screen + camera', 'Your face over your screen')}${srcBtn('file', 'Video file', 'A video from this device')}${srcBtn('mic', 'Audio only', 'Talk or music, no picture')}</div>${fileIn}
    <div class="sc-row" style="gap:8px;flex-wrap:wrap;margin-top:10px"><label class="sc-m">Quality <select class="sc-in" style="width:auto;margin:0" onchange="window.lv.q(this.value)"><option value="480" ${L.q === '480' ? 'selected' : ''}>480p, saves data</option><option value="720" ${L.q === '720' ? 'selected' : ''}>720p</option><option value="1080" ${L.q === '1080' ? 'selected' : ''}>1080p</option></select></label>${live ? '' : '<button class="sc-btn sm" onclick="window.lv.start()">Start preview</button>'}</div>${L.err ? `<div class="sc-warn" style="margin-top:8px">${esc(L.err)}</div>` : ''}${prev}${ctl}</div>`;
}
function paint() { if (!root) return; const keep = document.activeElement as HTMLInputElement | null, id = keep && keep.id, ss = keep && (keep as any).selectionStart; root.innerHTML = body(); const v = document.getElementById('lv_prev') as HTMLVideoElement | null; if (v && L.stream) { v.srcObject = L.stream; void v.play().catch(() => {}); } if (id) { const e = document.getElementById(id) as HTMLInputElement | null; if (e) { e.focus(); try { if (ss != null) e.setSelectionRange(ss, ss); } catch {} } } stats(); }
export const busy = () => !!L.stream || L.tab === 'watch' && !!L.watch;   // the Social page must not repaint over a running preview or player
export function mount(el: HTMLElement, api: LiveApi) { root = el; API = api; paint(); }
/** Leaving the Live page must not end a running stream: the streamer goes to their profile to watch it. */
export function unmount() { if (!L.live) stopStream(); root = null; }
const PEERCFG = { config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }] } };
async function host(): Promise<string> {
  const { Peer } = await import('peerjs'), base = 'luma-live-' + String(API?.me() || 'x').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 40) + '-' + Math.random().toString(36).slice(2, 7);
  return new Promise((res, rej) => { const p = new Peer(base, PEERCFG as any); L.peer = p; const t = setTimeout(() => rej(new Error('Could not reach the connection broker. Check your internet and try again.')), 12000);
    p.on('open', id => { clearTimeout(t); L.id = id; res(id); }); p.on('error', (e: any) => { clearTimeout(t); if (!L.live) rej(e); else if (e && e.type === 'network') try { p.reconnect(); } catch { /* */ } }); p.on('disconnected', () => { if (L.live) try { p.reconnect(); } catch { /* */ } });
    p.on('call', (c: any) => { if (!L.stream) return; c.answer(L.stream); L.calls.push(c); const drop = () => { L.calls = L.calls.filter(x => x !== c); paint(); }; c.on('close', drop); c.on('error', drop); paint(); }); });
}
const VW = new Map<string, MediaStream>(), VT = new Map<string, number>();
function dummy(): MediaStream { const c = document.createElement('canvas'); c.width = c.height = 2; c.getContext('2d')!.fillRect(0, 0, 2, 2); const st = (c as any).captureStream(1) as MediaStream; try { const ac = new AudioContext(), d = ac.createMediaStreamDestination(); d.stream.getAudioTracks().forEach(t => st.addTrack(t)); } catch { /* */ } return st; }
/** Called after a profile paints: connects any live-stream card on the page to its streamer, straight from their browser. */
export function attach() {
  watch();
  document.querySelectorAll<HTMLVideoElement>('video[data-peer]').forEach(v => {
    const id = v.dataset.peer || '', st = document.getElementById('lvs_' + id), say = (t: string) => { if (st) { st.style.display = ''; st.textContent = t; } };
    // The streamer looking at their own profile: show the live picture directly, no network round trip.
    if (L.live && L.id === id && L.stream) { if (v.srcObject !== L.stream) { v.srcObject = L.stream; v.muted = true; void v.play().catch(() => {}); } if (st) st.style.display = 'none'; return; }
    const have = VW.get(id);
    if (have && have.active) { if (v.srcObject !== have) { v.srcObject = have; void v.play().catch(() => {}); } if (st) st.style.display = 'none'; return; }
    if (have) { VW.delete(id); VT.delete(id); }
    if (VT.has(id) && Date.now() - (VT.get(id) || 0) < 22000) return; VT.set(id, Date.now());
    say('Connecting to the stream…');
    void (async () => {
      let me: any = null, done = false; const fail = (t: string) => { if (done) return; done = true; try { me && me.destroy(); } catch { /* */ } VT.set(id, Date.now() - 12000); say(t); };
      try {
        const { Peer } = await import('peerjs'); me = new Peer(PEERCFG as any);
        const kill = window.setTimeout(() => fail('This stream is offline or unreachable right now. Trying again…'), 18000);
        me.on('error', (e: any) => { clearTimeout(kill); fail(e && e.type === 'peer-unavailable' ? 'This stream is offline right now.' : 'Could not reach the stream. Trying again…'); });
        me.on('open', () => {
          const call = me.call(id, dummy());
          call.on('stream', (ms: MediaStream) => { clearTimeout(kill); done = true; VW.set(id, ms); const vv = document.querySelector<HTMLVideoElement>(`video[data-peer="${id}"]`); if (vv) { vv.srcObject = ms; vv.muted = true; void vv.play().catch(() => {}); } const s2 = document.getElementById('lvs_' + id); if (s2) s2.style.display = 'none'; });
          call.on('close', () => { VW.delete(id); VT.delete(id); const s2 = document.getElementById('lvs_' + id); if (s2) { s2.style.display = ''; s2.textContent = 'The stream ended.'; } try { me.destroy(); } catch { /* */ } });
          call.on('error', () => { clearTimeout(kill); fail('Could not reach the stream. Trying again…'); });
        });
      } catch { fail('Could not connect to this stream. Trying again…'); }
    })();
  });
}
/** A feed card can sit on screen for a long time: keep trying to connect (and reconnect) while it is visible. */
let watcher = 0;
function watch() { if (watcher) return; watcher = window.setInterval(() => { if (!document.querySelector('video[data-peer]')) { clearInterval(watcher); watcher = 0; return; } attach(); }, 5000); }
(window as any).lv = {
  tab: (t: 'watch' | 'go') => { L.tab = t; paint(); }, src: (s: Src) => { if (L.stream) stopStream(); L.src = s; L.err = ''; paint(); }, q: (q: string) => { L.q = q; if (L.stream) void start(); }, start: () => start(), stop, rec: record, snap, toggle,
  f: (k: 'title' | 'link', v: string) => { (L as any)[k] = v; if (k === 'link') { try { localStorage.setItem('starsky.live.link', v); } catch { /* */ } } },
  goNow: async () => {
    try {
      if (!L.stream) await start(); if (!L.stream) return;
      if (L.live) return; const id = await host(); L.live = true;
      await API!.announce(`${API!.name(API!.me())} is live\n#live live:${id}`); API?.toast('You are live. Your stream is the first post on your profile.', false); paint();
    } catch (e: any) { endHost(); API?.toast(String(e?.message || e), true); paint(); }
  },
  goNowOld: async () => {
    if (!embedOf(L.link.trim())) { API?.toast('Paste your Twitch, Kick or YouTube channel link once below. It is saved, so next time Go live is one tap.', true); (document.getElementById('lv_link') as HTMLInputElement | null)?.focus(); return; }
    if (!L.stream) await start().catch(() => {});
    await (window as any).lv.announce();
  },
  file: (i: HTMLInputElement) => { const f = i.files && i.files[0]; if (!f) return; if (L.fileUrl) URL.revokeObjectURL(L.fileUrl); L.fileUrl = URL.createObjectURL(f); void start(); },
  play: () => { L.watch = ((document.getElementById('lv_url') as HTMLInputElement | null)?.value || '').trim(); paint(); },
  watchUrl: (u: string) => { L.watch = u; L.tab = 'watch'; paint(); window.scrollTo({ top: 0, behavior: 'smooth' }); },
  save: () => { if (!embedOf(L.watch)) return; const s = saved().filter(x => x !== L.watch); s.unshift(L.watch); setSaved(s); API?.toast('Channel saved', false); paint(); },
  open: (i: number) => { L.watch = saved()[i] || ''; paint(); }, unsave: (i: number) => { const s = saved(); s.splice(i, 1); setSaved(s); paint(); },
  chat: (id: string) => API?.thread(id),
  announce: async () => {
    const link = L.link.trim(), e = embedOf(link); if (!e) { API?.toast('Paste your Twitch, Kick or YouTube link first, so viewers have something to watch.', true); return; }
    if (!/^https?:\/\//i.test(link)) { API?.toast('Start the link with https://', true); return; }
    try { await API!.announce(`${L.title.trim() || 'Live now'}\n${link}\n#live`); } catch (x: any) { API?.toast(String(x?.message || x), true); }
  },
};
