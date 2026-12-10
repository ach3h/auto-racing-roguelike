// v1.4 §16.12-8 联机配置平衡 + §16.12-5 起步后并排检查：10 车（2 槽位自动玩家 + 8 AI）无头批量，无网络（帧只含服务器绿灯 / 掉线事件）
// 用法：node tools/headless_mp.mjs [N=1000] [--laps 25] [--workers 8] [--ap base|timed] [--drop 1@600-1200]（槽位 1 在 tick 600 掉线、1200 回归；省略回归 = 永久 AI）[--json out.json]
import fs from 'fs';
import os from 'os';
import { Worker, isMainThread, parentPort, workerData } from 'worker_threads';
import { Race } from '../js/core/race.js';
import { AutoPlayer, TimedAutoPlayer } from '../js/core/autoplayer.js';
import { Track } from '../js/core/track.js';
import { applyBalance } from '../js/core/balance.js';
import { prepareConfig } from '../js/core/config.js';
import { Rng } from '../js/core/rng.js';

const rd = (n) => JSON.parse(fs.readFileSync(new URL(`../config/${n}.json`, import.meta.url)));
export function loadCfg() { const cfg = { game: rd('game'), cards: rd('cards'), sets: rd('sets'), track: rd('track'), impl: rd('impl'), trackBaked: rd('track.baked') }; applyBalance(cfg, rd('balance')); prepareConfig(cfg); return cfg; }
// 与服务器同口径的绿灯 tick：全红 tick + [greenDelayRange] 内随机（这里用种子流代替 crypto）
export function greenTickFor(cfg, seed) { const L = cfg.game.launch, tms = 1000 / cfg.game.net.tickHz, r = new Rng((seed * 2654435761) >>> 0 || 1); const allRed = Math.round(((L.redLights - 1) * L.lightIntervalSec * 1000) / tms); const [g0, g1] = L.greenDelayRangeSec; return allRed + Math.round((g0 * 1000) / tms) + Math.floor(r.float() * (Math.round((g1 * 1000) / tms) - Math.round((g0 * 1000) / tms) + 1)); }
export function runOne(cfg, track, seed, o = {}) {
  const slots = [{ s: 0, name: 'P1', tire: 'M', side: 1 }, { s: 1, name: 'P2', tire: 'M', side: -1 }];
  const race = new Race(cfg, { seed, laps: o.laps, track, net: { ...cfg.game.net, slots }, me: 0 });
  const K = o.ap === 'timed' ? TimedAutoPlayer : AutoPlayer;
  // 起步反应：每槽位 0.25–0.65 s 均匀（种子流；避免两边恒为 0.45 s 永远平局）；--launch 可固定档位
  const jr = new Rng((seed * 40503 + 7) >>> 0 || 1), react = [0, 1].map(() => 0.25 + 0.4 * jr.float());
  const aps = [0, 1].map((s) => new K(race, { slot: s, ...(o.launch ? { launch: o.launch[s] } : { launchReact: react[s] }) }));
  const gt = greenTickFor(cfg, seed); race.pushFrame({ n: gt, i: [], e: [{ k: 'green' }] });
  if (o.drop) { race.pushFrame({ n: o.drop.at, i: [], e: [{ k: 'drop', s: o.drop.s }] }); if (o.drop.back) race.pushFrame({ n: o.drop.back, i: [], e: [{ k: 'rejoin', s: o.drop.s }] }); }
  const cw = race.track.carWidth, cl = cfg.track.carLength; let minGap = Infinity, humanStartPass = 0, guard = 0;
  while (race.phase !== 'done' && guard++ < 60 * 60 * 50) {
    for (const ap of aps) if (race.slots[ap.s].ctl === 'human') ap.tick();
    race.step();
    for (const e of race.events) if (e.type === 'pass' && e.start && race.cars[e.by].isPlayer && race.cars[e.on].isPlayer) humanStartPass++;
    race.events.length = 0;
    if (race.phase === 'race' && race.raceT <= 3) { const [A, B] = race.slots.map((S) => S.car); if (Math.abs(A.dist - B.dist) < cl) minGap = Math.min(minGap, Math.abs(A.lateral - B.lateral) / cw); }
  }
  return { seed, hash: race.stateHash(), pos: race.slots.map((S) => S.car.pos), claim: race.grid.claim, launch: race.slots.map((S) => S.launch.result), minGap, humanStartPass, draws: race.results.map((r) => r.draws) };
}
if (!isMainThread) { const cfg = loadCfg(), track = new Track(cfg.track), out = []; for (let s = workerData.from; s < workerData.to; s++) out.push(runOne(cfg, track, s, workerData.o)); parentPort.postMessage(out); }
else if (process.argv[1] && process.argv[1].endsWith('headless_mp.mjs')) {
  const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
  const N = +(args.find((a, i) => /^\d+$/.test(a) && !/^--/.test(args[i - 1] || '')) || 1000), W = Math.min(+opt('--workers', os.cpus().length), N), per = Math.ceil(N / W), t0 = Date.now();
  const dm = opt('--drop') && opt('--drop').match(/^(\d)@(\d+)(?:-(\d+))?$/);
  const o = { laps: opt('--laps') ? +opt('--laps') : undefined, ap: opt('--ap', 'base'), drop: dm ? { s: +dm[1], at: +dm[2], back: dm[3] ? +dm[3] : null } : null };
  const res = (await Promise.all(Array.from({ length: W }, (_, w) => new Promise((ok, no) => { const wk = new Worker(new URL(import.meta.url), { workerData: { from: 1 + w * per, to: 1 + Math.min(N, (w + 1) * per), o } }); wk.on('message', ok); wk.on('error', no); })))).flat();
  const mean = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
  const hum = [0, 1].map((s) => { const p = res.map((r) => r.pos[s]); return { meanPos: +mean(p).toFixed(2), top3: +(p.filter((x) => x <= 3).length / p.length).toFixed(3), p1: +(p.filter((x) => x === 1).length / p.length).toFixed(3) }; });
  const all = res.flatMap((r) => r.pos);
  const out = { races: res.length, secs: (Date.now() - t0) / 1000, ap: o.ap, drop: o.drop, perSlot: hum, both: { meanPos: +mean(all).toFixed(2), top3: +(all.filter((x) => x <= 3).length / all.length).toFixed(3), p1: +(all.filter((x) => x === 1).length / all.length).toFixed(3) },
    claimWhy: res.reduce((m, r) => ((m[r.claim ? r.claim.why : 'none'] = (m[r.claim ? r.claim.why : 'none'] || 0) + 1), m), {}), claimFirst: res.reduce((m, r) => ((m['s' + (r.claim ? r.claim.first : '-')] = (m['s' + (r.claim ? r.claim.first : '-')] || 0) + 1), m), {}),
    launchDist: res.reduce((m, r) => { for (const l of r.launch) m[l] = (m[l] || 0) + 1; return m; }, {}),
    minLateralGapCarWidths: +Math.min(...res.map((r) => r.minGap)).toFixed(3), racesBelow1_1: res.filter((r) => r.minGap < 1.1).length, humanStartPasses: res.reduce((a, r) => a + r.humanStartPass, 0), meanDraws: +mean(res.flatMap((r) => r.draws)).toFixed(1) };
  console.log(JSON.stringify(out, null, 1));
  if (opt('--json')) fs.writeFileSync(opt('--json'), JSON.stringify({ ...out, list: res }, null, 0));
}
