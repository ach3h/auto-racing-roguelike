// v2.0d 王牌技能 + 周星级 / 传奇榜规则测试（meta_spec §6.5 / §9.6，决策 ACE-01…11）
// 用法：node tools/ace_rules_test.mjs [--n 10]   退出码 0 = 全部通过
import fs from 'fs';
import { Track } from '../js/core/track.js';
import { Race } from '../js/core/race.js';
import { AutoPlayer } from '../js/core/autoplayer.js';
import { applyBalance } from '../js/core/balance.js';
import { prepareConfig } from '../js/core/config.js';
import { tireLoss } from '../js/core/tires.js';
import { MetaCore } from '../js/meta/core.js';
import { buildRaceConfig, install, aceFactor } from '../js/meta/patch.js';
import { runMetaRace } from '../js/meta/runner.js';
const rd = (n) => JSON.parse(fs.readFileSync(new URL(`../config/${n}.json`, import.meta.url)));
const CFG = { game: rd('game'), cards: rd('cards'), sets: rd('sets'), track: rd('track'), impl: rd('impl'), trackBaked: (() => { try { return rd('track.baked'); } catch (e) { return null; } })() };
applyBalance(CFG, rd('balance')); prepareConfig(CFG);
const M = rd('meta'), D = rd('drivers'), track = new Track(CFG.track);
const a = process.argv.slice(2), NS = +(a[a.indexOf('--n') + 1] || 0) || 10;
let fails = 0, passes = 0;
const ok = (c, msg) => { if (c) { passes++; console.log('PASS', msg); } else { fails++; console.log('FAIL', msg); } };
const near = (x, y, e = 1e-9) => Math.abs(x - y) <= e;
const T0 = Date.parse('2026-12-14T02:00:00Z');
const own = (mc, id, lv) => { mc.s.team.seats = 99; if (!mc.entry(id)) mc.s.team.roster.push({ id, lv: 1, xp: 0, bt: 0, train: { pts: [0, 0, 0, 0, 0], weekKey: null, weekCount: 0 }, revealed: false }); mc.entry(id).lv = lv; mc.setActive(id); };
function token(id, lv, env, theme) {
  const mc = new MetaCore({ meta: M, drivers: D, game: CFG.game, cards: CFG.cards, save: null, now: () => T0 }); mc.s.uid = 'ace_test'; mc.s.wallet.cash = 1e9;
  own(mc, id, lv); const r = mc.startAttempt({ adToken: 't' }); if (!r.ok) throw new Error(r.err);
  const tk = r.token; tk.env = { weather: 'clear', temp: 'normal', tempC: 18, change: null, ...env }; tk.theme = theme || 'normal'; tk.skills = []; tk.prep = null; return tk;
}
const noAce = () => { const m = JSON.parse(JSON.stringify(M)); m.aces = {}; return m; };
function mkRace(tk, Mx) {
  const cfg = buildRaceConfig(CFG, Mx, tk), race = new Race(cfg, { seed: tk.seed, laps: tk.laps || undefined, track, startTire: cfg.impl.autoplayer.startTire }), inst = install(race, Mx, tk);
  const ap = new AutoPlayer(race, { launchReact: Math.max(0.05, cfg.game.launch.autoPlayerReactionSec - inst.launchComp) });
  const step = () => { ap.tick(); race.step(); inst.hook(race.events); const ev = race.events.slice(); race.events.length = 0; return ev; };
  return { cfg, race, inst, step };
}
const acePlayerBuffs = (race, id) => race.player.buffs.filter((b) => b.id === id).flatMap((b) => b.effects);

// 1. 配置与强度系数
const ids = ['DR028', 'DR029', 'DR030'], NAMES = { DR028: '沙漏', DR029: '雨燕', DR030: '夜枭' };
ok(ids.every((k) => M.aces[k] && D.drivers.find((d) => d.id === k)?.grade === 'A'), '配置 aces 的 3 个键都是 A 级车手 DR028 / DR029 / DR030');
ok(ids.every((k) => M.aces[k].driver === NAMES[k] && M.aces[k].short && M.aces[k].desc && M.aces[k].name), '3 个王牌都有 driver 暂定名（沙漏 / 雨燕 / 夜枭）、名称、摘要、全文');
ok(JSON.stringify(M.aceScale) === JSON.stringify({ lvMax: 50, min: 0.8, max: 1.0 }), '配置 aceScale = {lvMax 50, min 0.8, max 1.0}');
{ const aj = JSON.parse(fs.readFileSync(new URL('../../docs/meta_data/aces.json', import.meta.url))); const strip = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { kind: v.kind, v: v.v, name: v.name, desc: v.desc }]));
  ok(JSON.stringify(strip(aj.aces)) === JSON.stringify(strip(M.aces)) && JSON.stringify(aj.aceScale) === JSON.stringify(M.aceScale), '配置数值与 docs/meta_data/aces.json 逐项一致'); }
