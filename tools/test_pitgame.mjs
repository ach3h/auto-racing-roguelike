// v1.3 §6.3.1 / D16 换胎时机小游戏单测：金区即出站 / 绿区 +0.3 s / 绿区外·太早·没点 2.0 s；选卡倒计时暂停；技能禁用；AI 0.7–1.1 s；绿区中心 45–75%
import fs from 'fs';
import { Race } from '../js/core/race.js';
import { AutoPlayer } from '../js/core/autoplayer.js';
import { Track } from '../js/core/track.js';
import { prepareConfig } from '../js/core/config.js';
const rd = (n) => JSON.parse(fs.readFileSync(new URL(`../config/${n}.json`, import.meta.url)));
const cfg = { game: rd('game'), cards: rd('cards'), sets: rd('sets'), track: rd('track'), impl: rd('impl') };
prepareConfig(cfg);
const track = new Track(cfg.track), MG = cfg.game.pit.miniGame;
let fail = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fail++; };
// 跑到玩家停进车位（自动玩家不点）
function toStop(seed) {
  const r = new Race(cfg, { seed, track, startTire: 'M' }), ap = new AutoPlayer(r, { pitGame: 'miss' });
  while (r.phase !== 'done' && !r.pitGame) { ap.tick(); r.step(); r.events.length = 0; }
  return { r, ap };
}
// 从停车到出站的实际时长
function stopLen(r, ap, tapFrac) {
  const p = r.player; let t = 0, tapped = false;
  while (p.pitPhase === 'stop') {
    if (!tapped && tapFrac != null && r.pitGame.t / MG.sweepSec >= tapFrac - 1e-9) { r.input({ type: 'pitTap' }); tapped = true; }
    r.step(); r.events.length = 0; t += 1 / 60;
  }
  return t;
}
const seed = 3, { r: r0 } = toStop(seed), c = r0.pitGame.center;
ok(c >= MG.greenCenterRange[0] && c <= MG.greenCenterRange[1], `绿区中心 ${c.toFixed(3)} ∈ [0.45, 0.75]`);
const cases = [[c, 'perfect', c * MG.sweepSec], [c + 0.012, "perfect", (c + 0.012) * MG.sweepSec], [c - 0.07, 'hit', (c - 0.07) * MG.sweepSec + 0.3], [c + 0.075, "hit", (c + 0.075) * MG.sweepSec + 0.3], [c - 0.13, 'miss', MG.missStationarySec], [0.05, 'miss', MG.missStationarySec], [null, 'miss', MG.missStationarySec]];
for (const [f, want, exp] of cases) {
  const { r, ap } = toStop(seed), T = stopLen(r, ap, f), g = r.pitGames.at(-1);
  ok(g.result === want && Math.abs(T - exp) <= 2 / 60 + 1e-9, `点在 ${f == null ? '（没点）' : (f * 100).toFixed(1) + '%'} → ${g.result}，停车 ${T.toFixed(3)} s（期望 ${want} ≈${exp.toFixed(3)}）`);
}
// 判定边界（直接设指针时刻）：金区 ±3%、绿区 ±10%
for (const [d, want] of [[0.03, 'perfect'], [0.0301, 'hit'], [-0.03, 'perfect'], [0.1, 'hit'], [-0.1, 'hit'], [0.1001, 'miss'], [-0.1001, 'miss']]) {
  const { r } = toStop(seed); if (c + d > 1) continue; r.pitGame.t = (c + d) * MG.sweepSec; r.pitTap();
  ok(r.pitGames.at(-1).result === want, `偏离绿区中心 ${(d * 100).toFixed(2)}% → ${r.pitGames.at(-1).result}（期望 ${want}）`);
}
// 一次机会：点过后再点无效
{ const { r } = toStop(seed); r.pitGame.t = 0.1; const a = r.pitTap(), b = r.pitTap(); ok(a && !b && r.pitGames.length === 1, `一次机会：首点 ${a}，再点 ${b}`); }
// 选卡倒计时暂停 + 技能禁用
{
  const { r } = toStop(seed);
  r.draw.offer = { cards: [], cost: 0, t: 2, n: 1 }; r.cam.active = false;
  for (let i = 0; i < 30; i++) { r.step(); r.events.length = 0; }
  ok(Math.abs(r.draw.offer.t - 2) < 1e-9, `指针走动期间选卡倒计时暂停（0.5 s 后剩 ${r.draw.offer.t.toFixed(3)}）`);
  ok(r.skillsLocked(), '停车换胎期间技能禁用');
  r.build.hand.push(cfg.cards.cards.find((x) => x.type === 'skill')); r.skillCd = 0;
  const before = r.build.hand.length; r.input({ type: 'skill', i: before - 1 }); r.step(); r.events.length = 0;
  ok(r.build.hand.length === before, '停车期间点技能牌无效');
}
// AI 停车时间
{
  const a = []; for (let s = 1; s <= 40; s++) {
    const r = new Race(cfg, { seed: s, track, startTire: 'M' }), ap = new AutoPlayer(r);
    const st = {}; while (r.phase !== 'done') { ap.tick(); r.step(); r.events.length = 0; for (const c of r.cars) if (!c.isPlayer) { if (c.pitPhase === 'stop') st[c.idx] = (st[c.idx] || 0) + 1 / 60; else if (st[c.idx]) { a.push([st[c.idx], c.type]); delete st[c.idx]; } } }
  }
  const ts = a.map((x) => x[0]), mn = Math.min(...ts), mx = Math.max(...ts), mean = (k) => { const q = a.filter((x) => (k ? x[1] === 'aggressive' : x[1] !== 'aggressive')).map((x) => x[0]); return q.reduce((x, y) => x + y, 0) / q.length; };
  ok(mn >= 0.7 - 1e-9 && mx <= 1.1 + 2 / 60, `AI 停车 ${a.length} 次 ∈ [${mn.toFixed(3)}, ${mx.toFixed(3)}] s；激进型均值 ${mean(true).toFixed(3)} < 其他 ${mean(false).toFixed(3)}`);
}
// 进站顺序（§6.3 / §6.3.1）：即将进站倒计时 → 通道内选胎（2 s）→ 车位时机条 → 出站；选胎与时机条不能同时出现
for (const mode of ['quick', 'late', 'timeout']) {
  let overlap = 0, stops = 0, warnOk = 0, warnLen = [], orderBad = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const r = new Race(cfg, { seed, track, startTire: 'M' }), ap = new AutoPlayer(r, { pitGame: 'hit' });
    const inp = r.input.bind(r); r.input = (a) => { if (a.type === 'tire' && mode !== 'quick') return; inp(a); };
    let warnT = 0, sawChoose = false, prevSt = null;
    while (r.phase !== 'done') {
      ap.tick();
      if (mode === 'late' && r.pit.state === 'choose' && r.pit.choiceT <= 0.1) inp({ type: 'tire', c: 'H' });
      r.step(); r.events.length = 0;
      const pg = r.pitGame && r.pitGame.sweeping;
      if (r.pit.state === 'choose' && (pg || r.player.pitPhase === 'stop')) overlap++;
      if (r.pitWarn() != null) warnT += 1 / 60;
      if (r.pit.state === 'choose' && prevSt !== 'choose') { sawChoose = true; if (warnT > 1.0) warnOk++; warnLen.push(warnT); warnT = 0; }
      if (r.player.pitPhase === 'stop' && r.pitGame && r.pitGame.t === 0 && r.pitGame.sweeping) { stops++; if (!sawChoose) orderBad++; sawChoose = false; }
      prevSt = r.pit.state;
    }
  }
  const avgW = warnLen.reduce((a, b) => a + b, 0) / Math.max(1, warnLen.length);
  ok(overlap === 0 && orderBad === 0 && stops > 0 && warnOk === warnLen.length, `进站顺序（选胎 ${mode}）：${stops} 次停车，选胎与时机条重叠 ${overlap} 帧，顺序错误 ${orderBad}，进通道前「即将进站」平均 ${avgW.toFixed(2)} s（${warnOk}/${warnLen.length} 次 >1 s）`);
}
console.log(fail ? `FAIL ${fail}` : 'PASS'); process.exit(fail ? 1 : 0);
