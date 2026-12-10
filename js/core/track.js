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

// v1.4 §16.4.2 第 5 项 / D21：赛道表烘焙。Track 构造用到 Math.hypot / atan2 / tanh（不同 JS 引擎末位可能不同），
// 进入模拟的数值（L / 段 / 宽度 / 理想走线 RL / 超车区 / 维修区）由 tools/bake_track.mjs 用 Node 预先算好写进 config/track.baked.json，
// 所有端读同一份数字；key = 赛道定义的 FNV 哈希，不匹配（改了 track.json 没重烘焙）时退回运行时计算并标记 bakedOk = false
export function trackKey(def) {
  const j = JSON.stringify(def);
  let h = 2166136261;
  for (let i = 0; i < j.length; i++) { h ^= j.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16) + ':' + j.length;
}
export const BAKED_FIELDS = ['L', 'N', 'step', 'scale', 'ctrlS', 'segLen', 'segFactor', 'zones', 'pit', 'widthMin', 'widthMax', 'width', 'carWidth'];
export function bakeTrack(t) {
  const o = { key: trackKey(t.def) };
  for (const k of BAKED_FIELDS) o[k] = t[k];
  o.SEG = Array.from(t.SEG); o.WID = Array.from(t.WID); o.RL = Array.from(t.RL);
  return o;
}

export class Track {
  constructor(def) {
    this.def = def;
    const baked = def._baked;
    this._build(def);
    this.bakedOk = false;
    if (baked && baked.key === trackKey(def) && baked.N === this.N) {
      for (const k of BAKED_FIELDS) this[k] = baked[k];
      this.SEG = Uint8Array.from(baked.SEG); this.WID = Float32Array.from(baked.WID); this.RL = Float32Array.from(baked.RL);
      this.bakedOk = true;
    }
  }
  _build(def) {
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
    // 3) 超车区（v1.2：判定点 judge = 区起点，end = 区终点；尾流段 slip → judge）/ 维修区
    const S = (pt, off) => wrap(this.ctrlS[pt] + (off || 0), this.L);
    this.zones = (def.overtakeZones || []).map((z, i) => {
      let from = z.judgePoint != null ? S(z.judgePoint, z.judgeOffset) : S(z.fromPoint, z.fromOffset);
      let to = z.endPoint != null ? S(z.endPoint, z.endOffset) : S(z.toPoint, z.toOffset);
      // v1.3：判定点按 game.track.zonePosRatio 等比例放置（ratio × L），区长度保持折线定义的长度
      const pr = def.posRatio && def.posRatio.zones && def.posRatio.zones[z.id];
      if (pr != null) { const len = fwd(from, to, this.L); from = wrap(pr * this.L, this.L); to = wrap(from + len, this.L); }
      const slip = z.slipstreamFromPoint != null ? S(z.slipstreamFromPoint, z.slipstreamFromOffset) : null;
      // 内侧（用于探头选边）：判定点后 300 单位内曲率最大处的转向方向，+1 = 左
      let cmax = 0; for (let d = 0; d < 300; d += this.step) { const k = this.CURV[this.idx(from + d)]; if (Math.abs(k) > Math.abs(cmax)) cmax = k; }
      return { idx: i, id: z.id, name: z.name, from, to, slip, inside: cmax >= 0 ? -1 : 1 /* 曲率>0 = 右转 → 内侧在右（lateral<0）*/ };
    });
    const p = def.pit;
    this.pit = {
      entry: def.posRatio && def.posRatio.pitEntry != null ? wrap(def.posRatio.pitEntry * this.L, this.L) : S(p.entryPoint, p.entryOffset),
      exit: def.posRatio && def.posRatio.pitExit != null ? wrap(def.posRatio.pitExit * this.L, this.L) : S(p.exitPoint, p.exitOffset),
      box: S(p.boxPoint, p.boxOffset),
      laneOffset: p.laneOffset, ramp: p.rampLength, garages: p.garages || 10, garageSpacing: p.garageSpacing || 34,
    };
    this.pit.len = fwd(this.pit.entry, this.pit.exit, this.L);
    this.pit.boxDist = fwd(this.pit.entry, this.pit.box, this.L);
    this.S = S;
    this.width = def.width || 64;
    this.carWidth = def.carWidth || 14.2;
    // 每点宽度（v1.2：直道宽、弯道窄，过渡 transitionU 平滑）
    const WU = def.widthU || { straight: this.width, corner: this.width, transitionU: 40 };
    const wr = new Float32Array(N); for (let i = 0; i < N; i++) wr[i] = this.SEG[i] === 1 ? WU.corner : WU.straight;
    const tw = Math.max(1, Math.round((WU.transitionU || 40) / this.step));
    this.WID = new Float32Array(N);
    for (let i = 0; i < N; i++) { let a = 0; for (let j = -tw; j <= tw; j++) a += wr[(i + j + N) % N]; this.WID[i] = a / (2 * tw + 1); }
    this.widthMin = Math.min(...this.WID); this.widthMax = Math.max(...this.WID);
    // 4) 理想走线 RL（单位：世界单位，+ = 左）：外-内-外，由曲率自动生成（track.json racingLine.auto）
    const rl = def.racingLine || {}, RLmax = (rl.maxCarWidths || 1.3) * this.carWidth, K = rl.curvGain || 200, look = rl.lookU || 90;
    const Cs = new Float32Array(N), sw = Math.max(1, Math.round((rl.smoothU || 60) / this.step));
    for (let i = 0; i < N; i++) { let a = 0; for (let j = -sw; j <= sw; j++) a += this.CURV[(i + j + N) % N]; Cs[i] = a / (2 * sw + 1); }
    const f = (i) => Math.tanh(K * Cs[(i + N) % N]), lk = Math.round(look / this.step);
    const rlr = new Float32Array(N);
    for (let i = 0; i < N; i++) rlr[i] = Math.max(-1, Math.min(1, 2 * f(i) - f(i + lk) - f(i - lk)));
    this.RL = new Float32Array(N);
    for (let i = 0; i < N; i++) { let a = 0; for (let j = -sw; j <= sw; j++) a += rlr[(i + j + N) % N]; this.RL[i] = -(a / (2 * sw + 1)) * Math.min(RLmax, this.WID[i] / 2 - 0.75 * this.carWidth); } // 曲率>0 右转 → 弯心在右（lateral<0）
    // 包围盒
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let i = 0; i < N; i++) { x0 = Math.min(x0, this.X[i]); y0 = Math.min(y0, this.Y[i]); x1 = Math.max(x1, this.X[i]); y1 = Math.max(y1, this.Y[i]); }
    this.bounds = { x0, y0, x1, y1 };
  }
  idx(s) { return Math.floor(wrap(s, this.L) / this.step) % this.N; }
  segAt(s) { return this.SEG[this.idx(s)]; }
  racingLine(s) { return this.RL[this.idx(s)]; }
  widthAt(s) { return this.WID[this.idx(s)]; }
  // 下一个超车区（判定点在前方最近）
  nextZone(s) { let best = null, bd = 1e9; for (const z of this.zones) { const d = fwd(wrap(s, this.L), z.from, this.L); if (d < bd) { bd = d; best = z; } } return best; }
  get slipZone() { return this.zones.find((z) => z.slip != null) || null; }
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