ok(near(aceFactor(M, 1), 0.8) && near(aceFactor(M, 50), 1.0) && near(aceFactor(M, 25.5), 0.9) && near(aceFactor(M, 0), 0.8) && near(aceFactor(M, 99), 1.0), 'aceFactor：Lv1 = 0.80、Lv50 = 1.00、中点 0.90、越界夹紧');
for (const k of ['assets/ui/meta/skills/ace_DR028_32.png', 'assets/ui/meta/ace_frame_9s_24x14.png', 'assets/ui/meta/week_stars_33x5x6.png', 'assets/ui/meta/icon_ace_proc_16x16.png'].concat(ids.map((i) => `assets/ui/meta/skills/ace_${i}_16.png`))) ok(fs.existsSync(new URL('../' + k, import.meta.url)), `素材存在 ${k}`);

// 2. 效果探针（直接读补丁结果）
{ // 终盘猎手
  const C = M.aces.DR030.v, F = (x) => +x.toFixed(2);
  const tk = token('DR030', 50, {}, 'normal'), { race } = mkRace(tk, M), p = race.player, base = { ...race.stats(p) }, AX = 1;
  p.lapsDone = race.laps - C.laps - 1; p.gapAhead = 99; const s0 = { ...race.stats(p) };
  p.lapsDone = race.laps - C.laps; const s1 = { ...race.stats(p) };
  ok(near(s1.ATK - s0.ATK, C.atk * AX) && near(s1.TOP - s0.TOP, C.stat * AX) && near(s1.COR - s0.COR, C.stat * AX) && near(s1.ACC - s0.ACC, C.stat * AX), `DR030 Lv50：最后 ${C.laps} 圈起 ATK +${C.atk}、TOP/COR/ACC +${C.stat}（实测 ATK +${(s1.ATK - s0.ATK).toFixed(2)}）`);
  p.lapsDone = 3; p.gapAhead = 0.3; const h1 = race.stats(p).ATK; p.gapAhead = 0.31; const h0 = race.stats(p).ATK;
  ok(near(h1 - h0, C.hunt), `DR030：前后间隔 ≤ 0.30 s 追击 ATK +${C.hunt}（实测 +${(h1 - h0).toFixed(2)}），0.31 s 不触发`);
  const tkO = token('DR030', 50, {}, 'overtake'), r2 = mkRace(tkO, M).race, p2 = r2.player; p2.lapsDone = 3; p2.gapAhead = 0.2; const o1 = r2.stats(p2).ATK; p2.gapAhead = 9; ok(near(o1 - r2.stats(p2).ATK, C.hunt + C.huntTheme), `超车周追击 ATK +${C.hunt + C.huntTheme}（+${C.hunt} + ${C.huntTheme}）`);
  const tkL = token('DR030', 1, {}, 'normal'), r3 = mkRace(tkL, M).race, p3 = r3.player; p3.lapsDone = 3; p3.gapAhead = 99; const l0 = r3.stats(p3).ATK; p3.lapsDone = r3.laps - 1; ok(near(r3.stats(p3).ATK - l0, C.atk * 0.8), `DR030 Lv1：强度 80%（ATK +${F(C.atk * 0.8)}）`);
  const tkN = token('DR007', 50, {}, 'normal'), r4 = mkRace(tkN, M).race, p4 = r4.player; p4.lapsDone = 3; p4.gapAhead = 99; const n0 = r4.stats(p4).ATK; p4.lapsDone = r4.laps - 1; p4.gapAhead = 0.1; ok(near(r4.stats(p4).ATK, n0), '非 A 级车手（DR007）：最后 5 圈 / 追击没有任何加成');
}
{ // 风雨无阻
  const W = M.aces.DR029.v;
  const run = (env, theme, lv = 50) => { const tk = token('DR029', lv, env, theme), m = mkRace(tk, M); for (let i = 0; i < 300 && m.race.phase !== 'race'; i++) m.step(); for (let i = 0; i < 5; i++) m.step(); return m; };
  let m = run({ weather: 'rain', temp: 'normal' }, 'normal'); let E = acePlayerBuffs(m.race, 'ACE'), E2 = acePlayerBuffs(m.race, 'ACE2');
  ok(E.length === 1 && near(E[0].value, -W.rain.speed) && E2.length === 1 && near(E2[0].value, W.rain.ob), `DR029 雨天：圈速 −${W.rain.speed} s、超车 +${W.rain.ob}（实测 ${E[0]?.value} / ${E2[0]?.value}）`);
  m = run({ weather: 'rain', temp: 'cold' }, 'rain'); E = acePlayerBuffs(m.race, 'ACE'); ok(E.length === 1 && near(E[0].value, -(W.rain.speed + W.cold.speed + W.themeExtra)), `雨 + 冷 + 雨主题周：−(${W.rain.speed} + ${W.cold.speed} + ${W.themeExtra}) 相加`);
  m = run({ weather: 'overcast', temp: 'normal' }, 'normal'); E = acePlayerBuffs(m.race, 'ACE'); ok(E.length === 1 && near(E[0].value, -W.overcast.speed) && !acePlayerBuffs(m.race, 'ACE2').length, `阴天：−${W.overcast.speed}，无超车加成`);
  m = run({ weather: 'clear', temp: 'normal' }, 'normal'); ok(!acePlayerBuffs(m.race, 'ACE').length, '晴 + 常温：不触发（无加成 buff）');
  m = run({ weather: 'clear', temp: 'hot' }, 'normal'); E = acePlayerBuffs(m.race, 'ACE'); ok(E.length === 1 && near(E[0].value, -W.hot.speed), `热天：−${W.hot.speed}`);
  m = run({ weather: 'rain', temp: 'normal' }, 'normal', 1); E = acePlayerBuffs(m.race, 'ACE'); ok(near(E[0].value, -W.rain.speed * 0.8), `DR029 Lv1：雨天 −${+(W.rain.speed * 0.8).toFixed(4)}（强度 80%）`);
  // 雨天失误率 −errCut：errCut = 1 时 Lv50 失误 0 次；< 1 时少于对照 DR007（12 场雨天统计“雨天失误！”）
  const count = (id, lv) => { let n = 0; for (let s = 0; s < 12; s++) { const tk = token(id, lv, { weather: 'rain', temp: 'normal' }, 'normal'); tk.seed += s * 7919; const mm = mkRace(tk, M); let g = 0; while (mm.race.phase !== 'done' && g++ < 60 * 60 * 45) { for (const e of mm.step()) if (e.type === 'meta' && e.text === '雨天失误！') n++; } } return n; };
  const eA = count('DR029', 50), eB = count('DR007', 50); ok(eB > 0 && (W.rain.errCut >= 1 ? eA === 0 : eA < eB), `雨天失误（−${Math.round(W.rain.errCut * 100)}%）：DR029 Lv50 共 ${eA} 次（12 场），对照 DR007 ${eB} 次`);
}
{ // 胎纹大师
  const Y = M.aces.DR028.v, P = (x) => Math.round(x * 100);
  const tire = (env, theme, lv = 50) => { const tk = token('DR028', lv, env, theme), m = mkRace(tk, M); let g = 0; while (m.race.lapsDone < 0 || (m.race.player.lapsDone < 4 && g++ < 60 * 400)) { m.step(); if (m.race.phase === 'done') break; }
    const p = m.race.player, L0 = Math.max(0, tireLoss(m.cfg.game.tires, p.compound, p.lapStartWear, m.race.me.build.mods.cliffMul)); const v = acePlayerBuffs(m.race, 'ACE')[0]?.value; return { v, L0 }; };
  let t = tire({}, 'normal'); ok(t.L0 > 0 && near(t.v, -Y.cut * t.L0, 1e-9), `DR028：磨损造成的圈速损失 −${P(Y.cut)}%（损失 ${t.L0.toFixed(4)} → 省 ${(-t.v).toFixed(4)}）`);
  t = tire({ temp: 'hot' }, 'normal'); ok(t.L0 > 0 && near(t.v, -(Y.cut + Y.extra) * t.L0, 1e-9), `热天 −${P(Y.cut + Y.extra)}%`); t = tire({}, 'wear'); ok(t.L0 > 0 && near(t.v, -(Y.cut + Y.extra) * t.L0, 1e-9), `磨胎周 −${P(Y.cut + Y.extra)}%`);
  t = tire({}, 'normal', 1); ok(t.L0 > 0 && near(t.v, -Y.cut * 0.8 * t.L0, 1e-9), 'DR028 Lv1：强度 80%');
}

