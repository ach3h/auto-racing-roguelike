// 入口：配置加载 → 资产 → 屏幕流程（标题 / 赛前 / 比赛 / 结算）→ 主循环（固定步长模拟，与渲染解耦）
import { loadConfig, browserFetchJson, prepareConfig, loadTrackDefs, trackById, trackIds } from './core/config.js';
import { Race, DT } from './core/race.js';
import { Track, wrap, fwd } from './core/track.js';
import { AutoPlayer } from './core/autoplayer.js';
import { loadArt, loadImage, preloadAll } from './render/sprites.js';
import { Renderer, PERS_COLORS, PERS_NAMES, garageSkins } from './render/renderer.js';
import { iconURL } from './ui/icons.js';
import { Sfx } from './ui/audio.js';
import { TrackArt } from './render/trackart.js';
import { applyBalance } from './core/balance.js';
import { Tutorial, tutorialVars } from './ui/tutorial.js';
import { Online } from './ui/online.js';
import { webPlatform } from './net/platform.js';
import { BUILD } from './build_flags.js';
import { MetaUI } from './ui/meta.js';
import { BOOT } from './ui/boot.js';
import { HOME } from './ui/home.js';
import { buildRaceConfig, install as metaInstall } from './meta/patch.js';

const $ = (id) => document.getElementById(id);
const Q = new URLSearchParams(location.search);
const DEBUG = Q.get('debug') === '1';
const S = { screen: 'title', race: null, auto: null, speed: 1, paused: false, laps: 25, seed: null, infinite: false, lastOfferRef: null, buildSig: '', handSig: '', finishAt: 0 };
const PLAT = webPlatform(); // v2.0：本地存储一律走平台层（ar.best / ar.tut / ar.meta.save）
let META = null;
let OL = null, CFG, R, ART, TRACK, sfx = new Sfx(), ICON_IMGS = {}, UIIMG = {};
const TIRE_NAME = { S: '软', M: '中', H: '硬' };
BOOT.start(); // 启动加载页（index.html #hm-load）：boot() 各步骤用 BOOT.stage(id, ratio) 汇报进度，showTitle() 之后 BOOT.done()

// ---------- 布局：390 基准，9:16–9:21 等比缩放 ----------
function layout() {
  const vw = window.innerWidth, vh = window.innerHeight;
  const H = Math.round(Math.max(693, Math.min(910, (vh / vw) * 390)) / 2) * 2;
  const scale = Math.min(vw / 390, vh / H);
  const app = $('app');
  app.style.height = H + 'px'; app.style.transform = `scale(${scale})`;
  app.style.setProperty('--stage-k', Math.min(1, H / 844).toFixed(4));
  HOME.place(H);
  const raceH = H - 338;
  $('race').style.height = raceH + 'px';
  const wc = $('world'); wc.style.height = raceH + 'px';
  if (R) R.resize(195, raceH / 2); // 逻辑画布 195×N，CSS ×2 整数放大
  if (TUT && TUT.active) TUT.place();
}

// ---------- 美术 UI 注入（9-slice → CSS border-image）----------
function injectArtCss(A) {
  const T = (A.themes && A.themes.A) || {}, ui = T.ui || {}, pal = T.palette || {};
  const css = [];
  const root = [];
  const v = (k, val) => val && root.push(`--${k}:${val}`);
  v('bg', pal.ui_bg); v('ink', pal.ui_ink); v('panel', pal.card_bg); v('line', pal.ui_edge); v('main', pal.btn); v('muted', pal.ui_muted); v('good', pal.good); v('bad', pal.bad); v('zone', pal.zone);
  if (pal.rarity) ['common', 'rare', 'epic', 'legendary'].forEach((r, i) => v(r, pal.rarity[i]));
  const bi = (sel, it, extra = '') => {
    if (!it) return;
    const [l, t, r, b] = it.slice || [0, 0, 0, 0];
    css.push(`${sel}{border-style:solid;border-width:${t * 2}px ${r * 2}px ${b * 2}px ${l * 2}px;border-image:url(${it.src}) ${t} ${r} ${b} ${l} fill;border-image-repeat:stretch;background:transparent;box-shadow:none;${extra}}`);
  };
  for (const k of ['part', 'skill']) for (const r of ['common', 'rare', 'epic', 'legendary']) bi(`.art .card.k-${k}.${r}`, ui[`frame_${k}_${r}`], 'padding:0 2px;');
  for (const n of ['chiyan', 'cangqiong', 'panshi', 'volt', 'skill']) {
    if (ui['artwin_' + n]) css.push(`.art .card .artwin.w-${n}{background-image:url(${ui['artwin_' + n].src})}`);
    bi(`.art .card .chip.c-${n}`, ui['chip_' + n], 'color:#fff;');
  }
  for (const n of ['new', 'replace', 'upgrade', 'hand']) bi(`.art .card .res.t-${n}`, ui['tag_' + n], 'border-top-width:0;border-bottom-width:0;height:18px;line-height:18px;padding:0 2px;color:#fff;');
  bi('.art .btn-main', ui.btn_primary_on); bi('.art .btn-main:disabled, .art #btn-draw.short', ui.btn_primary_off, 'opacity:1;');
  bi('.art #btn-skip', ui.btn_skip);
  bi('.art .title-box, .art .pr-box, .art .res-box, .art #tut-box', ui.panel_9s);
  for (const [st, k] of [['idle', 'btn_pit_idle'], ['booked', 'btn_pit_booked'], ['locked', 'btn_pit_lock'], ['choose', 'btn_pit_select'], ['inPit', 'btn_pit_select']])
    if (ui[k]) css.push(`.art #btn-pit.pit-${st}{background:url(${ui[k].src}) 0 0/100% 100%;border:0;box-shadow:none}`);
  if (ui.skill_slot) css.push(`.art .skill{background:url(${ui.skill_slot.src}) 0 0/100% 100%;border-width:0 0 0 0;box-shadow:none}.art .skill .bar{position:absolute;left:6px;right:6px;top:4px;height:4px}`);
  if (ui.skill_slot_empty) css.push(`.art .skill.empty{background:url(${ui.skill_slot_empty.src}) 0 0/100% 100%;border:0}`);
  bi('.art .slot', ui.slot_cell_empty);
  for (const b of ['chiyan', 'cangqiong', 'panshi', 'volt']) bi(`.art .slot.b-${b}`, ui['slot_cell_' + b]);
  bi('.art #timerBar, .art #wearBar', ui.bar_bg);
  if (ui.bar_countdown_fill) css.push(`.art #timerBar i{background:url(${ui.bar_countdown_fill.src}) 0 0/100% 100%}`);
  if (ui.bar_wear_ok) css.push(`.art #wearBar i{background:url(${ui.bar_wear_ok.src}) 0 0/100% 100%}.art #wearBar.y i{background:url(${ui.bar_wear_warn.src}) 0 0/100% 100%}.art #wearBar.r i{background:url(${ui.bar_wear_cliff.src}) 0 0/100% 100%}`);
  if (ui.topbar) css.push(`.art #topbar{background:url(${ui.topbar.src}) 0 0/100% 100%}`);
  if (ui.screen_result_art) root.push(`--art-result:url(${new URL(ui.screen_result_art.src, location.href).href})`);
  if (A.icons.coin_16) css.push(`#coin{background-image:url(${A.icons.coin_16})}`);
  css.unshift(`:root{${root.join(';')}}`);
  const st = document.createElement('style'); st.id = 'art-css'; st.textContent = css.join('\n'); document.head.appendChild(st);
  document.body.classList.add('art');
}

