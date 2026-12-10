import { spawn } from 'child_process';
import { Bot, sleep, until, loadCfg } from './bot.mjs';
const port = 18000 + Math.floor(Math.random() * 1000);
const laps = +(process.argv[2] || 2);
const srv = spawn('node', ['server/index.js'], { env: { ...process.env, AR_PORT: port, AR_LAPS: laps, AR_QUIET: '1', AR_LOG_DIR: '/tmp/arlog' }, stdio: 'inherit' });
await sleep(600);
const url = `ws://127.0.0.1:${port}`, cfg = loadCfg();
const A = new Bot({ url, name: '甲', cfg, log: true }).start(), B = new Bot({ url, name: '乙', cfg, log: true, launch: 'perfect' }).start();
try {
  await until(() => A.c.st === 'menu' && B.c.st === 'menu', 3000, 'welcome');
  A.c.create(); await until(() => A.room, 2000, 'room');
  B.c.join(A.room.room); await until(() => B.room && A.room.players.length === 2, 2000, 'join');
  B.c.ready(true, 'S'); await until(() => A.room.players.every((p) => p.ready), 2000, 'ready');
  A.c.start();
  await until(() => A.results && B.results && A.c.race.phase === 'done' && B.c.race.phase === 'done', laps * 20000 + 30000, 'result');
  await sleep(300);
  let same = 0, diff = 0; for (const [n, h] of A.hashes) if (B.hashes.has(n)) (B.hashes.get(n) === h ? same++ : diff++);
  console.log('hash compare', same, 'same', diff, 'diff; desync', A.desync, B.desync);
  console.log('final', A.c.race.stateHash(), B.c.race.stateHash(), A.results.hash);
  console.log('order', A.results.order.map((o) => o.name + (o.human ? '*' : '')).join(' '));
  console.log('claim', JSON.stringify(A.results.claim), JSON.stringify(A.results.launch));
} catch (e) { console.error(e); }
A.stop(); B.stop(); srv.kill(); process.exit(0);
