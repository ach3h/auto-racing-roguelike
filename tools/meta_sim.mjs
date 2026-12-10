// v2.0 局外成长 · 无头赛季模拟（平衡检查：L4 → L1 爬升速度）+ MetaCore 单元检查
// 用法：node tools/meta_sim.mjs [--days 56] [--players 4] [--per-day 2] [--json out.json]
import fs from 'fs';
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
const DAYS = +opt('--days', 56), P = +opt('--players', 4), PER = +opt('--per-day', 2);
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
for (let pl = 0; pl < P; pl++) {
  let clock = T0 + pl * 7 * 86400000 * 0; let mc = new MetaCore({ meta: M, drivers: D, game: CFG.game, cards: CFG.cards, save: null, now: () => clock });
  mc.s.uid = 'sim' + pl; const trace = [];
  for (let day = 0; day < DAYS; day++) {
    mc.rollDay();
    for (let n = 0; n < PER; n++) {
      const st = mc.startAttempt({ adToken: 'sim' }); if (!st.ok) { console.error(st.err); break; }
      st.token.seed = (st.token.seed + pl * 7919) % 2147483647; // 每个模拟玩家用不同种子（真实玩家同日同种子）
      const r = runMetaRace(CFG, M, st.token, { track });
      mc.submitAttempt(r);
    }
    spend(mc);
    clock += 86400000; const settle = mc.rollDay() && mc.s.pendingSettle; if (settle) { mc.s.pendingSettle = null; }
    if ((day + 1) % 7 === 0) { const L = mc.s.league, h = L.history[0]; trace.push({ week: (day + 1) / 7, tier: L.tier, pts: h ? h.points : null, moved: h ? h.moved : 0, cash: mc.s.wallet.cash, drv: mc.s.team.active, lv: mc.active().lv, f: +mc.fScore(mc.active()).toFixed(3), skills: Object.keys(mc.s.skills).length }); }
  }
  out.push(trace); console.log(`玩家 ${pl}：` + trace.map((t) => `W${t.week} ${t.tier}(${t.pts}${t.moved > 0 ? '↑' : t.moved < 0 ? '↓' : ''}) ${t.drv} Lv${t.lv} f${t.f}`).join(' | '));
}
if (opt('--json')) fs.writeFileSync(opt('--json'), JSON.stringify(out, null, 1));