// 配置校验失败：在页面上直接列出错误（改 cards.json 后最常见的问题）
function showConfigError(e) {
  const d = document.createElement('pre');
  d.style.cssText = 'position:fixed;inset:0;z-index:999;margin:0;padding:16px;background:#200;color:#fcc;font:13px/1.5 monospace;white-space:pre-wrap;overflow:auto';
  d.textContent = (e.configErrors ? '配置校验失败（config/cards.json / sets.json）：\n\n· ' + e.configErrors.join('\n· ') : String(e.stack || e)) + '\n\n改完后刷新；也可以在 game/ 下运行 node tools/validate_config.mjs';
  document.body.appendChild(d);
}
// v1.3 A16 起步 UI（门架四灯 + 起步键帧图）；缺图时保留 CSS 占位
function injectV13Css(V) {
  if (!V) return;
  const bg = (a) => `background-image:url(${a.src});background-size:${a.w * (a.src.includes('_x2_') ? 1 : 2) * a.frames}px ${a.h * (a.src.includes('_x2_') ? 1 : 2)}px;`;
  const css = [];
  if (V.gantry4 && V.btn_launch) { css.push(`body.v13art #lights{${bg(V.gantry4)}} body.v13art #btn-launch{${bg(V.btn_launch)}}`); document.body.classList.add('v13art'); }
  if (V.btn_pitstop && V.banner_pit && V.num_pit) { css.push(`body.v13pit #btn-tyre{${bg(V.btn_pitstop)}} body.v13pit #pitWarn{${bg(V.banner_pit)}} body.v13pit #pitWarnNum{${bg(V.num_pit)}}` + (V.num_pit_pop ? ` body.v13pit #pitWarnNum.pop{${bg(V.num_pit_pop)}}` : '')); document.body.classList.add('v13pit'); }
  const st = document.createElement('style'); st.id = 'v13-css'; st.textContent = css.join('\n'); document.head.appendChild(st);
}
// ---------- 启动 ----------
async function boot() {
  CFG = await loadConfig(browserFetchJson);
  BOOT.stage('config', 0.25);
  // 默认 = game.json（规格 v1.2 §12.1）+ config/balance.json 开发调参层；?balance=spec 不叠加 = 纯规格数值
  if (Q.get('balance') !== 'spec') { try { applyBalance(CFG, await browserFetchJson('config/balance.json')); } catch (e) { /* 可选 */ } }
  try { prepareConfig(CFG); } catch (e) { showConfigError(e); throw e; }
  BOOT.stage('config', 0.5);
  for (const w of CFG._validation.warnings) console.warn('[config] ' + w);
  try { CFG.tutorial = await browserFetchJson('config/tutorial.json'); } catch (e) { CFG.tutorial = null; console.warn('[config] tutorial.json 加载失败，教程关闭'); }
  BOOT.stage('config', 0.75);
  // v2.0e 多赛道（§20.9 E1/E2）：额外赛道几何（config/tracks/<id>.json + 烘焙表）；失败 = 只有晨星
  try { const mt = (await browserFetchJson('config/meta.json')).tracks; CFG.trackDefs = mt && mt.enabled !== false ? await loadTrackDefs(browserFetchJson, mt.defs) : {}; CFG.tracksMeta = mt || null; } catch (e) { console.warn('[tracks] 赛道加载失败，只用晨星', e); CFG.trackDefs = {}; CFG.tracksMeta = null; }
  injectArtCss(CFG.assets);
  injectV13Css(CFG.assets.v13ui);
  BOOT.stage('config', 1);
  try { await Promise.race([Promise.all([document.fonts.load('12px FP12'), document.fonts.load('10px FP10')]), new Promise((r) => setTimeout(r, 1500))]); } catch (e) {} // 字体阶段超时 1500 ms 放行
  BOOT.stage('font', 1);
  await preloadAll(CFG.assets, (d, t) => BOOT.stage('art', 0.85 * d / t)); // 图片数 × 0.85
  ART = await loadArt(CFG.assets);
  if (CFG.assets.track && CFG.assets.track.props) { try { ART.track.props = await browserFetchJson(CFG.assets.track.props); } catch (e) { ART.track.props = null; } }
  BOOT.stage('art', 0.9);
  for (const k in CFG.assets.v13ui || {}) if (CFG.assets.v13ui[k].src) UIIMG[k] = await loadImage(CFG.assets.v13ui[k].src);
  for (const k in CFG.assets.icons) if (k.startsWith('ai_')) ICON_IMGS[k.slice(3)] = await loadImage(CFG.assets.icons[k]);
  BOOT.stage('art', 0.95);
  TRACK = new Track(CFG.track);
  ART.tracks = await loadTrackArt(CFG.assets.tracks); // v2.0e：三条新赛道的成品图 / 联机图 / props（缺失 = 程序烘焙兜底）
  R = new Renderer($('world'), CFG, ART, Object.fromEntries(Object.entries(ICON_IMGS).map(([k, v]) => ['ai_' + k, v])));
  BOOT.stage('art', 1);
  layout(); window.addEventListener('resize', layout);
  if (Q.get('export') === 'track') return exportTrack();
  bindUI(); window.__game = S; // 自检脚本读取比赛状态（只读）
  // v1.4 联机（D23）：菜单 / 加入 / 大厅 / 赛中网络 UI / 结算；单机流程不经过这里
  if (Q.get('online') !== '0') { try { OL = new Online({ CFG, R, ART, S, sfx, show, showTitle, startNetRace, endNetRace, handleEvents: (ev) => { R.handleEvents(ev); onEvents(ev); }, imgFloat, banner, fmt }); await OL.init(); window.__online = OL; } catch (e) { console.error('[online] 初始化失败', e); OL = null; } }
  BOOT.stage('online_meta', 0.5); // 联机 / 局外初始化失败（上面的 try/catch）也算该步完成，不卡进度
  // v2.0 局外成长（车队 / 每日挑战 / 联赛）：?meta=0 关闭
  if (Q.get('meta') !== '0') { try { META = await new MetaUI({ CFG, TRACK, Q, $, platform: PLAT, show, showTitle, startMetaRace: (tk) => { S.metaTk = tk; startPrerace(); } }).init(); window.__meta = META; } catch (e) { console.error('[meta] 初始化失败', e); META = null; if ($('btn-meta')) $('btn-meta').classList.add('hidden'); } } else if ($('btn-meta')) $('btn-meta').classList.add('hidden'); // ?meta=0：隐藏入口，回到 v1.4 标题
  BOOT.stage('online_meta', 1);
  if (DEBUG) buildDebug();
  HOME.init({ CFG, sfx, getMETA: () => META, getOL: () => OL, best });
  if (BUILD.test) { try { (await import('./ui/testpanel.js')).installTestPanel({ getMETA: () => META, HOME, showTitle, CFG }); } catch (e) { console.error('[test] 测试面板加载失败', e); } } // T-10：只有测试版部署才加载
  showTitle();
  const auto = Q.get('autostart') === '1';
  BOOT.done({ instant: auto }); // 完成序列（停 150 ms → 车冲线 → 首页卡片错峰进入，至少显示 700 ms）结束时加 body.booted
  if (auto) { startPrerace(); startRace(); }
  requestAnimationFrame(loop);
}
// ---------- 屏幕 ----------
function show(id) { if (id === 'screen-online') closeTutorial(); for (const s of ['screen-title', 'screen-prerace', 'screen-result', 'screen-online', 'screen-meta']) { const el = $(s); if (el) el.classList.toggle('hidden', s !== id); } if (id !== 'screen-meta' && META) META.close(); }
// v1.4 联机比赛：模拟由 NetClient / Lockstep 推进（main 循环只渲染）；不进教程、不倍速、不暂停
function startNetRace(race) {
  closeTutorial();
  S.screen = 'race'; show(null); S.net = race; S.race = race; S.auto = null; S.demo = false; S.tutorial = false; S.paused = false;
  R.setRace(race); R.handleEvents([]);
  S.lastOfferRef = null; S.buildSig = ''; S.handSig = ''; S.finishAt = 0; S.lightsShown = -1; S.greenShown = null;
  for (const k in hudCache) delete hudCache[k];
  drawMini(true); sfx.setOn(sfx.on);
}
function endNetRace() { S.net = null; }
function best() { try { return JSON.parse(PLAT.storage.get('ar.best') || 'null'); } catch (e) { return null; } }
function showTitle() {
  S.screen = 'title'; show('screen-title');
  HOME.refresh(); // 首页卡片内容（今日挑战 / 席位 / 单机最佳 / 声音）
  // 标题背景：一场 AI 演示赛
  newRace({ seed: 7, demo: true });
}
function newRace(o = {}) {
  const seed = o.seed ?? (S.seed != null ? S.seed : (CFG.game.debug.seed ?? null));
  // v2.0：每日挑战 = S.metaTk（buildRaceConfig 克隆配置 + install 实例补丁）；标题演示 / 自由赛 / 教程 / 联机一律标准车（meta === null，逐位同 v1.4）
  const tk = !o.demo && S.metaTk ? S.metaTk : null;
  const cfg = tk ? buildRaceConfig(CFG, META.M, tk) : CFG;
  S.race = new Race(cfg, { seed: tk ? tk.seed : seed, laps: tk && tk.laps ? tk.laps : (DEBUG ? S.laps : CFG.game.race.laps), startTire: o.startTire || S.startTire || CFG.game.tires.defaultStart, simSpeed: S.speed, infinitePoints: S.infinite, track: o.demo ? TRACK : getTrack(tk ? tk.track : S.freeTrack) }); // v2.0e：每日挑战用令牌赛道（数值修正在 buildRaceConfig），自由赛只换几何；标题演示固定晨星
  const mi = tk ? metaInstall(S.race, META.M, tk) : null; S.metaHook = mi ? mi.hook : null;
  S.auto = (o.demo || S.autoOn) ? new AutoPlayer(S.race, mi ? { launchReact: Math.max(0.05, cfg.game.launch.autoPlayerReactionSec - mi.launchComp) } : {}) : null;
  S.demo = !!o.demo;
  R.setRace(S.race); R.handleEvents([]);
  S.lastOfferRef = null; S.buildSig = ''; S.handSig = ''; S.finishAt = 0; S.lightsShown = -1; S.greenShown = null;
  S.pitHint = pitWindowLap(tk); // D47：局内进站窗口提示（只提示一次，不改规则）
  drawMini(true);
}
// D47：赛道参考计划多于 1 段（如九曲 硬 15 → 中 10）时，第一段结束前 1 圈提示一次“进站窗口”；tracks.pitWindowHint === false 关闭（TRK-07 默认开）
function pitWindowLap(tk) {
  const T = CFG.tracksMeta, d = tk && tk.track && T && T.defs[tk.track]; if (!d || T.pitWindowHint === false || !d.simPlan || d.simPlan.length < 2) return null;
  const laps = (S.race && S.race.laps) || tk.laps || CFG.game.race.laps; return Math.max(2, Math.round(d.simPlan[0][1] * laps / CFG.game.race.laps));
}
// ---------- v2.0e 多赛道（D44 / D45 / D46 / D47）----------
// 赛道按 id 取（每日挑战 = 令牌赛道；自由赛 = S.freeTrack；联机 = 房间 trackId）；'morningstar' / 缺省 = 晨星 TRACK
const getTrack = (id) => trackById(CFG, id) || TRACK;
const trackName = (id) => (CFG.tracksMeta && CFG.tracksMeta.defs[id] && CFG.tracksMeta.defs[id].name) || CFG.track.name || '晨星环道';
async function loadTrackArt(T) {
  const out = {}; if (!T) return out;
  await Promise.all(Object.keys(T).map(async (id) => {
    const t = T[id]; const o = { image: null, imageOnline: null, props: null };
    try { if (t.image) o.image = await loadImage(t.image); if (t.imageOnline) o.imageOnline = await loadImage(t.imageOnline); if (t.props) o.props = await browserFetchJson(t.props); } catch (e) { console.warn('[tracks] 赛道图加载失败', id, e); o.image = null; o.imageOnline = null; }
    out[id] = o;
  }));
  return out;
}
// 自由赛选赛道（4 张小卡；标准车、不套任何数值修正 §20.8）
function renderTrackPick() {
  const el = $('prTrack'); if (!el) return;
  const ids = trackIds(CFG), tk = !S.metaTk ? null : S.metaTk;
  if (tk || ids.length < 2 || (CFG.tracksMeta && CFG.tracksMeta.freeSelect === false)) { el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  el.innerHTML = '<span class="lbl">赛道</span>' + ids.map((id) => `<button data-trk="${id}" class="trkpick${(S.freeTrack || 'morningstar') === id ? ' sel' : ''}" aria-label="${trackName(id)}"><i style="background-image:url(assets/ui/tracks/minimap_${id}_bg_84x60.png)"></i><b>${trackName(id)}</b></button>`).join('');
}
function startPrerace() {
  S.screen = 'prerace'; show('screen-prerace');
  S.startTire = S.startTire || CFG.game.tires.defaultStart;
  const g = CFG.game.ai.grid;
  $('grid').innerHTML = g.map((c, i) => `<div class="gr"><span class="p">P${i + 1}</span><span class="nm">${c.name}</span><span class="tag" style="background:${PERS_COLORS[c.type]}">${PERS_NAMES[c.type]}</span><span class="pc">Pace ${c.pace}</span></div>`).join('') +
    `<div class="gr me"><span class="p">P10</span><span class="nm">你</span><span class="tag" style="background:#ffd23a">玩家</span><span class="pc">Pace 50</span></div>`;
  renderTireChoice(); renderTrackPick();
  { const tid = S.metaTk ? (S.metaTk.track || 'morningstar') : (S.freeTrack || 'morningstar'); const h = document.querySelector('#screen-prerace h2'); if (h) h.textContent = `赛前准备 · ${trackName(tid)}`; }
  S.preT = CFG.impl.preraceAutoStartSec;
  newRace({ seed: S.seed });
}
function renderTireChoice() {
  $('prTires').innerHTML = ['S', 'M', 'H'].map((t) => `<button data-t="${t}" class="${S.startTire === t ? 'sel' : ''}">${tireIcon(t)}${TIRE_NAME[t]}</button>`).join('');
}
function tireIcon(t) { const u = CFG.assets.icons['tire_' + t]; return u ? `<img src="${u}" width="16" height="16" style="vertical-align:-3px;image-rendering:pixelated">` : `<span class="tire ${t}">${t}</span>`; }
function startRace() {
  S.screen = 'race'; show(null);
  newRace({ seed: S.seed, startTire: S.startTire });
  if (tutorialDue() && !S.autoOn && !inOnline() && Q.get('tut') !== '0') runTutorial(false); else S.tutorial = false;
  sfx.setOn(sfx.on);
}
// ---------- 新手教程（js/ui/tutorial.js + config/tutorial.json）----------
let TUT = null;
const tutSeen = () => PLAT.storage.get('ar.tut') === String(CFG.tutorial ? CFG.tutorial.version : 0);
const tutorialDue = () => !!CFG.tutorial && !tutSeen();
// fromTitle = true：标题页「教程」按钮，进入一场只用来演示的发车画面，看完 / 跳过回标题
// 联机（菜单内房间 / 大厅 / 比赛 / 结算 / 再来一局）任何时候都不弹教程；只有单机比赛自动触发，标题页「玩法教程」按钮仍可手动打开
const inOnline = () => !!S.net || document.body.classList.contains('online') || (!!OL && !!OL.client && (!!OL.client.roomCode || ['lobby', 'countdown', 'loading', 'racing', 'result', 'reconnecting'].includes(OL.client.st)));
function closeTutorial() { // 强制收起（不写 seen 标记、不回标题）；联机流程进入时调用
  if (TUT && TUT.active) { TUT.active = false; $('tutorial').classList.add('hidden'); document.body.classList.remove('tut-on', 'tut-launch'); }
  S.tutorial = false;
}
function runTutorial(fromTitle) {
  if (!CFG.tutorial || inOnline()) { S.tutorial = false; return; }
  if (!TUT) TUT = new Tutorial({ data: CFG.tutorial, vars: tutorialVars(CFG), root: $('tutorial'), app: $('app'),
    onClose: (completed, ft) => {
      S.tutorial = false; PLAT.storage.set('ar.tut', String(CFG.tutorial.version));
      if (ft) showTitle();
    } });
  S.tutorial = true; TUT.start(fromTitle);
}
function openTutorialFromTitle() {
  S.screen = 'race'; show(null); newRace({ seed: 7 }); S.auto = null; S.demo = false; S.paused = false;
  runTutorial(true);
}
function showResult() {
  const r = S.race, res = r.result;
  S.screen = 'result'; show('screen-result');
  const b = best() || {};
  const nb = { pos: Math.min(b.pos || 99, res.pos), fastest: Math.min(b.fastest || 1e9, res.fastestLap || 1e9) };
  const newBest = !b.pos || res.pos < b.pos;
  if (!S.metaTk) PLAT.storage.set('ar.best', JSON.stringify(nb)); // 每日挑战（局外加成）不计入自由赛最好成绩
  const title = res.outcome === 'win' ? '胜利！' : res.outcome === 'podium' ? '领奖台！' : '完赛';
  $('res-title').textContent = `${title} · 第 ${res.pos} 名`;
  const top = res.order.slice(0, 3);
  // 领奖台：美术层已含 P1/P2/P3 台座，代码叠加车手名
  $('res-podium').innerHTML = [[1, 74], [0, 194], [2, 314]].map(([i, x]) => `<div class="pn${top[i].type === 'player' ? ' me' : ''}" style="left:${x}px">P${i + 1}<br>${top[i].name}</div>`).join('');
  $('res-badge').textContent = newBest ? '新纪录' : `最好 P${nb.pos}`;
  const launchTxt = (L) => !L || !L.result ? '—' : ({ perfect: '完美', normal: '正常', bad: '失误', auto: '失误(未按)', jump: '抢跑' }[L.result] + (L.reaction != null && L.result !== 'jump' && L.result !== 'auto' ? ` ${L.reaction.toFixed(3)}s` : ''));
  const gap = res.lapsDown > 0 ? `+${res.lapsDown} 圈` : res.pos === 1 ? '—' : '+' + res.gapToWinner.toFixed(2) + 's';
  const st = [['总时间', fmtT(res.totalTime)], ['差距', gap], ['最快圈', fmt(res.fastestLap)], ['超车', `${res.passes} 成 / ${res.passFails} 败`], ['被超', res.passedBy], ['抽签', `${res.draws} 次 · 超时 ${res.timeouts}`], ['起步', launchTxt(res.launch)], ['进站', `${res.stops} 次 ${res.strategy}`], ['积分', res.points], ['种子', res.seed]];
  $('res-stats').innerHTML = st.map(([k, v]) => `<span class="k">${k}</span><span>${v}</span>`).join('');
  const bd = res.build, M = CFG.cards.meta;
  $('res-sets').innerHTML = '套装：' + (bd.sets.length ? bd.sets.map((s) => `<span style="color:${M.brands[s.brand].color};text-shadow:1px 1px 0 #1d2b53">${M.brands[s.brand].name}${s.tier}件</span> ${s.text}`).join('；') : '无');
  // 构筑条：美术层 6 个槽位图标，代码在下方叠加部件等级
  $('res-build').innerHTML = CFG.game.build.partSlots.map((sl, i) => { const p = bd.slots[sl]; return `<div class="sl" style="left:${22 + i * 58}px">${p ? 'Lv' + p.lv : '—'}</div>`; }).join('');
  const old = $('result-stage').querySelector('.m-reward'); if (old) old.remove();
  if (S.metaTk && META) { $('result-stage').insertAdjacentHTML('beforeend', META.finish(res)); S.metaTk = null; S.metaDone = true; document.body.classList.add('meta-res'); $('btn-again').textContent = '回车队'; $('btn-home').textContent = '返回标题'; }
  else { S.metaDone = false; document.body.classList.remove('meta-res'); $('btn-again').textContent = '再来一局'; }
  if (res.outcome !== 'finish') { confetti(); sfx.play('win'); }
}
function confetti() {
  const cv = $('confetti'), x = cv.getContext('2d'); cv.width = 195; cv.height = 422; x.imageSmoothingEnabled = false;
  const img = ART.fx.confetti, ps = Array.from({ length: 70 }, () => ({ x: Math.random() * 195, y: -Math.random() * 200, v: 20 + Math.random() * 30, f: Math.floor(Math.random() * 24) }));
  const t0 = performance.now();
  const tick = () => {
    const t = (performance.now() - t0) / 1000; x.clearRect(0, 0, 195, 422);
    for (const p of ps) { p.y += p.v / 60; p.x += Math.sin(t * 3 + p.f) * 0.3; const f = (p.f + Math.floor(t * 10)) % 24;
      if (img) x.drawImage(img, f * 4, 0, 4, 4, Math.round(p.x), Math.round(p.y), 4, 4); else { x.fillStyle = ['#e0483a', '#3fc9e0', '#ffd23a', '#c6f03c'][p.f % 4]; x.fillRect(p.x, p.y, 3, 3); } }
    if (t < 6 && S.screen === 'result') requestAnimationFrame(tick); else x.clearRect(0, 0, 195, 422);
  };
  tick();
}

// ---------- 交互 ----------
function bindUI() {
  const tap = (el, fn) => el.addEventListener('click', (e) => { e.preventDefault(); sfx.ensure(); fn(e); });
  const press0 = (el, fn) => el.addEventListener('pointerdown', (e) => { e.preventDefault(); sfx.ensure(); fn(e); });
  tap($('btn-start'), () => startPrerace());
  tap($('btn-go'), () => startRace());
  tap($('prTires'), (e) => { const b = e.target.closest('button'); if (b) { S.startTire = b.dataset.t; renderTireChoice(); } });
  if ($('prTrack')) tap($('prTrack'), (e) => { const b = e.target.closest('button'); if (b && !S.metaTk) { S.freeTrack = b.dataset.trk === 'morningstar' ? null : b.dataset.trk; startPrerace(); } }); // v2.0e 自由赛选赛道
  tap($('btn-again'), () => { if (S.metaDone && META) { S.metaDone = false; META.open('race'); } else startPrerace(); });
  tap($('btn-home'), () => { S.metaDone = false; S.metaTk = null; showTitle(); });
  if ($('btn-meta')) tap($('btn-meta'), () => { if (META) META.open('team'); });
  tap($('btn-tut'), () => openTutorialFromTitle());
  tap($('btn-draw'), () => act({ type: 'draw' }));
  tap($('btn-skip'), () => act({ type: 'skip' }));
  tap($('cards'), (e) => { const c = e.target.closest('.card'); if (c) act({ type: 'pick', i: +c.dataset.i }); });
  tap($('btn-pit'), () => act({ type: 'pit' }));
  press0($('btn-launch'), () => act({ type: 'launch' }));
  // 计时类按键用 pointerdown（click 在手机上有延迟）；按钮与整块面板都算一次点击（race.pitTap 只认第一次）
  const press = (el, fn) => el.addEventListener('pointerdown', (e) => { e.preventDefault(); sfx.ensure(); fn(e); });
  press($('pitGame'), () => act({ type: 'pitTap' }));
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || S.screen !== 'race' || !S.race) return;
    if (!S.race.launch.closed) { e.preventDefault(); e.stopImmediatePropagation(); act({ type: 'launch' }); }
    else if (S.race.pitGame && S.race.pitGame.sweeping) { e.preventDefault(); e.stopImmediatePropagation(); act({ type: 'pitTap' }); }
  }, true);
  tap($('tireBtns'), (e) => { const b = e.target.closest('button'); if (b) act({ type: 'tire', c: b.dataset.t }); });
  tap($('standings'), () => $('standings').classList.toggle('collapsed'));
  const snd = () => { sfx.setOn(!sfx.on); $('btn-sound').textContent = sfx.on ? '🔊' : '🔈'; HOME.refreshSound(); };
  tap($('btn-sound'), snd); tap($('btn-sound2'), snd);
  // 技能：点击释放；长按 450ms 显示说明（不释放）
  let lp = null, lpFired = false;
  $('hand').addEventListener('pointerdown', (e) => { const b = e.target.closest('.skill'); if (!b || b.classList.contains('empty')) return; lpFired = false; lp = setTimeout(() => { lpFired = true; const c = S.race.build.hand[+b.dataset.i]; if (c) { $('tooltip').textContent = `${c.name}：${c.desc}`; $('tooltip').classList.remove('hidden'); } }, 450); });
  const up = (e) => { clearTimeout(lp); if (lpFired) { setTimeout(() => $('tooltip').classList.add('hidden'), 900); return; } const b = e.target.closest && e.target.closest('.skill'); if (b && !b.classList.contains('empty') && e.type === 'pointerup') { sfx.ensure(); act({ type: 'skill', i: +b.dataset.i }); } };
  $('hand').addEventListener('pointerup', up); $('hand').addEventListener('pointerleave', () => clearTimeout(lp));
  window.addEventListener('keydown', (e) => {
    if (S.screen !== 'race') return;
    const k = e.key.toLowerCase();
    if (k === ' ' || k === 'd') act({ type: 'draw' });
    else if (['1', '2', '3'].includes(k)) act(S.race.pit.state === 'choose' ? { type: 'tire', c: ['S', 'M', 'H'][+k - 1] } : { type: 'pick', i: +k - 1 });
    else if (k === 's') act({ type: 'skip' });
    else if (['q', 'w', 'e', 'r'].includes(k)) act({ type: 'skill', i: 'qwer'.indexOf(k) });
    else if (k === 'p') act({ type: 'pit' });
    else return;
    e.preventDefault();
  });
}
function act(a) { if (S.screen !== 'race' || S.tutorial || S.demo) return; if (S.net) { if (OL && OL.client) OL.client.input(a); return; } S.race.input(a); }

