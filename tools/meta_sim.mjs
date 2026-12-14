// v2.0 局外成长 · 无头赛季模拟（平衡检查：L4 → L1 爬升速度）+ MetaCore 单元检查
// 用法：node tools/meta_sim.mjs [--progress] [--strategy econ|greedy] [--days 56] [--players 4] [--per-day 2] [--procs 8] [--same-seed] [--json out.json]
//  · 第 2 场默认换种子（P-03 乐观口径）；--same-seed = 第 2 场沿用同种子（悲观口径）
//  · 每个模拟玩家起始周错开（--weekshift 基数，玩家 pl 偏移 (pl*5)%52 周）→ 主题周序列各不相同
//  · --procs N：多进程并行，结束后汇总（第 30 / 90 天联赛分布、逆袭周满分率）
//  · 注意：debug「一键加速一周」代跑用同一种子，不能用来评估升级速度（P-03）
import fs from 'fs';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { Track } from '../js/core/track.js';
import { applyBalance } from '../js/core/balance.js';
import { prepareConfig, prepareTrackDef } from '../js/core/config.js';
import { MetaCore } from '../js/meta/core.js';
import { runMetaRace } from '../js/meta/runner.js';
const rd = (n) => JSON.parse(fs.readFileSync(new URL(`../config/${n}.json`, import.meta.url)));
const CFG = { game: rd('game'), cards: rd('cards'), sets: rd('sets'), track: rd('track'), impl: rd('impl'), trackBaked: (() => { try { return rd('track.baked'); } catch (e) { return null; } })() };
applyBalance(CFG, rd('balance')); prepareConfig(CFG);
const M = rd('meta'), D = rd('drivers'), track = new Track(CFG.track);
const a0 = process.argv.slice(2);
// v2.0e：--set a.b.c=JSON 覆盖 meta 配置（可多次；如 --set league.upLine=106 --set league.countBestDays=4 --set tracks.defs.galeway.growthDeltaByTier.L1=-0.2）；--no-tracks = 关多赛道（晨星对照）
for (let i = 0; i < a0.length; i++) if (a0[i] === '--set') { const [k, v] = a0[i + 1].split('='); const ks = k.split('.'); let o = M; for (const x of ks.slice(0, -1)) o = o[x] = o[x] ?? {}; o[ks[ks.length - 1]] = JSON.parse(v); }
if (a0.includes('--no-tracks') && M.tracks) M.tracks.enabled = false;
const tracks = {}; if (M.tracks && M.tracks.enabled !== false) for (const id in M.tracks.defs) { const f = M.tracks.defs[id].file.replace(/\.json$/, ''); let bk = null; try { bk = rd(f + '.baked'); } catch (e) { bk = null; } tracks[id] = new Track(prepareTrackDef(rd(f), bk)); }
const NOACE = process.argv.includes('--no-ace'), GIVEA = process.argv.includes('--give-a'); // v2.0d：--no-ace 关王牌（对照组）；--give-a 开局送一名 A 级（轮流 DR028 / 029 / 030，Lv1，出战），用来单独看王牌的效果
if (NOACE) M.aces = {};
const a = process.argv.slice(2), opt = (k, d) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : d; };
const SEED = +opt('--seed', 0), PL0 = +opt('--pl0', 0), DAYS = +opt('--days', 56), P = +opt('--players', 4), PER = +opt('--per-day', 2), SAME = a.includes('--same-seed'), PROCS = +opt('--procs', 1);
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
// 策略 econ（默认）：尽量对齐策划名次池模型 tools/meta_econ.py（econ_v2 用 optional='none'、lock=1）的花钱节奏：
//  升级（留出临近升级的费用）> 填技能槽（按 SKILLS 顺序买最便宜的 N → R → SR，+600 余量）/ 升已装备最低级（+1000 余量）> 每周最多 12 次训练（+1500 余量）
//  > 挖掘（累计次数 ≤ 0.3 × 累计奖金 / 1500 + 3，只要比现有最好高一档的候选；钱不够就锁定攒钱，攒钱期间不买技能 / 训练 / 挖掘）
//  > 拥有 A 级后：买齐技能、升满、扩建席位（+3000 余量）。不买赛前准备 / 维修团队。
const ECON_SKILLS = ['PS01', 'PS02', 'PS03', 'PS04', 'PS06', 'PS08', 'PS05', 'PS07', 'PS09', 'PS10', 'PS11', 'PS12', 'ES01', 'ES02', 'ES03', 'ES04'];
const GRI = { D: 0, C: 1, B: 2, A: 3 };
function proj(mc, r) { const d = mc.def(r.id), cap = mc.levelCap(r); return d.init.reduce((a, v, i) => a + Math.min(100, v + d.perLevel[i] * (cap - 1)), 0); }
function equipBest(mc) {
  const act = mc.active(), open = mc.slotsOpen(act), own = Object.entries(mc.s.skills).sort((a, b) => b[1].lv - a[1].lv).map((x) => x[0]).slice(0, open);
  const sl = mc.s.team.skillSlots[act.id] || [null, null];
  for (let i = 0; i < open; i++) if (sl[i] !== own[i]) { mc.equip(act.id, i, null); }
  for (let i = 0; i < open; i++) if (own[i]) mc.equip(act.id, i, own[i]);
}
function spendEcon(mc, st, day) {
  const s = mc.s, M = mc.M;
  const reserve = () => { const a = mc.active(); return a.lv < mc.levelCap(a) && a.xp >= 0.6 * mc.xpNeed(a.lv) ? mc.levelFee(a.lv) : 0; };
  const free = () => s.wallet.cash - reserve();
  const pick = () => {
    const cur = mc.active(), atCap = cur.lv >= mc.levelCap(cur) && s.wallet.breakthroughTickets === 0;
    let best = cur; for (const r of s.team.roster) if (r.lv < mc.levelCap(r) && proj(mc, r) > proj(mc, best)) best = r;
    if (best !== cur && (atCap || proj(mc, best) > proj(mc, cur) * 1.08)) { mc.setActive(best.id); equipBest(mc); }
  };
  for (let k = 0; k < 60; k++) {
    let moved = false; const a = mc.active();
    if (mc.levelUp(a.id).ok) { moved = true; if (mc.slotsOpen(a) > 0) equipBest(mc); if (a.lv === M.drivers.revealLevel) pick(); }
    if (a.lv >= mc.levelCap(a) && s.wallet.breakthroughTickets > 0 && mc.levelCap(a) < 50 && mc.useBreakthrough(a.id).ok) moved = true;
    if (a.lv >= mc.levelCap(a)) pick();
    const saving = !!s.scout.locked, open = mc.slotsOpen(mc.active()), nOwn = Object.keys(s.skills).length;
    if (open > nOwn && nOwn < 16 && !saving) {
      const id = ECON_SKILLS.find((x) => !s.skills[x] && free() >= mc.skillUpCost(x) + (nOwn ? 600 : 0));
      if (id && mc.buySkill(id).ok) { equipBest(mc); moved = true; }
    } else if (!saving) {
      const eq = (s.team.skillSlots[mc.active().id] || []).filter((x) => x && s.skills[x].lv < 5).sort((x, y) => s.skills[x].lv - s.skills[y].lv || mc.skillUpCost(x) - mc.skillUpCost(y));
      if (eq.length && free() >= mc.skillUpCost(eq[0]) + 1000 && mc.buySkill(eq[0]).ok) moved = true;
    }
    const act = mc.active(), wk = act.train.weekKey === mc.week() ? act.train.weekCount : 0;
    if (!saving && mc.trainUsed(act) < mc.trainCap(act) - 1e-6 && free() >= M.train.price + 1500 && wk < M.train.fullPerWeek + (M.train.halfUntil - M.train.fullPerWeek) + 4) {
      const stv = mc.stats(act); let si = 0; for (let i = 1; i < 5; i++) if (stv[i] < stv[si]) si = i;
      if (mc.train(act.id, si).ok) moved = true;
    }
    const bestG = Math.max(...s.team.roster.map((r) => GRI[mc.def(r.id).grade])), wantG = Math.min(3, bestG + 1), lk = s.scout.locked;
    if (lk) {
      const fee = M.scout.signFee[mc.def(lk.id).grade];
      if (free() >= fee) {
        if (s.team.roster.length >= s.team.seats) { const w = s.team.roster.filter((r) => r.id !== s.team.active).sort((x, y) => proj(mc, x) - proj(mc, y))[0]; if (w) mc.release(w.id); }
        if (s.team.roster.length < s.team.seats && mc.sign(lk.slot).ok) { moved = true; pick(); }
      }
    } else if (bestG < 3 && day >= 2 && st.scouts <= 0.3 * (st.earned / M.scout.price) + 3 && (s.wallet.scoutTickets > 0 || free() >= M.scout.price)) {
      if (mc.scout({ ticket: s.wallet.scoutTickets > 0 }).ok) {
        st.scouts++; moved = true;
        let bi = -1; for (let i = 0; i < 3; i++) { const c = mc.candidateAt(i); if (c && GRI[mc.def(c.id).grade] >= wantG && (bi < 0 || GRI[mc.def(c.id).grade] > GRI[mc.def(mc.candidateAt(bi).id).grade])) bi = i; }
        if (bi >= 0) { const fee = M.scout.signFee[mc.def(mc.candidateAt(bi).id).grade]; if (free() >= fee && s.team.roster.length < s.team.seats) { if (mc.sign(bi).ok) pick(); } else mc.lock(bi); }
      }
    }
    if (bestG >= 3 && !saving) {
      const rest = ECON_SKILLS.filter((x) => !s.skills[x]).sort((x, y) => mc.skillUpCost(x) - mc.skillUpCost(y));
      if (rest.length) { if (free() >= mc.skillUpCost(rest[0]) + 3000 && mc.buySkill(rest[0]).ok) moved = true; }
      else { const up = Object.keys(s.skills).filter((x) => mc.skillUpCost(x) != null).sort((x, y) => mc.skillUpCost(x) - mc.skillUpCost(y)); if (up.length && free() >= mc.skillUpCost(up[0]) + 3000 && mc.buySkill(up[0]).ok) moved = true; }
      if (mc.seatPrice() != null && free() >= mc.seatPrice() + 3000 && mc.expandSeat().ok) moved = true;
    }
    if (!moved) break;
  }
}
const STRAT = opt('--strategy', 'econ');
const out = [];
function summarize(all) {
  const N = all.length, at = (w) => { const c = {}; for (const t of all) { const x = t[w - 1]; if (x) c[x.tierAfter] = (c[x.tierAfter] || 0) + 1; } return Object.fromEntries(['L4', 'L3', 'L2', 'L1'].map((k) => [k, +(100 * (c[k] || 0) / N).toFixed(1)])); };
  const cb = {}; for (const t of all) for (const x of t) if (x.theme === 'comeback') { const k = x.tier; (cb[k] = cb[k] || { n: 0, full: 0 }); cb[k].n++; if (x.pts >= 125) cb[k].full++; }
  const all125 = {}; for (const t of all) for (const x of t) { const k = x.theme || '?'; (all125[k] = all125[k] || { n: 0, full: 0 }); all125[k].n++; if (x.pts >= 125) all125[k].full++; }
  // v2.0c：车手品级分布（出战车手 / 车队最高品级），按周
  const GD = { DR000: 'C' }; for (const d of D.drivers) GD[d.id] = d.grade;
  const gAt = (w, f) => { const c = {}; for (const t of all) { const x = t[w - 1]; if (x) { const g = f(x); c[g] = (c[g] || 0) + 1; } } return Object.fromEntries(['D', 'C', 'B', 'A'].map((k) => [k, +(100 * (c[k] || 0) / N).toFixed(1)])); };
  const grades = { activeW4: gAt(4, (x) => GD[x.drv] || D.starter.grade), activeW13: gAt(13, (x) => GD[x.drv] || D.starter.grade), bestW4: gAt(4, (x) => x.best || '?'), bestW13: gAt(13, (x) => x.best || '?') };
  // v2.0d：王牌 / 周星级 / 传奇榜统计（只统计 tier === 'L1' 的周；星是周结算时按那一周的 L1 周分评的）
  const l1 = []; for (const t of all) for (const x of t) if (x.tier === 'L1') l1.push(x);
  const sd = (f) => { const c = [0, 0, 0, 0, 0, 0]; let n = 0; for (const x of l1.filter(f)) { c[Math.min(5, x.st || 0)]++; n++; } return { weeks: n, meanStars: n ? +(c.reduce((q, v, k) => q + v * k, 0) / n).toFixed(2) : null, dist: c.map((v) => +(100 * v / Math.max(1, n)).toFixed(1)), ge1: n ? +(100 * (n - c[0]) / n).toFixed(1) : null, meanPts: n ? +(l1.filter(f).reduce((q, x) => q + (x.pts || 0), 0) / n).toFixed(1) : null }; };
  const aceW = all.reduce((q, t) => q + t.filter((x) => x.ace).length, 0), totW = all.reduce((q, t) => q + t.length, 0);
  const everLeg = all.filter((t) => t.some((x) => x.leg)).length, ever1 = all.filter((t) => t.some((x) => x.tier === 'L1')).length, everStar = all.filter((t) => t.some((x) => x.st > 0)).length;
  const aceStats = { aceActiveWeeks: +(100 * aceW / Math.max(1, totW)).toFixed(1), everA_active: all.filter((t) => t.some((x) => x.ace)).length, l1All: sd(() => true), l1AceActive: sd((x) => x.ace), l1NoAce: sd((x) => !x.ace), everL1: ever1, everAnyStar: everStar, everLegend: everLeg, legendShare: +(100 * everLeg / N).toFixed(1), meanLifetimeStars: +(all.reduce((q, t) => q + (t.length ? t[t.length - 1].life || 0 : 0), 0) / N).toFixed(2) };
  return { players: N, day28_week4: at(4), day91_week13: at(13), grades, aceStats, comebackFull: Object.fromEntries(Object.entries(cb).map(([k, v]) => [k, `${v.full}/${v.n} = ${(100 * v.full / v.n).toFixed(1)}%`])), comebackAll: (() => { const n = Object.values(cb).reduce((x, v) => x + v.n, 0), f = Object.values(cb).reduce((x, v) => x + v.full, 0); return `${f}/${n} = ${(100 * f / Math.max(1, n)).toFixed(1)}%`; })(), fullByTheme: Object.fromEntries(Object.entries(all125).map(([k, v]) => [k, `${(100 * v.full / v.n).toFixed(1)}% (${v.n})`])) };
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
  mc.s.uid = SEED ? `sim${SEED}_${pl}` : 'sim' + pl; // --seed：换一批独立样本（uid → 挖掘随机流；种子 → 比赛），0 = 原口径 const trace = [];
  if (GIVEA) { const id = ['DR028', 'DR029', 'DR030'][pl % 3]; mc.s.team.roster.push({ id, lv: 1, xp: 0, bt: 0, train: { pts: [0, 0, 0, 0, 0], weekKey: null, weekCount: 0 }, revealed: false }); mc.s.team.skillSlots[id] = [null, null]; mc.setActive(id); } const st = { earned: 0, scouts: 0 };
  let wkTheme = null, wkTier = null, wkTrack = null;
  for (let day = 0; day < DAYS; day++) {
    mc.rollDay(); if (day % 7 === 0) { wkTheme = mc.theme().id; wkTier = mc.s.league.tier; wkTrack = mc.trackFor() || 'morningstar'; }
    for (let n = 0; n < PER; n++) {
      const st = mc.startAttempt({ adToken: 'sim' }); if (!st.ok) { console.error(st.err); break; }
      st.token.seed = (st.token.seed + pl * 7919 + SEED * 1000003 + (!SAME && n >= 1 ? 104729 * n : 0)) % 2147483647; // 每个玩家不同种子；第 2 场默认换种子（真实玩家同日同种子，见 P-03）
      const r = runMetaRace(CFG, M, st.token, { track, tracks });
      const sr = mc.submitAttempt(r); if (sr.ok) st.earned += sr.prize || 0;
    }
    if (STRAT === 'greedy') spend(mc); else spendEcon(mc, st, day);
    clock += 86400000; const settle = mc.rollDay() && mc.s.pendingSettle; if (settle) { mc.s.pendingSettle = null; }
    if ((day + 1) % 7 === 0 && a.includes('--progress')) console.error(`[进度] 玩家 ${pl}（${pl - PL0 + 1}/${P}）第 ${day + 1}/${DAYS} 天 ${new Date().toISOString().slice(11, 19)}Z`);
    if ((day + 1) % 7 === 0) { const L = mc.s.league, h = L.history[0]; trace.push({ week: (day + 1) / 7, trk: wkTrack, theme: wkTheme, tier: wkTier, tierAfter: L.tier, pts: h ? h.points : null, moved: h ? h.moved : 0, cash: mc.s.wallet.cash, drv: mc.s.team.active, ace: !!(M.aces && M.aces[mc.s.team.active]), st: h && h.rewards ? h.rewards.stars : 0, cum: mc.s.league.stars, leg: !!mc.s.league.legend, life: mc.s.league.lifetimeStars, best: ['D', 'C', 'B', 'A'][Math.max(...mc.s.team.roster.map((r) => ['D', 'C', 'B', 'A'].indexOf(mc.def(r.id).grade)))], lv: mc.active().lv, f: +mc.fScore(mc.active()).toFixed(3), skills: Object.keys(mc.s.skills).length }); }
  }
  out.push(trace); console.log(`玩家 ${pl}：` + trace.map((t) => `W${t.week} ${t.tier}(${t.pts}${t.moved > 0 ? '↑' : t.moved < 0 ? '↓' : ''}) ${t.drv} Lv${t.lv} f${t.f}`).join(' | '));
}
if (opt('--json')) fs.writeFileSync(opt('--json'), JSON.stringify(out));
if (!a.includes('--child')) console.log(JSON.stringify(summarize(out), null, 1));
}
