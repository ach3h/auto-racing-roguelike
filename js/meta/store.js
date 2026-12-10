// v2.0 存档适配层 MetaStore（meta_spec §13.2 / §13.3 / D30；docs/server_plan.md）
// backend = "local"（demo：platform.storage → localStorage / wx.setStorageSync）| "server"（预留：REST，静默游客账号，服务器权威）
// 业务代码只调 load() / save(s) / call(op, body)；切服务器时不改 MetaCore / UI。
export class LocalStore {
  constructor(platform, key) { this.p = platform; this.key = key; this.kind = 'local'; }
  async load() { const raw = this.p.storage.get(this.key); if (!raw) return null; try { return JSON.parse(raw); } catch (e) { return null; } }
  async save(s) { this.p.storage.set(this.key, JSON.stringify(s)); return true; }
  async serverTime() { return null; } // 本地版无服务器时间：用设备时间（防回拨标记见 MetaCore.now）
  async call() { return null; } // 本地版：操作直接在 MetaCore 内完成
}
// 服务端接口桩（§13.3 + server_plan：/autorace/api/，游客 ID + 密钥 Bearer）。demo 不启用，调用即报错，保证不会误连。
export const API = {
  state: ['GET', '/api/meta/state'], daily: ['GET', '/api/daily'], dailyStart: ['POST', '/api/daily/start'], dailySubmit: ['POST', '/api/daily/submit'],
  levelup: ['POST', '/api/driver/levelup'], train: ['POST', '/api/driver/train'], breakthrough: ['POST', '/api/driver/breakthrough'], equip: ['POST', '/api/driver/equip'],
  skillBuy: ['POST', '/api/skill/buy'], skillUpgrade: ['POST', '/api/skill/upgrade'],
  scoutRefresh: ['POST', '/api/scout/refresh'], scoutLock: ['POST', '/api/scout/lock'], scoutUnlock: ['POST', '/api/scout/unlock'], scoutDiscard: ['POST', '/api/scout/discard'], scoutSign: ['POST', '/api/scout/sign'],
  seat: ['POST', '/api/team/seat'], league: ['GET', '/api/league'], adReward: ['POST', '/api/ad/reward'], guest: ['POST', '/api/auth/guest'],
};
export class ServerStore {
  constructor(platform, baseUrl, { enabled = false } = {}) { this.p = platform; this.base = baseUrl; this.enabled = enabled; this.kind = 'server'; this.token = null; }
  async call(op, body) {
    if (!this.enabled || !this.base) throw new Error('ServerStore 未启用（meta.save.backend = "local"）');
    const [m, path] = API[op]; const r = await fetch(this.base.replace(/\/$/, '') + path, { method: m, headers: { 'content-type': 'application/json', ...(this.token ? { authorization: 'Bearer ' + this.token } : {}) }, body: m === 'GET' ? undefined : JSON.stringify(body || {}) });
    if (!r.ok) throw new Error(op + ' ' + r.status); return r.json();
  }
  async load() { const r = await this.call('state'); return r.save; }
  async save() { return true; } // 服务器权威：每个操作即时落库，无整档写
  async serverTime() { const r = await this.call('state'); return r.serverTime; }
}
export function makeStore(platform, M) {
  const S = M.save; return S.backend === 'server' ? new ServerStore(platform, S.serverUrl, { enabled: !!S.serverUrl }) : new LocalStore(platform, S.localKey);
}
// 回放校验（D-08 / D33，可选，默认关）：给定 attemptToken + 输入日志，用同一份引擎重放，名次一致才算有效。
// verifyReplay(runner, token, submitted) → runner 是无头重放函数（tools/meta_sim.mjs 提供），浏览器端 demo 不调用。
export async function verifyReplay(M, runner, token, submitted) {
  if (!M.replay.verify) return { verified: false, skipped: true };
  const r = await runner(token, submitted.inputLog); return { verified: r.pos === submitted.pos, pos: r.pos };
}
