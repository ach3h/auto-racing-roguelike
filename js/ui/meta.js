// v2.0 局外 UI（meta_spec §14；D32 / D34）：五标签（车队 / 比赛 / 联赛 / 星探 / 商店）+ 车手详情 + 赛前预告 / 准备 + 结算 + 赛季结算卡 + 调试面板
// 布局与素材按赛车-美术 A23–A31（assets/ui/meta/meta_ui.json、docs/art_asset_format.md §13）：art 网格 195×422，CSS = ×2；奶油纸质底（Y-14）。
// DOM 绝对定位的 sprite（background-image 像素放大）+ 代码叠字（Fusion Pixel 10 / 12px）。多帧 9-slice 用预切单帧 assets/ui/meta/_f/*.png（tools/meta_slice_frames.py）。
import { MetaCore, STAT_KEYS, STAT_CN } from '../meta/core.js';
import { trackById } from '../core/config.js';
import { makeStore } from '../meta/store.js';
import { MockAdProvider } from '../meta/ads.js';
import { runMetaRace } from '../meta/runner.js';
import { aceFactor } from '../meta/patch.js';
import { nextMidnight, nextMonday } from '../meta/util.js';

const U = 'assets/ui/meta/';
// CSS 自定义属性里的 url() 按「使用它的样式表」解析（css/meta.css），所以 --b0 等变量用绝对地址
const UA = (() => { try { return new URL(U, document.baseURI).href; } catch (e) { return '../' + U; } })();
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
// 无字 9-slice 按钮三档高度（§13.9）：blank 48（主按钮）/ small 36（装备 · 升级 · 训练 · 设施）/ mini 32（图鉴 · 扩建 · 奖励说明 · 商店）；x/y/w 为 CSS px
function nbtn(color, label, x, y, w, attrs = '', dis = false, kind = 'blank') {
  const b = `${UA}_f/btn_meta_${kind}_${color}_9s_f`;
  return `<button class="nbtn ${color} k-${kind}" ${attrs} ${dis ? 'disabled' : ''} style="left:${x}px;top:${y}px;width:${w}px;--b0:url(${b}0.png);--b1:url(${b}1.png);--b2:url(${b}2.png)"><span>${label}</span></button>`;
}
function cbtn(file, fw, fh, x, y, attrs, dis = false) { // 带字 3 帧按钮（on / pressed / off）：x,y art 坐标，相对父层
  return `<button class="cbtn" ${attrs} ${dis ? 'disabled' : ''} style="left:${A2(x)}px;top:${A2(y)}px;width:${A2(fw)}px;height:${A2(fh)}px;--w:${A2(fw)}px;background-image:url(${U}${file});background-size:${A2(fw * 3)}px ${A2(fh)}px"></button>`;
}
function chip(frame, text, x, y, st = false) { return `<span class="chip${st ? ' st' : ''}" style="${st ? '' : `left:${x}px;top:${y}px;`}border-image-source:url(${U}_f/chip_tag_9s_f${frame}.png)">${text}</span>`; }
const nbg = (cls, src, st = '') => `<i class="nbg ${cls}" style="border-image-source:url(${U}${src});${st}"></i>`;

// ---- 一屏版（meta_spec §19，OS-D1…D14；美术 OS-A1–A13，坐标以 meta_ui.json → layout.onescreen 为准，逻辑 px，y 从内容区顶算）----
// 原则：局外界面一屏放下、不滚动；列表用 Pager / Seg，长文本进 ⓘ 弹层；弹层统一 openSheet，同一时间只开一层。
// 高屏只拉弹性空白：标 bottom 的块（比赛页开始键、星探页挖掘键 + 概率行）整体下移 (H − 694)，其余块不动（R1）。
// 注意：像素字体里没有 ≥ › ✓ ✕ − 这几个字符，界面文字里别用（✕ 用 btn_close 图标键，减号用 ASCII -）。
const BODY_MIN = 582;
function px(src, x, y, w, h, n = 1, f = 0, cls = '', extra = '') { // CSS px 的 sprite（横排 n 帧，取第 f 帧，按 w×h 显示）
  return `<i class="sp ${cls}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;background-image:url(${src});background-size:${w * n}px ${h}px;background-position:${-w * f}px 0;${extra}"></i>`;
}
function fbtn(src, x, y, w, h, attrs, dis = false, cls = '', inner = '') { // 3 帧按钮（on / pressed / off），CSS px
  return `<button class="cbtn ${cls}" ${attrs} ${dis ? 'disabled' : ''} style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;--w:${w}px;background-image:url(${src});background-size:${w * 3}px ${h}px">${inner}</button>`;
}
const fcard = (x, y, w, h, sel = false) => `<i class="nbg card" style="border-image-source:url(${U}facility_card${sel ? '_sel' : ''}_9s_24x24.png);left:${x}px;top:${y}px;width:${w}px;height:${h}px"></i>`; // 设施卡 9-slice：技能行 / 今日挑战底板、摘要行、赛前准备、设施页
// 组件：Pager（36 高；◀ 56×32 · 页码 12px · ▶ 56×32；≥ 3 页加页码点；首 / 末页对应键 off 帧，不循环）
function Pager(key, page, pages, x, y, w = 366, label = '') {
  const dots = pages >= 3 ? Array.from({ length: pages }, (_, i) => px(`${U}pager_dot_4x4x2.png`, Math.round(w / 2 - (pages * 14 - 6) / 2 + i * 14), 26, 8, 8, 2, i === page ? 1 : 0)).join('') : '';
  return `<div class="pager" style="left:${x}px;top:${y}px;width:${w}px">${fbtn(`${U}pager_prev_28x16x3.png`, 0, 2, 56, 32, `data-a="pg" data-k="${key}" data-d="-1" aria-label="上一页"`, page <= 0)}`
    + tx(`${page + 1} / ${pages}${label}`, 56, pages >= 3 ? 5 : 11, { w: w - 112, al: 'center', s: 12, b: 1 }) + dots
    + fbtn(`${U}pager_next_28x16x3.png`, w - 56, 2, 56, 32, `data-a="pg" data-k="${key}" data-d="1" aria-label="下一页"`, page >= pages - 1) + '</div>';
}
// 组件：Seg 分段标签（seg_tab_9s，高 36，等分）
function Seg(key, opts, cur, x, y, w = 366) {
  const sw = w / opts.length;
  return `<div class="seg" style="left:${x}px;top:${y}px;width:${w}px">${opts.map(([v, n], i) => `<button class="segb${v === cur ? ' on' : ''}" data-a="seg" data-k="${key}" data-v="${v}" style="left:${Math.round(i * sw)}px;width:${Math.round((i + 1) * sw) - Math.round(i * sw)}px">${n}</button>`).join('')}</div>`;
}
// 组件：ⓘ 键（btn_info，显示 32×32 = 命中区）→ 详情弹层；✕ 键（btn_close）
// A 级车手暂定人名（Y-29：aces.<id>.driver）；其余车手没有人名，沿用 id
const ACE_OF = (M, id) => (M.aces && M.aces[id]) || null;
const InfoBtn = (k, x, y) => fbtn(`${U}btn_info_16x16x3.png`, x, y, 32, 32, `data-a="info" data-k="${k}" aria-label="详情"`);
const CloseBtn = (x, y) => fbtn(`${U}btn_close_16x16x3.png`, x, y, 32, 32, 'data-a="closesheet" aria-label="关闭"', false, 'm-x');
// 组件：SkillCell 88×96（layout.onescreen.components.skill_cell）；商店与技能选择弹层共用；未拥有 = CSS grayscale(1) opacity(.55)
function SkillCell(k, own, x, y, { sel = false, eq = false, dim = false, attrs = '', dis = false } = {}) {
  return `<button class="skcell${sel ? ' sel' : ''}${dim ? ' off' : ''}" ${attrs} ${dis ? 'disabled' : ''} style="left:${x}px;top:${y}px;width:88px;height:96px">${px(`${U}skill_frame_${k.rar}_36x36.png`, 8, 0, 72, 72)}${px(`${U}skills/skill_${k.id}_32.png`, 12, 4, 64, 64)}`
    + (ENVICON[k.id] ? px(U + ENVICON[k.id], 52, 44, 32, 32) : '') + px(`${U}skill_stars_29x5x6.png`, 14, 72, 58, 10, 6, own ? own.lv : 0)
    + tx(k.name, 0, 76, { w: 88, al: 'center', s: 12, c: own ? '#1D2B53' : '#7A6F58' })
    + (eq ? px(`${U}tag_equipped_24x9.png`, 20, 2, 48, 18) + tx('装备中', 20, 4, { w: 48, al: 'center', c: '#fff' }) : '') + (sel ? '<i class="nbg skselbox"></i>' : '') + '</button>';
}
// 组件：BenchCell 87×50（bench_cell_{grade}：头像窗 + 品级字母已烤；迷你头像 32 放 (8,8)，Lv 12px 粗 (44,8)，id 10px (44,30)）
function BenchCell(b, g, x, y) {
  return `<button class="bench" data-a="detail" data-id="${b.id}" aria-label="${b.id}" style="left:${x}px;top:${y}px;width:87px;height:50px;border-image-source:url(${U}bench_cell_${g}_44x25.png)"><img src="${U}avatars/avatar_mini_${b.id}_16x16.png" alt=""><b>Lv${b.lv}</b><small>${b.id}</small></button>`;
}

export class MetaUI {
  constructor(o) { Object.assign(this, o); this.tab = 'team'; this.sheet = null; this.selSkill = null; this.shopTab = 'skills'; this.lgTab = 'week'; this.lgPage = 0; this.dbgOpen = false; this.dexF = 'all'; this.fx = null; }
  async init() {
    const j = (n) => fetch('config/' + n + '.json', { cache: 'no-cache' }).then((r) => r.json());
    [this.M, this.D] = await Promise.all([j('meta'), j('drivers')]);
    try { this.TUI = await fetch('assets/ui/tracks/tracks_ui.json', { cache: 'no-cache' }).then((r) => r.json()); } catch (e) { this.TUI = null; } // v2.0e 赛道 UI 布局表（美术 A39–A43）
    this.store = makeStore(this.platform, this.M);
    const save = await this.store.load();
    this.mc = new MetaCore({ meta: this.M, drivers: this.D, game: this.CFG.game, cards: this.CFG.cards, save });
    this.debug = this.Q.get('debug') === '1' || this.M.debug.enabled;
    this.dev = this.debug || /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
    if (this.mc.s.daily.pending) { this.mc.abandonAttempt(); } // 中途退出：次数已扣，无奖励（§3.1）
    this.mc.rollDay(); this.persist();
    this.ads = new MockAdProvider({ seconds: this.M.ads.mockSeconds, mount: this.$('app') });
    this.root = this.$('screen-meta');
    this.root.addEventListener('click', (e) => this.onClick(e));
    this.preload(); // 标题页空闲时预加载局外全部 PNG
    return this;
  }
  persist() { this.store.save(this.mc.s); }
  visible() { return this.root && !this.root.classList.contains('hidden'); }
  open(tab) { if (tab) this.tab = tab; this.sheet = null; this.mc.rollDay(); this.persist(); this.show('screen-meta'); document.body.classList.add('meta-on'); this.render(); if (this.mc.s.pendingSettle) this.showSettle(); else this.tipOnce(); }
  tipOnce() { try { const st = this.platform && this.platform.storage; if (!st || st.get('ar.ostip')) return; st.set('ar.ostip', '1'); this.toast('点车手卡进入详情：训练 / 突破券 / 技能槽'); } catch (e) {} }
  close() { document.body.classList.remove('meta-on'); }
  toast(t, bad) { const el = document.createElement('div'); el.className = 'mtoast' + (bad ? ' bad' : ''); el.textContent = t; (this.visible() ? this.root : this.$('app')).appendChild(el); setTimeout(() => el.remove(), 1600); } // 首页直接开始挑战时局外页是藏着的 → 提示挂在 #app 上
  act(r, okMsg) { if (!r.ok) this.toast(r.err, true); else if (okMsg) this.toast(okMsg); this.persist(); this.render(); return r; }

