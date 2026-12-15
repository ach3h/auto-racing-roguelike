// v2.0 局外成长 · MetaCore（meta_spec §3–§11、§13.2；D25 / D27 / D28 / D29 / D31 / D37）
// 纯逻辑，无 DOM：浏览器（js/ui/meta.js）与无头工具（tools/meta_*.mjs）共用。所有数值读 config/meta.json。
// 时间：now() = 设备时间 + save.debugOffsetMs（调试跳天 / 跳周）；以后切服务器存档时由 serverTime 校正（serverSkewMs）
import { fnv1a, mulberry, pickWeighted, dateKey, weekKey, monthKey, clone } from './util.js';

export const SAVE_VERSION = 2;
export const STAT_KEYS = ['LCH', 'ATK', 'DEF', 'TYR', 'PAC'];
export const STAT_CN = { LCH: '起步', ATK: '超车', DEF: '防守', TYR: '护胎', PAC: '圈速' };

export function newSave(M, nowMs, uid) {
  return {
    v: SAVE_VERSION, uid: uid || 'g_' + (nowMs >>> 0).toString(36) + Math.floor(Math.random() * 1e6).toString(36), createdAt: Math.floor(nowMs / 1000),
    serverSkewMs: 0, debugOffsetMs: 0,
    wallet: { cash: M.economy.startCash || 0, scoutTickets: 0, breakthroughTickets: 0, trophies: 0 },
    team: { seats: M.seats.initial, active: M.drivers.starterId, roster: [rosterEntry(M.drivers.starterId)], skillSlots: { [M.drivers.starterId]: [null, null] }, paints: [], paintEquipped: null, repairLv: 0 },
    skills: {},
    scout: { candidates: [null, null, null], locked: null, totalRefreshes: 0 },
    daily: { dateKey: null, attempts: [], env: null, prep: null, pending: null },
    league: { tier: 'L4', seasonKey: null, protectSeasons: 0, days: [], groupId: null, stars: 0, legend: null, lifetimeStars: 0, seasons: 0, monthKey: null, history: [] },
    flags: { tutorialMeta: false }, log: [],
  };
}
function rosterEntry(id) { return { id, lv: 1, xp: 0, bt: 0, train: { pts: [0, 0, 0, 0, 0], weekKey: null, weekCount: 0 }, revealed: false }; }
// 存档迁移：只增字段（§13.2）。v1 = 无此存档；未知更高版本原样返回（不降级）
export function migrateSave(M, s, nowMs) {
  if (!s || typeof s !== 'object') return newSave(M, nowMs);
  const base = newSave(M, nowMs, s.uid);
  const fill = (dst, src) => { for (const k in src) { if (dst[k] === undefined) dst[k] = clone(src[k]); else if (src[k] && typeof src[k] === 'object' && !Array.isArray(src[k]) && dst[k] && typeof dst[k] === 'object') fill(dst[k], src[k]); } };
  // V20C-11：老存档 / 新存档判定 = 有没有已存在的存档对象。有 → 走这里，team.roster / active 原样保留（老玩家仍是 DR000 开局），
  // 只补缺的字段；skillSlots 是按车手 id 的字典，不能把新开局车手（starterId）的空槽补进老存档。没有存档 → newSave() 用 starterId（DR007）
  const hadSlots = !!(s.team && s.team.skillSlots), st = M.drivers.starterId, hadSt = hadSlots && s.team.skillSlots[st] !== undefined;
  fill(s, base);
  if (hadSlots && !hadSt && !(s.team.roster || []).some((r) => r.id === st)) delete s.team.skillSlots[st];
  if ((s.v || 1) < SAVE_VERSION) s.v = SAVE_VERSION;
  return s;
}

