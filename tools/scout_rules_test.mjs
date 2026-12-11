// v2.0c 星探规则测试（meta_spec §8.1 / §8.1.1 / §8.4，决策 V20C-01…12）
// 用法：node tools/scout_rules_test.mjs [--n 20000]   退出码 0 = 全部通过
import fs from 'fs';
import { MetaCore, migrateSave } from '../js/meta/core.js';
import { pickWeighted, mulberry } from '../js/meta/util.js';
const rd = (n) => JSON.parse(fs.readFileSync(new URL(`../config/${n}.json`, import.meta.url)));
const M = rd('meta'), D = rd('drivers'), G = rd('game'), CARDS = rd('cards');
const a = process.argv.slice(2), N = +(a[a.indexOf('--n') + 1] || 0) || 20000;
const GR = ['D', 'C', 'B', 'A'], byG = (g) => D.drivers.filter((d) => d.grade === g).map((d) => d.id);
let fails = 0, passes = 0;
const ok = (c, msg) => { if (c) { passes++; console.log('PASS', msg); } else { fails++; console.log('FAIL', msg); } };
const T0 = Date.parse('2026-12-14T02:00:00Z');
const mk = (uid, save = null) => { const mc = new MetaCore({ meta: M, drivers: D, game: G, cards: CARDS, save, now: () => T0 }); if (uid) mc.s.uid = uid; mc.s.wallet.cash = 1e12; return mc; };
const own = (mc, ids) => { mc.s.team.seats = 99; for (const id of ids) if (!mc.entry(id)) mc.s.team.roster.push({ id, lv: 1, xp: 0, bt: 0, train: { pts: [0, 0, 0, 0, 0], weekKey: null, weekCount: 0 }, revealed: false }); };
// 卡方（df = 正概率品级数 − 1），p = 0.001 临界值
const CRIT = { 1: 10.83, 2: 13.82, 3: 16.27 };
function draws(mc, n, { ticket = false } = {}) {
  const cnt = { D: 0, C: 0, B: 0, A: 0, empty: 0 }, seen = { bad: 0, dup: 0 };
  for (let k = 0; k < n; k++) {
    if (ticket) mc.s.wallet.scoutTickets = 1;
    const r = mc.scout({ ticket }); if (!r.ok) throw new Error(r.err);
    const ids = [];
    for (let i = 0; i < 3; i++) { const c = mc.s.scout.candidates[i]; if (!c) { if (!(mc.s.scout.locked && mc.s.scout.locked.slot === i)) cnt.empty++; continue; } cnt[mc.def(c.id).grade]++; ids.push(c.id); if (mc.entry(c.id)) seen.bad++; }
    if (mc.s.scout.locked) ids.push(mc.s.scout.locked.id);
    if (new Set(ids).size !== ids.length) seen.dup++;
  }
  return { cnt, seen };
}
function chi(cnt, probs) {
  const tot = GR.reduce((s, g) => s + cnt[g], 0), ps = GR.filter((g) => probs[g] > 0), S = ps.reduce((s, g) => s + probs[g], 0);
  let x = 0; for (const g of ps) { const e = tot * probs[g] / S; x += (cnt[g] - e) ** 2 / e; }
  return { x: +x.toFixed(2), df: ps.length - 1, tot, pct: Object.fromEntries(GR.map((g) => [g, +(100 * cnt[g] / tot).toFixed(2)])) };
}

// 1. 配置值
const T = M.scout.gradeProbByLeague;
ok(M.drivers.starterId === 'DR007', '配置 drivers.starterId = DR007');
ok(JSON.stringify(T) === JSON.stringify({ L4: { D: 62, C: 38, B: 0, A: 0 }, L3: { D: 48, C: 34, B: 18, A: 0 }, L2: { D: 38, C: 32, B: 30, A: 0 }, L1: { D: 32, C: 30, B: 32, A: 6 }, legend: { D: 32, C: 30, B: 32, A: 6 } }), '配置 gradeProbByLeague 与需求一致（含 legend）');
ok(M.scout.signFee.D === 1000 && M.scout.signFee.C === 3000 && M.scout.signFee.B === 10000 && M.scout.signFee.A === 30000, '签约费不变 D1000 / C3000 / B10000 / A30000');

// 2. 新存档 / 老存档
{ const mc = mk(); ok(mc.s.team.roster.length === 1 && mc.s.team.roster[0].id === 'DR007' && mc.s.team.active === 'DR007' && mc.def('DR007').grade === 'D', '新存档只给 1 名 D 级 DR007 并设为出战');
  ok(JSON.stringify(Object.keys(mc.s.team.skillSlots)) === '["DR007"]', '新存档技能槽只有 DR007'); }
{ const old = { v: 1, uid: 'old1', team: { seats: 3, active: 'DR000', roster: [{ id: 'DR000', lv: 12, xp: 0, bt: 0, train: { pts: [0, 0, 0, 0, 0] }, revealed: true }, { id: 'DR031', lv: 3, xp: 0, bt: 0, train: { pts: [0, 0, 0, 0, 0] }, revealed: false }], skillSlots: { DR000: ['PS01', null] } }, scout: { candidates: [null, null, null], locked: null, totalRefreshes: 7 } };
  const s = migrateSave(M, JSON.parse(JSON.stringify(old)), T0);
  ok(s.team.active === 'DR000' && s.team.roster.map((r) => r.id).join() === 'DR000,DR031' && s.team.roster[0].lv === 12, '老存档：开局车手 DR000 与已签车手原样保留');
  ok(s.team.skillSlots.DR007 === undefined && s.team.skillSlots.DR000[0] === 'PS01', '老存档：不会被补进 DR007 的空技能槽');
  const mc = mk(null, s); ok(mc.def('DR000') && mc.levelCap(mc.active()) > 0, '老存档：DR000 数据仍可解析（drivers.starter 保留）'); }

