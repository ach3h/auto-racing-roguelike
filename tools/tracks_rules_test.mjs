// v2.0e 多赛道（§20 / T-13）规则测试：周轮换 / 首周晨星 / 圈数折算 / 开关等价 v2.0 / 主场王牌（D51）/ 旧 token / 几何 / 标准车无修正 / 确定性
// 用法：node tools/tracks_rules_test.mjs   退出码 0 = 全部通过
import fs from 'fs';
import { Track } from '../js/core/track.js';
import { applyBalance } from '../js/core/balance.js';
import { prepareConfig, prepareTrackDef, trackById, trackIds } from '../js/core/config.js';
import { MetaCore } from '../js/meta/core.js';
import { buildRaceConfig, aceThemeFor, trackGrowthDelta } from '../js/meta/patch.js';
import { runMetaRace } from '../js/meta/runner.js';
const rd = (n) => JSON.parse(fs.readFileSync(new URL(`../config/${n}.json`, import.meta.url)));
const CFG = { game: rd('game'), cards: rd('cards'), sets: rd('sets'), track: rd('track'), impl: rd('impl'), trackBaked: (() => { try { return rd('track.baked'); } catch (e) { return null; } })() };
applyBalance(CFG, rd('balance')); prepareConfig(CFG);
const M = rd('meta'), D = rd('drivers');
const IDS = Object.keys(M.tracks.defs);
CFG.trackDefs = {}; for (const id of IDS) CFG.trackDefs[id] = prepareTrackDef(rd('tracks/' + id), (() => { try { return rd('tracks/' + id + '.baked'); } catch (e) { return null; } })());
let fails = 0, passes = 0;
const ok = (c, msg) => { if (c) { passes++; console.log('PASS', msg); } else { fails++; console.log('FAIL', msg); } };
const J = (x) => JSON.stringify(x);
const clone = (x) => JSON.parse(J(x));
const mk = (now, Mx = M, over = {}) => { const mc = new MetaCore({ meta: Mx, drivers: D, game: CFG.game, cards: CFG.cards, save: null, now: () => now }); mc.s.uid = 'trk_test'; mc.s.wallet.cash = 1e9; Object.assign(mc.s, over); return mc; };
const MON = Date.parse('2026-12-14T00:00:00+08:00'); // 周一 00:00（北京时间）
const OLD = { createdAt: Math.floor(Date.parse('2026-01-01T00:00:00Z') / 1000) };