export class MetaCore {
  constructor({ meta, drivers, game, cards, save, now }) {
    this.M = meta; this.D = drivers; this.G = game; this.cards = cards;
    this.byId = { [drivers.starter.id]: drivers.starter }; for (const d of drivers.drivers) this.byId[d.id] = d;
    this.clock = now || (() => Date.now());
    this.s = migrateSave(meta, save, this.clock());
    this.tz = meta.timezoneOffsetMin ?? 480;
  }
  now() { return this.clock() + (this.s.debugOffsetMs || 0) + (this.s.serverSkewMs || 0); }
  today() { return dateKey(this.now(), this.tz); }
  week() { return weekKey(this.now(), this.tz); }
  log(t) { this.s.log.unshift({ ts: Math.floor(this.now() / 1000), t }); this.s.log.length = Math.min(this.s.log.length, 50); }
  ok(x = {}) { return { ok: true, ...x }; }
  err(e) { return { ok: false, err: e }; }
  pay(n) { if (this.s.wallet.cash < n) return false; this.s.wallet.cash -= n; return true; }

  // ---------- 车手 ----------
  def(id) { return this.byId[id]; }
  entry(id) { return this.s.team.roster.find((r) => r.id === id); }
  active() { return this.entry(this.s.team.active); }
  levelCap(r) { const d = this.def(r.id); const B = this.M.breakthrough; return Math.min(this.M.drivers.globalLevelCap, d.levelCap + (B.mode === 'levelCap' ? r.bt * B.levelCapStep : 0)); }
  trainCap(r) { const B = this.M.breakthrough; return this.M.train.lifetimeCap + (B.mode === 'trainCeiling' ? r.bt * (B.trainCapStep || 10) : 0); }
  stats(r) { const d = this.def(r.id), mx = this.M.economy.statMax; return d.init.map((v, i) => Math.min(mx, v + d.perLevel[i] * (r.lv - 1) + r.train.pts[i])); }
  fScore(r) { return Math.min(1, this.stats(r).reduce((a, b) => a + b, 0) / 500 * this.M.economy.statLoss); }
  xpNeed(lv) { const X = this.M.economy.xpNeed; return Math.round(X.a + X.b * Math.pow(lv, X.p)); }
  levelFee(lv) { return this.M.economy.levelFeePerLv * lv; }
  revealed(r) { return r.revealed || r.lv >= this.M.drivers.revealLevel; }
  slotsOpen(r) { return this.M.drivers.skillSlotLevels.filter((l) => r.lv >= l).length; }
  canLevelUp(r) { if (r.lv >= this.levelCap(r)) return 'cap'; if (r.xp < this.xpNeed(r.lv)) return 'xp'; if (this.s.wallet.cash < this.levelFee(r.lv)) return 'cash'; return null; }
  levelUp(id) {
    const r = this.entry(id); if (!r) return this.err('无此车手'); const why = this.canLevelUp(r);
    if (why) return this.err({ cap: '已到等级上限（可用突破券）', xp: '经验不足', cash: '奖金不足' }[why]);
    this.pay(this.levelFee(r.lv)); r.xp -= this.xpNeed(r.lv); r.lv++;
    if (r.lv >= this.M.drivers.revealLevel && !r.revealed) { r.revealed = true; this.log(`${id} 成长评级揭晓：${this.def(id).growth}`); }
    return this.ok({ lv: r.lv });
  }
  trainEffect(r) { const T = this.M.train, n = r.train.weekKey === this.week() ? r.train.weekCount : 0; return n < T.fullPerWeek ? 1 : n < T.halfUntil ? T.halfMul : T.lowMul; }
  trainUsed(r) { return r.train.pts.reduce((a, b) => a + b, 0); }
  train(id, stat) {
    const r = this.entry(id), T = this.M.train, i = typeof stat === 'number' ? stat : STAT_KEYS.indexOf(stat);
    if (!r || i < 0) return this.err('参数错误');
    const left = this.trainCap(r) - this.trainUsed(r); if (left <= 1e-9) return this.err('训练点已达终身上限');
    if (!this.pay(T.price)) return this.err('奖金不足');
    const eff = Math.min(left, this.trainEffect(r));
    if (r.train.weekKey !== this.week()) { r.train.weekKey = this.week(); r.train.weekCount = 0; }
    r.train.weekCount++; r.train.pts[i] = Math.round((r.train.pts[i] + eff) * 1000) / 1000;
    return this.ok({ eff });
  }
  useBreakthrough(id) {
    const r = this.entry(id); if (!r) return this.err('无此车手');
    if (this.s.wallet.breakthroughTickets < 1) return this.err('没有突破券');
    if (this.M.breakthrough.mode === 'levelCap' && this.levelCap(r) >= this.M.drivers.globalLevelCap) return this.err('已是最高上限 Lv50');
    this.s.wallet.breakthroughTickets--; r.bt++; return this.ok({ cap: this.levelCap(r) });
  }
  setActive(id) { if (this.s.daily.pending) return this.err('比赛进行中不能换人'); if (!this.entry(id)) return this.err('无此车手'); this.s.team.active = id; if (!this.s.team.skillSlots[id]) this.s.team.skillSlots[id] = [null, null]; return this.ok(); }
  release(id) { if (id === this.s.team.active) return this.err('出战车手不能放弃'); const i = this.s.team.roster.findIndex((r) => r.id === id); if (i < 0) return this.err('无此车手'); this.s.team.roster.splice(i, 1); delete this.s.team.skillSlots[id]; return this.ok(); }