// 3. 各联赛分布（统计检验）+ 永不出概率为 0 的品级 + 已拥有不出现 / 候选不重复
const res = {};
for (const key of ['L4', 'L3', 'L2', 'L1', 'legend']) {
  const mc = mk('dist_' + key); mc.s.league.tier = key === 'legend' ? 'L1' : key; if (key === 'legend') mc.s.league.legend = { stars: 5, since: 'x' };
  ok(mc.scoutTableKey() === key, `${key}：取表键 = ${key}`);
  const { cnt, seen } = draws(mc, N); const c = chi(cnt, T[key]); res[key] = c;
  const zeros = GR.filter((g) => !T[key][g]);
  ok(zeros.every((g) => cnt[g] === 0), `${key}：概率为 0 的品级（${zeros.join('/') || '无'}）${N * 3} 个候选位里出现 0 次`);
  ok(c.x < CRIT[c.df], `${key}：卡方 ${c.x} < ${CRIT[c.df]}（df ${c.df}, p=0.001）实测 ${JSON.stringify(c.pct)} vs 表 ${JSON.stringify(T[key])}`);
  ok(seen.bad === 0 && seen.dup === 0 && cnt.empty === 0, `${key}：已拥有车手 0 次出现、候选重复 0 次、空位 0`);
}
// 每次挖掘至少 1 名 A（L1）解析值 16.9%
{ const mc = mk('a3'); mc.s.league.tier = 'L1'; let hit = 0; const n = N; for (let k = 0; k < n; k++) { mc.scout(); if (mc.s.scout.candidates.some((c) => c && mc.def(c.id).grade === 'A')) hit++; }
  const p = hit / n, e = 1 - 0.94 ** 3, sd = Math.sqrt(e * (1 - e) / n); ok(Math.abs(p - e) < 4 * sd, `L1 每次挖掘出 A：实测 ${(100 * p).toFixed(2)}% vs 解析 ${(100 * e).toFixed(1)}%（±4σ）`); }

// 4. 星探券按「使用时」联赛（V20C-09）
{ const mc = mk('tk'); mc.s.league.tier = 'L4'; mc.s.wallet.scoutTickets = 1; mc.s.league.tier = 'L1'; // 在 L4 拿券，升到 L1 后用
  const { cnt } = draws(mc, N, { ticket: true }); const c = chi(cnt, T.L1); ok(cnt.A > 0 && c.x < CRIT[c.df], `星探券用 L1 表：A ${c.pct.A}%，卡方 ${c.x}`);
  const m4 = mk('tk4'); m4.s.league.tier = 'L4'; const r4 = draws(m4, 3000, { ticket: true }); ok(r4.cnt.B + r4.cnt.A === 0, '星探券在 L4 使用：不出 B / A'); }

// 5. 抽光降档只往下（V20C-06）
{ const mc = mk('dn1'); mc.s.league.tier = 'L4'; own(mc, byG('C')); const { cnt } = draws(mc, 3000); ok(cnt.C === 0 && cnt.B === 0 && cnt.A === 0 && cnt.empty === 0, `L4 C 池抽光：全部降到 D（D ${cnt.D}），不往上补 B / A`); }
{ const mc = mk('dn2'); mc.s.league.tier = 'L4'; own(mc, [...byG('C'), ...byG('D')]); const { cnt } = draws(mc, 1000); ok(cnt.B === 0 && cnt.A === 0 && cnt.empty === 3000, `L4 C / D 都抽光：候选位留空（${cnt.empty}），绝不出 B / A`); }
{ const mc = mk('dn3'); mc.s.league.tier = 'L1'; own(mc, byG('A')); const { cnt } = draws(mc, N); const c = chi(cnt, { D: 32, C: 30, B: 38, A: 0 });
  ok(cnt.A === 0 && c.x < CRIT[c.df], `L1 A 抽光：A 并入 B，B ${c.pct.B}%（期望 38%），卡方 ${c.x}`); }
{ const mc = mk('dn4'); mc.s.league.tier = 'L3'; own(mc, byG('B')); const { cnt } = draws(mc, N); const c = chi(cnt, { D: 48, C: 52, B: 0, A: 0 });
  ok(cnt.B === 0 && cnt.A === 0 && c.x < CRIT[c.df], `L3 B 抽光：B 并入 C，C ${c.pct.C}%（期望 52%），不出 A，卡方 ${c.x}`); }
