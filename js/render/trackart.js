// 赛道烘焙：按 pxPerUnit（1.2px/单位）把 track.json 画成像素地图；按 256px 瓦片懒加载 + LRU
// 同一套代码也用于导出整张赛道 PNG 给美术描画（?export=track）
import { wrap, fwd } from '../core/track.js';
import { drawStack } from './sprites.js';

const GARAGE_COLORS = ['#E0483A', '#3FC9E0', '#A8784A', '#C6F03C', '#7AD3FF', '#FF6A3D', '#B0B8C8', '#A6F06A', '#FF5FD0', '#FFD23A']; // 10 个车库按车队涂装色

function hash(x, y) { let h = (x * 374761393 + y * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }

export class TrackArt {
  constructor(track, palette, art, ppu, opts = {}) {
    const P = palette || {};
    // 调色板（美术 assets/ui/style*/palette.json）→ 赛道配色
    this.th = { ground: (P.grass || ['#62B04C'])[0], ground2: (P.grass || [0, '#58A545'])[1], asphalt: P.asphalt || '#5C6270', asphaltDark: P.asphalt_c || '#545A67',
      rubber: P.rubber || '#4B505C', kerbA: (P.kerb || ['#E03A2E'])[0], kerbB: (P.kerb || [0, '#F6F2E8'])[1], line: P.line || '#F4F1EA', zone: P.zone || '#FFD23A', pit: P.pit || '#7A7F8C',
      pitLine: P.pit_line || '#FFD23A', tree: '#2f7d3a', stand: P.stand || '#B9BFCC', standRoof: P.stand_roof || '#E8493B', garage: P.garage_wall || '#CFD5DF', sand: P.sand || '#E6D29A' };
    this.art = art || { props: {}, tileset: null };
    this.tr = track; this.ppu = ppu; this.opts = opts;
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
    this.buildEnv();
    if (this.image) { this.trees = []; this.lights = []; } else this.buildDecor(); // 成品图已含全部装饰：不再画程序装饰
  }
  buildPaths() {
    const t = this.tr, N = t.N;
    const center = new Path2D();
    for (let i = 0; i <= N; i++) { const k = i % N; i ? center.lineTo(t.X[k], t.Y[k]) : center.moveTo(t.X[k], t.Y[k]); }
    center.closePath();
    this.center = center;
    // 变宽路面（v1.2：直道 60 / 弯道 52 单位）：左右边缘两条闭环，evenodd 填充
    this.roadPath = (extra = 0) => {
      const P = new Path2D();
      for (const sd of [1, -1]) {
        for (let i = 0; i <= N; i++) { const k = i % N, o = sd * (t.WID[k] / 2 + extra), h = t.H[k]; const x = t.X[k] + Math.sin(h) * o, y = t.Y[k] - Math.cos(h) * o; i ? P.lineTo(x, y) : P.moveTo(x, y); }
        P.closePath();
      }
      return P;
    };
    this.edgePath = (sd, inset) => {
      const P = new Path2D();
      for (let i = 0; i <= N; i++) { const k = i % N, o = sd * (t.WID[k] / 2 - inset), h = t.H[k]; const x = t.X[k] + Math.sin(h) * o, y = t.Y[k] - Math.cos(h) * o; i ? P.lineTo(x, y) : P.moveTo(x, y); }
      P.closePath(); return P;
    };
    const rl = new Path2D();
    for (let i = 0; i <= N; i++) { const k = i % N, o = t.RL[k], h = t.H[k]; const x = t.X[k] + Math.sin(h) * o, y = t.Y[k] - Math.cos(h) * o; i ? rl.lineTo(x, y) : rl.moveTo(x, y); }
    this.rlPath = rl;
    const pit = new Path2D(), p = t.pit;
    for (let d = 0; d <= p.len; d += 4) { const q = t.pose(p.entry + d, t.pitLateral(p.entry + d)); d ? pit.lineTo(q.x, q.y) : pit.moveTo(q.x, q.y); }
    this.pitPath = pit;
  }
  wAt(s) { return this.tr.widthAt(s); }
  // 环境放置（track.json environment，v1.2 §8.3）：缓冲区 / 轮胎墙 / 距离牌 / 广告牌 / 看台模块（看台位置也供观众实时绘制）
  buildEnv() {
    const t = this.tr, E = t.def.environment || {}, S = (p) => t.ctrlS[p], ppu = this.ppu;
    const rng = (r) => ({ from: S(r.fromPoint), len: fwd(S(r.fromPoint), S(r.toPoint), t.L) });
    const outAt = (s0, len) => { let a = 0; for (let d = 0; d < len; d += t.step) a += t.CURV[t.idx(s0 + d)]; return a > 0 ? 1 : -1; }; // 曲率>0 右转 → 外侧在左(+)
    const env = { runoff: [], tyreWalls: [], boards: [], billboards: [], stands: [] };
    for (const r of E.sand || []) { const q = rng(r); env.runoff.push({ ...q, kind: 'sand', out: outAt(q.from, q.len), depth: 34 }); }
    for (const r of E.paved || []) { const q = rng(r); env.runoff.push({ ...q, kind: 'paved', out: outAt(q.from, q.len), depth: 22 }); }
    for (const r of E.tyreWalls || []) { const q = rng(r), o = outAt(q.from, q.len); const ro = env.runoff.find((x) => x.out === o && Math.abs(fwd(x.from, q.from, t.L)) < 400); env.tyreWalls.push({ ...q, out: o, off: (ro ? ro.depth : 10) + 7 }); }
    for (const b of E.boards || []) { const s0 = S(b.point), o = outAt(s0, 200); for (const n of b.distances) { const s1 = s0 - n - 40, p = t.pose(s1, o * (t.widthAt(s1) / 2 + 14)); env.boards.push({ x: p.x, y: p.y, h: p.h, n }); } }
    const BB = [['chiyan', '赤焰 CHIYAN', '#E0483A'], ['cangqiong', '苍穹 CANGQIONG', '#3FC9E0'], ['panshi', '磐石 PANSHI', '#A8784A'], ['volt', 'VOLT', '#7FA81E']];
    (E.billboards || []).forEach((b, i) => { for (let k = 0; k < 3; k++) { const s1 = S(b.point) + (k - 1) * 30, p = t.pose(s1, b.side * (t.widthAt(s1) / 2 + 18)); const B = BB[(i + k) % 4]; env.billboards.push({ x: p.x, y: p.y, h: p.h, brand: B[0], t: B[1], c: B[2] }); } });
    // 看台：模块 48px（沿 s）× 28px（深）；维修区一侧放在车库后方
    const modU = 48 / ppu, depU = 28 / ppu;
    for (const st of E.stands || []) {
      const q = rng({ fromPoint: st.fromPoint, toPoint: st.toPoint }), sides = st.side === 0 ? [1, -1] : [st.side];
      for (const sd of sides) for (let d = modU / 2 + 10; d < q.len - modU / 2; d += modU) {
        const s0 = q.from + d, inPitSide = sd > 0 && fwd(t.pit.entry, s0, t.L) < t.pit.len;
        const ro = env.runoff.find((r) => r.out === sd && fwd(r.from, s0, t.L) < r.len + 30);
        const off = inPitSide ? t.pit.laneOffset + 14 + 15 + 4 + depU / 2 : t.widthAt(s0) / 2 + (ro ? ro.depth + 20 : 30) + depU / 2;
        const p = t.pose(s0, sd * off); env.stands.push({ x: p.x, y: p.y, h: p.h, s: s0, side: sd });
      }
    }
    this.env = env;
  }
  // 道具：树 / 路灯（确定性哈希摆放）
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
      if (!(dmin > W / 2 + 70 && dmin < 420)) continue;
      let blocked = false;
      for (const st of this.env.stands) if ((st.x - jx) ** 2 + (st.y - jy) ** 2 < 46 * 46) { blocked = true; break; }
      for (let d = 0; !blocked && d <= t.pit.len; d += 12) { const q = t.pose(t.pit.entry + d, t.pitLateral(t.pit.entry + d)); if ((q.x - jx) ** 2 + (q.y - jy) ** 2 < 60 * 60) blocked = true; }
      if (!blocked) this.trees.push({ x: jx, y: jy, r: 7 + hash(jx | 0, jy | 0) * 7 });
    }
    // 路灯：本轮无美术图，不画（v1.2 指示）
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
  // 沿 s 方向按行"盖章"一张地面条带图（图上方 = 行进方向，x 横跨赛道）；lat = 条带中心横向偏移；flip = 水平翻转
  stamp(ctx, img, s0, len, latFn, inView, o = {}) {
    if (!img) return false;
    const t = this.tr, ppu = this.ppu, H = img.height, rowsPx = o.rows || 2, stepU = rowsPx / ppu;
    for (let d = 0; d < len; d += stepU) {
      const s = s0 + d, lat = latFn(s), q = t.pose(s, lat);
      if (!inView(q.x, q.y, 40)) continue;
      const sw = o.srcW ? Math.min(img.width, Math.round(o.srcW(s))) : img.width, sx = Math.floor((img.width - sw) / 2);
      const row = (o.once ? Math.min(H - rowsPx, Math.floor(d * ppu)) : Math.floor(((d * ppu) % H)));
      const sy = Math.max(0, H - rowsPx - row);
      ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(q.h + Math.PI / 2); if (o.flip) ctx.scale(-1, 1);
      ctx.drawImage(img, sx, sy, sw, rowsPx, -sw / 2 / ppu, -stepU / 2 - 0.05, sw / ppu, stepU + 0.1);
      ctx.restore();
    }
    return true;
  }
  // 整张图按赛道朝向贴在 pose(s, lat)（图上方 = 行进方向）
  put(ctx, img, s, lat, o = {}) {
    if (!img) return false;
    const q = this.tr.pose(s, lat), ppu = this.ppu, fw = o.fw || img.width, fh = img.height;
    ctx.save(); ctx.translate(q.x, q.y); if (!o.upright) ctx.rotate(q.h + Math.PI / 2); if (o.flip) ctx.scale(-1, 1);
    ctx.drawImage(img, (o.frame || 0) * fw, 0, fw, fh, -fw / 2 / ppu, -fh / 2 / ppu, fw / ppu, fh / ppu);
    ctx.restore(); return true;
  }
  paint(ctx, px, py, w, h) {
    const th = this.th, t = this.tr, ppu = this.ppu, WD = this.art.wide || {}, I = (k) => WD[k] && WD[k].img;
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
    const env = this.env;
    // 草边（路缘外更深的草带）
    ctx.fillStyle = 'rgba(30,80,30,0.25)'; ctx.fill(this.roadPath(8), 'evenodd');
    // 维修通道（蓝色路面 + 黄边线，A15）
    ctx.strokeStyle = th.pitLine; ctx.lineWidth = 28 / ppu; ctx.stroke(this.pitPath);
    ctx.strokeStyle = this.pattern(ctx, 'pit_lane', true, 'wide') || '#3E7FD0'; ctx.lineWidth = 25 / ppu; ctx.stroke(this.pitPath);
    // 缓冲区：T1 / T4 外侧砂石、高速弯外侧铺装
    for (const r of env.runoff) {
      ctx.fillStyle = this.pattern(ctx, r.kind === 'sand' ? 'runoff_gravel' : 'runoff_paved', true, 'wide') || (r.kind === 'sand' ? th.sand : '#8D93A0');
      for (let d = 0; d <= r.len; d += 3) {
        const s0 = r.from + d, i = t.idx(s0), h0 = t.H[i], x = t.X[i], y = t.Y[i]; if (!inView(x, y, 60)) continue;
        const e = Math.min(1, d / 40, (r.len - d) / 40), depth = r.depth * (0.4 + 0.6 * e);
        const off = r.out * (t.WID[i] / 2 + 3 + depth / 2);
        ctx.save(); ctx.translate(x + Math.sin(h0) * off, y - Math.cos(h0) * off); ctx.rotate(h0); ctx.fillRect(-2.5, -depth / 2, 5, depth); ctx.restore();
      }
    }
    // 路面
    ctx.fillStyle = th.asphaltDark; ctx.fill(this.roadPath(2), 'evenodd');
    ctx.fillStyle = this.pattern(ctx, 'asphalt_a', true, 'wide') || this.pattern(ctx, 'asphalt', true) || th.asphalt; ctx.fill(this.roadPath(0), 'evenodd');
    // 理想走线上的胶痕（外-内-外，可看出走线）
    ctx.strokeStyle = th.rubber; ctx.globalAlpha = 0.35; ctx.lineWidth = 9; ctx.stroke(this.rlPath); ctx.globalAlpha = 1;
    // 白边线 2px
    ctx.strokeStyle = th.line; ctx.lineWidth = 2 / ppu; ctx.stroke(this.edgePath(1, 1 / ppu)); ctx.stroke(this.edgePath(-1, 1 / ppu));
    // 维修通道入口/出口白虚线
    ctx.setLineDash([6, 6]); ctx.strokeStyle = th.line; ctx.lineWidth = 1 / ppu; ctx.stroke(this.pitPath); ctx.setLineDash([]);
    // 红白路肩（弯道两侧，A13 kerb_curve；x=0 靠路面）
    const kimg = I('kerb_curve') || I('kerb_straight');
    let k0 = -1;
    for (let i = 0; i <= t.N; i++) {
      const on = i < t.N && Math.abs(t.CURV[i]) >= 0.0035;
      if (on && k0 < 0) k0 = i;
      if ((!on || i === t.N) && k0 >= 0) {
        const s0 = k0 * t.step, len = (i - k0) * t.step;
        for (const sd of [1, -1]) {
          const lat = (s) => sd * (t.widthAt(s) / 2 - (kimg ? kimg.width / 2 / ppu : 1.5));
          if (!this.stamp(ctx, kimg, s0, len, lat, inView, { flip: sd > 0 })) {
            for (let d = 0; d < len; d += t.step) { const q = t.pose(s0 + d, lat(s0 + d)); if (!inView(q.x, q.y, 30)) continue; ctx.fillStyle = Math.floor((s0 + d) / 6) % 2 ? th.kerbA : th.kerbB; ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(q.h); ctx.fillRect(-t.step / 2 - 0.5, -1.6, t.step + 1, 3.2); ctx.restore(); }
          }
        }
        k0 = -1;
      }
    }
    // 轮胎墙（砂石 / 铺装外缘）
    for (const tw of env.tyreWalls) {
      const lat = (s) => tw.out * (t.widthAt(s) / 2 + tw.off);
      if (!this.stamp(ctx, I('tirewall_flat'), tw.from, tw.len, lat, inView, { flip: tw.out > 0 })) {
        let k = 0; for (let d = 0; d <= tw.len; d += 4.5) { const q = t.pose(tw.from + d, lat(tw.from + d)); if (!inView(q.x, q.y, 10)) continue; ctx.fillStyle = k++ % 3 ? '#26282E' : '#F4F1EA'; ctx.beginPath(); ctx.arc(q.x, q.y, 2.2, 0, 7); ctx.fill(); }
      }
    }
    // 超车区地面标线（判定点前 overtakeZoneHintSec 起）：A 黄 V / B 斜纹 + 刹车倒计时横杠 / C 双蛇形；起点横杆 + 字母徽标 + 路边预告牌
    const pre = this.opts.hintU || 0;
    const ZP = { A: 'zone_A_slip', B: 'zone_B_brake', C: 'zone_C_line' };
    for (const z of t.zones) {
      const m0 = z.from - pre, len = fwd(z.from, z.to, t.L) + pre, img = I(ZP[z.id]);
      const srcW = (s) => t.widthAt(s) * ppu - 4;
      if (!this.stamp(ctx, img, m0, len, () => 0, inView, { srcW })) {
        for (let d = 0; d < len; d += 34) {
          const q = t.pose(m0 + d); if (!inView(q.x, q.y, 30)) continue; const W = t.widthAt(m0 + d);
          ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(q.h); ctx.fillStyle = th.zone; ctx.globalAlpha = 0.9;
          ctx.beginPath(); ctx.moveTo(4, 0); ctx.lineTo(-4, -7); ctx.lineTo(-1, -7); ctx.lineTo(7, 0); ctx.lineTo(-1, 7); ctx.lineTo(-4, 7); ctx.closePath(); ctx.fill();
          ctx.fillRect(-6, -W / 2 + 3, 10, 2); ctx.fillRect(-6, W / 2 - 5, 10, 2); ctx.restore();
        }
      }
      if (z.id === 'B') { const lad = I('zone_B_ladder'); if (lad) this.stamp(ctx, lad, z.from - lad.height / ppu, lad.height / ppu, () => 0, inView, { srcW, once: true }); }
      const gate = I('zone_gate_' + z.id); if (gate) this.stamp(ctx, gate, m0, gate.height / ppu, () => 0, inView, { srcW, once: true });
      const lq = t.pose(m0 + 30);
      if (inView(lq.x, lq.y, 40) && !this.put(ctx, I('zone_letter_' + z.id), m0 + 30, 0, { upright: true })) {
        ctx.save(); ctx.translate(lq.x, lq.y); ctx.fillStyle = th.zone; ctx.fillRect(-6, -6, 12, 12); ctx.fillStyle = '#111'; ctx.font = 'bold 9px monospace'; ctx.textAlign = 'center'; ctx.fillText(z.id, 0, 3.5); ctx.textAlign = 'left'; ctx.restore();
      }
      const sq = t.pose(m0, -(t.widthAt(m0) / 2 + 16)); if (inView(sq.x, sq.y, 30)) this.put(ctx, I('zonesign_' + z.id + '_flat'), m0, -(t.widthAt(m0) / 2 + 16), { upright: true });
    }
    // 起终点方格线 + 门架立柱（横梁实时叠在车上方，见 renderer）
    { const st = I('startline'), q0 = t.pose(0);
      if (inView(q0.x, q0.y, 60)) {
        if (st) this.stamp(ctx, st, -st.height / ppu / 2, st.height / ppu, () => 0, inView, { srcW: (s) => t.widthAt(s) * ppu, once: true });
        else { const W = t.widthAt(0); ctx.save(); ctx.translate(q0.x, q0.y); ctx.rotate(q0.h); for (let yy = -W / 2; yy < W / 2; yy += 3) for (let xx = 0; xx < 6; xx += 3) { ctx.fillStyle = ((yy / 3 + xx / 3) & 1) ? '#111' : '#f4f4f4'; ctx.fillRect(xx - 3, yy, 3, 3); } ctx.restore(); }
        this.put(ctx, I('gantry_legs'), 0, 0);
      } }
    // 发车格（两列交错）
    for (const gs of (this.opts.grid || [])) {
      const q = t.pose(gs.s, gs.lat); if (!inView(q.x, q.y, 30)) continue;
      const gi = I('grid_slot');
      if (gi) { this.put(ctx, gi, gs.s - 2 / ppu, gs.lat); continue; }
      ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(q.h); ctx.fillStyle = th.line; ctx.fillRect(14, -6, 1.5, 12); ctx.fillRect(4, -6, 10, 1.2); ctx.fillRect(4, 4.8, 10, 1.2); ctx.restore();
    }
    // 维修位停车框（每个车库口正前方）+ 车库间白线 + 行进箭头
    const G = t.pit;
    for (let k = 0; k < G.garages; k++) {
      const s0 = G.box + (k - 4) * G.garageSpacing, q = t.pose(s0, G.laneOffset); if (!inView(q.x, q.y, 30)) continue;
      if (!this.put(ctx, I('pit_box'), s0, G.laneOffset)) { ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(q.h); ctx.strokeStyle = th.line; ctx.lineWidth = 1; ctx.strokeRect(-12, -8, 24, 16); ctx.restore(); }
    }
    for (const d of [60, G.len - 90]) { const s0 = G.entry + d; const q = t.pose(s0, t.pitLateral(s0)); if (inView(q.x, q.y, 30)) this.put(ctx, I('pit_arrow'), s0, t.pitLateral(s0)); }
    // 刹车距离牌 / 广告牌（平放）
    for (const bd of env.boards) { if (!inView(bd.x, bd.y, 20)) continue; const im = I('brake_board_' + bd.n);
      if (im) { ctx.drawImage(im, bd.x - im.width / 2 / ppu, bd.y - im.height / 2 / ppu, im.width / ppu, im.height / ppu); continue; }
      ctx.save(); ctx.translate(bd.x, bd.y); ctx.fillStyle = '#1d2b53'; ctx.fillRect(-7, -4, 14, 8); ctx.fillStyle = '#F4F1EA'; ctx.fillRect(-6, -3, 12, 6); ctx.fillStyle = '#E0483A'; ctx.font = 'bold 5px monospace'; ctx.textAlign = 'center'; ctx.fillText(String(bd.n), 0, 2); ctx.textAlign = 'left'; ctx.restore(); }
    for (const bb of env.billboards) { if (!inView(bb.x, bb.y, 60)) continue; const im = I('adboard_' + bb.brand);
      ctx.save(); ctx.translate(bb.x, bb.y); ctx.rotate(bb.h);
      if (im) ctx.drawImage(im, -im.width / 2 / ppu, -im.height / 2 / ppu, im.width / ppu, im.height / ppu);
      else { ctx.fillStyle = bb.c; ctx.fillRect(-14, -3, 28, 6); ctx.fillStyle = '#fff'; ctx.font = 'bold 4px monospace'; ctx.textAlign = 'center'; ctx.fillText(bb.t, 0, 1.5); ctx.textAlign = 'left'; }
      ctx.restore(); }
    ctx.restore();
    if (!this.opts.plain) this.paintProps(ctx, px, py, w, h);
  }
  // 道具：看台底座 / 车库（宽赛道地面件，按朝向烘焙）、树 / 路灯（切片条带）；缺图画程序占位
  paintProps(ctx, px, py, w, h) {
    const t = this.tr, ppu = this.ppu, P = this.art.props || {}, th = this.th, WD = this.art.wide || {};
    const toPx = (x, y) => [(x - this.ox) * ppu - px, (y - this.oy) * ppu - py];
    if (!this.items) {
      const items = [];
      for (const st of this.env.stands) items.push({ k: 'stand', x: st.x, y: st.y, h: st.h, flip: st.side > 0 });
      const skins = this.opts.garageSkins || [];
      for (let k = 0; k < t.pit.garages; k++) { const q = t.pose(t.pit.box + (k - 4) * t.pit.garageSpacing, t.pit.laneOffset + 14 + 7.5); items.push({ k: 'garage', x: q.x, y: q.y, h: q.h, skin: skins[k] || 'garage_key', c: GARAGE_COLORS[k % GARAGE_COLORS.length], flip: true }); }
      for (const tr of this.trees) items.push({ k: 'tree' + (1 + Math.floor(hash(tr.x | 0, tr.y | 0) * 3)), x: tr.x, y: tr.y, h: hash(tr.y | 0, 3) * 6.28, r: tr.r });
      for (const l of this.lights) items.push({ k: 'lamp', x: l.x, y: l.y, h: 0, lamp: true });
      items.sort((a, b) => a.y - b.y);
      this.items = items;
    }
    for (const it of this.items) {
      const [sx, sy] = toPx(it.x, it.y);
      if (sx < -70 || sy < -70 || sx > w + 70 || sy > h + 70) continue;
      if (it.k === 'stand' || it.k === 'garage') {
        const im = WD[it.k === 'stand' ? 'stand_base' : it.skin] && WD[it.k === 'stand' ? 'stand_base' : it.skin].img;
        ctx.save(); ctx.translate(sx, sy); ctx.rotate(it.h + Math.PI / 2); if (it.flip) ctx.scale(-1, 1);
        if (im) { ctx.drawImage(im, -im.width / 2, -im.height / 2); ctx.restore(); continue; }
        const big = it.k === 'stand', L0 = big ? 48 : 28, D0 = big ? 28 : 18; // 占位：x = 深度、y = 沿 s
        ctx.fillStyle = big ? th.stand : th.garage; ctx.fillRect(-D0 / 2, -L0 / 2, D0, L0);
        ctx.fillStyle = big ? th.standRoof : it.c; ctx.fillRect(D0 / 2 - (big ? 12 : 5), -L0 / 2, big ? 12 : 5, L0);
        ctx.restore(); continue;
      }
      const sh = P[it.k];
      if (sh) { drawStack(ctx, sh, sx, sy, it.h, 1, null, false); continue; }
      if (it.k.startsWith('tree')) { ctx.fillStyle = th.tree; ctx.beginPath(); ctx.arc(sx, sy, it.r * ppu, 0, 7); ctx.fill(); }
      else if (it.k === 'lamp') { ctx.fillStyle = '#444'; ctx.fillRect(sx - 2, sy - 2, 4, 4); }
    }
  }
  pattern(ctx, name, world, set) {
    const ts = set === 'wide' ? this.art.tilesetWide : this.art.tileset; if (!ts) return null;
    const i = ts.names.indexOf(name); if (i < 0) return null;
    this._pc = this._pc || {};
    if (!this._pc[name]) { const c = document.createElement('canvas'); c.width = c.height = ts.tile; c.getContext('2d').drawImage(ts.img, i * ts.tile, 0, ts.tile, ts.tile, 0, 0, ts.tile, ts.tile); this._pc[name] = c; }
    const p = ctx.createPattern(this._pc[name], 'repeat');
    if (world && p.setTransform) p.setTransform(new DOMMatrix().scale(1 / this.ppu));
    return p;
  }
  // 导出元数据（像素坐标，给美术）：看台 / 车库 / 树 / 路灯建议位置
  decorMeta() {
    if (!this.items) { const c = document.createElement('canvas'); c.width = c.height = 1; this.paintProps(c.getContext('2d'), 0, 0, 1, 1); }
    const px = (x, y) => [+((x - this.ox) * this.ppu).toFixed(1), +((y - this.oy) * this.ppu).toFixed(1)];
    const out = {};
    for (const it of this.items) { const k = it.k.startsWith('tree') ? 'trees' : it.k + 's'; (out[k] = out[k] || []).push({ ...Object.fromEntries([['x', px(it.x, it.y)[0]], ['y', px(it.x, it.y)[1]]]), rot: +it.h.toFixed(4) }); }
    return out;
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
    x.fillStyle = '#ccc'; x.fill(this.roadPath(0), 'evenodd'); x.strokeStyle = '#e9a'; x.lineWidth = 1 / ppu; x.stroke(this.rlPath);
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
