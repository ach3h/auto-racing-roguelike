// v1.4 §16.12 服务器相关验收（真 WebSocket + Node 机器人，复用 NetClient / Lockstep / AutoPlayer）：
//  rules   房间规则：不存在 / 满员 / 已开赛 / 版本不符 / 2 KB 上限 / 限流 / 房主转移 / 空闲回收
//  rejoin  比赛中断网 → 对端 AI 接管 → 30 s 内重连追帧 → 回归，哈希一致
//  lost    断网超过 30 s → 不可回（RACE_STARTED），车保持 AI 到终点
//  netem   经延迟代理（单向 100 ± 30 ms，5% 包额外 +200 ms 模拟 TCP 重传）：画面停顿、抽卡→三选一延迟、起步档位与 0 延迟一致、哈希一致
//  launchdist 起步档位分布：0 延迟 vs 延迟代理各 K 对（AR_LD_PAIRS，缺省 12），档位命中与判定反应均值偏移
//  replay  用本次产生的 netlog 跑 tools/replay_net.mjs
// 用法：node tools/net/accept_server.mjs [rules rejoin lost netem replay]（缺省全跑）；--url ws://… 指向已运行的服务器（rules 的限流 / 空闲回收项只在自起服务器时测）
import { spawn, execFileSync } from 'child_process';
import { createRequire } from 'module';
import fs from 'fs';
import { Bot, sleep, until, loadCfg } from './bot.mjs';
import { encode } from '../../js/net/protocol.js';
const require = createRequire(new URL('../../server/package.json', import.meta.url));
const { WebSocketServer, WebSocket } = require('ws');

const argv = process.argv.slice(2), urlArg = argv.includes('--url') ? argv[argv.indexOf('--url') + 1] : null;
const want = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--url'), run = (k) => !want.length || want.includes(k);
const LOG = '/tmp/ar-accept-' + Date.now(); fs.mkdirSync(LOG, { recursive: true });
const cfg = loadCfg(); let fails = 0; const res = [];
const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); res.push([!!c, m]); if (!c) fails++; };
function server(env = {}) { const port = 18000 + Math.floor(Math.random() * 2000); const p = spawn('node', ['server/index.js'], { env: { ...process.env, AR_PORT: port, AR_QUIET: '1', AR_LOG_DIR: LOG, ...env }, stdio: ['ignore', 'ignore', 'inherit'] }); return { url: `ws://127.0.0.1:${port}`, kill: () => p.kill(), p }; }
const hashCmp = (A, B) => { let same = 0, diff = 0; for (const [n, h] of A.hashes) if (B.hashes.has(n)) (B.hashes.get(n) === h ? same++ : diff++); return { same, diff }; };
// 延迟代理：保持顺序（TCP），单向 delay ± jitter，loss 概率的包额外延迟 retransmitMs
const proxy = (up, o = { delay: 100, jitter: 30, loss: 0.05, rtx: 200 }) => { const port = 20000 + Math.floor(Math.random() * 2000); const wss = new WebSocketServer({ host: '127.0.0.1', port });
      wss.on('connection', (cws) => { const sws = new WebSocket(up), qUp = [], qDn = []; let lastUp = 0, lastDn = 0;
        // 每个方向一条有序队列 + 泵（setTimeout 的毫秒取整会让相邻消息乱序；TCP 不会乱序）
        const sched = (q, ws, isUp) => { const line = []; let timer = null;
          const pump = () => { timer = null; const now = Date.now(); while (line.length && line[0].t <= now) { const d = line.shift().d; if (ws.readyState === 1) ws.send(d); else q.push(d); } if (line.length) timer = setTimeout(pump, Math.max(1, line[0].t - now)); };
          return (d) => { const now = Date.now(); let t = now + o.delay + (Math.random() * 2 - 1) * o.jitter + (Math.random() < o.loss ? o.rtx : 0); if (isUp) { t = Math.max(t, lastUp); lastUp = t; } else { t = Math.max(t, lastDn); lastDn = t; } line.push({ t, d: d.toString() }); if (!timer) timer = setTimeout(pump, Math.max(1, t - now)); }; };
        cws.on('message', sched(qUp, sws, true)); sws.on('message', sched(qDn, cws, false));
        sws.on('open', () => { for (const d of qUp.splice(0)) sws.send(d); }); cws.on('close', () => sws.close()); sws.on('close', () => cws.close()); });
      return { url: `ws://127.0.0.1:${port}`, close: () => wss.close() }; };