// pickWeighted：权重 0 永不抽中（含 rnd→1 的兜底分支）
{ let bad = 0; const w = { D: 62, C: 38, B: 0, A: 0 }; for (const x of [0, 1e-12, 0.5, 0.62, 0.6199999, 0.999999999, 1 - 2 ** -53]) { const g = pickWeighted(() => x, w); if (!w[g]) bad++; }
  const w2 = { D: 0, C: 0, B: 0, A: 0 }; ok(bad === 0 && pickWeighted(() => 0.9999999, { D: 10, C: 0, B: 0, A: 0 }) === 'D', 'pickWeighted：权重 0 的键永不返回（含 rnd≈1 兜底）');
  const r = mulberry(1); let z = 0; for (let k = 0; k < 2e5; k++) { const g = pickWeighted(r, w); if (!w[g]) z++; } ok(z === 0, 'pickWeighted：20 万次随机抽取，权重 0 出现 0 次'); }

// 6. 已拥有车手不出现（随机持有子集）
{ const mc = mk('own'); mc.s.league.tier = 'L1'; const r = mulberry(7); let bad = 0, dup = 0;
  for (let k = 0; k < 400; k++) { mc.s.team.roster = mc.s.team.roster.slice(0, 1); own(mc, D.drivers.filter(() => r() < 0.4).map((d) => d.id)); const o = draws(mc, 20); bad += o.seen.bad; dup += o.seen.dup; }
  ok(bad === 0 && dup === 0, `随机持有子集 400 组 × 20 次：已拥有出现 ${bad} 次、候选重复 ${dup} 次`); }

// 7. 降级后锁定的 A 保留、可签；已签 A 不受影响（V20C-04）
{ const mc = mk('rel'); mc.s.league.tier = 'L1'; const A = byG('A');
  mc.scout({ force: [A[0], null, null] }); ok(mc.def(mc.s.scout.candidates[0].id).grade === 'A', 'L1 挖到 A 候选'); ok(mc.lock(0).ok, '锁定 A 候选');
  mc.s.league.tier = 'L2'; for (let k = 0; k < 50; k++) mc.scout(); mc.clock = () => T0 + 30 * 86400000; mc.scout();
  ok(mc.s.scout.locked && mc.s.scout.locked.id === A[0], '降到 L2 后挖掘 51 次 + 过 30 天：锁定的 A 仍在');
  const fee0 = mc.s.wallet.cash; const sg = mc.sign(mc.s.scout.locked.slot); ok(sg.ok && mc.entry(A[0]) && fee0 - mc.s.wallet.cash === 30000, '降级后仍可签约锁定的 A（付 3 万）');
  mc.setActive(A[0]); const lv0 = mc.entry(A[0]).lv; mc.entry(A[0]).xp = 1e7; const up = mc.levelUp(A[0]); ok(up.ok && mc.entry(A[0]).lv === lv0 + 1, '已签 A 在 L2 可出战、可升级');
  mc.s.league.tier = 'L3'; ok(mc.entry(A[0]) && mc.s.team.active === A[0], '再降到 L3：已签 A 仍在车队且出战');
  const { cnt } = draws(mc, 2000); ok(cnt.A === 0, 'L3 挖掘不出 A'); }
{ const mc = mk('rel2'); mc.s.league.tier = 'L1'; mc.scout({ force: [byG('A')[1], null, null] }); mc.s.league.tier = 'L2';
  ok(mc.sign(0).ok, '降级后：未锁定的 A 候选在 24 小时内仍可签约'); }
{ const mc = mk('rel3'); mc.s.league.tier = 'L1'; mc.scout({ force: [byG('A')[2], null, null] }); mc.s.league.tier = 'L2'; mc.clock = () => T0 + 25 * 3600000; mc.expireCandidates();
  ok(mc.s.scout.candidates[0] === null, '降级后：未锁定的 A 候选 24 小时到期照常消失'); }

// 8. 提示行（V20C-10）
{ const want = { L4: '本联赛最高出 C 级 · 升到 L3 解锁 B 级', L3: '本联赛最高出 B 级 · 升到 L1 解锁 A 级', L2: '本联赛最高出 B 级 · 升到 L1 解锁 A 级', L1: '本联赛最高出 A 级 · 已是最高品级' };
  for (const t of Object.keys(want)) { const mc = mk('h' + t); mc.s.league.tier = t; const h = mc.scoutHint(); const s = `本联赛最高出 ${h.top} 级 · ${h.next ? `升到 ${h.next.tier} 解锁 ${h.next.grade} 级` : '已是最高品级'}`; ok(s === want[t], `提示行 ${t}：${s}`); } }

fs.mkdirSync(new URL('../../notes/v2/v20c/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('../../notes/v2/v20c/scout_dist.json', import.meta.url), JSON.stringify({ N, slots: N * 3, res }, null, 1));
console.log(`\n${passes} PASS / ${fails} FAIL`); process.exit(fails ? 1 : 0);
