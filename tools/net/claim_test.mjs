// v1.4 §16.12-5 抢位判定：1000 对（种子 × 起步反应）无头构造服务器帧（与服务器同格式：launch {r, j, rt}），三份 Race（两端客户端 + referee）独立跑，校验：
//  合法起步 |Δd| ≥ 50 ms 时 d 小者必先；|Δd| < 50 ms 时按 rt（先收到者先），rt 相同则种子随机；一人抢跑一人合法（含 1.5 s 自动起步）→ 合法者 100% 第 9 位，
//  抢跑者实际起步 ≥ 对手 + 1 步且吃 ×0.85 · 1.0 s；两人都抢跑 → 离绿灯近者（rt 大）先，否则随机；三份 claim / 哈希一致；起步后 3 s 横向间距 ≥ 1.1 车宽；真人之间无 startPass。
// 用法：node tools/net/claim_test.mjs [N=1000]
import { loadCfg, greenTickFor } from '../headless_mp.mjs';
import { Track } from '../../js/core/track.js';
import { Race, DT } from '../../js/core/race.js';
import { Rng } from '../../js/core/rng.js';

const cfg = loadCfg(), track = new Track(cfg.track), N = +(process.argv[2] || 1000), LC = cfg.game.launch, TMS = 1000 / cfg.game.net.tickHz;
const slots = [{ s: 0, name: 'A', tire: 'M', side: 1 }, { s: 1, name: 'B', tire: 'M', side: -1 }];
const fails = [], cats = {}; let gapMin = Infinity, startPass = 0;
const fail = (i, m) => { if (fails.length < 30) fails.push(`#${i} ${m}`); else fails.length++; };
for (let i = 1; i <= N; i++) {
  const rng = new Rng(i * 7919), cat = ['legalFar', 'legalTieRt', 'legalTieRand', 'oneJump', 'oneJumpAuto', 'bothJump', 'bothJumpTie'][i % 7];
  cats[cat] = (cats[cat] || 0) + 1;
  const gt = greenTickFor(cfg, i), frames = [{ n: gt, i: [], e: [{ k: 'green' }] }];
  const L = [null, null]; // 每人：{ r, j, rt, tick } 或 null（不按 → 1.5 s 自动起步）
  const legal = (r, rt) => ({ k: 'launch', r: Math.round(r), j: 0, rt: rt ?? Math.round(r + 30) });
  if (cat === 'legalFar') { const a = 120 + rng.float() * 700, d = (60 + rng.float() * 400) * (rng.float() < 0.5 ? -1 : 1); L[0] = legal(a); L[1] = legal(Math.max(100, a + d)); if (Math.abs(L[0].r - L[1].r) < 50) L[1].r = L[0].r + 60; }
  else if (cat === 'legalTieRt') { const a = 150 + rng.float() * 500; L[0] = legal(a, 400 + Math.round(rng.float() * 100)); L[1] = legal(a + (rng.float() * 80 - 40), L[0].rt + (rng.float() < 0.5 ? -7 : 9)); }
  else if (cat === 'legalTieRand') { const a = 150 + rng.float() * 500; L[0] = legal(a, 500); L[1] = legal(a + (rng.float() * 60 - 30), 500); }
  else if (cat === 'oneJump' || cat === 'oneJumpAuto') { const jp = rng.float() < 0.5 ? 0 : 1; L[jp] = { k: 'launch', j: 1, rt: -Math.round(50 + rng.float() * 900) }; L[1 - jp] = cat === 'oneJumpAuto' ? null : legal(120 + rng.float() * 1200); }
  else if (cat === 'bothJump') { L[0] = { k: 'launch', j: 1, rt: -Math.round(30 + rng.float() * 900) }; L[1] = { k: 'launch', j: 1, rt: -Math.round(30 + rng.float() * 900) }; if (L[0].rt === L[1].rt) L[1].rt -= 3; }
  else { L[0] = { k: 'launch', j: 1, rt: -200 }; L[1] = { k: 'launch', j: 1, rt: -200 }; }
  L.forEach((a, s) => { if (!a) return; const n = a.j ? gt - 1 - Math.floor(-a.rt / TMS) : gt + 2 + Math.ceil(a.r / TMS); const nn = Math.max(0, n), ex = frames.find((f) => f.n === nn); if (ex) ex.i.push([s, 1, a]); else frames.push({ n: nn, i: [[s, 1, a]], e: [] }); }); // 同一 tick 的输入合进一帧（与服务器一致）
  const run = () => { const r = new Race(cfg, { seed: i, track, net: { ...cfg.game.net, slots }, me: 0 }); for (const f of frames) r.pushFrame(JSON.parse(JSON.stringify(f)));
    let badBuff = [false, false], gmin = Infinity, sp = 0;
    while (!(r.phase === 'race' && r.raceT > 3.5)) { r.step();
      for (const e of r.events) if (e.type === 'pass' && e.start && r.cars[e.by].isPlayer && r.cars[e.on].isPlayer) sp++;
      r.events.length = 0;
      r.slots.forEach((S, k) => { if (S.car.buffs.some((b) => b.src === 'launch' && b.effects.some((x) => x.key === 'speedMul' && Math.abs(x.value - LC.bad.speedMul) < 1e-9) && Math.abs(b.max - LC.bad.durationSec) < 1e-9)) badBuff[k] = true; });
      if (r.phase === 'race' && r.raceT <= 3) { const [A, B] = r.slots.map((S) => S.car); if (Math.abs(A.dist - B.dist) < cfg.track.carLength) gmin = Math.min(gmin, Math.abs(A.lateral - B.lateral) / r.track.carWidth); } }
    return { r, badBuff, gmin, sp }; };
  const x = run(), y = run(), z = run(), c = x.r.grid.claim;
  if (!c) { fail(i, cat + ' 没有 claim'); continue; }
  if (JSON.stringify(c) !== JSON.stringify(y.r.grid.claim) || JSON.stringify(c) !== JSON.stringify(z.r.grid.claim) || x.r.stateHash() !== y.r.stateHash() || x.r.stateHash() !== z.r.stateHash()) fail(i, cat + ' 三份不一致');
  gapMin = Math.min(gapMin, x.gmin); startPass += x.sp;
  const S = x.r.slots, d = S.map((q) => q.launch.d), first = c.first, second = c.second;
  if (cat === 'legalFar') { const exp = d[0] < d[1] ? 0 : 1; if (first !== exp || c.why !== 'react') fail(i, `legalFar d=${d} 先=${first} why=${c.why}`); }
  if (cat === 'legalTieRt') { if (Math.abs(d[0] - d[1]) < 0.05 - 1e-9) { const exp = L[0].rt < L[1].rt ? 0 : 1; if (first !== exp || c.why !== 'recv') fail(i, `tieRt rt=${L[0].rt},${L[1].rt} 先=${first} why=${c.why}`); } }
  if (cat === 'legalTieRand') { if (Math.abs(d[0] - d[1]) < 0.05 - 1e-9 && c.why !== 'rand') fail(i, `tieRand why=${c.why}`); }
  if (cat === 'oneJump' || cat === 'oneJumpAuto') {
    const jp = L[0] && L[0].j ? 0 : 1;
    if (first !== 1 - jp) fail(i, `${cat} 抢跑者 ${jp} 却拿到第 9 位`);
    const tJ = S[jp].car.startDelay, tL = S[1 - jp].car.startDelay;
    if (!(tJ >= tL + DT - 1e-9)) fail(i, `${cat} 抢跑者起步 ${tJ} < 对手 ${tL} + 1 步`);
    if (!x.badBuff[jp]) fail(i, `${cat} 抢跑者没吃 ×${LC.bad.speedMul}·${LC.bad.durationSec}s`);
    if (cat === 'oneJumpAuto' && S[1 - jp].launch.result !== 'auto') fail(i, '自动起步未触发');
  }
  if (cat === 'bothJump') { const exp = L[0].rt > L[1].rt ? 0 : 1; if (first !== exp || c.why !== 'jumpLess') fail(i, `bothJump rt=${L[0].rt},${L[1].rt} 先=${first} why=${c.why}`); if (!x.badBuff[0] || !x.badBuff[1]) fail(i, 'bothJump 未都吃糟糕起步'); }
  if (cat === 'bothJumpTie' && c.why !== 'rand') fail(i, `bothJumpTie why=${c.why}`);
  if (S[second].car.startDelay < S[first].car.startDelay + DT - 1e-9) fail(i, `${cat} 败者起步 ${S[second].car.startDelay} 早于胜者 ${S[first].car.startDelay} + 1 步`);
}
console.log(`抢位 ${N} 对：${JSON.stringify(cats)}`);
console.log(`起步后 3 s 两真人最小横向间距 ${gapMin.toFixed(3)} 车宽（要求 ≥ 1.1）；真人之间 startPass ${startPass} 次（要求 0）`);
if (gapMin < 1.1) fails.push('横向间距 < 1.1 车宽'); if (startPass) fails.push('真人之间触发 startPass');
if (fails.length) { console.log(`FAIL（${fails.length} 项）`); for (const f of fails.slice(0, 30)) console.log('  ' + f); process.exit(1); }
console.log('PASS：判定规则全部满足，三份（两端 + referee）claim 与哈希一致');
