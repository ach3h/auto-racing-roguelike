// RaceSim（D3）+ PitSystem（D5）+ AIController（D6）+ EffectSystem（D9）+ CameraDirector 状态（D10）
// 纯逻辑，无 DOM：浏览器与 Node 无头模式共用；固定步长 1/60s，同种子 + 同输入 ⇒ 结果一致（§3.4）
import { makeStreams } from './rng.js';
import { Track, wrap, fwd, inRange } from './track.js';
import { tireLoss, wearMulFromTYR } from './tires.js';
import { Build } from './build.js';
import { DrawSystem } from './draw.js';

export const DT = 1 / 60;
const SEG = { straight: 0, corner: 1, exit: 2 };

export class Race {
  /**
   * @param cfg {game,cards,sets,track,impl}
   * @param opts {seed, laps, startTire, simSpeed, infinitePoints}
   */
  constructor(cfg, opts = {}) {
    this.cfg = cfg; this.g = cfg.game; this.impl = cfg.impl;
    this.seed = (opts.seed == null ? Math.floor(Math.random() * 2 ** 31) : opts.seed) >>> 0;
    this.rng = makeStreams(this.seed);
    this.track = opts.track || new Track(cfg.track);
    this.laps = opts.laps || this.g.race.laps;
    this.scale = this.laps / this.g.race.laps; // §12.2 圈数缩放
    this.simSpeed = opts.simSpeed || 1;
    this.infinitePoints = !!opts.infinitePoints;
    this.L = this.track.L;
    this.vRef = this.L / this.g.race.baseLapTime;
    this.stepN = 0; this.t = 0; this.raceT = 0;
    this.phase = 'lights'; // lights（发车画面 / 4 灯 / 绿灯前）→ race（绿灯起）→ done
    this.lightsT = 0;
    // D15 LaunchSystem（v1.3 §2.4）：4 盏红灯每 0.5 s 一盏，全亮后随机 0.4–1.2 s（独立 launch 子流）同时转绿
    const LC = this.g.launch || { enabled: false };
    this.launchCfg = LC;
    const allRed = LC.enabled ? (LC.redLights - 1) * LC.lightIntervalSec : 0;
    this.greenAt = LC.enabled ? allRed + this.rng.launch.range(LC.greenDelayRangeSec[0], LC.greenDelayRangeSec[1]) : 0.5;
    this.greenAt = Math.ceil(this.greenAt / DT - 1e-9) * DT; // 对齐到模拟步：绿灯亮起的那一步 = 反应时间零点
    this.launch = { pressT: null, reaction: null, result: null, closed: false }; // result: perfect / normal / bad / auto / jump
    this.pitGame = null; this.pitGames = []; // v1.3 §6.3.1 换胎时机小游戏（玩家本次停车的状态 / 每次结果）
    this.events = [];
    this.inputs = []; this.inputLog = []; this.replay = null;
    this.build = new Build(cfg);
    this.draw = new DrawSystem(cfg, this.rng.draw);
    // v1.3 §4.1 圈奖励递增：reward(n) = base + step × floor((n−1) / everyLaps)；§12.2 圈数缩放：base、step ÷ s 取整，everyLaps = max(1, round(everyLaps × s))
    const LR = this.g.draw.lapReward;
    this.lapReward = LR ? { base: Math.round(LR.base / this.scale), step: Math.round(LR.step / this.scale), everyLaps: Math.max(1, Math.round(LR.everyLaps * this.scale)) } : { base: Math.round((this.g.draw.pointsPerLap || 10) / this.scale), step: 0, everyLaps: 1 };
    this.skillCd = 0;
    // 测试入口（仅无头/平衡测试用，正常游戏为 null）：{ TYR: 固定护胎值（磨损倍率只按它算，忽略零件/套装/技能的磨损修正）, s07: 'each'|'once'|'none'（每次 / 仅第一次预约进站时自动生效闪电进站） }
    this.fixed = opts.fixed || null; this.fixedS07Used = 0;
    this.pit = { state: 'idle', choiceT: 0, chosen: null }; // idle/booked/locked/choose/inPit
    this.cam = { active: false, t: 0, dur: 0, type: null, cooldown: 0, flash: 0, trail: null };
    this.leaderFinished = false;
    this.finishOrder = [];
    this.result = null;
    this.log = { laps: [] };
    this.cars = [];
    this.setupCars(opts.startTire || this.g.tires.defaultStart);
    this.player = this.cars.find((c) => c.isPlayer);
    this.updateOrder();
    this.prevPos = this.player.pos;
  }

  // ---------- 初始化 ----------
  setupCars(playerTire) {
    const ai = this.g.ai, grid = ai.grid, gapU = this.g.race.gridGapSec * this.vRef;
    const total = this.g.race.carCount, pg = this.g.race.playerGridPos - 1;
    let ai_i = 0;
    for (let gi = 0; gi < total; gi++) {
      const isPlayer = gi === pg;
      const c = {
        idx: gi, grid: gi + 1, isPlayer,
        dist: -20 - gi * gapU, v: 0, lateral: (gi % 2 ? -1 : 1) * (this.impl.gridLateralU || 0), latTarget: (gi % 2 ? -1 : 1) * (this.impl.gridLateralU || 0),
        compound: 'M', wear: 0, lapStartWear: 0, lapsDone: 0, lapsOnTires: 0, noise: 0,
        lapStartT: 0, lapTimes: [], bestLap: null, finished: false, finishT: null,
        inPit: false, pitPhase: null, pitProg: 0, pitSpeed: 0, pitTimer: 0, pitNext: null, stops: 0,
        passTarget: -1, passT: 0, passBoost: 0, slowT: 0, slowRate: 0, latV: 0, pullSide: 0, pullT: 0, battle: false, abreast: 0,
        zoneState: {}, inZone: -1, buffs: [], pushing: false,
        stats: { passes: 0, fails: 0, passedBy: 0 }, tiresUsed: [],
        tLap: 60, ahead: null, gapAhead: 99, behind: null, gapBehind: 99, pos: gi + 1,
      };
      if (isPlayer) {
        c.name = '你'; c.type = 'player'; c.compound = playerTire;
      } else {
        const gdef = grid[ai_i++];
        const pers = ai.personalities[gdef.type];
        c.name = gdef.name; c.type = gdef.type; c.basePace = gdef.pace; c.pers = pers;
        c.atk = gdef.atk ?? pers.atk; c.def = gdef.def ?? pers.def;
        let strat = gdef.strategy;
        if (strat === 'random') strat = this.rng.ai.pick(this.impl.gamblerStrategies);
        c.plan = strat.map(([cmp, n]) => ({ c: cmp, n: Math.max(1, Math.round(n * this.scale)) }));
        if (pers.pitLapJitter) c.plan.forEach((p) => { p.n = Math.max(1, p.n + this.rng.ai.int(2 * pers.pitLapJitter + 1) - pers.pitLapJitter); });
        c.stint = 0; c.extraStops = 0; c.undercut = false;
        c.compound = c.plan[0].c;
      }
      c.tiresUsed.push(c.compound);
      this.cars.push(c);
    }
    for (const c of this.cars) c.noise = this.sampleNoise(c);
  }
  sampleNoise(c) {
    const sig = c.pers && c.pers.noiseSigma != null ? c.pers.noiseSigma : this.g.race.lapNoiseSigma;
    return this.rng.sim.gauss(sig);
  }
  life(compound) {
    const min = this.impl.tireMinLifeScaled;
    return Math.max(this.scale < 1 ? min[compound] : 0, this.g.tires[compound].life * this.scale);
  }
  lap25(c) { return Math.min(this.g.race.laps, Math.max(1, Math.ceil((c.lapsDone + 1) / this.scale))); }
  curLap(c = this.player) { return Math.min(this.laps, c.lapsDone + 1); }