// 3. 触发飘字事件（Y-33）：条件由假变真播一次
{ const evs = (id, env, theme) => { const m = mkRace(token(id, 50, env, theme), M), out = []; let g = 0; while (m.race.phase !== 'done' && g++ < 60 * 60 * 45) out.push(...m.step()); return out.filter((e) => e.type === 'meta' && e.ace); };
  const e28 = evs('DR028', {}, 'normal'), e29 = evs('DR029', { weather: 'rain' }, 'normal'), e29c = evs('DR029', {}, 'normal'), e30 = evs('DR030', {}, 'normal'), e7 = evs('DR007', { weather: 'rain' }, 'normal');
  ok(e28.length === 1 && e28[0].ace === 'DR028' && e28[0].text === '胎纹大师', 'DR028 常驻：每局开场只播 1 次');
  ok(e29.length === 1 && e29[0].text === '风雨无阻', 'DR029 雨天：开场播 1 次'); ok(e29c.length === 0, 'DR029 晴 + 常温：不播');
  ok(e30.length >= 1 && e30.length <= 14 && e30.every((e) => e.ace === 'DR030'), `DR030：最后 5 圈 / 追击触发由假变真时播（本局 ${e30.length} 次，追击飘字 30 s 冷却）`);
  ok(e7.length === 0, '非 A 级车手：不产生王牌事件'); }

