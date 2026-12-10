// 自动玩家（D13 / 验收 §14.3-3）：每圈 2 抽 + 余额 ≥ 68 追加第 3 抽、贪心选卡（零件优先：有能装空槽/能升级的零件就选零件，否则按最高 Pace 收益）、中→硬一停
import { fwd, wrap } from './track.js';

// 技能按效果分类（不写死卡牌 ID，cards.json 增删改卡后自动适配）：
//  judge  = 超车判定类（overtakeAlways / overtakeBonus）；speed = 速度类（speedMul / slipstream / TOP·COR·ACC 加成）；
//  defend = DEF 加成；tireRestore = 立即回胎；tireSave = 降磨损（wearMul < 1）；pit = 进站省时（pitSaving）
export function skillKind(card) {
  const E = card.effects || [], has = (k) => E.some((e) => e.key === k);
  if (has('overtakeAlways')) return { kind: 'judge', prio: 0 };
  if (has('overtakeBonus')) return { kind: 'judge', prio: E.some((e) => e.consumeOnRoll) ? 1 : 2 };
  if (has('speedMul')) return { kind: 'speed', prio: 3 };
  if (has('slipstream')) return { kind: 'speed', prio: 4 };
  if (E.some((e) => e.key === 'stat' && ['TOP', 'COR', 'ACC'].includes(e.stat))) return { kind: 'speed', prio: 5 };
  if (has('tireRestore')) return { kind: 'tireRestore', prio: 6 };
  if (E.some((e) => e.key === 'wearMul' && e.value < 1)) return { kind: 'tireSave', prio: 7 };
  if (E.some((e) => e.key === 'stat' && e.stat === 'DEF')) return { kind: 'defend', prio: 8 };
  if (has('pitSaving')) return { kind: 'pit', prio: 9 };
  return { kind: 'other', prio: 10 };
}

