// 自动玩家（D13 / 验收 §14.3-3）：每圈 2 抽、贪心选卡（零件优先：有能装空槽/能升级的零件就选零件，否则按最高 Pace 收益）、中→硬一停
import { fwd, wrap } from './track.js';

export class AutoPlayer {
  constructor(race, opts = {}) {
    this.r = race;
    const ap = race.impl.autoplayer;
    this.o = { ...ap, ...opts };
    this.pitLap = Math.max(2, Math.round(this.o.pitLap * race.scale));
    // 测试入口：固定进站策略 plan = [['S',8],['S',8],['S',9]]（起步胎须由 Race opts.startTire 给同一胎种）
    if (this.o.plan) { let acc = 0; this.planPits = this.o.plan.slice(0, -1).map(([, n], i) => ({ lap: Math.max(1, Math.round((acc += n) * race.scale)), tire: this.o.plan[i + 1][0] })); }
  }
  cardValue(card) {
    const r = this.r, b = r.build;
    const pv = b.preview(card);
    if (card.type === 'skill') return b.hand.length < b.handSize() ? this.o.skillValuePace : 0.5;
    if (pv.kind === 'refund') return 0.3;
    const before = this.score(b);
    const nb = b.clone(); nb.apply(card);
    return this.score(nb) - before;
  }
  score(b) {
    const s = b.mods.stats, w = this.r.g.attributes.paceWeights;
    if (this.r.fixed && this.r.fixed.TYR != null) return w.TOP * s.TOP + w.COR * s.COR + w.ACC * s.ACC + 0.06 * s.ATK + 0.03 * s.DEF + (b.mods.segSpeedMul[0] - 1) * 60;
    return w.TOP * s.TOP + w.COR * s.COR + w.ACC * s.ACC + 0.08 * s.TYR + 0.06 * s.ATK + 0.03 * s.DEF + 4 * (1 - b.mods.wearMul) + (b.mods.segSpeedMul[0] - 1) * 60;
  }
  tick() {
    const r = this.r, p = r.player;
    if (r.phase !== 'race' || p.finished) return;
    const D = r.draw;
    if (D.offer) {
      if (D.offer.t < r.g.draw.timeoutSec - 0.4) { // 0.4s 反应时间
        let best = 0, bv = -1e9;
        // 零件优先：三选一里有能装进空槽 / 能升级的零件时，只在这些零件里按收益挑，技能卡不挤掉零件
        const pref = D.offer.cards.map((c, i) => [c, i]).filter(([c]) => c.type === 'part' && ['equip', 'upgrade'].includes(r.build.preview(c).kind));
        (pref.length ? pref : D.offer.cards.map((c, i) => [c, i])).forEach(([c, i]) => { const v = this.cardValue(c); if (v > bv) { bv = v; best = i; } });
        r.input({ type: 'pick', i: best });
      }
    } else {
      const frac = wrap(p.dist, r.L) / r.L;
      const want = D.drawsThisLap >= this.o.drawsPerLap ? false : D.drawsThisLap === 0 ? frac > 0.03 : frac > this.o.secondDrawAtLapFrac;
      if (want && r.canDraw().ok) r.input({ type: 'draw' });
    }
    // 技能
    if (r.skillCd <= 0 && b_hand(r).length) this.useSkills();
    // 进站：第 pitLap 圈预约，选硬胎
    if (this.planPits) {
      const nx = this.planPits[p.stops];
      if (nx && r.pit.state === 'idle' && r.curLap() >= nx.lap && r.canPit() && !p.inPit) r.input({ type: 'pit' });
      if (r.pit.state === 'choose') r.input({ type: 'tire', c: (nx || this.planPits[this.planPits.length - 1]).tire });
      return;
    }
    if (r.pit.state === 'idle' && p.stops === 0 && r.curLap() >= this.pitLap && r.canPit() && !p.inPit) r.input({ type: 'pit' });
    if (r.pit.state === 'choose') r.input({ type: 'tire', c: this.o.pitTire });
  }
  useSkills() {
    const r = this.r, p = r.player, hand = r.build.hand, tr = r.track;
    let nearZone = !!tr.zoneAt(p.dist);
    if (!nearZone) for (const z of tr.zones) if (fwd(wrap(p.dist, r.L), z.from, r.L) < 0.8 * r.vRef) nearZone = true;
    for (let i = 0; i < hand.length; i++) {
      const id = hand[i].id;
      let use = false;
      if (['S05', 'S09', 'S10', 'S01', 'S06', 'S03'].includes(id)) use = nearZone && p.gapAhead < 0.7 && !p.inPit;
      else if (id === 'S08') use = !r.fixed && p.wear > 0.55;
      else if (id === 'S04') use = !r.fixed && p.wear > 0.25 && p.wear < 0.7;
      else if (id === 'S02') use = p.gapBehind < 0.5;
      else if (id === 'S07') use = (r.pit.state === 'booked' || r.pit.state === 'locked') && !r.buffHas(p, 'pitSaving');
      if (use) { r.input({ type: 'skill', i }); return; }
    }
  }
}
function b_hand(r) { return r.build.hand; }

