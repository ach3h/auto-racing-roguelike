// D50：局外加成对 build.mods 的修正在选零件（Build.recompute 重建 mods）后不丢失、不叠加；无局外 / 标准车行为不变
// 用法：node tools/meta_mods_test.mjs   退出码 0 = 全部通过
import fs from 'fs';
import { Track } from '../js/core/track.js';
import { Race } from '../js/core/race.js';
import { Build } from '../js/core/build.js';
import { applyBalance } from '../js/core/balance.js';
import { prepareConfig } from '../js/core/config.js';
import { MetaCore } from '../js/meta/core.js';
import { buildRaceConfig, install } from '../js/meta/patch.js';
import { runMetaRace } from '../js/meta/runner.js';
const rd = (n) => JSON.parse(fs.readFileSync(new URL(`../config/${n}.json`, import.meta.url)));
const CFG = { game: rd('game'), cards: rd('cards'), sets: rd('sets'), track: rd('track'), impl: rd('impl'), trackBaked: (() => { try { return rd('track.baked'); } catch (e) { return null; } })() };
applyBalance(CFG, rd('balance')); prepareConfig(CFG);
const M = rd('meta'), D = rd('drivers'), track = new Track(CFG.track);
let fails = 0, passes = 0;
const ok = (c, msg) => { if (c) { passes++; console.log('PASS', msg); } else { fails++; console.log('FAIL', msg); } };
const near = (x, y, e = 1e-12) => Math.abs(x - y) <= e;
const T0 = Date.parse('2026-12-14T02:00:00Z');
function token(skills, prep = null) {
  const mc = new MetaCore({ meta: M, drivers: D, game: CFG.game, cards: CFG.cards, save: null, now: () => T0 }); mc.s.uid = 'mods_test'; mc.s.wallet.cash = 1e9;
  const r = mc.startAttempt({ adToken: 't' }); if (!r.ok) throw new Error(r.err);
  const tk = r.token; tk.env = { weather: 'clear', temp: 'normal', tempC: 18, change: null }; tk.theme = 'normal'; tk.skills = skills; tk.prep = prep; return tk;
}
const mkMeta = (tk) => { const cfg = buildRaceConfig(CFG, M, tk), race = new Race(cfg, { seed: tk.seed, laps: tk.laps || undefined, track, startTire: cfg.impl.autoplayer.startTire }); const inst = install(race, M, tk); return { race, inst, b: race.me.build }; };
const mkStd = () => { const race = new Race(CFG, { seed: 12345, track, startTire: CFG.game.tires.defaultStart }); return { race, b: race.me.build }; };
const card = (id) => CFG.cards.cards.find((c) => c.id === id);
// 选牌序列：新装备 → 升级 → 替换 → 磐石 2 / 3 件套 → 带 wearMul 的零件（P04 ×1.05）→ 万能件
const PICKS = ['P01', 'P01', 'P09', 'P10', 'P11', 'P04', 'P02', 'P15', 'P04', 'P13'];
// 对照：不打补丁的同一 Build（真实 recompute）
const plain = (ids) => { const b = new Build({ game: CFG.game, cards: CFG.cards, sets: CFG.sets }); for (const id of ids) b.apply(card(id)); return b; };
const sc = M.skills.lvScale, wear = M.skills.list.find((k) => k.id === 'PS08').v.wear;
const recProto = Build.prototype.recompute;

// 1. PS08 Lv5：开局 0.94；第 1 次选零件后仍 0.94；多次选零件后 = 零件 / 套装 wearMul × 0.94
for (const lv of [5, 1]) {
  const exp = 1 - wear * sc[lv - 1];
  const { b } = mkMeta(token([{ id: 'PS08', lv }]));
  ok(near(b.mods.wearMul, exp), `PS08 Lv${lv}：开局 wearMul = ${exp.toFixed(3)}（实测 ${b.mods.wearMul}）`);
  b.apply(card(PICKS[0]));
  ok(near(b.mods.wearMul, exp), `PS08 Lv${lv}：选第 1 个零件后 wearMul 仍 = ${exp.toFixed(3)}（实测 ${b.mods.wearMul}；修复前回到 1）`);
  let allOk = true; const seen = [];
  for (let i = 1; i < PICKS.length; i++) { b.apply(card(PICKS[i])); const ref = plain(PICKS.slice(0, i + 1)).mods.wearMul; seen.push(b.mods.wearMul.toFixed(4)); if (!near(b.mods.wearMul, ref * exp)) allOk = false; }
  ok(allOk, `PS08 Lv${lv}：之后 ${PICKS.length - 1} 次选零件（升级 / 替换 / 套装 / P04 ×1.05 / 万能件）每次都 = 无局外值 × ${exp.toFixed(3)}，不丢不叠：${seen.join(' ')}`);
  for (let i = 0; i < 20; i++) b.recompute();
  ok(near(b.mods.wearMul, plain(PICKS).mods.wearMul * exp), `PS08 Lv${lv}：再连续 recompute() 20 次不叠加（${b.mods.wearMul.toFixed(4)}）`);
  const ref = plain(PICKS).mods; const { wearMul: _a, ...r1 } = b.mods, { wearMul: _b, ...r2 } = ref;
  ok(JSON.stringify(r1) === JSON.stringify(r2) && JSON.stringify(b.activeSets) === JSON.stringify(plain(PICKS).activeSets) && JSON.stringify(b.counts) === JSON.stringify(plain(PICKS).counts), `PS08 Lv${lv}：除 wearMul 外 mods / 套装 / 计数与无局外完全一致`);
}
// 2. 赛前准备「零件包」（install 内 build.apply）+ PS08：修复前开局就被冲掉
{ const { b } = mkMeta(token([{ id: 'PS08', lv: 5 }], 'partPack')); const eq = Object.values(b.slots).filter(Boolean); const ref = plain(eq.map((s) => s.card.id)).mods.wearMul;
  ok(eq.length === 1 && near(b.mods.wearMul, ref * 0.94), `零件包 + PS08：开局装上 ${eq[0] && eq[0].card.id} 后 wearMul = ${b.mods.wearMul.toFixed(4)}（应 ${(ref * 0.94).toFixed(4)}）`); }
