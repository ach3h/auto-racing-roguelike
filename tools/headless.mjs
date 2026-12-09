// D13 平衡工具：无头模式（无渲染）+ 自动玩家，批量跑 N 局输出名次分布（替代 ../tools/race_mc.py）
// 用法：node tools/headless.mjs [N=1000] [--laps 25] [--workers 8] [--json out.json] [--set ai.growthPerLap=0.6 ...]
// 固定构筑/策略测试入口：--plan S8-S8-S9（固定胎序与圈数，起步胎取第一段）--tyr 80（护胎固定为 80，磨损倍率只按它算）--s07 each|once（每次/仅首次进站自动生效闪电进站）
import fs from 'fs';
import os from 'os';
import { Worker, isMainThread, parentPort, workerData } from 'worker_threads';
import { Race } from '../js/core/race.js';
import { AutoPlayer, TimedAutoPlayer } from '../js/core/autoplayer.js';
import { Track } from '../js/core/track.js';
import { applyBalance } from '../js/core/balance.js';
import { prepareConfig } from '../js/core/config.js';

const rd = (n) => JSON.parse(fs.readFileSync(new URL(`../config/${n}.json`, import.meta.url)));
function loadCfg(sets, balance) {
  const cfg = { game: rd('game'), cards: rd('cards'), sets: rd('sets'), track: rd('track'), impl: rd('impl') };
  if (balance !== 'spec') applyBalance(cfg, rd('balance')); // 默认叠加开发调参层；--balance spec = 纯规格
  for (const kv of sets) if (kv.startsWith('zone.')) { const [k, v] = kv.split('='); const [, id, f] = k.split('.'); cfg.game.overtake.zones.find((z) => z.id === id)[f] = +v; }
  for (const kv of sets.filter((x) => !x.startsWith('zone.'))) { const [k, v] = kv.split('='); const ks = k.split('.'); const root = ks.shift(); let o = cfg[root]; while (ks.length > 1) o = o[ks.shift()]; o[ks[0]] = (() => { try { return JSON.parse(v); } catch (e) { return v; } })(); }
  prepareConfig(cfg);
  return cfg;
}
function runRange(from, to, laps, sets, balance, apKind, fx = {}) {
  const cfg = loadCfg(sets, balance), track = new Track(cfg.track), out = [];
  for (let s = from; s < to; s++) {
    const plan = fx.plan ? fx.plan.split('-').map((x) => [x[0], +x.slice(1)]) : null;
    const fixed = fx.tyr != null || fx.s07 ? { TYR: fx.tyr != null ? +fx.tyr : null, s07: fx.s07 || 'none' } : null;
    const race = new Race(cfg, { seed: s, laps, track, startTire: plan ? plan[0][0] : cfg.impl.autoplayer.startTire, fixed });
    const ap = apKind === 'timed' ? new TimedAutoPlayer(race, { plan }) : new AutoPlayer(race, { plan });
    let guard = 0;
    let partPicks = 0, skillPicks = 0;
    while (race.phase !== 'done' && guard++ < 60 * 60 * 45) { ap.tick(); race.step(); for (const e of race.events) if (e.type === 'pick') (race.build.cardById[e.card].type === 'part' ? partPicks++ : skillPicks++); race.events.length = 0; }
    const r = race.result; if (!r) continue;
    const s9 = r.build.stats;
    const sl = Object.values(r.build.slots).filter(Boolean);
    out.push({ partPicks, skillPicks, slotsFilled: sl.length, partLv: sl.reduce((a, x) => a + x.lv, 0), seed: s, finishT: race.player.finishT, stops: race.player.stops, tires: race.player.tiresUsed.join(''), pos: r.pos, draws: r.draws, timeouts: r.timeouts, passes: r.passes, fails: r.passFails, pace: 0.4 * s9.TOP + 0.35 * s9.COR + 0.25 * s9.ACC,
      paceByLap: race.log.laps.map((l) => l.pace), posByLap: race.log.laps.map((l) => l.pos),
      ai: r.order.filter((o) => o.type !== 'player').map((o) => ({ name: o.name, pos: r.order.indexOf(o) + 1, stops: o.stops })) });
  }
  return out;
}
if (!isMainThread) {
  parentPort.postMessage(runRange(workerData.from, workerData.to, workerData.laps, workerData.sets, workerData.balance, workerData.ap, workerData.fx));
} else {
  const args = process.argv.slice(2);
  const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
  const N = +(args.find((a, i) => /^\d+$/.test(a) && !/^--/.test(args[i - 1] || '')) || 1000);
  const laps = opt('--laps') ? +opt('--laps') : undefined;
  const W = Math.min(+opt('--workers', os.cpus().length), N);
  const sets = []; args.forEach((a, i) => { if (a === '--set') sets.push(args[i + 1]); });
  const t0 = Date.now();
  const per = Math.ceil(N / W);
  const parts = await Promise.all(Array.from({ length: W }, (_, w) => new Promise((res, rej) => {
    const wk = new Worker(new URL(import.meta.url), { workerData: { from: 1 + w * per, to: 1 + Math.min(N, (w + 1) * per), laps, sets, balance: opt('--balance', 'dev'), ap: opt('--ap', 'base'), fx: { plan: opt('--plan'), tyr: opt('--tyr'), s07: opt('--s07') } } });
    wk.on('message', res); wk.on('error', rej);
  })));
  const res = parts.flat();
  const mean = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
  const pos = res.map((r) => r.pos);
  const dist = Array.from({ length: 10 }, (_, i) => pos.filter((p) => p === i + 1).length);
  const ai = {};
  for (const r of res) for (const a of r.ai) { (ai[a.name] ||= { pos: [], stops: [] }); ai[a.name].pos.push(a.pos); ai[a.name].stops.push(a.stops); }
  const lapIdx = [4, 8, 12, 16, 20, 23];
  const out = {
    races: res.length, secs: (Date.now() - t0) / 1000, balance: opt('--balance', 'dev'), ap: opt('--ap', 'base'), sets,
    plan: opt('--plan') || null, tyr: opt('--tyr') || null, s07: opt('--s07') || null,
    meanFinishT: +mean(res.map((r) => r.finishT)).toFixed(3), stopsDist: res.reduce((m, r) => ((m[r.tires] = (m[r.tires] || 0) + 1), m), {}),
    meanPartPicks: +mean(res.map((r) => r.partPicks)).toFixed(2), meanSkillPicks: +mean(res.map((r) => r.skillPicks)).toFixed(2), meanSlotsFilled: +mean(res.map((r) => r.slotsFilled)).toFixed(2), meanPartLvSum: +mean(res.map((r) => r.partLv)).toFixed(2),
    meanPos: +mean(pos).toFixed(2), p1: +(dist[0] / res.length).toFixed(3), top3: +(pos.filter((p) => p <= 3).length / res.length).toFixed(3),
    dist, meanDraws: +mean(res.map((r) => r.draws)).toFixed(1), meanTimeouts: +mean(res.map((r) => r.timeouts)).toFixed(2),
    meanPasses: +mean(res.map((r) => r.passes)).toFixed(1), meanFails: +mean(res.map((r) => r.fails)).toFixed(1),
    meanFinalPaceBonus: +(mean(res.map((r) => r.pace))).toFixed(1),
    paceAtLap: Object.fromEntries(lapIdx.map((l) => [l, +mean(res.map((r) => r.paceByLap[l - 1] || 0)).toFixed(1)])),
    posAtLap: Object.fromEntries(lapIdx.map((l) => [l, +mean(res.map((r) => r.posByLap[l - 1] || 0)).toFixed(2)])),
    ai: Object.fromEntries(Object.entries(ai).map(([k, v]) => [k, { pos: +mean(v.pos).toFixed(2), stops: +mean(v.stops).toFixed(2) }])),
  };
  console.log(JSON.stringify(out));
  const jo = opt('--json'); if (jo) fs.writeFileSync(jo, JSON.stringify(out, null, 1));
  const so = opt('--per-seed'); if (so) fs.writeFileSync(so, JSON.stringify(res.map((r) => ({ seed: r.seed, pos: r.pos, finishT: r.finishT, tires: r.tires }))));
}
