// v2.0 局外成长 · 比赛接入（meta_spec §7 / §6 / §11.3；D26 / D29 / D37）
// 引擎代码不改：① buildRaceConfig 克隆 game 配置并按联赛 / 环境 / 主题 / 维修团队改数值；② install 在 Race 实例上打补丁
// （玩家 stats 加成、被动技能事件钩子、雨天失误、冷天升温、中途变天、赛前准备）。standardCar / token == null → 原配置原样返回，
// 不安装任何钩子 ⇒ 与 v1.4 逐位一致（联机 / 自由赛 / 教程一律标准车，§12）。
import { fnv1a, mulberry, clone } from './util.js';
import { tireLoss } from '../core/tires.js';

// 王牌强度系数（§6.5 ACE-03）：AX = min + (max − min) × (Lv − 1) / (lvMax − 1)，Lv1 = 0.8、Lv50 = 1.0；超出范围夹紧
export function aceFactor(M, lv) { const S = M.aceScale; return S.min + (S.max - S.min) * Math.max(0, Math.min(1, (lv - 1) / (S.lvMax - 1))); }

export function driverBonus(M, G, tk) {
  const C = M.cap, E = G.environment, loss = M.economy.statLoss, st = tk.driver.stats.map((v) => Math.min(100, v) / 100 * loss);
  const env = tk.env || {}, skills = Object.fromEntries((tk.skills || []).map((k) => [k.id, k.lv]));
  const sv = (id) => M.skills.list.find((k) => k.id === id).v.lv[skills[id] - 1];
  const extreme = env.temp === 'hot' || env.temp === 'cold';
  const hater = (env.temp === 'hot' && tk.driver.envTrait === 'heatHater') || (env.temp === 'cold' && tk.driver.envTrait === 'coldHater');
  const penal = extreme ? (hater ? E.driverMul.hater : E.driverMul.extremeNoSkill) : 1;
  let tMul = penal;
  if (env.temp === 'hot' && skills.ES02) tMul = 1 + sv('ES02');
  if (env.temp === 'cold' && skills.ES03) tMul = 1 + sv('ES03');
  const wMul = env.weather === 'rain' && skills.ES01 ? 1 + sv('ES01') : 1;
  let mul = tMul * wMul;
  if (skills.ES04 && (extreme || env.weather === 'rain' || env.weather === 'overcast')) mul = Math.max(mul, penal * (1 + sv('ES04'))); // 全天候：不与 ES01–03 叠加，取较大
  const cl = (v, cap) => (E.driverMul.clampToCap ? Math.min(cap, v) : v);
  return { mul, LCH: cl(C.LCH_SEC * st[0] * mul, C.LCH_SEC), ATK: cl(C.ATK * st[1] * mul, C.ATK), DEF: cl(C.DEF * st[2] * mul, C.DEF), TYR: cl(C.TYR * st[3] * mul, C.TYR), PAC: cl(C.PAC * st[4] * mul, C.PAC) };
}

// 环境（天气 + 气温）写入配置；同一函数供中途变天时对活动配置调用（只用 weather 部分）
export function applyWeather(g, wx) {
  const W = g.environment.weatherTable[wx] || {};
  if (W.tireWearMul) for (const k of ['S', 'M', 'H']) g.tires[k].life /= W.tireWearMul;
  if (W.lapTimeMul) g.race.baseLapTime *= W.lapTimeMul;
  if (W.overtakeBaseDelta) for (const z of g.overtake.zones) z.baseProb += W.overtakeBaseDelta[z.id] || 0;
  if (W.dirtyAirCornerMul) g.overtake.dirtyAirCornerMul = W.dirtyAirCornerMul;
  if (W.pit) { g.pit.miniGame.greenWidth *= W.pit.greenWidthMul || 1; g.pit.laneTimeSec += W.pit.laneExtraSec || 0; }
}
export function applyTemp(g, temp, tempC) {
  const T = g.environment.temperatureTable[temp] || {}, TT = g.environment.temperatureTable;
  let wm = T.tireWearMul || 1;
  if (T.rangeC && tempC != null && TT.jitterWearPerC) { const mid = (T.rangeC[0] + T.rangeC[1]) / 2; wm *= 1 + Math.max(-TT.jitterC, Math.min(TT.jitterC, tempC - mid)) * TT.jitterWearPerC * (Math.abs(tempC - mid) <= TT.jitterC ? 1 : 0); }
  for (const k of ['S', 'M', 'H']) g.tires[k].life /= wm * ((T.compoundWearMul || {})[k] || 1);
  if (T.cliffStartDelta) g.tires.cliffStart += T.cliffStartDelta;
}

