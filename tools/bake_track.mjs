// v1.4 D21：烘焙赛道表 → config/track.baked.json（改 track.json / game.track 后运行；sync 与 bv 也依赖它）
// 用法：node tools/bake_track.mjs [--check] [--track <id>|all]
//  · 不带 --track：晨星 config/track.json → config/track.baked.json（与 v1.4 相同）
//  · --track <id>（v2.0e §20.9.3 E3）：config/tracks/<id>.json → config/tracks/<id>.baked.json（不套晨星的 posRatio）；--track all = 晨星 + meta.tracks.defs 全部
//  · --check：只校验现有烘焙文件与当前配置一致、且与运行时计算逐位相同（每条赛道各验一次）
import fs from 'fs';
import { Track, bakeTrack, trackKey } from '../js/core/track.js';
import { applyBalance } from '../js/core/balance.js';
import { prepareConfig, prepareTrackDef } from '../js/core/config.js';
const rd = (n) => JSON.parse(fs.readFileSync(new URL(`../config/${n}.json`, import.meta.url)));
const a = process.argv.slice(2), CHECK = a.includes('--check'), ti = a.indexOf('--track'), sel = ti >= 0 ? a[ti + 1] : null;
const jobs = [];
if (!sel || sel === 'all' || sel === 'morningstar') {
  const cfg = { game: rd('game'), cards: rd('cards'), sets: rd('sets'), track: rd('track'), impl: rd('impl') };
  applyBalance(cfg, rd('balance')); prepareConfig(cfg);
  jobs.push({ id: 'morningstar', def: cfg.track, out: 'track.baked.json' });
}
if (sel && sel !== 'morningstar') {
  const defs = rd('meta').tracks?.defs || {};
  const ids = sel === 'all' ? Object.keys(defs) : [sel];
  for (const id of ids) {
    const f = defs[id]?.file || `tracks/${id}.json`;
    if (!fs.existsSync(new URL('../config/' + f, import.meta.url))) { console.error(`没有赛道文件 config/${f}`); process.exit(2); }
    jobs.push({ id, def: prepareTrackDef(rd(f.replace(/\.json$/, ''))), out: f.replace(/\.json$/, '.baked.json') });
  }
}
let bad = 0;
for (const j of jobs) {
  const b = bakeTrack(new Track(j.def)), out = new URL('../config/' + j.out, import.meta.url);
  if (CHECK) {
    const cur = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out)) : { key: '(无文件)' };
    const same = JSON.stringify(cur) === JSON.stringify(b); if (!same) bad++;
    console.log(same ? `${j.out} OK（${j.id}，key ${b.key}）` : `${j.out} 过期或不一致：文件 key ${cur.key} / 当前 ${trackKey(j.def)} → 运行 node tools/bake_track.mjs${j.id === 'morningstar' ? '' : ' --track ' + j.id}`);
  } else {
    fs.writeFileSync(out, JSON.stringify(b));
    console.log(`写入 config/${j.out}：L=${b.L} N=${b.N} key=${b.key}（${fs.statSync(out).size} 字节）`);
  }
}
if (CHECK) process.exit(bad ? 1 : 0);