  // ---------- 技能（账号库存，2 槽）----------
  skill(id) { return this.M.skills.list.find((k) => k.id === id); }
  skillUpCost(id) { const k = this.skill(id), own = this.s.skills[id]; if (!own) return k.price; if (own.lv >= this.M.skills.maxLv) return null; return Math.round(k.price * this.M.skills.upgradeMul[own.lv - 1]); }
  buySkill(id) { const k = this.skill(id); if (!k) return this.err('无此技能'); const own = this.s.skills[id], c = this.skillUpCost(id); if (c == null) return this.err('已满级'); if (!this.pay(c)) return this.err('奖金不足'); if (own) own.lv++; else this.s.skills[id] = { lv: 1 }; return this.ok({ lv: this.s.skills[id].lv }); }
  equip(driverId, slot, skillId) {
    if (this.s.daily.pending) return this.err('比赛进行中不能换技能');
    const r = this.entry(driverId); if (!r) return this.err('无此车手');
    if (slot >= this.slotsOpen(r)) return this.err(`技能槽 ${slot + 1} 需 Lv${this.M.drivers.skillSlotLevels[slot]}`);
    if (skillId && !this.s.skills[skillId]) return this.err('未拥有该技能');
    const sl = this.s.team.skillSlots[driverId] || (this.s.team.skillSlots[driverId] = [null, null]);
    if (skillId) { const j = sl.indexOf(skillId); if (j >= 0) sl[j] = null; }
    sl[slot] = skillId || null; return this.ok();
  }
  equipped(driverId = this.s.team.active) { const r = this.entry(driverId); const sl = this.s.team.skillSlots[driverId] || []; return sl.slice(0, r ? this.slotsOpen(r) : 0).filter(Boolean).map((id) => ({ id, lv: (this.s.skills[id] || { lv: 1 }).lv })); }

