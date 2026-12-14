// 联机测试机器人（Node）：真 WebSocket 连接 + 与浏览器同一份 NetClient / Lockstep / Race；决策复用 AutoPlayer（输入经网络发出）
import fs from 'fs';
import { NetClient } from '../../js/net/client.js';
import { WebSocketTransport } from '../../js/net/transport.js';
import { AutoPlayer } from '../../js/core/autoplayer.js';
import { applyBalance } from '../../js/core/balance.js';
import { prepareConfig, prepareTrackDef } from '../../js/core/config.js';
import { bvNow } from '../gen_bv.mjs';
const rd = (n) => JSON.parse(fs.readFileSync(new URL(`../../config/${n}.json`, import.meta.url)));
export function loadCfg() { const cfg = { game: rd('game'), cards: rd('cards'), sets: rd('sets'), track: rd('track'), impl: rd('impl'), trackBaked: rd('track.baked') }; applyBalance(cfg, rd('balance')); prepareConfig(cfg); const M = rd('meta'); cfg.trackDefs = {}; for (const id of Object.keys((M.tracks && M.tracks.defs) || {})) { let bk = null; try { bk = rd('tracks/' + id + '.baked'); } catch (e) {} cfg.trackDefs[id] = prepareTrackDef(rd('tracks/' + id), bk); } return cfg; }
export const nodePlatform = () => {
  const mem = {};
  return { storage: { get: (k) => mem[k] ?? null, set: (k, v) => { mem[k] = v; } }, now: () => performance.now(), setTimer: (f, ms) => setTimeout(f, ms), clearTimer: (h) => clearTimeout(h), clipboard: async () => true, shareRoom: async () => true, launchQuery: () => ({}) };
};
export class Bot {
  constructor({ url, name, cid, cfg, bv, launch = 'normal', pitGame = 'hit', play = true, log = false }) {
    this.cfg = cfg || loadCfg(); this.name = name; this.events = []; this.hashes = new Map(); this.errors = []; this.rooms = []; this.results = null; this.desync = []; this.netEv = [];
    this.launchMode = launch; this.pitGameMode = pitGame; this.play = play; this.log = log;
    const hooks = {
      onError: (c, m) => { this.errors.push(c); if (log) console.log(name, 'ERR', c, m); },
      onRoom: (m) => { this.rooms.push(m); this.room = m; },
      onStart: (race, m, resync) => { this.ap = this.play ? this.makeAP(race) : null; if (!resync) this.c.loaded(); else this.resyncs = (this.resyncs || 0) + 1; },
      onResult: (m) => { this.results = m; },
      onDesync: (n) => this.desync.push(n),
      onEvents: (ev) => { for (const e of ev) if (['claim', 'drop', 'rejoin', 'launch', 'finish'].includes(e.type)) this.events.push(e); },
      onNet: (o) => this.netEv.push(o),
    };
    this.c = new NetClient({ url, bv: bv || bvNow(), cfg: this.cfg, platform: nodePlatform(), makeTransport: () => new WebSocketTransport(), name, cid: cid || name + '-' + Math.random().toString(36).slice(2, 8), hooks });
    const send = this.c.send.bind(this.c);
    this.c.send = (m) => { if (m.t === 'hash') this.hashes.set(m.n, m.h); return send(m); };
    this.timer = null; this.last = performance.now();
  }
  makeAP(race) {
    // 起步：normal = 0.45 s（AutoPlayer 默认），perfect = 0.2 s，bad = 0.9 s，jump = 绿灯前
    const ap = new AutoPlayer(race, { slot: race.meS, launch: this.launchMode === 'jump' ? 'react' : this.launchMode, pitGame: this.pitGameMode });
    const lastSent = {};
    ap.send = (a) => {
      const now = performance.now();
      if (lastSent[a.type] && now - lastSent[a.type] < 400) return; // 等帧回来（RTT + 缓冲）前不重复发同类输入
      lastSent[a.type] = now; this.c.input(a);
    };
    if (this.launchMode === 'jump') { const t0 = ap.launchTick.bind(ap); ap.launchTick = () => { const r = ap.r; if (r.phase === 'lights' && r.redLit >= 4 && !r.me.launch.closed) ap.send({ type: 'launch' }); }; }
    // 真人按「绿灯出现在屏幕上之后过了多久」（墙钟）反应；AutoPlayer 默认按模拟时间计，网络抖动 / 重传让模拟停顿时墙钟反应会被拉长（机器人伪影，不是产品问题）
    if (this.launchMode !== 'jump' && this.launchMode !== 'none') ap.launchTick = () => { const L = ap.S.launch; if (L.closed || this.c.tGreen == null) return; if (performance.now() - this.c.tGreen >= ap.launchReact * 1000) ap.send({ type: 'launch' }); };
    return ap;
  }
  start() { this.c.connect(); this.timer = setInterval(() => this.frame(), 16); return this; }
  frame() {
    const now = performance.now(), dt = now - this.last; this.last = now;
    const st = this.c.tick(dt);
    if (this.ap && this.c.race && this.c.st === 'racing' && st.steps > 0 && !st.catching) this.ap.tick();
  }
  stop() { clearInterval(this.timer); this.c.disconnect(); }
  dropNetwork() { const t = this.c.t; this.c.want = false; clearInterval(this.timer); this.c.stopPing(); t && t.close(4100, 'test drop'); }
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(fn, ms, label) { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timeout: ' + label); await sleep(50); } }