  // ---------- 输入 ----------
  input(a) { this.inputs.push(a); }
  setReplay(list) { this.replay = list.slice(); this.replayI = 0; }
  applyInputs() {
    let list = this.inputs; this.inputs = [];
    if (this.replay) {
      list = [];
      while (this.replayI < this.replay.length && this.replay[this.replayI].step === this.stepN) list.push(this.replay[this.replayI++].a);
    }
    for (const a of list) { if (this.doInput(a)) this.inputLog.push({ step: this.stepN, a }); }
  }
  canDraw() {
    const p = this.player;
    if (this.phase !== 'race' || p.finished) return { ok: false, why: '' };
    if (this.draw.offer) return { ok: false, why: '选卡中' };
    if (this.cam.active) return { ok: false, why: '特写中' };
    if (this.pit.state === 'choose') return { ok: false, why: '选胎中' };
    const cost = this.draw.nextCost();
    if (!this.infinitePoints && this.draw.points < cost) return { ok: false, why: `差 ${cost - this.draw.points} 分`, short: true };
    return { ok: true };
  }
  // 第 n 次过线的圈奖励（n = 1..laps−1；第 laps 次过线即完赛，不发）
  lapRewardAt(n) { const R = this.lapReward; return R.base + R.step * Math.floor((n - 1) / R.everyLaps); }
  canPit() {
    const p = this.player;
    if (this.phase !== 'race' || p.finished) return false;
    if (this.g.pit.disableOnFinalLap && this.curLap() >= this.laps) return false;
    return true;
  }
  doInput(a) {
    const p = this.player, D = this.draw;
    switch (a.type) {
      case 'launch': return this.pressLaunch();
      case 'pitTap': return this.pitTap();
      case 'draw': {
        if (!this.canDraw().ok) return false;
        const cost = D.nextCost();
        if (!this.infinitePoints) D.points -= cost;
        D.drawsThisLap++; D.stats.draws++; D.stats.spent += cost;
        const cards = D.makeOffer(this.build, this.lap25(p));
        D.offer = { cards, cost, t: this.g.draw.timeoutSec, n: D.drawsThisLap };
        this.emit({ type: 'offer', cost });
        return true;
      }
      case 'pick': {
        if (!D.offer) return false;
        const card = D.offer.cards[a.i]; if (!card) return false;
        const r = this.build.apply(card);
        if (card.oncePerRace) D.removed.add(card.id); // 每局限一次：选进手牌后本局卡池不再出现
        if (r.refund) { D.points += r.refund; this.emit({ type: 'points', n: r.refund, why: '满级转积分' }); }
        D.offer = null; D.stats.picks++;
        this.emit({ type: 'pick', card: card.id, kind: r.kind, label: r.label });
        return true;
      }
      case 'skip': {
        if (!D.offer) return false;
        const cost = D.offer.cost; D.offer = null; D.stats.skips++;
        this.emit({ type: 'offerClose', reason: 'skip', cost });
        return true;
      }
      case 'skill': {
        if (this.phase !== 'race' || p.finished || this.skillCd > 0 || this.skillsLocked()) return false;
        const card = this.build.hand[a.i]; if (!card) return false;
        this.build.hand.splice(a.i, 1);
        this.useSkill(card);
        this.skillCd = Math.max(this.impl.skillCooldownMinSec ?? 0.3, this.g.build.skillGlobalCooldownSec + this.build.mods.skillCooldownDelta);
        this.skillCdMax = this.skillCd;
        return true;
      }
      case 'pit': {
        if (this.pit.state === 'idle' && this.canPit() && !p.inPit) {
          this.pit.state = 'booked'; this.emit({ type: 'pitBooked' });
          const F = this.fixed;
          // 测试入口注入闪电进站，视同"抽到"：同样受每局限一次约束（已抽到/已注入过就不再给；--s07 each 也最多一次）
          const s07 = this.cfg.cards.cards.find((x) => x.type === 'skill' && x.effects.some((e) => e.key === 'pitSaving'));
          if (F && s07 && (F.s07 === 'each' || F.s07 === 'once') && !this.buffHas(p, 'pitSaving') && !(s07.oncePerRace && this.draw.removed.has(s07.id))) {
            if (s07.oncePerRace) this.draw.removed.add(s07.id);
            this.useSkill(s07); this.fixedS07Used++;
          }
          return true;
        }
        if (this.pit.state === 'booked') { this.pit.state = 'idle'; this.emit({ type: 'pitCancel' }); return true; }
        return false;
      }
      case 'tire': {
        if (this.pit.state !== 'choose') return false;
        this.pit.chosen = a.c; p.pitNext = a.c; this.pit.state = 'inPit';
        this.emit({ type: 'tireChosen', c: a.c });
        return true;
      }
      default: return false;
    }
  }

  // ---------- 起步（D15，v1.3 §2.4 修订：startOnPress 三档）----------
  // 车在玩家按"起步"时才出发：反应时间 = 实际起步延迟。≤ perfectWindowSec 完美（冲刺 + 特写）；≤ normalWindowSec 正常；更慢 = 糟糕（轮胎空转）；
  // autoStartAfterSec 内没按 → 自动糟糕起步；绿灯前按 = 抢跑：按键作废，绿灯后 jumpStart.holdSec 自动起步并按糟糕处理。按键按模拟步记入输入日志 ⇒ 可复现
  pressLaunch() {
    const LC = this.launchCfg, L = this.launch, p = this.player;
    if (!LC.enabled || L.closed || L.pressT != null) return false;
    L.pressT = this.lightsT;
    if (this.phase === 'lights') { // 绿灯前：抢跑
      L.result = 'jump'; L.closed = true; L.jumped = true;
      this.emit({ type: 'launch', result: 'jump', text: LC.jumpStart.popText, player: true });
      return true;
    }
    const react = L.pressT - this.greenAt, eps = 1e-9;
    L.reaction = react; L.closed = true;
    L.result = react <= LC.perfectWindowSec + eps ? 'perfect' : react <= LC.normalWindowSec + eps ? 'normal' : 'bad';
    this.startPlayer(L.result, react);
    return true;
  }
  // 玩家车出发（raceT = 起步延迟），按档位挂 launch buff（与技能 / 套装速度倍率相乘，不受技能持续加成影响）
  startPlayer(result, delay) {
    const LC = this.launchCfg, p = this.player, L = this.launch;
    p.startDelay = Math.max(0, delay);
    const B = result === 'perfect' ? LC.perfect : (result === 'bad' || result === 'auto' || (result === 'jump' && LC.jumpStart.applyBad)) ? LC.bad : null;
    if (B) p.pendingLaunch = { id: 'LAUNCH', name: B.popText, effects: [{ key: 'speedMul', value: B.speedMul }], t: B.durationSec, max: B.durationSec, dist: null, untilPit: false, src: 'launch', trail: B.trail || null, fx: B.fx || null };
    if (result === 'perfect') this.triggerCamera('zoom', { reason: B.popText, trail: (this.impl.trailColors || {})[B.trail] || null, fixedDur: B.closeUpSec });
    if (result !== 'jump') this.emit({ type: 'launch', result, reaction: L.reaction, text: result === 'perfect' ? LC.perfect.popText : (result === 'bad' || result === 'auto') ? LC.bad.popText : null, player: true });
  }
  // 绿灯：AI 随机起步反应（launch 子流；激进型取两次随机较小值，aggressiveJumpStartChance 概率抢跑 → 等 jumpStartHoldSec）
  onGreen() {
    const LC = this.launchCfg, rl = this.rng.launch;
    for (const c of this.cars) {
      if (c.isPlayer) {
        if (!LC.enabled) c.startDelay = 0;
        else if (this.launch.jumped) this.startPlayer('jump', LC.jumpStart.holdSec);
        else c.startDelay = Infinity; // 等玩家按键
        continue;
      }
      if (!LC.enabled) { c.startDelay = 0; continue; }
      const A = LC.ai, [r0, r1] = A.reactionRangeSec;
      let d = rl.range(r0, r1);
      if (c.type === 'aggressive') {
        if (A.aggressiveBias === 'minOfTwo') d = Math.min(d, rl.range(r0, r1));
        if (rl.chance(A.aggressiveJumpStartChance)) { d = A.jumpStartHoldSec; c.jumpStart = true; this.emit({ type: 'launch', result: 'jump', text: LC.jumpStart.popText, car: c.idx, player: false }); }
      }
      c.startDelay = d;
    }
  }

