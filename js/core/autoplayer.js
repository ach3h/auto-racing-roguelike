// 自动玩家（D13 / 验收 §14.3-3）：每圈 2 抽、贪心选卡（最高 Pace 收益）、中→硬一停
import { fwd, wrap } from './track.js';

export class AutoPlayer {
  constructor(race, opts = {}) {
    this.r = race;
    const ap = race.impl.autoplayer;
    this.o = { ...ap, ...opts };
    this.pitLap = Math.max(2, Math.round(this.o.pitLap * race.scale));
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
    return w.TOP * s.TOP + w.COR * s.COR + w.ACC * s.ACC + 0.08 * s.TYR + 0.06 * s.ATK + 0.03 * s.DEF + 4 * (1 - b.mods.wearMul) + (b.mods.segSpeedMul[0] - 1) * 60;
  }
  tick() {
    const r = this.r, p = r.player;
    if (r.phase !== 'race' || p.finished) return;
    const D = r.draw;
    if (D.offer) {
      if (D.offer.t < r.g.draw.timeoutSec - 0.4) { // 0.4s 反应时间
        let best = 0, bv = -1e9;
        D.offer.cards.forEach((c, i) => { const v = this.cardValue(c); if (v > bv) { bv = v; best = i; } });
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
      else if (id === 'S08') use = p.wear > 0.55;
      else if (id === 'S04') use = p.wear > 0.25 && p.wear < 0.7;
      else if (id === 'S02') use = p.gapBehind < 0.5;
      else if (id === 'S07') use = r.pit.state === 'booked' || r.pit.state === 'locked';
      if (use) { r.input({ type: 'skill', i }); return; }
    }
  }
}
function b_hand(r) { return r.build.hand; }