  // ---------- 星探（§8）----------
  scoutPool() { const own = new Set(this.s.team.roster.map((r) => r.id)); const c = this.s.scout; for (const x of c.candidates) if (x) own.add(x.id); if (c.locked) own.add(c.locked.id); return this.D.drivers.filter((d) => !own.has(d.id)); }
  // §8.1 / V20C-02 / 05：当前联赛的挖掘概率表；传奇榜（L.legend）用 legend 键（默认同 L1）
  scoutTableKey() { const L = this.s.league, T = this.M.scout.gradeProbByLeague; return L.legend && T.legend ? 'legend' : T[L.tier] ? L.tier : 'L4'; }
  scoutProbs() { return this.M.scout.gradeProbByLeague[this.scoutTableKey()]; }
  // 星探页提示（V20C-10 / §14.3）：本联赛最高出几级、下一个解锁品级在哪个联赛
  scoutHint() {
    const T = this.M.scout.gradeProbByLeague, order = ['D', 'C', 'B', 'A'], tiers = ['L4', 'L3', 'L2', 'L1'];
    const top = (p) => { let g = 'D'; for (const k of order) if ((p[k] || 0) > 0) g = k; return g; };
    const cur = top(this.scoutProbs()), ci = order.indexOf(cur);
    let next = null; const ti = tiers.indexOf(this.s.league.tier);
    for (let i = ti + 1; i < tiers.length && !next; i++) { const g = top(T[tiers[i]] || {}); if (order.indexOf(g) > ci) next = { tier: tiers[i], grade: g }; }
    return { top: cur, next };
  }
  expireCandidates() { const t = Math.floor(this.now() / 1000); this.s.scout.candidates = this.s.scout.candidates.map((x) => (x && x.expiresAt > t ? x : null)); }
  scout({ ticket = false, force = null } = {}) {
    const S = this.M.scout;
    if (ticket) { if (this.s.wallet.scoutTickets < 1) return this.err('没有星探券'); this.s.wallet.scoutTickets--; } else if (!this.pay(S.price)) return this.err('奖金不足');
    this.expireCandidates();
    const sc = this.s.scout, lockSlot = sc.locked ? sc.locked.slot : -1;
    const rnd = mulberry(fnv1a(`${this.s.uid}|scout|${sc.totalRefreshes}`)); sc.totalRefreshes++;
    const probs = this.scoutProbs(), order = ['A', 'B', 'C', 'D']; // §8.1.1-1：按挖掘那一刻所在联赛取表（星探券同）
    const exp = Math.floor(this.now() / 1000) + S.expireHours * 3600;
    for (let i = 0; i < S.candidates; i++) {
      if (i === lockSlot) { sc.candidates[i] = null; continue; }
      sc.candidates[i] = null;
      let g = force && force[i] ? force[i] : pickWeighted(rnd, probs), pool = [];
      if (/^DR\d+$/.test(g)) { const d = this.scoutPool().find((q) => q.id === g); if (d) { sc.candidates[i] = { slot: i, id: d.id, expiresAt: exp }; continue; } g = this.def(g)?.grade || 'D'; }
      for (let gi = order.indexOf(g); gi < order.length && !pool.length; gi++) pool = this.scoutPool().filter((d) => d.grade === order[gi]); // X-03 抽光降一档：只往下（A→B→C→D），永不往上补（§8.1.1-3 / V20C-06）
      if (!pool.length) continue;
      const d = pool[Math.floor(rnd() * pool.length)]; sc.candidates[i] = { slot: i, id: d.id, expiresAt: exp };
    }
    return this.ok({ candidates: sc.candidates });
  }
  lock(slot) { const sc = this.s.scout; if (sc.locked) return this.err('已锁定 1 名，先解锁'); const c = sc.candidates[slot]; if (!c) return this.err('空位'); sc.locked = { slot, id: c.id, lockedAt: Math.floor(this.now() / 1000) }; sc.candidates[slot] = null; return this.ok(); }
  unlock(discard = false) { const sc = this.s.scout; if (!sc.locked) return this.err('没有锁定'); const L = sc.locked; sc.locked = null; if (!discard) sc.candidates[L.slot] = { slot: L.slot, id: L.id, expiresAt: Math.floor(this.now() / 1000) + this.M.scout.expireHours * 3600 }; return this.ok(); }
  discard(slot) { const sc = this.s.scout; if (sc.locked && sc.locked.slot === slot) return this.unlock(true); sc.candidates[slot] = null; return this.ok(); }
  candidateAt(slot) { const sc = this.s.scout; if (sc.locked && sc.locked.slot === slot) return { ...sc.locked, locked: true }; return sc.candidates[slot]; }
  sign(slot) {
    this.expireCandidates(); const c = this.candidateAt(slot); if (!c) return this.err('候选人已过期');
    if (this.s.team.roster.length >= this.s.team.seats) return this.err('席位已满（扩建或放弃车手）');
    const fee = this.M.scout.signFee[this.def(c.id).grade]; if (!this.pay(fee)) return this.err('奖金不足');
    if (c.locked) this.s.scout.locked = null; else this.s.scout.candidates[slot] = null;
    this.s.team.roster.push(rosterEntry(c.id)); this.s.team.skillSlots[c.id] = [null, null]; this.log(`签约 ${c.id}（${this.def(c.id).grade} 品）`);
    return this.ok({ id: c.id });
  }
  seatPrice() { const n = this.s.team.seats - this.M.seats.initial; return this.s.team.seats >= this.M.seats.max ? null : this.M.seats.expandPrice[n]; }
  expandSeat() { const p = this.seatPrice(); if (p == null) return this.err('席位已达上限'); if (!this.pay(p)) return this.err('奖金不足'); this.s.team.seats++; return this.ok(); }

