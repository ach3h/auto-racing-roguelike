// 渲染（D2）：195×N 逻辑画布、1.2px/世界单位、跟随镜头、缩放/旋转（特写）、Sprite-Stacking 车辆、特效
// 美术定稿风格 A「晨星日间」；资产来自 assets.json（由 tools/sync_assets.py 依据美术 manifest 生成），缺失回退占位
import { drawStack } from './sprites.js';
import { TrackArt } from './trackart.js';

const ICONS = { // 7×7 AI 性格车顶标（占位；有美术 icon_ai_*_9x9 时用美术图）
  steady: ['..###..', '.#####.', '##...##', '##...##', '##...##', '.#####.', '..###..'],
  aggressive: ['...#...', '..##...', '..###..', '.####..', '.#####.', '#######', '.#####.'],
  defender: ['#######', '#######', '#######', '.#####.', '.#####.', '..###..', '...#...'],
  balanced: ['...#...', '..###..', '.#####.', '#######', '.#####.', '..###..', '...#...'],
  gambler: ['#######', '#.#.#.#', '#######', '#.#.#.#', '#######', '#.#.#.#', '#######'],
};
// 车库涂装：第 k 个车库 = 第 k 辆车（与 sheetFor 的车身涂装一致）
export const garageSkins = (race) => race.cars.map((c) => (c.isPlayer ? 'garage_player' : 'garage_ai0' + ((c.idx % 9) + 1)));
export const PERS_COLORS = { steady: '#7ad3ff', aggressive: '#ff6a3d', defender: '#b0b8c8', balanced: '#a6f06a', gambler: '#ff5fd0' };
export const PERS_NAMES = { steady: '稳健', aggressive: '激进', defender: '防守', balanced: '均衡', gambler: '赌徒' };
const MAX_ROT_SPEED = Math.PI; // 跟拍旋转角速度上限 180°/s（§10）
const ROT_BACK_SEC = 0.35;    // 特写结束 0.35s 内转回默认朝向

