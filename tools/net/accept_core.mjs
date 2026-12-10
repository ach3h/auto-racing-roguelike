// v1.4 §16.12-9 / -10 无 DOM 用例：js/net + js/core 在 Node 下可导入；WxSocketTransport 用假 wx 对象单测；联机特写不暂停选卡倒计时（单机仍暂停）
// 用法：node tools/net/accept_core.mjs
import { WxSocketTransport, WebSocketTransport } from '../../js/net/transport.js';
import { wxPlatform } from '../../js/net/platform.js';
import { NetClient } from '../../js/net/client.js';
import { Lockstep } from '../../js/net/lockstep.js';
import * as protocol from '../../js/net/protocol.js';
import { Race, DT } from '../../js/core/race.js';
import { Track } from '../../js/core/track.js';
import { loadCfg } from '../headless_mp.mjs';

let fails = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };
ok(typeof NetClient === 'function' && typeof Lockstep === 'function' && typeof protocol.encode === 'function' && typeof WebSocketTransport === 'function', 'js/net 全部模块在 Node（无 DOM）下可导入');
// ---- 假 wx：记录调用，手动触发回调 ----
function fakeWx() {
  const W = { calls: [], store: {}, task: null, shared: null, clip: null };
  W.connectSocket = (o) => { W.calls.push(['connectSocket', o.url]); const t = { cb: {}, sent: [], closed: null, onOpen: (f) => (t.cb.open = f), onMessage: (f) => (t.cb.msg = f), onClose: (f) => (t.cb.close = f), onError: (f) => (t.cb.err = f), send: (o2) => t.sent.push(o2.data), close: (o2) => { t.closed = o2; t.cb.close && t.cb.close({ code: o2.code, reason: o2.reason }); } }; W.task = t; W.failCb = o.fail; return t; };
  W.setStorageSync = (k, v) => { W.store[k] = v; }; W.getStorageSync = (k) => (k in W.store ? W.store[k] : '');
  W.shareAppMessage = (o) => { W.shared = o; }; W.setClipboardData = (o) => { W.clip = o.data; o.success && o.success(); };
  W.getLaunchOptionsSync = () => ({ query: { room: 'K7M2' } }); W.getPerformance = () => ({ now: () => 1234.5 });
  return W;
}
{
  const W = fakeWx(), t = new WxSocketTransport(W), got = []; let opened = 0, closed = null, errs = 0;
  t.onOpen(() => opened++); t.onMessage((d) => got.push(d)); t.onClose((c, r) => (closed = [c, r])); t.onError(() => errs++);
  t.connect('wss://achlab.top/autorace/ws');
  ok(W.calls[0][1] === 'wss://achlab.top/autorace/ws' && t.state === 'connecting', 'Wx：connect → wx.connectSocket(url)，状态 connecting');
  t.send('x'); ok(W.task.sent.length === 0, 'Wx：未打开前 send 被丢弃');
  W.task.cb.open(); ok(opened === 1 && t.state === 'open', 'Wx：onOpen → open');
  t.send('{"t":"ping"}'); ok(W.task.sent[0] === '{"t":"ping"}', 'Wx：send → task.send({data})');
  W.task.cb.msg({ data: '{"t":"pong"}' }); ok(got[0] === '{"t":"pong"}', 'Wx：onMessage 取 res.data');
  W.task.cb.err({ errMsg: 'x' }); ok(errs === 1, 'Wx：onError 透传');
  t.close(4100, 'bye'); ok(W.task.closed.code === 4100 && closed && closed[0] === 4100 && t.state === 'closed', 'Wx：close(code) → task.close + onClose(code)');
  W.task.cb.close({ code: 1006 }); ok(closed[0] === 4100, 'Wx：关闭后重复 onClose 不再触发');
  const W2 = fakeWx(), t2 = new WxSocketTransport(W2); let c2 = null; t2.onClose((c) => (c2 = c)); t2.connect('wss://x'); W2.failCb({ errMsg: 'fail' }); ok(c2 === 1006, 'Wx：connectSocket fail → onClose(1006)，客户端走重连');
  const P = wxPlatform(W); P.storage.set('ar.cid', 'abc'); ok(P.storage.get('ar.cid') === 'abc' && P.storage.get('none') === null, 'wxPlatform：storage 走 wx.setStorageSync / getStorageSync');
  P.shareRoom('K7M2'); ok(W.shared && W.shared.query === 'room=K7M2', 'wxPlatform：分享 = wx.shareAppMessage({query: room=…})');
  ok(P.launchQuery().room === 'K7M2' && P.now() === 1234.5, 'wxPlatform：启动参数 / 计时');
  const cl = await P.clipboard('K7M2'); ok(cl && W.clip === 'K7M2', 'wxPlatform：复制 = wx.setClipboardData');
  // NetClient 用 Wx 传输握手（不连真服务器：手动喂 welcome）
  const W3 = fakeWx(), cfg = loadCfg();
  const c = new NetClient({ url: 'wss://x', bv: 'test', cfg, platform: wxPlatform(W3), makeTransport: () => new WxSocketTransport(W3), name: '小明', cid: 'c1', hooks: {} });
  c.connect(); W3.task.cb.open(); const hello = JSON.parse(W3.task.sent[0]);
  ok(hello.t === 'hello' && hello.bv === 'test' && hello.name === '小明', 'NetClient over WxSocketTransport：发出 hello');
  W3.task.cb.msg({ data: JSON.stringify({ t: 'welcome', sid: 's1', pv: 1 }) }); ok(c.st === 'menu', 'NetClient over Wx：welcome → menu'); c.disconnect();
}
// ---- §16.12-10 特写不暂停倒计时 ----
{
  const cfg = loadCfg(), track = new Track(cfg.track);
  const offerAfterCam = (net) => {
    const r = net ? new Race(cfg, { seed: 11, track, net: { ...cfg.game.net, slots: [{ s: 0, name: 'A', side: 1 }, { s: 1, name: 'B', side: -1 }] }, me: 0 }) : new Race(cfg, { seed: 11, track });
    if (net) r.pushFrame({ n: 40, i: [], e: [{ k: 'green' }] });
    while (!(r.phase === 'race' && r.raceT > 5)) { if (r.phase === 'race' && !r.me.launch.closed) r.input({ type: 'launch' }); r.step(); }
    const S = r.me; S.draw.points = 99; r.input({ type: 'draw' }); r.step();
    if (!S.draw.offer) return null;
    const t0 = S.draw.offer.t; r.triggerCamera('zoom', { reason: 'test', fixedDur: 1.0 }, S); const camOn = S.cam.active;
    for (let k = 0; k < 30; k++) r.step();
    return { t0, t1: S.draw.offer ? S.draw.offer.t : null, camOn };
  };
  const on = offerAfterCam(true), sp = offerAfterCam(false);
  ok(on && on.camOn && Math.abs(on.t0 - on.t1 - 30 * DT) < 1e-6, `联机：特写中选卡倒计时照常递减（${on && on.t0.toFixed(3)} → ${on && on.t1.toFixed(3)}）`);
  ok(sp && sp.camOn && Math.abs(sp.t0 - sp.t1) < 1e-9, `单机：特写中倒计时暂停（${sp && sp.t0.toFixed(3)} → ${sp && sp.t1.toFixed(3)}）`);
  // 超时 = 4 s + 0.25 s 宽限：倒计时到 0 时仍在，−0.25 s 时作废
  const r = new Race(cfg, { seed: 12, track, net: { ...cfg.game.net, slots: [{ s: 0, name: 'A', side: 1 }, { s: 1, name: 'B', side: -1 }] }, me: 0 }); r.pushFrame({ n: 40, i: [], e: [{ k: 'green' }] });
  while (!(r.phase === 'race' && r.raceT > 5)) { if (r.phase === 'race' && !r.me.launch.closed) r.input({ type: 'launch' }); r.step(); }
  r.me.draw.points = 99; r.input({ type: 'draw' }); r.step(); let n = 0; while (r.me.draw.offer && n < 600) { r.step(); n++; }
  const secs = (n + 1) * DT; ok(Math.abs(secs - (cfg.game.draw.offerTimeoutSec ?? 4) - cfg.game.net.offerGraceSec) < 2 * DT + 1e-9, `联机：选卡 ${secs.toFixed(3)} s 后超时作废（倒计时 ${(cfg.game.draw.offerTimeoutSec ?? 4)} s + 宽限 ${cfg.game.net.offerGraceSec} s）`);
}
console.log(fails ? `FAIL（${fails} 项）` : 'PASS'); process.exit(fails ? 1 : 0);