  // ---------- 技能 / buff（EffectSystem）----------
  useSkill(card) {
    const p = this.player, m = this.build.mods;
    const durMul = 1 + m.skillDurationBonus;
    const buff = { id: card.id, name: card.name, effects: card.effects, t: null, dist: null, untilPit: false, src: 'skill', trail: card.trail || null, trailColor: (card.camera && card.camera.trail) || null };
    if (typeof card.duration === 'number') buff.t = card.duration * durMul;
    else if (card.duration && card.duration.laps) buff.dist = card.duration.laps * this.L;
    else if (card.duration && card.duration.untilPit) buff.untilPit = true;
    let instant = false;
    for (const e of card.effects) if (e.key === 'tireRestore') { p.wear = Math.max(0, p.wear - e.value); p.lapStartWear = Math.max(0, p.lapStartWear - e.value); instant = true; }
    if (!instant) { buff.max = buff.t; p.buffs.push(buff); }
    this.emit({ type: 'skill', card: card.id, name: card.name });
    const cam = card.camera;
    if (cam && !cam.on) this.triggerCamera(cam.type, { trail: cam.trail, flash: cam.flash, reason: card.name });
  }
  addNitro(c, sec, mul, name = '氮气') {
    c.buffs.push({ id: 'NITRO', name, effects: [{ key: 'speedMul', value: mul }], t: sec, max: sec, src: 'pass' });
  }
  buffSum(c, key) { let s = 0; for (const b of c.buffs) for (const e of b.effects) if (e.key === key) s += e.value; return s; }
  buffHas(c, key) { for (const b of c.buffs) for (const e of b.effects) if (e.key === key) return e; return null; }
  buffMul(c, key) { let s = 1; for (const b of c.buffs) for (const e of b.effects) if (e.key === key) s *= e.value; return s; }
  tickBuffs(c, dt, ds) {
    for (const b of c.buffs) { if (b.t != null) b.t -= dt; if (b.dist != null) b.dist -= ds; }
    c.buffs = c.buffs.filter((b) => (b.t == null || b.t > 0) && (b.dist == null || b.dist > 0));
  }
  stats(c) {
    if (!c.isPlayer) return { TOP: c.paceNow, COR: c.paceNow, ACC: c.paceNow, TYR: 50, ATK: c.atk, DEF: c.def };
    const base = this.g.attributes.base, st = this.build.mods.stats, o = {};
    for (const k in st) o[k] = base + st[k];
    for (const b of c.buffs) for (const e of b.effects) if (e.key === 'stat') o[e.stat] += e.value;
    return o;
  }
  paceOf(st) { const w = this.g.attributes.paceWeights; return w.TOP * st.TOP + w.COR * st.COR + w.ACC * st.ACC; }

  // ---------- 镜头特写（D10，状态在模拟里，保证确定性）----------
  triggerCamera(type, o = {}) {
    const cc = this.g.camera;
    this.emit({ type: 'fx', kind: o.flash ? 'flash' : 'spark', trail: o.trail || null });
    if (o.trail) this.cam.trail = { color: o.trail, t: 4 };
    if (this.simSpeed > cc.disableAboveSimSpeed) return false;
    if (this.cam.active || this.cam.cooldown > 0) return false;
    this.cam.active = true; this.cam.t = 0; this.cam.type = type;
    this.cam.dur = o.fixedDur || Math.min(cc.maxDurationSec, cc.zoomInSec + cc.holdSec + cc.zoomOutSec);
    this.cam.hold = Math.max(0, this.cam.dur - cc.zoomInSec - cc.zoomOutSec);
    this.cam.cooldown = cc.cooldownSec; this.cam.reason = o.reason || '';
    if (o.flash) this.cam.flash = 0.12;
    this.emit({ type: 'camera', cam: type, reason: o.reason });
    return true;
  }
  camZoom() {
    const c = this.cam, cc = this.g.camera;
    if (!c.active) return 1;
    const t = c.t;
    let k;
    if (t < cc.zoomInSec) k = t / cc.zoomInSec;
    else if (t < cc.zoomInSec + (c.hold ?? cc.holdSec)) k = 1;
    else k = Math.max(0, 1 - (t - cc.zoomInSec - (c.hold ?? cc.holdSec)) / cc.zoomOutSec);
    k = k * k * (3 - 2 * k);
    return { k, zoom: 1 + (cc.zoomScale - 1) * k };
  }

  emit(e) { e.t = this.raceT; this.events.push(e); }
  drainEvents() { const e = this.events; this.events = []; return e; }

  // ---------- 主步进 ----------
  step() {
    const dt = DT;
    this.applyInputs();
    this.stepN++; this.t += dt;
    if (this.phase === 'lights') {
      this.lightsT += dt;
      const LC = this.launchCfg;
      if (LC.enabled) { const n = Math.min(LC.redLights, Math.floor(this.lightsT / LC.lightIntervalSec + 1e-9) + 1); if (n !== this.redLit) { this.redLit = n; this.emit({ type: 'redLight', n }); } }
      if (this.lightsT >= this.greenAt - 1e-9) { this.phase = 'race'; this.onGreen(); this.emit({ type: 'go' }); }
      return;
    }
    if (this.phase === 'race') {
      this.lightsT += dt;
      const LC = this.launchCfg, L = this.launch;
      if (LC.enabled && !L.closed && this.lightsT - this.greenAt >= LC.autoStartAfterSec - 1e-9) { L.closed = true; L.result = 'auto'; L.reaction = LC.autoStartAfterSec; this.startPlayer('auto', LC.autoStartAfterSec); }
      const p = this.player;
      if (p.pendingLaunch && this.raceT >= p.startDelay - 1e-9) { p.buffs.push(p.pendingLaunch); p.pendingLaunch = null; }
    }
    if (this.phase === 'done') return;
    this.raceT += dt;
    // 计时器
    if (this.cam.active) { this.cam.t += dt; if (this.cam.t >= this.cam.dur) { this.cam.active = false; } }
    if (this.cam.cooldown > 0) this.cam.cooldown -= dt;
    if (this.cam.flash > 0) this.cam.flash -= dt;
    if (this.cam.trail) { this.cam.trail.t -= dt; if (this.cam.trail.t <= 0) this.cam.trail = null; }
    if (this.skillCd > 0) this.skillCd = Math.max(0, this.skillCd - dt);
    const D = this.draw;
    if (D.offer && !this.cam.active && this.pit.state !== 'choose' && !(this.pitGame && this.pitGame.sweeping && this.g.pit.miniGame.pauseDrawTimeout)) {
      D.offer.t -= dt;
      if (D.offer.t <= 0) { const cost = D.offer.cost; D.offer = null; D.stats.timeouts++; this.emit({ type: 'offerClose', reason: 'timeout', cost }); }
    }
    if (this.pit.state === 'choose') {
      this.pit.choiceT -= dt;
      if (this.pit.choiceT <= 0) { this.pit.state = 'inPit'; this.player.pitNext = this.player.pitNext || this.player.compound; this.emit({ type: 'tireChosen', c: this.player.pitNext, auto: true }); }
    }
    this.computeTargets();
    this.relations();
    this.startPasses();
    this.overtakes();
    this.move(dt);
    this.updateOrder();
    if (this.player.pos !== this.prevPos) { this.emit({ type: 'posChange', from: this.prevPos, to: this.player.pos }); this.prevPos = this.player.pos; }
    if (this.cars.every((c) => c.finished)) this.finishRace();
  }

