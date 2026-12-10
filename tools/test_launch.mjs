// v1.3 §2.4 / §14.3(5) 起步边界单测：≤0.3 完美 / ≤0.6 正常 / 更慢糟糕 / 1.5 s 未按自动糟糕 / 抢跑等 0.8 s 按糟糕
import fs from 'fs';
import { Race } from '../js/core/race.js';
import { Track } from '../js/core/track.js';
import { prepareConfig } from '../js/core/config.js';
const rd = (n) => JSON.parse(fs.readFileSync(new URL(`../config/${n}.json`, import.meta.url)));
const cfg = { game: rd('game'), cards: rd('cards'), sets: rd('sets'), track: rd('track'), impl: rd('impl') };
prepareConfig(cfg);
const track = new Track(cfg.track), LC = cfg.game.launch, dt = 1 / 60;
let fail = 0;
const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fail++; };
// pressAt：绿灯后多少秒按（null = 不按；负数 = 绿灯前）
function run(seed, pressAt) {
  const r = new Race(cfg, { seed, track, startTire: 'M' });
  let pressed = false, launchBuffSeen = null, moveT = null;
  while (r.phase !== 'done' && r.raceT < 3) {
    const since = r.lightsT - r.greenAt;
    if (!pressed && pressAt != null && since >= pressAt - 1e-9) { r.input({ type: 'launch' }); pressed = true; }
    r.step(); r.events.length = 0;
    const b = r.player.buffs.find((x) => x.src === 'launch'); if (b && !launchBuffSeen) launchBuffSeen = b.effects[0].value;
    if (moveT == null && r.phase === 'race' && r.player.speed > 0) moveT = r.raceT;
  }
  return { r, L: r.launch, mul: launchBuffSeen, moveT, sd: r.player.startDelay };
}
const cases = [
  [0.1, 'perfect'], [0.2, 'perfect'], [0.3 - dt, 'perfect'], [0.3, 'perfect'], [0.3 + dt, 'normal'], [0.45, 'normal'],
  [0.6, 'normal'], [0.6 + dt, 'bad'], [1.0, 'bad'], [1.5 - dt, 'bad'], [null, 'auto'], [-0.3, 'jump'],
];
for (const seed of [1, 7, 123]) for (const [t, want] of cases) {
  const { L, mul, sd, r } = run(seed, t);
  const react = L.reaction;
  // 输入在下一模拟步生效 → 实测反应 = 计划 + ≤1 步
  const expMul = want === 'perfect' ? LC.perfect.speedMul : want === 'normal' ? null : LC.bad.speedMul;
  let good = L.result === want && mul === expMul;
  if (want === 'jump') good = good && Math.abs(sd - LC.jumpStart.holdSec) < 1e-9;
  else if (want === 'auto') good = good && Math.abs(sd - LC.autoStartAfterSec) < 1e-9;
  else good = good && Math.abs(sd - react) < 1e-9 && react >= t - 1e-9 && react <= t + dt + 1e-9;
  if (!good || seed === 1) ok(good, `seed ${seed} 绿灯后 ${t == null ? '不按' : t.toFixed(3) + ' s'} → ${L.result}${react != null ? ` 反应 ${react.toFixed(4)}` : ''} 起步延迟 ${sd.toFixed(3)} 倍率 ${mul ?? '—'}（期望 ${want}）`);
}
// 实际判定以「按键生效的模拟步」计：恰好 0.300 / 0.600 的边界
{
  const r = new Race(cfg, { seed: 5, track, startTire: 'M' });
  while (r.phase === 'lights') { r.step(); r.events.length = 0; }
  const g = r.greenAt; r.lightsT = g + 0.3; r.pressLaunch(); ok(r.launch.result === 'perfect', `反应恰好 0.300 s → ${r.launch.result}`);
  const r2 = new Race(cfg, { seed: 5, track, startTire: 'M' }); while (r2.phase === 'lights') { r2.step(); r2.events.length = 0; }
  r2.lightsT = r2.greenAt + 0.6; r2.pressLaunch(); ok(r2.launch.result === 'normal', `反应恰好 0.600 s → ${r2.launch.result}`);
  const r3 = new Race(cfg, { seed: 5, track, startTire: 'M' }); while (r3.phase === 'lights') { r3.step(); r3.events.length = 0; }
  r3.lightsT = r3.greenAt + 0.6001; r3.pressLaunch(); ok(r3.launch.result === 'bad', `反应 0.6001 s → ${r3.launch.result}`);
}
// 抢跑后再按无效
{
  const r = new Race(cfg, { seed: 9, track, startTire: 'M' });
  for (let i = 0; i < 30; i++) { r.step(); r.events.length = 0; }
  r.pressLaunch(); const again = (() => { while (r.phase === 'lights') { r.step(); r.events.length = 0; } return r.pressLaunch(); })();
  ok(r.launch.result === 'jump' && again === false, `抢跑后绿灯再按 → 作废（${r.launch.result}，再按返回 ${again}）`);
}
// 绿灯时刻范围：4 红灯 × 0.5 s + [0.4, 1.2]
{
  let lo = 1e9, hi = 0; for (let s = 1; s <= 300; s++) { const r = new Race(cfg, { seed: s, track, startTire: 'M' }); lo = Math.min(lo, r.greenAt); hi = Math.max(hi, r.greenAt); }
  const base = (LC.redLights - 1) * LC.lightIntervalSec; // 第 0 / 0.5 / 1.0 / 1.5 s 点亮，全亮后随机等待
  ok(lo >= base + LC.greenDelayRangeSec[0] - 1e-9 && hi <= base + LC.greenDelayRangeSec[1] + dt, `绿灯时刻 300 种子 ∈ [${lo.toFixed(3)}, ${hi.toFixed(3)}] s（规格 ${base + LC.greenDelayRangeSec[0]}–${base + LC.greenDelayRangeSec[1]}）`);
}
console.log(fail ? `FAIL ${fail}` : 'PASS'); process.exit(fail ? 1 : 0);