// v2.0e 多赛道（meta_spec §20.3.2 / D43）：按 tk.track 改赛道相关数值（圈时 / 磨胎 / 超车区参数 / 维修通道 / AI 策略与性格 / 天气修正）；返回 impl（赌徒策略可按赛道换）
// 只用于每日挑战（带 token、非标准车）；联机 / 自由赛 standardCar 只换几何（Race opts.track），不套这里的任何数值（§20.8 / TRK-05）
function deepMerge(a, b) { for (const k in b) { if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k])) { a[k] = a[k] && typeof a[k] === 'object' ? a[k] : {}; deepMerge(a[k], b[k]); } else a[k] = b[k]; } return a; }
export function trackDef(M, id) { return (id && M.tracks && M.tracks.enabled !== false && M.league.trackRotation !== 'lite' && M.tracks.defs && M.tracks.defs[id]) || null; } // lite / 关闭 = v2.0：即使 token 带赛道 id 也不套修正
export function trackGrowthDelta(TD, tier) { if (!TD) return 0; const t = TD.growthDeltaByTier; return (t && t[tier] != null ? t[tier] : TD.growthDelta) || 0; }
export function applyTrack(CFG, g, M, id) {
  const TD = trackDef(M, id); if (!TD) return CFG.impl;
  if (TD.lapSec) g.race.baseLapTime = TD.lapSec;
  if (TD.tireWearMul) for (const k of ['S', 'M', 'H']) g.tires[k].life /= TD.tireWearMul;
  if (TD.overtake) g.overtake.zones = clone(TD.overtake);
  if (TD.pit && TD.pit.laneTimeSec != null) g.pit.laneTimeSec = TD.pit.laneTimeSec;
  const A = TD.ai || {};
  if (A.strategies) for (const d of g.ai.grid) if (A.strategies[d.name]) d.strategy = clone(A.strategies[d.name]);
  if (A.personality) for (const k in A.personality) { const p = g.ai.personalities[k]; if (p) for (const f in A.personality[k]) p[f] = (p[f] || 0) + A.personality[k][f]; }
  if (TD.weatherMod) deepMerge(g.environment.weatherTable, TD.weatherMod);
  return A.gamblerStrategies ? { ...CFG.impl, gamblerStrategies: clone(A.gamblerStrategies) } : CFG.impl;
}

