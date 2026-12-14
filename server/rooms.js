// D22 房间与帧同步核心（不依赖 ws：连接对象只需 send(obj) / close(code, reason) / ip）。§16.1 / §16.3 / §16.6 / §16.7 / §16.8
import crypto from 'crypto';
import { PV, ERR, normRoom, cleanNick, cleanInput, decode, ROOM_ALPHABET } from '../js/net/protocol.js';
import { Bucket, PerMinute } from './limits.js';
import { Referee } from './referee.js';
import { trackIds } from '../js/core/config.js';

const TICK_MS = (net) => 1000 / (net.tickHz || 20);

export class Hub {
  constructor({ cfg, bv, log, now = () => Date.now(), randInt = crypto.randomInt, laps = null, onRaceEnd = null }) {
    this.lapsOverride = laps; this.onRaceEnd = onRaceEnd;
    this.cfg = cfg; this.net = cfg.game.net; this.bv = bv; this.log = log; this.now = now; this.randInt = randInt;
    this.L = this.net.limits || {};
    this.rooms = new Map(); this.conns = new Set(); this.ipConns = new Map();
    this.createPM = new PerMinute(); this.joinFailPM = new PerMinute();
    this.sidN = 0;
  }
  // ---------- 连接 ----------
  accept(conn) {
    const n = (this.ipConns.get(conn.ip) || 0) + 1;
    if (n > (this.L.connPerIp ?? 8)) { conn.send({ t: 'err', c: 'RATE_LIMITED', m: ERR.RATE_LIMITED }); conn.close(4029, 'too many connections'); return false; }
    this.ipConns.set(conn.ip, n);
    const now = this.now();
    Object.assign(conn, { sid: (++this.sidN).toString(36) + crypto.randomBytes(3).toString('hex'), hello: false, room: null, player: null, lastMsg: now, drops: 0,
      bucket: new Bucket(this.L.msgPerSecSustained ?? 30, this.L.msgBurst ?? 60, now), inBucket: new Bucket(this.L.inputsPerSec ?? 20, this.L.inputsPerSec ?? 20, now) });
    this.conns.add(conn);
    this.log.info('conn', { sid: conn.sid, ip: conn.ip });
    return true;
  }
  closed(conn, why = 'close') {
    if (!this.conns.has(conn)) return;
    this.conns.delete(conn);
    const n = (this.ipConns.get(conn.ip) || 1) - 1; if (n > 0) this.ipConns.set(conn.ip, n); else this.ipConns.delete(conn.ip);
    this.log.info('disconn', { sid: conn.sid, why, room: conn.room ? conn.room.code : null });
    if (conn.room && conn.player && conn.player.conn === conn) conn.room.offline(conn.player, why);
  }
  err(conn, c, extra = {}) { conn.send({ t: 'err', c, m: ERR[c] || c, ...extra }); }
  message(conn, data) {
    const now = this.now(), max = this.L.maxMsgBytes ?? 2048;
    const len = typeof data === 'string' ? data.length : data.byteLength;
    if (len > max) { this.err(conn, 'BAD_REQUEST'); conn.close(4009, 'too big'); return; }
    if (!conn.bucket.take(now)) { if (++conn.drops > 100) conn.close(4029, 'rate'); this.log.info('rate', { sid: conn.sid }); return; }
    const m = decode(data, max);
    if (!m) { this.err(conn, 'BAD_REQUEST'); return; }
    conn.lastMsg = now;
    if (conn.player) conn.player.lastMsg = now;
    if (!conn.hello && m.t !== 'hello' && m.t !== 'ping') { this.err(conn, 'BAD_REQUEST'); return; }
    switch (m.t) {
      case 'hello': return this.onHello(conn, m);
      case 'ping': conn.send({ t: 'pong', c: m.c, s: now }); if (conn.player && conn.player.conn === conn) { if (Number.isFinite(m.buf)) conn.player.buf = Math.max(0, Math.min(16, m.buf | 0)); if (Number.isFinite(m.rtt)) conn.player.rtt = Math.max(0, Math.min(3000, m.rtt)); if (Number.isFinite(m.rh)) conn.player.rttHi = Math.max(0, Math.min(1500, m.rh)); } return;
      case 'create': return this.onCreate(conn);
      case 'join': return this.onJoin(conn, m);
    }
    const room = conn.room, p = conn.player;
    if (!room || !p || p.conn !== conn) { this.err(conn, 'BAD_REQUEST'); return; }
    switch (m.t) {
      case 'leave': return room.leave(p);
      case 'ready': return room.setReady(p, m);
      case 'track': return room.setTrack(p, m);
      case 'start': return room.hostStart(p);
      case 'loaded': return room.loaded(p);
      case 'in': if (!conn.inBucket.take(now)) { if (++conn.drops > 100) conn.close(4029, 'rate'); return; } return room.input(p, m);
      case 'hash': return room.hash(p, m);
      case 'done': return room.done(p, m);
      case 'caught': return room.caught(p);
      case 'rematch': return room.rematch(p, m);
      case 'lobby': if (room.st === 'result') room.backToLobby('result'); return; // 结算页「返回大厅」：双方一起回大厅
      default: this.err(conn, 'BAD_REQUEST');
    }
  }
  onHello(conn, m) {
    if (m.pv !== PV || m.bv !== this.bv) { this.err(conn, 'VERSION_MISMATCH', { sv: this.bv }); conn.close(4000, 'version'); this.log.info('version', { sid: conn.sid, pv: m.pv, bv: m.bv }); return; }
    conn.hello = true; conn.cid = String(m.cid || '').slice(0, 40) || conn.sid; conn.name = cleanNick(m.name, this.net.nickMaxChars ?? 8);
    const N = this.net;
    conn.send({ t: 'welcome', sid: conn.sid, pv: PV, tickHz: N.tickHz, cfg: { inputDelayTicks: N.inputDelayTicks, bufferMaxTicks: N.bufferMaxTicks, hashEveryTicks: N.hashEveryTicks, stepsPerTick: N.stepsPerTick, reconnectSec: N.reconnectSec, pingIntervalSec: N.heartbeat.pingIntervalSec } });
    // 重连（§16.6.2）：同一 cid 在 reconnectSec 内回到原房间
    const code = normRoom(m.room);
    if (code && this.rooms.has(code)) { const room = this.rooms.get(code); const p = room.players.find((x) => x.cid === conn.cid); if (p) room.reattach(p, conn); }
  }
  genCode() {
    for (let k = 0; k < 50; k++) { let c = ''; for (let i = 0; i < (this.net.roomCodeLen || 4); i++) c += ROOM_ALPHABET[this.randInt(ROOM_ALPHABET.length)]; if (!this.rooms.has(c)) return c; }
    return null;
  }
  onCreate(conn) {
    const now = this.now();
    if (conn.room) conn.room.leave(conn.player);
    if (this.rooms.size >= (this.L.maxRooms ?? 200)) return this.err(conn, 'SERVER_FULL');
    if (!this.createPM.hit(conn.ip, this.L.roomCreatePerIpPerMin ?? 5, now)) return this.err(conn, 'RATE_LIMITED');
    const code = this.genCode(); if (!code) return this.err(conn, 'SERVER_FULL');
    const room = new Room(this, code); this.rooms.set(code, room);
    this.log.info('room', { room: code, by: conn.sid });
    room.add(conn);
  }
  onJoin(conn, m) {
    const now = this.now(), code = normRoom(m.room);
    const fail = (c) => { if (!this.joinFailPM.hit(conn.ip, this.L.joinFailPerIpPerMin ?? 20, now)) return this.err(conn, 'RATE_LIMITED'); this.err(conn, c); };
    if (!code || !this.rooms.has(code)) return fail('ROOM_NOT_FOUND');
    const room = this.rooms.get(code);
    const mine = room.players.find((x) => x.cid === conn.cid);
    if (mine) return room.reattach(mine, conn);
    if (room.st !== 'lobby') return this.err(conn, 'RACE_STARTED');
    if (room.players.length >= (this.net.maxPlayers ?? 2)) return this.err(conn, 'ROOM_FULL');
    if (conn.room) conn.room.leave(conn.player);
    room.add(conn);
  }
  // ---------- 节拍（20 Hz，由 index.js 的漂移校正定时器驱动）----------
  tick() {
    const now = this.now(), N = this.net, to = (N.heartbeat.timeoutSec ?? 9) * 1000;
    for (const c of this.conns) if (now - c.lastMsg > to) { c.close(4008, 'timeout'); this.closed(c, 'timeout'); }
    for (const room of this.rooms.values()) room.tick(now);
  }
  destroy(room, why) { if (this.rooms.get(room.code) === room) { this.rooms.delete(room.code); this.log.info('roomEnd', { room: room.code, why }); } for (const p of room.players) if (p.conn) { p.conn.room = null; p.conn.player = null; } }
}