// ---------- 主循环 ----------
let last = performance.now(), acc = 0;
function loop(now) {
  const last0 = last, dt = Math.min(0.1, (now - last) / 1000); last = now;
  const r = S.race;
  if (r) {
    if (S.screen === 'prerace') { S.preT -= dt; $('btn-go').textContent = `发车（${Math.max(0, Math.ceil(S.preT))}）`; if (S.preT <= 0) startRace(); }
    if (S.net && S.screen === 'race') OL.tick(now - last0, now); // 联机：真实流逝毫秒（不夹 0.1 s），Lockstep 自己追帧
    const running = !S.net && ((S.screen === 'race' && !S.tutorial && !S.paused) || S.screen === 'title');
    if (running) {
      acc += dt * (S.screen === 'title' ? 1 : S.speed);
      let n = 0;
      while (acc >= DT && n < 600) {
        if (S.auto) S.auto.tick();
        r.step(); if (S.metaHook && S.screen === 'race') S.metaHook(r.events); acc -= DT; n++;
        const ev = r.drainEvents(); R.handleEvents(ev); if (S.screen === 'race') onEvents(ev);
        if (S.screen === 'title' && r.phase === 'done') { newRace({ seed: (r.seed + 1) % 1000, demo: true }); break; }
      }
      // 玩家完赛后快进到全部完赛
      if (S.screen === 'race' && r.player.finished && r.phase !== 'done') {
        for (let i = 0; i < 4000 && r.phase !== 'done'; i++) { r.step(); if (S.metaHook) S.metaHook(r.events); const ev = r.drainEvents(); onEvents(ev); }
      }
      if (S.screen === 'race' && r.phase === 'done') { if (!S.finishAt) S.finishAt = now + 1500; else if (now > S.finishAt) showResult(); }
    } else acc = 0;
    R.render(dt);
    if (S.screen === 'race' || S.screen === 'title') updateHUD(now);
    if (DEBUG) updateDebug();
    sfx.engine(r.phase === 'race' && S.screen === 'race' ? Math.min(1.3, r.player.v / r.vRef) : 0);
  }
  requestAnimationFrame(loop);
}