async function pair(url, o = {}) {
  const A = new Bot({ url, name: o.na || '甲', cfg, launch: o.la || 'normal' }).start(), B = new Bot({ url, name: o.nb || '乙', cfg, launch: o.lb || 'normal', cid: o.cidB }).start();
  await until(() => A.c.st === 'menu' && B.c.st === 'menu', 5000, 'welcome');
  A.c.create(); await until(() => A.room, 3000, 'room');
  B.c.join(A.room.room); await until(() => B.room && A.room.players.length === 2, 3000, 'join');
  B.c.ready(true, 'M'); await until(() => A.room.players.every((p) => p.ready), 3000, 'ready');
  A.c.start(); await until(() => A.c.st === 'racing' && B.c.st === 'racing', 15000, 'racing');
  return [A, B];
}
const finish = (A, B, ms) => until(() => A.results && B.results && A.c.race && B.c.race && A.c.race.phase === 'done' && B.c.race.phase === 'done', ms, 'result');
// 原始 ws 客户端（规则测试）
function raw(url, bv) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url), msgs = [], R = { ws, msgs, closed: null, send: (m) => ws.send(typeof m === 'string' ? m : encode(m)), wait: (f, ms = 3000) => until(() => msgs.find(f) || R.closed, ms, 'raw').then(() => msgs.find(f)) };
    ws.on('message', (d) => msgs.push(JSON.parse(d.toString()))); ws.on('close', (c) => (R.closed = c));
    ws.on('open', () => { ws.send(encode({ t: 'hello', pv: 1, bv: bv ?? A_BV, cid: 'raw' + Math.random(), name: 'raw' })); resolve(R); });
  });
}
let A_BV = null;

