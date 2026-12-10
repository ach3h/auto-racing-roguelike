// v1.4 单机零回归：N 个种子 × {基础 / 掐时机 / 起步 4 档 / 换胎 3 档} 自动玩家整场，输出每局结果哈希 + 全量结果摘要（所有车完赛时间 / 圈时逐位、输入日志）
// 用法：node tools/sp_regress.mjs [N=200] > out.json；对比：node tools/sp_regress.mjs 200 --cmp base.json
import fs from 'fs';
import crypto from 'crypto';
import { Race } from '../js/core/race.js';
import { AutoPlayer, TimedAutoPlayer } from '../js/core/autoplayer.js';
import { Track } from '../js/core/track.js';
import { applyBalance } from '../js/core/balance.js';
import { prepareConfig } from '../js/core/config.js';
const rd = (n) => JSON.parse(fs.readFileSync(new URL(`../config/${n}.json`, import.meta.url)));
const cfg = { game: rd('game'), cards: rd('cards'), sets: rd('sets'), track: rd('track'), impl: rd('impl'), trackBaked: (() => { try { return rd('track.baked'); } catch (e) { return null; } })() };
applyBalance(cfg, rd('balance')); prepareConfig(cfg);
const track = new Track(cfg.track);
const args = process.argv.slice(2);
const N = +(args[0] || 200);
const variants = [['base', AutoPlayer, {}], ['timed', TimedAutoPlayer, {}], ['perfect', AutoPlayer, { launch: 'perfect' }], ['bad', AutoPlayer, { launch: 'bad' }], ['jump', AutoPlayer, { launch: 'jump' }], ['none', AutoPlayer, { launch: 'none' }], ['pgPerfect', AutoPlayer, { pitGame: 'perfect' }], ['pgMiss', AutoPlayer, { pitGame: 'miss' }]];
const out = {};
for (const [vn, AP, o] of variants) {
  for (let seed = 1; seed <= N; seed++) {
    if (vn !== 'base' && vn !== 'timed' && seed > N / 4) break;
    const r = new Race(cfg, { seed, track, startTire: 'M' });
    const ap = new AP(r, o);
    while (r.phase !== 'done') { ap.tick(); r.step(); r.events.length = 0; }
    const full = JSON.stringify({ cars: r.cars.map((c) => [c.idx, c.finishT, c.lapTimes, c.dist, c.wear, c.stops, c.tiresUsed]), res: r.result, log: r.log, inputs: r.inputLog.map((x) => [x.step, x.a]) });
    out[vn + ':' + seed] = r.hash() + ':' + crypto.createHash('sha1').update(full).digest('hex').slice(0, 16);
  }
}
const cmp = args.indexOf('--cmp');
if (cmp >= 0) {
  const base = JSON.parse(fs.readFileSync(args[cmp + 1]));
  let same = 0, diff = [];
  for (const k in base) (base[k] === out[k] ? same++ : diff.push(k));
  console.log(`单机回归：${same}/${Object.keys(base).length} 局逐位一致` + (diff.length ? `；不一致：${diff.slice(0, 10).join(', ')}` : ''));
  process.exit(diff.length ? 1 : 0);
} else console.log(JSON.stringify(out));
