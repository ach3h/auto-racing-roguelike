// v2.0 局外 UI（meta_spec §14；D32 / D34）：五标签（车队 / 比赛 / 联赛 / 星探 / 商店）+ 车手详情 + 赛前预告 / 准备 + 结算 + 赛季结算卡 + 调试面板
// 纯 DOM 覆盖层 #screen-meta（390 宽设计坐标，随 #app 缩放）。美术素材按文件名从 assets/ui/meta/ 取（缺图时用 CSS 占位，见 META_ART）。
import { MetaCore, STAT_KEYS, STAT_CN } from '../meta/core.js';
import { makeStore } from '../meta/store.js';
import { MockAdProvider } from '../meta/ads.js';
import { runMetaRace } from '../meta/runner.js';
import { nextMidnight, nextMonday } from '../meta/util.js';

// 美术替换表：key → assets/ui/meta/<file>；赛车-美术 交付同名文件后自动替换（加载失败保留占位）
export const META_ART = {
  tab_team: 'tab_team.png', tab_race: 'tab_race.png', tab_league: 'tab_league.png', tab_scout: 'tab_scout.png', tab_shop: 'tab_shop.png',
  res_cash: 'res_cash.png', res_scout: 'res_scout_ticket.png', res_bt: 'res_breakthrough.png', res_trophy: 'res_trophy.png', res_star: 'res_star.png', res_xp: 'res_xp.png',
  wx_clear: 'wx_clear.png', wx_overcast: 'wx_overcast.png', wx_rain: 'wx_rain.png', t_cold: 'temp_cold.png', t_normal: 'temp_normal.png', t_hot: 'temp_hot.png',
  league_L4: 'league_L4.png', league_L3: 'league_L3.png', league_L2: 'league_L2.png', league_L1: 'league_L1.png', league_legend: 'league_legend.png',
  prep_partPack: 'prep_partpack.png', prep_startCash: 'prep_startcash.png', repair_1: 'repair_lv1.png', repair_2: 'repair_lv2.png', repair_3: 'repair_lv3.png',
};
const EMO = { tab_team: '🏎', tab_race: '🏁', tab_league: '🏆', tab_scout: '🔭', tab_shop: '🛒', res_cash: '¥', res_scout: '🔭', res_bt: '⬆', res_trophy: '🏆', res_star: '★', res_xp: 'XP', wx_clear: '☀', wx_overcast: '☁', wx_rain: '🌧', t_cold: '❄', t_normal: '🌡', t_hot: '🔥' };
const GRADE_C = { D: '#8a8f99', C: '#3fa34d', B: '#3f7fe0', A: '#e0a020' };
const RAR_C = { N: '#9aa0a8', R: '#3f7fe0', SR: '#a050d0' };
const fmtN = (n) => Math.round(n).toLocaleString('en-US');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export class MetaUI {
  constructor(o) { Object.assign(this, o); this.tab = 'team'; this.art = {}; this.detail = null; }
  async init() {
    const j = (n) => fetch('config/' + n + '.json', { cache: 'no-cache' }).then((r) => r.json());
    [this.M, this.D] = await Promise.all([j('meta'), j('drivers')]);
    this.store = makeStore(this.platform, this.M);
    const save = await this.store.load();
    this.mc = new MetaCore({ meta: this.M, drivers: this.D, game: this.CFG.game, cards: this.CFG.cards, save });
    this.debug = this.Q.get('debug') === '1' || this.M.debug.enabled;
    if (this.mc.s.daily.pending) { this.mc.abandonAttempt(); } // 中途退出：次数已扣，无奖励（§3.1）
    this.mc.rollDay(); this.persist();
    this.ads = new MockAdProvider({ seconds: this.M.ads.mockSeconds, mount: this.$('app') });
    this.root = this.$('screen-meta');
    this.probeArt();
    this.root.addEventListener('click', (e) => this.onClick(e)); this.bindSelects();
    return this;
  }
  probeArt() { for (const [k, f] of Object.entries(META_ART)) { const im = new Image(); im.onload = () => { this.art[k] = im.src; if (this.visible()) this.render(); }; im.src = 'assets/ui/meta/' + f; } }
  ic(k, cls = 'ic') { return this.art[k] ? `<img class="${cls}" src="${this.art[k]}" alt="">` : `<span class="${cls} ph" data-k="${k}">${EMO[k] || ''}</span>`; }
  persist() { this.store.save(this.mc.s); }
  visible() { return this.root && !this.root.classList.contains('hidden'); }
  open(tab) { if (tab) this.tab = tab; this.mc.rollDay(); this.persist(); this.show('screen-meta'); document.body.classList.add('meta-on'); this.render(); if (this.mc.s.pendingSettle) this.showSettle(); }
  close() { document.body.classList.remove('meta-on'); }
  toast(t, bad) { const el = document.createElement('div'); el.className = 'mtoast' + (bad ? ' bad' : ''); el.textContent = t; this.root.appendChild(el); setTimeout(() => el.remove(), 1600); }
  act(r, okMsg) { if (!r.ok) this.toast(r.err, true); else if (okMsg) this.toast(okMsg); this.persist(); this.render(); return r; }

  // ---------- 渲染 ----------
  render() {
    const mc = this.mc, s = mc.s, W = s.wallet;
    const top = `<div class="m-top"><span class="res" data-r="cash">${this.ic('res_cash')}${fmtN(W.cash)}</span><span class="res">${this.ic('res_scout')}${W.scoutTickets}</span><span class="res">${this.ic('res_bt')}${W.breakthroughTickets}</span><span class="res">${this.ic('res_trophy')}${W.trophies}</span><button class="m-x" data-a="home" aria-label="返回标题">✕</button></div>`;
    const body = this[`tab_${this.tab}`]();
    const tabs = [['team', '车队'], ['race', '比赛'], ['league', '联赛'], ['scout', '星探'], ['shop', '商店']].map(([k, n]) => `<button class="m-tab${this.tab === k ? ' on' : ''}" data-tab="${k}">${this.ic('tab_' + k, 'tic')}<b>${n}</b></button>`).join('');
    this.root.innerHTML = `<div class="m-wrap">${top}<div class="m-body" id="m-body">${body}</div><div class="m-tabs">${tabs}</div>${this.debug ? this.debugBar() : ''}</div>${this.detail ? this.driverDetail(this.detail) : ''}`;
  }
  envChip(env) { if (!env) return ''; const E = this.CFG.game.environment; return `<span class="envchip">${this.ic('wx_' + env.weather)}${E.weatherTable[env.weather].label} · ${this.ic('t_' + env.temp)}${E.temperatureTable[env.temp].label} 约 ${env.tempC}°（±3°）${env.change ? ` · 第 ${env.change.atLap} 圈起转雨` : ''}</span>`; }
  leagueBadge(t) { return this.art['league_' + t] ? `<img class="lbadge" src="${this.art['league_' + t]}">` : `<span class="lbadge ph l-${t}">${t}</span>`; }
  driverCard(r, { compact = false } = {}) {
    const mc = this.mc, d = mc.def(r.id), st = mc.stats(r), cap = mc.levelCap(r), need = mc.xpNeed(r.lv);
    const bars = st.map((v, i) => `<div class="sb"><i>${STAT_CN[STAT_KEYS[i]]}</i><span class="bar"><b style="width:${Math.min(100, v)}%"></b>${r.train.pts[i] ? `<em style="left:${Math.min(100, v - r.train.pts[i])}%;width:${r.train.pts[i]}%"></em>` : ''}</span><u>${v.toFixed(0)}</u></div>`).join('');
    const trait = d.envTrait === 'heatHater' ? '<span class="tag hot">怕热</span>' : d.envTrait === 'coldHater' ? '<span class="tag cold">怕冷</span>' : '';
    return `<div class="dcard" style="--gc:${GRADE_C[d.grade]}" data-a="detail" data-id="${r.id}"><div class="dh"><span class="avatar" style="background:${GRADE_C[d.grade]}">${r.id.slice(2)}</span><b>${r.id}</b><span class="grade">${d.grade} 品</span><span class="lv">Lv${r.lv}/${cap}</span><span class="gr">成长 ${mc.revealed(r) ? d.growth : '？'}</span>${trait}</div>
      ${compact ? '' : `<div class="xpbar"><b style="width:${r.lv >= cap ? 100 : Math.min(100, r.xp / need * 100)}%"></b><span>${r.lv >= cap ? '已到等级上限' : `经验 ${r.xp}/${need}`}</span></div>${bars}`}</div>`;
  }
  tab_team() {
    const mc = this.mc, s = mc.s, r = mc.active(), L = s.league, rows = mc.standings(), me = rows.findIndex((x) => x.kind === 'human') + 1, d = s.daily;
    const sk = (s.team.skillSlots[r.id] || [null, null]).map((id, i) => i >= mc.slotsOpen(r) ? `<span class="mslot lock">🔒 Lv${this.M.drivers.skillSlotLevels[i]}</span>` : id ? `<span class="mslot" style="--rc:${RAR_C[mc.skill(id).rar]}">${mc.skill(id).name} Lv${s.skills[id].lv}</span>` : '<span class="mslot empty">＋ 空槽</span>').join('');
    const why = mc.canLevelUp(r);
    const bench = s.team.roster.filter((x) => x.id !== r.id).map((x) => `<button class="bench" data-a="detail" data-id="${x.id}">${x.id} ${mc.def(x.id).grade} Lv${x.lv}</button>`).join('');
    const used = d.attempts.length;
    return `<div class="row1">${this.leagueBadge(L.tier)}<span class="ltxt">${this.M.league.names[L.tier]}<br><small>本周积分 ${rows.find((x) => x.kind === 'human').points} · 第 ${me} 名</small></span>${this.envChip(d.env)}</div>
      <div class="panel"><div class="ph2">出战车手</div>${this.driverCard(r)}<div class="skrow">技能：${sk}</div>
      <div class="btnrow"><button class="mbtn main" data-a="levelup" ${why ? 'disabled' : ''}>升级 ¥${fmtN(mc.levelFee(r.lv))}</button><button class="mbtn" data-a="detail" data-id="${r.id}">训练 / 技能</button></div>${why ? `<div class="hint">${{ cap: '已到等级上限：用突破券提高上限', xp: '经验不足：跑每日挑战获得经验', cash: '奖金不足' }[why]}</div>` : ''}</div>
      <div class="panel"><div class="ph2">今日挑战</div><div class="att">${[1, 2, 3].map((n) => `<span class="${used >= n ? 'done' : ''}">${n === 1 ? '第 1 次 免费' : n === 2 ? '第 2 次 看广告' : '第 3 次起 练习'}${used >= n ? ' ✓' : ''}</span>`).join('')}</div><button class="mbtn main wide" data-tab="race">去比赛</button></div>
      <div class="panel"><div class="ph2">车队席位 ${s.team.roster.length}/${s.team.seats}</div><div class="benchrow">${bench || '<span class="hint">板凳空着 · 去星探挖掘车手</span>'}</div></div>`;
  }
  tab_race() {
    const mc = this.mc, s = mc.s, d = mc.rollDay(), info = mc.attemptInfo(), r = mc.active(), E = this.CFG.game.environment, env = d.env, th = mc.theme();
    const rec = []; if (env.weather === 'rain') rec.push('ES01'); if (env.temp === 'hot') rec.push('ES02'); if (env.temp === 'cold') rec.push('ES03'); if (env.weather !== 'clear' || env.temp !== 'normal') rec.push('ES04');
    const prepOn = this.M.optional.prep && mc.prepAllowed(info.n);
    const prep = prepOn ? Object.entries(this.M.prep.items).map(([k, it]) => `<button class="prep${d.prep === k ? ' sel' : ''}" data-a="prep" data-k="${k}">${this.ic('prep_' + k, 'pic')}<b>${it.name} ¥${it.price}</b><small>${it.desc}</small></button>`).join('') : '<span class="hint">本场不可用赛前准备（只在计入联赛的第 1、2 场可用）</span>';
    const sl = (s.team.skillSlots[r.id] || [null, null]);
    const owned = Object.keys(s.skills);
    const slotSel = [0, 1].map((i) => i >= mc.slotsOpen(r) ? `<span class="mslot lock">🔒 槽 ${i + 1}（Lv${this.M.drivers.skillSlotLevels[i]}）</span>` : `<select class="sksel" data-slot="${i}"><option value="">— 空 —</option>${owned.map((id) => `<option value="${id}" ${sl[i] === id ? 'selected' : ''}>${mc.skill(id).name} Lv${s.skills[id].lv}</option>`).join('')}</select>`).join('');
    const lbl = info.needAd ? `看广告开始第 ${info.n} 次` : info.prize ? `开始第 ${info.n} 次挑战` : `练习赛（第 ${info.n} 次）`;
    return `<div class="panel fc"><div class="ph2">赛前预告 · ${d.dateKey}</div><div class="fcbig">${this.ic('wx_' + env.weather, 'bic')}${this.ic('t_' + env.temp, 'bic')}<span><b>${E.weatherTable[env.weather].label} · ${E.temperatureTable[env.temp].label}</b><br>约 ${env.tempC}°（±3°）${env.change ? `<br>第 ${env.change.atLap} 圈起转雨` : '<br>无变天'}</span></div>
      <div class="hint">本周主题：${th.name} · 联赛 ${s.league.tier}（AI 成长 ${this.M.league.growth[s.league.tier]}）· ${this.M.league.mechText[s.league.tier]}</div>${rec.length ? `<div class="hint rec">推荐技能：${rec.map((id) => mc.skill(id).name + (s.skills[id] ? '' : '（未拥有）')).join(' / ')}</div>` : ''}</div>
      <div class="panel"><div class="ph2">本场奖励 · 第 ${info.n} 次</div><div class="hint">${info.prize ? `奖金 ×${this.M.league.cashMul[s.league.tier]}（P1 ¥${fmtN(this.M.economy.prizeTable[0] * this.M.league.cashMul[s.league.tier])}）` : '无奖金'} · 经验 ${Math.round(info.xpMul * 100)}% · ${info.league ? '计入联赛积分' : '不计联赛'}</div></div>
      <div class="panel"><div class="ph2">出战 ${r.id} · 技能（开赛前可换）</div><div class="skrow">${slotSel}</div></div>
      <div class="panel"><div class="ph2">赛前准备（每场最多 1 件）</div><div class="preprow">${prep}</div></div>
      <button class="mbtn main wide big" data-a="start">${lbl}</button>`;
  }
  tab_league() {
    const mc = this.mc, s = mc.s, L = s.league, C = this.M.league, rows = mc.standings(), th = mc.theme();
    const days = Array.from({ length: 7 }, (_, i) => i);
    const leftH = Math.max(0, Math.ceil((nextMonday(mc.now(), mc.tz) - mc.now()) / 3600000));
    const tb = rows.map((r, i) => `<div class="lr${r.kind === 'human' ? ' me' : ''}"><span class="pos">${i + 1}</span><span class="tm"><i style="background:${r.color || '#ffd23a'}">${r.name.slice(0, 1)}</i>${r.name}</span><span class="days">${days.map((k) => { const x = r.days[k]; return `<b class="${x ? (x.dropped ? 'drop' : '') : 'none'}">${x ? x.points : '·'}</b>`; }).join('')}</span><span class="pt">${r.points}</span></div>`).join('');
    const hist = L.history.slice(0, 3).map((h) => `<div class="hint">${h.seasonKey} ${h.tier} ${h.points} 分 第 ${h.rank} 名 → ${h.moved > 0 ? '升级 ' : h.moved < 0 ? '降级 ' : '留级 '}${h.to}</div>`).join('');
    return `<div class="row1">${this.leagueBadge(L.tier)}<span class="ltxt">${C.names[L.tier]}<br><small>${L.seasonKey} · 距周一结算 ${Math.floor(leftH / 24)} 天 ${leftH % 24} 时${L.protectSeasons > 0 ? ' · 保级保护' : ''}</small></span><span class="envchip">主题：${th.name}</span></div>
      <div class="panel"><div class="lhead"><span>#</span><span>车队</span><span>7 天积分（最好 5 天）</span><span>总分</span></div>${tb}
      <div class="lines"><span class="up">≥ ${C.upLine} 升级</span><span class="down">&lt; ${C.downLine} 降级${L.tier === 'L4' ? '（L4 不降）' : ''}</span></div></div>
      <div class="panel"><div class="ph2">赛季奖励</div><div class="hint">奖金 = 12 × 积分 × 联赛倍率 · ≥90 星探券 · ≥105 再 1 张 · 升级 星探券 + 突破券 · 每 4 赛季 突破券${L.tier === 'L1' ? ' · ≥105 冠军星 1 / ≥115 2 颗' : ''}</div>
      <div class="hint">冠军星 ${L.stars}（累计 ${L.lifetimeStars}）${L.legend ? ' · 传奇榜在榜' : ` · 满 ${C.stars.legendAt} 颗进传奇榜`}</div>${hist}</div>`;
  }
  tab_scout() {
    const mc = this.mc, s = mc.s; mc.expireCandidates();
    const now = Math.floor(mc.now() / 1000);
    const cards = [0, 1, 2].map((i) => {
      const c = mc.candidateAt(i); if (!c) return `<div class="cand empty">空位<br><small>挖掘后出现候选人</small></div>`;
      const d = mc.def(c.id), left = c.locked ? '已锁定' : `${Math.max(0, Math.floor((c.expiresAt - now) / 3600))} 时 ${Math.max(0, Math.floor((c.expiresAt - now) % 3600 / 60))} 分后消失`;
      const trait = d.envTrait === 'heatHater' ? ' · 怕热' : d.envTrait === 'coldHater' ? ' · 怕冷' : '';
      return `<div class="cand${c.locked ? ' locked' : ''}" style="--gc:${GRADE_C[d.grade]}"><div class="cg">${d.grade}</div><b>${d.id}</b><small>${d.archCN}型 · 上限 Lv${d.levelCap}${trait}</small><div class="cst">${d.init.map((v, k) => `<span>${STAT_CN[STAT_KEYS[k]]}<b>${v.toFixed(0)}</b></span>`).join('')}</div><small>成长 ？ · ${left}</small>
        <button class="mbtn main" data-a="sign" data-i="${i}">签约 ¥${fmtN(this.M.scout.signFee[d.grade])}</button><div class="cbtns">${c.locked ? `<button class="mbtn" data-a="unlock">解锁</button>` : `<button class="mbtn" data-a="lock" data-i="${i}">🔒 锁定</button>`}<button class="mbtn ghost" data-a="discard" data-i="${i}">放弃</button></div></div>`;
    }).join('');
    const p = this.M.scout.gradeProbByLeague[s.league.tier];
    return `<div class="panel"><div class="ph2">星探 · 席位 ${s.team.roster.length}/${s.team.seats}${mc.seatPrice() != null ? ` <button class="mbtn sm" data-a="seat">扩建 ¥${fmtN(mc.seatPrice())}</button>` : ''}</div><div class="hint">${s.league.tier} 概率：D ${p.D}% · C ${p.C}% · B ${p.B}% · A ${p.A}%（无保底）· 候选 24 小时消失，锁定 1 名不限时</div></div>
      <div class="cands">${cards}</div>
      <div class="btnrow"><button class="mbtn main" data-a="scout">挖掘 ¥${fmtN(this.M.scout.price)}</button><button class="mbtn" data-a="scoutT" ${s.wallet.scoutTickets ? '' : 'disabled'}>用星探券（${s.wallet.scoutTickets}）</button></div>`;
  }
  tab_shop() {
    const mc = this.mc, s = mc.s, act = s.team.active;
    const eq = new Set((s.team.skillSlots[act] || []).filter(Boolean));
    const grid = this.M.skills.list.map((k) => { const own = s.skills[k.id], c = mc.skillUpCost(k.id); return `<div class="sk" style="--rc:${RAR_C[k.rar]}"><div class="skh"><b>${k.name}</b><i>${k.rar}</i>${eq.has(k.id) ? '<em>装备中</em>' : ''}</div><small>${k.desc}</small><div class="skf"><span>${own ? '★'.repeat(own.lv) + '☆'.repeat(5 - own.lv) : '未拥有'}</span>${c == null ? '<span class="max">满级</span>' : `<button class="mbtn sm main" data-a="buyskill" data-id="${k.id}">${own ? '升级' : '购买'} ¥${fmtN(c)}</button>`}</div></div>`; }).join('');
    const R = this.M.repair, rl = s.team.repairLv, rp = mc.repairPrice();
    return `<div class="panel"><div class="ph2">被动技能（16）· Lv1 60% → Lv5 100% · 账号共用</div><div class="skgrid">${grid}</div></div>
      ${this.M.optional.repair ? `<div class="panel"><div class="ph2">${this.ic('repair_' + Math.max(1, rl), 'pic')}维修团队 Lv${rl}/${R.maxLv}</div><div class="hint">进站时机条绿区 0.20 → ${R.greenWidth.join(' / ')}（与进站老手合计上限 ${R.greenWidthCap}）· 需车手 Lv${R.minDriverLv}</div>${rp != null ? `<button class="mbtn main" data-a="repair">升到 Lv${rl + 1} ¥${fmtN(rp)}</button>` : '<span class="hint">已满级</span>'}</div>` : ''}
      <div class="panel"><div class="ph2">车队席位</div>${mc.seatPrice() != null ? `<button class="mbtn" data-a="seat">扩建第 ${s.team.seats + 1} 席 ¥${fmtN(mc.seatPrice())}</button>` : '<span class="hint">席位已满 8</span>'}</div>`;
  }
  driverDetail(id) {
    const mc = this.mc, s = mc.s, r = mc.entry(id); if (!r) return '';
    const d = mc.def(id), T = this.M.train, eff = mc.trainEffect(r), wk = r.train.weekKey === mc.week() ? r.train.weekCount : 0;
    const tr = STAT_KEYS.map((k, i) => `<button class="mbtn sm" data-a="train" data-id="${id}" data-i="${i}">${STAT_CN[k]} +${eff}</button>`).join('');
    const sl = s.team.skillSlots[id] || [null, null], owned = Object.keys(s.skills);
    const slotSel = [0, 1].map((i) => i >= mc.slotsOpen(r) ? `<span class="mslot lock">🔒 Lv${this.M.drivers.skillSlotLevels[i]}</span>` : `<select class="sksel" data-slot="${i}" data-id="${id}"><option value="">— 空 —</option>${owned.map((k) => `<option value="${k}" ${sl[i] === k ? 'selected' : ''}>${mc.skill(k).name} Lv${s.skills[k].lv}</option>`).join('')}</select>`).join('');
    return `<div class="m-modal" data-a="closedetail"><div class="m-dlg" data-stop="1"><button class="m-x" data-a="closedetail">✕</button>${this.driverCard(r)}
      <div class="ph2">训练（¥${T.price} / 次 · 本周已练 ${wk} 次：前 ${T.fullPerWeek} 次满效、到 ${T.halfUntil} 次 ×${T.halfMul}、之后 ×${T.lowMul} · 终身 ${mc.trainUsed(r).toFixed(1)}/${mc.trainCap(r)}）</div><div class="trrow">${tr}</div>
      <div class="ph2">技能槽</div><div class="skrow">${slotSel}</div>
      <div class="btnrow"><button class="mbtn main" data-a="levelup" data-id="${id}" ${mc.canLevelUp(r) ? 'disabled' : ''}>升级 ¥${fmtN(mc.levelFee(r.lv))}</button><button class="mbtn" data-a="bt" data-id="${id}" ${s.wallet.breakthroughTickets && mc.levelCap(r) < 50 ? '' : 'disabled'}>突破券 上限+5</button></div>
      <div class="btnrow">${id === s.team.active ? '<span class="hint">出战中</span>' : `<button class="mbtn main" data-a="setactive" data-id="${id}">设为出战</button><button class="mbtn ghost" data-a="release" data-id="${id}">放弃（不退费）</button>`}</div></div></div>`;
  }
  debugBar() {
    return `<div class="m-debug"><b>调试</b><button data-a="dbg" data-k="cash">+1万</button><button data-a="dbg" data-k="day">跳 1 天</button><button data-a="dbg" data-k="week">一键加速一周</button><button data-a="dbg" data-k="env">换环境</button><button data-a="dbg" data-k="scoutA">挖 A</button><button data-a="dbg" data-k="xp">+1000经验</button><button data-a="dbg" data-k="reset">重置</button><span id="m-dbg-msg"></span></div>`;
  }
  // ---------- 交互 ----------
  onClick(e) {
    const t = e.target.closest('[data-tab],[data-a]'); if (!t) return;
    if (t.dataset.stop && !e.target.closest('[data-a]')) return;
    const mc = this.mc, a = t.dataset.a, id = t.dataset.id;
    if (t.dataset.tab) { this.tab = t.dataset.tab; this.detail = null; this.render(); return; }
    if (e.target.closest('.m-dlg') && a === 'closedetail' && !e.target.closest('.m-x')) return;
    switch (a) {
      case 'home': this.close(); this.showTitle(); break;
      case 'detail': this.detail = id; this.render(); break;
      case 'closedetail': this.detail = null; this.render(); break;
      case 'levelup': this.act(mc.levelUp(id || mc.s.team.active), '升级成功'); break;
      case 'train': { const r = this.act(mc.train(id, +t.dataset.i)); if (r.ok) this.toast(`训练 +${r.eff}`); break; }
      case 'bt': this.act(mc.useBreakthrough(id), '等级上限 +5'); break;
      case 'setactive': this.act(mc.setActive(id), '已设为出战'); break;
      case 'release': this.detail = null; this.act(mc.release(id), '已放弃'); break;
      case 'buyskill': this.act(mc.buySkill(id), '成功'); break;
      case 'repair': this.act(mc.upgradeRepair(), '维修团队升级'); break;
      case 'seat': this.act(mc.expandSeat(), '席位 +1'); break;
      case 'scout': this.act(mc.scout(), '挖掘完成'); break;
      case 'scoutT': this.act(mc.scout({ ticket: true }), '挖掘完成'); break;
      case 'lock': this.act(mc.lock(+t.dataset.i), '已锁定'); break;
      case 'unlock': this.act(mc.unlock(), '已解锁'); break;
      case 'discard': this.act(mc.discard(+t.dataset.i)); break;
      case 'sign': this.act(mc.sign(+t.dataset.i), '签约成功'); break;
      case 'prep': this.act(mc.setPrep(mc.s.daily.prep === t.dataset.k ? null : t.dataset.k)); break;
      case 'start': this.startDaily(); break;
      case 'settleok': mc.s.pendingSettle = null; this.persist(); this.root.querySelector('.m-settle')?.remove(); break;
      case 'dbg': this.debugAct(t.dataset.k); break;
    }
  }
  bindSelects() {
    this.root.addEventListener('change', (e) => { const sel = e.target.closest('.sksel'); if (!sel) return; this.act(this.mc.equip(sel.dataset.id || this.mc.s.team.active, +sel.dataset.slot, sel.value || null)); });
  }
  async startDaily() {
    const mc = this.mc, info = mc.attemptInfo(); let ad = null;
    if (info.needAd) { ad = await this.ads.show(mc.today()); if (!ad) { this.toast('未看完广告，不能开始第 2 次', true); return; } }
    const r = mc.startAttempt({ adToken: ad }); if (!r.ok) { this.toast(r.err, true); return; }
    this.persist(); this.close(); this.startMetaRace(r.token);
  }
  // 比赛结束（main.showResult 调用）→ 结算面板 HTML
  finish(res) {
    const order = res.order.map((x) => (x.type === 'player' ? '你' : x.name));
    const r = this.mc.submitAttempt({ pos: res.pos, order }); this.persist();
    if (!r.ok) return '';
    return `<div class="m-reward"><b>每日挑战 · 第 ${r.info.n} 次</b><span>${this.ic('res_cash')}奖金 +${fmtN(r.prize)}</span><span>${this.ic('res_xp')}经验 +${r.xp}${r.xpCapped ? '（已到上限）' : ''}</span><span>${r.leaguePoints != null ? `联赛积分 ${r.leaguePoints}（当日最好计入）` : '不计联赛'}</span></div>`;
  }
  showSettle() {
    const h = this.mc.s.pendingSettle; if (!h) return; const C = this.M.league;
    const el = document.createElement('div'); el.className = 'm-settle';
    el.innerHTML = `<div class="m-dlg"><div class="ph2">赛季结算 · ${h.seasonKey}</div><div class="stbig ${h.moved > 0 ? 'up' : h.moved < 0 ? 'down' : ''}">${h.tier} → ${h.to}<br><small>${h.moved > 0 ? '升级！' : h.moved < 0 ? '降级' : '留级'}</small></div><div class="hint">本周 ${h.points} 分 · 第 ${h.rank} 名</div>
      <div class="rw">${this.ic('res_cash')}+${fmtN(h.rewards.cash)} ${h.rewards.scout ? this.ic('res_scout') + '×' + h.rewards.scout : ''} ${h.rewards.bt ? this.ic('res_bt') + '×' + h.rewards.bt : ''} ${h.rewards.trophy ? this.ic('res_trophy') + '×' + h.rewards.trophy : ''} ${h.rewards.stars ? this.ic('res_star') + '×' + h.rewards.stars : ''}</div>
      <div class="hint">下一联赛：${C.names[h.to]} · ${C.mechText[h.to]}</div><button class="mbtn main wide" data-a="settleok">好的</button></div>`;
    this.root.appendChild(el);
  }
  async debugAct(k) {
    const mc = this.mc, msg = (t) => { const m = this.root.querySelector('#m-dbg-msg'); if (m) m.textContent = t; };
    if (k === 'cash') mc.s.wallet.cash += 10000;
    if (k === 'xp') mc.active().xp += 1000;
    if (k === 'day') mc.debugAdvance(nextMidnight(mc.now(), mc.tz) - mc.now() + 60000);
    if (k === 'env') { const W = ['clear', 'overcast', 'rain'], T = ['normal', 'cold', 'hot'], e = mc.s.daily.env; const i = (W.indexOf(e.weather) + (e.temp === 'hot' ? 1 : 0)) % 3; mc.s.debugEnv = { weather: W[(W.indexOf(e.weather) + 1) % 3], temp: T[(T.indexOf(e.temp) + (W.indexOf(e.weather) === 2 ? 1 : 0)) % 3] }; void i; mc.s.daily.env = mc.envFor(mc.s.daily.dateKey, mc.s.league.tier); }
    if (k === 'scoutA') { mc.s.wallet.cash += this.M.scout.price; mc.scout({ force: ['A', null, null] }); }
    if (k === 'reset') { if (!confirm('重置局外存档？')) return; this.mc = new MetaCore({ meta: this.M, drivers: this.D, game: this.CFG.game, cards: this.CFG.cards, save: null }); }
    if (k === 'week') { // 一键加速一周：剩余天每天自动跑 2 场（AI 代跑，无头），然后跳到下周一并结算
      const runOne = () => { const st = mc.startAttempt({ adToken: 'debug' }); if (!st.ok) return; const r = runMetaRace(this.CFG, this.M, st.token, { track: this.TRACK }); mc.submitAttempt(r); };
      const end = nextMonday(mc.now(), mc.tz); let n = 0;
      while (mc.now() < end) {
        mc.rollDay(); while (mc.attemptInfo().n <= 2) { msg(`代跑 ${mc.today()} 第 ${mc.attemptInfo().n} 场…`); await new Promise((r) => setTimeout(r, 0)); runOne(); n++; }
        mc.debugAdvance(nextMidnight(mc.now(), mc.tz) - mc.now() + 60000);
      }
      msg(`已代跑 ${n} 场并结算`);
    }
    this.persist(); this.render(); if (mc.s.pendingSettle) this.showSettle();
  }
}
