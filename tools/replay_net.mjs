// v1.4 §16.12-4 / D13：联机记录（服务器 netlog.json）无头重放 → 逐 tick（每 hashEveryTicks）哈希比对 + 名次比对
// 用法：node tools/replay_net.mjs <netlog.json> [...更多]
import fs from 'fs';
import { Race } from '../js/core/race.js';
import { loadCfg } from './headless_mp.mjs';

const files = process.argv.slice(2);
const cfg = loadCfg(); let bad = 0;
for (const f of files) {
  const nl = JSON.parse(fs.readFileSync(f, 'utf8')), N = cfg.game.net, spt = N.stepsPerTick || 3;
  const race = new Race(cfg, { seed: nl.seed, laps: nl.laps, net: { ...N, slots: nl.roster } });
  for (const fr of nl.frames) race.pushFrame(fr);
  const want = new Map(nl.hashes.map((x) => [x.n, x.h])); let cmp = 0, mism = 0, first = null, n = 0;
  const drops = nl.frames.reduce((a, fr) => a + (fr.e || []).filter((e) => e.k === 'drop').length, 0), rejoins = nl.frames.reduce((a, fr) => a + (fr.e || []).filter((e) => e.k === 'rejoin').length, 0);
  while (race.phase !== 'done' && n < 200000) {
    for (let k = 0; k < spt; k++) { race.step(); race.events.length = 0; }
    if (want.has(n)) { cmp++; const h = race.stateHash(); if (h !== want.get(n)) { mism++; if (first == null) first = n; } }
    n++;
  }
  const order = race.order.map((c) => c.name), okOrder = !nl.result || JSON.stringify(order) === JSON.stringify(nl.result.order), okFinal = !nl.result || race.stateHash() === nl.result.hash;
  const pass = !mism && okOrder && okFinal && cmp > 0;
  if (!pass) bad++;
  console.log(`${pass ? '✓' : '✗'} ${f.split('/').pop()}：种子 ${nl.seed} · ${nl.laps} 圈 · 帧 ${nl.frames.length}（掉线 ${drops} / 回归 ${rejoins}）· 哈希比对 ${cmp} 次，不一致 ${mism}${first != null ? '（首个 tick ' + first + '）' : ''} · 名次${okOrder ? '一致' : '不一致'} · 终局哈希${okFinal ? '一致 ' + race.stateHash() : '不一致'}`);
}
console.log(bad ? `FAIL（${bad} 份）` : `PASS（${files.length} 份）`); process.exit(bad ? 1 : 0);