const own = !urlArg;
let S = own ? server({ AR_LAPS: '3', AR_IDLE_SEC: '4' }) : { url: urlArg, kill: () => {} };
await sleep(800);
try {
  { const b = new Bot({ url: S.url, name: 'probe', cfg }).start(); await until(() => b.c.st === 'menu', 5000, 'probe'); A_BV = b.c.o.bv; b.stop(); }
  if (run('rules')) {
    console.log('— 房间规则 —');
    const r1 = await raw(S.url); await r1.wait((m) => m.t === 'welcome'); r1.send({ t: 'join', room: 'ZZZZ' }); ok((await r1.wait((m) => m.t === 'err'))?.c === 'ROOM_NOT_FOUND', '不存在的房间 → ROOM_NOT_FOUND');
    const rv = await raw(S.url, 'deadbeef'); await until(() => rv.closed, 3000, 'ver'); ok(rv.msgs.some((m) => m.t === 'err' && m.c === 'VERSION_MISMATCH') && rv.closed === 4000, '版本不符 → VERSION_MISMATCH + 关闭 4000');
    const h = await raw(S.url); await h.wait((m) => m.t === 'welcome'); h.send({ t: 'create' }); const room = (await h.wait((m) => m.t === 'room')).room;
    const g = await raw(S.url); await g.wait((m) => m.t === 'welcome'); g.send({ t: 'join', room }); await g.wait((m) => m.t === 'room');
    const x = await raw(S.url); await x.wait((m) => m.t === 'welcome'); x.send({ t: 'join', room }); ok((await x.wait((m) => m.t === 'err'))?.c === 'ROOM_FULL', '满员（第 3 人）→ ROOM_FULL');
    g.ws.close(); await until(() => h.msgs.filter((m) => m.t === 'room').at(-1)?.players.some((p) => !p.online), 3000, 'off');
    h.ws.close(); await sleep(300);
    // 房主转移：房主断线，留下的人成为房主
    const h2 = await raw(S.url); await h2.wait((m) => m.t === 'welcome'); h2.send({ t: 'create' }); const room2 = (await h2.wait((m) => m.t === 'room')).room;
    const g2 = await raw(S.url); await g2.wait((m) => m.t === 'welcome'); g2.send({ t: 'join', room: room2 }); await g2.wait((m) => m.t === 'room' && m.players.length === 2);
    h2.ws.close(); await until(() => { const m = g2.msgs.filter((q) => q.t === 'room').at(-1); return m && m.host === m.you; }, 3000, 'host').catch(() => {});
    { const m = g2.msgs.filter((q) => q.t === 'room').at(-1); ok(m && m.host === m.you, '房主掉线 → 房主转移给留下的玩家'); }
    // 2 KB 上限
    const big = await raw(S.url); await big.wait((m) => m.t === 'welcome'); big.send(JSON.stringify({ t: 'ping', pad: 'x'.repeat(3000) })); await until(() => big.closed, 3000, 'big').catch(() => {}); ok(big.closed === 4009 || big.closed === 1009, `超过 2 KB 的消息 → 断开（${big.closed}）`);
    // 已开赛
    const [A, B] = await pair(S.url); const late = await raw(S.url); await late.wait((m) => m.t === 'welcome'); late.send({ t: 'join', room: A.room.room }); ok((await late.wait((m) => m.t === 'err'))?.c === 'RACE_STARTED', '已开赛的房间 → RACE_STARTED');
    A.stop(); B.stop();
    if (own) {
      // 空闲回收（测试服务器 AR_IDLE_SEC=4；正式 600 s）
      const idle = await raw(S.url); await idle.wait((m) => m.t === 'welcome'); idle.send({ t: 'create' }); const rc = (await idle.wait((m) => m.t === 'room')).room;
      await sleep(5500); const chk = await raw(S.url); await chk.wait((m) => m.t === 'welcome'); chk.send({ t: 'join', room: rc }); ok((await chk.wait((m) => m.t === 'err'))?.c === 'ROOM_NOT_FOUND', '空闲超时的房间被回收（测试配置 4 s，正式 roomIdleSec = 600 s）');
      // 限流：同 IP 每分钟建房 5 次
      const rl = await raw(S.url); await rl.wait((m) => m.t === 'welcome'); for (let i = 0; i < 8; i++) { rl.send({ t: 'create' }); await sleep(60); }
      await sleep(300); ok(rl.msgs.some((m) => m.t === 'err' && m.c === 'RATE_LIMITED'), '同 IP 1 分钟内建房过多 → RATE_LIMITED');
      // 消息频率：瞬间 200 条 → 丢弃 / 断开
      const fl = await raw(S.url); await fl.wait((m) => m.t === 'welcome'); for (let i = 0; i < 250; i++) fl.send({ t: 'ping', c: i }); await sleep(800);
      ok(fl.closed === 4029 || fl.msgs.filter((m) => m.t === 'pong').length < 250, `消息洪泛被限流（收到 pong ${fl.msgs.filter((m) => m.t === 'pong').length}/250${fl.closed ? '，断开 ' + fl.closed : ''}）`);
      S.kill(); S = server({ AR_LAPS: '3' }); await sleep(800);
    }
  }
  if (run('rejoin')) {
    console.log('— 断线 30 s 内重连 —');
    const [A, B] = await pair(S.url, { cidB: 'cid-rejoin-B' });
    await until(() => A.c.race.raceT > 6, 30000, 'race 6s');
    const room = A.room.room; B.dropNetwork();
    await until(() => A.events.some((e) => e.type === 'drop' && e.slot === 1), 8000, 'drop seen').catch(() => {});
    ok(A.events.some((e) => e.type === 'drop' && e.slot === 1) && A.c.race.slots[1].ctl === 'ai', '对端看到掉线事件，掉线方由 AI 接管');
    await sleep(6000);
    const B2 = new Bot({ url: S.url, name: '乙', cfg, cid: 'cid-rejoin-B' }); B2.c.roomCode = room; B2.start();
    await until(() => B2.c.race && B2.c.st === 'racing' && !B2.c.syncing, 20000, 'resync').catch(() => {});
    await until(() => A.events.some((e) => e.type === 'rejoin' && e.slot === 1), 10000, 'rejoin').catch(() => {});
    ok(B2.c.race && A.events.some((e) => e.type === 'rejoin' && e.slot === 1) && A.c.race.slots[1].ctl === 'human', `重连追帧完成（sync ${B2.resyncs || 0} 次）→ 回归，重新由真人操控`);
    await finish(A, B2, own ? 120000 : 1200000).catch(() => {});
    const hc = hashCmp(A, B2); ok(A.results && B2.results && hc.diff === 0 && hc.same > 0 && A.c.race.stateHash() === B2.c.race.stateHash() && A.results.hash === A.c.race.stateHash() && !A.desync.length && !B2.desync.length, `重连后哈希一致（重叠比对 ${hc.same} 次 / 不一致 ${hc.diff}；终局 ${A.c.race.stateHash()} / ${B2.c.race && B2.c.race.stateHash()} / 服务器 ${A.results && A.results.hash}）`);
    A.stop(); B2.stop();
  }
  if (run('lost')) {
    console.log('— 断线超过 30 s —');
    S.kill(); S = own ? server({ AR_LAPS: '6' }) : S; await sleep(800);
    const [A, B] = await pair(S.url, { cidB: 'cid-lost-B' });
    await until(() => A.c.race.raceT > 3, 30000, 'race');
    const room = A.room.room; B.dropNetwork(); const t0 = Date.now();
    await until(() => A.c.race.slots[1].ctl === 'ai', 8000, 'ai');
    await sleep(Math.max(0, 31500 - (Date.now() - t0)));
    const B2 = new Bot({ url: S.url, name: '乙', cfg, cid: 'cid-lost-B' }); B2.c.roomCode = room; B2.start();
    await sleep(3000);
    ok(B2.errors.includes('RACE_STARTED') && !B2.c.race, '超过 30 s 回来 → 拒绝回到本局（RACE_STARTED）');
    ok(A.c.race.slots[1].ctl === 'ai' && !A.events.some((e) => e.type === 'rejoin'), '掉线方的车保持 AI');
    await finish(A, A, own ? 320000 : 1200000).catch(() => {});
    if (!(A.results && A.results.order.find((o) => o.slot === 1)?.ai === true && A.results.stats.find((x) => x.s === 1)?.left === true)) console.log('  debug results:', JSON.stringify(A.results && { o: A.results.order.filter((o) => o.human), st: A.results.stats }), 'phase', A.c.race?.phase, A.c.st);
    ok(A.results && A.results.order.find((o) => o.slot === 1)?.ai === true && A.results.stats.find((x) => x.s === 1)?.left === true, '结算中该车标为 AI 代驾 / 已离开');
    A.stop(); B2.stop();
  }
  if (run('netem')) {
    console.log('— 延迟 + 丢包 —');
    if (own) { S.kill(); S = server({ AR_LAPS: '2' }); await sleep(800); }
    // 延迟代理：保持顺序（TCP），单向 delay ± jitter，loss 概率的包额外延迟 retransmitMs
    const P = proxy(S.url);
    const modes = [['perfect', 'bad'], ['normal', 'perfect'], ['bad', 'normal']];
    for (const [la, lb] of modes) {
      const [A, B] = await pair(P.url, { la, lb });
      // 测量：画面停顿（两次推进之间的最长间隔，绿灯后）、抽卡→三选一出现
      const M = { maxGap: 0, last: null, draws: [], lat: [] };
      for (const X of [A, B]) { const f0 = X.frame.bind(X); X.frame = () => { const before = X.c.race ? X.c.race.stepN : 0; f0(); const r = X.c.race, now = performance.now();
          if (r && r.phase === 'race' && r.stepN > before) { if (X._lastAdv != null) M.maxGap = Math.max(M.maxGap, now - X._lastAdv); X._lastAdv = now; } };
        const in0 = X.c.input.bind(X.c); X.c.input = (a) => { const s = in0(a); if (s && a.type === 'draw') X._drawAt = performance.now(); return s; };
        const ev0 = X.c.hooks.onEvents; X.c.hooks.onEvents = (ev) => { for (const e of ev) if (e.type === 'offer' && e.slot === X.c.race.meS && X._drawAt) { M.lat.push(performance.now() - X._drawAt); X._drawAt = null; } ev0 && ev0(ev); }; }
      await finish(A, B, 120000).catch(() => {});
      const hc = hashCmp(A, B), L = A.results ? A.results.launch.map((x) => x.result) : [];
      const lat = M.lat.sort((a, b) => a - b), p95 = lat[Math.floor(lat.length * 0.95)] ?? null, mx = lat.at(-1) ?? null;
      ok(A.results && hc.diff === 0 && hc.same > 0 && A.c.race.stateHash() === B.c.race.stateHash() && A.c.race.stateHash() === A.results.hash, `[${la}/${lb}] 哈希一致（${hc.same} 次比对）`);
      ok(M.maxGap < 1000, `[${la}/${lb}] 绿灯后最长画面停顿 ${M.maxGap.toFixed(0)} ms（要求 < 1000）`);
      ok(lat.length > 0 && mx <= 600, `[${la}/${lb}] 抽卡 → 三选一出现 ${lat.length} 次：中位 ${lat[Math.floor(lat.length / 2)]?.toFixed(0)} ms / p95 ${p95?.toFixed(0)} ms / 最大 ${mx?.toFixed(0)} ms（要求 ≤ 600）`);
      console.log(`${L[0] === la && L[1] === lb ? '·' : '!'} [${la}/${lb}] 单局起步档位 ${L.join('/')}（仅参考：5% 上行重传 +200 ms 会让单次估计越过 ±120 ms 校验带；统计判定见 launchdist）`);
      A.stop(); B.stop();
    }
    P.close();
  }
  if (run('launchdist')) {
    // §16.12-2 统计口径：同一组起步反应（perfect 0.2 / normal 0.45 / bad 0.9 s）分别在 0 延迟与延迟代理下各跑 K 对，比较档位分布与服务器判定反应时间的均值偏移
    console.log('— 起步档位分布（0 延迟 vs 延迟 + 丢包）—');
    if (own) { S.kill(); S = server({ AR_LAPS: '2', AR_CREATE_PER_MIN: '200' }); await sleep(800); }
    const K = +(process.env.AR_LD_PAIRS || 12), modes = [['perfect', 'bad'], ['normal', 'perfect'], ['bad', 'normal']];
    const collect = async (url) => { const out = []; for (let k = 0; k < K; k++) { const [la, lb] = modes[k % 3];
        const [A, B] = await pair(url, { la, lb }); const want = [la, lb];
        await until(() => [0, 1].every((s) => A.events.some((e) => e.type === 'launch' && e.slot === s)), 20000, 'launch').catch(() => {});
        for (const s of [0, 1]) { const e = A.events.find((x) => x.type === 'launch' && x.slot === s); out.push({ want: want[s], got: e ? e.result : 'none', r: e ? e.reaction : null }); }
        A.stop(); B.stop(); await sleep(own ? 300 : 12500); } // 线上服务器单 IP 每分钟建房 ≤ 5
      return out; };
    const base = await collect(S.url), P = proxy(S.url), lag = await collect(P.url); P.close();
    const stat = (L, t) => { const x = L.filter((o) => o.want === t), m = x.filter((o) => o.got === t).length, rs = x.map((o) => o.r).filter((r) => r != null); return { n: x.length, match: m, mean: rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : NaN }; };
    for (const t of ['perfect', 'normal', 'bad']) { const b = stat(base, t), l = stat(lag, t);
      ok(l.match >= l.n - 1 && b.match - l.match <= 1 && Math.abs(l.mean - b.mean) <= 0.06, `[${t}] 档位命中 0 延迟 ${b.match}/${b.n} · 延迟 ${l.match}/${l.n}；判定反应均值 ${b.mean.toFixed(3)} s → ${l.mean.toFixed(3)} s（偏移 ${((l.mean - b.mean) * 1000).toFixed(0)} ms，要求 ≤ 60 ms，命中差 ≤ 1）`); }
  }
} catch (e) { console.error(e); fails++; }
S.kill(); await sleep(500);
if (run('replay')) {
  console.log('— netlog 重放 —');
  const files = fs.readdirSync(LOG).filter((f) => f.includes('netlog')).map((f) => LOG + '/' + f);
  if (!files.length) ok(false, '没有 netlog'); else { try { const out = execFileSync('node', ['tools/replay_net.mjs', ...files], { encoding: 'utf8' }); console.log(out.trim()); ok(/PASS/.test(out), `replay_net：${files.length} 份 netlog 逐 tick 哈希 + 名次一致`); } catch (e) { console.log(e.stdout); ok(false, 'replay_net 失败'); } }
}
console.log(`\n${fails ? 'FAIL' : 'PASS'}（${res.filter((x) => x[0]).length}/${res.length}）；日志 / netlog：${LOG}`);
process.exit(fails ? 1 : 0);
