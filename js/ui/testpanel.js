// T-10 测试版作弊面板（只在 BUILD.test 时由 main.js 动态加载；正式版不会请求本文件）
// 入口：首页 / 局外各页右上角的红色「TEST」键；面板一屏不滚动。复用 MetaUI.debugAct（跳 1 天 / 换环境 / 一键跑一周）。
import { MetaCore } from '../meta/core.js';
import { dateKey, weekKey, monthKey, nextMonday } from '../meta/util.js';

const $ = (id) => document.getElementById(id);
const CSS = `
#tp-btn { position: absolute; z-index: 150; right: 4px; top: 6px; width: 44px; height: 22px; border: 2px solid #1D2B53; background: #E8344E; color: #FFF1D8; font: bold 12px/18px "FP12", sans-serif; letter-spacing: 1px; padding: 0; cursor: pointer; box-shadow: 0 2px 0 #1D2B53; display: none; }
#tp-btn.on { display: block; }
#tp-tag.on { display: block; }
#tp-tag { position: absolute; z-index: 150; left: 50%; top: 0; transform: translateX(-50%); display: none; background: rgba(232,52,78,.85); color: #FFF1D8; font: 10px/14px "FP10", "FP12", sans-serif; padding: 0 6px; pointer-events: none; }
#tp { position: absolute; inset: 0; z-index: 160; background: rgba(20,26,48,.72); display: none; font-family: "FP12", sans-serif; }
#tp.on { display: block; }
#tp .tp-card { position: absolute; left: 8px; right: 8px; top: 8px; bottom: 8px; background: #FFF6E0; border: 2px solid #1D2B53; box-shadow: 0 3px 0 #1D2B53; padding: 8px 8px 0; overflow: hidden; }
#tp .tp-hd { display: flex; align-items: center; justify-content: space-between; height: 26px; }
#tp .tp-hd b { font-size: 14px; color: #E8344E; }
#tp .tp-x { width: 56px; height: 26px; border: 2px solid #1D2B53; background: #fff; font: bold 12px "FP12"; cursor: pointer; }
#tp .tp-st { font-size: 10px; line-height: 13px; color: #33406B; margin: 4px 0 2px; font-family: "FP10", "FP12", sans-serif; white-space: pre-line; height: 39px; overflow: hidden; }
#tp .tp-sec { font-size: 10px; color: #7A6F58; margin: 5px 0 2px; font-family: "FP10", "FP12", sans-serif; height: 12px; line-height: 12px; }
#tp .tp-row { display: flex; gap: 4px; height: 30px; margin-bottom: 4px; }
#tp .tp-row button { flex: 1 1 0; min-width: 0; border: 2px solid #1D2B53; background: #fff; color: #1D2B53; font: 12px/1 "FP12", sans-serif; padding: 0 2px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: clip; }
#tp .tp-row button:active { transform: translateY(1px); }
#tp .tp-row button.hot { background: #FFE08A; } #tp .tp-row button.cur { background: #3FB34F; color: #fff; } #tp .tp-row button.warn { background: #FFD3D3; }
#tp .tp-msg { font-size: 10px; height: 14px; line-height: 14px; color: #E8344E; font-family: "FP10", "FP12", sans-serif; overflow: hidden; white-space: nowrap; }
`;
const ROWS = [
  ['资源', [['cashMax', '金钱拉满', 'hot'], ['cash1m', '+100 万'], ['cashSet', '金钱设为…'], ['tickets', '券拉满', 'hot']]],
  ['车手（席位上限 8：出战 + 7 名，同组再点换下一批）', [['gA', 'A 王牌 ×3', 'hot'], ['gB', 'B 组'], ['gC', 'C 组'], ['gD', 'D 组']]],
  [null, [['lvMax', '全员满级', 'hot'], ['trainMax', '属性练满'], ['skillMax', '技能全满+装备'], ['facMax', '席位 / 维修满']]],
  ['联赛', [['t:L4', 'L4'], ['t:L3', 'L3'], ['t:L2', 'L2'], ['t:L1', 'L1'], ['t:legend', '传奇榜']]],
  ['本周星级 / 积分（按星级线写入本周成绩）', [['s:0', '0★'], ['s:1', '1★'], ['s:2', '2★'], ['s:3', '3★'], ['s:4', '4★'], ['s:5', '5★']]],
  [null, [['ptsSet', '本周积分…'], ['starsSet', '累计星…'], ['dayReset', '今日次数清零'], ['env', '换环境']]],
  ['时间', [['day', '跳 1 天'], ['monday', '跳到下周一'], ['settle', '立即结算本周', 'hot'], ['date', '跳到日期…']]],
  [null, [['month', '下月 1 日（减半）'], ['theme', '主题周'], ['week', '代跑一周']]],
  ['下一次星探强制品级', [['f:A', 'A'], ['f:B', 'B'], ['f:C', 'C'], ['f:D', 'D'], ['f:', '取消']]],
  ['存档', [['reset', '重置测试存档', 'warn'], ['close', '关闭']]],
];
const GRADES = { A: ['A'], B: ['B'], C: ['C'], D: ['D'] };

