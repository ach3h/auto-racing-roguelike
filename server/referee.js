// §16.8.6 referee：用同一份 js/core 在服务器内存里无渲染地同步推进房间模拟，产出权威哈希 / 名次
import { Race } from '../js/core/race.js';
import { trackById } from '../js/core/config.js';
export class Referee {
  constructor(cfg, net, seed, slots, laps, trackId = null) {
    this.race = new Race(cfg, { seed, laps, net: { ...net, slots }, track: trackById(cfg, trackId) || undefined });
    this.spt = net.stepsPerTick || 3; this.hashEvery = net.hashEveryTicks ?? 20;
    this.hashes = new Map(); // tick → hash（保留最近 10 s，供实时比对）
    this.all = []; // 全程 [tick, hash]（netlog 用，25 圈约 300 条）
    this.tick = -1;
  }
  // 推进一帧（每个 tick 都要调用，空帧传 {n}）
  frame(f) {
    const r = this.race;
    r.pushFrame(f);
    for (let i = 0; i < this.spt; i++) { r.step(); r.events.length = 0; }
    this.tick = f.n;
    if (f.n % this.hashEvery === 0) { const h = r.stateHash(); this.all.push([f.n, h]); this.hashes.set(f.n, h); for (const k of this.hashes.keys()) if (k < f.n - 200) this.hashes.delete(k); }
    return r.phase === 'done';
  }
}
