// v1.4 D18 / D19：房间客户端 + 联机比赛驱动（浏览器与 Node 共用；平台差异经 Platform 注入，不碰 DOM）
import { PV, encode, decode, cleanInput, cleanNick, normRoom, errText } from './protocol.js';
import { Lockstep } from './lockstep.js';
import { Race } from '../core/race.js';
import { trackById } from '../core/config.js';

export class NetClient {
  /**
   * @param o { url, bv, cfg(游戏配置), platform, makeTransport: () => Transport, name, cid, hooks: {onState, onRoom, onError, onStart, onGo, onEvents, onResult, onNet, onDesync} }
   */
  constructor(o) {
    this.o = o; this.P = o.platform; this.cfg = o.cfg; this.N = o.cfg.game.net; this.hooks = o.hooks || {};
    this.cid = o.cid; this.name = cleanNick(o.name, this.N.nickMaxChars ?? 8);
    this.t = null; this.st = 'idle'; this.room = null; this.roomCode = null; this.you = null;
    this.q = 0; this.race = null; this.ls = null; this.rtt = 0; this.pingT = null; this.want = false;
    this.reconnectUntil = 0; this.reconnectTimer = null; this.resynced = false; this.result = null; this.tGreen = null; this.lastErr = null;
    this.doneSent = false; this.welcome = null; this.syncing = false;
  }
  rttHi() { return this.rtts && this.rtts.length ? Math.max(...this.rtts) : this.rtt; } // 最近 8 次原始 RTT 的最大值（含重传尖峰），服务器用来给起步校验留余量
  emit(k, ...a) { const f = this.hooks[k]; if (f) try { f(...a); } catch (e) { console.error(e); } }
  setSt(st) { if (this.st !== st) { this.st = st; this.emit('onState', st); } }
  // ---------- 连接 ----------
  connect() {
    this.want = true;
    if (this.t && (this.t.state === 'open' || this.t.state === 'connecting')) return;
    const t = this.t = this.o.makeTransport();
    this.setSt(this.roomCode ? 'reconnecting' : 'connecting');
    t.onOpen(() => { if (t !== this.t) return; this.send({ t: 'hello', pv: PV, bv: this.o.bv, cid: this.cid, name: this.name, room: this.roomCode || undefined }); this.startPing(); });
    t.onMessage((d) => { if (t === this.t) this.onMsg(d); });
    t.onClose((code, reason) => { if (t !== this.t) return; this.onClosed(code, reason); });
    t.onError(() => {});
    t.connect(this.o.url);
  }
  send(m) { if (this.t && this.t.state === 'open') { this.t.send(encode(m)); return true; } return false; }
  startPing() {
    this.stopPing();
    const iv = (this.N.heartbeat.pingIntervalSec ?? 3) * 1000;
    const ping = () => { this.send({ t: 'ping', c: Math.round(this.P.now()), buf: this.ls ? this.ls.buf : (this.N.inputDelayTicks ?? 2), rtt: Math.round(this.rtt), rh: Math.round(this.rttHi()) }); this.pingT = this.P.setTimer(ping, iv); };
    ping();
  }
  stopPing() { if (this.pingT) this.P.clearTimer(this.pingT); this.pingT = null; }
  onClosed(code, reason) {
    this.stopPing();
    if (code === 4000) { this.want = false; this.setSt('version'); return; } // 版本不符：不重连
    if (!this.want) { this.setSt('idle'); return; }
    if (this.roomCode && (this.st === 'racing' || this.st === 'reconnecting' || this.st === 'lobby' || this.st === 'result' || this.st === 'loading' || this.st === 'countdown')) {
      if (!this.reconnectUntil) this.reconnectUntil = this.P.now() + (this.N.reconnectSec ?? 30) * 1000;
      this.setSt('reconnecting'); this.emit('onNet', { disconnected: true, left: Math.max(0, (this.reconnectUntil - this.P.now()) / 1000) });
      if (this.P.now() > this.reconnectUntil) { this.want = false; this.setSt('lost'); return; }
      this.reconnectTimer = this.P.setTimer(() => { this.t = null; this.connect(); }, 1000);
    } else this.setSt('idle');
  }
  reconnectNow() { if (this.reconnectTimer) this.P.clearTimer(this.reconnectTimer); if (this.t) { const t = this.t; this.t = null; try { t.close(); } catch (e) {} } this.connect(); }
  disconnect() { this.want = false; this.stopPing(); if (this.t) this.t.close(1000, 'bye'); this.t = null; this.setSt('idle'); }
  // ---------- 房间 ----------
  create() { this.send({ t: 'create' }); }
  join(code) { const c = normRoom(code); if (!c) { this.emit('onError', 'ROOM_NOT_FOUND', errText('ROOM_NOT_FOUND')); return false; } this.send({ t: 'join', room: c }); return true; }
  leave() { this.send({ t: 'leave' }); this.roomCode = null; this.room = null; this.race = null; this.ls = null; this.setSt('menu'); }
  ready(on, tire) { this.send({ t: 'ready', on, tire }); }
  start() { this.send({ t: 'start' }); }
  setTrack(id) { this.send({ t: 'track', id }); } // v2.0e：房主选赛道
  rematch(on = true) { this.send({ t: 'rematch', on }); }
  loaded() { this.send({ t: 'loaded' }); }
  toLobby() { this.send({ t: 'lobby' }); }
  // ---------- 消息 ----------
  onMsg(d) {
    const m = decode(d, 1 << 22); if (!m) return;
    const now = this.P.now();
    switch (m.t) {
      case 'welcome': this.welcome = m; this.reconnectUntil = 0; if (!this.roomCode) this.setSt('menu'); this.emit('onNet', { connected: true }); break;
      case 'pong': { const d = now - m.c; (this.rtts ||= []).push(d); if (this.rtts.length > 8) this.rtts.shift(); } this.rtt = this.rtt ? this.rtt * 0.7 + (now - m.c) * 0.3 : now - m.c; this.emit('onNet', { rtt: this.rtt }); break;
      case 'err': this.lastErr = m.c; this.emit('onError', m.c, m.m || errText(m.c)); if (m.c === 'VERSION_MISMATCH') { this.want = false; this.setSt('version'); } break;
      case 'room': {
        this.room = m; this.roomCode = m.room; this.you = m.you;
        if (m.st === 'lobby' && this.st !== 'lobby') { this.setSt('lobby'); this.race = null; this.ls = null; }
        if (m.st === 'result' && this.st === 'reconnecting') this.setSt('result');
        this.emit('onRoom', m); break;
      }
      case 'start': this.beginRace(m); break;
      case 'go': this.setSt('countdown'); this.goAt = now + m.in * 1000; this.emit('onGo', m.in); break;
      case 'f': this.onFrame(m, now); break;
      case 'sync': this.onSync(m, now); break;
      case 'desync': this.emit('onDesync', m.n); if (this.N.hashMismatchResync !== false && !this.resynced) { this.resynced = true; this.reconnectNow(); } break;
      case 'result': this.result = m; this.emit('onResult', m); break;
    }
  }
  makeRace(m) {
    if (m.track && m.track !== 'morningstar' && !trackById(this.cfg, m.track)) this.emit('onError', 'VERSION_MISMATCH', '缺少赛道数据，请刷新页面'); // 本地没有该赛道几何：不静默按晨星跑（否则必然失步）
    const race = new Race(this.cfg, { seed: m.seed, laps: m.laps, net: { ...this.N, slots: m.slots }, me: m.you, track: trackById(this.cfg, m.track) || undefined }); // v2.0e：赛道几何（cfg.trackDefs；缺省晨星）
    this.ls = new Lockstep(race, this.N, { onHash: (n, h) => this.send({ t: 'hash', n, h }), onEvents: (ev) => this.onRaceEvents(ev) });
    this.race = race; this.you = m.you; this._launchSent = false; this._tapFor = null; this.slots = m.slots; this.doneSent = false; this.result = null; this.tGreen = null; this.q = 0; this.ended = false;
    return race;
  }
  beginRace(m) {
    this.roomCode = m.room; this.resynced = false;
    this.makeRace(m); this.setSt('loading');
    this.emit('onStart', this.race, m);
  }
  onFrame(f, now) {
    if (!this.ls) return;
    if (f.e && f.e.some((e) => e.k === 'green')) this.greenArr = now; // 绿灯帧到达时刻（与本机看到绿灯之差 = 实际缓冲延迟，随起步输入上报）
    if (this.st === 'countdown' || this.st === 'loading') this.setSt('racing');
    this.ls.onFrame(f, now);
    if (f.x) { this.ended = true; this.ls.onFrames([], 1e9); } // 所有真人已完赛：后续帧全空，本地快进
  }
  onSync(m, now) {
    this.reconnectUntil = 0; this.roomCode = m.room;
    const keepQ = this.q;
    this.makeRace(m); this.q = keepQ; this.syncing = true;
    this.ls.onFrames(m.frames, m.now);
    if (m.end != null) { this.ended = true; this.ls.onFrames([], 1e9); }
    this.setSt(m.now < 0 ? 'countdown' : 'racing');
    if (m.now < 0) this.goAt = now + (m.goIn || 0) * 1000;
    this.emit('onStart', this.race, m, true);
  }
  // 联机推进（每个动画帧调用）：返回 {steps, waiting, catching}
  tick(dtMs) {
    if (!this.ls || !this.race) return { steps: 0 };
    const steps = this.ls.advance(dtMs);
    const lag = this.ls.lagSteps();
    if (this.syncing && lag <= this.ls.spt * (this.ls.buf + 2)) { this.syncing = false; this.send({ t: 'caught' }); this.emit('onNet', { caught: true }); }
    if (this.race.phase === 'done' && !this.doneSent) { this.doneSent = true; this.send({ t: 'done', n: Math.floor(this.race.stepN / 3), h: this.race.stateHash(), order: this.race.order.map((c) => c.idx) }); }
    return { steps, waiting: this.ls.stallMs > 400 && this.race.phase !== 'done' && !this.ended, catching: this.ls.catching || this.syncing, lag };
  }
  onRaceEvents(ev) {
    for (const e of ev) if (e.type === 'go' && !this.syncing && !this.ls.catching) this.tGreen = this.P.now(); // 本机"看到绿灯"那一帧（渲染在本帧之后立即发生）
    this.emit('onEvents', ev);
  }
  // 本机输入（UI 动作 → 协议输入）。起步 r / 时机条 g / 选卡 o / 技能 c 由客户端本机测量与补全（§16.3.5）
  input(ui) {
    const r = this.race; if (!r || !this.ls || this.st !== 'racing') return false;
    const S = r.me; if (S.ctl !== 'human') return false;
    let a = null;
    switch (ui.type) {
      case 'launch': {
        if (S.launch.closed || this._launchSent) return false;
        const green = r.phase !== 'lights';
        a = green && this.tGreen != null ? { k: 'launch', r: Math.max(0, Math.round(this.P.now() - this.tGreen)), j: 0 } : { k: 'launch', r: 0, j: 1 };
        if (green && this.tGreen != null && this.greenArr != null) a.b = Math.max(0, Math.round(this.tGreen - this.greenArr));
        this._launchSent = true;
        break;
      }
      case 'draw': a = { k: 'draw' }; break;
      case 'pick': if (!S.draw.offer) return false; a = { k: 'pick', i: ui.i, o: S.draw.offer.o }; break;
      case 'skip': if (!S.draw.offer) return false; a = { k: 'skip', o: S.draw.offer.o }; break;
      case 'skill': { const c = S.build.hand[ui.i]; if (!c) return false; a = { k: 'skill', i: ui.i, c: c.id }; break; }
      case 'pit': a = { k: 'pit' }; break;
      case 'tire': a = { k: 'tire', c: ui.c }; break;
      case 'pitTap': { const G = S.pitGame; if (!G || !G.sweeping || this._tapFor === G) return false; this._tapFor = G; a = { k: 'pitTap', g: Math.min(1000, Math.round(G.t * 1000)) }; break; }
      default: return false;
    }
    a = cleanInput(a); if (!a) return false;
    return this.send({ t: 'in', q: ++this.q, a });
  }
}
