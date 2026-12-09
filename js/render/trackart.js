// 赛道烘焙：按 pxPerUnit（1.2px/单位）把 track.json 画成像素地图；按 256px 瓦片懒加载 + LRU
// 同一套代码也用于导出整张赛道 PNG 给美术描画（?export=track）
import { wrap, fwd } from '../core/track.js';
import { drawStack } from './sprites.js';

function hash(x, y) { let h = (x * 374761393 + y * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }

export class TrackArt {
  constructor(track, palette, art, ppu, opts = {}) {
    const P = palette || {};
    // 调色板（美术 assets/ui/style*/palette.json）→ 赛道配色
    this.th = { ground: (P.grass || ['#62B04C'])[0], ground2: (P.grass || [0, '#58A545'])[1], asphalt: P.asphalt || '#5C6270', asphaltDark: P.asphalt_c || '#545A67',
      rubber: P.rubber || '#4B505C', kerbA: (P.kerb || ['#E03A2E'])[0], kerbB: (P.kerb || [0, '#F6F2E8'])[1], line: P.line || '#F4F1EA', zone: P.zone || '#FFD23A', pit: P.pit || '#7A7F8C',
      pitLine: P.pit_line || '#FFD23A', tree: '#2f7d3a', stand: P.stand || '#B9BFCC' };
    this.art = art || { props: {}, tileset: null };
    this.tr = track; this.ppu = ppu;
    this.TS = 256; this.cache = new Map(); this.maxTiles = opts.maxTiles || 48;
    this.pad = 220;
    const b = track.bounds;
    this.ox = b.x0 - this.pad; this.oy = b.y0 - this.pad;
    this.wU = b.x1 - b.x0 + 2 * this.pad; this.hU = b.y1 - b.y0 + 2 * this.pad;
    this.wPx = Math.ceil(this.wU * ppu); this.hPx = Math.ceil(this.hU * ppu);
    // 美术成品图：同原点同尺寸时直接作为底图（含草地/路肩/装饰），程序自带树/看台/区标签不再绘制
    const im = opts.image;
    this.image = im && Math.abs(im.width - this.wPx) <= 2 && Math.abs(im.height - this.hPx) <= 2 ? im : null;
    if (im && !this.image) console.warn('track image size mismatch', im.width, im.height, this.wPx, this.hPx);
    this.buildPaths();
    this.buildDecor();
  }
  buildPaths() {
    const t = this.tr;
    const center = new Path2D();
    for (let i = 0; i <= t.N; i++) { const k = i % t.N; i ? center.lineTo(t.X[k], t.Y[k]) : center.moveTo(t.X[k], t.Y[k]); }
    center.closePath();
    this.center = center;
    const pit = new Path2D(), p = t.pit;
    for (let d = 0; d <= p.len; d += 4) { const q = t.pose(p.entry + d, t.pitLateral(p.entry + d)); d ? pit.lineTo(q.x, q.y) : pit.moveTo(q.x, q.y); }
    this.pitPath = pit;
  }
  // 道具：树 / 看台 / 路灯（确定性哈希摆放）
  buildDecor() {
    const t = this.tr, W = t.width, step = 46;
    this.trees = []; this.lights = [];
    const b = t.bounds;
    for (let y = b.y0 - 160; y < b.y1 + 160; y += step) for (let x = b.x0 - 160; x < b.x1 + 160; x += step) {
      const jx = x + (hash(x, y) - 0.5) * step, jy = y + (hash(y, x) - 0.5) * step;
      if (hash(x + 7, y + 3) > 0.42) continue;
      let dmin = 1e9;
      for (let i = 0; i < t.N; i += 3) { const dx = t.X[i] - jx, dy = t.Y[i] - jy; const d = dx * dx + dy * dy; if (d < dmin) dmin = d; }
      dmin = Math.sqrt(dmin);
      if (dmin > W / 2 + 70 && dmin < 420) this.trees.push({ x: jx, y: jy, r: 7 + hash(jx | 0, jy | 0) * 7 });
    }
    for (let s = 0; s < t.L; s += 260) { const q = t.pose(s, -(W / 2 + 14)); this.lights.push({ x: q.x, y: q.y }); }
  }
  tileKey(tx, ty) { return tx + ',' + ty; }
  getTile(tx, ty) {
    const k = this.tileKey(tx, ty);
    let c = this.cache.get(k);
    if (c) { this.cache.delete(k); this.cache.set(k, c); return c; }
    c = document.createElement('canvas'); c.width = c.height = this.TS;
    if (this.image) { const x = c.getContext('2d'); x.imageSmoothingEnabled = false; x.fillStyle = this.th.ground; x.fillRect(0, 0, this.TS, this.TS); x.drawImage(this.image, tx * this.TS, ty * this.TS, this.TS, this.TS, 0, 0, this.TS, this.TS); }
    else this.paint(c.getContext('2d'), tx * this.TS, ty * this.TS, this.TS, this.TS);
    this.cache.set(k, c);
    if (this.cache.size > this.maxTiles) this.cache.delete(this.cache.keys().next().value);
    return c;
  }
  // 在 ctx 上画出像素区域 [px,py,w,h]（像素坐标，以 ox/oy 为原点）
  paint(ctx, px, py, w, h) {
    const th = this.th, t = this.tr, ppu = this.ppu, W = t.width;
    ctx.imageSmoothingEnabled = false;
    const gp = this.pattern(ctx, 'grass_a'), gp2 = this.pattern(ctx, 'grass_b');
    if (gp) {
      ctx.save(); ctx.translate(-px, -py);
      ctx.fillStyle = gp; ctx.fillRect(px, py, w, h);
      if (gp2) { ctx.fillStyle = gp2; for (let y = Math.floor(py / 32) * 32; y < py + h; y += 32) for (let x = Math.floor(px / 32) * 32; x < px + w; x += 32) if (hash(x, y) < 0.3) ctx.fillRect(x, y, 32, 32); }
      ctx.restore();
    } else {
      ctx.fillStyle = th.ground; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = th.ground2;
      for (let y = 0; y < h; y += 2) for (let x = (y / 2) % 2 ? 1 : 0; x < w; x += 4) if (hash(px + x, py + y) < 0.35) ctx.fillRect(x, y, 2, 2);
    }
    ctx.save();
    ctx.translate(-px, -py); ctx.scale(ppu, ppu); ctx.translate(-this.ox, -this.oy);
    const view = { x0: this.ox + px / ppu - 40, y0: this.oy + py / ppu - 40, x1: this.ox + (px + w) / ppu + 40, y1: this.oy + (py + h) / ppu + 40 };
    const inView = (x, y, m = 0) => x > view.x0 - m && x < view.x1 + m && y > view.y0 - m && y < view.y1 + m;
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    // 维修通道
    ctx.strokeStyle = th.asphaltDark; ctx.lineWidth = 26; ctx.stroke(this.pitPath);
    ctx.strokeStyle = this.pattern(ctx, 'pit_lane', true) || th.pit; ctx.lineWidth = 22; ctx.stroke(this.pitPath);
    // 路肩外缘（草地边）
    ctx.strokeStyle = th.asphaltDark; ctx.lineWidth = W + 6; ctx.stroke(this.center);
    ctx.strokeStyle = this.pattern(ctx, 'asphalt', true) || th.asphalt; ctx.lineWidth = W; ctx.stroke(this.center);
    ctx.strokeStyle = th.rubber; ctx.globalAlpha = 0.35; ctx.lineWidth = 8; ctx.stroke(this.center); ctx.globalAlpha = 1;
    // 维修通道分隔线
    ctx.setLineDash([6, 6]); ctx.strokeStyle = th.pitLine; ctx.lineWidth = 1; ctx.stroke(this.pitPath); ctx.setLineDash([]);
    // 路肩（弯道外侧红白块）
    for (let i = 0; i < t.N; i++) {
      if (Math.abs(t.CURV[i]) < 0.0035) continue;
      const x = t.X[i], y = t.Y[i]; if (!inView(x, y, 30)) continue;
      const h0 = t.H[i], side = t.CURV[i] > 0 ? 1 : -1;
      for (const sd of [side, -side]) {
        const off = sd * (W / 2 - 1.5);
        const qx = x + Math.sin(h0) * off, qy = y - Math.cos(h0) * off;
        ctx.fillStyle = Math.floor((i * t.step) / 6) % 2 ? th.kerbA : th.kerbB;
        ctx.save(); ctx.translate(qx, qy); ctx.rotate(h0); ctx.fillRect(-t.step / 2 - 0.5, -1.6, t.step + 1, 3.2); ctx.restore();
      }
    }
    // 边线
    for (let i = 0; i < t.N; i += 1) {
      const x = t.X[i], y = t.Y[i]; if (!inView(x, y, 30) || Math.abs(t.CURV[i]) >= 0.0035) continue;
      const h0 = t.H[i];
      ctx.fillStyle = th.line;
      for (const sd of [1, -1]) { const off = sd * (W / 2 - 1); ctx.fillRect(x + Math.sin(h0) * off - 0.5, y - Math.cos(h0) * off - 0.5, 1.2, 1.2); }
    }
    // 超车区地面标记：箭头纹 + 两侧虚线块
    for (const z of t.zones) {
      const len = fwd(z.from, z.to, t.L);
      for (let d = 0; d < len; d += 34) {
        const q = t.pose(z.from + d); if (!inView(q.x, q.y, 30)) continue;
        ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(q.h);
        ctx.fillStyle = th.zone; ctx.globalAlpha = 0.9;
        ctx.beginPath(); ctx.moveTo(4, 0); ctx.lineTo(-4, -7); ctx.lineTo(-1, -7); ctx.lineTo(7, 0); ctx.lineTo(-1, 7); ctx.lineTo(-4, 7); ctx.closePath(); ctx.fill();
        ctx.fillRect(-6, -W / 2 + 3, 10, 2); ctx.fillRect(-6, W / 2 - 5, 10, 2);
        ctx.restore();
      }
      const q = t.pose(z.from + 20); // 区名牌
      if (inView(q.x, q.y, 60)) { ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(q.h); ctx.fillStyle = th.zone; ctx.fillRect(-3, W / 2 + 4, 14, 9); ctx.fillStyle = '#111'; ctx.font = 'bold 8px monospace'; ctx.fillText(z.id, 1, W / 2 + 12); ctx.restore(); }
    }
    // 起终点格子线
    { const q = t.pose(0); ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(q.h);
      for (let yy = -W / 2; yy < W / 2; yy += 3) for (let xx = 0; xx < 6; xx += 3) { ctx.fillStyle = ((yy / 3 + xx / 3) & 1) ? '#111' : '#f4f4f4'; ctx.fillRect(xx - 3, yy, 3, 3); }
      ctx.restore(); }
    // 发车格
    for (let g = 0; g < 10; g++) {
      const vRef = t.L / 60, s = -20 - g * 0.3 * vRef; const q = t.pose(s, g % 2 ? -8 : 8);
      if (!inView(q.x, q.y, 20)) continue;
      ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(q.h); ctx.fillStyle = th.line; ctx.fillRect(14, -6, 1.5, 12); ctx.fillRect(4, -6, 10, 1.2); ctx.fillRect(4, 4.8, 10, 1.2); ctx.restore();
    }
    // 维修车位
    for (let k = -4; k <= 5; k++) {
      const s = t.pit.box + k * 34; const q = t.pose(s, t.pit.laneOffset + 13);
      if (!inView(q.x, q.y, 20)) continue;
      ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(q.h); ctx.fillStyle = k === 0 ? th.pitLine : th.asphaltDark; ctx.fillRect(-12, -3, 24, 7); ctx.restore();
    }
    ctx.restore();
    this.paintProps(ctx, px, py, w, h);
  }
  // 道具：切片条带（树 / 看台 / 车库 / 龙门架 / 路灯），烘焙进瓦片；缺失时画程序化占位
  paintProps(ctx, px, py, w, h) {
    const t = this.tr, ppu = this.ppu, P = this.art.props || {}, th = this.th;
    const toPx = (x, y) => [(x - this.ox) * ppu - px, (y - this.oy) * ppu - py];
    if (!this.items) {
      const items = [];
      for (let s = -560; s < 900; s += 56) { const q = t.pose(s, t.pit.laneOffset + 44); items.push({ k: 'stand', x: q.x, y: q.y, h: q.h }); }
      for (let k = -4; k <= 5; k++) { const q = t.pose(t.pit.box + k * 34, t.pit.laneOffset + 24); items.push({ k: 'garage', x: q.x, y: q.y, h: q.h }); }
      { const q = t.pose(0); items.push({ k: 'gantry', x: q.x, y: q.y, h: q.h }); }
      for (const tr of this.trees) items.push({ k: 'tree' + (1 + Math.floor(hash(tr.x | 0, tr.y | 0) * 3)), x: tr.x, y: tr.y, h: hash(tr.y | 0, 3) * 6.28, r: tr.r });
      for (const l of this.lights) items.push({ k: 'lamp', x: l.x, y: l.y, h: 0, lamp: true });
      items.sort((a, b) => a.y - b.y);
      this.items = items;
    }
    for (const it of this.items) {
      const [sx, sy] = toPx(it.x, it.y);
      if (sx < -70 || sy < -70 || sx > w + 70 || sy > h + 70) continue;
      const sh = P[it.k];
      if (sh) { drawStack(ctx, sh, sx, sy, it.h, 1, null, false); continue; }
      if (it.k.startsWith('tree')) { ctx.fillStyle = th.tree; ctx.beginPath(); ctx.arc(sx, sy, it.r * ppu, 0, 7); ctx.fill(); }
      else if (it.k === 'stand') { ctx.fillStyle = th.stand; ctx.fillRect(sx - 30, sy - 12, 60, 24); }
      else if (it.k === 'lamp') { ctx.fillStyle = '#444'; ctx.fillRect(sx - 2, sy - 2, 4, 4); }
    }
  }
  pattern(ctx, name, world) {
    const ts = this.art.tileset; if (!ts) return null;
    const i = ts.names.indexOf(name); if (i < 0) return null;
    this._pc = this._pc || {};
    if (!this._pc[name]) { const c = document.createElement('canvas'); c.width = c.height = ts.tile; c.getContext('2d').drawImage(ts.img, i * ts.tile, 0, ts.tile, ts.tile, 0, 0, ts.tile, ts.tile); this._pc[name] = c; }
    const p = ctx.createPattern(this._pc[name], 'repeat');
    if (world && p.setTransform) p.setTransform(new DOMMatrix().scale(1 / this.ppu));
    return p;
  }
  // 整张导出（给美术描画用）
  renderFull() {
    const c = document.createElement('canvas'); c.width = this.wPx; c.height = this.hPx;
    this.paint(c.getContext('2d'), 0, 0, this.wPx, this.hPx);
    return c;
  }
  renderCenterline() {
    const c = document.createElement('canvas'); c.width = this.wPx; c.height = this.hPx;
    const x = c.getContext('2d'), t = this.tr, ppu = this.ppu;
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.save(); x.scale(ppu, ppu); x.translate(-this.ox, -this.oy);
    x.strokeStyle = '#ccc'; x.lineWidth = t.width; x.stroke(this.center);
    x.strokeStyle = '#d33'; x.lineWidth = 1 / ppu; x.stroke(this.center);
    x.strokeStyle = '#36c'; x.lineWidth = 1 / ppu; x.stroke(this.pitPath);
    x.fillStyle = '#000'; x.font = `${12 / ppu}px sans-serif`;
    t.def.points.forEach((p, i) => { const q = t.pose(t.ctrlS[i]); x.fillRect(q.x - 2, q.y - 2, 4, 4); x.fillText(`${i}${p.label ? ' ' + p.label : ''} [${p.tag}]`, q.x + 4, q.y - 4); });
    for (const z of t.zones) { const a = t.pose(z.from), b = t.pose(z.to); x.fillStyle = '#0a0'; x.fillRect(a.x - 4, a.y - 4, 8, 8); x.fillRect(b.x - 4, b.y - 4, 8, 8); x.fillText('zone ' + z.id, a.x + 6, a.y + 12); }
    const s0 = t.pose(0); x.fillStyle = '#f0f'; x.fillText('START/FINISH s=0', s0.x + 6, s0.y + 24);
    x.restore();
    return c;
  }
}
