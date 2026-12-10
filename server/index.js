// D22 房间服务器入口：Node ≥ 18 + ws；监听 127.0.0.1:8787（不对公网开放），nginx 反代 wss://achlab.top/autorace/ws
// 环境变量：AR_PORT / AR_HOST / AR_LAPS（测试缩短圈数）/ AR_IDLE_SEC（测试缩短空闲回收）/ AR_CREATE_PER_MIN（测试放宽建房限流）/ AR_NETLOG=0 / AR_GAME_DIR（game 目录：js/core、js/net、config）/ AR_LOG_DIR / AR_ORIGINS（逗号分隔白名单）/ AR_QUIET
import { WebSocketServer } from 'ws';
import { Hub } from './rooms.js';
import { Log } from './log.js';
import { loadGameConfig, serverBV, GAME_DIR } from './config.js';

const cfg = loadGameConfig(), N = cfg.game.net, bv = serverBV();
if (+process.env.AR_IDLE_SEC > 0) N.roomIdleSec = +process.env.AR_IDLE_SEC; // 测试用：缩短空闲回收（服务器侧参数，不影响 bv）
if (+process.env.AR_CREATE_PER_MIN > 0) (N.limits ||= {}).roomCreatePerIpPerMin = +process.env.AR_CREATE_PER_MIN; // 测试用：放宽单 IP 每分钟建房数（launchdist 连续建房）
const port = +(process.env.AR_PORT || N.ws.port || 8787), host = process.env.AR_HOST || N.ws.host || '127.0.0.1';
const origins = (process.env.AR_ORIGINS || 'https://achlab.top,https://www.achlab.top').split(',').map((s) => s.trim()).filter(Boolean);
const log = new Log(process.env.AR_LOG_DIR || new URL('../logs', import.meta.url).pathname);
const hub = new Hub({ cfg, bv, log, laps: +process.env.AR_LAPS || null,
  // 每场结束写 netlog（§16.4.4，供 tools/replay_net.mjs 重放；AR_NETLOG=0 关闭），与日志一起 7 天后清理
  onRaceEnd: (room, nl) => { if (process.env.AR_NETLOG === '0' || !log.dir) return; import('fs').then((fs) => fs.writeFileSync(`${log.dir}/autorace-ws-netlog-${room.code}-${nl.seed}.json`, JSON.stringify(nl))); } });
const wss = new WebSocketServer({ host, port, maxPayload: N.ws.maxPayloadBytes || 4096, perMessageDeflate: false,
  // 来源校验：浏览器必带 Origin，只放行白名单；无 Origin（非浏览器客户端 / 测试脚本）放行（AR_REQUIRE_ORIGIN=1 时拒绝）
  verifyClient: (info) => { const o = info.origin || info.req.headers.origin; if (!o) return process.env.AR_REQUIRE_ORIGIN !== '1'; return origins.includes('*') || origins.includes(o); } });
wss.on('connection', (ws, req) => {
  const ip = (req.headers['x-real-ip'] || req.socket.remoteAddress || '').toString().slice(0, 64);
  const conn = { ip, send: (m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); }, close: (c, r) => { try { ws.close(c, r); } catch (e) {} } };
  if (!hub.accept(conn)) return;
  ws.on('message', (data, isBinary) => hub.message(conn, isBinary ? data : data.toString()));
  ws.on('close', () => hub.closed(conn, 'close'));
  ws.on('error', () => hub.closed(conn, 'error'));
});
// 20 Hz 全局节拍：process.hrtime 漂移校正（不用裸 setInterval）
const TICK = 1000 / (N.tickHz || 20);
const t0 = process.hrtime.bigint(); let k = 0;
function loop() {
  try { hub.tick(); } catch (e) { log.info('tickError', { err: String(e && e.stack || e) }); }
  k++;
  const el = Number(process.hrtime.bigint() - t0) / 1e6;
  if (el > k * TICK + 1000) k = Math.floor(el / TICK); // 机器卡顿：跳过而不是狂补
  setTimeout(loop, Math.max(0, k * TICK - el));
}
loop();
setInterval(() => { hub.createPM.sweep(Date.now()); hub.joinFailPM.sweep(Date.now()); log.prune(7); }, 3600 * 1000).unref();
// 调试接口：SIGUSR2 把正在进行 / 刚结束的房间 netlog 写到日志目录
process.on('SIGUSR2', async () => { const fs = await import('fs'); for (const r of hub.rooms.values()) { const nl = r.netlog(); if (nl && log.dir) fs.writeFileSync(`${log.dir}/netlog-${r.code}-${nl.seed}.json`, JSON.stringify(nl)); } });
process.on('SIGTERM', () => { log.info('shutdown', {}); wss.close(); process.exit(0); });
log.info('listen', { host, port, bv, gameDir: GAME_DIR, node: process.version, origins });
export { hub, wss };
