// Home page: three cards under Balance History — light-node rewards (live tally + collect), latest social activity, your posts.
import { ctx } from './ctx.ts';
import { esc, fmt, short } from './util.ts';
import * as NH from './nodehub.ts';
import * as SC from './social.ts';

const $ = (id: string) => document.getElementById(id);
let T = 0;
export function shell(middle: string) {
  return `<div class="card c3 hc" id="hc_rw"></div>${middle}<div class="card c3 hc" id="hc_yp"></div>`;
}
(window as any).hcLight = () => { try { (window as any).nh.toggle(); } catch { /* page not ready */ } setTimeout(paint, 50); };
(window as any).hcPost = (id: string) => SC.openPost(id);
const post = (p: any, ago: (t: number) => string, av: (a: string) => string) => `<div onclick="window.hcPost('${esc(p.id)}')" title="Open this post" style="cursor:pointer;display:flex;gap:.55rem;align-items:flex-start;padding:.4rem .2rem;border-bottom:1px solid #ffffff12;border-radius:8px">${av(p.a)}<div style="min-width:0"><div class="mut" style="font-size:.7rem">${ago(p.t)} ago</div><div style="font-size:.8rem;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere">${esc(String(p.x || '').slice(0, 160)) || '<span class="mut">(picture)</span>'}</div></div></div>`;
export function paint() {
  const rw = $('hc_rw'); if (!rw) { clearInterval(T); T = 0; return; }
  const nat = ctx.native(), r = NH.homeRewards();
  rw.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:.5rem"><div class="k">Rewards</div><label title="Turn your light node ${r.on ? 'off' : 'on'}" class="mut" style="display:flex;align-items:center;gap:.4rem;cursor:pointer;font-size:.72rem">Light node<span onclick="window.hcLight()" role="switch" aria-checked="${r.on}" tabindex="0" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();window.hcLight()}" style="position:relative;width:38px;height:22px;border-radius:22px;background:${r.on ? '#35d6a0' : '#ffffff2a'};transition:background .2s;flex:none"><i style="position:absolute;top:3px;left:${r.on ? 19 : 3}px;width:16px;height:16px;border-radius:50%;background:#fff;transition:left .2s"></i></span></label></div>
    <div style="font-size:clamp(1.3rem,2.4vw,1.8rem);font-weight:800;margin:.35rem 0">${fmt(r.ready, 6)} <span style="font-size:.6em;opacity:.8">${esc(nat)}</span></div>
    <div class="mut" style="font-size:.78rem">${r.loaded ? (r.on ? 'Light node running: this tally keeps growing.' : 'Light node is off: turn it on under Run a Node to keep earning.') : (r.err ? 'Could not reach the rewards service right now. It retries automatically.' : 'Start a light node under Run a Node to earn rewards.')}</div>
    <table style="margin:.5rem 0;width:100%"><tr><td class="mut">Earned in total</td><td class="r">${r.life == null ? '–' : fmt(r.life, 4)}</td></tr><tr><td class="mut">Collected</td><td class="r">${r.paid == null ? '–' : fmt(r.paid, 4)}</td></tr></table>
    <button class="pri acc" style="width:100%" ${r.loaded && r.ready >= r.min && !r.busy ? '' : 'disabled'} onclick="window.nh.collect()">${r.ready >= r.min || !r.loaded ? 'Collect rewards' : 'Collect at ' + fmt(r.min, 2) + ' ' + esc(nat)}</button>`;
  const me = String(ctx.account() || ''), s = SC.homeSnapshot(me);
  const yp = $('hc_yp');
  if (yp) yp.innerHTML = `<div class="k">Your posts</div>${s.mine.length ? s.mine.map(p => post(p, s.ago, s.av)).join('') : `<div class="mut" style="padding:1rem 0;font-size:.85rem">You have not posted yet.</div>`}<button class="sm" style="margin-top:.5rem" onclick="window.goTab('social')">Write a post</button>`;
}
export function mount() {
  paint(); void NH.homeRewardsLoad().then(paint).catch(() => {});
  clearInterval(T); T = window.setInterval(paint, 1000);
}
