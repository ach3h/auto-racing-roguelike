// 新手教程：逐步高亮真实 UI（聚光灯 + 说明卡）。文案 / 目标全在 config/tutorial.json；数值取自 game.json，改规则不用改文案。
// 说明卡永远放在目标元素的上方或下方、不与高亮区重叠；教程按钮在独立浮层里，不会被任何游戏按钮盖住（不再用 z-index 抬高目标元素）。

export function tutorialVars(cfg) {
  const g = cfg.game, L = g.launch || {}, P = g.pit || {}, MG = P.miniGame || {}, D = g.draw || {}, R = D.lapReward || {}, T = g.tires || {}, B = g.build || {};
  const r1 = (x) => String(Math.round(x * 10) / 10);
  return {
    laps: g.race.laps, gridPos: g.race.playerGridPos,
    perfectSec: r1(L.perfectWindowSec), perfectDur: r1(L.perfect ? L.perfect.durationSec : 1.5), jumpHold: r1(L.jumpStart ? L.jumpStart.holdSec : 0.8),
    lapBase: R.base, lapStep: R.step, lapEvery: R.everyLaps, drawTimeout: r1(D.timeoutSec),
    handSize: B.skillHandSize, skillCd: r1(B.skillGlobalCooldownSec),
    tireChoiceSec: r1(P.tireChoiceTimeoutSec), pitMiss: r1(MG.missStationarySec), pitHit: r1((MG.hitExtraSec || 0.3) + 0.6),
    cliffPct: Math.round((T.cliffStart || 0.8) * 100), wornPenalty: r1(T.wornPenaltySec),
  };
}
export const fillText = (s, v) => String(s).replace(/\{(\w+)\}/g, (m, k) => (v[k] != null ? v[k] : m));