export function buildRaceConfig(CFG, M, tk, { standardCar = false } = {}) {
  if (standardCar || !tk) return CFG;
  const g = clone(CFG.game), L = M.league, mech = L.mech[tk.tier] || {}, th = L.themes.find((t) => t.id === tk.theme) || {};
  const impl = applyTrack(CFG, g, M, tk.track);
  g.ai.growthPerLap = (L.growth[tk.tier] ?? g.ai.growthPerLap) + (th.growthDelta || 0);
  g.ai.growthPerLap += trackGrowthDelta(trackDef(M, tk.track), tk.tier); // §20.3.2：赛道难度校准 growthDeltaByTier[tier] ?? growthDelta（正 = AI 更强）
  if (th.randomGrid) { const [lo, hi] = th.gridRange || [1, g.race.carCount]; g.race.playerGridPos = lo + (fnv1a(`grid|${tk.seed}|${tk.id || ''}`) % (hi - lo + 1)); } // 逆袭周：起步发车位随机（规格 §9.5 / X-05；种子确定，同一场回放一致）
  for (const k in g.ai.personalities) {
    const p = g.ai.personalities[k];
    if (mech.blockGapSec) { p.blockGapSec = mech.blockGapSec; p.blockDefBonus = Math.max(p.blockDefBonus || 0, mech.blockDefBonus || 0); }
    if (mech.aiWearMul) p.wearMul *= mech.aiWearMul;
    if (mech.aiAtk) p.atk += mech.aiAtk;
    if (th.aiDefDelta) p.def += th.aiDefDelta;
  }
  if (mech.aiPitRangeSec) g.pit.miniGame.aiStationaryRangeSec = mech.aiPitRangeSec.slice();
  if (th.tireLifeMul) for (const k of ['S', 'M', 'H']) g.tires[k].life *= th.tireLifeMul;
  if (th.overtakeBaseDelta) for (const z of g.overtake.zones) z.baseProb += th.overtakeBaseDelta;
  const env = tk.env || { weather: 'clear', temp: 'normal' };
  g.environment.enabled = true; g.environment.weather = env.weather; g.environment.temperature = env.temp;
  applyWeather(g, env.weather); applyTemp(g, env.temp, env.tempC);
  // 维修团队 + 进站老手：绿区（雨天 ×0.85 之后）放宽，上限 greenWidthCap
  const MG = g.pit.miniGame, R = M.repair, wxMul = (g.environment.weatherTable[env.weather].pit || {}).greenWidthMul || 1;
  let gw = MG.greenWidth; if (tk.repairLv > 0) gw = R.greenWidth[tk.repairLv - 1] * wxMul;
  const ps07 = (tk.skills || []).find((k) => k.id === 'PS07'); if (ps07) gw *= 1 + M.skills.list.find((k) => k.id === 'PS07').v.greenMul * M.skills.lvScale[ps07.lv - 1];
  MG.greenWidth = Math.min(Math.max(MG.greenWidth, gw), R.greenWidthCap);
  return { ...CFG, game: g, impl, _meta: tk };
}

// D51 赛道主场加成（§20.3.3）：联赛主题为 normal / 空时，王牌按赛道的 aceTheme 当主题周；联赛有主题周时以联赛为准、不叠加；meta.tracks.aceHome === false 关闭
export function aceThemeFor(M, tk) { const TD = trackDef(M, tk.track); return (M.tracks && M.tracks.aceHome !== false && TD && TD.aceTheme && (!tk.theme || tk.theme === 'normal')) ? TD.aceTheme : tk.theme; }