export function installTestPanel({ getMETA, HOME, showTitle }) {
  const app = $('app'); if (!app || $('tp')) return;
  document.documentElement.classList.add('testbuild'); document.title = '【TEST】' + document.title;
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  // 星探强制品级：只在测试版给原型打补丁（一次性，用完清掉）
  const orig = MetaCore.prototype.scout;
  MetaCore.prototype.scout = function (o = {}) { const g = this.s.debugScoutForce; if (g && !o.force) { o = { ...o, force: [g, g, g] }; this.s.debugScoutForce = null; } return orig.call(this, o); };
  const btn = document.createElement('button'); btn.id = 'tp-btn'; btn.textContent = 'TEST'; btn.setAttribute('aria-label', '测试面板'); app.appendChild(btn);
  const tag = document.createElement('div'); tag.id = 'tp-tag'; tag.textContent = 'TEST 测试版'; app.appendChild(tag);
  const el = document.createElement('div'); el.id = 'tp';
  el.innerHTML = `<div class="tp-card"><div class="tp-hd"><b>TEST 测试面板</b><button class="tp-x" data-k="close">关闭</button></div><div class="tp-st" id="tp-st"></div>${ROWS.map(([sec, bs]) => (sec ? `<div class="tp-sec">${sec}</div>` : '') + `<div class="tp-row">${bs.map(([k, t, c]) => `<button data-k="${k}" class="${c || ''}">${t}</button>`).join('')}</div>`).join('')}<div class="tp-msg" id="tp-msg"></div></div>`;
  app.appendChild(el);
  const page = { A: 0, B: 0, C: 0, D: 0 };
  const vis = () => { const t = $('screen-title'), m = $('screen-meta'); const on = (t && !t.classList.contains('hidden')) || (m && !m.classList.contains('hidden')); const b = !!on && document.body.classList.contains('booted'); btn.classList.toggle('on', b); tag.classList.toggle('on', !b); }; // 首页 / 局外：TEST 键；其它画面（加载、赛前、比赛、结算、联机）：顶部居中小标签
  setInterval(vis, 300); vis();
  const msg = (t) => { $('tp-msg').textContent = t; };
  const M = () => getMETA();
  const status = () => {
    const ui = M(); if (!ui) { $('tp-st').textContent = '局外未启用（?meta=0）'; return; }
    const mc = ui.mc, s = mc.s, L = s.league, me = mc.standings().find((r) => r.kind === 'human'), th = mc.theme();
    $('tp-st').textContent = `${mc.today()}（${mc.week()}）· 主题 ${th.name}${s.debugTheme ? '(固定)' : ''} · 偏移 ${Math.round((s.debugOffsetMs || 0) / 864e5)} 天\n${L.legend ? '传奇榜' : L.tier} · 本周 ${me ? me.points : 0} 分 / ${mc.weekStars(me ? me.points : 0)}★ · 累计 ${L.stars}★ · 今日已赛 ${s.daily.attempts.length}\n¥${Math.round(s.wallet.cash).toLocaleString('en-US')} · 星探券 ${s.wallet.scoutTickets} · 突破券 ${s.wallet.breakthroughTickets} · 车手 ${s.team.roster.length}/${s.team.seats}${s.debugScoutForce ? ` · 下次星探 ${s.debugScoutForce}` : ''}`;
    el.querySelectorAll('[data-k^="t:"]').forEach((b) => b.classList.toggle('cur', b.dataset.k === 't:' + (L.legend ? 'legend' : L.tier)));
    el.querySelectorAll('[data-k^="f:"]').forEach((b) => b.classList.toggle('cur', !!s.debugScoutForce && b.dataset.k === 'f:' + s.debugScoutForce));
  };
  const open = () => { el.classList.add('on'); msg(''); status(); };
  const close = () => el.classList.remove('on');
  btn.addEventListener('click', open);
  const after = () => { const ui = M(); if (!ui) return; ui.persist(); if (document.body.classList.contains('meta-on')) { ui.render(); if (ui.mc.s.pendingSettle && !ui.root.querySelector('.m-settle')) ui.showSettle(); } else HOME.refresh(); status(); };
  const entry = (id) => ({ id, lv: 1, xp: 0, bt: 0, train: { pts: [0, 0, 0, 0, 0], weekKey: null, weekCount: 0 }, revealed: false });
  const setRoster = (ui, ids, keepBench) => { const mc = ui.mc, t = mc.s.team; t.seats = ui.M.seats.max; const act = mc.active(); const keep = keepBench ? t.roster.filter((r) => r.id !== act.id && !ids.includes(r.id)) : [];
    const add = ids.filter((id) => id !== act.id).map((id) => mc.entry(id) || entry(id)); const bench = [...add, ...keep].slice(0, t.seats - 1); t.roster = [act, ...bench]; for (const r of t.roster) if (!t.skillSlots[r.id]) t.skillSlots[r.id] = [null, null]; };
  const weekDays = (mc) => { const wk = mc.week(), out = []; for (let k = -6; k <= 6; k++) { const ms = mc.now() + k * 864e5; if (weekKey(ms, mc.tz) === wk) out.push(dateKey(ms, mc.tz)); } return [...new Set(out)].sort(); };
  const setWeekPoints = (ui, P) => { const mc = ui.mc, L = mc.s.league, F = ui.M.league.f1Points, best = ui.M.league.countBestDays, names = ui.M.league.teams.map((t) => t.driver);
    const days = weekDays(mc).slice(0, best), want = Math.max(0, Math.round(P)); L.days = []; L.seasonKey = mc.week();
    // 用不超过 days.length 天的名次凑出 want 分（DP，凑不出取 ≤ want 的最大值）
    let dp = new Map([[0, []]]); for (let d = 0; d < days.length; d++) { const nx = new Map(dp); for (const [sum, picks] of dp) for (let i = 0; i < F.length; i++) { const t = sum + F[i]; if (t <= want && !nx.has(t)) nx.set(t, [...picks, i]); } dp = nx; }
    const bestSum = Math.max(...dp.keys()), picks = dp.get(bestSum);
    picks.forEach((i, j) => { const order = names.slice(); order.splice(i, 0, '你'); L.days.push({ dateKey: days[j], pos: i + 1, points: F[i], order }); });
    const got = L.days.reduce((a, d) => a + d.points, 0); return got; };
  const jumpTo = (mc, targetMs) => { const back = targetMs < mc.now(); mc.s.debugOffsetMs = (mc.s.debugOffsetMs || 0) + (targetMs - mc.now());
    if (back) { const L = mc.s.league; L.seasonKey = mc.week(); L.monthKey = monthKey(mc.now(), mc.tz); L.days = L.days.filter((d) => weekKey(Date.parse(d.dateKey + 'T12:00:00Z'), mc.tz) === mc.week()); } // 往回跳：不触发结算 / 月初减半
    mc.rollDay(); };
  const act = async (k) => {
    const ui = M(); if (k === 'close') { close(); return; }
    if (k === 'reset') { if (!confirm('清空测试版存档（只删 ar.test.* 键，不影响正式版）并重新载入？')) return; const ks = []; for (let i = 0; i < localStorage.length; i++) { const x = localStorage.key(i); if (x && x.startsWith('ar.test.')) ks.push(x); } ks.forEach((x) => localStorage.removeItem(x)); location.reload(); return; }
    if (!ui) { msg('局外未启用'); return; }
    const mc = ui.mc, s = mc.s, W = s.wallet, Mx = ui.M;
    try {
      if (k === 'cashMax') { W.cash = 99999999; msg('金钱 = 99,999,999'); }
      if (k === 'cash1m') { W.cash += 1e6; msg('金钱 +1,000,000'); }
      if (k === 'cashSet') { const v = prompt('金钱设为', String(W.cash)); if (v == null) return; W.cash = Math.max(0, Math.round(+v || 0)); msg('金钱已设置'); }
      if (k === 'tickets') { W.scoutTickets = 99; W.breakthroughTickets = 99; msg('星探券 / 突破券 = 99'); }
      if (k === 'gA') { setRoster(ui, ['DR028', 'DR029', 'DR030'], true); msg('已加入 DR028 / 029 / 030（A 王牌）'); }
      if (/^g[BCD]$/.test(k)) { const g = k[1], ids = Object.values(mc.byId).filter((d) => d.grade === g).map((d) => d.id).filter((id) => id !== mc.active().id); const n = 7, p = page[g] % Math.ceil(ids.length / n); page[g]++; const pick = ids.slice(p * n, p * n + n); setRoster(ui, pick, false); msg(`${g} 组第 ${p + 1} 批：${pick.join(' ')}`); }
      if (k === 'lvMax') { const B = Mx.breakthrough; for (const r of s.team.roster) { const d = mc.def(r.id); r.bt = B.mode === 'levelCap' ? Math.max(0, Math.ceil((Mx.drivers.globalLevelCap - d.levelCap) / B.levelCapStep)) : r.bt; r.lv = mc.levelCap(r); r.xp = 0; r.revealed = true; } msg(`全员满级（上限 Lv${Mx.drivers.globalLevelCap}）`); }
      if (k === 'trainMax') { for (const r of s.team.roster) { const cap = mc.trainCap(r), q = Math.floor(cap / 5); r.train.pts = [0, 1, 2, 3, 4].map((i) => q + (i < cap - q * 5 ? 1 : 0)); } msg('属性训练点加满（终身上限）'); }
      if (k === 'skillMax') { const L = Mx.skills.list.map((x) => x.id); for (const id of L) s.skills[id] = { lv: Mx.skills.maxLv }; s.team.roster.forEach((r, i) => { const n = mc.slotsOpen(r); s.team.skillSlots[r.id] = [n > 0 ? L[(i * 2) % L.length] : null, n > 1 ? L[(i * 2 + 1) % L.length] : null]; }); msg(`技能全部 Lv${Mx.skills.maxLv}，已按开放槽位装备`); }
      if (k === 'facMax') { s.team.seats = Mx.seats.max; s.team.repairLv = Mx.repair.maxLv; msg('席位 8 / 维修团队满级'); }
      if (k.startsWith('t:')) { const t = k.slice(2), L = s.league; L.protectSeasons = 0; if (t === 'legend') { L.tier = 'L1'; L.stars = Math.max(L.stars, Mx.league.stars.legendAt); L.legend = { stars: L.stars, since: mc.week() }; } else { L.tier = t; L.legend = null; } if (s.daily.dateKey) s.daily.env = mc.envFor(s.daily.dateKey, L.tier); msg(`联赛 → ${t === 'legend' ? '传奇榜（L1）' : t}`); }
      if (k.startsWith('s:')) { const n = +k.slice(2), lines = Mx.league.stars.lines, P = n ? lines[n - 1] : Math.max(0, lines[0] - 20); const got = setWeekPoints(ui, P); msg(`本周积分 ${got}（${mc.weekStars(got)}★${s.league.tier === 'L1' ? '' : '，L1 才评星'}）`); }
      if (k === 'ptsSet') { const v = prompt(`本周积分（最好 ${Mx.league.countBestDays} 天，最多 ${Mx.league.countBestDays * Mx.league.f1Points[0]}）`, '100'); if (v == null) return; const got = setWeekPoints(ui, +v || 0); msg(`本周积分 = ${got}`); }
      if (k === 'starsSet') { const v = prompt(`累计星数（≥${Mx.league.stars.legendAt} 进传奇榜）`, String(s.league.stars)); if (v == null) return; const L = s.league; L.stars = Math.max(0, Math.round(+v || 0)); if (L.stars >= Mx.league.stars.legendAt) { L.tier = 'L1'; L.legend = { stars: L.stars, since: (L.legend && L.legend.since) || mc.week() }; } else L.legend = null; msg(`累计 ${L.stars}★`); }
      if (k === 'dayReset') { s.daily.attempts = []; s.daily.pending = null; msg('今日比赛次数已清零'); }
      if (k === 'env' || k === 'day' || k === 'week') { close(); await ui.debugAct(k); status(); if (!document.body.classList.contains('meta-on')) HOME.refresh(); return; }
      if (k === 'monday') { mc.debugAdvance(nextMonday(mc.now(), mc.tz) - mc.now() + 60000); msg(`已到 ${mc.today()}（周一，上周已结算）`); if (s.pendingSettle) { close(); ui.open('team'); } }
      if (k === 'settle') { const rec = mc.settleSeason(mc.week()); msg(`结算：${rec.points} 分 第 ${rec.rank} 名 → ${rec.to}`); close(); if (!document.body.classList.contains('meta-on')) ui.open('league'); }
      if (k === 'date') { const v = prompt('跳到日期（YYYY-MM-DD，或本月第几天：如 1 / 15）', mc.today()); if (v == null) return; let dk = v.trim(); if (/^\d{1,2}$/.test(dk)) dk = mc.today().slice(0, 8) + dk.padStart(2, '0'); if (!/^\d{4}-\d{2}-\d{2}$/.test(dk)) { msg('格式不对'); return; } jumpTo(mc, Date.parse(dk + 'T00:01:00Z') - mc.tz * 60000); msg(`已到 ${mc.today()}`); if (s.pendingSettle) { close(); ui.open('team'); } }
      if (k === 'month') { const d = mc.today(), y = +d.slice(0, 4), m = +d.slice(5, 7), t = Date.UTC(m === 12 ? y + 1 : y, m === 12 ? 0 : m, 1, 0, 1) - mc.tz * 60000; const before = s.league.stars; jumpTo(mc, t); msg(`已到 ${mc.today()}：累计星 ${before} → ${s.league.stars}`); if (s.pendingSettle) { close(); ui.open('team'); } }
      if (k === 'theme') { const ids = [null, ...Mx.league.themes.map((t) => t.id)], i = ids.indexOf(s.debugTheme || null); s.debugTheme = ids[(i + 1) % ids.length]; if (s.daily.dateKey) s.daily.env = mc.envFor(s.daily.dateKey, s.league.tier); msg(`主题周：${s.debugTheme ? mc.theme().name + '（固定）' : '按日期自然'}`); }
      if (k.startsWith('f:')) { s.debugScoutForce = k.slice(2) || null; msg(s.debugScoutForce ? `下一次星探 3 个候选都按 ${s.debugScoutForce} 级出（该级抽光会往下降一档）` : '已取消'); }
    } catch (e) { msg('出错：' + e.message); console.error(e); }
    after();
  };
  el.addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (b) act(b.dataset.k); else if (e.target === el) close(); });
  window.__testpanel = { open, close, act, status };
}