export class Tutorial {
  /** opts: {data, vars, root(#tutorial), app(#app), onScene(scene), onClose(completed:boolean)} */
  constructor(o) {
    this.o = o; this.i = 0; this.active = false; this.root = o.root;
    this.root.innerHTML = `<div id="tut-mask"></div><div id="tut-spot"></div>
      <div id="tut-box"><div id="tut-head"><span id="tut-title"></span><span id="tut-step"></span></div>
        <div id="tut-text"></div><div id="tut-flow"></div><div id="tut-text2"></div>
        <div id="tut-foot"><div id="tut-dots"></div><div id="tut-btns"><button id="tut-skip" type="button"></button><button id="tut-prev" type="button"></button><button id="tut-next" type="button"></button></div></div></div>`;
    const q = (s) => this.root.querySelector(s);
    this.mask = q('#tut-mask'); this.spot = q('#tut-spot'); this.box = q('#tut-box');
    q('#tut-next').onclick = () => this.next(); q('#tut-prev').onclick = () => this.go(this.i - 1); q('#tut-skip').onclick = () => this.close(false);
    this.keys = (e) => {
      if (!this.active) return;
      const k = e.key; let used = true;
      if (k === 'Enter' || k === ' ' || k === 'ArrowRight') this.next(); else if (k === 'ArrowLeft') this.go(this.i - 1); else if (k === 'Escape') this.close(false); else used = false;
      if (used) { e.preventDefault(); e.stopImmediatePropagation(); }
    };
    document.addEventListener('keydown', this.keys, true);
  }
  get steps() { return this.o.data.steps; }
  start(fromTitle = false) { this.fromTitle = fromTitle; this.active = true; this.root.classList.remove('hidden'); document.body.classList.add('tut-on'); this.go(0); }
  next() { if (this.i >= this.steps.length - 1) this.close(true); else this.go(this.i + 1); }
  close(completed) {
    if (!this.active) return; this.active = false; this.root.classList.add('hidden');
    document.body.classList.remove('tut-on', 'tut-launch'); this.o.onClose(completed, this.fromTitle);
  }
  go(i) {
    const S = this.steps, B = this.o.data.buttons, V = this.o.vars, f = (t) => fillText(t, V);
    this.i = Math.max(0, Math.min(S.length - 1, i)); const s = S[this.i], q = (x) => this.root.querySelector(x);
    document.body.classList.toggle('tut-launch', s.scene === 'launch'); if (this.o.onScene) this.o.onScene(s.scene || '');
    q('#tut-title').textContent = `${s.icon ? s.icon + ' ' : ''}${s.title}`; q('#tut-step').textContent = `${this.i + 1} / ${S.length}`;
    q('#tut-text').innerHTML = (s.lines || []).map((l) => `<p>${esc(f(l))}</p>`).join('');
    q('#tut-flow').innerHTML = (s.flow || []).map((l, k) => `<span><b>${k + 1}</b>${esc(f(l))}</span>`).join('');
    q('#tut-flow').style.display = s.flow ? '' : 'none';
    q('#tut-text2').innerHTML = (s.after || []).map((l) => `<p>${esc(f(l))}</p>`).join('');
    q('#tut-dots').innerHTML = S.map((_, k) => `<i class="${k === this.i ? 'on' : k < this.i ? 'done' : ''}"></i>`).join('');
    const last = this.i === S.length - 1;
    q('#tut-next').textContent = last ? (this.fromTitle ? B.doneFromTitle : B.done) : B.next; q('#tut-next').classList.toggle('last', last);
    q('#tut-prev').textContent = B.prev; q('#tut-prev').style.visibility = this.i ? 'visible' : 'hidden';
    q('#tut-skip').textContent = last ? '' : B.skip; q('#tut-skip').style.display = last ? 'none' : '';
    this.place();
  }
  // 聚光灯贴到目标元素；说明卡放在目标上方或下方（取空间大的一侧），箭头指向目标
  place() {
    if (!this.active) return; const s = this.steps[this.i], app = this.o.app, ar = app.getBoundingClientRect(), k = ar.width / app.offsetWidth, W = app.offsetWidth, H = app.offsetHeight;
    const el = s.target ? document.querySelector(s.target) : null; let t = null;
    if (el) { const r = el.getBoundingClientRect(); if (r.width > 1 && r.height > 1) t = { l: (r.left - ar.left) / k - 4, t: (r.top - ar.top) / k - 4, r: (r.right - ar.left) / k + 4, b: (r.bottom - ar.top) / k + 4 }; }
    const sp = this.spot, box = this.box;
    if (t) {
      t.l = Math.max(2, t.l); t.t = Math.max(2, t.t); t.r = Math.min(W - 2, t.r); t.b = Math.min(H - 2, t.b);
      Object.assign(sp.style, { display: 'block', left: t.l + 'px', top: t.t + 'px', width: t.r - t.l + 'px', height: t.b - t.t + 'px' });
    } else sp.style.display = 'none';
    this.root.classList.toggle('nospot', !t);
    box.style.top = '0px'; box.style.bottom = 'auto'; const bh = box.offsetHeight, bw = box.offsetWidth; let top, dir = '';
    if (!t) top = Math.round((H - bh) / 2);
    else {
      const below = H - t.b - 14 - 6, above = t.t - 14 - 6;
      if (above >= bh && (above >= below || below < bh)) { top = t.t - 14 - bh; dir = 'down'; }
      else if (below >= bh) { top = t.b + 14; dir = 'up'; }
      else if (above >= below) { top = Math.max(6, t.t - 14 - bh); dir = 'down'; } else { top = Math.min(H - bh - 6, t.b + 14); dir = 'up'; }
    }
    box.style.top = Math.round(top) + 'px'; box.dataset.dir = dir;
    const cx = t ? (t.l + t.r) / 2 : W / 2, bl = box.offsetLeft;
    box.style.setProperty('--ax', Math.max(18, Math.min(bw - 30, cx - bl - 8)) + 'px');
  }
  destroy() { document.removeEventListener('keydown', this.keys, true); }
}
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