export class Room {
  constructor(hub, code) {
    this.hub = hub; this.code = code; this.N = hub.net;
    this.players = []; this.st = 'lobby'; this.host = null; this.lastActive = hub.now(); this.swap = false; this.race = null; this.trackId = 'morningstar';
  }
  get now() { return this.hub.now(); }
  slotOf(p) { return this.race && p.s != null ? p.s : this.players.indexOf(p); }
  add(conn) {
    const p = { cid: conn.cid, name: conn.name, conn, online: true, ready: false, tire: 'M', s: null, buf: this.N.inputDelayTicks ?? 2, rtt: 0, lastQ: 0, lastMsg: this.now };
    this.players.push(p); conn.room = this; conn.player = p;
    if (!this.host) this.host = p;
    if (p === this.host) p.ready = true;
    this.touch(); this.snapshot();
  }
  touch() { this.lastActive = this.now; }
  snapshot() {
    for (const p of this.players) if (p.conn && p.online) p.conn.send({
      t: 'room', room: this.code, st: this.st, host: this.slotOf(this.host), you: this.slotOf(p), track: this.trackId,
      players: this.players.map((q) => ({ s: this.slotOf(q), name: q.name, ready: q === this.host ? true : q.ready, tire: q.tire, online: q.online, rematch: !!q.rematch, rtt: Math.round(q.rtt || 0) })),
    });
  }
  pickHost() {
    if (this.host && this.host.online && this.players.includes(this.host)) return;
    const h = this.players.find((q) => q.online) || null;
    if (h !== this.host) { this.host = h; if (h) this.hub.log.info('host', { room: this.code, name: h.name }); }
  }
  leave(p) {
    if (!p || !this.players.includes(p)) return;
    if (this.race && this.st !== 'result' && this.st !== 'lobby') { p.left = true; this.offline(p, 'leave'); if (p.conn) { p.conn.room = null; p.conn.player = null; } p.conn = null; return; }
    this.players = this.players.filter((q) => q !== p);
    if (p.conn) { p.conn.room = null; p.conn.player = null; }
    if (!this.players.length) return this.hub.destroy(this, 'empty');
    this.pickHost();
    if (this.st === 'result') this.st = 'lobby';
    for (const q of this.players) if (q !== this.host) q.ready = false;
    this.touch(); this.snapshot();
  }
  setReady(p, m) {
    if (this.st !== 'lobby') return;
    if (['S', 'M', 'H'].includes(m.tire)) p.tire = m.tire;
    if (p !== this.host) p.ready = !!m.on;
    this.touch(); this.snapshot();
  }
  // v2.0e（D45）：房主在大厅选赛道（几何；标准车、不套数值修正）；非法 id 忽略；改赛道后对手需重新准备
  setTrack(p, m) {
    if (this.st !== 'lobby' || p !== this.host) return;
    const id = typeof m.id === 'string' ? m.id : ''; if (!trackIds(this.hub.cfg).includes(id) || id === this.trackId) return;
    this.trackId = id; for (const q of this.players) if (q !== this.host) q.ready = false;
    this.touch(); this.snapshot();
  }
  hostStart(p) {
    if (this.st !== 'lobby') return;
    if (p !== this.host) return this.hub.err(p.conn, 'NOT_HOST');
    const on = this.players.filter((q) => q.online);
    if (on.length < (this.N.minPlayersToStart ?? 2) || this.players.some((q) => q !== this.host && !q.ready)) return this.hub.err(p.conn, 'NOT_READY');
    this.beginLoading();
  }
  beginLoading() {
    const N = this.N, now = this.now;
    // 房主在左（+1）、加入者在右（−1）；再来一局左右互换（swapSidesOnRematch）
    this.players.sort((a, b) => (a === this.host ? -1 : b === this.host ? 1 : 0));
    this.players.forEach((q, i) => { q.s = i; q.loaded = false; q.rematch = false; q.dropped = false; q.permanent = false; q.lastQ = 0; q.launchDone = false; q.done = null; q.catching = false; });
    const seed = this.hub.randInt(2 ** 31 - 1) + 1;
    const slots = this.players.map((q, i) => ({ s: i, name: q.name, tire: q.tire, side: (i === 0) !== this.swap ? 1 : -1 }));
    const lights = this.hub.cfg.game.launch, tms = TICK_MS(N);
    const allRedTick = Math.round(((lights.redLights - 1) * lights.lightIntervalSec * 1000) / tms);
    const [g0, g1] = lights.greenDelayRangeSec;
    const greenTick = allRedTick + this.hub.randInt(Math.round((g0 * 1000) / tms), Math.round((g1 * 1000) / tms) + 1); // tick 38–54，crypto 随机，不提前下发
    const laps = this.hub.lapsOverride || this.hub.cfg.game.race.laps; // 测试可用 AR_LAPS 缩短
    this.race = { seed, slots, laps, greenTick, tickN: -1, goAt: null, frames: [], pendingI: [], pendingE: [], greenSentAt: null, startAt: now, loadDeadline: now + (N.loadAckSec ?? 10) * 1000,
      referee: this.N.serverReferee !== false ? new Referee(this.hub.cfg, N, seed, slots, laps, this.trackId) : null, track: this.trackId, ended: false, endAt: null, result: null, hashes: new Map(), desync: 0, endTick: null };
    this.st = 'loading'; this.touch();
    this.hub.log.info('start', { room: this.code, seed, bv: this.hub.bv, track: this.trackId, greenTick, players: slots.map((x) => x.name) });
    for (const q of this.players) if (q.conn && q.online) q.conn.send({ t: 'start', room: this.code, seed, cfg: this.hub.bv, slots, laps, track: this.trackId, you: q.s });
    this.snapshot();
  }
  broadcast(m) { for (const p of this.players) if (p.conn && p.online) p.conn.send(m); }
  loaded(p) {
    if (this.st !== 'loading') return;
    p.loaded = true;
    if (this.players.every((q) => q.loaded || !q.online)) {
      const N = this.N; this.st = 'racing';
      this.race.goAt = this.now + (N.startCountdownSec ?? 3) * 1000;
      this.broadcast({ t: 'go', in: N.startCountdownSec ?? 3 });
      this.snapshot();
    }
  }
  offline(p, why) {
    if (!p.online) return;
    p.online = false; p.offAt = this.now; p.conn = null;
    if (this.st === 'loading') { // 载入阶段有人掉线 → 回大厅（§16.2.6）
      this.backToLobby('loadDrop'); return;
    }
    if (this.st === 'racing' && this.race) {
      if (!p.dropped) { p.dropped = true; this.race.pendingE.push({ k: 'drop', s: p.s }); this.hub.log.info('drop', { room: this.code, s: p.s, why }); }
    }
    this.pickHost(); this.snapshot();
  }
  reattach(p, conn) {
    if (p.conn && p.conn !== conn) { try { p.conn.room = null; p.conn.player = null; p.conn.close(4001, 'replaced'); } catch (e) {} }
    if (p.permanent || p.left) { this.hub.err(conn, 'RACE_STARTED'); return; }
    p.conn = conn; p.online = true; conn.room = this; conn.player = p; p.lastMsg = this.now;
    this.pickHost();
    if (this.st === 'racing' && this.race) {
      const R = this.race;
      conn.send({ t: 'sync', room: this.code, seed: R.seed, cfg: this.hub.bv, slots: R.slots, laps: R.laps, track: R.track, you: p.s, frames: R.frames, now: R.tickN, end: R.endTick, goIn: R.tickN < 0 ? Math.max(0, (R.goAt - this.now) / 1000) : 0 });
      p.catching = true;
      this.hub.log.info('reconnect', { room: this.code, s: p.s, tick: R.tickN });
    }
    this.snapshot();
  }
  caught(p) {
    if (this.st !== 'racing' || !p.catching) return;
    p.catching = false;
    if (p.dropped && !p.permanent) { p.dropped = false; this.race.pendingE.push({ k: 'rejoin', s: p.s }); this.hub.log.info('rejoin', { room: this.code, s: p.s }); }
  }
  // 比赛输入（§16.3.3 / §16.3.5）
  input(p, m) {
    const R = this.race;
    if (this.st !== 'racing' || !R || R.tickN < 0 || p.dropped || R.ended) return;
    if (!Number.isInteger(m.q) || m.q <= p.lastQ) return; // 去重 / 乱序
    const a = cleanInput(m.a); if (!a) return;
    p.lastQ = m.q;
    if (a.k === 'launch') {
      if (p.launchDone) return; p.launchDone = true;
      const N = this.N, NL = N.launch || {}, tms = TICK_MS(N), now = this.now;
      const tol = NL.validateTolMs ?? 120, rmin = NL.reactMinMs ?? 100, rtt = p.rtt || 0, bufMs = a.b != null ? a.b : (p.buf ?? 2) * tms; // 优先用客户端实测的缓冲延迟（自适应缓冲会变），否则按心跳上报的缓冲 tick 估
      delete a.b;
      const Tg = R.greenSentAt, Tsched = R.goAt + R.greenTick * tms;
      if (Tg == null) a.j = 1; // 绿灯帧还没发出：必然是抢跑
      else {
        // 反应时间以客户端本地「看到绿灯 → 按下」的计时 r 为准（不受上行重传 / 抖动影响）；服务器只做合理性下限校验：
        // 按键到达时刻 − 绿灯帧发出时刻 − 往返（取最近原始 RTT 最大值，含重传尖峰）− 缓冲，再留 tol 余量，r 不可能比它更小（防外挂把 r 报得过小）。
        // 不再把 r 向上拉到估计值附近：重传 / 抖动只会让估计偏大，向上拉会把诚实玩家的完美起步错判成普通。
        const rttHi = Math.max(rtt, p.rttHi || 0), est = now - Tg - rtt - bufMs, estLo = now - Tg - rttHi - bufMs;
        if (a.j === 1 && estLo > tol) { a.j = 0; a.r = Math.round(estLo); } // 估计按键发生在绿灯之后（已按最宽松的网络延迟估）→ 按普通按键
        if (process.env.AR_DEBUG_LAUNCH) console.error('[launch]', JSON.stringify({ s: p.s, r: a.r, b: bufMs, rtt, rttHi, est: Math.round(est), estLo: Math.round(estLo), now: now - Tg }));
        if (a.j === 0) a.r = Math.max(rmin, Math.round(Math.max(a.r, estLo - tol)));
      }
      if (a.j === 1) delete a.r;
      a.rt = Math.round(now - (Tg ?? Tsched) - rtt / 2);
    }
    R.pendingI.push([p.s, m.q, a]);
  }
  hash(p, m) {
    const R = this.race; if (!R || !Number.isInteger(m.n) || typeof m.h !== 'string') return;
    const ref = R.referee ? R.referee.hashes.get(m.n) : null;
    let rec = R.hashes.get(m.n); if (!rec) { rec = {}; R.hashes.set(m.n, rec); if (R.hashes.size > 30) R.hashes.delete(R.hashes.keys().next().value); }
    rec[p.s] = m.h;
    const other = this.players.find((q) => q !== p && q.s != null && rec[q.s] != null);
    const bad = ref ? ref !== m.h : other ? rec[other.s] !== m.h : false;
    if (bad) {
      R.desync++;
      this.hub.log.desync({ room: this.code, n: m.n, s: p.s, h: m.h, ref, peers: rec, bv: this.hub.bv, seed: R.seed, recent: R.frames.filter((f) => f.n > m.n - 100 && f.n <= m.n) });
      p.conn && p.conn.send({ t: 'desync', n: m.n });
    }
  }
  done(p, m) {
    const R = this.race; if (!R) return;
    p.done = { n: m.n, h: m.h, order: Array.isArray(m.order) ? m.order.slice(0, 10) : null };
    if (R.result && R.finalHash && m.h !== R.finalHash) this.hub.log.desync({ room: this.code, n: m.n, s: p.s, final: true, h: m.h, ref: R.finalHash });
    if (R.result) p.conn && p.conn.send(R.result);
  }
  rematch(p, m) {
    if (this.st !== 'result') return;
    p.rematch = m.on !== false;
    const on = this.players.filter((q) => q.online);
    if (on.length >= (this.N.minPlayersToStart ?? 2) && on.every((q) => q.rematch) && this.players.every((q) => q.online)) { this.swap = this.N.swapSidesOnRematch !== false ? !this.swap : this.swap; this.beginLoading(); return; }
    this.touch(); this.snapshot();
  }
  backToLobby(why) {
    this.hub.log.info('lobby', { room: this.code, why });
    this.st = 'lobby'; this.race = null;
    this.players = this.players.filter((q) => q.online);
    for (const q of this.players) { q.s = null; q.ready = false; q.rematch = false; }
    if (!this.players.length) return this.hub.destroy(this, why);
    this.pickHost(); this.touch(); this.snapshot();
  }
  // 结算（§16.7）：以 referee 为准
  buildResult() {
    const R = this.race, race = R.referee.race, res = race.results;
    const winT = race.order[0].finishT;
    const order = race.order.map((c, i) => ({ name: c.name, slot: c.isPlayer ? c.slot : null, human: !!c.isPlayer, pos: i + 1, time: c.finishT, gap: c.finishT != null && winT != null ? +(c.finishT - winT).toFixed(3) : null, best: c.bestLap, stops: c.stops, tires: c.tiresUsed.join('→'), ai: c.isPlayer ? race.slots[c.slot].ctl === 'ai' || !!this.players[c.slot]?.permanent : false, type: c.type }));
    const hs = race.slots.map((S) => S.car);
    let h2h = null;
    if (hs.length === 2) { const [a, b] = hs; const w = a.pos < b.pos ? a : b, l = w === a ? b : a; h2h = { winner: w.slot, gapSec: w.finishT != null && l.finishT != null ? +(l.finishT - w.finishT).toFixed(3) : null }; }
    return { t: 'result', room: this.code, seed: R.seed, order, h2h, hash: race.stateHash(),
      builds: race.slots.map((S) => ({ s: S.s, name: S.name, slots: S.build.snapshot().slots, sets: S.build.snapshot().sets, hand: S.build.hand.map((c) => c.id) })),
      launch: race.slots.map((S) => ({ s: S.s, result: S.launch.result, r: S.launch.reaction != null ? +S.launch.reaction.toFixed(3) : null, d: S.launch.dFinal ?? S.launch.d })),
      claim: race.grid.claim, stats: res.map((x) => ({ s: x.slot, draws: x.draws, timeouts: x.timeouts, stops: x.stops, passes: x.passes, pos: x.pos, left: !!this.players[x.slot]?.permanent })) };
  }
  finishRace() {
    const R = this.race;
    R.result = this.buildResult(); R.finalHash = R.result.hash;
    this.st = 'result'; this.touch();
    this.hub.log.info('end', { room: this.code, seed: R.seed, bv: this.hub.bv, order: R.result.order.map((o) => o.name), desync: R.desync, hash: R.finalHash });
    this.broadcast(R.result);
    if (this.hub.onRaceEnd) try { this.hub.onRaceEnd(this, this.netlog()); } catch (e) {}
    for (const q of this.players) if (!q.online && !q.permanent) q.permanent = true;
    this.snapshot();
  }
  // netlog（§16.4.4）
  netlog() { const R = this.race; return R && { pv: PV, bv: this.hub.bv, seed: R.seed, roster: R.slots, laps: R.laps, track: R.track || 'morningstar', frames: R.frames, hashes: R.referee ? R.referee.all.map(([n, h]) => ({ n, h })) : [], result: R.result ? { order: R.result.order.map((o) => o.name), hash: R.result.hash } : null }; }
  tick(now) {
    const N = this.N, tms = TICK_MS(N), R = this.race;
    // 回收（§16.1.5）
    if ((this.st === 'lobby' || this.st === 'result') && now - this.lastActive > (N.roomIdleSec ?? 600) * 1000) return this.hub.destroy(this, 'idle');
    if (this.st === 'lobby') { // 大厅宽限 10 s 后移除离线成员
      const gone = this.players.filter((q) => !q.online && now - q.offAt > (N.lobbyGraceSec ?? 10) * 1000);
      if (gone.length) { for (const q of gone) this.players = this.players.filter((x) => x !== q); if (!this.players.length) return this.hub.destroy(this, 'empty'); this.pickHost(); for (const q of this.players) if (q !== this.host) q.ready = false; this.snapshot(); }
    }
    if (this.st === 'loading' && now > R.loadDeadline) { // 10 s 内没回 loaded → 踢出
      for (const q of this.players.filter((x) => !x.loaded)) { q.conn && this.hub.err(q.conn, 'KICKED'); q.online = false; q.offAt = 0; if (q.conn) { q.conn.room = null; q.conn.player = null; q.conn = null; } }
      return this.backToLobby('loadTimeout');
    }
    if (this.st !== 'racing' || !R || R.goAt == null) return;
    // 掉线超过 reconnectSec → 永久 AI；全部真人掉线超过 30 s → 销毁
    for (const q of this.players) if (!q.online && !q.permanent && now - q.offAt > (N.reconnectSec ?? 30) * 1000) { q.permanent = true; this.hub.log.info('permanent', { room: this.code, s: q.s }); }
    if (this.players.every((q) => !q.online) && this.players.every((q) => now - q.offAt > (N.reconnectSec ?? 30) * 1000)) return this.hub.destroy(this, 'allLeft');
    // 发帧：漂移校正——按 goAt + n×50 ms 应到的帧号补齐
    let guard = 0;
    while (!R.ended && now >= R.goAt + (R.tickN + 1) * tms && guard++ < 40) this.emitFrame(now);
    if (R.ended && !R.result) this.finishRace();
  }
  emitFrame(now) {
    const R = this.race, n = ++R.tickN;
    const f = { t: 'f', n };
    if (R.pendingI.length) { f.i = R.pendingI; R.pendingI = []; }
    const e = R.pendingE; R.pendingE = [];
    if (n === R.greenTick) { e.push({ k: 'green' }); R.greenSentAt = now; }
    if (e.length) f.e = e;
    if (f.i || f.e) R.frames.push({ n, i: f.i, e: f.e });
    let done = false;
    if (R.referee) {
      done = R.referee.frame(f);
      // 所有真人都已完赛（此后输入不再影响结果）→ 发结束帧，客户端本地快进（§16.5 冲突项 9）
      const race = R.referee.race;
      if (!done && race.slots.every((S) => S.car.finished)) { while (race.phase !== 'done') { race.step(); race.events.length = 0; } done = true; }
    }
    if (done) { f.x = 1; R.ended = true; R.endTick = n; }
    this.broadcast(f);
  }
}