// ---------- 事件 → 飘字 / 音效 / 横幅 ----------
function float(text, cls = '', top = 200) {
  const d = document.createElement('div'); d.className = 'float ' + cls; d.textContent = text; d.style.top = top + 'px';
  $('floaters').appendChild(d); setTimeout(() => d.remove(), 1400);
}
// 王牌触发飘字（art Y-33 / ace_ui.proc_rule）：16 art 图标（显示 32）+ 王牌名 12px 金字，上飘 24、0.9 s 淡出；出现在赛道视窗上部（不遮底部操作区）
function aceFloat(name) {
  const d = document.createElement('div'); d.className = 'afloat'; d.innerHTML = `<i></i><b></b>`; d.querySelector('b').textContent = name;
  $('app').appendChild(d); setTimeout(() => d.remove(), 950);
}
function banner(text, ms = 1500, cls = '') { const b = $('banner'); b.textContent = text; b.className = cls; clearTimeout(banner.t); banner.t = setTimeout(() => b.classList.add('hidden'), ms); }
function onEvents(evs) {
  const r = S.race;
  for (const e of evs) {
    switch (e.type) {
      case 'go': sfx.play('go'); banner('GO!', 900); break;
      case 'meta': if (e.ace) { aceFloat(e.text); break; } banner(e.skill ? '被动 · ' + e.text : e.text, 1200, 'meta'); break; // v2.0 被动技能 / 环境提示
      case 'pitGame': // A17 飘字：水平居中，条上方 40 art px（逻辑 y 560）
        if (e.result === 'perfect') { sfx.play('pass'); imgFloat('float_pit_perfect', 195, opsY(560)) || float('完美换胎!', 'gold big', 230); }
        else if (e.result === 'hit') imgFloat('float_pit_hit', 195, opsY(560)) || float('换胎完成', '', 240);
        else { sfx.play('fail'); imgFloat('float_pit_miss', 195, opsY(560)) || float('卡螺母!', 'bad big', 230); }
        break;
      case 'launch': if (e.player) { // A16 飘字中心 art (97,66) = 逻辑 (194,132)
          if (e.result === 'perfect') { sfx.play('pass'); imgFloat('float_launch_perfect', 195, 132) || float(e.text, 'gold big', 230); }
          else if (e.result === 'normal') float(`${e.reaction.toFixed(3)} s`, '', 240);
          else if (e.result === 'jump') { sfx.play('fail'); imgFloat('float_launch_jump', 195, 132) || float(e.text, 'bad big', 230); }
          else { sfx.play('fail'); imgFloat('float_launch_bad', 195, 132) || float(e.text, 'grey big', 230); }
        } else if (!(CFG.assets.fx && CFG.assets.fx.tag_ai_false)) float(`${r.cars[e.car].name} ${e.text}`, 'bad', 190); // 有美术时由渲染器在 AI 车头顶画「抢跑」
        break;
      case 'offer': sfx.play('draw'); break;
      case 'pick': sfx.play('pick'); float(e.label, 'good', 330); break;
      case 'offerClose': if (e.reason === 'timeout') { sfx.play('timeout'); float(`超时 −${e.cost} 积分`, 'bad big', 300); } break;
      case 'lap': sfx.play('lap'); float(`+${e.gain} 积分`, 'gold', 250); if (e.final) banner('FINAL LAP', 2200); else if (S.pitHint && S.race && S.race.player.lapsDone === S.pitHint - 1) { banner(`进站窗口：第 ${S.pitHint} 圈前后`, 2200, 'meta'); S.pitHint = null; } break;
      case 'points': float(`+${e.n} 积分（${e.why}）`, 'gold', 270); break;
      case 'pass': if (e.by === r.player.idx) { sfx.play('pass'); float(e.special ? '超车！' : '超车', 'good big', 160); } else if (e.on === r.player.idx) float('被超 ▼', 'bad', 170); break;
      case 'passFail': if (e.by === r.player.idx) { sfx.play('fail'); float(`超车失败（${Math.round(e.p * 100)}%）`, 'bad', 170); } break;
      case 'posChange': { const el = $('tb-pos'); el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
        const d = e.from - e.to; $('tb-delta').textContent = d > 0 ? `▲${d}` : `▼${-d}`; $('tb-delta').className = d > 0 ? 'up' : 'down'; clearTimeout(onEvents.dt); onEvents.dt = setTimeout(() => { $('tb-delta').textContent = ''; }, 2500); break; }
      case 'camera': if (e.reason) banner(e.reason, 1300); break;
      case 'skill': sfx.play('skill'); float(e.name, 'gold big', 150); break;
      case 'pitEnter': sfx.play('pit'); break;
      case 'pitGo': if (e.player) float(`换上${TIRE_NAME[e.c]}胎`, 'good', 220); break;
      case 'finish': banner(`完赛 P${e.pos}`, 3000); break;
    }
  }
}

