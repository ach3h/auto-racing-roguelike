// v2.0 局外成长 · 无头赛季模拟（平衡检查：L4 → L1 爬升速度）+ MetaCore 单元检查
// 用法：node tools/meta_sim.mjs [--days 56] [--players 4] [--per-day 2] [--procs 8] [--same-seed] [--json out.json]
//  · 第 2 场默认换种子（P-03 乐观口径）；--same-seed = 第 2 场沿用同种子（悲观口径）
//  · 每个模拟玩家起始周错开（--weekshift 基数，玩家 pl 偏移 (pl*5)%52 周）→ 主题周序列各不相同
//  · --procs N：多进程并行，结束后汇总（第 30 / 90 天联赛分布、逆袭周满分率）
//  · 注意：debug「一键加速一周」代跑用同一种子，不能用来评估升级速度（P-03）
import fs from 'fs';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { Track } from '../js/core/track.js';
import { applyBalance } from '../js/core/balance.js';
import { prepareConfig } from '../js/core/config.js';
import { MetaCore } from '../js/meta/core.js';
import { runMetaRace } from '../js/meta/runner.js';
const rd = (n) => JSON.parse(fs.readFileSync(new URL(`../config/${n}.json`, import.meta.url)));
const CFG = { game: rd('game'), cards: rd('cards'), sets: rd('sets'), track: rd('track'), impl: rd('impl'), trackBaked: (() => { try { return rd('track.baked'); } catch (e) { return null; } })() };
applyBalance(CFG, rd('balance')); prepareConfig(CFG);
const M = rd('meta'), D = rd('drivers'), track = new Track(CFG.track);
const a = process.argv.slice(2), opt = (k, d) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : d; };
const PL0 = +opt('--pl0', 0), DAYS = +opt('--days', 56), P = +opt('--players', 4), PER = +opt('--per-day', 2), SAME = a.includes('--same-seed'), PROCS = +opt('--procs', 1);
const T0 = Date.parse('2026-12-14T02:00:00Z'); // 周一 10:00（UTC+8）
// 简单策略（同 meta_econ 的优先级）：升级 > 技能（槽空时买 / 升） > 维修团队 > 挖掘（钱够签约时） > 签约更高品级 > 训练
function spend(mc) {
  const s = mc.s, act = mc.active();
  for (let k = 0; k < 50 && mc.levelUp(act.id).ok; k++);
  const sl = s.team.skillSlots[act.id], open = mc.slotsOpen(act);
  const prefer = ['PS12', 'PS05', 'PS09', 'PS03', 'PS10', 'PS11'];
  for (let i = 0; i < open; i++) if (!sl[i]) { const id = prefer.find((x) => !sl.includes(x)); if (mc.buySkill(id).ok) mc.equip(act.id, i, id); }
  for (const id of sl.filter(Boolean)) if ((mc.skillUpCost(id) || 1e9) < s.wallet.cash * 0.3) mc.buySkill(id);
  if (mc.repairPrice() && mc.repairPrice() < s.wallet.cash * 0.25) mc.upgradeRepair();
  if (s.wallet.breakthroughTickets > 0 && act.lv >= mc.levelCap(act) && mc.levelCap(act) < 50) mc.useBreakthrough(act.id);
  const cur = mc.def(act.id).grade, rank = { D: 0, C: 1, B: 2, A: 3 };
  for (let i = 0; i < 3; i++) { const c = mc.candidateAt(i); if (!c) continue; const g = mc.def(c.id).grade; if (rank[g] > rank[cur]) { if (s.wallet.cash >= M.scout.signFee[g]) { if (s.team.roster.length >= s.team.seats) { const bench = s.team.roster.find((r) => r.id !== act.id); if (bench) mc.release(bench.id); } if (mc.sign(i).ok) { mc.setActive(c.id); return; } } else if (!s.scout.locked && rank[g] >= 2) mc.lock(i); } }
  if (s.wallet.scoutTickets > 0) mc.scout({ ticket: true }); else if (!s.scout.locked && s.wallet.cash > 4500) mc.scout();
  for (let k = 0; k < 4 && s.wallet.cash > 3000; k++) mc.train(act.id, 4);
}
const out = [];
function summarize(all) {
  const N = all.length, at = (w) => { const c = {}; for (const t of all) { const x = t[w - 1]; if (x) c[x.tierAfter] = (c[x.tierAfter] || 0) + 1; } return Object.fromEntries(['L4', 'L3', 'L2', 'L1'].map((k) => [k, +(100 * (c[k] || 0) / N).toFixed(1)])); };
  const cb = {}; for (const t of all) for (const x of t) if (x.theme === 'comeback') { const k = x.tier; (cb[k] = cb[k] || { n: 0, full: 0 }); cb[k].n++; if (x.pts >= 125) cb[k].full++; }
  const all125 = {}; for (const t of all) for (const x of t) { const k = x.theme || '?'; (all125[k] = all125[k] || { n: 0, full: 0 }); all125[k].n++; if (x.pts >= 125) all125[k].full++; }
  return { players: N, day28_week4: at(4), day91_week13: at(13), comebackFull: Object.fromEntries(Object.entries(cb).map(([k, v]) => [k, `${v.full}/${v.n} = ${(100 * v.full / v.n).toFixed(1)}%`])), comebackAll: (() => { const n = Object.values(cb).reduce((x, v) => x + v.n, 0), f = Object.values(cb).reduce((x, v) => x + v.full, 0); return `${f}/${n} = ${(100 * f / Math.max(1, n)).toFixed(1)}%`; })(), fullByTheme: Object.fromEntries(Object.entries(all125).map(([k, v]) => [k, `${(100 * v.full / v.n).toFixed(1)}% (${v.n})`])) };
}
if (PROCS > 1 && !a.includes('--child')) {
  const per = Math.ceil(P / PROCS), me = fileURLToPath(import.meta.url), res = [];
  let done = 0; const pass = a.filter((x, i) => !['--procs', '--players', '--pl0', '--json'].includes(x) && !['--procs', '--players', '--pl0', '--json'].includes(a[i - 1]));
  for (let i = 0; i < PROCS; i++) {
    const n = Math.min(per, P - i * per); if (n <= 0) continue;
    const ch = spawn(process.execPath, [me, ...pass, '--child', '--players', String(n), '--pl0', String(PL0 + i * per), '--json', `/tmp/metasim_${process.pid}_${i}.json`], { stdio: ['ignore', 'ignore', 'inherit'] });
    ch.on('exit', () => { res[i] = JSON.parse(fs.readFileSync(`/tmp/metasim_${process.pid}_${i}.json`)); fs.unlinkSync(`/tmp/metasim_${process.pid}_${i}.json`); if (++done === Math.ceil(P / per)) { const all = res.flat(); const sm = summarize(all); console.log(JSON.stringify(sm, null, 1)); if (opt('--json')) fs.writeFileSync(opt('--json'), JSON.stringify({ summary: sm, traces: all })); } });
  }
} else {
for (let pl = PL0; pl < PL0 + P; pl++) {
  let clock = T0 + ((pl * 5) % 52 + +opt('--weekshift', 0)) * 7 * 86400000; let mc = new MetaCore({ meta: M, drivers: D, game: CFG.game, cards: CFG.cards, save: null, now: () => clock });
  mc.s.uid = 'sim' + pl; const trace = [];
  let wkTheme = null, wkTier = null;
  for (let day = 0; day < DAYS; day++) {
    mc.rollDay(); if (day % 7 === 0) { wkTheme = mc.theme().id; wkTier = mc.s.league.tier; }
    for (let n = 0; n < PER; n++) {
      const st = mc.startAttempt({ adToken: 'sim' }); if (!st.ok) { console.error(st.err); break; }
      st.token.seed = (st.token.seed + pl * 7919 + (!SAME && n >= 1 ? 104729 * n : 0)) % 2147483647; // 每个玩家不同种子；第 2 场默认换种子（真实玩家同日同种子，见 P-03）
      const r = runMetaRace(CFG, M, st.token, { track });
      mc.submitAttempt(r);
    }
    spend(mc);
    clock += 86400000; const settle = mc.rollDay() && mc.s.pendingSettle; if (settle) { mc.s.pendingSettle = null; }
    if ((day + 1) % 7 === 0) { const L = mc.s.league, h = L.history[0]; trace.push({ week: (day + 1) / 7, theme: wkTheme, tier: wkTier, tierAfter: L.tier, pts: h ? h.points : null, moved: h ? h.moved : 0, cash: mc.s.wallet.cash, drv: mc.s.team.active, lv: mc.active().lv, f: +mc.fScore(mc.active()).toFixed(3), skills: Object.keys(mc.s.skills).length }); }
  }
  out.push(trace); console.log(`玩家 ${pl}：` + trace.map((t) => `W${t.week} ${t.tier}(${t.pts}${t.moved > 0 ? '↑' : t.moved < 0 ? '↓' : ''}) ${t.drv} Lv${t.lv} f${t.f}`).join(' | '));
}
if (opt('--json')) fs.writeFileSync(opt('--json'), JSON.stringify(out));
if (!a.includes('--child')) console.log(JSON.stringify(summarize(out), null, 1));
}
