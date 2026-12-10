// v1.4 D21：烘焙赛道表 → config/track.baked.json（改 track.json / game.track 后运行；sync 与 bv 也依赖它）
// 用法：node tools/bake_track.mjs [--check]（--check：只校验现有烘焙文件与当前配置一致、且与运行时计算逐位相同）
import fs from 'fs';
import { Track, bakeTrack, trackKey } from '../js/core/track.js';
import { applyBalance } from '../js/core/balance.js';
import { prepareConfig } from '../js/core/config.js';
const rd = (n) => JSON.parse(fs.readFileSync(new URL(`../config/${n}.json`, import.meta.url)));
const cfg = { game: rd('game'), cards: rd('cards'), sets: rd('sets'), track: rd('track'), impl: rd('impl') };
applyBalance(cfg, rd('balance')); prepareConfig(cfg);
const t = new Track(cfg.track);
const b = bakeTrack(t);
const out = new URL('../config/track.baked.json', import.meta.url);
if (process.argv.includes('--check')) {
  const cur = JSON.parse(fs.readFileSync(out));
  const same = JSON.stringify(cur) === JSON.stringify(b);
  console.log(same ? `track.baked.json OK（key ${b.key}）` : `track.baked.json 过期或不一致：文件 key ${cur.key} / 当前 ${trackKey(cfg.track)} → 运行 node tools/bake_track.mjs`);
  process.exit(same ? 0 : 1);
}
fs.writeFileSync(out, JSON.stringify(b));
console.log(`写入 config/track.baked.json：L=${b.L} N=${b.N} key=${b.key}（${fs.statSync(out).size} 字节）`);