// ---------- HUD ----------
function fmt(t) { if (t == null || !isFinite(t)) return '--'; const m = Math.floor(t / 60), s = t - m * 60; return (m ? m + ':' + (s < 10 ? '0' : '') : '') + s.toFixed(2); }
function fmtT(t) { return t == null ? '--' : fmt(t); }
let hudCache = {};
function setText(id, t) { if (hudCache[id] !== t) { hudCache[id] = t; $(id).textContent = t; } }
function updateHUD(now) {
  const r = S.race, p = r.player, D = r.draw, M = CFG.cards.meta;
  // 灯（v1.3 §2.4：4 红灯每 0.5 s 一盏 → 随机延迟后同时转绿）+ 起步键；有 A16 美术时用 UI 层四灯门架 ui_gantry4（帧 0 灭 / 1–4 红 / 5 绿）
  const LC = CFG.game.launch || {}, sinceGreen = r.lightsT - r.greenAt, V = CFG.assets.v13ui || {};
  const showLights = S.screen === 'race' && !S.tutorial && (r.phase === 'lights' || (r.phase === 'race' && sinceGreen < 1.0));
  if (showLights) {
    $('lights').classList.remove('hidden');
    const green = r.phase !== 'lights', n = green ? LC.redLights : (r.redLit || 0);
    if (n !== S.lightsShown || green !== S.greenShown) { if (!green) sfx.play('light'); S.lightsShown = n; S.greenShown = green; }
    if (V.gantry4) $('lights').style.backgroundPosition = `${-(green ? 5 : Math.min(4, n)) * V.gantry4.w * 2}px 0`;
    else [...$('lights').children].forEach((el, i) => { el.classList.toggle('on', !green && i < n); el.classList.toggle('green', green); });
  } else $('lights').classList.add('hidden');
  if (S.screen === 'race' && LC.enabled && !S.demo) {
    const L = r.launch, lp = $('launchPanel'), btn = $('btn-launch');
    const visible = !(L.closed && (r.raceT > 1.2 || r.phase === 'done'));
    lp.classList.toggle('hidden', !visible && lp.classList.contains('fade'));
    if (visible) lp.classList.remove('hidden');
    lp.classList.toggle('fade', L.closed && r.raceT > 0.8);
    const bad = L.result === 'jump' || L.result === 'bad' || L.result === 'auto';
    const st = L.result === 'jump' ? 'jump' : L.closed ? 'done' : r.phase === 'lights' ? 'wait' : 'go';
    if (btn.className !== st) btn.className = st;
    setText('btn-launch', st === 'jump' ? '抢 跑' : st === 'done' ? '起步！' : '起 步');
    if (V.btn_launch) { // 帧：红灯中 0/3 交替 2 fps；绿灯 4；按下 1；抢跑 / 失误 2（禁用）
      const f = bad ? 2 : L.closed ? 1 : r.phase === 'lights' ? (Math.floor(now / 500) % 2 ? 3 : 0) : 4;
      btn.style.backgroundPosition = `${-f * V.btn_launch.w * 2}px 0`;
    }
    const RT = { perfect: '完美起步!', normal: '正常起步', bad: '起步失误', auto: '起步失误（自动）', jump: '抢跑（等 0.8 s）' };
    const RC = { perfect: '#ffd23a', normal: '#fff1d8', bad: '#bfc4cc', auto: '#bfc4cc', jump: '#ff4a3a' };
    setText('launchReact', L.reaction != null && L.result !== 'auto' ? `${L.reaction.toFixed(3)} s · ${RT[L.result]}` : L.result ? RT[L.result] : '');
    $('launchReact').style.color = RC[L.result] || '#fff';
  } else $('launchPanel').classList.add('hidden');
  // 即将进站（§6.3：已预约 / 锁定、距入口约 1.5 s 车程）：顶部「即将进站 3·2·1」横幅 + 进站键闪烁。
  // 共 1.5 s：数字 0.5 s 一个，0.12 s 滑入，1.38 s 起 0.12 s 收起；「1」结束 = 进入维修通道 → 卡区换成 2 s 选胎
  // 倒计时按固定 1.5 s 时间轴走（赛道模拟时间，不随车速估算抖动）：0.5 s 一个数字，0.12 s 滑入，1.38 s 起 0.12 s 收起，1.50 s 完全移出
  const pw = r.pitWarn ? r.pitWarn() : null, pwEl = $('pitWarn'), PWS = CFG.impl.pitWarnSec || 1.5, OUTS = 0.12;
  if (S.screen === 'race' && pw != null && !S.demo && S.pwT0 == null) { S.pwT0 = r.t - Math.max(0, PWS - pw); S.pwN = null; clearTimeout(S.pwT); S.pwT = null; pwEl.classList.remove('hidden', 'out'); void pwEl.offsetWidth; }
  if (S.pwT0 != null) {
    const el = r.t - S.pwT0;
    if (S.screen !== 'race' || el >= PWS || (pw == null && el < PWS - OUTS) || el < 0) { // 到点 / 提前进站 / 取消预约 → 收起
      if (!pwEl.classList.contains('out')) pwEl.classList.add('out');
      if (el >= PWS || S.screen !== 'race') pwEl.classList.add('hidden');
      else if (!S.pwT) S.pwT = setTimeout(() => { S.pwT = null; pwEl.classList.add('hidden'); }, 130);
      if (pw == null) S.pwT0 = null;
    } else {
      if (el >= PWS - OUTS && !pwEl.classList.contains('out')) pwEl.classList.add('out');
      const n = Math.max(1, 3 - Math.floor(el / (PWS / 3)));
      setText('pitWarnN', String(n));
      if (S.pwN !== n) { S.pwN = n; const ne = $('pitWarnNum'); if (V.num_pit) ne.style.backgroundPosition = `${-(3 - n) * V.num_pit.w * 2}px 0`;
        ne.classList.add('pop'); clearTimeout(S.popT); S.popT = setTimeout(() => ne.classList.remove('pop'), 40); } // 闪白帧约 0.04 s，不缩放
    }
  }
  $('btn-pit').classList.toggle('flash', pw != null);
  // 换胎面板（§6.3.1，A17）：选胎结束后（通道后段）先显示「准备」状态（空条 + 呼吸按钮），停稳后绿区出现、指针开始走；出站后淡出。
  // 选胎（pit.state === 'choose'）期间绝不显示，二者不同时出现
  const PG = r.pitGame, MGc = CFG.game.pit.miniGame || {};
  const ready = p.inPit && p.pitPhase === 'lane' && r.pit.state === 'inPit';
  const cur = PG && p.inPit && (p.pitPhase === 'stop' || (p.pitPhase === 'out' && PG.done)) ? PG : null;
  const pgShow = S.screen === 'race' && !S.demo && r.pit.state !== 'choose' && MGc.enabled && (ready || (cur && (!cur.done || (p.pitProg - (S.pgDoneProg ?? (S.pgDoneProg = p.pitProg))) < 60)));
  if (pgShow) {
    const el = $('pitGame'); el.classList.remove('hidden'); el.classList.toggle('fade', !!(cur && cur.done));
    if (!cur || !cur.done) S.pgDoneProg = null;
    drawPitBar(cur, MGc, V);
    const RT = { perfect: '完美换胎!', hit: '换胎完成', miss: '卡螺母!' };
    setText('pgTitle', ready ? '准备换胎：车停稳后指针开始走' : '指针进绿区时按「换胎！」（点这块任意处也算）');
    setText('pgRes', cur && cur.result ? `${RT[cur.result]} · 停车 ${cur.stopSec.toFixed(2)} s` : ready ? '先别按 · 停稳再按' : ''); $('pgRes').className = (cur && cur.result) || '';
    const bt = $('btn-tyre'), bc = ready ? 'ready' : cur.sweeping ? 'go' : 'done'; if (bt.className !== bc) bt.className = bc;
    setText('btn-tyre', ready ? '准备…' : cur.sweeping ? '换胎！' : cur.result === 'miss' ? '卡螺母…' : '出站！');
    if (V.btn_pitstop) { // 帧：准备 0/3 交替 2 fps；指针走动 4；刚按下 1（0.15 s）；结果后到出站 2
      if (cur && cur.tapT != null && S.pgTapSig !== cur) { S.pgTapSig = cur; S.pgTapAt = now; }
      const f = ready ? (Math.floor(now / 500) % 2 ? 3 : 0) : cur.sweeping ? 4 : (cur.tapT != null && now - (S.pgTapAt || 0) < 150) ? 1 : 2;
      bt.style.backgroundPosition = `${-f * V.btn_pitstop.w * 2}px 0`;
    }
  } else $('pitGame').classList.add('hidden');
  $('hand').classList.toggle('locked', !!(r.skillsLocked && r.skillsLocked()));
  const lap = r.curLap();
  setText('tb-lap', `LAP ${lap}/${r.laps}`); $('tb-lap').classList.toggle('final', lap === r.laps && r.phase === 'race');
  setText('tb-pos', 'P' + p.pos);
  setText('tb-best', '最快 ' + fmt(p.bestLap));
  // 名次表
  const rows = r.order.map((c) => `<div class="row${c === p ? ' me' : ''}${c.inPit ? ' pit' : ''}"><span class="n">${c.pos}</span>${(S.net && c.isPlayer && OL && OL.rowIcon(c)) || `<span class="ic" style="background:${c.isPlayer ? '#ffd23a' : PERS_COLORS[c.type]}"></span>`}${c.name}${c.inPit ? ' PIT' : ''}</div>`).join('');
  if (hudCache.st !== rows) { hudCache.st = rows; $('standings').innerHTML = rows; }
  const ga = p.ahead && !p.inPit && p.pos > 1 ? `前车 +${p.gapAhead.toFixed(1)}s` : '前车 --', gb = p.behind && !p.inPit && p.behind.pos > p.pos ? `后车 −${p.gapBehind.toFixed(1)}s` : '后车 --';
  setText('gap-front', ga); setText('gap-back', gb);
  // 缠斗提示（右上，消失淡出 battle.fadeOutSec）；超车区提示（赛区右缘，判定点前 overtakeZoneHintSec 至出区）
  $('duel').classList.toggle('off', !(S.screen === 'race' && r.phase === 'race' && p.battle && !p.inPit));
  {
    const tr = r.track, hintU = CFG.game.track.overtakeZoneHintSec * r.vRef, ps = ((p.dist % r.L) + r.L) % r.L;
    let zh = null, inZ = false;
    for (const z of tr.zones) { const d = fwd(ps, z.from, r.L), inside = fwd(z.from, ps, r.L) < fwd(z.from, z.to, r.L); if (inside || d < hintU) { zh = z; inZ = inside; break; } }
    const show = !!zh && r.phase === 'race' && !p.inPit && S.screen === 'race';
    $('zonehint').classList.toggle('hidden', !show);
    if (show) { const k = { A: '尾流', B: '重刹', C: '走线' }[zh.id] || '', tag = CFG.assets.themes.A.ui['zone_tag_' + zh.id + '_26x14'];
      const h = tag ? `<img src="${tag.src}" alt="${zh.id}"><br>${k}` : `<b>${zh.id}</b>区<br>${k}`; if (hudCache.zh !== h) { hudCache.zh = h; $('zonehint').innerHTML = h; } $('zonehint').classList.toggle('on', inZ); }
  }
  drawMini();
  if (S.screen !== 'race') return;
  // 积分 / 抽签
  setText('pts-n', S.infinite ? '∞' : String(D.points)); setText('pts-drawn', `本圈已抽 ${D.drawsThisLap}`);
  const cd = r.canDraw(), cost = D.nextCost();
  const dl = r.phase === 'lights' ? '绿灯解锁' : cd.ok ? `抽签 · ${cost}` : cd.short ? `${cd.why}（${cost}）` : `抽签 · ${cost}`;
  setText('btn-draw', dl); $('btn-draw').disabled = !cd.ok; $('btn-draw').classList.toggle('short', !!cd.short);
  // 卡区：选胎 > 三选一 > 构筑面板
  const choose = r.pit.state === 'choose';
  $('tirePick').classList.toggle('hidden', !choose);
  if (choose) {
    setText('tirePickT', r.pit.choiceT.toFixed(1) + 's');
    const sig = 'tp' + p.compound;
    if ($('tireBtns').dataset.sig !== sig) { $('tireBtns').dataset.sig = sig; $('tireBtns').innerHTML = ['S', 'M', 'H'].map((t) => { const c = CFG.game.tires[t]; return `<button data-t="${t}" class="${t === p.compound ? 'cur' : ''}">${tireIcon(t)}${TIRE_NAME[t]}<small>${c.baseDelta > 0 ? '+' : ''}${c.baseDelta}s · ${Math.round(r.life(t))}圈</small></button>`; }).join(''); }
  }
  const off = D.offer;
  $('offer').classList.toggle('hidden', !off); $('buildPanel').classList.toggle('hidden', !!off);
  if (off) {
    if (S.lastOfferRef !== off) { S.lastOfferRef = off; renderCards(off); }
    const tmax = CFG.game.draw.timeoutSec, paused = r.cam.active || choose;
    $('timerBar').firstElementChild.style.width = (100 * Math.max(0, off.t) / tmax) + '%';
    $('timerBar').classList.toggle('red', off.t <= 2 && !paused); $('timerBar').classList.toggle('paused', paused);
    setText('timerTxt', paused ? '暂停' : off.t.toFixed(1) + 's');
    if (off.t <= 2 && !paused && Math.floor(off.t * 2) !== S.tickT) { S.tickT = Math.floor(off.t * 2); sfx.play('tick'); }
  } else {
    S.lastOfferRef = null;
    const sig = JSON.stringify(r.build.snapshot()) + r.build.wildTarget;
    if (sig !== S.buildSig) { S.buildSig = sig; renderBuild(); }
  }
  // 手牌
  const hs = r.build.handSize(), hsig = r.build.hand.map((c) => c.id).join(',') + '|' + hs;
  if (hsig !== S.handSig) { S.handSig = hsig; renderHand(); }
  const cdk = r.skillCd > 0 ? (r.skillCd / (r.skillCdMax || 2)) * 100 : 0;
  document.querySelectorAll('#hand .cd').forEach((el) => el.style.setProperty('--cd', cdk + '%'));
  // 轮胎
  const w = p.wear, wp = Math.round(w * 100);
  if (hudCache.cmp !== p.compound) { hudCache.cmp = p.compound; $('tireIcon').outerHTML = `<span id="tireIcon">${tireIcon(p.compound)}</span>`; }
  $('wearBar').firstElementChild.style.width = Math.min(100, wp) + '%';
  $('wearBar').className = w >= 0.8 ? 'r' : w >= 0.6 ? 'y' : '';
  setText('wearTxt', w >= 1 ? '磨穿！' : wp + '%');
  const perLap = (1 / r.life(p.compound)) * (r.stats ? 1 : 1) * estWearMul(r);
  const left = Math.max(0, (0.8 - w) / perLap);
  setText('tireLeft', w >= 0.8 ? '已进入衰退期' : `约剩 ${left.toFixed(1)} 圈`);
  // 进站键
  const ps = r.pit.state, can = r.canPit();
  const pitTxt = { idle: can || r.phase !== 'race' ? '进 站' : '最后一圈', booked: '下圈进站 · 点击取消', locked: '已锁定 · 即将进站', choose: '请选胎', inPit: p.pitPhase === 'stop' ? (isFinite(p.pitTimer) ? `换胎中 ${Math.max(0, p.pitTimer).toFixed(1)}s` : '换胎！') : '维修通道' }[ps];
  setText('btn-pit', pitTxt); $('btn-pit').className = 'pit-' + ps + (ps === 'idle' && w >= 0.8 ? ' breathe' : '');
  $('btn-pit').disabled = ps === 'idle' && (!can || p.inPit);
}
// A17 计时条：底槽水平 9-slice（端帽 6px）拉到 183 art px；内宽 177（左右 inset 3）；绿 / 金区按游戏判定比例画（端帽 3px）；指针锚点 (4,11)，帧 1 = 命中闪白
function drawPitBar(PG, MG, V) {
  const cv = $('pgCanvas'), g = cv.getContext('2d'); g.imageSmoothingEnabled = false; g.clearRect(0, 0, cv.width, cv.height);
  if (!PG) PG = { center: null, t: 0, tapT: null, result: null }; // 准备状态：只有空槽 + 指针在起点（绿区停稳后才随机出来）
  const W = 183, IN = 3, IW = W - 2 * IN, SY = 4, I = (k) => V[k] && UIIMG[k];
  const nine = (img, x, y, w, h, cap) => { if (!img) return; const sw = img.width; cap = Math.min(cap, Math.floor(w / 2));
    g.drawImage(img, 0, 0, cap, h, x, y, cap, h); g.drawImage(img, sw - cap, 0, cap, h, x + w - cap, y, cap, h);
    if (w > 2 * cap) g.drawImage(img, cap, 0, sw - 2 * cap, h, x + cap, y, w - 2 * cap, h); };
  const gw = IW * MG.greenWidth, dw = IW * MG.goldWidth, gx = IN + IW * PG.center - gw / 2, dx = IN + IW * PG.center - dw / 2;
  if (I('pt_slot')) nine(I('pt_slot'), 0, SY, W, 14, (V.pt_slot.slice && V.pt_slot.slice.left) || 6); else { g.fillStyle = '#12193a'; g.fillRect(0, SY, W, 14); }
  if (PG.center != null) { if (I('pt_green')) nine(I('pt_green'), Math.round(gx), SY + 2, Math.round(gw), 10, 3); else { g.fillStyle = '#3fb34f'; g.fillRect(gx, SY + 2, gw, 10); }
  if (I('pt_gold')) nine(I('pt_gold'), Math.round(dx), SY + 2, Math.max(6, Math.round(dw)), 10, 3); else { g.fillStyle = '#ffd23a'; g.fillRect(dx, SY + 2, dw, 10); } }
  const prog = Math.min(1, (PG.tapT ?? PG.t) / MG.sweepSec), px = Math.round(IN + IW * prog), pi = I('pt_pointer');
  const flash = PG.result && PG.result !== 'miss';
  if (pi) g.drawImage(pi, flash ? 9 : 0, 0, 9, 22, px - 4, 0, 9, 22); else { g.fillStyle = flash ? '#fff' : '#ff8a1f'; g.fillRect(px - 2, 0, 4, 22); }
}
// A16 / A17 美术飘字（图片）：中心逻辑 (cx, cy)，相对 #app；0.9 s
function imgFloat(key, cx, cy) {
  const V = CFG.assets.v13ui || {}, a = typeof key === 'string' ? V[key] : key; if (!a) return false;
  const d = document.createElement('div'); d.className = 'ifloat';
  Object.assign(d.style, { left: cx + 'px', top: cy + 'px', width: a.w * 2 + 'px', height: a.h * 2 + 'px', backgroundImage: `url(${a.src})`, backgroundSize: `${a.w * 2}px ${a.h * 2}px` });
  $('app').appendChild(d); setTimeout(() => d.remove(), 950); return true;
}
// 操作区内的逻辑 y（art 网格按 844 高设计；操作区贴底 338 px）→ #app 坐标
const opsY = (yArt844) => ($('app').offsetHeight - 338) + (yArt844 - (844 - 338));
function estWearMul(r) {
  const p = r.player; const A = CFG.game.attributes;
  return Math.max(A.minWearMul, 1 - A.tyrWearCoef * (p.st ? p.st.TYR - A.base : 0)) * r.build.mods.wearMul * r.buffMul(p, 'wearMul');
}
function chipFor(card, r) {
  const M = CFG.cards.meta;
  if (card.type === 'skill') return { cls: 'skill', txt: card.camera ? (card.camera.type === 'follow' ? '特写·跟拍' : '特写·拉近') : '技能' };
  if (!card.brand) return { cls: 'skill', txt: '百搭套装' };
  const n = r.build.counts[card.brand] || 0;
  return { cls: card.brand, txt: `${M.brands[card.brand].name} ${'●'.repeat(Math.min(3, n))}${'○'.repeat(Math.max(0, 3 - n))}` };
}
function renderCards(off) {
  const r = S.race, M = CFG.cards.meta;
  $('cards').innerHTML = off.cards.map((c, i) => {
    const pv = r.build.preview(c);
    const tag = { equip: 'new', upgrade: 'upgrade', replace: 'replace', refund: 'upgrade', hand: 'hand', replaceSkill: 'replace' }[pv.kind];
    const cls = pv.kind === 'upgrade' ? 'up' : (pv.kind === 'replace' || pv.kind === 'replaceSkill') ? 'rep' : '';
    const ch = chipFor(c, r);
    const win = c.type === 'skill' ? 'skill' : (c.brand || 'skill');
    const chipBg = c.brand ? M.brands[c.brand].color : M.rarities[c.rarity].color;
    return `<div class="card k-${c.type} ${c.rarity}" data-i="${i}">
      <div class="hd"><span class="rar" style="background:${M.rarities[c.rarity].color}">${M.rarities[c.rarity].name}</span><span>${c.type === 'part' ? M.slots[c.slot] : '技能'}</span></div>
      <div class="res t-${tag} ${cls}">${pv.label}</div>
      <div class="artwin w-${win}"><img class="icon" src="${iconURL(c, M, { ui: { icons: CFG.assets.icons } })}"></div>
      <div class="nm">${c.name}</div>
      <div class="fx">${c.cardText.filter(Boolean).join('<br>')}</div>
      <div class="chip c-${ch.cls}" style="background-color:${chipBg}">${ch.txt}</div></div>`;
  }).join('');
}
function renderBuild() {
  const r = S.race, b = r.build, M = CFG.cards.meta;
  const slots = CFG.game.build.partSlots.map((s) => {
    const p = b.slots[s]; const ic = CFG.assets.icons['slot_' + s];
    return `<div class="slot ${p ? 'b-' + (p.card.brand || 'any') : 'empty'}"><div class="sl">${ic ? `<img src="${ic}" width="12" height="12" style="vertical-align:-2px;image-rendering:pixelated"> ` : ''}${s} ${M.slots[s]}</div><div class="pn">${p ? p.card.name : '— 空 —'}</div>${p ? `<span class="lv">Lv${p.lv}</span>` : ''}${p && p.card.brand ? `<i class="bb" style="background:${M.brands[p.card.brand].color}"></i>` : ''}</div>`;
  }).join('');
  const sets = CFG.sets.sets.map((st) => {
    const n = b.counts[st.brand] || 0; if (!n) return '';
    const on = b.activeSets.filter((a) => a.brand === st.brand).map((a) => a.tier);
    const next = n >= 3 ? st.tiers['3'].text : n >= 2 ? st.tiers['2'].text : st.tiers['2'].text;
    return `<span class="set" style="color:${M.brands[st.brand].color}">${M.brands[st.brand].name} <span class="dots">${'●'.repeat(Math.min(3, n))}${'○'.repeat(Math.max(0, 3 - n))}</span> <span style="color:var(--ink)">(${Math.min(3, n)}/3 ${on.length ? next : '差' + (2 - n) + '件'})</span></span>`;
  }).join('');
  const s = b.mods.stats, A = CFG.game.attributes;
  const pace = r.paceOf({ TOP: 50 + s.TOP, COR: 50 + s.COR, ACC: 50 + s.ACC });
  $('buildPanel').innerHTML = slots + `<div id="setsLine">套装：${sets || '<span style="color:var(--muted)">装备同品牌 2 / 3 件激活</span>'}</div>` +
    `<div id="statsLine">Pace ${pace.toFixed(1)}（${pace >= 50 ? '−' : '+'}${Math.abs(A.kPace * (pace - 50)).toFixed(2)}s/圈） 极速${50 + s.TOP} 过弯${50 + s.COR} 加速${50 + s.ACC} 护胎${50 + s.TYR} 超车${50 + s.ATK} 防守${50 + s.DEF}</div>`;
}
function renderHand() {
  const r = S.race, b = r.build, M = CFG.cards.meta, hs = b.handSize();
  let h = '';
  for (let i = 0; i < hs; i++) {
    const c = b.hand[i];
    if (c) h += `<button class="skill ${c.rarity}${hs > 3 ? ' small' : ''}" data-i="${i}"><i class="bar" style="background:${M.rarities[c.rarity].color}"></i><img class="icon" src="${iconURL(c, M, { ui: { icons: CFG.assets.icons } })}"><span class="sn">${c.name}</span><i class="cd"></i></button>`;
    else h += `<div class="skill empty${hs > 3 ? ' small' : ''}">＋</div>`;
  }
  $('hand').innerHTML = h;
}
// 小地图
let miniBase = null;
function drawMini(reset) {
  const cv = $('mini'), x = cv.getContext('2d'), t = S.race.track, b = t.bounds;
  const sc = Math.min((cv.width - 8) / (b.x1 - b.x0), (cv.height - 8) / (b.y1 - b.y0));
  const tx = (X) => 4 + (X - b.x0) * sc, ty = (Y) => 4 + (Y - b.y0) * sc;
  if (!miniBase || reset) {
    miniBase = document.createElement('canvas'); miniBase.width = cv.width; miniBase.height = cv.height;
    const m = miniBase.getContext('2d'); m.strokeStyle = '#cfd6e6'; m.lineWidth = 2; m.beginPath();
    for (let i = 0; i <= t.N; i += 4) { const k = i % t.N; i ? m.lineTo(tx(t.X[k]), ty(t.Y[k])) : m.moveTo(tx(t.X[k]), ty(t.Y[k])); }
    m.closePath(); m.stroke();
    m.strokeStyle = '#ffd23a'; m.lineWidth = 2;
    for (const z of t.zones) { m.beginPath(); const len = fwd(z.from, z.to, t.L); for (let d = 0; d <= len; d += 40) { const q = t.pose(z.from + d); d ? m.lineTo(tx(q.x), ty(q.y)) : m.moveTo(tx(q.x), ty(q.y)); } m.stroke(); }
  }
  x.clearRect(0, 0, cv.width, cv.height); x.drawImage(miniBase, 0, 0);
  for (const c of S.race.cars) { if (c.isPlayer) continue; const q = t.pose(c.dist); x.fillStyle = PERS_COLORS[c.type]; x.fillRect(Math.round(tx(q.x)) - 1, Math.round(ty(q.y)) - 1, 3, 3); }
  const q = t.pose(S.race.player.dist); x.fillStyle = '#fff'; x.fillRect(Math.round(tx(q.x)) - 2, Math.round(ty(q.y)) - 2, 5, 5); x.fillStyle = '#e0483a'; x.fillRect(Math.round(tx(q.x)) - 1, Math.round(ty(q.y)) - 1, 3, 3);
}