  // 目标圈时（§3.2）与基础速度
  computeTargets() {
    const A = this.g.attributes, T = this.g.tires, tr = this.track;
    for (const c of this.cars) {
      let pace, st;
      if (c.isPlayer) { st = this.stats(c); pace = this.paceOf(st); }
      else {
        c.paceNow = c.basePace + (this.g.ai.growthPerLap / this.scale) * Math.min(c.lapsDone, this.laps - 1);
        pace = c.paceNow; st = this.stats(c);
      }
      c.st = st; c.pace = pace;
      const cliff = c.isPlayer ? this.build.mods.cliffMul : 1;
      let lt = (A.kPaceRelative != null ? this.g.race.baseLapTime * (1 - A.kPaceRelative * (pace - A.base)) : this.g.race.baseLapTime - A.kPace * (pace - A.base)) + tireLoss(T, c.compound, c.lapStartWear, cliff) + c.noise;
      if (c.isPlayer) lt += this.buffSum(c, 'lapTimeDelta');
      if (c.pushing) lt += c.pers.pushLapDelta;
      c.tLap = lt;
      // 段属性系数 + 按车归一化（只影响在哪段强，不影响整圈时间）
      const af = [1 + A.segAttrFactor * (st.TOP - pace), 1 + A.segAttrFactor * (st.COR - pace), 1 + A.segAttrFactor * (st.ACC - pace)];
      let acc = 0; for (let i = 0; i < 3; i++) acc += tr.segLen[i] / (tr.segFactor[i] * af[i]);
      const k = acc / this.L;
      c.segMul = [tr.segFactor[0] * af[0] * k, tr.segFactor[1] * af[1] * k, tr.segFactor[2] * af[2] * k];
      c.speedMulBuff = c.buffs.length ? this.buffMul(c, 'speedMul') : 1;
      c.tEff = c.tLap / c.speedMulBuff;
    }
  }
  onTrack(c) { return !c.inPit && !c.finished; }
  // 前后车关系（按赛道物理位置）
  relations() {
    const L = this.L, act = this.cars.filter((c) => this.onTrack(c));
    for (const c of this.cars) { c.ahead = null; c.gapAhead = 99; c.behind = null; c.gapBehind = 99; }
    for (const c of act) {
      for (const o of act) {
        if (o === c) continue;
        const d = fwd(wrap(c.dist, L), wrap(o.dist, L), L);
        const gs = d / this.vRef;
        if (gs < c.gapAhead) { c.gapAhead = gs; c.ahead = o; }
      }
    }
    for (const c of act) if (c.ahead && c.gapAhead < c.ahead.gapBehind) { c.ahead.gapBehind = c.gapAhead; c.ahead.behind = c; }
    // 激进型冲刺
    for (const c of this.cars) if (c.pers && c.pers.pushGapSec) c.pushing = this.onTrack(c) && c.gapAhead < c.pers.pushGapSec;
    this.lateralSim(act);
  }
  // D3b LateralSim（v1.2 §3.5，软约束、无碰撞）：横向目标 = 理想走线 / 探头 / 关门 / 并排间距；单位换算 1 车宽 = track.carWidth
  lateralSim(act) {
    const G = this.g.lateral, B = this.g.battle, tr = this.track, cw = tr.carWidth, L = this.L, cl = this.cfg.track.carLength;
    const sep = G.sideBySideMinGap * cw;
    // 横向边界：每点宽度 widthAt(s)/2 − 半车宽（软约束：车身不出白线）
    let halfW = 0; const setW = (c) => { halfW = tr.widthAt(c.dist) / 2 - 0.55 * cw; };
    const clamp = (x) => Math.max(-halfW, Math.min(halfW, x));
    const dS = (a, b) => { let d = wrap(b.dist - a.dist, L); if (d > L / 2) d -= L; return d; }; // b 相对 a 的纵向位置
    for (const c of this.cars) { c.battle = false; c.abreast = 0; }
    // 1) 理想线 + 探头（后车 ≤ pullOutGapSec 时向下一超车区内侧探头；已在内侧被占则换另一侧）
    for (const c of act) {
      setW(c);
      c.latTarget = tr.racingLine(c.dist);
      const a = c.ahead;
      if (a && !a.inPit && c.gapAhead <= G.pullOutGapSec || c.passT > 0) {
        const tgt = c.passT > 0 ? this.cars[c.passTarget] : a;
        if (!tgt) continue;
        if (!c.pullSide || c.passT <= 0 && c.pullT <= 0) {
          const nz = tr.nextZone(c.dist);
          let side = nz ? nz.inside : 1;
          if (Math.abs(clamp(tgt.lateral + side * sep) - tgt.lateral) < sep * 0.8) side = -side;
          c.pullSide = side; c.pullT = 1.0;
        }
        c.latTarget = clamp(tgt.lateral + c.pullSide * sep);
      } else { c.pullSide = 0; }
    }
    // 2) 关门：防守型 AI（blockGapSec 内）或玩家开着防守技能（S02 DEF 加成）→ 向后车探头一侧移 defenderCloseDoor
    for (const c of act) {
      setW(c);
      const b = c.behind; if (!b || !b.pullSide || b.passT > 0) continue;
      const blocker = (c.pers && c.pers.blockGapSec && c.gapBehind <= c.pers.blockGapSec) || (c.isPlayer && c.buffs.some((x) => x.src === 'skill' && x.effects.some((e) => e.key === 'stat' && e.stat === 'DEF')) && c.gapBehind <= G.pullOutGapSec);
      if (blocker) c.latTarget = clamp(c.latTarget + b.pullSide * G.defenderCloseDoor * cw);
    }
    // 3) 并排：纵向重叠（< 1 车长）的车横向间距 ≥ sideBySideMinGap；最多 maxAbreast 辆并排
    for (const c of act) {
      setW(c);
      for (const o of act) {
        if (o === c) continue;
        const ds = dS(c, o); if (Math.abs(ds) >= cl) continue;
        const dl = c.lateral - o.lateral;
        if (Math.abs(dl) >= 0.5 * cw) c.abreast++;
        if (Math.abs(dl) < sep) {
          const side = dl !== 0 ? Math.sign(dl) : (c.idx < o.idx ? 1 : -1);
          const want = o.lateral + side * sep;
          c.latTarget = Math.abs(want) <= halfW ? (side > 0 ? Math.max(c.latTarget, want) : Math.min(c.latTarget, want)) : c.latTarget;
        }
      }
      c.latTarget = clamp(c.latTarget);
    }
    // 4) 缠斗（仅表现，§3.5 battle）：前后车距 ≤ battle.gapSec 或并排
    for (const c of act) c.battle = !!((c.ahead && c.gapAhead <= B.gapSec) || (c.behind && c.gapBehind <= B.gapSec) || c.abreast > 0);
  }
  // 是否与前车同一条线（横向重叠 > 0.5 车宽 → 乱流、尾流；横向重叠 → 跟车锁定）
  sameLine(c, a, k = 1) { return Math.abs(c.lateral - a.lateral) < k * this.track.carWidth; }
  // 超车判定（§3.3）
  overtakes() {
    const O = this.g.overtake, tr = this.track;
    const early = this.raceT < this.g.race.noOvertakeAfterStartSec; // v1.3：起步免判定窗口只对 AI 之间生效
    for (const c of this.cars) {
      if (!this.onTrack(c)) { c.inZone = -1; continue; }
      if (early && !c.isPlayer && !(c.ahead && c.ahead.isPlayer)) continue;
      const z = tr.zoneAt(c.dist);
      const zi = z ? z.idx : -1;
      if (zi !== c.inZone) { if (zi >= 0) c.zoneState[zi] = { rolled: new Set(), closed: false }; c.inZone = zi; }
      if (zi < 0 || c.passT > 0) continue;
      const zs = c.zoneState[zi];
      const a = c.ahead;
      if (!a || zs.closed || zs.rolled.has(a.idx) || c.gapAhead > O.triggerGapSec) continue;
      zs.rolled.add(a.idx);
      this.rollPass(c, a, z);
    }
  }
  // ---------- 起步超车（v1.3 §2.4 launch.startPass）----------
  // 绿灯后 windowSec 内每 checkIntervalSec 判定一次（不受超车区限制，随机数取 launch 子流）：
  //   完美起步的玩家无视跟车锁定，对速度比自己慢、在触发距离内的相邻前车判定 perfectPassChancePerCheck；
  //   糟糕 / 自动 / 抢跑起步的玩家，后方速度更快、在触发距离内的 AI 判定 badBePassedChancePerCheck 超过玩家。
  startPassMode() {
    const SP = this.launchCfg && this.launchCfg.startPass, res = this.launch.result;
    if (!SP || !this.launchCfg.enabled || this.phase !== 'race' || this.raceT > SP.windowSec + 1e-9) return null;
    return res === 'perfect' ? 'perfect' : (res === 'bad' || res === 'auto' || res === 'jump') ? 'bad' : null;
  }
  startPasses() {
    const mode = this.startPassMode(); if (!mode) return;
    const SP = this.launchCfg.startPass, O = this.g.overtake, p = this.player;
    if (this._spNext == null) this._spNext = SP.checkIntervalSec;
    if (this.raceT < this._spNext - 1e-9) return;
    this._spNext += SP.checkIntervalSec;
    if (!this.onTrack(p) || this.raceT < (p.startDelay ?? 0)) return;
    if (mode === 'perfect') {
      const a = p.ahead;
      if (!a || p.passT > 0 || a.v >= p.v || p.gapAhead > O.triggerGapSec) return;
      if (this.rng.launch.float() < SP.perfectPassChancePerCheck) this.doStartPass(p, a, SP.perfectPassChancePerCheck);
    } else {
      const b = p.behind;
      if (!b || b.isPlayer || b.passT > 0 || b.v <= p.v || p.gapBehind > O.triggerGapSec || this.raceT < (b.startDelay ?? 0)) return;
      if (this.rng.launch.float() < SP.badBePassedChancePerCheck) this.doStartPass(b, p, SP.badBePassedChancePerCheck);
    }
  }
  doStartPass(c, a, p) {
    const O = this.g.overtake, I = this.impl;
    c.passTarget = a.idx; c.passT = O.passDurationSec;
    c.passBoost = (c === this.player ? c.gapAhead : a.gapBehind) * this.vRef / O.passDurationSec + I.passClearanceSec * this.vRef / O.passDurationSec;
    if (!c.pullSide) c.pullSide = a.lateral > 0 ? -1 : 1;
    c.stats.passes++; a.stats.passedBy++;
    this.emit({ type: 'pass', by: c.idx, on: a.idx, p, zone: 'start', special: false, npc: !c.isPlayer && !a.isPlayer, start: true });
  }
  passProb(c, a, z = this.track.zoneAt(c.dist)) {
    const O = this.g.overtake;
    let def = a.st.DEF;
    if (a.pers && a.pers.blockGapSec && a.gapBehind <= a.pers.blockGapSec) def += a.pers.blockDefBonus;
    const delta = a.tEff - c.tEff;
    // v1.2 §3.3：p = clamp(base_z + kAD_z·(ATK−DEF) + kCOR_z·(COR_a−COR_d) + kΔ_z·Δ, min, max)，参数按区 id 取 overtake.zones
    const zp = (z && O.zones.find((q) => q.id === z.id)) || O.zones[0];
    let p = Math.max(O.minProb, Math.min(O.maxProb, zp.baseProb + zp.atkDefCoef * (c.st.ATK - def) + zp.corCoef * (c.st.COR - a.st.COR) + zp.paceDeltaCoef * delta));
    let skill = false;
    if (c.isPlayer) {
      const bonus = this.buffSum(c, 'overtakeBonus');
      if (bonus > 0) { p = Math.min(this.impl.bonusMaxProb, p + bonus); skill = true; }
      if (this.buffHas(c, 'overtakeAlways')) { p = 1; skill = true; }
    }
    return { p, skill, delta };
  }
  rollPass(c, a, z) {
    const O = this.g.overtake, I = this.impl;
    const { p, skill } = this.passProb(c, a, z);
    if (c.isPlayer) { // 强行超车：下一次判定后消耗
      const i = c.buffs.findIndex((b) => b.effects.some((e) => e.consumeOnRoll));
      if (i >= 0) c.buffs.splice(i, 1);
    }
    const ok = this.rng.sim.float() < p;
    const gapU = c.gapAhead * this.vRef;
    if (ok) {
      // §3.3：passDurationSec 内完成（领先半车身以上后切回理想线），被超者 passedPenaltySec
      c.passTarget = a.idx; c.passT = O.passDurationSec;
      c.passBoost = (gapU + I.passClearanceSec * this.vRef) / O.passDurationSec;
      a.slowT = I.penaltySpreadSec; a.slowRate = (O.passedPenaltySec * this.vRef) / I.penaltySpreadSec;
      if (!c.pullSide) c.pullSide = a.lateral > 0 ? -1 : 1;
      c.stats.passes++; a.stats.passedBy++;
      if (c.isPlayer) {
        const m = this.build.mods;
        if (m.onPassPoints) { this.draw.points += m.onPassPoints; this.emit({ type: 'points', n: m.onPassPoints, why: '赤焰套装' }); }
        if (m.onPassNitro) this.addNitro(c, m.onPassNitro.sec, m.onPassNitro.mul, '赤焰氮气');
        const s9 = this.buffHas(c, 'onPassNitro');
        if (s9) this.addNitro(c, s9.value, s9.mul, '连环氮气');
        const newPos = this.positionAfterPass(c, a);
        const special = skill || p <= 0.35 || newPos <= 3;
        this.emit({ type: 'pass', by: c.idx, on: a.idx, p, zone: z.id, special, newPos });
        if (special) {
          const tb = c.buffs.find((b) => b.trailColor && b.effects.some((e) => e.key === 'overtakeAlways')) || c.buffs.find((b) => b.trailColor && b.effects.some((e) => e.key === 'speedMul'));
          const trailBuff = tb ? tb.trailColor : null;
          this.triggerCamera(newPos === 1 || this.buffHas(c, 'overtakeAlways') ? 'follow' : 'zoom', { reason: newPos === 1 ? '夺得 P1！' : p <= 0.35 ? '逆袭超车！' : '超车！', trail: trailBuff });
        }
      } else this.emit({ type: 'pass', by: c.idx, on: a.idx, p, zone: z.id, special: false, npc: true });
    } else {
      c.slowT = I.penaltySpreadSec; c.slowRate = (O.failPenaltySec * this.vRef) / I.penaltySpreadSec;
      c.zoneState[z.idx].closed = true;
      c.stats.fails++;
      this.emit({ type: 'passFail', by: c.idx, on: a.idx, p, zone: z.id });
    }
  }
  positionAfterPass(c, a) { return Math.min(c.pos, a.pos); }