export class AutoPlayer {
  // opts.slot：操作哪个槽位（单机 0；联机 headless --mp / 掉线 AI 接管用对应槽位，§16.6.1）
  constructor(race, opts = {}) {
    this.r = race; this.s = opts.slot || 0;
    const ap = race.impl.autoplayer;
    this.o = { ...ap, ...opts };
    this.pitLap = Math.max(2, Math.round(this.o.pitLap * race.scale));
    // 时间门槛按圈时缩放（v1.2 30 s 圈时下调好的启发式；v1.3 15 s 圈 ⇒ ×0.5，与规格"秒级门槛减半"一致）
    this.k = race.g.race.baseLapTime / 30;
    // §14.2 D13：每圈 2 抽，余额仍 ≥ thirdDrawMinPoints（68 = 第 3 抽费用 8 + 保留 60）时追加第 3 抽；opts.thirdDrawMinPoints = null → 纯每圈 2 抽对照
    this.third = 'thirdDrawMinPoints' in opts ? opts.thirdDrawMinPoints : this.o.thirdDrawMinPoints;
    // 起步（v1.3 §2.4 修订）：launch = 'react'（默认：反应 launchReactionSec，缺省取 game.launch.autoPlayerReactionSec = 0.45 s 正常档）
    //   | 'perfect'（0.2 s）| 'normal'（0.45 s）| 'bad'（0.9 s）| 'none'（不按 → autoStartAfterSec 自动糟糕起步）| 'jump'（绿灯前 0.3 s 按）；opts.launchReact 覆盖秒数
    const LC = race.g.launch || {};
    this.launchMode = opts.launch || 'react';
    this.pitGameMode = opts.pitGame || null;
    const preset = { perfect: 0.2, normal: 0.45, bad: 0.9 }[this.launchMode];
    this.launchReact = opts.launchReact ?? preset ?? this.o.launchReactionSec ?? LC.autoPlayerReactionSec ?? 0.45;
    // 测试入口：固定进站策略 plan = [['S',8],['S',8],['S',9]]（起步胎须由 Race opts.startTire 给同一胎种）
    if (this.o.plan) { let acc = 0; this.planPits = this.o.plan.slice(0, -1).map(([, n], i) => ({ lap: Math.max(1, Math.round((acc += n) * race.scale)), tire: this.o.plan[i + 1][0] })); }
  }
  get S() { return this.r.slots[this.s]; }
  send(a) { this.r.input(a, this.s); }
  cardValue(card) {
    const r = this.r, b = this.S.build;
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
  launchTick() {
    const r = this.r, L = this.S.launch;
    if (!r.launchCfg.enabled || L.closed || this.launchMode === 'none') return;
    if (this.launchMode === 'jump') { if (r.phase === 'lights' && r.lightsT >= r.greenAt - 0.3) this.send({ type: 'launch' }); return; }
    if (r.phase === 'race' && r.lightsT - r.greenAt >= this.launchReact - 1e-9) this.send({ type: 'launch' });
  }
  // 换胎小游戏（§6.3.1）：pitGame = 'hit'（默认，取 game.pit.miniGame.autoPlayerResult：在绿区左半段、金区之前点）| 'perfect'（点金区）| 'miss'（不点 → 2.0 s）
  pitGameTick() {
    const G = this.S.pitGame, MG = this.r.g.pit.miniGame;
    if (!G || !G.sweeping || G === this._pgTapped) return;
    const mode = this.pitGameMode || MG.autoPlayerResult || 'hit';
    if (mode === 'miss') return;
    const target = mode === 'perfect' ? G.center - MG.goldWidth / 6 : G.center - (MG.goldWidth / 2 + (MG.greenWidth - MG.goldWidth) / 4);
    if (G.t / MG.sweepSec >= target - 1e-9) { this.send(this.r.net ? { type: 'pitTap', g: Math.round(G.t * 1000) } : { type: 'pitTap' }); this._pgTapped = G; }
  }
  tick() {
    const r = this.r, S = this.S, p = S.car;
    this.launchTick();
    this.pitGameTick();
    if (r.phase !== 'race' || p.finished) return;
    const D = S.draw;
    if (D.offer) {
      if (D.offer.t < r.g.draw.timeoutSec - 0.4) { // 0.4s 反应时间
        let best = 0, bv = -1e9;
        // 零件优先：三选一里有能装进空槽 / 能升级的零件时，只在这些零件里按收益挑，技能卡不挤掉零件
        const pref = D.offer.cards.map((c, i) => [c, i]).filter(([c]) => c.type === 'part' && ['equip', 'upgrade'].includes(S.build.preview(c).kind));
        (pref.length ? pref : D.offer.cards.map((c, i) => [c, i])).forEach(([c, i]) => { const v = this.cardValue(c); if (v > bv) { bv = v; best = i; } });
        this.send(r.net ? { type: 'pick', i: best, o: D.offer.o } : { type: 'pick', i: best });
      }
    } else {
      const frac = wrap(p.dist, r.L) / r.L;
      let want = D.drawsThisLap >= this.o.drawsPerLap ? false : D.drawsThisLap === 0 ? frac > 0.03 : frac > this.o.secondDrawAtLapFrac;
      if (D.drawsThisLap === this.o.drawsPerLap && this.third != null && D.points >= this.third && frac > (this.o.thirdDrawAtLapFrac ?? 0.75)) want = true;
      if (want && r.canDraw(S).ok) this.send({ type: 'draw' });
    }
    // 技能
    if (S.skillCd <= 0 && S.build.hand.length) this.useSkills();
    // 进站：第 pitLap 圈预约，选硬胎
    if (this.planPits) {
      const nx = this.planPits[p.stops];
      if (nx && S.pit.state === 'idle' && r.curLap(p) >= nx.lap && r.canPit(S) && !p.inPit) this.send({ type: 'pit' });
      if (S.pit.state === 'choose') this.send({ type: 'tire', c: (nx || this.planPits[this.planPits.length - 1]).tire });
      return;
    }
    if (S.pit.state === 'idle' && p.stops === 0 && r.curLap(p) >= this.pitLap && r.canPit(S) && !p.inPit) this.send({ type: 'pit' });
    if (S.pit.state === 'choose') this.send({ type: 'tire', c: this.o.pitTire });
  }
  skillInput(i) { const c = this.S.build.hand[i]; return this.r.net ? { type: 'skill', i, c: c.id } : { type: 'skill', i }; }
  useSkills() {
    const r = this.r, p = this.S.car, hand = this.S.build.hand, tr = r.track;
    let nearZone = !!tr.zoneAt(p.dist);
    const k = this.k;
    if (!nearZone) for (const z of tr.zones) if (fwd(wrap(p.dist, r.L), z.from, r.L) < 0.8 * k * r.vRef) nearZone = true;
    for (let i = 0; i < hand.length; i++) {
      const use = this.commonUse(hand[i], skillKind(hand[i]).kind, () => nearZone && p.gapAhead < 0.7 * k && !p.inPit);
      if (use) { this.send(this.skillInput(i)); return; }
    }
  }
  // 非超车类技能（两种自动玩家共用）；attackFn = 超车 / 速度类的释放条件
  commonUse(card, kind, attackFn) {
    const r = this.r, S = this.S, p = S.car, k = this.k;
    switch (kind) {
      case 'judge': case 'speed': return attackFn();
      case 'tireRestore': return !r.fixed && p.wear > 0.55;
      case 'tireSave': return !r.fixed && p.wear > 0.25 && p.wear < 0.7;
      case 'defend': return p.gapBehind < 0.5 * k;
      case 'pit': return (S.pit.state === 'booked' || S.pit.state === 'locked') && !r.buffHas(p, 'pitSaving');
      default: return false;
    }
  }
}

// 变体：掐时机放技能（其余策略同 AutoPlayer）。
// 超车类技能在「进入超车区之前」释放，使增益覆盖区入口的超车判定（判定在入区时、距前车 < triggerGapSec 进行）：
//  - 判定类（skillKind = judge，如黄金时刻 / 强行超车 / 连环超越）：距区入口 ≤ 1.0s·k 且前车在 triggerGap + 0.1s·k 内才放；
//  - 速度类（speed，如氮气 / 尾流 / 出弯）：提前到 min(0.5×持续, 3s·k) 放，用于在入区前把差距缩进判定距离（前车 1.5s·k 内）；
//  - 已在区内、前车在维修区时不放；其余技能与基础版相同。k = 圈时 / 30（v1.3 为 0.5）。
export class TimedAutoPlayer extends AutoPlayer {
  useSkills() {
    const r = this.r, p = this.S.car, hand = this.S.build.hand, tr = r.track, g = r.g.overtake;
    const pos = wrap(p.dist, r.L), v = Math.max(p.v, 0.5 * r.vRef);
    let tz = Infinity, zi = -1;
    if (!tr.zoneAt(p.dist)) tr.zones.forEach((z, i) => { const t = fwd(pos, z.from, r.L) / v; if (t < tz) { tz = t; zi = i; } });
    const a = p.ahead, aOk = a && !a.inPit && !p.inPit && p.pos > 1;
    const k = this.k, kinds = hand.map(skillKind);
    const order = hand.map((c, i) => i).sort((x, y) => kinds[x].prio - kinds[y].prio || x - y);
    for (const i of order) {
      const c = hand[i], kind = kinds[i].kind, dur = typeof c.duration === 'number' ? c.duration : 0;
      const use = this.commonUse(c, kind, () => kind === 'judge'
        ? aOk && tz <= 1.0 * k && p.gapAhead < g.triggerGapSec + 0.1 * k
        : aOk && tz <= Math.min(0.5 * dur, 3 * k) && tz > 0.3 * k && p.gapAhead < 1.5 * k);
      if (use) { this.send(this.skillInput(i)); return; }
    }
  }
}
