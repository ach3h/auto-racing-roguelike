// v2.0 局外 UI（meta_spec §14；D32 / D34）：五标签（车队 / 比赛 / 联赛 / 星探 / 商店）+ 车手详情 + 赛前预告 / 准备 + 结算 + 赛季结算卡 + 调试面板
// 布局与素材按赛车-美术 A23–A31（assets/ui/meta/meta_ui.json、docs/art_asset_format.md §13）：art 网格 195×422，CSS = ×2；奶油纸质底（Y-14）。
// DOM 绝对定位的 sprite（background-image 像素放大）+ 代码叠字（Fusion Pixel 10 / 12px）。多帧 9-slice 用预切单帧 assets/ui/meta/_f/*.png（tools/meta_slice_frames.py）。
import { MetaCore, STAT_KEYS, STAT_CN } from '../meta/core.js';
import { makeStore } from '../meta/store.js';
import { MockAdProvider } from '../meta/ads.js';
import { runMetaRace } from '../meta/runner.js';
import { nextMidnight, nextMonday } from '../meta/util.js';

const U = 'assets/ui/meta/';
const GRADE_C = { D: '#8B94A3', C: '#3FB34F', B: '#2F7DE1', A: '#F0A800' }, GI = { D: 0, C: 1, B: 2, A: 3 };
const GROWTH_C = { A: '#F0A800', B: '#2F7DE1', C: '#3FB34F', D: '#8B94A3', E: '#E0483A', hidden: '#7A6F58' };
const RAR_C = { N: '#8B94A3', R: '#2F7DE1', SR: '#9244D6' };
const TAB_NAMES = [['team', '车队'], ['race', '比赛'], ['league', '联赛'], ['scout', '星探'], ['shop', '商店']];
const ENVICON = { ES01: 'env/weather_rain_16.png', ES02: 'env/temp_hot_16.png', ES03: 'env/temp_cold_16.png', ES04: 'env/weather_clear_16.png' };
const ARCH_CN = { balanced: '均衡', launch: '起步', attack: '超车', defense: '防守', tyre: '护胎', pace: '圈速' };
const fmtN = (n) => Math.round(n).toLocaleString('en-US');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// ---- sprite 助手：art 坐标 ×2 = CSS 坐标；页面容器整体上移 40px（顶栏 20 art），所以 y 用 raw，不再减 ----
const A2 = (n) => n * 2;
function sp(file, fw, fh, n, f, x, y, cls = '', extra = '') { // 单帧 / 横排多帧 sprite（左上 art 坐标）
  return `<i class="sp ${cls}" style="left:${A2(x)}px;top:${A2(y)}px;width:${A2(fw)}px;height:${A2(fh)}px;background-image:url(${U}${file});background-size:${A2(fw * n)}px ${A2(fh)}px;background-position:${-A2(fw * f)}px 0;${extra}"></i>`;
}
function tx(str, x, y, o = {}) { // 文字（逻辑 = CSS 坐标）；o.w 宽度、o.al 对齐、o.c 颜色、o.s 字号、o.b 粗体
  const sz = o.s || 10;
  return `<span class="tx" style="left:${x}px;top:${y}px;${o.w ? `width:${o.w}px;` : ''}text-align:${o.al || 'left'};color:${o.c || '#1D2B53'};font-size:${sz}px;font-family:${sz <= 10 ? 'FP10' : 'FP12'},FP12,sans-serif;${o.b ? 'font-weight:bold;' : ''}${o.css || ''}">${str}</span>`;
}
const BTN = { orange: 'btn_meta_blank_orange_9s', blue: 'btn_meta_blank_blue_9s', green: 'btn_meta_blank_green_9s', cream: 'btn_meta_blank_cream_9s' };
function nbtn(color, label, x, y, w, attrs = '', dis = false) { // 无字 9-slice 按钮（高固定 24 art = 48px；文字 12px 白字 + 藏青描边，奶油键藏青字），x/y/w 为 CSS px
  return `<button class="nbtn ${color}" ${attrs} ${dis ? 'disabled' : ''} style="left:${x}px;top:${y}px;width:${w}px;border-image-source:url(${U}_f/${BTN[color]}_f0.png)"><span>${label}</span></button>`;
}
function cbtn(file, fw, fh, x, y, attrs, dis = false) { // 带字 3 帧按钮（on / pressed / off）：x,y art 坐标，相对父层
  return `<button class="cbtn" ${attrs} ${dis ? 'disabled' : ''} style="left:${A2(x)}px;top:${A2(y)}px;width:${A2(fw)}px;height:${A2(fh)}px;--w:${A2(fw)}px;background-image:url(${U}${file});background-size:${A2(fw * 3)}px ${A2(fh)}px"></button>`;
}
function chip(frame, text, x, y, st = false) { return `<span class="chip${st ? ' st' : ''}" style="${st ? '' : `left:${x}px;top:${y}px;`}border-image-source:url(${U}_f/chip_tag_9s_f${frame}.png)">${text}</span>`; }
const nbg = (cls, src, st = '') => `<i class="nbg ${cls}" style="border-image-source:url(${U}${src});${st}"></i>`;

