// 无头跑一场每日挑战（调试“一键加速一周”、平衡模拟、回放校验共用）：同一份 buildRaceConfig + install
import { Race } from '../core/race.js';
import { AutoPlayer } from '../core/autoplayer.js';
import { buildRaceConfig, install, trackDef } from './patch.js';
export function trackPlan(M, tk) { const TD = tk && trackDef(M, tk.track); return (TD && TD.simPlan) || null; }
export function runMetaRace(CFG, M, tk, { track, tracks, AP = AutoPlayer, launchReact, plan } = {}) {
  const cfg = buildRaceConfig(CFG, M, tk);
  // v2.0e：tracks = { id: Track }（多赛道几何）；tk.track 缺省 / 找不到 → 晨星 track（旧令牌兼容）
  const trk = (tk.track && tracks && tracks[tk.track]) || track;
  // plan：显式传入才用固定进站计划（模拟 / 测试）；缺省 = 原自动玩家逻辑（与游戏内自动模式、策划名次池 plan:null 同口径）。赛道参考计划见 trackPlan(M, tk)
  const race = new Race(cfg, { seed: tk.seed, laps: tk.laps || undefined, track: trk, startTire: plan ? plan[0][0] : cfg.impl.autoplayer.startTire });
  const inst = install(race, M, tk);
  const ap = new AP(race, { plan: plan || undefined, launchReact: Math.max(0.05, (launchReact ?? cfg.game.launch.autoPlayerReactionSec) - (inst ? inst.launchComp : 0)) });
  let g = 0;
  while (race.phase !== 'done' && g++ < 60 * 60 * 45) { ap.tick(); race.step(); if (inst) inst.hook(race.events); race.events.length = 0; }
  const r = race.result;
  return { pos: r.pos, order: r.order.map((x) => (x.type === 'player' ? '你' : x.name)), launch: r.launch && r.launch.result };
}
