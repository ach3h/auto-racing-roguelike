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
export const PERS_COLORS = { steady: '#7ad3ff', aggressive: '#ff6a3d', defender: '#b0b8c8', balanced: '#a6f06a', gambler: '#ff5fd0' };
export const PERS_NAMES = { steady: '稳健', aggressive: '激进', defender: '防守', balanced: '均衡', gambler: '赌徒' };
const MAX_ROT_SPEED = Math.PI; // 跟拍旋转角速度上限 180°/s（§10）
const ROT_BACK_SEC = 0.35;    // 特写结束 0.35s 内转回默认朝向

export class Renderer {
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
    this.race = race; this.trail = []; this.particles = []; this.cam.init = false; this.setOrder3 = []; this.setOrder2 = [];
    if (!this.track || this.track.track !== race.track) {
      const T = this.assets.themes.A || {};
      this.track = new TrackArt(race.track, T.palette, this.art.themes.A, this.ppu, { image: this.art.track && this.art.track.image });
      this.track.track = race.track;
    }
  }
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
    const [a, b] = this.setOrder3;
    let sh = C.player;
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
    const q = tr.pose(p.dist, p.lateral);
    const lead = 30; // 略偏前方
    const tx = q.x + Math.cos(q.h) * lead, ty = q.y + Math.sin(q.h) * lead;
    const cz = r.camZoom();
    this.cam.zoom = cz === 1 ? 1 : cz.zoom;
    if (!this.cam.init) { this.cam.x = tx; this.cam.y = ty; this.cam.init = true; }
    const sp = Math.max(1, this.race.simSpeed || 1);
    const a = sp >= 4 ? 1 : 1 - Math.exp(-dt * sp * 8); // 镜头平滑按模拟时间；高倍速直接锁定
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
      const spd = kind === 'spark' ? 90 : 25;
      this.particles.push({ kind, x, y, vx: (Math.random() - 0.5) * spd, vy: (Math.random() - 0.5) * spd, t: 0, max: kind === 'spark' ? 0.4 : kind === 'pitsmoke' ? 1.0 : 0.7 });
    }
  }
  handleEvents(evs) {
    const r = this.race;
    for (const e of evs) {
      if (e.type === 'pass') { const c = r.cars[e.by]; const q = r.track.pose(c.dist, c.lateral); this.spawn('spark', q.x, q.y, e.npc ? 2 : 6); if (!e.npc) this.flashT = 1 / 60; }
      if (e.type === 'pitStop') { const c = r.cars[e.car]; const q = r.track.pose(c.dist, c.lateral); this.spawn('pitsmoke', q.x, q.y, 6); }
      if (e.type === 'fx' && e.kind === 'flash') this.flashT = 0.1;
    }
  }
  // 拖尾配色来源（§10）：技能氮气=nitro 青白、赤焰套装氮气=chiyan 橙红、连环超越=chain 品红、黄金时刻=gold
  trailKind(p) {
    const ids = p.buffs.map((b) => b.id + ':' + b.name);
    if (p.buffs.some((b) => b.id === 'S10')) return 'gold';
    if (p.buffs.some((b) => b.id === 'NITRO' && b.name === '连环氮气')) return 'chain';
    if (p.buffs.some((b) => b.id === 'NITRO' && b.name === '赤焰氮气')) return 'chiyan';
    if (p.buffs.some((b) => b.id === 'S01')) return 'nitro';
    return ids.length && 0;
  }
  drawFrameSprite(img, frames, frame, x, y, scale = 1) {
    if (!img) return false;
    const fw = img.width / frames, fh = img.height;
    this.ctx.drawImage(img, Math.floor(frame) * fw, 0, fw, fh, Math.round(x - fw * scale / 2), Math.round(y - fh * scale / 2), fw * scale, fh * scale);
    return true;
  }
  render(dt) {
    const ctx = this.ctx, r = this.race, W = this.cv.width, H = this.cv.height, FX = this.art.fx;
    this.trackFps(dt);
    this.cx = W / 2; this.cy = Math.round(H * 0.6);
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
    for (let ty = Math.floor((py - rad) / TS); ty <= Math.floor((py + rad) / TS); ty++)
      for (let tx = Math.floor((px - rad) / TS); tx <= Math.floor((px + rad) / TS); tx++) {
        if (tx < 0 || ty < 0 || tx * TS > art.wPx || ty * TS > art.hPx) continue;
        ctx.drawImage(art.getTile(tx, ty), tx * TS, ty * TS);
      }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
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
      drawStack(ctx, sh, v.sx, v.sy, v.q.h + c.rot, c.zoom, extra);
      if (v.car.wear >= 1 && Math.random() < 0.15) this.spawn('tiresmoke', v.q.x, v.q.y, 1);
    }
    // 起终点龙门架横梁：Sprite-Stack 实时叠在车辆上方（坐标取美术 track_props；底图只含两侧立柱）
    const gsh = this.art.themes.A && this.art.themes.A.props.gantry, gl = (this.art.track && this.art.track.props && this.art.track.props.gantry) || [];
    if (gsh) for (const g of gl) {
      const [sx, sy] = this.worldToScreen(art.ox + g.x / this.ppu, art.oy + g.y / this.ppu);
      if (sx > -60 && sx < W + 60 && sy > -60 && sy < H + 60) drawStack(ctx, gsh, sx, sy, g.rot + c.rot, c.zoom, null, true);
    }
    // 粒子（美术序列帧：火花 / 进站烟 / 磨穿烟）
    const FR = { spark: [FX.spark, 6], pitsmoke: [FX.pitsmoke, 8], tiresmoke: [FX.tiresmoke, 6] };
    for (const pt of this.particles) {
      pt.t += dt; pt.x += pt.vx * dt; pt.y += pt.vy * dt;
      const [sx, sy] = this.worldToScreen(pt.x, pt.y); const [img, n] = FR[pt.kind];
      const f = Math.min(n - 1, (pt.t / pt.max) * n);
      if (!this.drawFrameSprite(img, n, f, sx, sy, c.zoom)) { ctx.fillStyle = pt.kind === 'spark' ? '#ffd23a' : 'rgba(220,220,220,.7)'; ctx.fillRect(Math.round(sx), Math.round(sy), 2, 2); }
    }
    this.particles = this.particles.filter((pt) => pt.t < pt.max);
    // 车顶标记：AI 性格图标（特写时隐藏，§9.4）/ 玩家箭头 / 调试信息
    const hideIcons = r.cam.active;
    for (const v of vis) {
      const car = v.car, top = Math.round(v.sy - 20 * c.zoom);
      const x0 = Math.round(v.sx);
      if (car.isPlayer) {
        if (!hideIcons) { ctx.fillStyle = '#1d2b53'; ctx.fillRect(x0 - 3, top - 5, 7, 1); ctx.fillStyle = '#ffd23a'; ctx.fillRect(x0 - 2, top - 4, 5, 1); ctx.fillRect(x0 - 1, top - 3, 3, 1); ctx.fillRect(x0, top - 2, 1, 1); }
      } else if (!hideIcons) {
        const im = this.icons['ai_' + car.type];
        if (im) ctx.drawImage(im, x0 - 4, top - 9);
        else {
          const ic = ICONS[car.type]; ctx.fillStyle = '#fff'; ctx.fillRect(x0 - 5, top - 9, 9, 9);
          ctx.fillStyle = PERS_COLORS[car.type];
          for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) if (ic[y][x] === '#') ctx.fillRect(x0 - 4 + x, top - 8 + y, 1, 1);
        }
        if (this.showIntent) { ctx.fillStyle = '#fff'; ctx.font = '6px monospace'; ctx.fillText((car.pushing ? 'PUSH ' : '') + (car.plan ? `${car.compound}${car.lapsOnTires}/${(car.plan[car.stint] || {}).n || '-'}` : ''), v.sx + 6, top - 2); }
      }
      if (car.inPit && car.pitPhase === 'stop') { ctx.fillStyle = '#ffd23a'; ctx.fillRect(x0 - 6, Math.round(v.sy) + 12, Math.round(12 * Math.max(0, car.pitTimer) / 4), 2); }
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
    // 超车瞬间白色闪光 1 帧（代码 fillRect）
    if (this.flashT > 0 || r.cam.flash > 0) { ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.fillRect(0, 0, W, H); this.flashT -= dt; }
  }
}
