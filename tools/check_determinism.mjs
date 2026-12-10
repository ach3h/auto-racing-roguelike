// 验收 (4)：同种子 + 同输入 ⇒ 结果一致。自动玩家录制输入 → 新建同种子比赛回放输入（不跑自动玩家）→ 比较哈希与名次
import fs from 'fs';
import { Race } from '../js/core/race.js';
import { AutoPlayer, TimedAutoPlayer } from '../js/core/autoplayer.js';
import { Track } from '../js/core/track.js';
import { applyBalance } from '../js/core/balance.js';
import { prepareConfig } from '../js/core/config.js';
const rd = (n) => JSON.parse(fs.readFileSync(new URL(`../config/${n}.json`, import.meta.url)));
const cfg = { game: rd('game'), cards: rd('cards'), sets: rd('sets'), track: rd('track'), impl: rd('impl'), trackBaked: (() => { try { return rd('track.baked'); } catch (e) { return null; } })() };
applyBalance(cfg, rd('balance')); prepareConfig(cfg);
const track = new Track(cfg.track);
const run = (seed, replay, speed, AP = AutoPlayer) => {
  const r = new Race(cfg, { seed, track, startTire: 'M', simSpeed: speed });
  const ap = replay ? null : new AP(r);
  if (replay) r.setReplay(replay);
  while (r.phase !== 'done') { if (ap) ap.tick(); r.step(); r.events.length = 0; }
  return { hash: r.hash(), pos: r.result.pos, order: r.result.order.map((o) => o.name).join(','), inputs: r.inputLog };
};
let ok = 0, n = 0;
for (const [seed, AP] of [[1, AutoPlayer], [42, AutoPlayer], [777, AutoPlayer], [2024, TimedAutoPlayer], [99991, TimedAutoPlayer]]) {
  const a = run(seed, null, 1, AP), b = run(seed, a.inputs, 1), c = run(seed, a.inputs, 8);
  const same = a.hash === b.hash && a.order === b.order && a.hash === c.hash;
  n++; if (same) ok++;
  console.log(`${AP.name} seed ${seed}: 输入 ${a.inputs.length} 条 · 录制 ${a.hash} P${a.pos} · 回放 ${b.hash} P${b.pos} · 8×倍速回放 ${c.hash} → ${same ? '一致' : '不一致'}`);
}
console.log(ok === n ? `PASS ${ok}/${n}` : `FAIL ${ok}/${n}`);
process.exit(ok === n ? 0 : 1);