// 4. 隔离：非 A 车手与有无 aces 配置无关；标准车路径无王牌；A 车手有 / 无王牌结果不同
{ let same = true; for (const [env, th] of [[{ weather: 'rain' }, 'rain'], [{ temp: 'hot' }, 'wear'], [{}, 'overtake']]) for (let s = 0; s < 3; s++) { const tk = token('DR007', 20, env, th); tk.seed += s * 104729; const r1 = runMetaRace(CFG, M, tk, { track }), r2 = runMetaRace(CFG, noAce(), tk, { track }); if (JSON.stringify(r1) !== JSON.stringify(r2)) same = false; }
  ok(same, '非 A 车手 DR007：有 / 无 aces 配置，9 场结果（名次 / 全部名次 / 起步）逐位一致'); }
{ const tk = token('DR028', 50, { temp: 'hot' }, 'wear'); ok(buildRaceConfig(CFG, M, tk, { standardCar: true }) === CFG && buildRaceConfig(CFG, M, null) === CFG, 'standardCar / 无 token：buildRaceConfig 原样返回 CFG（不安装补丁，联机 / 自由赛 / 教程无王牌）');
  const mainSrc = fs.readFileSync(new URL('../js/main.js', import.meta.url), 'utf8'); ok(/metaInstall\(/.test(mainSrc) && /tk \? buildRaceConfig/.test(mainSrc), 'main.js：只有每日挑战 token 才走 buildRaceConfig / install（其余路径标准车）'); }
{ const cmp = (id, env, th) => { let ace = 0, ctl = 0, diff = 0; for (let s = 0; s < NS; s++) { const tk = token(id, 50, env, th); tk.seed += s * 7919; const A = runMetaRace(CFG, M, tk, { track }), B = runMetaRace(CFG, noAce(), tk, { track }); ace += A.pos; ctl += B.pos; if (A.pos !== B.pos || A.order.join() !== B.order.join()) diff++; } return { ace: ace / NS, ctl: ctl / NS, diff }; };
  for (const [id, env, th] of [['DR028', { temp: 'hot' }, 'wear'], ['DR029', { weather: 'rain', temp: 'cold' }, 'rain'], ['DR030', {}, 'overtake']]) { const r = cmp(id, env, th);
    ok(r.diff > 0 && r.ace <= r.ctl + 0.5, `${id} 主场（${NS} 场同种子对照）：平均名次 有王牌 ${r.ace.toFixed(2)} vs 无 ${r.ctl.toFixed(2)}，${r.diff} 场结果不同`); } }

// 5. 周星级 / 传奇榜
const S = M.league.stars;
ok(JSON.stringify(S.lines) === '[80,90,100,105,112]' && S.legendAt === 10 && S.legendKeepAt === 5 && S.fiveStarScout === 1 && S.monthlySoftReset === true, '配置 league.stars = lines[80,90,100,105,112] / legendAt 10 / legendKeepAt 5 / 5 星送星探券 1');
{ const mc = new MetaCore({ meta: M, drivers: D, game: CFG.game, cards: CFG.cards, save: null, now: () => T0 }); const w = (p) => mc.weekStars(p);
  ok([0, 79, 79.9].every((p) => w(p) === 0) && w(80) === 1 && w(89) === 1 && w(90) === 2 && w(99) === 2 && w(100) === 3 && w(104) === 3 && w(105) === 4 && w(111) === 4 && w(112) === 5 && w(125) === 5, '周星级边界：<80 = 0；80 / 90 / 100 / 105 / 112 各 +1 星，最多 5 星'); }
const mk = (tier = 'L1') => { const mc = new MetaCore({ meta: M, drivers: D, game: CFG.game, cards: CFG.cards, save: null, now: () => T0 }); mc.s.uid = 'st'; const L = mc.s.league; L.tier = tier; L.seasonKey = '2026-W50'; L.monthKey = '2026-12'; return mc; };
const settle = (mc, pts) => { mc.standings = () => [{ kind: 'human', points: pts }, { kind: 'ai', points: 50 }]; const t0 = mc.s.wallet.scoutTickets; const rec = mc.settleSeason('2026-W51'); return { rec, tk: mc.s.wallet.scoutTickets - t0 }; };
{ let mc = mk('L1'); let r = settle(mc, 91); ok(r.rec.rewards.stars === 2 && mc.s.league.stars === 2 && mc.s.league.lifetimeStars === 2, 'L1 周分 91 → 2 星，累计 2');
  r = settle(mc, 70); ok(r.rec.rewards.stars === 0 && mc.s.league.stars === 2, 'L1 周分 70 → 0 星，累计不变');
  for (const tier of ['L2', 'L3', 'L4']) { const m2 = mk(tier); const x = settle(m2, 120); ok(x.rec.rewards.stars === 0 && m2.s.league.stars === 0, `${tier} 周分 120：不评星`); } }
{ const mc = mk('L1'); mc.s.league.stars = 6; settle(mc, 105); ok(mc.s.league.stars === 10 && mc.s.league.legend && mc.s.league.legend.stars === 10, '累计 6 + 4 星 = 10：进入传奇榜');
  const m9 = mk('L1'); m9.s.league.stars = 5; settle(m9, 105); ok(m9.s.league.stars === 9 && !m9.s.league.legend, '累计 9：还没进榜（进榜线 10，不是 9）'); }
{ const mc = mk('L1'); mc.s.league.stars = 3; const r = settle(mc, 112); ok(r.rec.rewards.stars === 5 && r.tk >= 1 && r.rec.rewards.scout >= 1, `5 星周：星探券 +1（本周共 +${r.tk} 张，含 90 / 105 分线奖励 2 张）`);
  const m4 = mk('L1'); const x = settle(m4, 111); const m5 = mk('L1'); const y = settle(m5, 112); ok(y.tk - x.tk === 1, '111 → 112 分：恰好多 1 张星探券（5 星奖励）'); }
{ const month = (stars, legend) => { const mc = mk('L1'); mc.week = () => '2026-W50'; mc.s.league.stars = stars; if (legend) mc.s.league.legend = { stars, since: '2026-W40' }; mc.s.league.monthKey = '2026-11'; mc.settleIfNeeded(); return mc.s.league; };
  let L = month(10, true); ok(L.stars === 5 && L.legend && L.legend.stars === 5, '月初：在榜 10 → 减半 5，≥ 保榜线 5 → 仍在榜');
  L = month(9, true); ok(L.stars === 4 && !L.legend, '月初：在榜 9 → 减半 4，< 5 → 掉出传奇榜');
  L = month(21, true); ok(L.stars === 10 && L.legend, '月初：在榜 21 → 10，仍在榜');
  L = month(7, false); ok(L.stars === 3 && !L.legend, '月初：未进榜的累计星也减半（7 → 3，与模拟口径一致）');
  const mc = mk('L1'); mc.week = () => '2026-W50'; mc.s.league.stars = 10; mc.s.league.monthKey = mc.s.league.monthKey; mc.settleIfNeeded(); ok(mc.s.league.stars === 10, '同一个月内不减半'); }
{ const mc = mk('L1'); mc.s.league.stars = 12; mc.s.league.legend = { stars: 12, since: 'x' }; settle(mc, 60); ok(mc.s.league.tier === 'L2' && mc.s.league.stars === 12 && mc.s.league.legend, '降级到 L2：累计星与传奇榜状态保留（只是不再评星）'); }

fs.mkdirSync(new URL('../../notes/v2/v20d/', import.meta.url), { recursive: true });
console.log(`\n${passes} PASS / ${fails} FAIL`); process.exit(fails ? 1 : 0);