  // ---------- 可选项：维修团队 / 赛前准备（§10.2 / §10.3）----------
  repairPrice() { const R = this.M.repair, l = this.s.team.repairLv; return l >= R.maxLv ? null : R.price[l]; }
  upgradeRepair() {
    if (!this.M.optional.repair) return this.err('未开启');
    const p = this.repairPrice(); if (p == null) return this.err('已满级');
    if (!this.s.team.roster.some((r) => r.lv >= this.M.repair.minDriverLv)) return this.err(`需有车手达到 Lv${this.M.repair.minDriverLv}`);
    if (!this.pay(p)) return this.err('奖金不足'); this.s.team.repairLv++; return this.ok();
  }
  prepAllowed(n = this.nextAttemptNo()) { const A = this.M.prep.allowedAttempts; return !!this.M.optional.prep && (A.includes(n) || (A.includes(3) && n >= 3)); } // [3] = 第 3 场起（练习场）
  setPrep(item) { if (item && !this.prepAllowed()) return this.err('本场不可用赛前准备'); if (item && !this.M.prep.items[item]) return this.err('无此道具'); this.rollDay(); this.s.daily.prep = item || null; return this.ok(); }

  // ---------- 每日挑战（§3）----------
  rollDay() {
    const dk = this.today(), d = this.s.daily;
    this.settleIfNeeded();
    if (d.dateKey !== dk) { d.dateKey = dk; d.attempts = []; d.prep = null; d.pending = null; d.env = this.envFor(dk, this.s.league.tier); }
    return d;
  }
  tomorrowEnv() { return this.envFor(dateKey(this.now() + 864e5, this.tz), this.s.league.tier); } // 首页「明日预告」（只读，不改存档）
  dailySeed(dk = this.today()) { return fnv1a(`${this.M.daily.seedSalt}|${dk}`) % 2147483647; }
  theme(wk = this.week()) {
    const L = this.M.league; if (!L.themesEnabled) return L.themes[0];
    if (this.s.debugTheme) return L.themes.find((t) => t.id === this.s.debugTheme) || L.themes[0];
    const w = {}; for (const t of L.themes) w[t.id] = t.weight; const id = pickWeighted(mulberry(fnv1a('theme|' + wk)), w); return L.themes.find((t) => t.id === id);
  }
  // v2.0e 多赛道（§20.7）：周轮换（全服同一周同一条）；weekIdx = 1970-01-05（周一）起的周序号（本地时区）
  weekIdx(ms = this.now()) { const d = new Date(ms + this.tz * 60000); return Math.floor((Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 864e5) - 4) / 7); }
  // 本周赛道 id；null = 晨星（多赛道关闭 / 新账号首周 TRK-04 / 调试指定晨星）
  trackFor(ms = this.now()) {
    const T = this.M.tracks; if (!T || T.enabled === false || this.M.league.trackRotation === 'lite') return null;
    if (this.s.debugTrack !== undefined && this.s.debugTrack !== null) return this.s.debugTrack === 'morningstar' ? null : (T.defs[this.s.debugTrack] ? this.s.debugTrack : null);
    if (T.firstWeekMorningstar !== false && this.s.createdAt && this.weekIdx(ms) === this.weekIdx(this.s.createdAt * 1000)) return null;
    const o = T.rotation.order; return o[((this.weekIdx(ms) + (T.rotation.offset || 0) + (this.s.debugTrackShift || 0)) % o.length + o.length) % o.length];
  }
  trackDef(id) { return (id && this.M.tracks && this.M.tracks.enabled !== false && this.M.league.trackRotation !== 'lite' && this.M.tracks.defs[id]) || null; }
  envFor(dk, tier) {
    const TD = this.trackDef(this.trackFor(Date.parse(dk + 'T12:00:00Z') - this.tz * 60000)), E = this.G.environment, rnd = mulberry(fnv1a(`env|${dk}|${tier}`)), tbl = (TD && TD.env && TD.env[tier]) || E.leagueTable[tier] || E.leagueTable.L1, th = this.theme(weekKey(Date.parse(dk + 'T12:00:00Z'), this.tz));
    let weather = pickWeighted(rnd, tbl.weather), temp = pickWeighted(rnd, tbl.temperature);
    if (th.weather) weather = th.weather; if (th.temp) temp = th.temp;
    if (this.s.debugEnv) { weather = this.s.debugEnv.weather || weather; temp = this.s.debugEnv.temp || temp; }
    const rg = E.temperatureTable[temp].rangeC, tempC = Math.round(rg[0] + rnd() * (rg[1] - rg[0]));
    const WC = E.weatherChange; let change = null;
    if (WC.enabled && weather !== 'rain' && rnd() < (WC.chanceByLeague[tier] || 0)) change = { toWeather: 'rain', atLap: WC.atLapRange[0] + Math.floor(rnd() * (WC.atLapRange[1] - WC.atLapRange[0] + 1)), warnLaps: WC.warnLaps };
    return { weather, temp, tempC, change, theme: th.id };
  }
  // 今日比赛圈数（null = 标准 game.race.laps）：主题周圈数 / L1 圈数轮换；有赛道时按赛道基准圈数等比（§20.7，最少 8 圈）
  raceLaps(tier = this.s.league.tier, th = this.theme(), trk = this.trackFor()) {
    const lapsRot = (tier === 'L1' && (this.M.league.trackRotation === 'lite' || this.M.league.trackRotation === 'full')) ? this.M.league.rotationLaps[fnv1a(this.week()) % this.M.league.rotationLaps.length] : null;
    const TD = this.trackDef(trk); let laps = th.laps || lapsRot || null;
    if (TD) laps = Math.max(8, Math.round(TD.laps * (laps ? laps / this.G.race.laps : 1)));
    return laps;
  }
  nextAttemptNo() { return this.rollDay().attempts.length + 1; }
  attemptInfo(n = this.nextAttemptNo()) {
    const D = this.M.daily; let xpMul = 0; for (const [k, m] of D.xpMulByAttempt) if (n >= k) xpMul = m;
    return { n, needAd: D.adAttempts.includes(n), prize: D.prizeAttempts.includes(n), league: D.leagueAttempts.includes(n), xpMul };
  }
  // 开始一次挑战：扣次数（中途退出也算一次）；返回 attemptToken（本地版 = 快照，不签名；server 版由服务器签名）
  startAttempt({ adToken = null } = {}) {
    const d = this.rollDay(); if (d.pending) return this.err('上一场还没结束');
    const info = this.attemptInfo(); if (info.needAd && !adToken) return this.err('需要先看广告');
    const prep = d.prep && this.prepAllowed(info.n) ? d.prep : null;
    if (prep && !this.pay(this.M.prep.items[prep].price)) return this.err('奖金不足以购买赛前准备');
    const r = this.active(), tier = this.s.league.tier, th = this.theme();
    const trk = this.trackFor(), laps = this.raceLaps(tier, th, trk);
    const token = { track: trk, id: `${d.dateKey}#${info.n}`, dateKey: d.dateKey, n: info.n, seed: this.dailySeed(d.dateKey), tier, env: clone(d.env), theme: th.id, laps,
      driver: { id: r.id, lv: r.lv, stats: this.stats(r), envTrait: this.def(r.id).envTrait }, skills: this.equipped(), repairLv: this.M.optional.repair ? this.s.team.repairLv : 0, prep, adToken, issuedAt: Math.floor(this.now() / 1000) };
    d.attempts.push({ n: info.n, pos: null, ts: token.issuedAt, adToken, valid: false, prep });
    d.pending = token; d.prep = null;
    return this.ok({ token });
  }
  abandonAttempt() { const d = this.s.daily; if (!d.pending) return this.err('没有进行中的比赛'); d.pending = null; return this.ok(); }
  // 提交成绩：result = { pos, order: [名字…10]（玩家为 '你'）, inputLog? }
  submitAttempt(result) {
    const d = this.s.daily, tk = d.pending; if (!tk) return this.err('没有进行中的比赛');
    d.pending = null;
    const a = d.attempts.find((x) => x.n === tk.n); if (a) { a.pos = result.pos; a.valid = true; }
    const info = this.attemptInfo(tk.n), th = this.M.league.themes.find((t) => t.id === tk.theme) || {};
    const cashMul = this.M.league.cashMul[tk.tier] || 1, E = this.M.economy;
    const prize = info.prize ? Math.round(E.prizeTable[result.pos - 1] * cashMul) : 0;
    const r = this.entry(tk.driver.id);
    let xp = Math.round((E.xpBase - E.xpStep * (result.pos - 1)) * info.xpMul * (th.xpMul || 1));
    if (!r || r.lv >= this.levelCap(r)) xp = 0;
    this.s.wallet.cash += prize; if (r) r.xp += xp;
    let pts = null;
    if (info.league && tk.dateKey === this.today() && (!tk.seasonKey || true)) {
      const L = this.s.league; const wk = weekKey(Date.parse(tk.dateKey + 'T12:00:00Z'), this.tz);
      if (!L.seasonKey) L.seasonKey = wk;
      if (L.seasonKey === wk) {
        pts = this.M.league.f1Points[result.pos - 1];
        let day = L.days.find((x) => x.dateKey === tk.dateKey);
        if (!day || result.pos < day.pos) { if (!day) { day = { dateKey: tk.dateKey }; L.days.push(day); } Object.assign(day, { pos: result.pos, points: pts, order: result.order }); }
      }
    }
    return this.ok({ prize, xp, leaguePoints: pts, info, xpCapped: !!r && r.lv >= this.levelCap(r) });
  }

  // ---------- 联赛（§9）----------
  standings(L = this.s.league) {
    const P = this.M.league.f1Points, best = this.M.league.countBestDays;
    const rows = [{ kind: 'human', id: 'me', name: '我的车队', driverRef: this.s.team.active, days: [] }, ...this.M.league.teams.map((t) => ({ kind: 'ai', id: t.id, name: t.name, driverRef: t.driver, color: t.color, days: [] }))];
    const days = L.days.slice().sort((a, b) => a.dateKey.localeCompare(b.dateKey));
    for (const d of days) for (const row of rows) {
      const pos = row.kind === 'human' ? d.pos : (d.order ? d.order.indexOf(row.driverRef) + 1 : 0);
      row.days.push({ dateKey: d.dateKey, pos, points: pos > 0 ? P[pos - 1] : 0 });
    }
    for (const row of rows) { const s = row.days.map((x) => x.points).sort((a, b) => b - a); const keep = s.slice(0, best); row.points = keep.reduce((a, b) => a + b, 0); const cut = s.length > best ? s[best - 1] : -1; let dropN = Math.max(0, s.length - best); for (let i = row.days.length - 1; i >= 0 && dropN > 0; i--) if (row.days[i].points <= cut) { row.days[i].dropped = true; dropN--; } }
    return rows.slice().sort((a, b) => b.points - a.points || (a.kind === 'human' ? -1 : 1));
  }
  // 周星级（§9.6 / ACE-06）：周积分达到 lines[i] 即得 i+1 星（0–5）；L1 以下不评星
  weekStars(pts) { return this.M.league.stars.lines.filter((t) => pts >= t).length; }
  // 本周当前（进行中）的星数：L1 / 传奇榜按当前最好 5 天积分；其余联赛返回 null（不评星）
  weekStarsNow() { const L = this.s.league; if (L.tier !== 'L1') return null; const me = this.standings().find((r) => r.kind === 'human'); return me ? this.weekStars(me.points) : 0; }
  settleIfNeeded() {
    const L = this.s.league, wk = this.week();
    const mk = monthKey(this.now(), this.tz);
    if (!L.monthKey) L.monthKey = mk;
    if (!L.seasonKey) { L.seasonKey = wk; return null; }
    let out = null;
    if (L.seasonKey !== wk) out = this.settleSeason(wk);
    if (L.monthKey !== mk) { // §9.6 每月软重置：所有人月初星数减半（模拟口径 = econ_ace.py 每 4 个 L1 周减半）；在榜者减半后 < legendKeepAt 掉榜
      L.monthKey = mk; const ST = this.M.league.stars;
      if (ST.monthlySoftReset && L.stars > 0) { L.stars = Math.floor(L.stars / 2); if (L.legend) { if (L.stars < ST.legendKeepAt) L.legend = null; else L.legend.stars = L.stars; } }
    }
    return out;
  }
  settleSeason(nextWeek) {
    const L = this.s.league, C = this.M.league, R = C.rewards, W = this.s.wallet, tiers = C.tiers;
    const rows = this.standings(), me = rows.find((r) => r.kind === 'human'), pts = me.points, rank = rows.indexOf(me) + 1;
    const from = L.tier, ti = tiers.indexOf(from); let to = from, moved = 0;
    const rw = { cash: Math.round(C.seasonCashPerPoint * pts * (C.cashMul[from] || 1)), scout: 0, bt: 0, trophy: 0, stars: 0 };
    if (C.rankMode === 'points') {
      if (pts >= C.upLine && ti < tiers.length - 1) { to = tiers[ti + 1]; moved = 1; }
      else if (pts < C.downLine && ti > 0 && L.protectSeasons <= 0) { to = tiers[ti - 1]; moved = -1; }
    } else { if (rank <= 3 && ti < tiers.length - 1) { to = tiers[ti + 1]; moved = 1; } else if (rank >= rows.length - 1 && ti > 0 && L.protectSeasons <= 0) { to = tiers[ti - 1]; moved = -1; } }
    if (pts >= R.scoutAt) rw.scout++; if (pts >= R.scoutAtUp) rw.scout++;
    if (moved > 0) { rw.scout += R.promoteScout; rw.bt += R.promoteBreakthrough; }
    L.seasons = (L.seasons || 0) + 1; if (L.seasons % R.everySeasonsBreakthrough === 0) rw.bt++;
    if (from === 'L1' && pts >= R.l1BreakthroughAt) rw.bt++;
    if (rank === 1 && L.days.length) rw.trophy++;
    if (from === 'L1') { // §9.6：每周按周积分评 0–5 星（只有 L1 / 传奇榜评）；累计 ≥ legendAt 进榜；5 星周送星探券
      rw.stars = this.weekStars(pts); L.stars += rw.stars; L.lifetimeStars += rw.stars;
      if (rw.stars >= C.stars.lines.length && C.stars.fiveStarScout) rw.scout += C.stars.fiveStarScout;
      if (L.legend) L.legend.stars = L.stars; else if (L.stars >= C.stars.legendAt) L.legend = { stars: L.stars, since: nextWeek };
    }
    W.cash += rw.cash; W.scoutTickets += rw.scout; W.breakthroughTickets += rw.bt; W.trophies += rw.trophy;
    if (moved > 0) L.protectSeasons = C.protectSeasons; else if (L.protectSeasons > 0) L.protectSeasons--;
    const rec = { seasonKey: L.seasonKey, tier: from, to, moved, points: pts, rank, rewards: rw, days: L.days.length };
    L.history.unshift(rec); L.history.length = Math.min(L.history.length, 20);
    L.tier = to; L.seasonKey = nextWeek; L.days = []; L.groupId = `g_${to}_${nextWeek.replace('-', '')}_local`;
    this.s.pendingSettle = rec;
    if (this.s.daily.dateKey) this.s.daily.env = this.envFor(this.s.daily.dateKey, to);
    this.log(`赛季结算 ${rec.seasonKey}：${pts} 分，${moved > 0 ? '升级' : moved < 0 ? '降级' : '留级'} → ${to}`);
    return rec;
  }
  // 调试：时钟偏移（跳天 / 跳周）
  debugAdvance(ms) { this.s.debugOffsetMs = (this.s.debugOffsetMs || 0) + ms; this.rollDay(); }
}