export class Renderer {
  static _cid = 0;
  constructor(canvas, cfg, art, icons) {
    this.cv = canvas; this.ctx = canvas.getContext('2d');
    this.cfg = cfg; this.assets = cfg.assets; this.ppu = cfg.assets.pxPerUnit;
    this.art = art; this.icons = icons || {};
    this.particles = []; this.trail = [];
    this.cam = { x: 0, y: 0, rot: 0, zoom: 1, init: false, back: null };
    this.showProb = false; this.showIntent = false;
    this.setOrder3 = []; this.setOrder2 = [];
    this.fpsHist = []; this.fps = 60;
  }
  setRace(race) {
    this.race = race; this.trail = []; this.particles = []; this.anims = []; this.jumpTag = {}; this.smokeT0 = new WeakMap(); this.cam.init = false; this.setOrder3 = []; this.setOrder2 = [];
    const online = !!(race.net && race.slots.length > 1), tid = race.track && race.track.def && race.track.def.id, TA = tid && this.art.tracks && this.art.tracks[tid] ? this.art.tracks[tid] : (tid && tid !== 'morningstar' ? null : this.art.track); // v2.0e：按赛道取成品图（新赛道缺图 → 程序烘焙）
    const img = TA && ((online && TA.imageOnline) || TA.image); this.TA = TA;
    if (!this.track || this.track.track !== race.track || this.track.online !== online) {
      const T = this.assets.themes.A || {};
      this.track = new TrackArt(race.track, T.palette, this.art.themes.A, this.ppu, { image: img, grid: race.cars.map((c) => ({ s: c.dist, lat: c.lateral })), hintU: this.cfg.game.track.overtakeZoneHintSec * race.vRef, garageSkins: garageSkins(race) });
      this.track.track = race.track; this.track.online = online;
      this.props = (TA && TA.image && TA.props) || null;
      this.buildCrowdStrips();
    }
  }
  // v1.4 A19 真人色：p1 青 / p2 橙；AI 接管灰
  humanColor(car) { const O = this.assets.onlineUi || {}; if (car.S && car.S.ctl === 'ai') return O.takeover || '#9AA3B5'; return (O.colors || ['#3AD0FF', '#FFB02E'])[car.slot] || '#3AD0FF'; }
  resize(w, h) { this.cv.width = w; this.cv.height = h; this.ctx.imageSmoothingEnabled = false; }
  // §9.4：3 件套整车换品牌涂装（先达成=主涂装，后达成=侧条纹）；2 件套挂件 L→R→C
  updateSetOrder() {
    const act = this.race.build.activeSets;
    const t3 = act.filter((s) => s.tier === 3).map((s) => s.brand), t2 = act.filter((s) => s.tier === 2).map((s) => s.brand);
    this.setOrder3 = this.setOrder3.filter((b) => t3.includes(b)); for (const b of t3) if (!this.setOrder3.includes(b)) this.setOrder3.push(b);
    const only2 = t2.filter((b) => !t3.includes(b));
    this.setOrder2 = this.setOrder2.filter((b) => only2.includes(b)); for (const b of only2) if (!this.setOrder2.includes(b)) this.setOrder2.push(b);
  }
  sheetFor(c) {
    const C = this.art.cars;
    if (!c.isPlayer) return { sh: C.ai[c.idx % 9] || C.player, extra: null };
    const r = this.race;
    if (r.net && c !== r.player) { // 联机对手：品牌 3 件套涂装（无先后记录，按品牌名序），否则真人默认涂装
      const act = c.S.build.activeSets, t3 = act.filter((x) => x.tier === 3).map((x) => x.brand);
      const sh = (t3.length >= 2 && C.stripe[t3[0] + '+' + t3[1]]) || (t3[0] && C.set3[t3[0]]) || C.human[c.slot] || C.player;
      return { sh, extra: null };
    }
    const [a, b] = this.setOrder3;
    let sh = r.net ? (C.human[c.slot] || C.player) : C.player;
    if (a && b && C.stripe[a + '+' + b]) sh = C.stripe[a + '+' + b];
    else if (a && C.set3[a]) sh = C.set3[a];
    const extra = [];
    ['L', 'R', 'C'].forEach((pos, i) => { const br = this.setOrder2[i]; if (br && C.attach[pos][br]) extra.push(C.attach[pos][br]); });
    return { sh, extra: extra.length ? extra : null };
  }
  trackFps(dt) { this.fpsHist.push(dt); if (this.fpsHist.length > 60) this.fpsHist.shift(); this.fps = this.fpsHist.length / this.fpsHist.reduce((a, b) => a + b, 0); }
  worldToScreen(x, y) {
    const c = this.cam, s = this.ppu * c.zoom;
    const dx = (x - c.x) * s, dy = (y - c.y) * s, co = Math.cos(c.rot), si = Math.sin(c.rot);
    return [this.cx + dx * co - dy * si, this.cy + dx * si + dy * co];
  }
  updateCamera(dt) {
    const r = this.race, p = r.player, tr = r.track;
    const q = tr.pose(p.dist, p.lateral), CC = this.cfg.game.camera;
    // v1.2 §10：默认 defaultZoom 0.8（特写倍率相对默认）；前视 = 画面高度 × lookAheadRatio（世界单位）；跟随平滑 followSmoothSec
    const cz = r.camZoom();
    this.cam.zoom = (CC.defaultZoom || 1) * (cz === 1 ? 1 : cz.zoom);
    const lead = (CC.lookAheadRatio || 0) * this.cv.height / (this.ppu * this.cam.zoom);
    const tx = q.x + Math.cos(q.h) * lead, ty = q.y + Math.sin(q.h) * lead;
    if (!this.cam.init) { this.cam.x = tx; this.cam.y = ty; this.cam.init = true; }
    const sp = Math.max(1, this.race.simSpeed || 1);
    const a = sp >= 4 ? 1 : 1 - Math.exp(-dt * sp / (CC.followSmoothSec || 0.125)); // 镜头平滑按模拟时间；高倍速直接锁定
    this.cam.x += (tx - this.cam.x) * a; this.cam.y += (ty - this.cam.y) * a;
    const follow = r.cam.active && r.cam.type === 'follow';
    if (follow) {
      // 随车头朝向旋转，平滑插值，角速度 ≤ 180°/s
      let dr = (-Math.PI / 2 - q.h) - this.cam.rot; while (dr > Math.PI) dr -= 2 * Math.PI; while (dr < -Math.PI) dr += 2 * Math.PI;
      const mx = MAX_ROT_SPEED * dt; this.cam.rot += Math.max(-mx, Math.min(mx, dr * Math.min(1, dt * 8)));
      this.cam.back = null;
    } else if (this.cam.rot !== 0) {
      if (!this.cam.back) { let r0 = this.cam.rot; while (r0 > Math.PI) r0 -= 2 * Math.PI; while (r0 < -Math.PI) r0 += 2 * Math.PI; this.cam.back = { r0, t: 0 }; }
      this.cam.back.t += dt; const k = Math.min(1, this.cam.back.t / ROT_BACK_SEC);
      this.cam.rot = this.cam.back.r0 * (1 - k * k * (3 - 2 * k));
      if (k >= 1) { this.cam.rot = 0; this.cam.back = null; }
    }
  }
  spawn(kind, x, y, n) {
    for (let i = 0; i < n; i++) {
      const spd = kind === 'spark' ? 90 : kind.startsWith('duel') ? 12 : 25;
      this.particles.push({ kind, x, y, vx: (Math.random() - 0.5) * spd, vy: (Math.random() - 0.5) * spd, t: 0, max: kind === 'spark' ? 0.4 : kind === 'pitsmoke' ? 1.0 : kind === 'duelS' ? 0.4 : kind === 'duelL' ? 0.55 : kind === 'kerbdust' ? 0.5 : 0.7 });
    }
  }
  handleEvents(evs) {
    const r = this.race;
    for (const e of evs) {
      if (e.type === 'pass') { const c = r.cars[e.by]; const q = r.track.pose(c.dist, c.lateral); this.spawn('spark', q.x, q.y, e.npc ? 2 : 6); if (!e.npc) this.flashT = 1 / 60; this.cheerAt(((c.dist % r.L) + r.L) % r.L); }
      if (e.type === 'pitGame' && e.result === 'perfect') { // A17 千斤顶落下闪光：车中心沿车向 ±15px 各一份，6 帧 @20fps
        const c = r.player, q = r.track.pose(c.dist, c.lateral), d = 15 / this.ppu;
        if (this.art.fx.jack_flash) for (const k of [-1, 1]) (this.anims || (this.anims = [])).push({ img: this.art.fx.jack_flash, n: 6, fps: 20, x: q.x + Math.cos(q.h) * d * k, y: q.y + Math.sin(q.h) * d * k, t: 0 });
        else this.spawn('spark', q.x, q.y, 10);
        this.flashT = 1 / 60;
      }
      if (e.type === 'launch' && !e.player && e.car != null) (this.jumpTag || (this.jumpTag = {}))[e.car] = 0.8; // A16 AI 头顶「抢跑」0.8 s
      if (e.type === 'pitStop') { const c = r.cars[e.car]; const q = r.track.pose(c.dist, c.lateral); this.spawn('pitsmoke', q.x, q.y, 6); }
      if (e.type === 'fx' && e.kind === 'flash') this.flashT = 0.1;
      if (e.type === 'lap' || e.type === 'finish' || e.type === 'go') this.cheerAt(0); // 过线 / 发车：主直道看台欢呼
    }
  }
  // 拖尾配色来源（§10）：技能氮气=nitro 青白、赤焰套装氮气=chiyan 橙红、连环超越=chain 品红、黄金时刻=gold
  trailKind(p) {
    const K = new Set();
    for (const b of p.buffs) {
      if (b.trail) K.add(b.trail === 'nitroCyanWhite' ? 'nitro' : b.trail); // 卡牌 trail 字段 / 完美起步
      else if (b.id === 'NITRO') K.add(b.name === '连环氮气' ? 'chain' : b.name === '赤焰氮气' ? 'chiyan' : 'nitro');
    }
    for (const k of ['gold', 'chain', 'chiyan', 'nitro']) if (K.has(k)) return k;
    return 0;
  }
  // ---- 观众（美术整图模式）：按 props.standModules 把同一看台的模块预拼成整段条带 × 4 帧（帧 3 = 欢呼），按 crowd_palette 换色 ----
  buildCrowdStrips() {
    this.strips = [];
    const P = this.props, key = this.art.fx.crowd_key, base = this.art.fx.crowd, pal = this.assets.crowdPalette;
    if (!P || !P.standModules || !(key || base)) return;
    let src = base;
    if (key && pal) { // 换色一次 → offscreen
      const cv = document.createElement('canvas'); cv.width = key.width; cv.height = key.height;
      const x = cv.getContext('2d'); x.drawImage(key, 0, 0); const d = x.getImageData(0, 0, cv.width, cv.height), a = d.data;
      const rep = pal.keys.map((k, i) => { const h = (pal.liveries[i] || pal.liveries[0]).main; return [k, [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]]; });
      for (let i = 0; i < a.length; i += 4) { if (!a[i + 3]) continue; for (const [k, c] of rep) if (a[i] === k[0] && a[i + 1] === k[1] && a[i + 2] === k[2]) { a[i] = c[0]; a[i + 1] = c[1]; a[i + 2] = c[2]; break; } }
      x.putImageData(d, 0, 0); src = cv;
    }
    const groups = {};
    for (const m of P.standModules) (groups[m.stand] = groups[m.stand] || []).push(m);
    for (const g of Object.values(groups)) {
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (const m of g) { x0 = Math.min(x0, m.x - 30); y0 = Math.min(y0, m.y - 30); x1 = Math.max(x1, m.x + 30); y1 = Math.max(y1, m.y + 30); }
      x0 = Math.floor(x0); y0 = Math.floor(y0);
      const frames = [0, 1, 2, 3].map((f) => {
        const cv = document.createElement('canvas'); cv.width = Math.ceil(x1 - x0); cv.height = Math.ceil(y1 - y0);
        const x = cv.getContext('2d'); x.imageSmoothingEnabled = false;
        g.forEach((m, j) => {
          const fr = f === 3 ? 3 : (f + j) % 3; // 模块间相位错开
          const th = m.heading * Math.PI / 180 - Math.PI / 2 + (m.side === 'right' ? Math.PI : 0); // 贴图 +y = 行进方向；右侧整体转 180°
          x.setTransform(Math.cos(th), Math.sin(th), -Math.sin(th), Math.cos(th), Math.round(m.x - x0), Math.round(m.y - y0));
          x.drawImage(src, fr * 16, 0, 16, 48, -14, -24, 16, 48);
        });
        return cv;
      });
      this.strips.push({ x0, y0, x1, y1, frames, mods: g, cheer: 0 });
    }
  }
  drawCrowdStrips(ctx, px, py, rad) {
    const t = this.race.t;
    this.strips.forEach((st, i) => {
      if (st.x1 < px - rad || st.x0 > px + rad || st.y1 < py - rad || st.y0 > py + rad) return;
      const f = st.cheer > 0 ? 3 : (Math.floor(t * 4) + i) % 3;
      ctx.drawImage(st.frames[f], st.x0, st.y0);
    });
  }
  tickCheer(dt) { if (this.strips) for (const st of this.strips) if (st.cheer > 0) st.cheer -= dt; }
  // ---- 每车 64 角度预渲染缓存（默认镜头时 1 次 drawImage / 车；含影子 + 1px 深色描边）----
  // outline = v1.4 真人色（A19：剪影 8 方向偏移 2px 藏青 #1D2B53 → 8 方向 1px 真人色 → 车本身，均 × zoom）
  carSprite(sh, extra, ang, zoom, outline = null) {
    const id = (o) => (o._cid || (o._cid = ++Renderer._cid));
    const key = id(sh) + '|' + (extra ? extra.map(id).join(',') : '') + '|' + zoom.toFixed(3) + '|' + (outline || '');
    this.carCache = this.carCache || new Map();
    let set = this.carCache.get(key); if (!set) { set = new Array(64); this.carCache.set(key, set); }
    let k = Math.round(((ang % (2 * Math.PI)) + 2 * Math.PI) / (2 * Math.PI) * 64) % 64;
    if (set[k]) return set[k];
    const S = 56, cxy = S / 2, a = k * 2 * Math.PI / 64;
    const body = document.createElement('canvas'); body.width = body.height = S;
    const bx = body.getContext('2d'); bx.imageSmoothingEnabled = false;
    drawStack(bx, sh, cxy, cxy + 4, a, zoom, extra, true);
    const sil = document.createElement('canvas'); sil.width = sil.height = S;
    const sx = sil.getContext('2d'); sx.drawImage(body, 0, 0); sx.globalCompositeOperation = 'source-in'; sx.fillStyle = '#141826'; sx.fillRect(0, 0, S, S);
    const out = document.createElement('canvas'); out.width = out.height = S;
    const o = out.getContext('2d'); o.imageSmoothingEnabled = false;
    if (sh.shadow) { const sc = sh.scale * zoom, rot = a - Math.PI / 2; o.globalAlpha = 0.35; o.setTransform(Math.cos(rot) * sc, Math.sin(rot) * sc, -Math.sin(rot) * sc, Math.cos(rot) * sc, cxy + 2 * zoom, cxy + 4 + 2 * zoom); o.drawImage(sh.shadow, -sh.W / 2, -sh.L / 2); o.setTransform(1, 0, 0, 1, 0, 0); o.globalAlpha = 1; }
    if (outline) {
      const tint = (col) => { const t = document.createElement('canvas'); t.width = t.height = S; const tx = t.getContext('2d'); tx.drawImage(body, 0, 0); tx.globalCompositeOperation = 'source-in'; tx.fillStyle = col; tx.fillRect(0, 0, S, S); return t; };
      const D8 = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]], navy = tint('#1D2B53'), hc = tint(outline);
      const d2 = Math.max(1, Math.round(2 * zoom)), d1 = Math.max(1, Math.round(1 * zoom));
      for (const [dx, dy] of D8) o.drawImage(navy, dx * d2, dy * d2);
      for (const [dx, dy] of D8) o.drawImage(hc, dx * d1, dy * d1);
    } else for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) o.drawImage(sil, dx, dy);
    o.drawImage(body, 0, 0);
    set[k] = { cv: out, ox: cxy, oy: cxy + 4 };
    return set[k];
  }
  // ⚔ 像素图标（9×9）
  drawSwords(x, y) {
    const fi = this.art.fx.fight;
    if (fi) { const f = Math.floor(this.race.t * 4) % 2; this.ctx.drawImage(fi, f * 16, 0, 16, 16, x - 8, y - 8, 16, 16); return; }
    const ctx = this.ctx, P = ['#.......#', '.#.....#.', '..#...#..', '...#.#...', '....#....', '...#.#...', '.##...##.', '.#.....#.', '#.......#'];
    ctx.fillStyle = '#1d2b53'; ctx.fillRect(x - 6, y - 6, 13, 13); ctx.fillStyle = '#ffd23a'; ctx.fillRect(x - 5, y - 5, 11, 11);
    ctx.fillStyle = '#1d2b53'; for (let j = 0; j < 9; j++) for (let i = 0; i < 9; i++) if (P[j][i] === '#') ctx.fillRect(x - 4 + i, y - 4 + j, 1, 1);
  }
  // 看台观众（v1.2 §8.3 占位）：每块看台 3 排像素小人，按 10 车涂装色随机穿衣，3 帧循环；附近 2 车身内超车 → 欢呼 crowdCheerSec
  drawCrowd(dt, W, H) {
    const ctx = this.ctx, r = this.race, c = this.cam, stands = this.track.env.stands, img = this.art.fx.crowd;
    if (!this.cheer) this.cheer = new Float32Array(stands.length);
    for (let i = 0; i < stands.length; i++) if (this.cheer[i] > 0) this.cheer[i] -= dt;
    const COLS = ['#E0483A', '#3FC9E0', '#A8784A', '#C6F03C', '#7AD3FF', '#FF6A3D', '#F6F2E8', '#A6F06A', '#FF5FD0', '#FFD23A'];
    const z = c.zoom, rad = 40 * z;
    for (let i = 0; i < stands.length; i++) {
      const st = stands[i], [sx, sy] = this.worldToScreen(st.x, st.y);
      if (sx < -rad || sx > W + rad || sy < -rad || sy > H + rad) continue;
      const cheer = this.cheer[i] > 0, a = st.h + c.rot + Math.PI / 2, fl = st.side > 0 ? -1 : 1, ca = Math.cos(a), sa = Math.sin(a);
      // 观众区 = 看台底座左 16px（x=-14..2），图上方 = 行进方向；左侧看台水平翻转
      ctx.setTransform(ca * z * fl, sa * z * fl, -sa * z, ca * z, sx, sy);
      if (img) {
        const f = cheer ? 3 : (Math.floor(r.t * 4) + i) % 3; // 0–2 循环（4fps，相位错开），3 = 欢呼
        ctx.drawImage(img, f * 16, 0, 16, 48, -14, -24, 16, 48);
      } else {
        const fr = Math.floor(r.t * 4) % 3;
        for (let row = 0; row < 4; row++) for (let k = 0; k < 11; k++) {
          const hsh = (i * 131 + row * 17 + k * 7) % 97, bob = cheer ? ((k + fr) % 2 ? -1 : 0) : ((hsh + fr) % 3 === 0 ? -1 : 0);
          ctx.fillStyle = COLS[hsh % 10]; ctx.fillRect(-13 + row * 4 + bob, -22 + k * 4, 2, 2);
        }
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  cheerAt(s) { // 超车 / 过线发生在看台附近（2 车身内）→ 该看台欢呼（帧 3）
    if (this.strips && this.strips.length) {
      const q = this.race.track.pose(s), ppu = this.ppu, X = (q.x - this.track.ox) * ppu, Y = (q.y - this.track.oy) * ppu, R = (2 * this.cfg.track.carLength + this.race.track.width) * ppu;
      for (const st of this.strips) if (st.mods.some((m) => (m.x - X) ** 2 + (m.y - Y) ** 2 < R * R)) st.cheer = Math.max(st.cheer, this.cfg.game.battle.crowdCheerSec * 2);
      return;
    }
    const st = this.track.env.stands, cl = this.cfg.track.carLength, BT = this.cfg.game.battle;
    if (!this.cheer) this.cheer = new Float32Array(st.length);
    for (let i = 0; i < st.length; i++) { let d = Math.abs(st[i].s - s) % this.race.L; d = Math.min(d, this.race.L - d); if (d < 29 + 2 * cl) this.cheer[i] = BT.crowdCheerSec; }
  }
  drawFrameSprite(img, frames, frame, x, y, scale = 1) {
    if (!img) return false;
    const fw = img.width / frames, fh = img.height;
    this.ctx.drawImage(img, Math.floor(frame) * fw, 0, fw, fh, Math.round(x - fw * scale / 2), Math.round(y - fh * scale / 2), fw * scale, fh * scale);
    return true;
  }
  render(dt) {
    const ctx = this.ctx, r = this.race, W = this.cv.width, H = this.cv.height, FX = this.art.fx, BT = this.cfg.game.battle;
    this.trackFps(dt);
    this.cx = W / 2; this.cy = Math.round(H * 0.5);
    this.updateCamera(dt);
    this.updateSetOrder();
    const art = this.track;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = art.th.ground; ctx.fillRect(0, 0, W, H);
    const c = this.cam, co = Math.cos(c.rot), si = Math.sin(c.rot);
    ctx.setTransform(co * c.zoom, si * c.zoom, -si * c.zoom, co * c.zoom, this.cx, this.cy);
    ctx.translate(-Math.round((c.x - art.ox) * this.ppu), -Math.round((c.y - art.oy) * this.ppu));
    const rad = Math.hypot(W, H) / 2 / c.zoom + 4;
    const px = (c.x - art.ox) * this.ppu, py = (c.y - art.oy) * this.ppu, TS = art.TS;
    if (art.image) { // 美术整图（含全部装饰）：裁剪到视口 1 次 drawImage
      const x0 = Math.max(0, Math.floor(px - rad)), y0 = Math.max(0, Math.floor(py - rad)), x1 = Math.min(art.image.width, Math.ceil(px + rad)), y1 = Math.min(art.image.height, Math.ceil(py + rad));
      if (x1 > x0 && y1 > y0) ctx.drawImage(art.image, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);
      this.drawCrowdStrips(ctx, px, py, rad);
    } else {
      for (let ty = Math.floor((py - rad) / TS); ty <= Math.floor((py + rad) / TS); ty++)
        for (let tx = Math.floor((px - rad) / TS); tx <= Math.floor((px + rad) / TS); tx++) {
          if (tx < 0 || ty < 0 || tx * TS > art.wPx || ty * TS > art.hPx) continue;
          ctx.drawImage(art.getTile(tx, ty), tx * TS, ty * TS);
        }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (!art.image) this.drawCrowd(dt, W, H);
    this.tickCheer(dt);
    // v1.4 A22 联机发车格：并排框已烤进 track_art_A_online；只有联机底图缺失时才运行时贴 grid_row910（位姿 = props.gridOnlineRow910，与底图完全重合）
    if (this.track.online && !(this.TA && this.TA.imageOnline) && r.raceT < 20) {
      const GI = this.art.online && this.art.online.gridRow, P9 = this.props && this.props.gridOnlineRow910;
      if (GI) { const q = P9 ? { x: this.track.ox + P9.x / this.ppu, y: this.track.oy + P9.y / this.ppu, h: P9.heading * Math.PI / 180 } : r.track.pose(-20 - 9 * this.cfg.game.race.gridGapSec * r.vRef, 0), [gx, gy] = this.worldToScreen(q.x, q.y), a = q.h + c.rot - Math.PI / 2, z = c.zoom;
        if (gx > -80 && gx < W + 80 && gy > -80 && gy < H + 80) { ctx.setTransform(Math.cos(a) * z, Math.sin(a) * z, -Math.sin(a) * z, Math.cos(a) * z, gx, gy); ctx.drawImage(GI, -GI.width / 2, -GI.height / 2); ctx.setTransform(1, 0, 0, 1, 0, 0); } }
    }
    // 拖尾（玩家，按来源配色）
    const p = r.player, pq = r.track.pose(p.dist, p.lateral);
    const tk = this.trailKind(p);
    this.trail.push({ x: pq.x, y: pq.y, h: pq.h, k: tk }); if (this.trail.length > 18) this.trail.shift();
    const pal = (this.assets.themes.A && this.assets.themes.A.palette && this.assets.themes.A.palette.trails) || { nitro: '#7FE8FF', chiyan: '#FF8A1F', chain: '#FF3FB4', gold: '#FFC21A' };
    for (let i = 0; i < this.trail.length - 2; i++) {
      const b = this.trail[i]; if (!b.k) continue;
      const [sx, sy] = this.worldToScreen(b.x - Math.cos(b.h) * 14, b.y - Math.sin(b.h) * 14);
      const img = FX['streak_' + b.k];
      ctx.globalAlpha = (i + 1) / this.trail.length;
      if (img) { const a = b.h + c.rot + Math.PI; ctx.setTransform(Math.cos(a) * c.zoom, Math.sin(a) * c.zoom, -Math.sin(a) * c.zoom, Math.cos(a) * c.zoom, sx, sy); ctx.drawImage(img, 0, -img.height / 2); ctx.setTransform(1, 0, 0, 1, 0, 0); }
      else { ctx.fillStyle = pal[b.k]; ctx.fillRect(Math.round(sx) - 1, Math.round(sy) - 1, 3, 3); }
    }
    ctx.globalAlpha = 1;
    // 车辆（按屏幕 y 排序）
    const vis = [];
    for (const car of r.cars) {
      const q = r.track.pose(car.dist, car.lateral);
      const [sx, sy] = this.worldToScreen(q.x, q.y);
      if (sx < -50 || sx > W + 50 || sy < -50 || sy > H + 60) continue;
      vis.push({ car, q, sx, sy });
    }
    vis.sort((a, b) => a.sy - b.sy);
    for (const v of vis) {
      const { sh, extra } = this.sheetFor(v.car); if (!sh) continue;
      // 缠斗（v1.2 battle，纯视觉，不影响模拟确定性）：车身 ±wobblePx / ±wobbleDeg @ wobbleHz；朝向随横向速度偏转
      let jx = 0, jy = 0, rot = v.car.v > 1 ? -Math.atan2(v.car.latV || 0, v.car.v) : 0;
      if (v.car.battle && r.phase === 'race' && !v.car.inPit) {
        const w = Math.sin(2 * Math.PI * BT.wobbleHz * r.t + v.car.idx * 1.7);
        jx = Math.round(w * BT.wobblePx); jy = Math.round(Math.cos(2 * Math.PI * BT.wobbleHz * r.t + v.car.idx) * BT.wobblePx * 0.5);
        rot += w * BT.wobbleDeg * Math.PI / 180;
      }
      const hcol = r.net && v.car.isPlayer ? this.humanColor(v.car) : null;
      if (!r.cam.active || hcol) { const cs = this.carSprite(sh, extra, v.q.h + c.rot + rot, c.zoom, hcol); ctx.drawImage(cs.cv, Math.round(v.sx + jx - cs.ox), Math.round(v.sy + jy - cs.oy)); }
      else drawStack(ctx, sh, v.sx + jx, v.sy + jy, v.q.h + c.rot + rot, c.zoom, extra); // 特写缩放时直接绘制
      // 压路肩烟尘（弯道、贴近白线）
      if (FX.kerbdust && !v.car.inPit && r.phase === 'race' && r.track.segAt(v.car.dist) === 1 && Math.abs(v.car.lateral) > r.track.widthAt(v.car.dist) / 2 - 0.8 * r.track.carWidth && Math.random() < dt * 3) this.spawn('kerbdust', v.q.x - Math.cos(v.q.h) * 14, v.q.y - Math.sin(v.q.h) * 14, 1);
      if (v.car.wear >= 1 && Math.random() < 0.15) this.spawn('tiresmoke', v.q.x, v.q.y, 1);
      const ws = v.car.isPlayer && v.car.buffs.find((b) => b.fx === 'wheelSmoke');
      if (ws) { // A16 糟糕起步后轮白烟：fx_launch_smoke 8 帧 @10fps 不循环；锚点 (12,2) 对齐左 / 右后轮后沿，右轮水平翻转
        const SM = FX.launch_smoke, T0 = this.smokeT0 || (this.smokeT0 = new WeakMap());
        if (!T0.has(ws)) T0.set(ws, r.t);
        const f = Math.floor((r.t - T0.get(ws)) * 10);
        if (SM && f < 8) {
          const a = v.q.h + c.rot - Math.PI / 2 + Math.PI, z = c.zoom, ca = Math.cos(a), sa = Math.sin(a);
          for (const sd of [-1, 1]) {
            const lx = sd * 5, ly = -13, wx = v.q.x + Math.cos(v.q.h) * ly - Math.sin(v.q.h) * lx, wy = v.q.y + Math.sin(v.q.h) * ly + Math.cos(v.q.h) * lx;
            const [sx, sy] = this.worldToScreen(wx, wy);
            ctx.setTransform(ca * z * (sd > 0 ? -1 : 1), sa * z * (sd > 0 ? -1 : 1), -sa * z, ca * z, sx, sy);
            ctx.drawImage(SM, f * 24, 0, 24, 20, -12, -2, 24, 20);
          }
          ctx.setTransform(1, 0, 0, 1, 0, 0);
        } else if (!SM && Math.random() < 0.6) this.spawn('tiresmoke', v.q.x - Math.cos(v.q.h) * 12, v.q.y - Math.sin(v.q.h) * 12, 2);
      }
    }
    // 并排火花：纵向重叠且横向间距 < sparkLateralGap 车宽 → 每对 1–2 次/秒；玩家缠斗对象之间画 ⚔
    if (r.phase === 'race') {
      const cw = r.track.carWidth, cl = this.cfg.track.carLength, [s0, s1] = BT.sparksPerSec;
      for (let i = 0; i < vis.length; i++) for (let j = i + 1; j < vis.length; j++) {
        const A = vis[i].car, Bc = vis[j].car; if (A.inPit || Bc.inPit || A.finished || Bc.finished) continue;
        let ds = Math.abs(A.dist - Bc.dist) % r.L; ds = Math.min(ds, r.L - ds);
        if (ds < cl && Math.abs(A.lateral - Bc.lateral) < BT.sparkLateralGap * cw && Math.random() < dt * (s0 + Math.random() * (s1 - s0))) {
          this.spawn(FX.duel_spark_s ? (Math.random() < 0.3 ? 'duelL' : 'duelS') : 'spark', (vis[i].q.x + vis[j].q.x) / 2, (vis[i].q.y + vis[j].q.y) / 2, FX.duel_spark_s ? 1 : 3);
        }
      }
      if (p.battle && !p.inPit) {
        const o = (p.ahead && p.gapAhead <= BT.gapSec) ? p.ahead : (p.behind && p.gapBehind <= BT.gapSec) ? p.behind : null;
        if (o) { const qo = r.track.pose(o.dist, o.lateral), [mx, my] = this.worldToScreen((pq.x + qo.x) / 2, (pq.y + qo.y) / 2); this.drawSwords(Math.round(mx), Math.round(my - 26)); }
      }
    }
    // 维修区技师换胎（美术 fx_pitcrew 10 帧 @5fps，叠在车上方；缺图画 3 个像素小人）
    for (const v of vis) if (v.car.inPit && v.car.pitPhase === 'stop') {
      const fumble = v.car.isPlayer && r.pitGame && r.pitGame.result === 'miss' && FX.pitcrew_fumble; // A17 卡螺母：技师慌张 2 帧 @4fps 替换 fx_pitcrew
      const PC = fumble || FX.pitcrew, h = v.q.h + c.rot;
      if (PC) { // 10 帧 @5fps = 2 s，位置 = props.pit.garages[车].pitBox（缺省 = 车位置）
        const st = this.cfg.game.pit.stationarySec, f = fumble ? Math.floor(r.t * 4) % 2 : Math.max(0, Math.min(9, Math.floor((st - Math.max(0, isFinite(v.car.pitTimer) ? v.car.pitTimer : st)) * 5)));
        const gb = this.props && this.props.pit && this.props.pit.garages && (this.props.pit.garages.find((g) => g.i === v.car.idx) || this.props.pit.garages[v.car.idx]), B = gb && gb.pitBox;
        let px0 = v.sx, py0 = v.sy, a = h - Math.PI / 2;
        if (B) { [px0, py0] = this.worldToScreen(this.track.ox + B.x / this.ppu, this.track.oy + B.y / this.ppu); a = B.heading * Math.PI / 180 + c.rot - Math.PI / 2; }
        ctx.setTransform(Math.cos(a) * c.zoom, Math.sin(a) * c.zoom, -Math.sin(a) * c.zoom, Math.cos(a) * c.zoom, px0, py0);
        ctx.drawImage(PC, f * 36, 0, 36, 46, -18, -23, 36, 46); ctx.setTransform(1, 0, 0, 1, 0, 0); continue;
      }
      const fr = Math.floor(r.t * 6) % 2;
      for (const [dx, dy] of [[-8, -7], [8, -7], [0, 8]]) {
        const x = v.sx + (dx * Math.cos(h) - dy * Math.sin(h)) * c.zoom, y = v.sy + (dx * Math.sin(h) + dy * Math.cos(h)) * c.zoom;
        ctx.fillStyle = '#1d2b53'; ctx.fillRect(Math.round(x) - 1, Math.round(y) - 1 - fr, 3, 3); ctx.fillStyle = '#ffd23a'; ctx.fillRect(Math.round(x), Math.round(y) - 2 - fr, 1, 1);
      }
    }
    // 起终点门架（A14）：横梁画在车上方、屏幕上移 18px；大屏上移 22px（圈数文字代码叠加）；五灯 7 帧（0 灭、1–5 亮、6 全绿）
    {
      // 位置 / 朝向 / 抬高量优先取美术 track_props_A.gantry（像素坐标），否则取 s=0
      const G = this.props && this.props.gantry, ppu = this.ppu;
      const g0 = G ? { x: this.track.ox + G.x / ppu, y: this.track.oy + G.y / ppu, h: G.heading * Math.PI / 180 } : r.track.pose(0);
      const LB = G ? G.beamLiftPx : 18, LL = G ? G.lightsLiftPx : 18, LS = G ? G.screenLiftPx : 22 + 13;
      const [gx, gy] = this.worldToScreen(g0.x, g0.y), WD = (this.art.themes.A && this.art.themes.A.wide) || {};
      if (gx > -120 && gx < W + 120 && gy > -120 && gy < H + 120) {
        const a = g0.h + c.rot - Math.PI / 2, z = c.zoom, ca = Math.cos(a), sa = Math.sin(a); // 贴图 +y = 行进方向
        // 四灯灯板 gantry_lights4 帧：0 全灭，1–4 红灯依次亮，5 全绿。计时只由模拟（race.redLit / greenAt）驱动，UI 层门架 ui_gantry4 显示同一状态
        const nL = r.launchCfg.redLights || 4, GREEN = nL + 1;
        const lit = r.phase === 'lights' ? (r.launchCfg.enabled ? Math.min(nL, r.redLit || 0) : 0) : (r.raceT < 1.0 ? GREEN : 0);
        const beam = WD.gantry_beam && WD.gantry_beam.img, scr = WD.gantry_screen && WD.gantry_screen.img, lights = WD.gantry_lights4 && WD.gantry_lights4.img;
        if (beam) {
          ctx.globalAlpha = 0.25; ctx.setTransform(ca * z, sa * z, -sa * z, ca * z, gx + 3, gy + 3); ctx.fillStyle = '#02025a'; ctx.fillRect(-beam.width / 2, -beam.height / 2, beam.width, beam.height); ctx.globalAlpha = 1;
          ctx.setTransform(ca * z, sa * z, -sa * z, ca * z, gx, gy - LB * z); ctx.drawImage(beam, -beam.width / 2, -beam.height / 2);
          if (lights) { const fw = lights.width / 6; ctx.setTransform(ca * z, sa * z, -sa * z, ca * z, gx, gy - LL * z); ctx.drawImage(lights, lit * fw, 0, fw, lights.height, -fw / 2, -lights.height / 2, fw, lights.height); }
          if (scr) {
            ctx.setTransform(z, 0, 0, z, gx, gy - LS * z); ctx.drawImage(scr, -scr.width / 2, -scr.height / 2); // 大屏保持正向，文字可读
            ctx.fillStyle = '#ffd23a'; ctx.font = '8px FP12, monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            const L = r.order && r.order[0]; ctx.fillText(`LAP ${Math.min(r.laps, (L ? L.lapsDone : 0) + 1)}/${r.laps}  P1 ${L ? L.name : ''}`, 0, 1); ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
          }
          ctx.setTransform(1, 0, 0, 1, 0, 0);
        } else {
          const half = (r.track.widthAt(0) / 2 + 10) * this.ppu * z, lift = 12 * z, a0 = g0.h + c.rot, ux = -Math.sin(a0), uy = Math.cos(a0);
          for (const sd of [-1, 1]) { ctx.fillStyle = '#8A2A22'; ctx.fillRect(Math.round(gx + ux * half * sd) - 1, Math.round(gy + uy * half * sd - lift), 3, Math.round(lift)); }
          ctx.save(); ctx.translate(gx, gy - lift); ctx.rotate(a0); ctx.fillStyle = '#E8493B'; ctx.fillRect(-2 * z, -half, 4 * z, half * 2);
          for (let k = 0; k < nL; k++) { ctx.fillStyle = k < lit && lit < GREEN ? '#ff2a2a' : lit === GREEN ? '#2aff5a' : '#2a2a2a'; ctx.fillRect(-1.5 * z, (k - (nL - 1) / 2) * 5 * z - 1.5 * z, 3 * z, 3 * z); }
          ctx.restore();
        }
      }
    }
    // 粒子（美术序列帧：火花 / 进站烟 / 磨穿烟）
    const FR = { kerbdust: [FX.kerbdust, 6], spark: [FX.spark, 6], pitsmoke: [FX.pitsmoke, 8], tiresmoke: [FX.tiresmoke, 6], duelS: [FX.duel_spark_s, 6], duelL: [FX.duel_spark_l, 8] };
    const fxScale = c.zoom / (this.cfg.game.camera.defaultZoom || 1); // §9.8：默认 0.8 镜头时特效按 1/zoom 放大 = 屏幕 1:1
    for (const pt of this.particles) {
      pt.t += dt; pt.x += pt.vx * dt; pt.y += pt.vy * dt;
      const [sx, sy] = this.worldToScreen(pt.x, pt.y); const [img, n] = FR[pt.kind];
      const f = Math.min(n - 1, (pt.t / pt.max) * n);
      if (!this.drawFrameSprite(img, n, f, sx, sy, fxScale)) { ctx.fillStyle = pt.kind === 'spark' ? '#ffd23a' : 'rgba(220,220,220,.7)'; ctx.fillRect(Math.round(sx), Math.round(sy), 2, 2); }
    }
    this.particles = this.particles.filter((pt) => pt.t < pt.max);
    for (const an of this.anims || []) { an.t += dt; const [sx, sy] = this.worldToScreen(an.x, an.y); this.drawFrameSprite(an.img, an.n, Math.min(an.n - 1, an.t * an.fps), sx, sy, fxScale); }
    this.anims = (this.anims || []).filter((an) => an.t * an.fps < an.n);
    for (const k in this.jumpTag || {}) this.jumpTag[k] -= dt;
    // 车顶标记：AI 性格图标（特写时隐藏，§9.4）/ 玩家箭头 / 调试信息
    const hideIcons = r.cam.active;
    for (const v of vis) {
      const car = v.car, top = Math.round(v.sy - 20 * c.zoom);
      const x0 = Math.round(v.sx);
      if (car.isPlayer && r.net) { // A19 车顶菱形：车精灵中心向上 9×zoom（帧 p1 / p2 / 灰）
        const M = this.art.online && this.art.online.roof;
        if (M) { const f = car.S.ctl === 'ai' ? 2 : car.slot; ctx.drawImage(M, f * 7, 0, 7, 7, Math.round(v.sx - 3.5 * c.zoom), Math.round(v.sy - 9 * c.zoom - 3.5 * c.zoom), Math.round(7 * c.zoom), Math.round(7 * c.zoom)); }
      } else if (car.isPlayer) {
        if (!hideIcons) { ctx.fillStyle = '#1d2b53'; ctx.fillRect(x0 - 3, top - 5, 7, 1); ctx.fillStyle = '#ffd23a'; ctx.fillRect(x0 - 2, top - 4, 5, 1); ctx.fillRect(x0 - 1, top - 3, 3, 1); ctx.fillRect(x0, top - 2, 1, 1); }
      } else if (!hideIcons) {
        const im = this.icons['ai_' + car.type];
        if (im) ctx.drawImage(im, x0 - 4, top - 9);
        const JT = this.jumpTag && this.jumpTag[car.idx], TG = FX.tag_ai_false;
        if (JT > 0 && TG) ctx.drawImage(TG, Math.round(x0 - TG.width / 2), top - 9 - 2 - TG.height); // 底边中点在车顶图标上方 2px，屏幕 1:1
        else {
          const ic = ICONS[car.type]; ctx.fillStyle = '#fff'; ctx.fillRect(x0 - 5, top - 9, 9, 9);
          ctx.fillStyle = PERS_COLORS[car.type];
          for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) if (ic[y][x] === '#') ctx.fillRect(x0 - 4 + x, top - 8 + y, 1, 1);
        }
        if (this.showIntent) { ctx.fillStyle = '#fff'; ctx.font = '6px monospace'; ctx.fillText((car.pushing ? 'PUSH ' : '') + (car.plan ? `${car.compound}${car.lapsOnTires}/${(car.plan[car.stint] || {}).n || '-'}` : ''), v.sx + 6, top - 2); }
      }
      if (car.inPit && car.pitPhase === 'stop' && isFinite(car.pitTimer)) { ctx.fillStyle = '#ffd23a'; ctx.fillRect(x0 - 6, Math.round(v.sy) + 12, Math.round(12 * Math.max(0, car.pitTimer) / 4), 2); }
    }
    if (this.showProb && p.ahead && p.gapAhead < 1.2) {
      const pp = r.passProb(p, p.ahead);
      ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(2, H - 12, 86, 10); ctx.fillStyle = '#ffd23a'; ctx.font = '8px monospace'; ctx.fillText(`p=${(pp.p * 100).toFixed(0)}% d=${pp.delta.toFixed(2)}s`, 4, H - 4);
    }
    // 特写：屏幕边缘速度线（美术 3 帧）
    if (r.cam.active) {
      const k = (r.camZoom().k || 0);
      if (FX.speedlines) { ctx.globalAlpha = k; const fw = FX.speedlines.width / 3; ctx.drawImage(FX.speedlines, (Math.floor(r.t * 12) % 3) * fw, 0, fw, FX.speedlines.height, 0, 0, W, H); ctx.globalAlpha = 1; }
    }
    // 加强速度线（屏幕空间，6 帧）：氮气 / 极速技能时
    if (FX.speedlines_hi && !r.cam.active && p.buffs.some((b) => b.effects.some((e) => e.key === 'speedMul' && e.value > 1))) {
      const fw = FX.speedlines_hi.width / 6; ctx.globalAlpha = 0.85; ctx.drawImage(FX.speedlines_hi, (Math.floor(r.t * 12) % 6) * fw, 0, fw, FX.speedlines_hi.height, 0, 0, W, H); ctx.globalAlpha = 1;
    }
    // 超车瞬间白色闪光 1 帧（代码 fillRect）
    if (this.flashT > 0 || r.cam.flash > 0) { ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.fillRect(0, 0, W, H); this.flashT -= dt; }
  }
}