// 3. 其他局外加成：install 内不再有直接改 mods 的地方（静态排查），且非 PS08 技能 / 车手加成下 mods 与无局外逐项一致
{ const srcP = fs.readFileSync(new URL('../js/meta/patch.js', import.meta.url), 'utf8');
  const direct = srcP.split('\n').filter((l) => /build\.mods\.[A-Za-z]+(\[[^\]]*\])?\s*([*+\-/]?=)(?!=)/.test(l));
  ok(direct.length === 0, `patch.js 里没有直接写 build.mods.* 的语句（${direct.length} 处）`);
  const all = M.skills.list.filter((k) => k.id !== 'PS08').map((k) => ({ id: k.id, lv: 5 }));
  const { b, race } = mkMeta(token(all, 'partPack')); const ids = Object.values(b.slots).filter(Boolean).map((s) => s.card.id);
  ok(!Object.prototype.hasOwnProperty.call(b, 'recompute'), '无 PS08：install 不包 recompute（其余技能都不改 mods）');
  for (const id of PICKS) b.apply(card(id)); ids.push(...PICKS);
  ok(JSON.stringify(b.mods) === JSON.stringify(plain(ids).mods), `全部其他局外技能 Lv5 + 零件包：选 ${PICKS.length} 次零件后 mods 与无局外逐项一致（wearMul ${b.mods.wearMul.toFixed(4)}）`);
  ok(race.player.isPlayer, '探针：玩家车存在'); }
// 4. 无局外（?meta=0 / 自由赛 / 联机标准车）：行为不变
{ ok(buildRaceConfig(CFG, M, null) === CFG && buildRaceConfig(CFG, M, token([{ id: 'PS08', lv: 5 }]), { standardCar: true }) === CFG && install(mkStd().race, M, null) === null, 'tk = null / standardCar：buildRaceConfig 原样返回 CFG，install 返回 null');
  const { b } = mkStd(); ok(near(b.mods.wearMul, 1), '标准车：开局 wearMul = 1');
  let same = true; for (let i = 0; i < PICKS.length; i++) { b.apply(card(PICKS[i])); if (JSON.stringify(b.mods) !== JSON.stringify(plain(PICKS.slice(0, i + 1)).mods)) same = false; }
  ok(same, `标准车：每次选零件后 mods 与原始 Build 逐项一致（最终 wearMul ${b.mods.wearMul.toFixed(4)}）`);
  mkMeta(token([{ id: 'PS08', lv: 5 }]));
  ok(Build.prototype.recompute === recProto, 'install(PS08) 不改 Build.prototype.recompute（只包玩家这一个实例）');
  const s2 = mkStd(); ok(!Object.prototype.hasOwnProperty.call(s2.b, 'recompute') && near(s2.b.mods.wearMul, 1), '装过 PS08 之后新建的标准车比赛：wearMul = 1、没有实例级 recompute（不串到联机）');
  const mm = mkMeta(token([{ id: 'PS08', lv: 5 }])); mm.b.apply(card('P01')); const cl = mm.b.clone();
  ok(near(cl.mods.wearMul, 1) && near(mm.b.mods.wearMul, 0.94), '自动玩家贪心用的 build.clone() 不带局外乘数（与修复前开局后的取值口径一致，不改自动玩家选牌）'); }
// 5. 整场比赛：PS08 在比赛中真正生效（第一次选零件之后依旧 0.94）+ 同 token 跑两次结果一致（确定性）
{ const tk = token([{ id: 'PS08', lv: 5 }]);
  const cfg = buildRaceConfig(CFG, M, tk), race = new Race(cfg, { seed: tk.seed, laps: tk.laps || undefined, track, startTire: cfg.impl.autoplayer.startTire }); const inst = install(race, M, tk);
  const { AutoPlayer } = await import('../js/core/autoplayer.js'); const ap = new AutoPlayer(race, { launchReact: 0.2 });
  let picked = 0, bad = 0, g = 0; while (race.phase !== 'done' && g++ < 60 * 60 * 45) { ap.tick(); race.step(); inst.hook(race.events); race.events.length = 0; const n = Object.values(race.me.build.slots).filter(Boolean).length; if (n > picked) picked = n; if (Math.abs(race.me.build.mods.wearMul - plain(Object.values(race.me.build.slots).filter(Boolean).flatMap((s) => Array(s.lv).fill(s.card.id))).mods.wearMul * 0.94) > 1e-9) bad++; }
  ok(picked >= 1 && bad === 0, `整场自动比赛（装上 ${picked} 个零件）：每一帧 wearMul 都 = 零件值 × 0.94（偏离帧 ${bad}）`);
  const a1 = runMetaRace(CFG, M, tk, { track }), a2 = runMetaRace(CFG, M, tk, { track });
  ok(JSON.stringify(a1) === JSON.stringify(a2), `同 token 跑两次结果一致（P${a1.pos}）`); }
console.log(`
${passes} PASS / ${fails} FAIL`); process.exit(fails ? 1 : 0);