// ---------- 调试面板（?debug=1）----------
function buildDebug() {
  $('btn-debug').classList.remove('hidden');
  $('btn-debug').onclick = () => $('debug').classList.toggle('hidden');
  const d = CFG.game.debug;
  S.laps = +(Q.get('laps') || CFG.game.race.laps); S.speed = +(Q.get('speed') || 1); S.seed = Q.get('seed') != null ? +Q.get('seed') : null; S.autoOn = Q.get('auto') === '1';
  const el = $('debug'); if (Q.get('panel') !== '0') el.classList.remove('hidden');
  el.innerHTML = `<b>调试</b><br>
    倍速 <select id="dbg-speed">${d.simSpeedOptions.map((v) => `<option ${v === S.speed ? 'selected' : ''}>${v}</option>`).join('')}</select>
    圈数 <select id="dbg-laps">${d.lapOptions.map((v) => `<option ${v === S.laps ? 'selected' : ''}>${v}</option>`).join('')}</select><br>
    种子 <input id="dbg-seed" value="${S.seed ?? ''}" placeholder="随机"> <button id="dbg-restart">重开</button><br>
    <label><input type="checkbox" id="dbg-inf"> 无限积分</label> <label><input type="checkbox" id="dbg-prob"> 超车概率</label><br>
    <label><input type="checkbox" id="dbg-intent"> AI 意图</label> <label><input type="checkbox" id="dbg-auto" ${S.autoOn ? 'checked' : ''}> 自动玩家</label><br>
    <button id="dbg-pause">暂停</button><button id="dbg-export">导出日志</button><button id="dbg-hide">收起</button>
    <div id="dbg-info"></div>`;
  $('dbg-speed').onchange = (e) => { S.speed = +e.target.value; if (S.race) S.race.simSpeed = S.speed; };
  window.__setSpeed = (v) => { S.speed = v; if (S.race) S.race.simSpeed = v; };
  $('dbg-laps').onchange = (e) => { S.laps = +e.target.value; };
  $('dbg-restart').onclick = () => { const v = $('dbg-seed').value.trim(); S.seed = v === '' ? null : +v; startRace(); };
  $('dbg-inf').onchange = (e) => { S.infinite = e.target.checked; if (S.race) S.race.infinitePoints = S.infinite; };
  $('dbg-prob').onchange = (e) => { R.showProb = e.target.checked; };
  $('dbg-intent').onchange = (e) => { R.showIntent = e.target.checked; };
  $('dbg-auto').onchange = (e) => { S.autoOn = e.target.checked; S.auto = S.autoOn && S.race ? new AutoPlayer(S.race) : null; };
  $('dbg-pause').onclick = () => { S.paused = !S.paused; $('dbg-pause').textContent = S.paused ? '继续' : '暂停'; };
  $('dbg-hide').onclick = () => el.classList.add('hidden');
  $('dbg-export').onclick = () => {
    const blob = new Blob([JSON.stringify(S.race.exportLog(), null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `race_${S.race.seed}.json`; a.click();
  };
  window.__game = S; window.__R = R; // 便于无头测试
}
function updateDebug() {
  const r = S.race; if (!r || !$('dbg-info')) return;
  const t = `seed ${r.seed} · step ${r.stepN}<br>fps ${R.fps.toFixed(0)} · hash ${r.hash()}<br>Pace ${r.player.pace ? r.player.pace.toFixed(1) : '-'} · T_lap ${r.player.tLap.toFixed(2)}`;
  if (hudCache.dbg !== t) { hudCache.dbg = t; $('dbg-info').innerHTML = t; }
}

// ---------- 导出赛道 PNG（给美术描画，?export=track）----------
function exportTrack() {
  const TRACK = getTrack(Q.get('track')), tdef = TRACK.def || CFG.track; // v2.0e：?export=track&track=<id> 导出新赛道（几何 json 给美术对齐，§16.1）
  const race = new Race(CFG, { seed: 1, track: TRACK });
  const grid = race.cars.map((c) => ({ s: c.dist, lat: c.lateral }));
  const pal = CFG.assets.themes.A && CFG.assets.themes.A.palette, ppu = CFG.assets.pxPerUnit;
  const hintU = CFG.game.track.overtakeZoneHintSec * race.vRef;
  const ta = new TrackArt(TRACK, pal, ART.themes.A, ppu, { grid, hintU, garageSkins: garageSkins(race) }); // 导出始终为程序烘焙（不叠成品图）
  const plain = new TrackArt(TRACK, pal, ART.themes.A, ppu, { grid, hintU, plain: true, garageSkins: garageSkins(race) });
  const P = (x, y) => [+((x - ta.ox) * ppu).toFixed(1), +((y - ta.oy) * ppu).toFixed(1)];
  const pose = (s, lat = 0) => { const q = TRACK.pose(s, lat); const [x, y] = P(q.x, q.y); return { s: +(((s % TRACK.L) + TRACK.L) % TRACK.L).toFixed(1), x, y, rot: +q.h.toFixed(4) }; };
  const pathPx = (from, len, latFn, step = 16) => { const o = []; for (let d = 0; d <= len; d += step) { const q = TRACK.pose(from + d, latFn(from + d)); o.push(P(q.x, q.y)); } return o; };
  const pit = TRACK.pit;
  window.__export = { full: ta.renderFull().toDataURL('image/png'), plain: plain.renderFull().toDataURL('image/png'), center: ta.renderCenterline().toDataURL('image/png'),
    meta: { geometryId: tdef.geometryId || null, trackId: tdef.id || 'morningstar', pxPerUnit: ppu, originWorld: [ta.ox, ta.oy], sizePx: [ta.wPx, ta.hPx], length: TRACK.L, width: TRACK.width, widthPx: +(TRACK.width * ppu).toFixed(1),
      carLengthU: tdef.carLength, carWidthU: TRACK.carWidth, widthU: { straight: TRACK.widthMax, cornerMin: +TRACK.widthMin.toFixed(1) }, widthCarWidths: { straight: +(TRACK.widthMax / TRACK.carWidth).toFixed(2), cornerMin: +(TRACK.widthMin / TRACK.carWidth).toFixed(2) }, widthPerSampleU: { step: 24, w: Array.from({ length: Math.floor(TRACK.L / 24) }, (_, i) => +TRACK.widthAt(i * 24).toFixed(1)) },
      racingLine: { unit: 'world', note: 'lateral（世界单位，+ = 行进方向左侧）每 24 单位采样；外-内-外，由曲率自动生成', step: 24, lateral: Array.from({ length: Math.floor(TRACK.L / 24) }, (_, i) => +TRACK.racingLine(i * 24).toFixed(2)) },
      note: '像素坐标以 track_baked_1.2px.png 左上角为原点；rot = 行进方向弧度 atan2(dy,dx)；s = 沿中心线距离（世界单位，0 = 起终点）；lateral > 0 = 行进方向左侧',
      name: tdef.name || null, bakedOk: !!TRACK.bakedOk, pad: 220, ctrl: (tdef.points || []).map((p, i) => ({ i, label: p.label || '', tag: p.tag || null, ...pose(TRACK.ctrlS[i]) })), // v2.0e：控制点（美术 tracks_build.py 按标签摆环境）
      centerline: Array.from({ length: Math.ceil(TRACK.N / 2) }, (_, i) => { const k = i * 2; return [...P(TRACK.X[k], TRACK.Y[k]), ['straight', 'corner', 'exit'][TRACK.SEG[k]]]; }),
      startLine: pose(0), gantry: [pose(0)],
      grid: race.cars.map((c) => ({ slot: c.grid, ...pose(c.dist, c.lateral), lateralU: c.lateral })),
      zones: TRACK.zones.map((z) => { const zp = ((CFG.tracksMeta && tdef.id && CFG.tracksMeta.defs[tdef.id] && CFG.tracksMeta.defs[tdef.id].overtake) || CFG.game.overtake.zones).find((q) => q.id === z.id) || {}, hint = CFG.game.track.overtakeZoneHintSec * race.vRef;
        return { id: z.id, name: z.name, type: zp.type, judge: pose(z.from), from: pose(z.from), to: pose(z.to), markingFrom: pose(z.from - hint), slipstreamFrom: z.slip != null ? pose(z.slip) : null, insideSide: z.inside > 0 ? 'left' : 'right', lengthU: +fwd(z.from, z.to, TRACK.L).toFixed(1) }; }),
      pit: { entry: pose(pit.entry), exit: pose(pit.exit), box: pose(pit.box, pit.laneOffset), garages: Array.from({ length: pit.garages }, (_, k) => ({ n: k + 1, car: k, ...pose(pit.box + (k - 4) * pit.garageSpacing, pit.laneOffset + 24) })), laneOffsetU: pit.laneOffset, lengthU: +pit.len.toFixed(1), lanePx: pathPx(pit.entry, pit.len, (s) => TRACK.pitLateral(s)) },
      standsSuggested: ta.env.stands.map((st) => ({ ...pose(st.s, 0), x: P(st.x, st.y)[0], y: P(st.x, st.y)[1], side: st.side > 0 ? 'left' : 'right' })),
      environment: { runoff: ta.env.runoff.map((r) => ({ kind: r.kind, from: pose(r.from), to: pose(r.from + r.len), outside: r.out > 0 ? 'left' : 'right' })), boards: ta.env.boards.map((b) => ({ n: b.n, x: P(b.x, b.y)[0], y: P(b.x, b.y)[1] })), billboards: ta.env.billboards.map((b) => ({ text: b.t, x: P(b.x, b.y)[0], y: P(b.x, b.y)[1], rot: +b.h.toFixed(4) })) },
      decorSuggested: ta.decorMeta() } };
  document.title = 'EXPORT_DONE';
}

window.__boot = boot().catch((e) => { console.error(e); document.body.insertAdjacentHTML('beforeend', `<pre style="color:#fff;position:fixed;top:0">${e.stack || e}</pre>`); });
