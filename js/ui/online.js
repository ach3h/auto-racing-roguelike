// v1.4 D23 联机 UI（A18 菜单 / 加入、A20 大厅、A19 世界层名牌、A21 网络 / 断线 / 结算）。
// 布局 = online_ui.json（art 网格 195×422，×2 = 逻辑 px）；贴图 = config/assets.json → online。只碰 DOM，不碰模拟。
import { NetClient } from '../net/client.js';
import { trackIds } from '../core/config.js';
import { WebSocketTransport } from '../net/transport.js';
import { webPlatform } from '../net/platform.js';
import { BV } from '../net/bv.js';
import { normRoom, cleanNick, ROOM_ALPHABET } from '../net/protocol.js';
import { loadImage } from '../render/sprites.js';
import { AutoPlayer } from '../core/autoplayer.js';

const $ = (id) => document.getElementById(id);
const COL = ['#3AD0FF', '#FFB02E'], GREY = '#9AA3B5', NETC = ['#3FD16A', '#FFD23A', '#FF4A3A', '#8E95A3'];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sigFrame = (rtt, off) => (off ? 3 : rtt < 100 ? 0 : rtt < 250 ? 1 : 2);

export class Online {
  /** G = { CFG, R, ART, S, sfx, show, showTitle, startNetRace(race), handleEvents(ev), imgFloat(a, cx, cy), banner(t, ms), fmt(t) } */
  constructor(G) {
    this.G = G; this.A = G.CFG.assets.online || {}; this.P = webPlatform(); this.img = {}; this.frameUrl = new Map();
    this.client = null; this.view = null; this.pending = null; this.err = null; this.code = ''; this.tags = []; this.opp = null; this.resultAt = 0; this.resultShown = false;
    this.cid = this.P.storage.get('ar.cid') || (() => { const c = 'c' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36); this.P.storage.set('ar.cid', c); return c; })();
    this.nick = cleanNick(this.P.storage.get('ar.nick') || ('车手' + (100 + Math.floor(Math.random() * 900))), G.CFG.game.net.nickMaxChars ?? 8);
    this.enabled = G.CFG.game.net && G.CFG.game.net.enabled !== false && !!this.A.btn_join_go;
  }
  async init() {
    if (!this.enabled) return;
    await Promise.all(Object.entries(this.A).map(async ([k, a]) => { this.img[k] = await loadImage(a.src); }));
    this.initMenu(); this.bind();
    const q = this.P.launchQuery(), code = normRoom(q.room);
    if (code) this.openJoin(code, true);
  }
  // ---------- 贴图工具 ----------
  spr(el, k, f = 0, sc = 2) {
    const a = this.A[k]; if (!a || !el) return false;
    const w = (a.w || this.img[k]?.width || 0) * sc, h = (a.h || this.img[k]?.height || 0) * sc;
    el.style.backgroundImage = `url(${a.src})`; el.style.backgroundSize = `${w * (a.frames || 1)}px ${h}px`; el.style.backgroundPosition = `${-f * w}px 0`; el.style.backgroundRepeat = 'no-repeat'; el.style.imageRendering = 'pixelated';
    return true;
  }
  frame(k, f) { // 多帧 9-slice：切出单帧 dataURL（border-image 不能取条带中的一帧）
    const a = this.A[k]; if (!a) return null; if ((a.frames || 1) === 1) return a.src;
    const key = k + '#' + f; if (this.frameUrl.has(key)) return this.frameUrl.get(key);
    const im = this.img[k]; if (!im) return a.src;
    const c = document.createElement('canvas'); c.width = a.w; c.height = a.h; c.getContext('2d').drawImage(im, f * a.w, 0, a.w, a.h, 0, 0, a.w, a.h);
    const u = c.toDataURL(); this.frameUrl.set(key, u); return u;
  }
  nine(el, k, f = 0, sc = 2) {
    const a = this.A[k]; if (!a || !el) return false;
    const s = a.slice || [4, 4]; const [l, r, t, b] = s.length >= 4 ? s : [s[0], s[1], 0, 0];
    el.style.borderStyle = 'solid'; el.style.borderWidth = `${t * sc}px ${r * sc}px ${b * sc}px ${l * sc}px`;
    el.style.borderImage = `url(${this.frame(k, f)}) ${t} ${r} ${b} ${l} fill / ${t * sc}px ${r * sc}px ${b * sc}px ${l * sc}px stretch`;
    el.style.imageRendering = 'pixelated';
    return true;
  }
  btn(el, k, base = 0, disabledFrame = null) { // 按下帧 1（或 base+1），禁用帧
    el.dataset.k = k; el.dataset.base = base; el._dis = disabledFrame;
    this.spr(el, k, el.disabled && disabledFrame != null ? disabledFrame : base);
  }
  toast(t, ms = 1600) { const e = $('ol-toast'); e.textContent = t; e.classList.remove('hidden'); clearTimeout(this.toastT); this.toastT = setTimeout(() => e.classList.add('hidden'), ms); }
  // ---------- 菜单（A18） ----------
  initMenu() { // v2.0 A35：菜单已并入首页（index.html #hm / js/ui/home.js）；这里只剩昵称条和联机屏底图
    document.body.classList.add('olmenu');
    if (this.A.screen_online_bg_art) $('online-stage').style.backgroundImage = `url(${this.A.screen_online_bg_art.src})`;
    this.renderNick();
  }
  renderNick() { $('nickChip').querySelector('span').textContent = this.nick; }
  editNick() {
    const v = window.prompt(`输入昵称（最多 ${this.G.CFG.game.net.nickMaxChars ?? 8} 个字）`, this.nick);
    if (v == null) return;
    this.nick = cleanNick(v, this.G.CFG.game.net.nickMaxChars ?? 8); this.P.storage.set('ar.nick', this.nick); this.renderNick();
    if (this.client) this.client.name = this.nick;
  }
  // ---------- 交互绑定 ----------
  bind() {
    const tap = (el, fn) => el.addEventListener('click', (e) => { e.preventDefault(); this.G.sfx.ensure(); if (el.disabled) return; fn(e); });
    // 键按下帧（frame base+1），松开复原
    document.addEventListener('pointerdown', (e) => { const b = e.target.closest && e.target.closest('button[data-k]'); if (b && !b.disabled && this.A[b.dataset.k] && this.A[b.dataset.k].frames > 1) { this.spr(b, b.dataset.k, (+b.dataset.base || 0) + 1); this.pressed = b; } }, true);
    const up = () => { const b = this.pressed; if (b) { this.pressed = null; this.spr(b, b.dataset.k, b.disabled && b._dis != null ? b._dis : +b.dataset.base || 0); } };
    document.addEventListener('pointerup', up, true); document.addEventListener('pointercancel', up, true);
    tap($('nickChip'), () => this.editNick());
    document.querySelectorAll('#screen-online .ol-back').forEach((b) => { this.btn(b, b.dataset.k); tap(b, () => this.back()); });
    const inp = $('ol-codeIn');
    inp.addEventListener('input', () => { this.setCode(inp.value); });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); this.submitJoin(); } });
    tap($('ol-code'), () => inp.focus());
    tap($('ol-joinGo'), () => this.submitJoin());
    this.spr($('ol-copy'), 'icon_copy'); tap($('ol-copy'), async () => { const ok = await this.P.clipboard(this.client?.roomCode || ''); this.toast(ok ? '已复制房间码' : '复制失败'); });
    this.btn($('ol-share'), 'btn_lobby_share'); tap($('ol-share'), async () => { const ok = await this.P.shareRoom(this.client?.roomCode || ''); this.toast(ok ? '邀请链接已复制' : '分享失败'); });
    tap($('ol-main'), () => this.lobbyMain());
    if ($('ol-track')) $('ol-track').addEventListener('click', (e) => { const b = e.target.closest('button[data-trk]'); const m = this.client && this.client.room; if (!b || b.disabled || !m || m.host !== m.you || m.st !== 'lobby') return; this.client.setTrack(b.dataset.trk); }); // v2.0e D45：房主选赛道
    $('ol-cards').addEventListener('click', (e) => { const b = e.target.closest('.tc'); if (!b || !b.closest('.mine') || !this.client || !this.client.room) return; const me = this.mePlayer(); this.client.ready(me ? me.ready : false, b.dataset.t); });
    this.nine($('ol-modal').querySelector('.box'), 'modal_disconnect'); if (this.A.modal_disconnect) { const bx = $('ol-modal').querySelector('.box'); bx.style.border = '0'; bx.style.borderImage = 'none'; this.spr(bx, 'modal_disconnect'); }
    this.spr($('ol-modal').querySelector('.spin'), 'icon_spinner'); this.spr($('ol-wait').querySelector('.spin'), 'icon_spinner');
    this.btn($('ol-reconnect'), 'btn_reconnect', 0, 2); tap($('ol-reconnect'), () => { if (this.client && this.client.st === 'lost') return this.quit(); this.client && this.client.reconnectNow(); });
    this.nine($('ol-wait'), 'pill_wait_net_9s');
    this.nine($('ol-catch').querySelector('.slot'), 'progress_slot_9s'); this.nine($('ol-catch').querySelector('.slot i'), 'progress_fill_9s');
    this.btn($('ol-again'), 'btn_result_again', 0, 2); tap($('ol-again'), () => { if (!this.client) return; this.wantAgain = true; this.client.rematch(true); this.renderResultBtns(); });
    this.btn($('ol-tolobby'), 'btn_result_lobby'); tap($('ol-tolobby'), () => { if (!this.client) return; if (this.client.room && this.client.room.st === 'result') this.client.toLobby(); else this.showLobby(); });
    this.nine($('ol-join').querySelector('.ol-panel'), 'panel_online_9s');
    document.querySelectorAll('#ol-result .ol-pan').forEach((p) => this.nine(p, 'panel_online_9s'));
    this.spr(document.querySelector('#ol-lobby .ol-header'), 'lobby_header');
    setInterval(() => this.blink(), 250);
  }
  // ---------- 连接 ----------
  ensure(cb) {
    if (!this.client) {
      this.client = new NetClient({ url: this.P.wsUrl(), bv: BV, cfg: this.G.CFG, platform: this.P, makeTransport: () => new WebSocketTransport(), name: this.nick, cid: this.cid, hooks: {
        onState: (st) => this.onState(st), onRoom: (m) => this.onRoom(m), onError: (c, t) => this.onError(c, t), onStart: (race, m, re) => this.onStart(race, m, re),
        onGo: (n) => this.onGo(n), onEvents: (ev) => this.onEvents(ev), onResult: (m) => this.onResult(m), onNet: (n) => this.onNet(n), onDesync: (n) => console.warn('[net] desync @', n) } });
    }
    const c = this.client; c.name = this.nick;
    if (c.t && c.t.state === 'open' && c.welcome && c.st !== 'idle') return cb();
    this.pending = cb; c.connect();
  }
  onState(st) {
    if (st === 'menu' && this.pending) { const f = this.pending; this.pending = null; f(); }
    if (st === 'idle' && this.pending) { this.pending = null; this.connFail(); }
    if (st === 'version') { this.versionBad = true; if (this.view === 'join') this.showErr('版本已更新，请刷新页面'); if (this.view === 'lobby') this.renderLobby(); }
    if (st === 'lost' || st === 'reconnecting' || st === 'racing') this.renderModal();
  }
  connFail() { if (this.view === 'join') this.showErr('连接服务器失败，请稍后再试'); else { this.toast('连接服务器失败，请稍后再试', 2500); if (this.view === 'lobby') this.back(); } }
  onError(c, t) {
    if (this.view === 'join' || (this.view !== 'lobby' && this.G.S.screen !== 'race')) { if (this.view === 'join') this.showErr(t); else this.toast(t, 2500); return; }
    if (c === 'VERSION_MISMATCH') { this.versionBad = true; this.renderLobby(); return; }
    this.toast(t, 2200);
  }
  onNet(n) { if (n.rtt != null) this.rtt = n.rtt; }
  // ---------- 屏幕切换 ----------
  setView(v) {
    this.view = v; this.G.S.screen = v ? 'online' : this.G.S.screen;
    for (const id of ['ol-join', 'ol-lobby', 'ol-result']) $(id).classList.toggle('hidden', id !== 'ol-' + v);
    this.G.show(v ? 'screen-online' : null);
  }
  create() { this.G.S.netPending = true; this.ensure(() => this.client.create()); this.setView('lobby'); this.renderLobby(); }
  openJoin(code, auto = false) {
    this.setView('join'); this.err = null; $('ol-err').classList.remove('on');
    const inp = $('ol-codeIn'); inp.value = code || ''; this.setCode(inp.value);
    setTimeout(() => inp.focus(), 50);
    if (auto && normRoom(code)) this.submitJoin();
  }
  setCode(v) {
    const s = Array.from(String(v).toUpperCase()).filter((ch) => ROOM_ALPHABET.includes(ch) || /[0-9A-Z]/.test(ch)).slice(0, 4).join('');
    if ($('ol-codeIn').value !== s) $('ol-codeIn').value = s;
    this.code = s; if (this.err) { this.err = null; $('ol-err').classList.remove('on'); }
    this.renderCode();
  }
  renderCode() {
    const boxes = $('ol-code').querySelectorAll('i'), blinkOn = Math.floor(performance.now() / 250) % 2 === 0;
    boxes.forEach((b, i) => { const ch = this.code[i] || ''; b.textContent = ch; this.spr(b, 'input_code_box', this.err ? 3 : ch ? 2 : i === this.code.length ? (blinkOn ? 1 : 0) : 0); });
    $('ol-code').classList.toggle('err', !!this.err);
    const go = $('ol-joinGo'); go.disabled = this.code.length < 4; this.btn(go, 'btn_join_go', 0, 2);
  }
  blink() { if (this.view === 'join') this.renderCode(); }
  showErr(t) {
    this.err = t; $('ol-err').textContent = t; $('ol-err').classList.add('on'); this.renderCode();
    clearTimeout(this.errT); this.errT = setTimeout(() => { $('ol-err').classList.remove('on'); this.err = null; this.renderCode(); }, 3000);
  }
  submitJoin() {
    const c = normRoom(this.code); if (!c) { this.showErr('房间不存在或已解散'); return; }
    this.ensure(() => this.client.join(c));
  }
  back() {
    if (this.client) { if (this.client.roomCode) this.client.leave(); this.client.disconnect(); }
    this.pending = null; this.view = null; this.versionBad = false; this.G.S.netPending = false;
    try { history.replaceState(null, '', location.pathname); } catch (e) {}
    this.G.showTitle();
  }
  quit() { // 比赛中断线超时 / 结算后离开 → 标题
    this.endRace(); this.back();
  }
  // ---------- 大厅（A20） ----------
  onRoom(m) {
    if (m.st === 'lobby') { if (this.G.S.screen === 'race') this.endRace(); if (this.view !== 'lobby') { this.setView('lobby'); } this.wantAgain = false; this.renderLobby(); }
    else if (m.st === 'result' && this.view === 'result') this.renderResultBtns();
    else if (this.view === 'lobby') this.renderLobby();
  }
  mePlayer() { const m = this.client && this.client.room; return m ? m.players.find((p) => p.s === m.you) : null; }
  renderLobby() {
    const m = this.client && this.client.room, cards = $('ol-cards');
    $('ol-room').textContent = m ? m.room : '····'; $('ol-roomLbl').style.right = (44 + $('ol-room').offsetWidth + 6) + 'px'; // 「房间」贴在房间码左侧
    if (!m) { cards.innerHTML = `<div class="card c0"></div>`; this.spr(cards.firstChild, 'lobby_card', 2); $('ol-status').textContent = '正在连接服务器…'; this.nine($('ol-status'), 'strip_lobby_status_9s', 0); $('ol-main').disabled = true; this.btn($('ol-main'), 'btn_lobby_start', 0, 2); return; }
    const ps = [...m.players].sort((a, b) => (a.s === m.host ? -1 : b.s === m.host ? 1 : a.s - b.s));
    const opp = ps.find((p) => p.s !== m.you), me = ps.find((p) => p.s === m.you), host = m.host === m.you;
    let html = '';
    ps.forEach((p, i) => {
      const mine = p.s === m.you, isHost = p.s === m.host, col = i; // 房主 = p1 青，加入者 = p2 橙（赛中槽位同序）
      html += `<div class="card c${i}${mine ? ' mine' : ''}" data-f="${mine ? 1 : 0}"><i class="sw" data-c="${col}"></i><div class="nm"><span>${esc(p.name)}${mine ? '（我）' : ''}</span>${isHost ? '<i class="host"></i>' : ''}</div>` +
        `<i class="rd" data-on="${p.ready ? 1 : 0}"></i><span class="rt${p.ready ? '' : ' no'}">${p.ready ? '已准备' : '未准备'}</span><i class="nd" data-f="${sigFrame(p.rtt || 0, !p.online)}"></i>` +
        `<span class="tl">起步胎</span>${['S', 'M', 'H'].map((t, k) => `<button class="tc t${k}" data-t="${t}" data-f="${k * 2 + (p.tire === t ? 1 : 0)}"></button>`).join('')}</div>`;
    });
    if (ps.length < 2) html += `<div class="card c1" data-f="2"><div class="empty">空位（等待加入…）</div></div>`;
    cards.innerHTML = html;
    cards.querySelectorAll('.card').forEach((c) => this.spr(c, 'lobby_card', +c.dataset.f));
    cards.querySelectorAll('.sw').forEach((e) => this.spr(e, e.dataset.c === '0' ? 'swatch_human_p1' : 'swatch_human_p2'));
    cards.querySelectorAll('.host').forEach((e) => this.spr(e, 'badge_host'));
    cards.querySelectorAll('.rd').forEach((e) => this.spr(e, 'icon_ready', e.dataset.on === '1' ? 0 : 1)); // 帧 0 = 绿勾已准备，1 = 空圈未准备
    cards.querySelectorAll('.nd').forEach((e) => this.spr(e, 'icon_netdot', +e.dataset.f));
    cards.querySelectorAll('.tc').forEach((e) => this.spr(e, 'chip_tire', +e.dataset.f));
    $('ol-info').innerHTML = '发车位：两名真人并排第 9 / 10 格<br>AI 对手 8 辆（共 10 辆车）';
    { // v2.0e D45 / A42：选赛道行（4 张 84×60；房主可点，对手只看；标准车，不套磨胎 / 圈时修正 §20.8）
      const el = $('ol-track'), ids = trackIds(this.G.CFG), cur = m.track || 'morningstar', TN = (id) => (this.G.CFG.tracksMeta && this.G.CFG.tracksMeta.defs[id] && this.G.CFG.tracksMeta.defs[id].name) || '晨星环道';
      if (el) el.innerHTML = ids.length < 2 ? '' : ids.map((id) => `<button data-trk="${id}" class="olt${id === cur ? ' sel' : ''}" ${host ? '' : 'disabled'} aria-label="${TN(id)}"><i style="background-image:url(assets/ui/tracks/minimap_${id}_bg_84x60.png)"></i><b>${TN(id)}</b></button>`).join('') + `<div class="oltn">${host ? '房主选赛道' : '房主选的赛道'}：只换赛道形状，不套用磨胎 / 圈时修正</div>`;
    }
    const st = $('ol-status'), main = $('ol-main');
    let sf = 0, stt;
    if (this.versionBad) { sf = 2; stt = '版本不一致：请刷新页面后重进'; }
    else if (!opp) stt = '等待对手加入…';
    else if (host) { if (opp.ready) { sf = 1; stt = '对方已准备，可以开赛'; } else stt = '等待对方准备…'; }
    else if (me && me.ready) { sf = 1; stt = '已准备，等待房主开赛'; } else stt = '选好起步胎后点「准备」';
    st.textContent = stt; this.nine(st, 'strip_lobby_status_9s', sf);
    if (host) { main.disabled = this.versionBad || !opp || !opp.ready || !opp.online; this.btn(main, 'btn_lobby_start', 0, 2); main.setAttribute('aria-label', '开赛'); }
    else { main.disabled = !!this.versionBad; const rd = me && me.ready; this.btn(main, 'btn_lobby_ready', rd ? 2 : 0, 4); main.setAttribute('aria-label', rd ? '取消准备' : '准备'); }
  }
  lobbyMain() {
    const m = this.client && this.client.room; if (!m) return;
    const me = this.mePlayer();
    if (m.host === m.you) this.client.start(); else this.client.ready(!(me && me.ready), me ? me.tire : 'M');
  }
  // ---------- 比赛 ----------
  async onStart(race, m, resync) {
    try { await this.G.ART.track.loadOnline(); } catch (e) {}
    this.race = race; this.opp = null; this.resultAt = 0; this.resultShown = false; this.wantAgain = false; this.catch0 = 0;
    this.view = null; for (const id of ['ol-join', 'ol-lobby', 'ol-result']) $(id).classList.add('hidden');
    document.body.classList.add('online');
    this.G.startNetRace(race);
    this.buildTags();
    if (!resync) this.client.loaded();
    this.renderModal();
  }
  onGo(n) { let k = Math.round(n); const tick = () => { if (k <= 0 || !this.race || this.race.phase !== 'lights' || this.race.lightsT > 0) return; this.G.banner(String(k), 900); k--; setTimeout(tick, 1000); }; tick(); }
  onEvents(ev) {
    const r = this.race; if (!r) return;
    for (const e of ev) {
      if ((e.type === 'drop' || e.type === 'rejoin') && e.slot !== r.meS) this.oppStrip(e.type, e.slot);
      if (e.type === 'claim') {
        const me = r.meS, k = e.why === 'tie' ? 'float_grid_tie' : e.first === me ? 'float_grid_p9' : (e.why === 'jump' ? 'float_grid_false' : 'float_grid_p10');
        if (this.A[k]) this.G.imgFloat(this.A[k], 195, 132);
      }
    }
    this.G.handleEvents(ev.filter((e) => e.slot == null || e.slot === r.meS || e.type === 'pass'));
  }
  oppStrip(kind, s) {
    const el = $('ol-opp'), nm = this.race.slots[s] ? this.race.slots[s].name : '对手';
    this.nine(el, 'strip_opp_9s', kind === 'drop' ? 0 : 1); this.spr(el.querySelector('i'), 'world/mark_car_dropped', kind === 'drop' ? 0 : 1);
    el.querySelector('span').textContent = kind === 'drop' ? `${nm} 已掉线，AI 接管中（30 s 内可回归）` : `${nm} 已回归`;
    el.classList.remove('hidden'); clearTimeout(this.oppT);
    if (kind === 'rejoin') this.oppT = setTimeout(() => el.classList.add('hidden'), 3000);
  }
  // 每个动画帧（main.js loop 在联机比赛时调用；不夹 dt、不倍速、不暂停）
  tick(dtMs, now) {
    const c = this.client; if (!c || !this.race) return;
    const o = c.tick(dtMs) || {}; this.lastTick = o;
    if (this.bot && c.st === 'racing' && o.steps > 0 && !o.catching && this.race.me.ctl === 'human') { // 自检用自动驾驶（window.__online.bot = true）：决策同 AutoPlayer，输入照常经网络发出
      if (!this.ap || this.ap.r !== this.race) { this.ap = new AutoPlayer(this.race, { slot: this.race.meS }); const last = {}; this.ap.send = (a) => { const t = performance.now(); if (last[a.type] && t - last[a.type] < 400) return; last[a.type] = t; c.input(a); }; }
      this.ap.tick();
    }
    const off = c.st === 'reconnecting' || c.st === 'lost', rtt = this.rtt ?? c.rtt ?? 0, f = sigFrame(rtt, off);
    this.spr($('ol-sigI'), 'icon_signal', f); const ms = $('ol-ms'); ms.textContent = off ? '断开' : Math.round(rtt) + 'ms'; ms.style.color = NETC[f];
    // 顶条：黄 = 网络不稳（延迟 ≥ 250 或等对手输入）；红 = 自己断开（AI 替你开）
    const bar = $('ol-bar'), wait = !!o.waiting && !off && c.st === 'racing' && this.race.stepN > 0, warn = !off && (rtt >= 250 || wait);
    if (off || warn) { bar.classList.remove('hidden'); bar.classList.toggle('red', off); this.spr(bar, 'bar_net_top', off ? 1 : 0); bar.textContent = off ? '已断开 · AI 正在替你驾驶' : rtt >= 250 ? `网络不稳（延迟 ${Math.round(rtt)} ms）` : '网络不稳 · 等待对手数据…'; }
    else bar.classList.add('hidden');
    document.body.classList.toggle('olbar', off || warn);
    $('ol-wait').classList.toggle('hidden', !wait);
    // 追帧
    const cat = !!o.catching && !off;
    if (cat) { if (!this.catch0 || o.lag > this.catch0) this.catch0 = Math.max(1, o.lag || 1); const p = Math.max(0, Math.min(1, 1 - (o.lag || 0) / this.catch0));
      const fill = $('ol-catch').querySelector('.slot i'); fill.style.width = Math.max(4, Math.round(p * 262)) + 'px'; $('ol-catch').querySelector('.txt').textContent = `追帧中 ${Math.round(p * 100)}%`; }
    else this.catch0 = 0;
    $('ol-catch').classList.toggle('hidden', !cat);
    if (off) this.renderModal();
    this.updateTags(now);
    // 结算：本地比赛结束 + 收到服务器结果 → 1.5 s 后进结算页
    if (!this.resultShown && c.result && (this.race.phase === 'done' || c.ended)) { if (!this.resultAt) this.resultAt = now + 1500; else if (now > this.resultAt) this.showResult(c.result); }
  }
  renderModal() {
    const c = this.client, el = $('ol-modal'); if (!c) return;
    const show = this.G.S.screen === 'race' && this.race && (c.st === 'reconnecting' || c.st === 'lost');
    el.classList.toggle('hidden', !show); if (!show) return;
    const lost = c.st === 'lost', left = Math.max(0, Math.ceil(((c.reconnectUntil || 0) - this.P.now()) / 1000));
    el.querySelector('.l2').textContent = lost ? '无法回到本局' : '重连中…';
    el.querySelector('.cd').textContent = lost ? '已超时' : `${left} s`;
    el.querySelector('.tip').textContent = lost ? '本局由 AI 代你跑完，点下方返回' : '30 s 内回来可继续比赛';
    el.querySelector('.spin').style.visibility = lost ? 'hidden' : 'visible';
    if (!lost) this.spr(el.querySelector('.spin'), 'icon_spinner', Math.floor(performance.now() / 100) % 8);
  }
  // ---------- A19 世界层名牌（CSS 1:1，不随 zoom） ----------
  buildTags() {
    const root = $('ol-tags'); root.innerHTML = ''; this.tags = [];
    for (const S of this.race.slots) {
      const t = document.createElement('div'); t.className = 'tag'; const a = document.createElement('i'); a.className = 'arr'; const ai = document.createElement('i'); ai.className = 'ait'; const dr = document.createElement('i'); dr.className = 'drp';
      root.append(t, a, ai, dr); t.textContent = S.name; this.tags.push({ S, t, a, ai, dr, f: -1 });
      this.spr(ai, 'world/tag_ai_takeover', 0, 1);
    }
  }
  updateTags(now) {
    const r = this.race, R = this.G.R; if (!R || !R.track) return;
    for (const g of this.tags) {
      const car = g.S.car, q = r.track.pose(car.dist, car.lateral), [sx, sy] = R.worldToScreen(q.x, q.y), x = Math.round(sx * 2), y = Math.round(sy * 2);
      const vis = x > -60 && x < 450 && y > 20 && y < (R.cv.height * 2 + 60) && !(car.inPit && car.pitPhase === 'stop');
      const ai = g.S.ctl === 'ai', f = ai ? 2 : g.S.s, mine = g.S.s === r.meS;
      for (const e of [g.t, g.a, g.ai, g.dr]) e.style.display = vis ? 'block' : 'none';
      if (!vis) continue;
      if (g.f !== f) { g.f = f; this.nine(g.t, 'world/tag_name_9s', f, 1); g.t.style.color = ai ? GREY : COL[g.S.s]; this.spr(g.a, 'world/arrow_self', g.S.s, 1); }
      const tw = g.t.offsetWidth || 40, top = y - 48 - 16;
      g.t.style.left = x + 'px'; g.t.style.top = top + 'px';
      g.a.style.display = mine && !ai ? 'block' : 'none'; g.a.style.left = x + 'px'; g.a.style.top = (top - 1 - 7 + (Math.floor(now / 250) % 2)) + 'px';
      g.ai.style.display = ai ? 'block' : 'none'; g.ai.style.left = x + 'px'; g.ai.style.top = (top + 16 + 1) + 'px';
      g.dr.style.display = ai && !mine ? 'block' : 'none'; g.dr.style.left = (x + Math.ceil(tw / 2) + 2) + 'px'; g.dr.style.top = (top + 1) + 'px';
      if (ai && !mine) this.spr(g.dr, 'world/mark_car_dropped', Math.floor(now / 500) % 2, 1);
    }
  }
  // 名次表行色块：rank_human_dot（p1 / p2 帧）
  rowIcon(c) { const a = this.A.rank_human_dot; if (!a || !this.race) return null; const f = c.slot || 0; return `<span class="ic hd" style="background-image:url(${a.src});background-size:20px 10px;background-position:${-f * 10}px 0;image-rendering:pixelated"></span>`; }
  endRace() {
    this.race = null; this.tags = []; $('ol-tags').innerHTML = ''; document.body.classList.remove('online', 'olbar');
    for (const id of ['ol-bar', 'ol-wait', 'ol-catch', 'ol-opp', 'ol-modal']) $(id).classList.add('hidden');
    this.G.endNetRace();
  }
  // ---------- 结算（A21 result） ----------
  onResult(m) { if (this.race && this.race.phase === 'done' && !this.resultAt) this.resultAt = performance.now() + 1500; }
  showResult(m) {
    this.resultShown = true; const r = this.race, me = r ? r.meS : this.client.you, CFG = this.G.CFG;
    this.endRace(); this.setView('result');
    const names = {}; for (const b of m.builds || []) names[b.s] = b.name;
    const h = m.h2h, win = h ? h.winner === me : true, wn = h ? names[h.winner] : names[me], ln = h ? names[1 - h.winner] : '';
    const head = $('ol-rhead'); this.spr(head, 'result_head', win ? 0 : 1); head.classList.toggle('lose', !win);
    head.querySelector('b').textContent = `${wn || ''} 胜`;
    head.querySelector('span').textContent = h && ln ? (h.gapSec != null ? `领先 ${ln} ${h.gapSec.toFixed(2)}s` : `领先 ${ln}`) : '';
    const rows = m.order.map((o) => `<div class="r${o.human ? ' h' + o.slot : ''}"><span class="n">${o.pos}</span><span class="nm">${o.human ? `<i class="dot" data-s="${o.slot}"></i>` : ''}${esc(o.name)}${o.human && o.slot === me ? '（我）' : ''}</span><span class="k">${o.human ? (o.ai ? 'AI 代驾' : '真人') : 'AI'}</span></div>`).join('');
    $('ol-rrank').innerHTML = `<div class="pad"><div class="h">联机名次（${m.order.length} 车）</div>${rows}</div>`;
    $('ol-rrank').querySelectorAll('.r.h0, .r.h1').forEach((e) => this.nine(e, 'row_human_9s', e.classList.contains('h0') ? 0 : 1));
    $('ol-rrank').querySelectorAll('.dot').forEach((e) => this.spr(e, 'rank_human_dot', +e.dataset.s));
    const M = CFG.cards.meta, byId = Object.fromEntries((CFG.cards.cards || []).map((c) => [c.id, c]));
    const col = (b) => { const sets = (b.sets || []).map((s) => `${(M.brands[s.brand] || {}).name || s.brand} ${s.tier} 件`); const sk = (b.hand || []).length;
      return `<div class="col c${b.s}"><div class="who"><i data-s="${b.s}"></i>${esc(b.name)}</div>${(sets.length ? sets : ['无套装']).slice(0, 2).map((t) => `<div class="it">${t}</div>`).join('')}<div class="it">技能 ×${sk}${sk ? '（' + b.hand.map((id) => (byId[id] || {}).name || id).slice(0, 2).join('、') + '）' : ''}</div></div>`; };
    $('ol-rbuild').innerHTML = `<div class="pad"><div class="h">构筑对比</div>${(m.builds || []).map(col).join('')}</div>`;
    $('ol-rbuild').querySelectorAll('.who i').forEach((e) => this.spr(e, e.dataset.s === '0' ? 'swatch_human_p1' : 'swatch_human_p2'));
    const LT = { perfect: '完美起步', normal: '反应', bad: '起步失误', auto: '未按起步', jump: '抢跑' }, cl = m.claim || {};
    const lines = (m.launch || []).map((L) => { const nm = esc(names[L.s] || ''), how = L.result === 'normal' || L.result === 'perfect' ? `${LT[L.result]} ${L.r != null ? L.r.toFixed(3) + 's' : ''}` : LT[L.result] || '—';
      const pos = cl.first === L.s ? '抢到第 9 位' : cl.second === L.s ? (L.result === 'jump' ? '排在后面' : '第 10 位') : ''; return `${nm} ${how}${pos ? ' → ' + pos : ''}`; });
    const st = m.stats || [], v = (k) => st.map((x) => x[k] ?? 0).join(' / ');
    $('ol-rstart').innerHTML = `<div class="pad"><div class="h">起步与抢位</div>${lines.map((l) => `<div>${l}</div>`).join('')}<div>抽签 ${v('draws')} · 超时 ${v('timeouts')} · 进站 ${v('stops')}</div></div>`;
    this.renderResultBtns();
    if (win) this.G.sfx.play('win');
  }
  renderResultBtns() {
    const m = this.client && this.client.room, ag = $('ol-again');
    const opp = m && m.players.find((p) => p.s !== m.you), oppGone = !opp || !opp.online;
    ag.disabled = oppGone; this.btn(ag, 'btn_result_again', this.wantAgain ? 2 : 0, 2);
    if (this.view === 'result' && opp && opp.rematch && !this.wantAgain && !this._toldAgain) { this._toldAgain = true; this.toast(`${opp.name} 想再来一局`, 2200); }
    if (this.view === 'result' && oppGone && !this._toldGone) { this._toldGone = true; this.toast('对手已离开房间', 2200); }
    if (!this.wantAgain) this._toldAgain = this._toldAgain && opp && opp.rematch;
  }
}