// 安装到 Race 实例；返回 hook(events)（每次 step 之后、drainEvents 之前调用）与 launchComp（自动玩家起步补偿）
export function install(race, M, tk) {
  if (!tk) return null;
  const G = race.g, B = driverBonus(M, G, tk), sc = M.skills.lvScale, SK = Object.fromEntries((tk.skills || []).map((k) => [k.id, sc[k.lv - 1]]));
  const V = (id) => M.skills.list.find((k) => k.id === id).v;
  const p = race.player, S0 = race.me, st0 = race.stats.bind(race), mem = { follow: 0, pitLap: -99, last: {}, l1: false, l2: false, seen: {}, warm: {}, changed: false, warned: false };
  const rnd = mulberry(fnv1a(`meta|${race.seed}|${tk.id || ''}`)); // 失误 / 零件包：独立流，不动引擎随机流
  // ===== 王牌技能（v2.0d 原型）：tk.ace = { id: 'DR028', lv } ；M.aces[id] 配置；只改玩家侧、不改 core =====
  const aceTk = tk.ace || (tk.driver && M.aces && M.aces[tk.driver.id] ? { id: tk.driver.id, lv: tk.driver.lv } : null); // 正式接入：只看出战车手的 id / 等级，不需要新增 token 字段
  const ACE = aceTk && M.aces && M.aces[aceTk.id], AX = ACE ? aceFactor(M, aceTk.lv) : 0;
  const aw = tk.env?.weather, at = tk.env?.temp, aTheme = aceThemeFor(M, tk); // D51：普通周用赛道主场 aceTheme 当主题周
  // D50：局外对 build.mods 的修正统一登记在 metaMods 里。Build.recompute() 每次选零件都会用 emptyMods() 重建整个 mods，
  // 以前在这里直接乘的 PS08 wearMul ×0.94 选第一个零件后就被冲掉（赛前准备「零件包」甚至开局就冲掉）。
  // 改为：只包这一个 Build 实例的 recompute（不动原型 → 标准车 / 联机 / AI / 自动玩家 clone() 不受影响），每次重建后在新 mods 上各套一次，
  // 因为每次都从 emptyMods() 起算，所以每个乘数恰好生效一次、重复 recompute 不会叠加。
  const metaMods = [];
  if (SK.PS08) metaMods.push((m) => { m.wearMul *= 1 - V('PS08').wear * SK.PS08; });
  if (metaMods.length) {
    const bld = S0.build, rc0 = bld.recompute;
    bld.recompute = function () { const m = rc0.call(this); for (const f of metaMods) f(m); return m; };
    bld.recompute(); // 开局立即生效（同时刷新 counts / activeSets，与原值一致）
  }
  race.stats = (c) => {
    const o = st0(c); if (!c.isPlayer) return o;
    o.TOP += B.PAC; o.COR += B.PAC; o.ACC += B.PAC; o.ATK += B.ATK; o.DEF += B.DEF; o.TYR += B.TYR;
    if (SK.PS06 && c.gapBehind <= V('PS06').gap) o.DEF += V('PS06').def * SK.PS06;
    if (SK.PS09 && c.stops > 0 && c.lapsDone >= mem.pitLap && c.lapsDone - mem.pitLap < V('PS09').laps) { const v = V('PS09').stat * SK.PS09; o.TOP += v; o.COR += v; o.ACC += v; }
    if (SK.PS10 && c.lapsDone >= race.laps - V('PS10').laps) { const v = V('PS10').stat * SK.PS10; o.TOP += v; o.COR += v; o.ACC += v; o.ATK += V('PS10').atk * SK.PS10; }
    if (SK.PS12 && c.pos >= V('PS12').pos) o.ATK += V('PS12').atk * SK.PS12;
    if (ACE && ACE.kind === 'closer') { const v = ACE.v; if (race.phase === 'race') { const on = c.lapsDone >= race.laps - v.laps; if (on) aceProc('last'); const hg = c.gapAhead <= v.huntGap && !c.inPit; if (hg && !mem.huntOn && race.raceT - (mem.huntAt ?? -99) > 30) { mem.huntAt = race.raceT; race.emit({ type: 'meta', ace: aceTk.id, text: ACE.name }); } mem.huntOn = hg; } if (c.lapsDone >= race.laps - v.laps) { o.ATK += v.atk * AX; o.TOP += v.stat * AX; o.COR += v.stat * AX; o.ACC += v.stat * AX; } if (c.gapAhead <= v.huntGap && !c.inPit) o.ATK += (v.hunt + (aTheme === 'overtake' ? v.huntTheme : 0)) * AX; }
    return o;
  };
  // 起步补偿（LCH）：真人按键的反应时间减 B.LCH（等价于判定窗口放宽，§7.1）
  if (B.LCH > 0) { const pl = race.pressLaunch.bind(race); race.pressLaunch = (S = race.me, a = {}) => { if (race.phase !== 'race' || S !== race.me) return pl(S, a); race.greenAt += B.LCH; try { return pl(S, a); } finally { race.greenAt -= B.LCH; } }; }
  // 赛前准备
  if (tk.prep === 'partPack') { const w = M.prep.items.partPack.rarityWeights, parts = race.cfg.cards.cards.filter((c) => c.type === 'part' && w[c.rarity]); const tot = parts.reduce((a, c) => a + w[c.rarity], 0); let x = rnd() * tot, pick = parts[0]; for (const c of parts) { x -= w[c.rarity]; if (x < 0) { pick = c; break; } } S0.build.apply(pick); race.emit({ type: 'meta', text: `零件包：${pick.name}` }); }
  if (tk.prep === 'startCash') S0.draw.points += M.prep.items.startCash.points;
  const W = G.environment.weatherTable, Tt = G.environment.temperatureTable[tk.env?.temp] || {};
  const cd = (id, t, sec) => { if (t - (mem.last[id] ?? -99) <= sec) return false; mem.last[id] = t; return true; };
  const buff = (c, id, effects, t, extra = {}) => c.buffs.push({ id, name: extra.name, effects, t, max: t, dist: extra.dist ?? null, src: 'drv' });
  const fly = (id) => race.emit({ type: 'meta', skill: id, text: M.skills.list.find((k) => k.id === id).name });
  let aceOn = false;
  const aceProc = (key) => { if (ACE && !mem.aceFx?.[key]) { (mem.aceFx = mem.aceFx || {})[key] = true; race.emit({ type: 'meta', ace: aceTk.id, text: ACE.name }); } }; // 王牌触发飘字：条件由假变真播一次（Y-33）；按 key 只播一次的由调用方复位
  const aceW = ACE && ACE.kind === 'weather' ? (aw === 'rain' ? ACE.v.rain : null) : null, aceT = ACE && ACE.kind === 'weather' ? (at === 'cold' ? ACE.v.cold : at === 'hot' ? ACE.v.hot : null) : null;
  const hook = (ev) => {
    if (ACE && ACE.kind === 'weather' && !aceOn && race.phase === 'race') { aceOn = true; const v = ACE.v; let x = 0; if (aw === 'rain') x += v.rain.speed; else if (aw === 'overcast') x += v.overcast.speed; if (at === 'cold') x += v.cold.speed; if (at === 'hot') x += v.hot.speed; if (aTheme === 'rain' || aTheme === 'cold' || aTheme === 'hot') x += v.themeExtra; x *= AX; if (x > 0) { buff(p, 'ACE', [{ key: 'lapTimeDelta', value: -x }], null); aceProc('on'); } if (aw === 'rain' && v.rain.ob) buff(p, 'ACE2', [{ key: 'overtakeBonus', value: v.rain.ob * AX }], null); }
    if (ACE && ACE.kind === 'tyre' && race.phase === 'race') { // 胎纹大师：把玩家当前的“轮胎圈速损失”砍掉一部分（每帧重算，permanent lapTimeDelta 增益）
      const v = ACE.v; if (!mem.tb) { aceProc('on'); mem.tb = { key: 'lapTimeDelta', value: 0 }; p.buffs.push({ id: 'ACE', effects: [mem.tb], t: null, max: null, dist: null, src: 'drv' }); }
      const L0 = Math.max(0, tireLoss(G.tires, p.compound, p.lapStartWear, S0.build.mods.cliffMul)), cut = (v.cut + ((at === 'hot' || aTheme === 'wear') ? v.extra : 0)) * AX; mem.tb.value = -cut * L0; }
    const t = race.raceT, err = (W[mem.changed ? 'rain' : tk.env?.weather] || {}).error;
    // 引擎只对玩家调 tickBuffs（race.js:823）→ AI 身上 src:'drv' 的临时增益（WARM / ERR）永不过期（P-02）。这里补上，只动 AI 的 drv 增益，不改 core
    { const L = race.L, ld = mem.lastDist || (mem.lastDist = {});
      for (const c of race.cars) {
        if (c.isPlayer) continue;
        const ds = ld[c.idx] == null ? 0 : (((c.dist - ld[c.idx]) % L) + L) % L; ld[c.idx] = c.dist;
        if (!c.buffs.length) continue;
        for (const b of c.buffs) if (b.src === 'drv') { if (b.t != null) b.t -= 1 / 60; if (b.dist != null) b.dist -= ds; }
        c.buffs = c.buffs.filter((b) => b.src !== 'drv' || ((b.t == null || b.t > 0) && (b.dist == null || b.dist > 0)));
      } }
    for (const c of race.cars) {
      const prev = mem.seen[c.idx] ?? 0; if (c.lapsDone <= prev) continue; mem.seen[c.idx] = c.lapsDone;
      if (err && !c.finished && c.lapsDone >= 1) { const pr = c.isPlayer ? (ACE && ACE.kind === 'weather' ? err.perLapBase * (1 - ACE.v.rain.errCut * AX) : err.perLapBase) * (1 - err.tyrReduce * Math.min(100, race.stats(c).TYR) / 100) : err.aiPerLap; if (rnd() < pr) { buff(c, 'ERR', [{ key: 'speedMul', value: 0.9 }], err.lossSec * 10); if (c.isPlayer) race.emit({ type: 'meta', text: '雨天失误！' }); } }
    }
    // 冷天升温：起步与每次出站后 N 圈，按圈罚时（speedMul 近似，按距离持续 1 圈）
    if (Tt.warmup && race.phase === 'race') for (const c of race.cars) { // D39：只在 phase==='race' 后挂（倒计时阶段不挂，避免起步重复一次）
      const k = c.idx, w = mem.warm[k] || (mem.warm[k] = { stops: -1, lapAt: 0, applied: -1 });
      if (c.stops !== w.stops && (race.phase === 'race') && !c.inPit) { w.stops = c.stops; w.lapAt = c.lapsDone; w.applied = -1; }
      const i = c.lapsDone - w.lapAt; if (i < Tt.warmup.laps && i > w.applied && !c.inPit && !c.finished) { w.applied = i; const pen = Tt.warmup.penaltySec[i] * (Tt.warmup.compoundMul[c.compound] || 1) * (c.isPlayer && ACE && ACE.kind === 'weather' ? 1 - ACE.v.cold.warmCut * AX : 1); buff(c, 'WARM', [{ key: 'speedMul', value: 1 - pen / G.race.baseLapTime }], null, { dist: race.L }); }
    }
    // 中途变天（默认关）
    const ch = tk.env?.change;
    if (ch && G.environment.weatherChange.enabled !== false) {
      const lap = race.curLap(); if (!mem.warned && lap >= ch.atLap - ch.warnLaps) { mem.warned = true; race.emit({ type: 'meta', text: `${ch.warnLaps} 圈后转雨！` }); }
      if (!mem.changed && lap >= ch.atLap) { mem.changed = true; const g = race.g; const before = g.race.baseLapTime; applyWeather(g, 'rain'); g.race.baseLapTime = before; race.emit({ type: 'meta', text: '下雨了！' }); }
    }
    for (const e of ev) {
      if (e.type === 'launch' && e.slot === S0.s) {
        const lb = p.pendingLaunch && p.pendingLaunch.id === 'LAUNCH' ? p.pendingLaunch : p.buffs.find((b) => b.id === 'LAUNCH');
        if (SK.PS01 && e.result === 'perfect' && lb && !mem.l1) { mem.l1 = true; const x = V('PS01').extraSec * SK.PS01; lb.t += x; lb.max += x; fly('PS01'); }
        if (SK.PS02 && (e.result === 'bad' || e.result === 'auto' || e.result === 'jump') && !mem.l2) { mem.l2 = true; const P = mem.ps02 = { mul: V('PS02').mul, dur: V('PS02').dur, s: SK.PS02 }; if (lb) { const base = lb.effects[0].value; lb.effects[0].value = base + (P.mul - base) * P.s; lb.t = lb.max = lb.max - (lb.max - P.dur) * P.s; } fly('PS02'); }
      }
      if (e.type === 'pass' && e.by === p.idx && SK.PS03 && cd('PS03', t, V('PS03').cd)) { buff(p, 'PS03', [{ key: 'speedMul', value: 1 + V('PS03').speed * SK.PS03 }], V('PS03').dur); fly('PS03'); }
      if (e.type === 'pass' && e.on === p.idx && !e.start && SK.PS04 && cd('PS04', t, V('PS04').cd)) { buff(p, 'PS04', [{ key: 'overtakeBonus', value: V('PS04').p * SK.PS04, consumeOnRoll: true }], V('PS04').dur); fly('PS04'); }
      if (e.type === 'pitGo' && e.player) mem.pitLap = p.lapsDone;
      if (e.type === 'skill' && e.slot === S0.s && SK.PS11 && cd('PS11', t, V('PS11').cd)) { buff(p, 'PS11', [{ key: 'stat', stat: 'ACC', value: V('PS11').acc * SK.PS11 }], V('PS11').dur); fly('PS11'); }
    }
    if (SK.PS05) {
      const v = V('PS05');
      if (p.gapAhead < v.gap && !p.inPit && race.phase === 'race') mem.follow += 1 / 60; else mem.follow = 0;
      if (mem.follow >= v.hold && cd('PS05', t, v.cd)) { mem.follow = 0; buff(p, 'PS05', [{ key: 'overtakeBonus', value: v.p * SK.PS05, consumeOnRoll: true }], v.dur); fly('PS05'); }
    }
  };
  return { hook, launchComp: B.LCH, bonus: B };
}