// 变体：掐时机放技能（其余策略同 AutoPlayer）。
// 超车类技能在「进入超车区之前」释放，使增益覆盖区入口的超车判定（判定在入区时、距前车 < triggerGapSec 进行）：
//  - 判定类（S10 黄金时刻 / S05 强行超车 / S09 连环超越）：距区入口 ≤ 1.0s 且前车在 0.6s 内才放；
//  - 速度类（S01 氮气 / S03 尾流 / S06 出弯）：提前到 min(0.5×持续, 3s) 放，用于在入区前把差距缩进判定距离（前车 1.5s 内）；
//  - 已在区内、前车在维修区、本区已判定失败时不放；其余技能（S02/S04/S07/S08）与基础版相同。
export class TimedAutoPlayer extends AutoPlayer {
  useSkills() {
    const r = this.r, p = r.player, hand = r.build.hand, tr = r.track, g = r.g.overtake;
    const pos = wrap(p.dist, r.L), v = Math.max(p.v, 0.5 * r.vRef);
    let tz = Infinity, zi = -1;
    if (!tr.zoneAt(p.dist)) tr.zones.forEach((z, i) => { const t = fwd(pos, z.from, r.L) / v; if (t < tz) { tz = t; zi = i; } });
    const a = p.ahead, aOk = a && !a.inPit && !p.inPit && p.pos > 1;
    const PRIO = ['S10', 'S05', 'S09', 'S01', 'S03', 'S06'];
    const order = hand.map((c, i) => i).sort((x, y) => (PRIO.indexOf(hand[x].id) + 99) % 99 - (PRIO.indexOf(hand[y].id) + 99) % 99);
    for (const i of order) {
      const c = hand[i], id = c.id, dur = typeof c.duration === 'number' ? c.duration : 0;
      let use = false;
      if (['S10', 'S05', 'S09'].includes(id)) use = aOk && tz <= 1.0 && p.gapAhead < g.triggerGapSec + 0.1;
      else if (['S01', 'S03', 'S06'].includes(id)) use = aOk && tz <= Math.min(0.5 * dur, 3) && tz > 0.3 && p.gapAhead < 1.5;
      else if (id === 'S08') use = !r.fixed && p.wear > 0.55;
      else if (id === 'S04') use = !r.fixed && p.wear > 0.25 && p.wear < 0.7;
      else if (id === 'S02') use = p.gapBehind < 0.5;
      else if (id === 'S07') use = (r.pit.state === 'booked' || r.pit.state === 'locked') && !r.buffHas(p, 'pitSaving');
      if (use) { r.input({ type: 'skill', i }); return; }
    }
  }
}