  // 移动 + 计圈 + 进站 + 磨损
  move(dt) {
    const O = this.g.overtake, I = this.impl, L = this.L, tr = this.track, P = this.g.pit;
    const rampSec = this.impl.startRampSec || 2.0;
    const order = this.cars.slice().sort((x, y) => (y.dist - x.dist) || (x.idx - y.idx));
    const newDist = new Map();
    for (const c of order) {
      let v;
      const prevDist = c.dist;
      if (c.finished) {
        v = this.vRef * 0.6;
      } else if (c.inPit) {
        v = c.pitPhase === 'stop' ? 0 : c.pitSpeed;
        if (c.pitPhase === 'out' && c.pitProg + v * dt >= tr.pit.len) { // 出站让行
          const exitS = tr.pit.exit; const [w0, w1] = I.pitYieldWindowSec;
          for (const o of this.cars) {
            if (o === c || !this.onTrack(o)) continue;
            let d = wrap(o.dist, L) - exitS; if (d > L / 2) d -= L; if (d < -L / 2) d += L;
            const gs = d / this.vRef;
            if (gs > w0 && gs < w1) { v = 0; break; }
          }
        }
      } else {
        const si = tr.segAt(c.dist);
        v = (L / c.tLap) * c.segMul[si] * c.speedMulBuff;
        if (c.isPlayer) v *= this.build.mods.segSpeedMul[si];
        // 尾流 / 乱流
        let noDirty = false, slip = 1;
        if (c.isPlayer) {
          if (this.buffHas(c, 'noDirtyAir')) noDirty = true;
          const sb = this.buffHas(c, 'slipstream'), sm = this.build.mods.slipstream;
          for (const s of [sb && { gap: sb.gap, mul: sb.value, noDirtyAir: sb.noDirtyAir }, sm]) {
            if (s && c.gapAhead < s.gap) { slip = Math.max(slip, s.mul); if (s.noDirtyAir) noDirty = true; }
          }
        }
        // A 区尾流（§3.5）：主直道尾流段内正后方（横向重叠 > 0.5 车宽）且 ≤ slipstreamGapSec → ×slipstreamSpeedMul
        const za = tr.slipZone;
        if (za && c.ahead && c.gapAhead <= O.slipstreamGapSec && this.sameLine(c, c.ahead, 0.5) && inRange(c.dist, za.slip, za.from, L)) slip = Math.max(slip, O.slipstreamSpeedMul);
        v *= slip;
        // 乱流只在横向重叠 > 0.5 车宽时生效（正后方），并排不吃乱流
        if (si === SEG.corner && c.gapAhead < O.dirtyAirGapSec && !noDirty && this.sameLine(c, c.ahead, 0.5)) {
          const pen = (1 - O.dirtyAirCornerMul) * (c.isPlayer ? this.build.mods.dirtyAirMul : 1);
          v *= 1 - pen;
        }
        { const sr = Math.max(0, Math.min(1, (this.raceT - (c.startDelay || 0)) / rampSec)); v *= sr * sr * (3 - 2 * sr); } // 起步：反应延迟后起步加速
        if (c.slowT > 0) { v -= c.slowRate; c.slowT -= dt; }
        const passing = c.passT > 0 && c.ahead && c.ahead.idx === c.passTarget;
        if (c.passT > 0) { v += c.passBoost; c.passT -= dt; }
        // 跟车锁定：追到 0.25s 内又没赢下判定 → 速度不超过前车
        if (c.ahead && !passing && c.passTarget !== c.ahead.idx && !(c.isPlayer && this.startPassMode() === 'perfect' && this.launchCfg.startPass.ignoreFollowLock)) {
          // 同一条线（横向重叠）：followLockGapSec 内速度不超过前车；横向错开：可开到并排，但没赢判定不能领先（硬约束见下）
          // v1.3：followLockGapSec 0.06 s ≈ 14 单位 < 车长 30 → 锁定距离下限取车身硬间距（minGapSec·vRef）+ lockMarginU
          const lockSec = Math.max(O.followLockGapSec, I.minGapSec + (I.followLockMarginU || 0) / this.vRef);
          if (this.sameLine(c, c.ahead) && c.gapAhead < lockSec) v = Math.min(v, c.ahead.v);
        }
        if (c.passT <= 0) c.passTarget = -1;
        v = Math.max(0, v);
      }
      c.v = v;
      let nd = prevDist + v * dt;
      // 硬约束：不能穿过前车
      if (!c.inPit && !c.finished && c.ahead && c.passTarget !== c.ahead.idx && newDist.has(c.ahead.idx)) {
        const aNew = newDist.get(c.ahead.idx);
        const gapNow = fwd(wrap(nd, L), wrap(aNew, L), L);
        const minGap = this.sameLine(c, c.ahead) ? I.minGapSec * this.vRef : I.sideBySideNoseU;
        if (gapNow < minGap || gapNow > L - 200) {
          const back = (gapNow > L - 200 ? gapNow - L : gapNow) - minGap;
          nd += back; if (nd < prevDist) nd = prevDist; c.v = Math.max(0, (nd - prevDist) / dt);
        }
      }
      newDist.set(c.idx, nd);
      c._prev = prevDist;
    }
    // 应用 + 事件
    for (const c of this.cars) {
      const prev = c._prev, nd = newDist.get(c.idx), ds = nd - prev;
      c.dist = nd;
      // 横向
      if (c.pullT > 0) c.pullT -= dt;
      if (c.inPit || c.finished) {
        const lt = c.inPit ? tr.pitLateral(c.dist) : c.latTarget;
        const dl = lt - c.lateral, mx = 400 * dt; c.lateral += Math.max(-mx, Math.min(mx, dl)); c.latV = 0;
      } else { // 横向动力学：速度 ≤ maxLateralSpeed、加速度 ≤ maxLateralAccel（车宽/秒）
        const G = this.g.lateral, cw = tr.carWidth, vmax = G.maxLateralSpeed * cw, amax = G.maxLateralAccel * cw;
        const err = c.latTarget - c.lateral;
        const vStop = Math.sign(err) * Math.sqrt(2 * amax * Math.abs(err) * 0.8);
        const want = Math.max(-vmax, Math.min(vmax, Math.abs(vStop) < Math.abs(err) * 6 ? vStop : err * 6));
        const dv = Math.max(-amax * dt, Math.min(amax * dt, want - (c.latV || 0)));
        c.latV = (c.latV || 0) + dv; c.lateral += c.latV * dt;
        const hw = tr.widthAt(c.dist) / 2 - 0.5 * cw; if (Math.abs(c.lateral) > hw) { c.lateral = Math.sign(c.lateral) * hw; c.latV = 0; }
      }
      if (c.finished) continue;
      // 磨损（按行驶距离连续累加）
      if (ds > 0) {
        let wm = (c.isPlayer ? (this.fixed && this.fixed.TYR != null ? wearMulFromTYR(this.g.attributes, this.fixed.TYR) : wearMulFromTYR(this.g.attributes, c.st.TYR) * this.build.mods.wearMul * this.buffMul(c, 'wearMul')) : c.pers.wearMul);
        if (c.pushing) wm *= c.pers.pushWearMul;
        c.wear += (ds / L) * (1 / this.life(c.compound)) * wm;
      }
      if (c.isPlayer) this.tickBuffs(c, dt, Math.max(0, ds));
      // 维修区
      if (c.inPit) this.pitTick(c, ds, dt);
      else if (prev >= 0 || nd >= 0) {
        const ps = wrap(prev, L), toEntry = fwd(ps, tr.pit.entry, L);
        if (c.isPlayer && this.pit.state === 'booked' && fwd(wrap(nd, L), tr.pit.entry, L) < P.cancelLockDistance) { this.pit.state = 'locked'; this.emit({ type: 'pitLocked' }); }
        if (toEntry < ds && toEntry >= 0 && this.raceT > 3) this.atPitEntry(c);
      }
      // 过线
      const kPrev = Math.floor(prev / L), kNew = Math.floor(nd / L);
      if (kNew > kPrev && kNew >= 1) this.lineCross(c);
    }
  }
  atPitEntry(c) {
    if (c.isPlayer) {
      if (this.pit.state === 'locked' || this.pit.state === 'booked') {
        if (this.curLap(c) >= this.laps && this.g.pit.disableOnFinalLap) { this.pit.state = 'idle'; return; }
        this.enterPit(c);
        this.pit.state = 'choose'; this.pit.choiceT = this.g.pit.tireChoiceTimeoutSec; c.pitNext = null;
        this.emit({ type: 'pitEnter', player: true });
        if (this.buffHas(c, 'pitSaving')) this.triggerCamera('zoom', { reason: '闪电进站' });
      }
      return;
    }
    const d = this.aiPitDecision(c);
    if (d) { c.pitNext = d; this.enterPit(c); }
  }
  aiPitDecision(c) {
    const ai = this.g.ai, pers = c.pers;
    const remainingAfter = this.laps - (c.lapsDone + 1);
    if (remainingAfter <= 0) return null;
    if (remainingAfter <= ai.noPitLastLaps && c.wear < 1) return null;
    const hasPlan = c.stint < c.plan.length - 1;
    const planned = hasPlan && c.lapsOnTires + 1 >= c.plan[c.stint].n;
    const thr = c.wear >= pers.pitWearThreshold;
    let undercut = false;
    if (c.undercut) { c.undercut = false; undercut = pers.undercutChance && this.rng.ai.chance(pers.undercutChance) && c.lapsOnTires >= 2; }
    let go = planned || undercut || (thr && (hasPlan || c.extraStops < this.impl.aiMaxExtraStops || (c.wear >= 1 && c.extraStops < this.impl.aiMaxExtraStops + 1)));
    if (!go) return null;
    if (!hasPlan) c.extraStops++;
    let next;
    const order = ['S', 'M', 'H'];
    if (hasPlan) {
      c.stint++; next = c.plan[c.stint].c;
      // 计划胎若是最后一段且按该车磨损撑不到终点 → 换更硬的胎（实现取舍，避免 AI 被迫多停）
      const isLast = c.stint === c.plan.length - 1;
      if (isLast) while (next !== 'H' && this.life(next) * pers.pitWearThreshold / pers.wearMul < remainingAfter) next = order[order.indexOf(next) + 1];
    } else {
      // §7.3：剩余 ≤8 选软、≤13 选中、否则硬；撑不到终点则换更硬的胎
      next = remainingAfter <= 8 * this.scale ? 'S' : remainingAfter <= 13 * this.scale ? 'M' : 'H';
      while (next !== 'H' && this.life(next) * pers.pitWearThreshold / pers.wearMul < remainingAfter) next = order[order.indexOf(next) + 1];
    }
    return next;
  }
  enterPit(c) {
    const tr = this.track, P = this.g.pit;
    c._pitLap = true;
    c.inPit = true; c.pitPhase = 'lane'; c.pitProg = 0;
    let lane = P.laneTimeSec;
    if (c.isPlayer) {
      const sv = this.buffHas(c, 'pitSaving');
      if (sv) { lane -= sv.value; c.buffs = c.buffs.filter((b) => !b.untilPit); }
    }
    // 维修通道总时长 = 正常通过该段时间 + (laneTime − ...) ；停车另计 stationarySec ⇒ 总损失 ≈ 16 + 4 = 20s
    const tNormal = tr.pit.len / (this.L / c.tLap);
    c.pitSpeed = tr.pit.len / (tNormal + Math.max(1, lane));
    c.passT = 0; c.passTarget = -1; c.slowT = 0;
    // 赌徒：前车进站后的下一圈考虑跟进
    for (const o of this.cars) if (o.pers && o.pers.undercutChance && o.ahead === c) o.undercut = true;
    if (!c.isPlayer) this.emit({ type: 'aiPit', car: c.idx });
  }
  pitTick(c, ds, dt) {
    const tr = this.track, P = this.g.pit;
    c.pitProg += ds;
    if (c.pitPhase === 'lane' && c.pitProg >= tr.pit.boxDist + ((c.idx % tr.pit.garages) - 4) * tr.pit.garageSpacing) { // 停到自己车队的车库前
      c.pitPhase = 'stop'; c.pitTimer = P.stationarySec;
      const MG = P.miniGame;
      if (MG && MG.enabled) {
        if (c.isPlayer) { // 时机条：绿区中心随机（pit 子流），指针 sweepSec 走一趟；点击或走完前停车时间未定
          const center = this.rng.pit.range(MG.greenCenterRange[0], MG.greenCenterRange[1]);
          this.pitGame = { t: 0, center, sweeping: true, tapT: null, result: null, stopSec: null };
          c.pitTimer = Infinity;
          this.emit({ type: 'pitGameStart', center });
        } else { // AI：停车时间均匀随机，激进型取两次较小值（偏短）
          const [a, b] = MG.aiStationaryRangeSec; let d = this.rng.pit.range(a, b);
          if (c.type === 'aggressive') d = Math.min(d, this.rng.pit.range(a, b));
          c.pitTimer = d;
        }
      }
      if (c.isPlayer && this.pit.state === 'choose') { this.pit.state = 'inPit'; c.pitNext = c.pitNext || c.compound; }
      this.emit({ type: 'pitStop', car: c.idx, player: c.isPlayer });
    } else if (c.pitPhase === 'stop') {
      const G = c.isPlayer && this.pitGame;
      if (G && G.sweeping) {
        G.t += dt;
        if (G.t >= P.miniGame.sweepSec - 1e-9) this.resolvePitGame('miss', null); // 1.0 s 内没点 = 失手
      }
      c.pitTimer -= dt;
      if (c.pitTimer <= 0) {
        c.compound = c.pitNext || c.compound; c.wear = 0; c.lapStartWear = 0; c.lapsOnTires = 0; c.stops++;
        c.tiresUsed.push(c.compound);
        c.pitPhase = 'out';
        if (c.isPlayer && this.pitGame) this.pitGame.done = true;
        this.emit({ type: 'pitGo', car: c.idx, player: c.isPlayer, c: c.compound });
      }
    } else if (c.pitPhase === 'out' && c.pitProg >= tr.pit.len) {
      c.inPit = false; c.pitPhase = null;
      if (c.isPlayer) { this.pit.state = 'idle'; this.emit({ type: 'pitExit' }); }
    }
  }
  // ---------- 换胎时机小游戏（v1.3 §6.3.1 / D16）----------
  // 一次机会：金区 = 点击即出站；绿区 = 点击时刻 + hitExtraSec；绿区外 / 太早 / 没点 = 固定 missStationarySec（从停车起算）
  pitTap() {
    const G = this.pitGame, MG = this.g.pit.miniGame;
    if (!G || !G.sweeping) return false;
    const f = G.t / MG.sweepSec, d = Math.abs(f - G.center), eps = 1e-9;
    const res = d <= MG.goldWidth / 2 + eps ? 'perfect' : d <= MG.greenWidth / 2 + eps ? 'hit' : 'miss';
    this.resolvePitGame(res, G.t);
    return true;
  }
  resolvePitGame(res, tapT) {
    const G = this.pitGame, MG = this.g.pit.miniGame, p = this.player;
    G.sweeping = false; G.tapT = tapT; G.result = res;
    const total = res === 'perfect' && MG.goldLeaveOnTap ? G.t : res === 'hit' ? G.t + MG.hitExtraSec : MG.missStationarySec;
    G.stopSec = total;
    p.pitTimer = Math.max(0, total - G.t);
    this.pitGames.push({ result: res, stopSec: +total.toFixed(3), tap: tapT != null ? +(tapT / MG.sweepSec).toFixed(3) : null, center: +G.center.toFixed(3) });
    this.emit({ type: 'pitGame', result: res, stopSec: total, tap: tapT });
  }
  // 即将进站（§6.3 v1.3 试玩反馈）：已预约 / 锁定、未进通道、距入口 ≤ pitWarnSec 车程 → 返回剩余秒数（纯读取，不影响模拟）
  pitWarn() {
    const p = this.player, st = this.pit.state;
    if ((st !== 'booked' && st !== 'locked') || p.inPit || p.finished || this.phase !== 'race') return null;
    const W = this.impl.pitWarnSec ?? 1.5, L = this.L, tr = this.track, d = fwd(wrap(p.dist, L), tr.pit.entry, L);
    if (d > Math.max(p.v, this.vRef) * W * 2) return null;
    // 按赛段速度曲线积分到进站口的时间（弯道慢 / 直道快，避免用瞬时车速估算在出弯加速时偏早）；只用于 UI，不影响模拟
    const base = (L / p.tLap) * (p.speedMulBuff || 1), sm = this.build && this.build.mods.segSpeedMul, STEP = 5;
    let t = 0;
    for (let x = 0; x < d; x += STEP) { const si = tr.segAt(p.dist + x); const v = Math.max(1, base * p.segMul[si] * (sm ? sm[si] : 1)); t += Math.min(STEP, d - x) / v; if (t > W) return null; }
    return t;
  }
  // 技能手牌禁用：停在车位换胎期间（§6.3.1）
  skillsLocked() { const p = this.player, MG = this.g.pit.miniGame; return !!(MG && MG.enabled && p.inPit && p.pitPhase === 'stop'); }
  lineCross(c) {
    c.lapsDone++;
    const lt = this.raceT - c.lapStartT; c.lapStartT = this.raceT;
    c.lapTimes.push(lt);
    if (c.lapsDone > 1 || true) { if (c.bestLap == null || lt < c.bestLap) c.bestLap = lt; }
    if (c.isPlayer) { // 有效 Pace（§12.3 有效层）：由实际圈时反推，扣掉轮胎损失；含速度倍率、技能、车流，进站圈不计
      const A = this.g.attributes, T0 = this.g.race.baseLapTime, kr = A.kPaceRelative ?? A.kPace / T0;
      const tl = tireLoss(this.g.tires, c.compound, c.lapStartWear, this.build.mods.cliffMul);
      c._effPace = c._pitLap ? null : +(((1 - (lt - tl) / T0) / kr)).toFixed(1);
      c._pitLap = false;
    }
    c.lapStartWear = c.wear;
    c.lapsOnTires++;
    c.noise = this.sampleNoise(c);
    if (c.lapsDone >= this.laps || this.leaderFinished) {
      c.finished = true; c.finishT = this.raceT; this.finishOrder.push(c.idx);
      if (!this.leaderFinished) this.leaderFinished = true;
      if (c.isPlayer) { this.draw.offer = null; this.pit.state = 'idle'; this.emit({ type: 'finish', pos: this.finishOrder.length }); }
      return;
    }
    if (c.isPlayer) {
      const D = this.draw;
      const gain = this.lapRewardAt(c.lapsDone) + this.build.mods.pointsPerLapBonus;
      D.stats.lapPoints = (D.stats.lapPoints || 0) + gain;
      D.points += gain; D.onLapCross();
      this.emit({ type: 'lap', lap: c.lapsDone + 1, gain, lapTime: lt, final: c.lapsDone + 1 === this.laps });
      this.log.laps.push({ lap: c.lapsDone, pos: c.pos, lapTime: +lt.toFixed(3), pace: +c.pace.toFixed(2), effPace: c._effPace, gain, points: D.points, wear: +c.wear.toFixed(3) });
    }
  }
  updateOrder() {
    const fin = (c) => (c.finished ? this.finishOrder.indexOf(c.idx) : -1);
    const arr = this.cars.slice().sort((a, b) => {
      const fa = fin(a), fb = fin(b);
      if (fa >= 0 && fb >= 0) return fa - fb;
      if (fa >= 0) return -1; if (fb >= 0) return 1;
      return (b.dist - a.dist) || (a.idx - b.idx);
    });
    arr.forEach((c, i) => { c.pos = i + 1; });
    this.order = arr;
  }
  finishRace() {
    if (this.phase === 'done') return;
    this.phase = 'done';
    const p = this.player, win = this.order[0];
    const res = this.g.result;
    this.result = {
      seed: this.seed, laps: this.laps,
      pos: p.pos, outcome: p.pos <= res.winPos ? 'win' : p.pos <= res.podiumPos ? 'podium' : 'finish',
      points: res.pointsTable[p.pos - 1] || 0,
      totalTime: p.finishT, gapToWinner: p.finishT - win.finishT, lapsDown: win.lapsDone - p.lapsDone,
      fastestLap: p.bestLap, passes: p.stats.passes, passFails: p.stats.fails, passedBy: p.stats.passedBy,
      draws: this.draw.stats.draws, timeouts: this.draw.stats.timeouts, skips: this.draw.stats.skips,
      stops: p.stops, strategy: p.tiresUsed.join('→'), build: this.build.snapshot(),
      pitGames: this.pitGames,
      launch: { result: this.launch.result, reaction: this.launch.reaction != null ? +this.launch.reaction.toFixed(3) : null, greenAt: +this.greenAt.toFixed(3) },
      lapPoints: this.draw.stats.lapPoints || 0,
      order: this.order.map((c) => ({ name: c.name, idx: c.idx, type: c.type, time: c.finishT, laps: c.lapsDone, best: c.bestLap, stops: c.stops, tires: c.tiresUsed.join('→') })),
      championship: null, // 预留：多站锦标赛（站数、累计积分）
    };
    this.emit({ type: 'raceDone' });
  }
  // 结果哈希（确定性自检）
  hash() {
    let h = 0;
    for (const c of this.cars) { h = (h * 31 + Math.round(c.dist * 1000)) >>> 0; h = (h * 31 + Math.round((c.finishT || 0) * 1000)) >>> 0; }
    h = (h * 31 + this.draw.points) >>> 0;
    return h.toString(16);
  }
  exportLog() {
    return { seed: this.seed, laps: this.laps, simSpeed: this.simSpeed, startTire: this.player.tiresUsed[0], inputs: this.inputLog, laps_detail: this.log.laps, result: this.result, hash: this.hash() };
  }
}
