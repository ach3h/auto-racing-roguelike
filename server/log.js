// §16.8.5 JSON Lines 日志，按天切分（LOG_DIR，默认 ./logs）；desync 另写 desync.log
import fs from 'fs';
import path from 'path';
export class Log {
  constructor(dir) { this.dir = dir; try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { this.dir = null; } this.quiet = !!process.env.AR_QUIET; }
  write(file, o) {
    const line = JSON.stringify({ ts: new Date().toISOString(), ...o }) + '\n';
    if (!this.quiet && file !== 'desync') process.stdout.write(line);
    if (!this.dir) return;
    const day = new Date().toISOString().slice(0, 10);
    try { fs.appendFileSync(path.join(this.dir, file === 'desync' ? 'desync.log' : `autorace-ws-${day}.log`), line); } catch (e) { /* 磁盘问题不影响服务 */ }
  }
  info(ev, o = {}) { this.write('main', { ev, ...o }); }
  desync(o) { this.write('desync', o); this.write('main', { ev: 'desync', room: o.room, n: o.n }); }
  // 清理 7 天前的日志（不存 IP 超过 7 天）
  prune(days = 7) {
    if (!this.dir) return;
    const lim = Date.now() - days * 86400000;
    for (const f of fs.readdirSync(this.dir)) { if (!f.startsWith('autorace-ws-')) continue; const p = path.join(this.dir, f); try { if (fs.statSync(p).mtimeMs < lim) fs.unlinkSync(p); } catch (e) {} }
  }
}