  // ---------- 渲染 ----------
  render() {
    const mc = this.mc, W = mc.s.wallet, H = this.root.clientHeight || 844, TB = H - 72;
    this.H = H; this.BH = H - 112; this.ex = Math.max(0, this.BH - BODY_MIN); // 内容区高；高屏多出来的高度（只给 bottom 块下移）
    if (this.fx && Date.now() > this.fx.until) this.fx = null;
    const body = this[`tab_${this.tab}`]();
    // 顶栏（art 0,0 195×20）：4 个资源格，图标 16 在格左 +1、y=1，数字 12px 粗体
    const cells = [[2, W.cash, 'cash'], [61, W.scoutTickets, 'scout'], [104, W.breakthroughTickets, 'breakthrough'], [147, W.trophies, 'trophy']];
    const top = `<div class="m-top"><i class="sp" style="left:0;top:0;width:390px;height:40px;background-image:url(${U}topbar_meta_195x20.png);background-size:390px 40px"></i>${cells.map(([cx, v, k]) => sp(`res/res_${k}_16.png`, 16, 16, 1, 0, cx + 1, 1) + tx(fmtN(v), A2(cx + 1 + 16 + 2), 9, { c: '#FFF1D8', s: 12, b: 1 })).join('')}</div>`;
    const tabs = `<div class="m-tabbar" style="top:${TB}px"><i class="sp" style="left:0;top:0;width:390px;height:72px;background-image:url(${U}tabbar_195x36.png);background-size:390px 72px"></i>${TAB_NAMES.map(([k, n], i) => { const on = this.tab === k; return (on ? sp('tab_sel_39x34.png', 39, 34, 1, 0, i * 39, 2) : '') + sp(`tab_icon_${k}_16x16x2.png`, 16, 16, 2, on ? 1 : 0, i * 39 + 11, 3) + tx(n, i * 78, 46, { w: 78, al: 'center', c: on ? '#1D2B53' : '#B8C0D8' }) + `<button class="m-tab${on ? ' on' : ''}" data-tab="${k}" aria-label="${n}" style="left:${i * 78}px;top:0;width:78px;height:72px"></button>`; }).join('')}</div>`;
    this.root.innerHTML = `<div class="m-wrap">${top}<div class="m-body" id="m-body" style="top:40px;bottom:72px">${body}</div>${(this.tab === 'league' || this.tab === 'race') ? this.trackBanner() : ''}${tabs}${this.debug ? this.debugBar() : ''}</div>${this.sheet ? this.sheetHtml(this.sheet) : ''}`;
    if (this.dev) this.selfCheck();
  }
  // OS-D2 自检：开发版（?debug=1 / 本机）渲染后若容器内容超出，在控制台报错
  selfCheck() {
    for (const el of this.root.querySelectorAll('#m-body, .m-dlg, .m-settle')) if (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) console.error(`[onescreen] ${el.className} 内容超出：${el.scrollWidth}×${el.scrollHeight} > ${el.clientWidth}×${el.clientHeight}（tab=${this.tab}）`);
  }
  page(inner) { return `<div class="pgin" style="height:100%">${inner}</div>`; } // 页面坐标 = 内容区 CSS px（y 从内容区顶部算起）
  // ---- 预加载（标题页空闲时）：局外用到的全部 PNG，避免第一次进车队页时逐张懒加载 ----
  preloadList() {
    const f = ['topbar_meta_195x20.png', 'tabbar_195x36.png', 'tab_sel_39x34.png', 'icon_attempt_12x12x5.png', 'facility_card_9s_24x24.png', 'facility_card_sel_9s_24x24.png', 'btn_home_16x16x3.png', 'btn_info_16x16x3.png', 'btn_close_16x16x3.png', 'pager_prev_28x16x3.png', 'pager_next_28x16x3.png', 'pager_dot_4x4x2.png', 'sheet_9s_16x16.png', 'icon_check_7x7.png', 'skill_stars_29x5x6.png', 'skill_cell_sel_44x48.png', 'tag_equipped_24x9.png', 'grade_tab_15x15x4.png', 'lv_badge_23x11x50.png', 'bar_slot_9s_12x6.png', 'bar_fill_xp_9s_4x4.png', 'stat_fill_base_9s_4x4.png', 'stat_fill_train_9s_4x4.png', 'icon_coin_mini_8x8.png', 'icon_clock_7x7.png', 'icon_lock_12x12x2.png', 'icon_protect_10x11.png', 'badge_locked_20x22.png', 'bench_cell_empty_44x25.png', 'scout_slot_empty_183x64.png', 'scout_flip_183x64x6.png', 'fx_reveal_A_231x112x8.png', 'fx_reveal_sweep_183x64x6.png', 'league_day_9x9x5.png', 'league_line_up_183x7.png', 'league_line_down_183x7.png', 'season_head_171x36x4.png', 'pip_lv_8x8x2.png', 'btn_scout_dig_89x24x3.png', 'btn_scout_ticket_89x24x3.png', 'skill_slot_empty_20.png', 'skill_slot_lock_20.png', 'skill_slot_empty_28.png', 'skill_slot_lock_28.png', 'skill_slot_empty_36.png', 'avatars/avatar_mini_unknown_16x16.png', 'league/team_player_18.png'];
    for (const tb of ['upgrade', 'train', 'sign', 'lock', 'unlock', 'discard', 'expand']) f.push(`btn_card_${tb}_34x16x3.png`);
    for (const g of 'DCBA') f.push(`driver_card_${g}_183x84.png`, `scout_card_${g}_183x64.png`, `bench_cell_${g}_44x25.png`, `card_frame_${g}_9s_24x24.png`);
    for (const r of ['N', 'R', 'SR']) f.push(`skill_frame_${r}_20x20.png`, `skill_frame_${r}_28x28.png`, `skill_frame_${r}_36x36.png`);
    for (const k of this.M.skills.list) f.push(`skills/skill_${k.id}_16.png`, `skills/skill_${k.id}_32.png`);
    for (const t of TAB_NAMES) f.push(`tab_icon_${t[0]}_16x16x2.png`);
    for (const k of ['cash', 'scout', 'breakthrough', 'trophy', 'star']) f.push(`res/res_${k}_16.png`);
    f.push('res/prep_partpack_32.png', 'res/prep_startcash_32.png', 'res/repair_lv1_32.png', 'res/repair_lv2_32.png', 'res/repair_lv3_32.png', 'res/repair_lv1_16.png', 'res/repair_lv2_16.png', 'res/repair_lv3_16.png');
    for (const w of ['clear', 'overcast', 'rain']) f.push(`env/weather_${w}_16.png`, `env/weather_${w}_32.png`, `env/forecast_card_${w}_183x44.png`);
    for (const t of ['normal', 'cold', 'hot']) f.push(`env/temp_${t}_16.png`);
    for (const L of this.M.league.tiers || ['L4', 'L3', 'L2', 'L1']) f.push(`league/league_${L}_16.png`, `league/league_${L}_32.png`);
    for (const t of this.M.league.teams) f.push(`league/team_${t.id}_18.png`);
    for (const d of [this.D.starter, ...this.D.drivers]) f.push(`avatars/avatar_${d.id}_32x32.png`, `avatars/avatar_mini_${d.id}_16x16.png`);
    for (const k of ['blank', 'small', 'mini']) for (const c of ['orange', 'blue', 'green', 'cream']) for (let i = 0; i < 3; i++) f.push(`_f/btn_meta_${k}_${c}_9s_f${i}.png`);
    for (let i = 0; i < 3; i++) f.push(`_f/seg_tab_9s_f${i}.png`, `_f/league_row_9s_h18_f${i}.png`, `_f/pill_countdown_9s_f${i}.png`);
    for (let i = 0; i < 4; i++) f.push(`_f/chip_tag_9s_f${i}.png`);
    return [...new Set(f)].map((x) => U + x);
  }
  preload() { // 空闲时分批加载（每批 8 张），已加载过的不重复
    if (this._pre) return; this._pre = true; const list = this.preloadList(), idle = window.requestIdleCallback || ((fn) => setTimeout(() => fn({ timeRemaining: () => 8 }), 300)); this._imgs = [];
    const step = () => { const batch = list.splice(0, 8); if (!batch.length) return; Promise.all(batch.map((src) => new Promise((ok) => { const im = new Image(); im.onload = im.onerror = ok; im.src = src; this._imgs.push(im); }))).then(() => idle(step)); };
    idle(step);
  }
  // ---------- 车手卡（183×84，art 坐标 (x,y) 为原点 art；返回 HTML，子元素相对卡）----------
  driverCard(r, { x, y, ty = null, mode = 'team', c = null }) {
    const mc = this.mc, d = mc.def(r.id), st = mc.stats(r), cap = mc.levelCap(r), need = mc.xpNeed(r.lv), gi = GI[d.grade], rev = mc.revealed(r);
    const base = d.init.map((v, i) => Math.min(100, v + d.perLevel[i] * (r.lv - 1)));
    const rows = [19, 27, 35, 43, 51].map((ry, i) => {
      const b = Math.max(0, Math.min(100, base[i])), t = Math.max(0, Math.min(100 - b, st[i] - b)), fl = (v0, v1, k) => v1 > 0.3 ? `<i class="sp fill" style="left:${A2(71) + A2(v0 * 0.79)}px;top:${A2(ry + 1)}px;width:${Math.max(2, A2(v1 * 0.79))}px;height:8px;border-image-source:url(${U}stat_fill_${k}_9s_4x4.png)"></i>` : '';
      return fl(0, b, 'base') + fl(b, t, 'train') + tx(STAT_CN[STAT_KEYS[i]], 92, A2(ry) + 1, { c: '#7A6F58' }) + tx(Math.round(st[i]), 0, A2(ry) + 1, { w: 354, al: 'right', b: 1 });
    }).join('');
    const trait = d.envTrait === 'heatHater' ? chip(1, '怕热', 0, 0, true) : d.envTrait === 'coldHater' ? chip(2, '怕冷', 0, 0, true) : '';
    const head = `<div class="idrow" style="left:92px;top:9px"><b>${this.dn(r.id)}</b>${chip(0, ARCH_CN[d.arch] || d.archCN || '', 0, 0, true)}${trait}</div>`;
    let bottom = '';
    if (mode === 'team' || mode === 'dialog') { // dialog：车手详情弹层里卡内升级 / 训练小键不画（弹层自己有）
      const why = mc.canLevelUp(r);
      bottom = `<i class="sp barslot" style="left:${A2(44)}px;top:${A2(70)}px;width:${A2(60)}px;height:${A2(5)}px;border-image-source:url(${U}bar_slot_9s_12x6.png)"></i>` + (r.lv >= cap || r.xp > 0 ? `<i class="sp fill" style="left:${A2(45)}px;top:${A2(71)}px;width:${Math.max(2, A2(58) * (r.lv >= cap ? 1 : Math.min(1, r.xp / need)))}px;height:6px;border-image-source:url(${U}bar_fill_xp_9s_4x4.png)"></i>` : '')
        + tx(r.lv >= cap ? '已到上限' : `经验 ${r.xp}/${need}`, 90, 128, { c: '#7A6F58' }) + sp('icon_coin_mini_8x8.png', 8, 8, 1, 0, 6, 70) + tx(fmtN(mc.levelFee(r.lv)), 26, 140, { c: '#8A5A00', b: 1 })
        + (mode === 'dialog' ? '' : cbtn('btn_card_upgrade_34x16x3.png', 34, 16, 106, 64, `data-a="levelup" data-id="${r.id}"`, !!why) + cbtn('btn_card_train_34x16x3.png', 34, 16, 142, 64, `data-a="detail" data-id="${r.id}"`));
    } else if (mode === 'scout') {
      const fee = this.M.scout.signFee[d.grade];
      bottom = sp('icon_coin_mini_8x8.png', 8, 8, 1, 0, 6, 70) + tx(fmtN(fee), 26, 140, { c: '#8A5A00', b: 1 })
        + cbtn('btn_card_sign_34x16x3.png', 34, 16, 70, 64, `data-a="sign" data-i="${c.slot}"`) + (c.locked ? cbtn('btn_card_unlock_34x16x3.png', 34, 16, 106, 64, 'data-a="unlock"') : cbtn('btn_card_lock_34x16x3.png', 34, 16, 106, 64, `data-a="lock" data-i="${c.slot}"`)) + cbtn('btn_card_discard_34x16x3.png', 34, 16, 142, 64, `data-a="discard" data-i="${c.slot}"`);
      const left = c.locked ? -1 : c.expiresAt - Math.floor(mc.now() / 1000), hh = Math.floor(left / 3600), mm = Math.floor(left % 3600 / 60), ss = left % 60;
      const frame = c.locked ? 2 : left < 3600 ? 1 : 0, txt = c.locked ? '已锁定' : `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
      bottom += `<span class="pill" style="left:${A2(128)}px;top:${A2(5)}px;width:${A2(50)}px;height:${A2(11)}px">${nbg('pillbg fillp', `_f/pill_countdown_9s_f${frame}.png`)}${sp('icon_clock_7x7.png', 7, 7, 1, 0, 2, 2)}<em style="color:${frame === 2 ? '#8A5A00' : '#FFF1D8'}">${txt}</em></span>` + (c.locked ? sp('badge_locked_20x22.png', 20, 22, 1, 0, 163, -4) : '');
    }
    return `<div class="dcard${mode === 'scout' ? ' scoutc' : ''}" ${mode === 'team' ? `data-a="detail" data-id="${r.id}"` : ''} style="left:${A2(x)}px;top:${ty != null ? ty : A2(y - 20)}px;width:${A2(183)}px;height:${A2(84)}px;background-image:url(${U}driver_card_${d.grade}_183x84.png)">
      <img class="av" src="${U}avatars/avatar_${r.id}_32x32.png" style="left:${A2(6)}px;top:${A2(7)}px" alt="">${sp('grade_tab_15x15x4.png', 15, 15, 4, gi, -3, -3)}${sp('lv_badge_23x11x50.png', 23, 11, 50, Math.min(49, r.lv - 1), 11, 43)}
      ${tx(rev ? `成长 ${d.growth}` : '成长 ？', 10, 114, { w: 66, al: 'center', c: rev ? GROWTH_C[d.growth] : GROWTH_C.hidden, b: rev })}${head}${rows}${bottom}</div>`;
  }
  // ---- 页面级助手：art 坐标（x, y 为整屏 art 坐标，页面容器原点 = art y 20）；文字 tx 用 CSS px ----
  S(file, fw, fh, n, f, x, y, cls = '', ex = '') { return sp(file, fw, fh, n, f, x, y - 20, cls, ex); }
  T(str, ax, ay, o = {}) { return tx(str, A2(ax), A2(ay - 20) + (o.dy || 0), o); }
  box(x, y, w, h) { return `<i class="box" style="left:${A2(x)}px;top:${A2(y - 20)}px;width:${A2(w)}px;height:${A2(h)}px"></i>`; }
  // 小技能槽（车队页 / 比赛页；20×20 art 框 = 40 逻辑 + 16 art 图标）；点槽 → 技能选择弹层
  skillSlot(r, i, x, y) {
    const mc = this.mc, s = mc.s, sk = (s.team.skillSlots[r.id] || [null, null])[i];
    if (i >= mc.slotsOpen(r)) return `<button class="skslot" data-a="locked" data-k="${this.M.drivers.skillSlotLevels[i]}" aria-label="技能槽 ${i + 1} 未解锁" style="left:${x}px;top:${y}px;width:40px;height:40px">${px(`${U}skill_slot_lock_20.png`, 0, 0, 40, 40)}</button>`;
    const k = sk && mc.skill(sk);
    return `<button class="skslot" data-a="pick" data-id="${r.id}" data-slot="${i}" aria-label="技能槽 ${i + 1}" style="left:${x}px;top:${y}px;width:40px;height:40px">${k ? px(`${U}skill_frame_${k.rar}_20x20.png`, 0, 0, 40, 40) + px(`${U}skills/skill_${sk}_16.png`, 4, 4, 32, 32) : px(`${U}skill_slot_empty_20.png`, 0, 0, 40, 40)}</button>`;
  }
  slotLabel(r, i, x, y) { // 槽右侧：名字 12px 粗 + 星；空 / 锁给一行说明
    const mc = this.mc, s = mc.s, sk = (s.team.skillSlots[r.id] || [null, null])[i];
    if (i >= mc.slotsOpen(r)) return tx(`槽 ${i + 1}`, x, y, { s: 12, c: '#7A6F58' }) + tx(`Lv${this.M.drivers.skillSlotLevels[i]} 解锁`, x, y + 20, { c: '#7A6F58' });
    if (!sk) return tx('空槽', x, y, { s: 12, c: '#7A6F58' }) + tx('点框装备', x, y + 20, { c: '#7A6F58' });
    return tx(mc.skill(sk).name, x, y, { s: 12, b: 1 }) + px(`${U}skill_stars_29x5x6.png`, x, y + 22, 58, 10, 6, s.skills[sk] ? s.skills[sk].lv : 0);
  }
  // 车队（layout.onescreen.team）：状态行 0–36 / 车手卡 40–208 / 技能行 214–266 / 今日挑战 272–348 / 席位 356–482 / 弹性
  tab_team() {
    const mc = this.mc, s = mc.s, r = mc.active(), L = s.league, rows = mc.standings(), me = rows.findIndex((x) => x.kind === 'human') + 1, d = s.daily, E = this.CFG.game.environment, env = d.env;
    let h = px(`${U}league/league_${L.tier}_16.png`, 12, 2, 32, 32) + tx(this.M.league.names[L.tier] + ' ' + L.tier, 52, 2, { s: 12, b: 1 }) + tx(`本周 ${rows[me - 1].points} 分 · 第 ${me} 名`, 52, 20, { c: '#7A6F58' });
    h += `<span class="envchip" style="left:198px;top:2px;width:142px;height:32px">${sp(`env/weather_${env.weather}_16.png`, 16, 16, 1, 0, 3, 0)}${sp(`env/temp_${env.temp}_16.png`, 16, 16, 1, 0, 20, 0)}<em>${E.weatherTable[env.weather].label} · ${E.temperatureTable[env.temp].label}</em></span>`;
    h += fbtn(`${U}btn_home_16x16x3.png`, 346, 2, 32, 32, 'data-a="homeask" aria-label="返回标题"');
    h += this.driverCard(r, { x: 6, ty: 40, mode: 'team' });
    // 技能行：2 个 40×40 槽 x 20 / 178，名字 + 星；右端「商店」mini 键 48×32
    h += fcard(12, 214, 366, 52) + this.skillSlot(r, 0, 20, 220) + this.slotLabel(r, 0, 66, 222) + this.skillSlot(r, 1, 178, 220) + this.slotLabel(r, 1, 224, 222) + nbtn('cream', '商店', 322, 224, 48, 'data-tab="shop"', false, 'mini');
    // 今日挑战：3 灯每列 76（x 12–240）+ 开始键 122×48 (248,290)
    const used = d.attempts.length, info = mc.attemptInfo();
    h += fcard(12, 272, 366, 76) + tx('今日挑战', 24, 278, { b: 1, s: 12 }) + InfoBtn('daily', 76, 273) + tx(`${this.CFG.game.race.laps || 25} 圈`, 160, 280, { w: 80, al: 'right', c: '#7A6F58' });
    [['第1次', 0], ['第2次', 2], ['练习', 3]].forEach(([n, f0], i) => { const st = used > i ? '已用' : i === 1 ? '广告' : ''; h += px(`${U}icon_attempt_12x12x5.png`, 12 + i * 76 + 26, 300, 24, 24, 5, used > i ? 1 : f0) + tx(`${n}${st ? ' ' + st : ''}`, 12 + i * 76, 328, { w: 76, al: 'center', c: '#7A6F58' }); });
    h += nbtn('orange', info.needAd ? '看广告 · 开始' : info.prize ? '开始挑战' : '练习赛', 248, 290, 122, 'data-a="start"');
    // 席位：板凳 4 × 2（87×50，间距 6）；出战车手不在板凳里；空位 → 星探；未扩建 → 商店设施；满 8 席（roster = 8）时第 8 格写「席位已满」（「+」下方），未满不画
    const bench = s.team.roster.filter((x) => x.id !== r.id), maxS = this.M.seats.max;
    h += tx(`车队席位 ${s.team.roster.length} / ${s.team.seats}`, 12, 358, { b: 1, s: 12 }) + tx('点车手 → 详情 / 换出战', 178, 360, { w: 200, al: 'right', c: '#7A6F58' });
    for (let i = 0; i < 8; i++) {
      const x = 12 + (i % 4) * 93, y = 378 + Math.floor(i / 4) * 56;
      if (i < bench.length) h += BenchCell(bench[i], mc.def(bench[i].id).grade, x, y);
      else if (i < s.team.seats - 1) h += `<button class="bench empty" data-tab="scout" aria-label="空席位：去星探" style="left:${x}px;top:${y}px;width:87px;height:50px">${px(`${U}bench_cell_empty_44x25.png`, 0, 0, 87, 50)}</button>`;
      else if (s.team.seats < maxS) h += `<button class="bench lockd" data-a="gofac" aria-label="未扩建席位：去商店扩建" style="left:${x}px;top:${y}px;width:87px;height:50px">${px(`${U}bench_cell_empty_44x25.png`, 0, 0, 87, 50, 1, 0, 'dim')}${px(`${U}icon_lock_12x12x2.png`, 31, 13, 24, 24, 2, 0)}</button>`;
      else if (s.team.roster.length >= s.team.seats) h += px(`${U}bench_cell_empty_44x25.png`, x, y, 87, 50, 1, 0, 'dim nofill') + tx('席位已满', x, y + 35, { w: 87, al: 'center', s: 10, c: '#7A6F58' });  // X-52：仅真满 8/8 才写；字放在「+」下方不重叠（原 y+18 压在「+」上）
      // 未满（如 6/8）：第 8 格是出战车手占的席位，不画（只有可用的空席才画「+」）
    }
    return this.page(h);
  }
  // 比赛（layout.onescreen.race）：预告 0–88 / 摘要 92–124（→ ⓘ）/ chip 128–156 / 次数 160–236 / 技能 + 维修 240–292 / 赛前准备 296–386 / 开始键贴底
  tab_race() {
    const mc = this.mc, s = mc.s, d = mc.rollDay(), info = mc.attemptInfo(), r = mc.active(), E = this.CFG.game.environment, env = d.env, th = mc.theme(), ex = this.ex;
    const rec = []; if (env.weather === 'rain') rec.push('ES01'); if (env.temp === 'hot') rec.push('ES02'); if (env.temp === 'cold') rec.push('ES03'); if (env.weather !== 'clear' || env.temp !== 'normal') rec.push('ES04');
    const sl = s.team.skillSlots[r.id] || [null, null], recEq = rec.filter((id) => sl.includes(id)).length;
    const TC = this.trackCardInfo(), dy = TC ? TC.shift : 0, laps = mc.raceLaps() || this.CFG.game.race.laps || 25; // v2.0e ①b 赛道卡：②–⑥ 下移 shift（tracks_ui.json raceCard，80）
    let h = `<div class="fcard" style="left:12px;top:0;width:366px;height:88px;background-image:url(${U}env/forecast_card_${env.weather}_183x44.png)">${sp(`env/weather_${env.weather}_32.png`, 32, 32, 1, 0, 6, 6)}${sp(`env/temp_${env.temp}_16.png`, 16, 16, 1, 0, 42, 6)}${tx(`${E.weatherTable[env.weather].label} · ${E.temperatureTable[env.temp].label}  约 ${env.tempC}°（±3°）`, 124, 12, { s: 12, b: 1 })}${tx(`今日 ${laps} 圈 · ${th.name}${env.change ? ` · 第 ${env.change.atLap} 圈起转雨` : ''}`, 124, 34, { c: '#7A6F58' })}${rec.length ? tx(`推荐：${rec.map((id) => mc.skill(id).name).join(' / ')}`, 124, 52, { c: '#1A4A8F' }) : ''}</div>`;
    if (TC) h += this.trackCard(TC);
    h += `<button class="sumrow" data-a="info" data-k="race" style="left:12px;top:${92 + dy}px;width:366px;height:32px">${fcard(0, 0, 366, 32)}${tx(`${d.dateKey} · ${s.league.tier} ${this.M.league.names[s.league.tier]} · AI 成长 ${this.M.league.growth[s.league.tier]}`, 10, 9, { c: '#33406B' })}${px(`${U}btn_info_16x16x3.png`, 334, 0, 32, 32, 3, 0)}</button>`;
    const chips = [th.name]; if (env.temp !== 'normal' || env.weather !== 'clear') { const tr = mc.def(r.id).envTrait; chips.push(`出战车手 ${tr === 'heatHater' ? '怕热' : tr === 'coldHater' ? '怕冷' : '无体质'}`); } if (rec.length) chips.push(`推荐技能 已装 ${recEq}`);
    h += `<div class="chiprow" style="left:12px;top:${132 + dy}px">${chips.slice(0, 3).map((t, i) => chip(i === 0 ? 3 : 0, t, 0, 0, true)).join('')}</div>`;
    const used = d.attempts.length, lg = info.league;
    h += fcard(12, 160 + dy, 366, 76);
    [['第 1 次', '免费'], ['第 2 次', '看广告'], ['练习', '只给经验']].forEach(([a, b], i) => { const x = 12 + i * 118 + 12, done = used > i; h += px(`${U}icon_attempt_12x12x5.png`, x + 47, 166 + dy, 24, 24, 5, done ? 1 : [0, 2, 3][i]) + tx(a, x, 192 + dy, { w: 118, al: 'center', s: 12, b: 1, c: done ? '#7A6F58' : '#1D2B53' }) + tx(done ? '已用' : b, x, 206 + dy, { w: 118, al: 'center', c: '#7A6F58' }); });
    h += tx(`本场第 ${info.n} 次 · ${info.prize ? `奖金 ×${this.M.league.cashMul[s.league.tier]}` : '无奖金'} · 经验 ${Math.round(info.xpMul * 100)}% · ${lg ? '计入联赛' : '不计联赛'}`, 12, 220 + dy, { w: 366, al: 'center', c: lg ? '#1D2B53' : '#7A6F58' });
    h += fcard(12, 240 + dy, 366, 52) + this.skillSlot(r, 0, 20, 246 + dy) + this.skillSlot(r, 1, 72, 246 + dy) + tx(`技能 ${sl.filter(Boolean).length} / ${mc.slotsOpen(r)}`, 124, 259 + dy, { c: '#33406B' });
    if (this.M.optional.repair) { const R = this.M.repair, rl = s.team.repairLv; h += `<button class="sumrow rep" data-a="gofac" aria-label="维修团队" style="left:220px;top:${250 + dy}px;width:150px;height:32px">${fcard(0, 0, 150, 32)}${rl ? px(`${U}res/repair_lv${rl}_16.png`, 6, 0, 32, 32) : ''}${tx(`维修 Lv${rl} · 绿区 ${String(rl ? R.greenWidth[rl - 1] : 0.2).replace(/^0/, '')}`, 42, 9, { c: '#1D2B53' })}</button>`; }
    const prepOn = this.M.optional.prep && mc.prepAllowed(info.n);
    h += tx('赛前准备（本场带 1 件）', 12, 296 + dy, { b: 1, s: 12 });
    if (prepOn) h += Object.entries(this.M.prep.items).map(([k, it], i) => { const on = d.prep === k; return `<button class="prep${on ? ' sel' : ''}" data-a="prep" data-k="${k}" style="left:${12 + i * 186}px;top:${312 + dy}px;width:180px;height:72px">${fcard(0, 0, 180, 72, on)}${sp(`res/prep_${k === 'partPack' ? 'partpack' : 'startcash'}_32.png`, 32, 32, 1, 0, 2, 2)}<b>${it.name}</b><small>¥${it.price}${on ? ' · 已选' : ''}</small>${on ? px(`${U}icon_check_7x7.png`, 160, 6, 14, 14) : ''}</button>`; }).join('');
    else h += tx('本场不可用（仅计入联赛的第 1、2 场）', 12, 320 + dy, { c: '#7A6F58' });
    h += nbtn('orange', info.needAd ? `开始比赛 · 第 ${info.n} 次（看广告）` : info.prize ? `开始比赛 · 第 ${info.n} 次` : `练习赛（第 ${info.n} 次）`, 12, 526 + ex, 366, 'data-a="start"');
    return this.page(h);
  }
  // ---------- v2.0e 多赛道 UI（§20.5；美术 tracks_ui.json：raceCard / detailSheet；文字一律 12px，§19 R5 / 用户“最小 12px”）----------
  // A43 周一“新赛道”横幅（tracks_ui.json newTrackBanner：366×32，主题色底 + 24×18 迷你图 + 12px 白字；可关，每周一次；晨星周不出）
  trackBanner() {
    const TC = this.trackCardInfo(), B = this.TUI && this.TUI.newTrackBanner; if (!TC || !B || TC.id === 'morningstar' || this.mc.s.trackBannerWk === this.mc.week()) return '';
    const T = 'assets/ui/tracks/', mm = B.miniMap || { x: 6, y: 6, w: 24, h: 18 }, t = B.text || { x: 40, y: 9 };
    return `<div class="trkbnr" style="left:12px;top:44px;width:${B.w || 366}px;height:${B.h || 32}px;background-image:url(${T}banner_new_track_${TC.id}_183x16.png)"><i style="left:${mm.x}px;top:${mm.y}px;width:${mm.w}px;height:${mm.h}px;background-image:url(${T}minimap_${TC.id}_24x18.png)"></i><span style="left:${t.x}px;top:${t.y}px">${esc((t.fmt || '新赛道：{name} · 本周').replace('{name}', TC.name))}</span><button data-a="trkbnr" aria-label="关闭" style="left:${(B.close && B.close.x) || 338}px;top:${(B.close && B.close.y) || 4}px">×</button></div>`;
  }
  trackCardInfo() {
    const mc = this.mc, T = this.M.tracks, TU = this.TUI; if (!T || T.enabled === false || this.M.league.trackRotation === 'lite' || !TU) return null;
    const id = mc.trackFor() || 'morningstar', d = T.defs[id] || null, RC = TU.raceCard || {};
    return { id, d, name: (d && d.name) || (TU.names && TU.names[id]) || '晨星环道', laps: mc.raceLaps() || this.CFG.game.race.laps, chips: (TU.chipsDefault && TU.chipsDefault[id]) || [], rec: (TU.recommendDefault && TU.recommendDefault[id]) || '', RC, y: (RC.H694 && RC.H694.y) || 92, h: (RC.H694 && RC.H694.h) || 76, shift: ((RC.H694 && RC.H694.y) || 92) + ((RC.H694 && RC.H694.h) || 76) - 88 };
  }
  trackCard(TC) {
    const RC = TC.RC, T = 'assets/ui/tracks/', col = { overtake: ['#EADCFF', '#7A3FD0'], tyre: ['#FFE2C8', '#C8501E'], weather: ['#D6E8FF', '#2F6FC0'] }, ct = (this.TUI.chipFrames && this.TUI.chipFrames.textColor) || {};
    const mm = RC.minimap || { x: 8, y: 8, w: 84, h: 60 }, nm = RC.name || { x: 104, y: 8 }, chp = RC.chips || { x: 104, y: 30, h: 20, gap: 4 }, rc = RC.recommend || { x: 104, y: 54, textX: 20 };
    let x = chp.x, chips = '';
    for (const c of TC.chips.slice(0, 3)) { const w = 14 + Array.from(c.text).reduce((a, ch) => a + (ch.charCodeAt(0) > 255 ? 12 : 6), 0); chips += `<span class="trkchip" style="left:${x}px;top:${chp.y}px;width:${w}px;height:${chp.h}px;background:${(col[c.kind] || col.weather)[0]};color:${ct[c.kind] || (col[c.kind] || col.weather)[1]}">${c.text}</span>`; x += w + (chp.gap || 4); }
    return `<button class="trkcard" data-a="trk" data-k="${TC.id}" aria-label="赛道详情" style="left:${RC.x || 12}px;top:${TC.y}px;width:${RC.w || 366}px;height:${TC.h}px;background-image:url(${T}track_card_${TC.id}_183x38.png)">`
      + `<i class="sp" style="left:${mm.x}px;top:${mm.y}px;width:${mm.w}px;height:${mm.h}px;background-image:url(${T}minimap_${TC.id}_84x60.png);background-size:${mm.w}px ${mm.h}px"></i>`
      + tx(`${TC.name} · ${TC.laps} 圈`, nm.x, nm.y, { s: 12, b: 1, c: nm.color || '#1D2B53' }) + chips
      + (TC.rec ? px(`${T}icon_chip_recommend_8x8.png`, rc.x, rc.y + 1, 12, 12) + tx(TC.rec, rc.x + (rc.textX || 20) - 4, rc.y, { s: 12, c: rc.color || '#1F4F8F' }) : '')
      + px(`${U}btn_info_16x16x3.png`, 334, 4, 32, 32, 3, 0) + '</button>';
  }
  // ⓘ 赛道详情弹层（tracks_ui.json detailSheet：头图 72 + 大地图 340×200 + 5 行“怎么打” + 本周环境 + 知道了；H694 高 566 / H844 高 652）
  trackSheet(id) {
    const TU = this.TUI || {}, DS = TU.detailSheet || {}, big = this.H >= 844, G = (big ? DS.H844 : DS.H694) || { header: 72, map: { x: 13, y: 84, w: 340, h: 200 }, lines: { y: 292, step: 20 }, env: { y: 400 }, close: { bottom: 8, h: 48 }, sheetH: 566 };
    const T = 'assets/ui/tracks/', d = (this.M.tracks && this.M.tracks.defs[id]) || null, pv = (d && d.preview) || {}, tier = this.mc.s.league.tier, E = this.CFG.game.environment;
    const name = (d && d.name) || (TU.names && TU.names[id]) || '晨星环道', nz = d ? d.overtake.length : this.CFG.game.overtake.zones.length;
    const lines = d ? [`车手：推荐 ${(pv.fit || [])[0] || '-'}`, `技能 / 卡牌：${(pv.fit || [])[1] || '-'}`, `进站：${pv.stops || '-'} · ${pv.window || ''}`, `轮胎：${pv.tyre || '-'} · 磨胎 ×${d.tireWearMul}`, `超车区 ${nz} 个 · 维修通道 ${(d.pit && d.pit.laneTimeSec) || 4} s · ${d.laps} 圈 × ${d.lapSec} s`]
      : ['标准赛道：联机 / 自由赛 / 教程默认', '车手：均衡即可', `进站：${(TU.recommendDefault && TU.recommendDefault.morningstar) || '1 停'}`, '轮胎：软→中', `超车区 ${nz} 个 · 维修通道 4 s · 25 圈 × 15 s`];
    const tbl = (d && d.env && d.env[tier]) || E.leagueTable[tier] || E.leagueTable.L1, pct = (o, lab) => { const t = Object.values(o).reduce((a, b) => a + b, 0) || 1; return Object.entries(o).map(([k, v]) => `${lab[k].label} ${Math.round(100 * v / t)}`).join(' '); };
    const L = G.lines || { y: 292, step: 20 }, M = G.map || { x: 13, y: 84, w: 340, h: 200 }, hh = G.sheetH || 566, cl = G.close || { bottom: 8, h: 48 };
    let h = `<i class="sp" style="left:0;top:0;width:366px;height:${G.header || 72}px;background-image:url(${T}sheet_header_${id}_183x36.png);background-size:366px ${G.header || 72}px"></i>`;
    h += d ? `<img class="trktitle" src="${T}title_${id}.png" alt="${name}" style="left:16px;top:18px" onload="this.style.width=this.naturalWidth*2+'px';this.style.height=this.naturalHeight*2+'px'">` : tx(name, 16, 22, { s: 12, b: 1, c: '#FFFFFF', css: 'text-shadow:1px 1px 0 #1D2B53' });
    h += `<i class="sp" style="left:${M.x}px;top:${M.y}px;width:${M.w}px;height:${M.h}px;background-image:url(${T}map_${id}_340x200.png);background-size:${M.w}px ${M.h}px"></i>`;
    h += lines.map((t, i) => tx(t, 16, L.y + i * L.step, { s: 12, w: 334 })).join('');
    const ey = (G.env && G.env.y) || 400;
    h += tx(`本周环境（${tier}）`, 16, ey, { s: 12, b: 1 }) + tx(`天气 ${pct(tbl.weather, E.weatherTable)} · 气温 ${pct(tbl.temperature, E.temperatureTable)}`, 16, ey + 18, { s: 12, w: 334, c: '#33406B' });
    h += nbtn('orange', '知道了', 12, hh - (cl.bottom || 8) - (cl.h || 48), 342, 'data-a="closesheet"');
    return [hh, h];
  }
  // 联赛（layout.onescreen.league）：头 0–48 /（L1 或在传奇榜）分段 52–88 / 表头 / 10 行 × 36 / 奖励条 436–476
  tab_league() {
    const mc = this.mc, s = mc.s, L = s.league, C = this.M.league, th = mc.theme();
    const leftH = Math.max(0, Math.ceil((nextMonday(mc.now(), mc.tz) - mc.now()) / 3600000)), nm = C.names[L.tier];
    let h = px(`${U}league/league_${L.tier}_32.png`, 12, 0, 48, 48) + tx(nm, 64, 0, { s: 24, b: 1, css: 'line-height:30px' });
    if (L.protectSeasons > 0) h += px(`${U}icon_protect_10x11.png`, 70 + nm.length * 24, 6, 20, 22);
    const wkT = this.trackCardInfo(); // v2.0e：联赛页顶部“本周：赛道名”（并进主题 chip）
    h += `<span class="chip" style="right:12px;top:6px;font-size:12px;font-family:FP12,sans-serif;border-image-source:url(${U}_f/chip_tag_9s_f3.png)">${th.name}${wkT ? ' · 本周：' + wkT.name : ''}</span>`;
    h += tx(`${L.seasonKey} · 距周一结算 ${Math.floor(leftH / 24)} 天 ${leftH % 24} 时${L.protectSeasons > 0 ? ' · 升级保护' : ''}`, 64, 32, { c: '#7A6F58' });
    const segOn = L.tier === 'L1' || !!L.legend, o = segOn ? 40 : 0; if (!segOn) this.lgTab = 'week';
    if (segOn) h += Seg('lg', [['week', '本周'], ['legend', '传奇榜']], this.lgTab || 'week', 12, 52);
    if (segOn && this.lgTab === 'legend') return this.page(h + this.legendPanel(92));
    const rows = mc.standings(), hy = 52 + o;
    h += tx('名次', 12, hy, { c: '#7A6F58', w: 28, al: 'center' }) + tx('车队', 84, hy, { c: '#7A6F58' }) + ['一', '二', '三', '四', '五', '六', '日'].map((t, k) => tx(t, 190 + k * 20, hy, { c: '#7A6F58', w: 20, al: 'center' })).join('') + tx('总分', 330, hy, { c: '#7A6F58', al: 'right', w: 44 });
    const mondayMs = nextMonday(mc.now(), mc.tz) - 7 * 86400000, dayKeys = Array.from({ length: 7 }, (_, k) => new Date(mondayMs + k * 86400000 + mc.tz * 60000).toISOString().slice(0, 10)), today = mc.today();
    const up = C.upLine, down = C.downLine, lines = [];
    rows.forEach((r, i) => {
      const ry = 70 + o + i * 36, hum = r.kind === 'human';
      h += `<i class="nbg row" style="border-image-source:url(${U}_f/league_row_9s_h18_f${hum ? 2 : i % 2}.png);left:12px;top:${ry}px;width:366px;height:36px"></i>`;
      h += tx(i + 1, 12, ry + 11, { w: 28, al: 'center', b: 1, s: 12, c: i < 3 ? '#B9540A' : '#1D2B53' }) + `<img class="sp" src="${U}${hum ? 'league/team_player_18.png' : `league/team_${r.id}_18.png`}" style="left:44px;top:${ry}px;width:36px;height:36px" alt="">` + tx(esc(r.name), 84, ry + 3, { s: 12 }) + tx(esc(r.driverRef || ''), 84, ry + 19, { c: '#7A6F58' });
      for (let k = 0; k < 7; k++) {
        const x = r.days.find((q) => q.dateKey === dayKeys[k]); let f = 0, t = '';
        if (dayKeys[k] > today) f = 0; else if (x && x.pos > 0) { f = x.dropped ? 2 : dayKeys[k] === today ? 3 : 1; t = x.points; } else f = dayKeys[k] === today ? 3 : 4;
        h += px(`${U}league_day_9x9x5.png`, 191 + k * 20, ry + 9, 18, 18, 5, f) + (t !== '' ? tx(t, 190 + k * 20, ry + 11, { w: 20, al: 'center', c: x.dropped ? '#8B94A3' : dayKeys[k] === today ? '#B9540A' : '#1D2B53' }) : '');
      }
      h += tx(r.points, 330, ry + 11, { al: 'right', w: 44, s: 12, b: 1 });
      const nxt = rows[i + 1];
      if (nxt && r.points >= up && nxt.points < up) lines.push(['up', ry + 36]);
      if (nxt && r.points >= down && nxt.points < down) lines.push(['down', ry + 36]);
    });
    for (const [k, y] of lines) h += px(`${U}league_line_${k}_183x7.png`, 12, y - 7, 366, 14);
    const by = 436 + o, st = this.M.league.stars, ws = mc.weekStarsNow();
    h += fcard(12, by, 366, 40) + this.weekStrip(by);
    h += `<button class="nbtn cream k-mini" data-a="info" data-k="league" style="left:278px;top:${by + 4}px;width:96px;--b0:url(${UA}_f/btn_meta_mini_cream_9s_f0.png);--b1:url(${UA}_f/btn_meta_mini_cream_9s_f1.png);--b2:url(${UA}_f/btn_meta_mini_cream_9s_f2.png)"><span>奖励说明</span>${px(`${U}btn_info_16x16x3.png`, 70, 7, 18, 18, 3, 0)}</button>`;
    return this.page(h);
  }
  // 奖励条（layout.onescreen.league.week_strip；Y-36）：L1 =「本周」+ 周星条 +「累计 x / 10 星进传奇榜」；在榜 =「传奇榜 · 累计 N 星」；L2 以下不评星 =「上周 76 分 · 升级线 104」
  weekStrip(by, legendPage = false) {
    const mc = this.mc, L = mc.s.league, C = this.M.league, st = C.stars;
    if (L.tier !== 'L1' && !L.legend) { const lw = L.history[0]; return tx(lw ? `上周 ${lw.points} 分 · 升级线 ${C.upLine}` : `升级线 ${C.upLine} 分`, 20, by + 13, { s: 12, b: 1, w: 250 }); }
    if (legendPage || L.legend) return px(`${U}res/res_star_16.png`, 18, by + 4, 32, 32) + tx(`传奇榜 · 累计 ${L.stars} 星`, 58, by + 13, { s: 12, b: 1, w: 210 });
    const ws = mc.weekStarsNow() || 0;
    return tx('本周', 20, by + 13, { s: 12, b: 1 }) + px(`${U}week_stars_33x5x6.png`, 60, by + 15, 66, 10, 6, ws) + tx(`累计 ${L.stars} / ${st.legendAt} 星进传奇榜`, 136, by + 13, { s: 12, w: 140 });
  }
  // 传奇榜分段：本机没有全服传奇榜数据，显示自己的传奇状态 + 赛季记录（10 条 / 页，Pager）——见 v2_open_decisions X-24
  legendPanel(y0) {
    const mc = this.mc, L = mc.s.league, C = this.M.league, hs = L.history, PER = 8, pages = Math.max(1, Math.ceil(hs.length / PER)); this.lgPage = Math.min(this.lgPage || 0, pages - 1);
    const ws = mc.weekStarsNow() || 0, tc = '#7A6F58';
    // th（92–108）：名次 12 / 车队 84 / 本周星 190 / 累计星（右 378）
    let h = tx('名次', 12, y0, { c: tc, w: 28, al: 'center' }) + tx('车队', 84, y0, { c: tc }) + tx('本周星', 190, y0, { c: tc }) + tx('累计', 330, y0, { c: tc, w: 48, al: 'right' });
    const ry = y0 + 18; // 本机只有自己的一行（没有全服数据，X-24 / X-39）：行高 36、本周星条 x190、累计星图标 318 + 数字右对齐 374
    h += `<i class="nbg row" style="border-image-source:url(${U}_f/league_row_9s_h18_f2.png);left:12px;top:${ry}px;width:366px;height:36px"></i>` + tx(L.legend ? '1' : '-', 12, ry + 11, { w: 28, al: 'center', b: 1, s: 12, c: '#B9540A' })
      + `<img class="sp" src="${U}league/team_player_18.png" style="left:44px;top:${ry}px;width:36px;height:36px" alt="">` + tx('我的车队', 84, ry + 3, { s: 12 }) + tx(esc(this.dn(mc.s.team.active)), 84, ry + 19, { c: tc })
      + px(`${U}week_stars_33x5x6.png`, 190, ry + 13, 66, 10, 6, ws) + px(`${U}res/res_star_16.png`, 318, ry + 2, 32, 32) + tx(L.stars, 340, ry + 11, { s: 12, b: 1, w: 34, al: 'right' });
    h += tx(L.legend ? `在榜 · 月初星数减半，低于 ${C.stars.legendKeepAt} 掉回 L1 周表` : `累计 ${C.stars.legendAt} 星进榜 · 还差 ${Math.max(0, C.stars.legendAt - L.stars)} 星`, 12, ry + 42, { c: tc, w: 366 });
    h += tx('赛季记录', 12, ry + 64, { c: tc }) + tx('联赛', 140, ry + 64, { c: tc }) + tx('名次', 230, ry + 64, { c: tc }) + tx('积分', 330, ry + 64, { c: tc, w: 44, al: 'right' });
    hs.slice(this.lgPage * PER, this.lgPage * PER + PER).forEach((r, i) => { const y = ry + 80 + i * 24; h += tx(r.seasonKey || '-', 12, y, { s: 12 }) + tx(`${r.tier}${r.to !== r.tier ? ` → ${r.to}` : ''}`, 140, y, { s: 12, c: r.moved > 0 ? '#1E7A3A' : r.moved < 0 ? '#B02A1E' : '#1D2B53' }) + tx(`第 ${r.rank} 名`, 230, y, { s: 12 }) + tx(r.points, 330, y, { s: 12, b: 1, w: 44, al: 'right' }); });
    if (!hs.length) h += tx('还没有赛季记录', 0, ry + 100, { w: 390, al: 'center', c: tc });
    h += Pager('lgd', this.lgPage, pages, 12, 474); // Pager 474–510（页面坐标）
    const by = 514; // 奖励条 514–554
    h += fcard(12, by, 366, 40) + this.weekStrip(by, true) + `<button class="nbtn cream k-mini" data-a="info" data-k="league" style="left:278px;top:${by + 4}px;width:96px;--b0:url(${UA}_f/btn_meta_mini_cream_9s_f0.png);--b1:url(${UA}_f/btn_meta_mini_cream_9s_f1.png);--b2:url(${UA}_f/btn_meta_mini_cream_9s_f2.png)"><span>奖励说明</span>${px(`${U}btn_info_16x16x3.png`, 70, 7, 18, 18, 3, 0)}</button>`;
    return h;
  }
  // 星探（layout.onescreen.scout）：头 0–36（图鉴 / 席位 / 扩建）/ 3 张紧凑卡 / 挖掘 + 星探券（bottom）/ 概率行 + ⓘ（bottom）
  tab_scout() {
    const mc = this.mc, s = mc.s, ex = this.ex; mc.expireCandidates(); this.dexSee();
    let h = tx('星探', 12, 0, { s: 24, b: 1, css: 'line-height:36px' }) + nbtn('cream', '图鉴', 84, 2, 68, 'data-a="dex"', false, 'mini') + tx(`席位 ${s.team.roster.length} / ${s.team.seats}`, 160, 10, { s: 12, b: 1, al: 'right', w: 140 });
    h += nbtn('cream', '扩建', 310, 2, 68, 'data-a="seat"', mc.seatPrice() == null, 'mini');
    [40, 174, 308].forEach((cy, i) => { const c = mc.candidateAt(i); h += c ? this.scoutCard({ ...c, slot: i }, cy) : px(`${U}scout_slot_empty_183x64.png`, 12, cy, 366, 128); });
    h += `<button class="sbig dig" data-a="scout" style="left:12px;top:${442 + ex}px;width:178px;height:48px;background-image:url(${U}btn_scout_dig_89x24x3.png);background-size:534px 48px"><b style="left:100px">${fmtN(this.M.scout.price)}</b></button>`;
    h += `<button class="sbig tick" data-a="scoutT" ${s.wallet.scoutTickets ? '' : 'disabled'} style="left:200px;top:${442 + ex}px;width:178px;height:48px;background-image:url(${U}btn_scout_ticket_89x24x3.png);background-size:534px 48px"><b style="left:126px">×${s.wallet.scoutTickets}</b></button>`;
    const tk = this.mc.scoutTableKey(), p = this.mc.scoutProbs(), hint = this.mc.scoutHint(); // §8.1.1：按当前联赛取表
    h += tx(`挖掘 ${tk === 'legend' ? '传奇榜' : tk}：D ${p.D} · C ${p.C} · B ${p.B} · A ${p.A}（无保底）`, 12, 498 + ex, { c: '#7A6F58' }) + InfoBtn('scout', 346, 494 + ex);
    // V20C-10：12px 提示行（算进一屏高度：498 + 14 + 4 + 14 = 530 + ex ≤ BH）
    h += tx(`本联赛最高出 ${hint.top} 级 · ${hint.next ? `升到 ${hint.next.tier} 解锁 ${hint.next.grade} 级` : '已是最高品级'}`, 12, 516 + ex, { s: 12, b: 1, c: '#B9540A', w: 330 });
    return this.page(h);
  }
  // 紧凑星探卡 366×128（components.scout_card.in_card_art，art ×2）；新挖到的卡播翻牌 → 揭晓（anim.flip / revealA / revealSweep 的 compact 组）
  scoutCard(c, y) {
    const mc = this.mc, d = mc.def(c.id), g = d.grade, fee = this.M.scout.signFee[g];
    const left = c.locked ? -1 : c.expiresAt - Math.floor(mc.now() / 1000), hh = Math.floor(left / 3600), mm = Math.floor(left % 3600 / 60), ss = left % 60;
    const frame = c.locked ? 2 : left < 3600 ? 1 : 0, ctxt = c.locked ? '已锁定' : `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
    const trait = d.envTrait === 'heatHater' ? chip(1, '怕热', 0, 0, true) : d.envTrait === 'coldHater' ? chip(2, '怕冷', 0, 0, true) : '';
    const bars = STAT_KEYS.map((k, i) => { const v = Math.max(0, Math.min(100, d.init[i])), ry = A2([15, 21, 27, 33, 39][i]); return tx(STAT_CN[k], 80, ry - 2, { c: '#7A6F58', css: 'line-height:13px' }) + (v > 0.6 ? `<i class="sp fill" style="left:118px;top:${ry + 2}px;width:${Math.max(2, A2(Math.round(v * 0.75)))}px;height:6px;border-image-source:url(${U}stat_fill_base_9s_4x4.png)"></i>` : '') + tx(Math.round(v), 268, ry - 3, { w: 30, al: 'right', s: 12, b: 1, css: 'line-height:14px' }); }).join('');
    const fx = this.fx && this.fx.slots.includes(c.slot) ? this.fx.slots.indexOf(c.slot) : -1, dl = fx * 120;
    const anim = fx < 0 ? '' : `<i class="fx fx-flip" style="left:0;top:0;width:366px;height:128px;background-image:url(${U}scout_flip_183x64x6.png);--n:-2196px;--d:${dl}ms"></i>` + (g === 'A' ? `<i class="fx fx-rev a" style="left:-48px;top:-48px;width:462px;height:224px;background-image:url(${U}fx_reveal_A_231x112x8.png);--n:-3696px;--d:${dl + 300}ms"></i>` : `<i class="fx fx-rev s" style="left:0;top:0;width:366px;height:128px;background-image:url(${U}fx_reveal_sweep_183x64x6.png);--n:-2196px;--d:${dl + 300}ms"></i>`);
    return `<div class="dcard scoutc" style="left:12px;top:${y}px;width:366px;height:128px;background-image:url(${U}scout_card_${g}_183x64.png)">`
      + `<img class="av" src="${U}avatars/avatar_${c.id}_32x32.png" style="left:6px;top:6px" alt="">${px(`${U}grade_tab_15x15x4.png`, -2, -2, 30, 30, 4, GI[g])}`
      + `<div class="idrow" style="left:80px;top:6px"><b>${this.dn(c.id)}</b>${chip(0, ARCH_CN[d.arch] || d.archCN || '', 0, 0, true)}${trait}</div>`
      + `<span class="pill" style="left:256px;top:6px;width:100px;height:22px">${nbg('pillbg fillp', `_f/pill_countdown_9s_f${frame}.png`)}${sp('icon_clock_7x7.png', 7, 7, 1, 0, 2, 2)}<em style="color:${frame === 2 ? '#8A5A00' : '#FFF1D8'}">${ctxt}</em></span>`
      + bars + px(`${U}icon_coin_mini_8x8.png`, 8, 78, 16, 16) + tx(fmtN(fee), 24, 79, { c: '#8A5A00', b: 1 }) + (c.locked ? px(`${U}badge_locked_20x22.png`, 326, -8, 40, 44) : '')
      + fbtn(`${U}btn_card_sign_34x16x3.png`, 144, 90, 68, 32, `data-a="sign" data-i="${c.slot}" aria-label="签约"`)
      + (c.locked ? fbtn(`${U}btn_card_unlock_34x16x3.png`, 216, 90, 68, 32, 'data-a="unlock" aria-label="解锁"') : fbtn(`${U}btn_card_lock_34x16x3.png`, 216, 90, 68, 32, `data-a="lock" data-i="${c.slot}" aria-label="锁定"`))
      + fbtn(`${U}btn_card_discard_34x16x3.png`, 288, 90, 68, 32, `data-a="discard" data-i="${c.slot}" aria-label="放弃"`) + anim + '</div>';
  }
  // 图鉴（31 名车手，迷你头像 8 × 4；见过 = 在车队里 / 挖到过）；“见过”记在本机 ar.dex，不进局外存档
  dexSeen() { if (!this._dex) { try { this._dex = new Set(JSON.parse((this.platform && this.platform.storage.get('ar.dex')) || '[]')); } catch (e) { this._dex = new Set(); } } return this._dex; }
  dexSee() {
    const seen = this.dexSeen(), n = seen.size, mc = this.mc; for (const r of mc.s.team.roster) seen.add(r.id); for (let i = 0; i < 3; i++) { const c = mc.candidateAt(i); if (c) seen.add(c.id); }
    if (seen.size !== n) try { this.platform.storage.set('ar.dex', JSON.stringify([...seen])); } catch (e) {}
  }
  dexSheet() {
    const all = [this.D.starter, ...this.D.drivers], seen = this.dexSeen(), own = new Set(this.mc.s.team.roster.map((r) => r.id)), F = this.dexF || 'all';
    let h = tx(`车手图鉴  见过 ${all.filter((d) => seen.has(d.id)).length} / ${all.length} · 拥有 ${own.size}`, 12, 13, { s: 12, b: 1 }) + Seg('dex', [['all', '全部'], ['D', 'D'], ['C', 'C'], ['B', 'B'], ['A', 'A']], F, 8, 40, 350);
    all.filter((d) => F === 'all' || d.grade === F).forEach((d, i) => { const x = 3 + (i % 8) * 45, y = 82 + Math.floor(i / 8) * 50, sn = seen.has(d.id); h += px(`${U}avatars/${sn ? `avatar_mini_${d.id}` : 'avatar_mini_unknown'}_16x16.png`, x + 6, y + 2, 32, 32) + tx(sn ? d.id : '???', x, y + 36, { w: 45, al: 'center', c: '#33406B' }) + (own.has(d.id) ? px(`${U}icon_check_7x7.png`, x + 30, y + 26, 14, 14) : ''); });
    return [292, h];
  }
  // 商店（layout.onescreen.shop_skills / shop_facility）：分段「技能｜设施」；技能页 4 × 4 + 详情条 448–552；设施页 维修团队 / 车队席位
  tab_shop() {
    const mc = this.mc, s = mc.s, act = s.team.active, eq = new Set((s.team.skillSlots[act] || []).filter(Boolean)), st = this.shopTab || 'skills';
    let h = Seg('shop', [['skills', '技能'], ['fac', '设施']], st, 12, 0);
    if (st === 'fac') return this.page(h + this.facilityPanel());
    h += tx(`拥有 ${Object.keys(s.skills).length} / ${this.M.skills.list.length}`, 12, 42, { c: '#7A6F58', al: 'right', w: 366 });
    this.M.skills.list.forEach((k, i) => { h += SkillCell(k, s.skills[k.id], 12 + (i % 4) * 92, 60 + Math.floor(i / 4) * 96, { sel: this.selSkill === k.id, eq: eq.has(k.id), dim: !s.skills[k.id], attrs: `data-a="selskill" data-id="${k.id}"` }); });
    const sel = this.selSkill && mc.skill(this.selSkill), dy = 448;
    h += fcard(12, dy, 366, 104);
    if (sel) {
      const own = s.skills[sel.id], c = mc.skillUpCost(sel.id), lv = own ? own.lv : 1, sc = this.M.skills.lvScale;
      h += px(`${U}skill_frame_${sel.rar}_20x20.png`, 20, 456, 40, 40) + px(`${U}skills/skill_${sel.id}_16.png`, 24, 460, 32, 32) + tx(sel.name, 68, 456, { b: 1, s: 12 }) + tx(`${sel.rar}${ENVICON[sel.id] ? ' · 环境' : ''} · ${own ? 'Lv' + own.lv : '未拥有'}`, 12, 457, { al: 'right', w: 356, c: RAR_C[sel.rar] }) + tx(sel.desc, 68, 473, { w: 300, c: '#33406B', css: 'line-height:13px' });
      h += tx(`Lv1 ${Math.round(sc[0] * 100)}% → Lv${sc.length} ${Math.round(sc[sc.length - 1] * 100)}% · 当前 Lv${lv}`, 68, 500, { c: '#7A6F58' });
      h += nbtn('cream', eq.has(sel.id) ? '卸下' : '装备', 206, 512, 80, `data-a="equipsk" data-id="${sel.id}"`, !own, 'small') + nbtn('orange', c == null ? '已满级' : `${own ? '升级' : '购买'} ${fmtN(c)}`, 292, 512, 80, `data-a="buyskill" data-id="${sel.id}"`, c == null, 'small');
    } else h += tx('点技能格查看详情 / 购买 / 升级', 12, dy + 45, { w: 366, al: 'center', c: '#7A6F58', s: 12 });
    return this.page(h);
  }
  facilityPanel() {
    const mc = this.mc, s = mc.s, R = this.M.repair, rl = s.team.repairLv, rp = mc.repairPrice(), sp0 = mc.seatPrice(), max = this.M.seats.max, need = R.minDriverLv, okLv = mc.active().lv >= need;
    let h = '';
    if (this.M.optional.repair) {
      h += fcard(12, 40, 366, 120) + px(`${U}res/repair_lv${Math.max(1, rl)}_32.png`, 24, 56, 64, 64, 1, 0, rl ? '' : 'dim') + tx(`维修团队 Lv${rl} / ${R.maxLv}`, 108, 52, { b: 1, s: 12 });
      for (let k = 0; k < R.maxLv; k++) h += px(`${U}pip_lv_8x8x2.png`, 108 + k * 20, 70, 16, 16, 2, k < rl ? 1 : 0);
      const gw = (v) => String(v).replace(/^0/, '');
      h += tx(`进站绿区 ${rl ? R.greenWidth[rl - 1] : '0.20'} → ${rl < R.maxLv ? R.greenWidth[rl] : '已满'}`, 108, 92, { c: '#33406B' }) + tx(R.greenWidth.map((v, i) => `Lv${i + 1} ${gw(v)}`).join(' · '), 108, 106, { c: '#7A6F58' }) + tx(`需车手 Lv${need}（${okLv ? '已满足' : '未满足'}）`, 108, 120, { c: okLv ? '#1E7A3A' : '#B02A1E' });
      h += nbtn('orange', rp != null ? `升级 ${fmtN(rp)}` : '已满级', 268, 112, 100, 'data-a="repair"', rp == null, 'small');
    }
    h += fcard(12, 168, 366, 120) + px(`${U}tab_icon_team_16x16x2.png`, 24, 192, 64, 64, 2, 1) + tx(`车队席位 ${s.team.seats} / ${max}`, 108, 180, { b: 1, s: 12 });
    for (let k = 0; k < max; k++) h += px(`${U}pip_lv_8x8x2.png`, 108 + k * 20, 198, 16, 16, 2, k < s.team.seats ? 1 : 0);
    const EP = this.M.seats.expandPrice, base = this.M.seats.initial;
    h += tx(sp0 != null ? `已用 ${s.team.roster.length} 席 · 下一席位 ${fmtN(sp0)}` : `已达上限 ${max} 席`, 108, 220, { c: '#33406B' }) + tx(EP.slice(0, 2).map((p, i) => `${base + i}→${base + i + 1} ${fmtN(p)}`).join(' · ') + ' …', 108, 234, { c: '#7A6F58' }) + tx('扩建键也在星探页右上', 108, 248, { c: '#7A6F58' });
    h += nbtn('cream', sp0 != null ? `扩建 ${fmtN(sp0)}` : '已满', 268, 240, 100, 'data-a="seat"', sp0 == null, 'small');
    return h;
  }
  // ---------- 弹层：统一 openSheet，同一时间只开一层（R8）；从车手详情打开的技能选择 / ⓘ 关闭后回到车手详情 ----------
  openSheet(sh) { this.sheet = sh; this.render(); }
  closeSheet() { this.sheet = (this.sheet && this.sheet.back) || null; this.render(); }
  sheetHtml(sh) {
    const maxH = this.H - 96; let w = 366, hh = 0, inner = '';
    if (sh.type === 'driver') [hh, inner] = this.driverDetail(sh.id);
    else if (sh.type === 'picker') [hh, inner] = this.skillPicker(sh);
    else if (sh.type === 'info') [hh, inner] = this.infoSheet(sh.k);
    else if (sh.type === 'track') [hh, inner] = this.trackSheet(sh.k);
    else if (sh.type === 'dex') [hh, inner] = this.dexSheet();
    else if (sh.type === 'home') { w = 300; [hh, inner] = this.homeSheet(); }
    if (!inner) { this.sheet = null; return ''; }
    if (hh > maxH) console.error(`[onescreen] 弹层 ${sh.type} 高 ${hh} > H-96 = ${maxH}`);
    const top = 40 + Math.max(0, Math.round((this.BH - hh) / 2)); // 垂直居中在内容区
    return `<div class="m-modal" data-a="closesheet"><div class="m-dlg ${sh.type}" data-stop="1" style="left:${(390 - w) / 2}px;top:${top}px;width:${w}px;height:${hh}px">${inner}${CloseBtn(w - 36, 4)}</div></div>`;
  }
  // 车手详情（layout.onescreen.driver_dialog，366 × 430）：◀ n/N · id ▶ / 车手卡（卡内升级 / 训练小键换成 出战 / 放弃 + 突破次数）/ 训练 2 行 + ⓘ / 训练 5 键 / 技能槽 56×56 ×2 / 升级 · 突破券 / 一行说明
  // 王牌横幅（layout.onescreen.driver_dialog.ace）：金色框 342×28（ace_frame_9s_24x14，切 10 / 6 art）+ 16 art 图标显示 32（探出 2）+ 名 12px + 摘要 10px + ⓘ
  aceBanner(id, ace, r, y) {
    const nm = ace.name;
    return `<i class="nbg acebar" style="left:12px;top:${y}px;width:342px;height:28px;border-image-source:url(${U}ace_frame_9s_24x14.png)"></i>`
      + px(`${U}skills/ace_${id}_16.png`, 16, y - 2, 32, 32) + tx(nm, 12 + 44 - 12 + 12, y + 8, { s: 12, b: 1, c: '#6E4A00' }) + tx(ace.short, 12 + 44 + nm.length * 12 + 8, y + 9, { s: 10, c: '#7A5A10', w: 342 - 44 - nm.length * 12 - 8 - 40 })
      + InfoBtn(`ace_${id}`, 12 + 306, y - 2);
  }
  dn(id) { const a = ACE_OF(this.M, id); return a && a.driver ? a.driver : id; }
  driverDetail(id) {
    const mc = this.mc, s = mc.s, r = mc.entry(id); if (!r) return [0, ''];
    const T = this.M.train, eff = mc.trainEffect(r), wk = r.train.weekKey === mc.week() ? r.train.weekCount : 0, d = mc.def(id), ro = s.team.roster, idx = ro.findIndex((x) => x.id === id), B = this.M.breakthrough;
    const btMax = Math.max(0, Math.ceil((this.M.drivers.globalLevelCap - d.levelCap) / (B.levelCapStep || 5)));
    let h = fbtn(`${U}pager_prev_28x16x3.png`, 8, 4, 56, 32, 'data-a="pg" data-k="drv" data-d="-1" aria-label="上一位"', idx <= 0) + tx(`${idx + 1} / ${ro.length} · ${this.dn(id)}`, 64, 13, { w: 182, al: 'center', s: 12, b: 1 }) + fbtn(`${U}pager_next_28x16x3.png`, 246, 4, 56, 32, 'data-a="pg" data-k="drv" data-d="1" aria-label="下一位"', idx >= ro.length - 1);
    const act = id === s.team.active; // 出战 / 放弃 放进卡片内（卡片坐标：弹层 y 164 = 卡内 124），作为卡片子元素不与卡片互相遮挡
    const cardBtns = (act ? tx('出战中', 212, 128, { w: 68, al: 'center', s: 12, b: 1, c: '#1E7A3A' }) : nbtn('green', '出战', 212, 124, 68, `data-a="setactive" data-id="${id}"`, false, 'mini'))
      + nbtn('cream', '放弃', 286, 124, 68, `data-a="release" data-id="${id}"`, act, 'mini');
    h += this.driverCard(r, { x: 0, ty: 40, mode: 'dialog' }).replace(/<\/div>$/, cardBtns + '</div>');
    h += tx(`训练：¥${T.price} +${eff} 属性点（本周 ${Math.min(wk, T.fullPerWeek)} / ${T.fullPerWeek} 次满效果）`, 12, 212, { c: '#33406B' }) + tx(`终身 ${mc.trainUsed(r).toFixed(1)} / ${mc.trainCap(r)} · 规则全文点右侧 ⓘ`, 12, 226, { c: '#7A6F58' }) + InfoBtn('train', 322, 208);
    h += STAT_KEYS.map((k, i) => nbtn('green', `+${STAT_CN[k]}`, 7 + i * 71, 244, 68, `data-a="train" data-id="${id}" data-i="${i}"`, false, 'small')).join('');
    const sl = s.team.skillSlots[id] || [null, null];
    h += [0, 1].map((i) => { const x = [12, 186][i], y = 288; if (i >= mc.slotsOpen(r)) return px(`${U}skill_slot_lock_28.png`, x, y, 56, 56) + tx(`槽 ${i + 1}`, x + 64, y + 10, { s: 12, c: '#7A6F58' }) + tx(`Lv${this.M.drivers.skillSlotLevels[i]} 解锁`, x + 64, y + 30, { c: '#7A6F58' }); const k = sl[i] && mc.skill(sl[i]); return `<button class="skslot big" data-a="pick" data-id="${id}" data-slot="${i}" aria-label="技能槽 ${i + 1}" style="left:${x}px;top:${y}px;width:56px;height:56px">${k ? px(`${U}skill_frame_${k.rar}_28x28.png`, 0, 0, 56, 56) + px(`${U}skills/skill_${k.id}_16.png`, 12, 12, 32, 32) : px(`${U}skill_slot_empty_28.png`, 0, 0, 56, 56)}</button>` + (k ? tx(k.name, x + 64, y + 10, { s: 12, b: 1 }) + px(`${U}skill_stars_29x5x6.png`, x + 64, y + 30, 58, 10, 6, s.skills[k.id] ? s.skills[k.id].lv : 0) : tx('空槽', x + 64, y + 10, { s: 12, c: '#7A6F58' }) + tx('点框装备', x + 64, y + 30, { c: '#7A6F58' })); }).join('');
    const ace = ACE_OF(this.M, id), ay = ace ? 28 : 0; // §19.4.6：A 级在技能槽下多一行王牌横幅（28），其余行下移，弹层 430 → 458
    if (ace) h += this.aceBanner(id, ace, r, 348);
    h += nbtn('orange', `升级 ${fmtN(mc.levelFee(r.lv))}`, 12, 352 + ay, 166, `data-a="levelup" data-id="${id}"`, !!mc.canLevelUp(r)) + nbtn('blue', `突破券 ×${s.wallet.breakthroughTickets}`, 188, 352 + ay, 166, `data-a="bt" data-id="${id}"`, !(s.wallet.breakthroughTickets && mc.levelCap(r) < this.M.drivers.globalLevelCap));
    h += tx(`体质 ${d.envTrait === 'heatHater' ? '怕热' : d.envTrait === 'coldHater' ? '怕冷' : '无'} · 品级 ${d.grade} · 等级上限 Lv${mc.levelCap(r)}（突破 ${r.bt || 0} / ${btMax}）${mc.canLevelUp(r) === 'xp' ? ' · 经验不足' : ''}`, 0, 408 + ay, { w: 366, al: 'center', c: '#7A6F58' });
    return [434 + ay, h]; // 底边框 12：说明行 408–422 不压框
  }
  // 技能选择（layout.onescreen.skill_picker，366 × 480）：标题 40 + SkillCell 4 × 4（未拥有灰掉不可点）+ 卸下 342×48；点格 = 装备并关闭
  skillPicker(sh) {
    const mc = this.mc, s = mc.s, sl = s.team.skillSlots[sh.id] || [null, null], cur = sl[sh.slot];
    let h = tx(`选择技能 · 槽 ${sh.slot + 1} · ${this.dn(sh.id)}`, 12, 13, { s: 12, b: 1 });
    this.M.skills.list.forEach((k, i) => { const own = s.skills[k.id]; h += SkillCell(k, own, 7 + (i % 4) * 88, 40 + Math.floor(i / 4) * 96, { sel: cur === k.id, eq: sl.includes(k.id) && cur !== k.id, dim: !own, dis: !own, attrs: `data-a="pickset" data-id="${k.id}"` }); });
    h += nbtn('cream', '卸下', 12, 426, 342, 'data-a="pickset" data-id=""', !cur);
    return [480, h];
  }
  // 返回标题确认（X-18 美术版：🏠 → 二次确认）
  homeSheet() {
    return [160, px(`${U}btn_home_16x16x3.png`, 12, 8, 24, 24, 3, 0) + tx('返回标题？', 42, 12, { s: 12, b: 1 }) + tx('车队进度已自动保存。', 16, 52, { c: '#33406B', s: 12 }) + tx('回到标题可选单机 / 联机。', 16, 70, { c: '#33406B', s: 12 })
      + nbtn('cream', '取消', 16, 100, 128, 'data-a="closesheet"') + nbtn('orange', '返回标题', 156, 100, 128, 'data-a="home"')];
  }
  // ⓘ 详情弹层：长文本 / 规则全文（R7）；关键数字仍常显在页面上
  // 王牌说明（ⓘ）：全文按 27 字折行；不用 ≥ › ✓ ✕ − 这几个字体里没有的字符
  aceInfo(k) {
    const id = (k || '').startsWith('ace_') ? k.slice(4) : null, a = id && ACE_OF(this.M, id); if (!a) return null;
    const r = this.mc.entry(id), AX = r ? aceFactor(this.M, r.lv) : aceFactor(this.M, 1), wrap = (t) => t.match(/.{1,26}/g) || [];
    return [`${a.driver} · ${a.name}`, [...wrap(a.desc), r ? `当前 Lv${r.lv}：强度 ${Math.round(AX * 100)}%（Lv1 ${Math.round(aceFactor(this.M, 1) * 100)}% 到 Lv${this.M.aceScale.lvMax} 100%）` : `强度随车手等级 ${Math.round(aceFactor(this.M, 1) * 100)}% 到 100%`, '不占技能槽，不花钱，出战时才生效', '只在每日挑战 / 联赛生效，联机和自由赛不生效']];
  }
  infoSheet(k) {
    const mc = this.mc, s = mc.s, C = this.M.league, L = s.league, E = this.CFG.game.environment, env = s.daily.env, T = this.M.train, sc = this.M.scout;
    const P = {
      daily: ['今日挑战', [`固定种子 · ${this.CFG.game.race.laps || 25} 圈，每天 0 点刷新`, '第 1 次：免费，有奖金，计入联赛', '第 2 次：看完广告开始，有奖金，计入联赛', '第 3 次起：练习赛，只得经验，不计联赛', '联赛当日取最好一场计分']],
      race: ['今日环境与联赛机制', [`${s.daily.dateKey} · 主题周：${mc.theme().name}`, `天气 ${E.weatherTable[env.weather].label} · 气温 ${E.temperatureTable[env.temp].label}（约 ${env.tempC}°，±3°）`, env.change ? `第 ${env.change.atLap} 圈起转雨` : '全场天气不变', `联赛 ${L.tier} ${C.names[L.tier]} · AI 成长 ${C.growth[L.tier]}`, `机制：${C.mechText[L.tier]}`, '雨天 / 高温 / 低温影响抓地与轮胎，推荐技能可抵消']],
      league: ['赛季奖励说明', [`奖金 = 12 × 积分 × ${C.cashMul[L.tier]}`, '积分满 90：星探券 ×1；满 105：再 1 张', '升级：星探券 + 突破券；每 4 个赛季再送突破券', `升级线 ${C.upLine} 分 · 降级线 ${C.downLine} 分`, `L1 周星级：周分 ${C.stars.lines.join(' / ')} 各得 1 星`, `累计 ${C.stars.legendAt} 星进传奇榜；月初星数减半，低于 ${C.stars.legendKeepAt} 掉榜`, '5 星周：再送星探券 ×1', `当前累计 ${L.stars} 星（历史共 ${L.lifetimeStars}）`]],
      scout: ['星探说明', [`挖掘 ${fmtN(sc.price)} / 次，或用星探券`, `签约费：D ${fmtN(sc.signFee.D)} · C ${fmtN(sc.signFee.C)} · B ${fmtN(sc.signFee.B)} · A ${fmtN(sc.signFee.A)}`, `候选 ${sc.expireHours || 24} 小时后消失；可锁定 ${sc.maxLocked || 1} 名，锁定不限时`, '概率按挖掘那一刻所在的联赛（星探券同）', 'B 级从 L3 起出，A 级只在 L1 / 传奇榜出', '降级后已锁定的候选保留，仍可签约', '已拥有的车手不会出现在候选里', '成长评级到 Lv5 才揭晓']],
      train: ['训练规则', [`${fmtN(T.price)} / 次，每次给一项属性加成`, `每周前 ${T.fullPerWeek} 次满效`, `第 ${T.fullPerWeek + 1} 到 ${T.halfUntil} 次 ×${T.halfMul}，之后 ×${T.lowMul}`, `终身训练上限 ${T.lifetimeCap}（按品级与突破调整）`]],
    }[k] || this.aceInfo(k);
    if (!P) return [0, ''];
    const h = tx(P[0], 12, 13, { s: 12, b: 1 }) + P[1].map((t, i) => tx(t, 12, 48 + i * 24, { s: 12, w: 342, c: '#1D2B53' })).join('');
    return [48 + P[1].length * 24 + 12, h];
  }
  // 调试条（R10）：默认收成右上角 24×24 的把手，点开才展开，不占内容区
  debugBar() {
    return `<div class="m-debug${this.dbgOpen ? ' open' : ''}"><button class="dbg-h" data-a="dbgtoggle" aria-label="调试">D</button><div class="dbg-p"><b>调试</b><button data-a="dbg" data-k="cash">+1万</button><button data-a="dbg" data-k="day">跳 1 天</button><button data-a="dbg" data-k="week">一键加速一周</button><button data-a="dbg" data-k="env">换环境</button><button data-a="dbg" data-k="trk">换赛道</button><button data-a="dbg" data-k="scoutA">挖 A</button><button data-a="dbg" data-k="xp">+1000经验</button><button data-a="dbg" data-k="reset">重置</button><span id="m-dbg-msg"></span></div></div>`;
  }
  // ---------- 交互 ----------
  onClick(e) {
    const t = e.target.closest('[data-tab],[data-a]'); if (!t) return;
    if (t.disabled) return;
    if (t.dataset.stop && !e.target.closest('[data-a]')) return;
    const mc = this.mc, a = t.dataset.a, id = t.dataset.id;
    if (t.dataset.tab) { this.tab = t.dataset.tab; this.sheet = null; this.render(); return; }
    if (e.target.closest('.m-dlg') && a === 'closesheet' && !e.target.closest('.m-x') && t.closest('.m-dlg') == null) return;
    switch (a) {
      case 'homeask': this.openSheet({ type: 'home' }); break;
      case 'home': this.sheet = null; this.close(); this.showTitle(); break;
      case 'detail': this.openSheet({ type: 'driver', id }); break;
      case 'closesheet': this.closeSheet(); break;
      case 'info': this.openSheet({ type: 'info', k: t.dataset.k, back: this.sheet }); break;
      case 'trk': this.openSheet({ type: 'track', k: t.dataset.k }); break;
      case 'trkbnr': mc.s.trackBannerWk = mc.week(); this.persist(); this.render(); break;
      case 'dex': this.openSheet({ type: 'dex' }); break;
      case 'pick': this.openSheet({ type: 'picker', id, slot: +t.dataset.slot, back: this.sheet }); break;
      case 'locked': this.toast(`Lv${t.dataset.k} 解锁这个技能槽`); break;
      case 'pickset': { const sh = this.sheet; if (!sh || sh.type !== 'picker') break; const r = mc.equip(sh.id, sh.slot, id || null); if (!r.ok) { this.toast(r.err, true); break; } this.persist(); this.toast(id ? '已装备' : '已卸下'); this.closeSheet(); break; }
      case 'seg': { const k = t.dataset.k, v = t.dataset.v; if (k === 'shop') this.shopTab = v; if (k === 'lg') { this.lgTab = v; this.lgPage = 0; } if (k === 'dex') this.dexF = v; this.render(); break; }
      case 'pg': { const dd = +t.dataset.d; if (t.dataset.k === 'drv' && this.sheet) { const ro = mc.s.team.roster, i = ro.findIndex((x) => x.id === this.sheet.id), j = Math.max(0, Math.min(ro.length - 1, i + dd)); this.sheet = { type: 'driver', id: ro[j].id }; } if (t.dataset.k === 'lgd') this.lgPage = Math.max(0, (this.lgPage || 0) + dd); this.render(); break; }
      case 'gofac': this.tab = 'shop'; this.shopTab = 'fac'; this.sheet = null; this.render(); break;
      case 'dbgtoggle': this.dbgOpen = !this.dbgOpen; this.render(); break;
      case 'levelup': this.act(mc.levelUp(id || mc.s.team.active), '升级成功'); break;
      case 'train': { const r = this.act(mc.train(id, +t.dataset.i)); if (r.ok) this.toast(`训练 +${r.eff}`); break; }
      case 'bt': this.act(mc.useBreakthrough(id), '等级上限 +5'); break;
      case 'setactive': this.act(mc.setActive(id), '已设为出战'); break;
      case 'release': this.sheet = null; this.act(mc.release(id), '已放弃'); break;
      case 'buyskill': this.act(mc.buySkill(id), '成功'); break;
      case 'repair': this.act(mc.upgradeRepair(), '维修团队升级'); break;
      case 'seat': this.act(mc.expandSeat(), '席位 +1'); break;
      case 'scout': case 'scoutT': { const before = [0, 1, 2].map((i) => mc.candidateAt(i)?.id || null), r = mc.scout(a === 'scoutT' ? { ticket: true } : undefined); if (r.ok) { const slots = [0, 1, 2].filter((i) => mc.candidateAt(i) && !mc.candidateAt(i).locked && mc.candidateAt(i).id !== before[i]); this.fx = { slots, until: Date.now() + 1400 }; } this.act(r, '挖掘完成'); break; }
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
    const rows = [['cash', '奖金', `+${fmtN(R.cash)}`], R.scout ? ['scout', '星探券', `×${R.scout}`] : null, R.bt ? ['breakthrough', '突破券', `×${R.bt}`] : null, R.trophy ? ['trophy', '奖杯', `×${R.trophy}`] : null, h.tier === 'L1' ? ['stars', '本周星级', R.stars || 0] : null].filter(Boolean);
    const pitch = rows.length > 4 ? 16 : 20, W = A2(171);
    el.innerHTML = `<div class="m-card" style="left:${A2(12)}px;top:${Math.max(12, Math.round(((this.root.clientHeight || 844) - A2(224)) / 2))}px;width:${W}px;height:${A2(224)}px">${nbg('card fillp', 'card_frame_A_9s_24x24.png')}
      ${sp('season_head_171x36x4.png', 171, 36, 4, fr, 0, 0)}${tx(`第 ${h.rank} 名 · ${h.points} 分`, 0, 16, { w: W - 18, al: 'right', s: 12, b: 1, c: '#fff', css: 'text-shadow:-1px 0 #1D2B53,1px 0 #1D2B53,0 -1px #1D2B53,0 1px #1D2B53' })}
      ${sp(`league/league_${h.tier}_32.png`, 32, 32, 1, 0, 27, 46)}${sp(`league/league_${h.to}_32.png`, 32, 32, 1, 0, 111, 46)}${tx('▶', 0, A2(46) + 22, { w: W, al: 'center', s: 12, c: '#1D2B53' })}
      ${tx(C.names[h.tier], A2(27) - 20, A2(82), { w: A2(32) + 40, al: 'center' })}${tx(C.names[h.to], A2(111) - 20, A2(82), { w: A2(32) + 40, al: 'center' })}
      ${rows.map(([k, n, v], i) => sp(`res/res_${k === 'stars' ? 'star' : k}_16.png`, 16, 16, 1, 0, 14, 96 + i * pitch) + tx(n, 68, A2(96 + i * pitch) + 8, { s: 12 }) + (k === 'stars' ? sp('week_stars_33x5x6.png', 33, 5, 6, Math.min(5, v), 124, 96 + i * pitch + 5) : tx(v, 0, A2(96 + i * pitch) + 8, { w: W - 28, al: 'right', s: 12, b: 1 }))).join('')}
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
    if (k === 'trk') { const ids = [null, 'morningstar', ...Object.keys((this.M.tracks && this.M.tracks.defs) || {})], i = ids.indexOf(mc.s.debugTrack ?? null); mc.s.debugTrack = ids[(i + 1) % ids.length]; msg(`赛道：${mc.s.debugTrack || '按周轮换'} → ${mc.trackFor() || 'morningstar'}`); } // D48：指定赛道（null = 按周轮换）
    if (k === 'scoutA') { mc.s.wallet.cash += this.M.scout.price; mc.scout({ force: ['A', null, null] }); }
    if (k === 'reset') { if (!confirm('重置局外存档？')) return; this.mc = new MetaCore({ meta: this.M, drivers: this.D, game: this.CFG.game, cards: this.CFG.cards, save: null }); }
    if (k === 'week') { // 一键加速一周：剩余天每天自动跑 2 场（AI 代跑，无头），然后跳到下周一并结算
      const runOne = () => { const st = mc.startAttempt({ adToken: 'debug' }); if (!st.ok) return; const r = runMetaRace(this.CFG, this.M, st.token, { track: this.TRACK, tracks: Object.fromEntries(Object.keys(this.CFG.trackDefs || {}).map((id) => [id, trackById(this.CFG, id)])) }); mc.submitAttempt(r); };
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
