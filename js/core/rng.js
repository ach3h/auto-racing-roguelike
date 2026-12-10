import { NORM_TABLE } from './normtable.js';
// 可设种子的 PRNG：mulberry32；比赛模拟 / 抽签 / AI / 起步各用独立子流（§3.4）
export function mulberry32(a) {
  a = a >>> 0;
  const f = function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  f.state = () => a;
  return f;
}
export function hashSeed(seed, salt) {
  let h = 2166136261 ^ (seed >>> 0);
  const s = String(salt);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return h >>> 0;
}
export class Rng {
  constructor(seed) { this.next = mulberry32(seed); }
  float() { return this.next(); }
  range(a, b) { return a + (b - a) * this.next(); }
  int(n) { return Math.floor(this.next() * n); }
  pick(arr) { return arr[this.int(arr.length)]; }
  chance(p) { return this.next() < p; }
  gauss(sigma = 1) { // Box-Muller
    let u = 0, v = 0;
    while (u === 0) u = this.next();
    v = this.next();
    return sigma * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  // 确定性正态（联机）：查表 + 线性插值，只用 + − × 与 Math.floor（精确）
  gaussT(sigma = 1) {
    const x = this.next() * 4096, i = Math.floor(x), f = x - i, T = NORM_TABLE;
    const a = T[i], b = T[i < 4095 ? i + 1 : 4095];
    return sigma * (a + (b - a) * f);
  }
  weighted(items, wfn) {
    let tot = 0; for (const it of items) tot += Math.max(0, wfn(it));
    if (tot <= 0) return null;
    let r = this.next() * tot;
    for (const it of items) { r -= Math.max(0, wfn(it)); if (r < 0) return it; }
    return items[items.length - 1];
  }
}
export function makeStreams(seed) {
  return {
    sim: new Rng(hashSeed(seed, 'sim')),
    draw: new Rng(hashSeed(seed, 'draw')),
    ai: new Rng(hashSeed(seed, 'ai')),
    launch: new Rng(hashSeed(seed, 'launch')), // v1.3 §2.4：绿灯随机延迟 + AI 起步反应
    pit: new Rng(hashSeed(seed, 'pit')), // v1.3 §6.3.1：换胎小游戏绿区位置 + AI 停车时间
  };
}
