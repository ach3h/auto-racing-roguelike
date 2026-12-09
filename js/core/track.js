// 赛道：折线控制点（Catmull-Rom 平滑）→ 等距采样；段标签 straight/corner/exit；segFactor 归一化（§3.2 / §8）
export const SEG_TYPES = ['straight', 'corner', 'exit'];

export function wrap(s, L) { s %= L; return s < 0 ? s + L : s; }
// s 是否在 [a,b)（环形）内
export function inRange(s, a, b, L) {
  s = wrap(s, L); a = wrap(a, L); b = wrap(b, L);
  return a <= b ? (s >= a && s < b) : (s >= a || s < b);
}
// 从 a 前进到 b 的距离
export function fwd(a, b, L) { return wrap(b - a, L); }

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

export class Track {
  constructor(def) {
    this.def = def;
    const P = def.points, n = P.length, SUB = 40;
    // 1) 平滑曲线（原始坐标）
    const raw = []; // {x,y,seg}
    const ctrlRawIdx = [];
    for (let i = 0; i < n; i++) {
      const p0 = P[(i - 1 + n) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n];
      ctrlRawIdx.push(raw.length);
      for (let k = 0; k < SUB; k++) {
        const t = k / SUB;
        raw.push({ x: catmull(p0.x, p1.x, p2.x, p3.x, t), y: catmull(p0.y, p1.y, p2.y, p3.y, t), seg: SEG_TYPES.indexOf(p1.tag), ctrl: i });
      }
    }
    // 累积长度
    const cum = [0];
    for (let i = 1; i <= raw.length; i++) {
      const a = raw[i - 1], b = raw[i % raw.length];
      cum.push(cum[i - 1] + Math.hypot(b.x - a.x, b.y - a.y));
    }
    const rawL = cum[raw.length];
    const k = (def.targetLength || rawL) / rawL;
    this.scale = k;
    this.L = rawL * k;
    const step = def.sampleStep || 6;
    const N = Math.round(this.L / step);
    this.N = N; this.step = this.L / N;
    this.X = new Float64Array(N); this.Y = new Float64Array(N); this.H = new Float64Array(N);
    this.SEG = new Uint8Array(N);
    let j = 0;
    for (let i = 0; i < N; i++) {
      const sr = (i * this.step) / k;
      while (j < raw.length - 1 && cum[j + 1] < sr) j++;
      const a = raw[j], b = raw[(j + 1) % raw.length];
      const f = (sr - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]);
      this.X[i] = (a.x + (b.x - a.x) * f) * k;
      this.Y[i] = (a.y + (b.y - a.y) * f) * k;
      this.SEG[i] = a.seg;
    }
    for (let i = 0; i < N; i++) {
      const a = (i - 1 + N) % N, b = (i + 1) % N;
      this.H[i] = Math.atan2(this.Y[b] - this.Y[a], this.X[b] - this.X[a]);
    }
    this.ctrlS = ctrlRawIdx.map((ri) => cum[ri] * k);
    // 曲率（渲染路肩用）
    this.CURV = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      let d = this.H[(i + 2) % N] - this.H[(i - 2 + N) % N];
      while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      this.CURV[i] = d / (4 * this.step);
    }
    // 2) segFactor 归一化：Σ len/f' = L
    const segLen = [0, 0, 0];
    for (let i = 0; i < N; i++) segLen[this.SEG[i]] += this.step;
    this.segLen = segLen;
    const sf = def.segFactor;
    let acc = 0;
    SEG_TYPES.forEach((t, ti) => { acc += segLen[ti] / sf[t]; });
    const norm = acc / this.L;
    this.segFactor = SEG_TYPES.map((t) => sf[t] * norm);
    // 3) 超车区 / 维修区
    const S = (pt, off) => wrap(this.ctrlS[pt] + (off || 0), this.L);
    this.zones = (def.overtakeZones || []).map((z, i) => ({ idx: i, id: z.id, name: z.name, from: S(z.fromPoint, z.fromOffset), to: S(z.toPoint, z.toOffset) }));
    const p = def.pit;
    this.pit = {
      entry: S(p.entryPoint, p.entryOffset), exit: S(p.exitPoint, p.exitOffset), box: S(p.boxPoint, p.boxOffset),
      laneOffset: p.laneOffset, ramp: p.rampLength,
    };
    this.pit.len = fwd(this.pit.entry, this.pit.exit, this.L);
    this.pit.boxDist = fwd(this.pit.entry, this.pit.box, this.L);
    this.width = def.width || 64;
    // 包围盒
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let i = 0; i < N; i++) { x0 = Math.min(x0, this.X[i]); y0 = Math.min(y0, this.Y[i]); x1 = Math.max(x1, this.X[i]); y1 = Math.max(y1, this.Y[i]); }
    this.bounds = { x0, y0, x1, y1 };
  }
  idx(s) { return Math.floor(wrap(s, this.L) / this.step) % this.N; }
  segAt(s) { return this.SEG[this.idx(s)]; }
  zoneAt(s) { for (const z of this.zones) if (inRange(s, z.from, z.to, this.L)) return z; return null; }
  // 位置 + 朝向（lateral>0 = 行进方向左侧）
  pose(s, lateral = 0) {
    s = wrap(s, this.L);
    const f = s / this.step, i = Math.floor(f) % this.N, j = (i + 1) % this.N, t = f - Math.floor(f);
    let x = this.X[i] + (this.X[j] - this.X[i]) * t, y = this.Y[i] + (this.Y[j] - this.Y[i]) * t;
    let dh = this.H[j] - this.H[i];
    while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
    const h = this.H[i] + dh * t;
    if (lateral) { x += Math.sin(h) * lateral; y += -Math.cos(h) * lateral; }
    return { x, y, h };
  }
  // 维修通道横向偏移（入口 / 出口渐变）
  pitLateral(s) {
    const p = this.pit, d = fwd(p.entry, s, this.L);
    if (d > p.len) return 0;
    const a = Math.min(1, d / p.ramp), b = Math.min(1, (p.len - d) / p.ramp);
    const e = Math.min(a, b);
    return p.laneOffset * (e * e * (3 - 2 * e));
  }
}