// 1) 周轮换：全服同一周同一条（不看设备时区，只看 meta.timezoneOffsetMin）；周一 00:00 切换；三周一轮
{
  const a = mk(MON, M, OLD), b = mk(MON - 1, M, OLD), c = mk(MON + 6 * 864e5 + 86399e3, M, OLD);
  ok(a.trackFor() && b.trackFor() && a.trackFor() !== b.trackFor(), '周一 00:00 换赛道（周日 23:59:59.999 → 周一 00:00）');
  ok(a.trackFor() === c.trackFor(), '同一周（周一 → 周日 23:59:59）赛道不变');
  const seq = [0, 1, 2, 3].map((w) => mk(MON + w * 7 * 864e5, M, OLD).trackFor());
  ok(new Set(seq.slice(0, 3)).size === 3 && seq[3] === seq[0], '三周轮完 3 条新赛道后循环：' + seq.join(','));
  const T0 = process.env.TZ; process.env.TZ = 'America/Los_Angeles'; const d = mk(MON, M, OLD).trackFor(); process.env.TZ = T0;
  ok(d === a.trackFor(), '换设备时区不影响本周赛道');
  ok(seq.every((t) => IDS.includes(t)), '轮换只出现 meta.tracks.defs 里的赛道');
}
// 2) TRK-04 新账号首周固定晨星；下一周起进入轮换
{
  const mc = mk(MON + 2 * 864e5, M, { createdAt: Math.floor((MON + 864e5) / 1000) });
  ok(mc.trackFor() === null, '新账号首周：晨星');
  const mc2 = mk(MON + 8 * 864e5, M, { createdAt: Math.floor((MON + 864e5) / 1000) });
  ok(mc2.trackFor() !== null, '新账号第二周：进入轮换');
  const M2 = clone(M); M2.tracks.firstWeekMorningstar = false;
  ok(mk(MON + 2 * 864e5, M2, { createdAt: Math.floor((MON + 864e5) / 1000) }).trackFor() !== null, 'firstWeekMorningstar=false：首周也轮换');
}
// 3) 圈数折算：L2–L4 = 赛道基准圈数；L1 = round(基准 × 轮换圈数 / 25)；主题周圈数同样折算；最少 8 圈
{
  const mc = mk(MON, M, OLD);
  for (const id of IDS) {
    const TD = M.tracks.defs[id];
    for (const tier of ['L2', 'L3', 'L4']) ok(mc.raceLaps(tier, { id: 'normal' }, id) === TD.laps, `${id} ${tier} 圈数 = ${TD.laps}`);
    const want = new Set(M.league.rotationLaps.map((l) => Math.max(8, Math.round(TD.laps * l / CFG.game.race.laps))));
    const got = new Set(); for (let w = 0; w < 60; w++) got.add(mk(MON + w * 7 * 864e5, M, OLD).raceLaps('L1', { id: 'normal' }, id));
    ok([...got].every((x) => want.has(x)) && got.size >= 2, `${id} L1 圈数 ∈ {${[...want].join('/')}}（实测 {${[...got].join('/')}}）`);
    ok(mc.raceLaps('L4', { id: 'short', laps: 4 }, id) === 8, `${id} 极短主题圈数下限 8`);
  }
  ok(mc.raceLaps('L4', { id: 'normal' }, null) === null, '晨星：圈数 = 标准（null）');
}
// 4) 开关：tracks.enabled=false 或 league.trackRotation='lite' → 与 v2.0 完全相同（无赛道、无修正、圈数照旧）
for (const [lbl, mod] of [['enabled=false', (m) => { m.tracks.enabled = false; }], ["trackRotation='lite'", (m) => { m.league.trackRotation = 'lite'; }]]) {
  const M2 = clone(M); mod(M2); const mc = mk(MON, M2, OLD);
  ok(mc.trackFor() === null, lbl + '：trackFor = 晨星');
  const r = mc.startAttempt({ adToken: 't' }); ok(r.ok && r.token.track === null, lbl + '：token.track = null');
  const tk = r.token, tkG = { ...clone(tk), track: 'galeway' };
  ok(J(buildRaceConfig(CFG, M2, tkG).game) === J(buildRaceConfig(CFG, M2, tk).game), lbl + '：带赛道 id 的 token 也不套修正');
  const M3 = clone(M); delete M3.tracks; M3.league.trackRotation = M2.league.trackRotation;
  ok(J(buildRaceConfig(CFG, M2, tk).game) === J(buildRaceConfig(CFG, M3, tk).game), lbl + '：配置与“没有 tracks 块”一致');
}
// 5) D51 主场王牌：普通周 → 赛道 aceTheme；联赛主题周不叠加（用联赛主题）；aceHome=false → 不用
{
  for (const id of IDS) {
    const TD = M.tracks.defs[id];
    ok(aceThemeFor(M, { track: id, theme: 'normal' }) === TD.aceTheme, `${id} 普通周王牌主题 = ${TD.aceTheme}`);
    ok(aceThemeFor(M, { track: id, theme: 'cold' }) === 'cold', `${id} 主题周不叠加（cold）`);
  }
  const M2 = clone(M); M2.tracks.aceHome = false;
  ok(aceThemeFor(M2, { track: 'galeway', theme: 'normal' }) === 'normal', 'aceHome=false：不启用赛道主场');
  ok(aceThemeFor(M, { theme: 'normal' }) === 'normal' && aceThemeFor(M, { track: null, theme: 'normal' }) === 'normal', '晨星 / 旧 token：主题照旧');
}
// 6) 旧 token（无 track 字段）= 晨星：配置逐字节相同；比赛结果相同
{
  const mc = mk(MON, M, OLD); const r = mc.startAttempt({ adToken: 't' }); const tk = clone(r.token); tk.track = null; tk.laps = null; tk.theme = 'normal';
  const old = clone(tk); delete old.track;
  const strip = (c) => J({ ...c, _meta: undefined }); ok(strip(buildRaceConfig(CFG, M, old)) === strip(buildRaceConfig(CFG, M, tk)), '旧 token 无 track：配置 = 晨星');
  const tm = { ...clone(tk), track: 'morningstar' };
  ok(J(buildRaceConfig(CFG, M, tm).game) === J(buildRaceConfig(CFG, M, tk).game), "track='morningstar'：配置 = 晨星");
  const tracks = Object.fromEntries(IDS.map((id) => [id, trackById(CFG, id)]));
  const a = runMetaRace(CFG, M, old, { track: new Track(CFG.track), tracks }), b = runMetaRace(CFG, M, tk, { track: new Track(CFG.track), tracks });
  ok(J(a) === J(b), '旧 token 比赛结果 = 晨星');
}
// 7) 几何：每条赛道能建 Track、闭合、超车区在 [0,1)、无晨星 posRatio、烘焙表在位
for (const id of IDS) {
  const def = CFG.trackDefs[id], t = trackById(CFG, id);
  ok(t instanceof Track && t.L > 500 && t.bakedOk, `${id} Track 可用（全长 ${Math.round(t.L)}，烘焙表命中）`);
  ok(def.posRatio === undefined, `${id} 不带晨星 posRatio`);
  ok(!!def._baked, `${id} 烘焙表已加载`);
  const z = M.tracks.defs[id].overtake || []; ok(z.length > 0 && z.length === t.zones.length && z.every((q, i) => q.id === (t.def.overtakeZones[i] || {}).id), `${id} 超车区 ${z.length} 个，几何与数值表一一对应`);
  ok(trackById(CFG, id) === t, `${id} Track 缓存复用`);
}
ok(trackById(CFG, 'morningstar') === null && trackById(CFG, 'nope') === null && trackById(CFG, null) === null, '晨星 / 未知 id → null（默认 Track）');
ok(J(trackIds(CFG)) === J(['morningstar', ...IDS]), 'trackIds = 晨星 + 3 条');
// 8) 标准车（联机 / 自由赛）不套赛道数值修正；局外赛道修正生效
{
  const mc = mk(MON, M, OLD); const tk = { ...clone(mc.startAttempt({ adToken: 't' }).token), track: 'serpent' };
  ok(buildRaceConfig(CFG, M, tk, { standardCar: true }) === CFG, '标准车：直接用 CFG（无修正）');
  tk.env = { weather: 'clear', temp: 'normal', tempC: 18, change: null }; tk.theme = 'normal'; const g = buildRaceConfig(CFG, M, tk).game, g0 = buildRaceConfig(CFG, M, { ...tk, track: null }).game, TD = M.tracks.defs.serpent;
  ok(g.race.baseLapTime === TD.lapSec, 'serpent 局外：圈时 = ' + TD.lapSec);
  ok(Math.abs(g.tires.M.life - g0.tires.M.life / (TD.tireWearMul || 1)) < 1e-9, 'serpent 局外：轮胎寿命 ÷ 磨胎倍率');
  ok(CFG.game.race.baseLapTime !== TD.lapSec || TD.lapSec === 15, '原 CFG 未被改写');
  ok(trackGrowthDelta(M.tracks.defs.galeway, 'L1') === M.tracks.defs.galeway.growthDeltaByTier.L1, 'growthDeltaByTier 按段位取值');
}
// 9) 确定性：同一 token + 同一赛道两次结果一致
{
  const mc = mk(MON, M, OLD); const tk = { ...clone(mc.startAttempt({ adToken: 't' }).token), track: 'harbor', laps: 10 };
  const tracks = Object.fromEntries(IDS.map((id) => [id, trackById(CFG, id)]));
  const a = runMetaRace(CFG, M, tk, { track: new Track(CFG.track), tracks }), b = runMetaRace(CFG, M, tk, { track: new Track(CFG.track), tracks });
  ok(J(a) === J(b), 'harbor 局外比赛可复现');
}
console.log(`\n${passes} PASS / ${fails} FAIL`);
process.exit(fails ? 1 : 0);
