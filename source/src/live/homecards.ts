// Home page: three cards under Balance History — light-node rewards (live tally + collect), latest social activity, your posts.
import { ctx } from './ctx.ts';
import { esc, fmt, short } from './util.ts';
import * as NH from './nodehub.ts';
import * as SC from './social.ts';

const $ = (id: string) => document.getElementById(id);
let T = 0;
export function shell() {
  return `<div class="card c4" id="hc_rw"></div><div class="card c4" id="hc_sa"></div><div class="card c4" id="hc_yp"></div>`;
}
const post = (p: any, ago: (t: number) => string) => `<div onclick="window.goTab('social')" style="cursor:pointer;padding:.4rem 0;border-bottom:1px solid #ffffff12"><div class="mut" style="font-size:.74rem">${esc(short(String(ctx.show(p.a)), 6, 4))} · ${ago(p.t)} ago</div><div style="font-size:.86rem;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical">${esc(String(p.x || '').slice(0, 220)) || '<span class="mut">(picture)</span>'}</div></div>`;
export function paint() {
  const rw = $('hc_rw'); if (!rw) { clearInterval(T); T = 0; return; }
  const nat = ctx.native(), r = NH.homeRewards();
  rw.innerHTML = `<div class="k">Rewards</div>
    <div style="font-size:clamp(1.3rem,2.4vw,1.8rem);font-weight:800;margin:.35rem 0">${fmt(r.ready, 6)} <span style="font-size:.6em;opacity:.8">${esc(nat)}</span></div>
    <div class="mut" style="font-size:.78rem">${r.loaded ? (r.on ? 'Light node running: this tally keeps growing.' : 'Light node is off: turn it on under Run a Node to keep earning.') : (r.err ? 'Could not reach the rewards service right now. It retries automatically.' : 'Start a light node under Run a Node to earn rewards.')}</div>
    <table style="margin:.5rem 0;width:100%"><tr><td class="mut">Earned in total</td><td class="r">${r.life == null ? '–' : fmt(r.life, 4)}</td></tr><tr><td class="mut">Collected</td><td class="r">${r.paid == null ? '–' : fmt(r.paid, 4)}</td></tr></table>
    <button class="pri acc" style="width:100%" ${r.loaded && r.ready >= r.min && !r.busy ? '' : 'disabled'} onclick="window.nh.collect()">${r.ready >= r.min || !r.loaded ? 'Collect rewards' : 'Collect at ' + fmt(r.min, 2) + ' ' + esc(nat)}</button>`;
  const me = String(ctx.account() || ''), s = SC.homeSnapshot(me);
  const sa = $('hc_sa'), yp = $('hc_yp');
  if (sa) sa.innerHTML = `<div class="k">Latest social activity</div>${s.latest.length ? s.latest.map(p => post(p, s.ago)).join('') : `<div class="mut" style="padding:1rem 0;font-size:.85rem">${s.n ? 'No posts yet.' : 'Open Social once to load the feed.'}</div>`}<button class="sm" style="margin-top:.5rem" onclick="window.goTab('social')">Open Social</button>`;
  if (yp) yp.innerHTML = `<div class="k">Your posts</div>${s.mine.length ? s.mine.map(p => post(p, s.ago)).join('') : `<div class="mut" style="padding:1rem 0;font-size:.85rem">You have not posted yet.</div>`}<button class="sm" style="margin-top:.5rem" onclick="window.goTab('social')">Write a post</button>`;
}
export function mount() {
  paint(); void NH.homeRewardsLoad().then(paint).catch(() => {});
  clearInterval(T); T = window.setInterval(paint, 1000);
}