export class MetaUI {
  constructor(o) { Object.assign(this, o); this.tab = 'team'; this.detail = null; this.selSkill = null; }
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
    this.root.addEventListener('click', (e) => this.onClick(e)); this.bindSelects();
    for (const f of ['res/res_cash_16.png', 'tabbar_195x36.png', 'topbar_meta_195x20.png']) { const im = new Image(); im.src = U + f; } // 预载
    return this;
  }
  persist() { this.store.save(this.mc.s); }
  visible() { return this.root && !this.root.classList.contains('hidden'); }
  open(tab) { if (tab) this.tab = tab; this.mc.rollDay(); this.persist(); this.show('screen-meta'); document.body.classList.add('meta-on'); this.render(); if (this.mc.s.pendingSettle) this.showSettle(); }
  close() { document.body.classList.remove('meta-on'); }
  toast(t, bad) { const el = document.createElement('div'); el.className = 'mtoast' + (bad ? ' bad' : ''); el.textContent = t; this.root.appendChild(el); setTimeout(() => el.remove(), 1600); }
  act(r, okMsg) { if (!r.ok) this.toast(r.err, true); else if (okMsg) this.toast(okMsg); this.persist(); this.render(); return r; }

  // ---------- 渲染 ----------
  render() {
    const mc = this.mc, W = mc.s.wallet, H = this.root.clientHeight || 844, TB = H - 72;
    const sc = this.root.querySelector('#m-body'), keep = sc ? sc.scrollTop : 0, same = sc && this._tabShown === this.tab;
    const body = this[`tab_${this.tab}`]();
    // 顶栏（art 0,0 195×20）：4 个资源格，图标 16 在格左 +1、y=1，数字 12px 粗体
    const cells = [[2, W.cash, 'cash'], [61, W.scoutTickets, 'scout'], [104, W.breakthroughTickets, 'breakthrough'], [147, W.trophies, 'trophy']];
    const top = `<div class="m-top"><i class="sp" style="left:0;top:0;width:390px;height:40px;background-image:url(${U}topbar_meta_195x20.png);background-size:390px 40px"></i>${cells.map(([cx, v, k]) => sp(`res/res_${k}_16.png`, 16, 16, 1, 0, cx + 1, 1) + tx(fmtN(v), A2(cx + 1 + 16 + 2), 9, { c: '#FFF1D8', s: 12, b: 1 })).join('')}</div>`;
    const tabs = `<div class="m-tabbar" style="top:${TB}px"><i class="sp" style="left:0;top:0;width:390px;height:72px;background-image:url(${U}tabbar_195x36.png);background-size:390px 72px"></i>${TAB_NAMES.map(([k, n], i) => { const on = this.tab === k; return (on ? sp('tab_sel_39x34.png', 39, 34, 1, 0, i * 39, 2) : '') + sp(`tab_icon_${k}_16x16x2.png`, 16, 16, 2, on ? 1 : 0, i * 39 + 11, 3) + tx(n, i * 78, 46, { w: 78, al: 'center', c: on ? '#1D2B53' : '#B8C0D8' }) + `<button class="m-tab${on ? ' on' : ''}" data-tab="${k}" aria-label="${n}" style="left:${i * 78}px;top:0;width:78px;height:72px"></button>`; }).join('')}</div>`;
    this.root.innerHTML = `<div class="m-wrap">${top}<div class="m-body" id="m-body" style="top:40px;bottom:72px">${body}</div>${tabs}${this.debug ? this.debugBar() : ''}</div>${this.detail ? this.driverDetail(this.detail) : ''}`;
    if (same) this.root.querySelector('#m-body').scrollTop = keep; this._tabShown = this.tab;
  }
  page(h, inner) { return `<div class="pgin" style="height:${h}px">${inner}</div>`; } // pgin 以 art y=20 为原点：子元素 top 用 (art y − 20) × 2
  // ---------- 车手卡（183×84，art 坐标 (x,y) 为原点 art；返回 HTML，子元素相对卡）----------
  driverCard(r, { x, y, mode = 'team', c = null }) {
    const mc = this.mc, d = mc.def(r.id), st = mc.stats(r), cap = mc.levelCap(r), need = mc.xpNeed(r.lv), gi = GI[d.grade], rev = mc.revealed(r);
    const base = d.init.map((v, i) => Math.min(100, v + d.perLevel[i] * (r.lv - 1)));
    const rows = [19, 27, 35, 43, 51].map((ry, i) => {
      const b = Math.max(0, Math.min(100, base[i])), t = Math.max(0, Math.min(100 - b, st[i] - b)), fl = (v0, v1, k) => v1 > 0.3 ? `<i class="sp fill" style="left:${A2(71) + A2(v0 * 0.79)}px;top:${A2(ry + 1)}px;width:${Math.max(2, A2(v1 * 0.79))}px;height:8px;border-image-source:url(${U}stat_fill_${k}_9s_4x4.png)"></i>` : '';
      return fl(0, b, 'base') + fl(b, t, 'train') + tx(STAT_CN[STAT_KEYS[i]], 92, A2(ry) + 1, { c: '#7A6F58' }) + tx(Math.round(st[i]), 0, A2(ry) + 1, { w: 354, al: 'right', b: 1 });
    }).join('');
    const trait = d.envTrait === 'heatHater' ? chip(1, '怕热', 0, 0, true) : d.envTrait === 'coldHater' ? chip(2, '怕冷', 0, 0, true) : '';
    const head = `<div class="idrow" style="left:92px;top:9px"><b>${r.id}</b>${chip(0, ARCH_CN[d.arch] || d.archCN || '', 0, 0, true)}${trait}</div>`;
    let bottom = '';
    if (mode === 'team') {
      const why = mc.canLevelUp(r);
      bottom = `<i class="sp barslot" style="left:${A2(44)}px;top:${A2(70)}px;width:${A2(60)}px;height:${A2(5)}px;border-image-source:url(${U}bar_slot_9s_12x6.png)"></i>` + (r.lv >= cap || r.xp > 0 ? `<i class="sp fill" style="left:${A2(45)}px;top:${A2(71)}px;width:${Math.max(2, A2(58) * (r.lv >= cap ? 1 : Math.min(1, r.xp / need)))}px;height:6px;border-image-source:url(${U}bar_fill_xp_9s_4x4.png)"></i>` : '')
        + tx(r.lv >= cap ? '已到上限' : `经验 ${r.xp}/${need}`, 90, 128, { c: '#7A6F58' }) + sp('icon_coin_mini_8x8.png', 8, 8, 1, 0, 6, 70) + tx(fmtN(mc.levelFee(r.lv)), 26, 140, { c: '#8A5A00', b: 1 })
        + cbtn('btn_card_upgrade_34x16x3.png', 34, 16, 106, 64, `data-a="levelup" data-id="${r.id}"`, !!why) + cbtn('btn_card_train_34x16x3.png', 34, 16, 142, 64, `data-a="detail" data-id="${r.id}"`);
    } else if (mode === 'scout') {
      const fee = this.M.scout.signFee[d.grade];
      bottom = sp('icon_coin_mini_8x8.png', 8, 8, 1, 0, 6, 70) + tx(fmtN(fee), 26, 140, { c: '#8A5A00', b: 1 })
        + cbtn('btn_card_sign_34x16x3.png', 34, 16, 70, 64, `data-a="sign" data-i="${c.slot}"`) + (c.locked ? cbtn('btn_card_unlock_34x16x3.png', 34, 16, 106, 64, 'data-a="unlock"') : cbtn('btn_card_lock_34x16x3.png', 34, 16, 106, 64, `data-a="lock" data-i="${c.slot}"`)) + cbtn('btn_card_discard_34x16x3.png', 34, 16, 142, 64, `data-a="discard" data-i="${c.slot}"`);
      const left = c.locked ? -1 : c.expiresAt - Math.floor(mc.now() / 1000), hh = Math.floor(left / 3600), mm = Math.floor(left % 3600 / 60), ss = left % 60;
      const frame = c.locked ? 2 : left < 3600 ? 1 : 0, txt = c.locked ? '已锁定' : `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
      bottom += `<span class="pill" style="left:${A2(128)}px;top:${A2(5)}px;width:${A2(50)}px;height:${A2(11)}px">${nbg('pillbg fillp', `_f/pill_countdown_9s_f${frame}.png`)}${sp('icon_clock_7x7.png', 7, 7, 1, 0, 2, 2)}<em style="color:${frame === 2 ? '#8A5A00' : '#FFF1D8'}">${txt}</em></span>` + (c.locked ? sp('badge_locked_20x22.png', 20, 22, 1, 0, 163, -4) : '');
    }
    return `<div class="dcard${mode === 'scout' ? ' scoutc' : ''}" ${mode === 'team' ? `data-a="detail" data-id="${r.id}"` : ''} style="left:${A2(x)}px;top:${A2(y - 20)}px;width:${A2(183)}px;height:${A2(84)}px;background-image:url(${U}driver_card_${d.grade}_183x84.png)">
      <img class="av" src="${U}avatars/avatar_${r.id}_32x32.png" style="left:${A2(6)}px;top:${A2(7)}px" alt="">${sp('grade_tab_15x15x4.png', 15, 15, 4, gi, -3, -3)}${sp('lv_badge_23x11x50.png', 23, 11, 50, Math.min(49, r.lv - 1), 11, 43)}
      ${tx(rev ? `成长 ${d.growth}` : '成长 ？', 10, 114, { w: 66, al: 'center', c: rev ? GROWTH_C[d.growth] : GROWTH_C.hidden, b: rev })}${head}${rows}${bottom}</div>`;
  }
  // ---- 页面级助手：art 坐标（x, y 为整屏 art 坐标，页面容器原点 = art y 20）；文字 tx 用 CSS px ----
  S(file, fw, fh, n, f, x, y, cls = '', ex = '') { return sp(file, fw, fh, n, f, x, y - 20, cls, ex); }
  T(str, ax, ay, o = {}) { return tx(str, A2(ax), A2(ay - 20) + (o.dy || 0), o); }
  box(x, y, w, h) { return `<i class="box" style="left:${A2(x)}px;top:${A2(y - 20)}px;width:${A2(w)}px;height:${A2(h)}px"></i>`; }
  tab_team() {
    const mc = this.mc, s = mc.s, r = mc.active(), L = s.league, rows = mc.standings(), me = rows.findIndex((x) => x.kind === 'human') + 1, d = s.daily, E = this.CFG.game.environment, env = d.env;
    let h = this.S(`league/league_${L.tier}_16.png`, 16, 16, 1, 0, 6, 24) + this.T(this.M.league.names[L.tier] + ' ' + L.tier, 24, 25, { s: 12, b: 1 }) + this.T(`本周 ${rows[me - 1].points} 分 · 第 ${me} 名`, 24, 34, { c: '#7A6F58' });
    h += `<span class="envchip" style="left:${A2(118)}px;top:${A2(24 - 20)}px;width:${A2(71)}px;height:${A2(14)}px">${sp(`env/weather_${env.weather}_16.png`, 16, 16, 1, 0, 3, -1)}${sp(`env/temp_${env.temp}_16.png`, 16, 16, 1, 0, 20, -1)}<em>${E.weatherTable[env.weather].label}·${E.temperatureTable[env.temp].label}</em></span>`;
    h += this.driverCard(r, { x: 6, y: 46, mode: 'team' });
    // 技能面板 (6,134)-(189,172)
    const sk = s.team.skillSlots[r.id] || [null, null], open = mc.slotsOpen(r);
    h += this.box(6, 134, 183, 38);
    const k0 = sk[0] && mc.skill(sk[0]), o0 = sk[0] && s.skills[sk[0]];
    if (open < 1) h += this.S('skill_slot_lock_36.png', 36, 36, 1, 0, 12, 136);
    else if (k0) h += `<button class="skc" data-tab="shop" style="left:${A2(12)}px;top:${A2(136 - 20)}px;width:${A2(36)}px;height:${A2(36)}px">${sp(`skill_frame_${k0.rar}_36x36.png`, 36, 36, 1, 0, 0, 0)}${sp(`skills/skill_${sk[0]}_32.png`, 32, 32, 1, 0, 2, 2)}</button>` + this.T(k0.name, 52, 138, { b: 1, s: 12 }) + this.T(k0.desc, 52, 148, { c: '#7A6F58', w: 126, css: 'line-height:12px;max-height:24px;overflow:hidden' }) + this.S('skill_stars_29x5x6.png', 29, 5, 6, o0.lv, 52, 164);
    else h += `<button class="skc" data-tab="shop" style="left:${A2(12)}px;top:${A2(136 - 20)}px;width:${A2(36)}px;height:${A2(36)}px">${sp('skill_slot_empty_36.png', 36, 36, 1, 0, 0, 0)}</button>` + this.T('空槽：去商店购买并装备技能', 52, 146, { c: '#7A6F58' });
    // 第 2 槽：按美术模板稿放在面板右侧（x=117，36×36；meta_ui.json 的 [52,136] 会压住第 1 槽的技能名 / 描述，见 X-15）
    if (open < 2) h += this.S('skill_slot_lock_36.png', 36, 36, 1, 0, 117, 136) + this.T(`Lv${this.M.drivers.skillSlotLevels[1]}`, 117, 156, { c: '#4E5666', w: 72, al: 'center' });
    else if (sk[1]) h += `<button class="skc" data-tab="shop" style="left:${A2(117)}px;top:${A2(136 - 20)}px;width:${A2(36)}px;height:${A2(36)}px">${sp(`skill_frame_${mc.skill(sk[1]).rar}_36x36.png`, 36, 36, 1, 0, 0, 0)}${sp(`skills/skill_${sk[1]}_32.png`, 32, 32, 1, 0, 2, 2)}</button>`;
    else h += `<button class="skc" data-tab="shop" style="left:${A2(117)}px;top:${A2(136 - 20)}px;width:${A2(36)}px;height:${A2(36)}px">${sp('skill_slot_empty_36.png', 36, 36, 1, 0, 0, 0)}</button>`;
    h += `<button class="skc" data-tab="shop" aria-label="技能商店" style="left:${A2(161)}px;top:${A2(144 - 20)}px;width:${A2(20)}px;height:${A2(20)}px">${sp('skill_slot_empty_20.png', 20, 20, 1, 0, 0, 0)}</button>`;
    // 今日挑战 (6,178)-(189,240)
    const used = d.attempts.length, info = mc.attemptInfo();
    h += this.box(6, 178, 183, 62) + this.T('今日挑战', 12, 182, { b: 1, s: 12 }) + this.T(`固定种子 · ${this.CFG.game.race.laps || 25} 圈`, 12, 183, { c: '#7A6F58', w: 354, al: 'right' });
    [['第 1 次', 0], ['第 2 次', 2], ['练习', 3]].forEach(([n, f0], i) => { h += this.S('icon_attempt_12x12x5.png', 12, 12, 5, used > i ? 1 : f0, 14 + i * 30, 192) + this.T(n, 14 + i * 30 - 12, 206, { w: 72, al: 'center', c: '#7A6F58' }); });
    h += nbtn('orange', info.needAd ? '看广告 · 开始' : info.prize ? '开始挑战' : '练习赛', A2(100), A2(206 - 20), A2(84), 'data-a="start"');
    // 席位
    h += this.T(`车队席位 ${s.team.roster.length} / ${s.team.seats}`, 6, 244, { b: 1 });
    let bx = 6;
    for (const b of s.team.roster.filter((x) => x.id !== r.id)) { const g = mc.def(b.id).grade; h += `<button class="bench" data-a="detail" data-id="${b.id}" style="left:${A2(bx)}px;top:${A2(256 - 20)}px;width:${A2(58)}px;height:${A2(40)}px">${nbg('card fillp', `card_frame_${g}_9s_24x24.png`)}<img src="${U}avatars/avatar_${b.id}_32x32.png" alt=""><b>Lv${b.lv}</b><small>${b.id}</small><u style="color:${GRADE_C[g]}">${g}</u></button>`; bx += 62; }
    for (let k = s.team.roster.length; k < s.team.seats && bx < 190; k++) { h += `<i class="benchempty" style="left:${A2(bx)}px;top:${A2(256 - 20)}px;width:${A2(58)}px;height:${A2(40)}px">＋</i>`; bx += 62; }
    h += this.T('点车手卡进入详情：属性 / 训练 / 突破券 / 技能槽', 6, 300, { c: '#7A6F58' });
    h += nbtn('cream', '返回标题', A2(100), A2(318 - 20), A2(84), 'data-a="home"');
    return this.page(A2(352 - 20), h);
  }
  tab_race() {
    const mc = this.mc, s = mc.s, d = mc.rollDay(), info = mc.attemptInfo(), r = mc.active(), E = this.CFG.game.environment, env = d.env, th = mc.theme();
    const rec = []; if (env.weather === 'rain') rec.push('ES01'); if (env.temp === 'hot') rec.push('ES02'); if (env.temp === 'cold') rec.push('ES03'); if (env.weather !== 'clear' || env.temp !== 'normal') rec.push('ES04');
    let h = this.T(`今日挑战 · ${d.dateKey} · ${th.name}`, 6, 71, { c: '#7A6F58', w: 366 });
    h += `<div class="fcard" style="left:${A2(6)}px;top:${A2(24 - 20)}px;width:${A2(183)}px;height:${A2(44)}px;background-image:url(${U}env/forecast_card_${env.weather}_183x44.png)">${sp(`env/weather_${env.weather}_32.png`, 32, 32, 1, 0, 6, 6)}${sp(`env/temp_${env.temp}_16.png`, 16, 16, 1, 0, 42, 6)}${tx(`${E.weatherTable[env.weather].label} · ${E.temperatureTable[env.temp].label}`, 124, 14, { s: 12, b: 1 })}${tx(`约 ${env.tempC}°（±3°）${env.change ? ` · 第 ${env.change.atLap} 圈起转雨` : ''}`, 124, 40, { c: '#33406B' })}</div>`;
    h += this.T(`联赛 ${s.league.tier} · AI 成长 ${this.M.league.growth[s.league.tier]} · ${this.M.league.mechText[s.league.tier]}`, 6, 82, { c: '#7A6F58', w: 366, css: 'line-height:13px' });
    if (rec.length) { let cx = 6 * 2; h += this.T('推荐', 6, 106, { c: '#7A6F58' }); cx = 56; for (const id of rec) { const k = mc.skill(id); h += chip(3, `${k.name}${s.skills[id] ? '' : '·未拥有'}`, cx, A2(106 - 20) - 4); cx += k.name.length * 10 + 40 + (s.skills[id] ? 0 : 50); } }
    const used = d.attempts.length;
    h += this.box(6, 120, 183, 44);
    [['第 1 次 · 免费 · 有奖金', 0], ['第 2 次 · 看广告 · 有奖金', 2], ['第 3 次起 · 练习 · 仅经验', 3]].forEach(([n, f0], i) => { h += this.S('icon_attempt_12x12x5.png', 12, 12, 5, used > i ? 1 : f0, 12, 124 + i * 12) + this.T(n + (used > i ? ' ✓' : ''), 30, 126 + i * 12, { c: used > i ? '#7A6F58' : '#1D2B53' }); });
    h += this.T(`本场第 ${info.n} 次`, 120, 124, { b: 1, w: 66, al: 'right', s: 12 }) + this.T(info.prize ? `奖金 ×${this.M.league.cashMul[s.league.tier]}` : '无奖金', 120, 136, { w: 66, al: 'right' }) + this.T(`经验 ${Math.round(info.xpMul * 100)}%`, 120, 146, { w: 66, al: 'right' }) + this.T(info.league ? '计入联赛' : '不计联赛', 120, 156, { w: 66, al: 'right', c: info.league ? '#1E7A3A' : '#7A6F58' });
    const sl = s.team.skillSlots[r.id] || [null, null], owned = Object.keys(s.skills);
    const sel = [0, 1].map((i) => i >= mc.slotsOpen(r) ? `<span class="lockslot">🔒 槽${i + 1} · Lv${this.M.drivers.skillSlotLevels[i]}</span>` : `<select class="sksel" data-slot="${i}"><option value="">— 空 —</option>${owned.map((id) => `<option value="${id}" ${sl[i] === id ? 'selected' : ''}>${mc.skill(id).name} Lv${s.skills[id].lv}</option>`).join('')}</select>`).join('');
    h += this.T(`出战 ${r.id} · 技能（开赛前可换）`, 6, 172, { b: 1 }) + `<div class="skrow" style="left:12px;top:${A2(184 - 20)}px">${sel}</div>`;
    const prepOn = this.M.optional.prep && mc.prepAllowed(info.n);
    h += this.T('赛前准备（每场最多 1 件）', 6, 208, { b: 1 });
    if (prepOn) h += Object.entries(this.M.prep.items).map(([k, it], i) => `<button class="prep${d.prep === k ? ' sel' : ''}" data-a="prep" data-k="${k}" style="left:${A2(6 + i * 92)}px;top:${A2(218 - 20)}px;width:${A2(91)}px;height:${A2(36)}px">${nbg('card fillp', `card_frame_${d.prep === k ? 'A' : 'D'}_9s_24x24.png`)}${sp(`res/prep_${k === 'partPack' ? 'partpack' : 'startcash'}_32.png`, 32, 32, 1, 0, 5, 2)}<b>${it.name}</b><small>¥${it.price}</small></button>`).join('');
    else h += this.T('本场不可用（仅计入联赛的第 1、2 场）', 6, 224, { c: '#7A6F58' });
    const R = this.M.repair; h += (s.team.repairLv > 0 ? this.S(`res/repair_lv${s.team.repairLv}_16.png`, 16, 16, 1, 0, 6, 262) : '') + this.T(`维修团队 Lv${s.team.repairLv}：进站绿区 ${s.team.repairLv ? R.greenWidth[s.team.repairLv - 1] : 0.2}`, s.team.repairLv > 0 ? 26 : 6, 266, { c: '#7A6F58' });
    h += nbtn('orange', info.needAd ? `看广告开始第 ${info.n} 次` : info.prize ? `开始第 ${info.n} 次挑战` : `练习赛（第 ${info.n} 次）`, A2(6), A2(284 - 20), A2(183), 'data-a="start"');
    return this.page(A2(316 - 20), h);
  }
  tab_league() {
    const mc = this.mc, s = mc.s, L = s.league, C = this.M.league, rows = mc.standings(), th = mc.theme();
    const leftH = Math.max(0, Math.ceil((nextMonday(mc.now(), mc.tz) - mc.now()) / 3600000));
    let h = this.S(`league/league_${L.tier}_32.png`, 32, 32, 1, 0, 8, 24) + this.T(C.names[L.tier], 48, 24, { s: 24, b: 1 });
    if (L.protectSeasons > 0) h += this.S('icon_protect_10x11.png', 10, 11, 1, 0, 100, 27) + this.T('升级保护', 112, 28, { c: '#1A4A8F' });
    h += `<span class="chip" style="left:${A2(133)}px;top:${A2(44 - 20)}px;border-image-source:url(${U}_f/chip_tag_9s_f3.png)">${th.name}</span>`;
    h += this.T(`${L.seasonKey} · 距周一结算 ${Math.floor(leftH / 24)} 天 ${leftH % 24} 时`, 48, 45, { c: '#7A6F58' });
    const hy = 64; h += this.T('名次', 6, hy, { c: '#7A6F58', w: 48, al: 'center' }) + this.T('车队', 35, hy, { c: '#7A6F58' }) + ['一', '二', '三', '四', '五', '六', '日'].map((t, k) => this.T(t, 96 + k * 10 - 1, hy, { c: '#7A6F58', w: 22, al: 'center' })).join('') + this.T('总分', 6, hy, { c: '#7A6F58', al: 'right', w: 366 });
    const mondayMs = nextMonday(mc.now(), mc.tz) - 7 * 86400000, dayKeys = Array.from({ length: 7 }, (_, k) => new Date(mondayMs + k * 86400000 + mc.tz * 60000).toISOString().slice(0, 10)), today = mc.today();
    const up = C.upLine, down = C.downLine;
    rows.forEach((r, i) => {
      const ry = 74 + i * 20, hum = r.kind === 'human';
      h += nbg('row', `_f/league_row_9s_f${hum ? 2 : i % 2}.png`, `left:${A2(6)}px;top:${A2(ry - 20)}px;width:${A2(183)}px;height:${A2(20)}px`);
      h += this.T(i + 1, 6, ry, { w: 48, al: 'center', b: 1, s: 12, dy: 9 }) + `<img class="sp" src="${U}${hum ? 'league/team_player_18.png' : `league/team_${r.id}_18.png`}" style="left:44px;top:${A2(ry - 20) + 11}px;width:18px;height:18px" alt="">` + this.T(esc(r.name), 35, ry + 2, { w: 120, css: 'white-space:nowrap;overflow:hidden', dy: 0 }) + this.T(esc(r.driverRef || ''), 35, ry + 11, { c: '#7A6F58', w: 120, css: 'white-space:nowrap;overflow:hidden' });
      for (let k = 0; k < 7; k++) {
        const x = r.days.find((q) => q.dateKey === dayKeys[k]); let f = 0, t = '';
        if (dayKeys[k] > today) f = 0; else if (x && x.pos > 0) { f = x.dropped ? 2 : dayKeys[k] === today ? 3 : 1; t = x.points; } else f = dayKeys[k] === today ? 3 : 4;
        h += this.S('league_day_9x9x5.png', 9, 9, 5, f, 96 + k * 10, ry + 5) + (t !== '' ? this.T(t, 96 + k * 10 - 3, ry + 7, { w: 30, al: 'center', c: x.dropped ? '#8B94A3' : dayKeys[k] === today ? '#B9540A' : '#1D2B53', css: 'font-size:10px;margin-left:-2px' }) : '');
      }
      h += this.T(r.points, 6, ry + 4, { al: 'right', w: 366, s: 12, b: 1 });
      const nxt = rows[i + 1];
      if (nxt && r.points >= up && nxt.points < up) h += this.S('league_line_up_183x7.png', 183, 7, 1, 0, 6, ry + 20 - 4) + this.T(`${up} 升级`, 6, ry + 20 - 4, { al: 'right', w: 366, c: '#1E7A3A', dy: -1 });
      if (nxt && r.points >= down && nxt.points < down) h += this.S('league_line_down_183x7.png', 183, 7, 1, 0, 6, ry + 20 - 4) + this.T(`${down} 降级`, 6, ry + 20 - 4, { al: 'right', w: 366, c: '#B02A1E', dy: -1 });
    });
    const by = 74 + 10 * 20 + 6;
    h += this.box(6, by, 183, 52) + this.T('赛季奖励', 12, by + 4, { b: 1 }) + this.T(`奖金 12×积分×${C.cashMul[L.tier]} · ≥90 星探券 · ≥105 再 1 张 · 升级 星探券+突破券 · 每 4 赛季 突破券`, 12, by + 14, { w: 350, c: '#33406B', css: 'line-height:12px' }) + this.T(`冠军星 ${L.stars}（累计 ${L.lifetimeStars}）${L.legend ? ' · 传奇榜在榜' : ` · 满 ${C.stars.legendAt} 颗进传奇榜`}${L.history[0] ? ` · 上周 ${L.history[0].points} 分` : ''}`, 12, by + 40, { c: '#7A6F58', w: 350 });
    return this.page(A2(by + 58 - 20), h);
  }
  tab_scout() {
    const mc = this.mc, s = mc.s; mc.expireCandidates();
    let h = this.T('星探', 8, 26, { s: 24, b: 1 }) + this.T(`席位 ${s.team.roster.length} / ${s.team.seats}`, 6, 26, { s: 12, b: 1, al: 'right', w: 288 });
    h += cbtn('btn_card_expand_34x16x3.png', 34, 16, 154, 23 - 20, 'data-a="seat"', mc.seatPrice() == null);
    [44, 132, 220].forEach((cy, i) => {
      const c = mc.candidateAt(i);
      if (!c) { h += this.S('scout_slot_empty_183x84.png', 183, 84, 1, 0, 6, cy); return; }
      h += this.driverCard({ id: c.id, lv: 1, xp: 0, train: { pts: [0, 0, 0, 0, 0] }, revealed: false }, { x: 6, y: cy, mode: 'scout', c: { ...c, slot: i } });
    });
    h += `<button class="sbig dig" data-a="scout" style="left:${A2(6)}px;top:${A2(314 - 20)}px;width:${A2(89)}px;height:${A2(24)}px;background-image:url(${U}btn_scout_dig_89x24x3.png);background-size:${A2(89 * 3)}px ${A2(24)}px"><b style="left:${A2(50)}px">${fmtN(this.M.scout.price)}</b></button>`;
    h += `<button class="sbig tick" data-a="scoutT" ${s.wallet.scoutTickets ? '' : 'disabled'} style="left:${A2(100)}px;top:${A2(314 - 20)}px;width:${A2(89)}px;height:${A2(24)}px;background-image:url(${U}btn_scout_ticket_89x24x3.png);background-size:${A2(89 * 3)}px ${A2(24)}px"><b style="left:${A2(63)}px">×${s.wallet.scoutTickets}</b></button>`;
    const p = this.M.scout.gradeProbByLeague[s.league.tier], sf = this.M.scout.signFee;
    h += this.T(`挖掘 ${s.league.tier}：D ${p.D}% · C ${p.C}% · B ${p.B}% · A ${p.A}%（无保底）· 候选 24 小时后消失 · 锁定 1 名不限时`, 0, 345, { al: 'center', w: 390, c: '#7A6F58', css: 'line-height:13px;padding:0 12px;box-sizing:border-box' }) + this.T(`签约费 D ${fmtN(sf.D)} / C ${fmtN(sf.C)} / B ${fmtN(sf.B)} / A ${fmtN(sf.A)}`, 0, 362, { al: 'center', w: 390, c: '#7A6F58' });
    return this.page(A2(372 - 20), h);
  }
  tab_shop() {
    const mc = this.mc, s = mc.s, act = s.team.active, eq = new Set((s.team.skillSlots[act] || []).filter(Boolean));
    let h = this.T('技能商店', 8, 26, { s: 24, b: 1 }) + this.T(`拥有 ${Object.keys(s.skills).length} / 16`, 6, 28, { c: '#7A6F58', al: 'right', w: 366 });
    this.M.skills.list.forEach((k, i) => {
      const cx = 10 + (i % 4) * 44, cy = 60 + Math.floor(i / 4) * 50, own = s.skills[k.id], dim = own ? '' : 'dim';
      h += `<button class="skcell${this.selSkill === k.id ? ' sel' : ''}" data-a="selskill" data-id="${k.id}" style="left:${A2(cx)}px;top:${A2(cy - 20)}px;width:${A2(44)}px;height:${A2(50)}px">${sp(`skill_frame_${k.rar}_36x36.png`, 36, 36, 1, 0, 4, 0, dim)}${sp(`skills/skill_${k.id}_32.png`, 32, 32, 1, 0, 6, 2, dim)}${ENVICON[k.id] ? sp(ENVICON[k.id], 16, 16, 1, 0, 26, 22) : ''}${sp('skill_stars_29x5x6.png', 29, 5, 6, own ? own.lv : 0, 7, 38)}${tx(k.name, 0, 88, { w: 88, al: 'center', c: own ? '#1D2B53' : '#7A6F58' })}${eq.has(k.id) ? sp('tag_equipped_24x9.png', 24, 9, 1, 0, 10, -3) + tx('装备中', 20, -4, { c: '#fff', w: 48, al: 'center', css: 'line-height:18px;top:-6px' }) : ''}</button>`;
    });
    const sel = this.selSkill && mc.skill(this.selSkill), dy = 262;
    h += this.box(6, dy, 183, 66);
    if (sel) {
      const own = s.skills[sel.id], c = mc.skillUpCost(sel.id), lv = own ? own.lv : 1;
      h += this.S(`skills/skill_${sel.id}_32.png`, 32, 32, 1, 0, 12, dy + 4) + this.T(sel.name, 52, dy + 4, { b: 1, s: 12 }) + this.T(`${sel.rar} · ${own ? 'Lv' + own.lv : '未拥有'}`, 6, dy + 5, { al: 'right', w: 366, c: RAR_C[sel.rar] }) + this.T(sel.desc, 52, dy + 16, { w: 292, c: '#33406B', css: 'line-height:12px;max-height:24px;overflow:hidden' }) + this.T(`Lv1 60% → Lv5 100% · 当前 Lv${lv} ${Math.round(this.M.skills.lvScale[lv - 1] * 100)}%`, 52, dy + 28, { c: '#7A6F58', w: 292 });
      h += nbtn('cream', eq.has(sel.id) ? '卸下' : '装备', A2(12), A2(dy + 38 - 20), A2(80), `data-a="equipsk" data-id="${sel.id}"`, !own) + nbtn('orange', c == null ? '已满级' : `${own ? '升级' : '购买'} ¥${fmtN(c)}`, A2(98), A2(dy + 38 - 20), A2(86), `data-a="buyskill" data-id="${sel.id}"`, c == null);
    } else h += this.T('点技能格查看详情 / 购买 / 升级', 0, dy + 28, { w: 390, al: 'center', c: '#7A6F58' });
    const R = this.M.repair, rl = s.team.repairLv, rp = mc.repairPrice(), yy = dy + 72;
    if (this.M.optional.repair) { h += this.box(6, yy, 183, 34) + this.S(`res/repair_lv${Math.max(1, rl)}_32.png`, 32, 32, 1, 0, 10, yy + 1) + this.T(`维修团队 Lv${rl} / ${R.maxLv}`, 48, yy + 4, { b: 1 }) + this.T(`进站绿区 0.20 → ${R.greenWidth.join('/')} · 需车手 Lv${R.minDriverLv}`, 48, yy + 15, { c: '#7A6F58', w: 170 }); h += rp != null ? nbtn('orange', `升到 Lv${rl + 1} ¥${fmtN(rp)}`, A2(122), A2(yy + 5 - 20), A2(64), 'data-a="repair"').replace('class="nbtn', 'class="nbtn sm') : this.T('已满级', 6, yy + 12, { al: 'right', w: 366, c: '#1E7A3A' }); }
    const sy = yy + 38;
    h += this.box(6, sy, 183, 28) + this.T(`车队席位 ${s.team.seats} / ${this.M.seats.max}`, 14, sy + 10, { b: 1 }) + (mc.seatPrice() != null ? nbtn('blue', `扩建 ¥${fmtN(mc.seatPrice())}`, A2(118), A2(sy + 2 - 20), A2(68), 'data-a="seat"').replace('class="nbtn', 'class="nbtn sm') : this.T('已满', 6, sy + 10, { al: 'right', w: 366, c: '#1E7A3A' }));
    return this.page(A2(sy + 34 - 20), h);
  }
  driverDetail(id) {
    const mc = this.mc, s = mc.s, r = mc.entry(id); if (!r) return '';
    const T = this.M.train, eff = mc.trainEffect(r), wk = r.train.weekKey === mc.week() ? r.train.weekCount : 0, d = mc.def(id);
    const tr = STAT_KEYS.map((k, i) => `<button class="tbtn" data-a="train" data-id="${id}" data-i="${i}">${STAT_CN[k]}<br>+${eff}</button>`).join('');
    const sl = s.team.skillSlots[id] || [null, null], owned = Object.keys(s.skills);
    const slotSel = [0, 1].map((i) => i >= mc.slotsOpen(r) ? `<span class="lockslot">🔒 Lv${this.M.drivers.skillSlotLevels[i]}</span>` : `<select class="sksel" data-slot="${i}" data-id="${id}"><option value="">— 空 —</option>${owned.map((k) => `<option value="${k}" ${sl[i] === k ? 'selected' : ''}>${mc.skill(k).name} Lv${s.skills[k].lv}</option>`).join('')}</select>`).join('');
    const card = this.driverCard(r, { x: 6, y: 20, mode: 'plain' }).replace(/ data-a="detail" data-id="[^"]+"/, '').replace(/top:0px/, 'top:0px');
    return `<div class="m-modal" data-a="closedetail"><div class="m-dlg" data-stop="1"><button class="m-x" data-a="closedetail">✕</button>
      <div class="cardhold" style="height:${A2(84)}px">${card.replace(/left:12px/, 'left:0px')}</div>
      <div class="ph2">训练 ¥${T.price} / 次 · 本周 ${wk} 次（前 ${T.fullPerWeek} 次满效，到 ${T.halfUntil} 次 ×${T.halfMul}，之后 ×${T.lowMul}）· 终身 ${mc.trainUsed(r).toFixed(1)}/${mc.trainCap(r)}</div><div class="trrow">${tr}</div>
      <div class="ph2">技能槽</div><div class="skrow">${slotSel}</div>
      <div class="btnrow">${nbtn('orange', `升级 ¥${fmtN(mc.levelFee(r.lv))}`, 0, 0, A2(80), `data-a="levelup" data-id="${id}"`, !!mc.canLevelUp(r), A2(20)).replace('class="nbtn', 'class="nbtn st')}${nbtn('blue', '突破券 +5', 0, 0, A2(80), `data-a="bt" data-id="${id}"`, !(s.wallet.breakthroughTickets && mc.levelCap(r) < 50), A2(20)).replace('class="nbtn', 'class="nbtn st')}</div>
      <div class="btnrow">${id === s.team.active ? '<span class="hint">出战中</span>' : nbtn('green', '设为出战', 0, 0, A2(80), `data-a="setactive" data-id="${id}"`, false, A2(20)).replace('class="nbtn', 'class="nbtn st') + nbtn('cream', '放弃', 0, 0, A2(80), `data-a="release" data-id="${id}"`, false, A2(20)).replace('class="nbtn', 'class="nbtn st')}</div>
      <div class="hint">${mc.def(id).grade} 品 · 等级上限 Lv${mc.levelCap(r)} · ${d.envTrait === 'heatHater' ? '怕热体质' : d.envTrait === 'coldHater' ? '怕冷体质' : '无环境体质'}${mc.canLevelUp(r) === 'xp' ? ' · 经验不足' : ''}</div></div></div>`;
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
      case 'selskill': this.selSkill = id; this.render(); break;
      case 'equipsk': { const a = mc.s.team.active, sl = mc.s.team.skillSlots[a] || [null, null], cur = sl.indexOf(id); if (cur >= 0) this.act(mc.equip(a, cur, null)); else { const free = [0, 1].find((i) => i < mc.slotsOpen(mc.active()) && !sl[i]); const slot = free != null ? free : [0, 1].filter((i) => i < mc.slotsOpen(mc.active()))[0]; this.act(mc.equip(a, slot, id), '已装备'); } break; }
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
    return `<div class="m-reward"><b>每日挑战 · 第 ${r.info.n} 次</b><span>奖金 +¥${fmtN(r.prize)}</span><span>经验 +${r.xp}${r.xpCapped ? '（已到上限）' : ''}</span><span>${r.leaguePoints != null ? `联赛积分 ${r.leaguePoints}（当日最好计入）` : '不计联赛'}</span></div>`;
  }
  showSettle() {
    const h = this.mc.s.pendingSettle; if (!h) return; const C = this.M.league, R = h.rewards;
    const el = document.createElement('div'); el.className = 'm-settle';
    const fr = h.moved > 0 ? 0 : h.moved < 0 ? 2 : 1;
    const rows = [['cash', '奖金', `+${fmtN(R.cash)}`], R.scout ? ['scout', '星探券', `×${R.scout}`] : null, R.bt ? ['breakthrough', '突破券', `×${R.bt}`] : null, R.trophy ? ['trophy', '奖杯', `×${R.trophy}`] : null, R.stars ? ['star', '冠军星', `×${R.stars}`] : null].filter(Boolean);
    const pitch = rows.length > 4 ? 16 : 20, W = A2(171);
    el.innerHTML = `<div class="m-card" style="left:${A2(12)}px;top:${A2(96)}px;width:${W}px;height:${A2(224)}px">${nbg('card fillp', 'card_frame_A_9s_24x24.png')}
      ${sp('season_head_171x36x4.png', 171, 36, 4, fr, 0, 0)}${tx(`第 ${h.rank} 名 · ${h.points} 分`, 0, 16, { w: W - 18, al: 'right', s: 12, b: 1, c: '#fff', css: 'text-shadow:-1px 0 #1D2B53,1px 0 #1D2B53,0 -1px #1D2B53,0 1px #1D2B53' })}
      ${sp(`league/league_${h.tier}_32.png`, 32, 32, 1, 0, 27, 46)}${sp(`league/league_${h.to}_32.png`, 32, 32, 1, 0, 111, 46)}${tx('▶', 0, A2(46) + 22, { w: W, al: 'center', s: 12, c: '#1D2B53' })}
      ${tx(C.names[h.tier], A2(27) - 20, A2(82), { w: A2(32) + 40, al: 'center' })}${tx(C.names[h.to], A2(111) - 20, A2(82), { w: A2(32) + 40, al: 'center' })}
      ${rows.map(([k, n, v], i) => sp(`res/res_${k}_16.png`, 16, 16, 1, 0, 14, 96 + i * pitch) + tx(n, 68, A2(96 + i * pitch) + 8, { s: 12 }) + tx(v, 0, A2(96 + i * pitch) + 8, { w: W - 28, al: 'right', s: 12, b: 1 })).join('')}
      ${tx(`下一联赛：${C.names[h.to]} · ${C.mechText[h.to]}`, 10, A2(178), { w: W - 20, al: 'center', c: '#33406B', css: 'line-height:13px;white-space:normal' })}
      ${nbtn('green', '领取奖励', (W - 140) / 2, A2(224) - 12 - 48 - 4, 140, 'data-a="settleok"')}</div>`;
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
