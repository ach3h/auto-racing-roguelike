// 无头跑一场每日挑战（调试“一键加速一周”、平衡模拟、回放校验共用）：同一份 buildRaceConfig + install
import { Race } from '../core/race.js';
import { AutoPlayer } from '../core/autoplayer.js';
import { buildRaceConfig, install } from './patch.js';
export function runMetaRace(CFG, M, tk, { track, AP = AutoPlayer, launchReact } = {}) {
  const cfg = buildRaceConfig(CFG, M, tk);
  const race = new Race(cfg, { seed: tk.seed, laps: tk.laps || undefined, track, startTire: cfg.impl.autoplayer.startTire });
  const inst = install(race, M, tk);
  const ap = new AP(race, { launchReact: Math.max(0.05, (launchReact ?? cfg.game.launch.autoPlayerReactionSec) - (inst ? inst.launchComp : 0)) });
  let g = 0;
  while (race.phase !== 'done' && g++ < 60 * 60 * 45) { ap.tick(); race.step(); if (inst) inst.hook(race.events); race.events.length = 0; }
  const r = race.result;
  return { pos: r.pos, order: r.order.map((x) => (x.type === 'player' ? '你' : x.name)), launch: r.launch && r.launch.result };
}
