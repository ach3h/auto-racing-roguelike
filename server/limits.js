// §16.8.3 限流：令牌桶 + 每 IP 计数（滑动 60 s 窗口）
export class Bucket {
  constructor(rate, burst, now) { this.rate = rate; this.burst = burst; this.tokens = burst; this.t = now; }
  take(now, n = 1) { this.tokens = Math.min(this.burst, this.tokens + ((now - this.t) / 1000) * this.rate); this.t = now; if (this.tokens < n) return false; this.tokens -= n; return true; }
}
export class PerMinute {
  constructor() { this.m = new Map(); }
  hit(key, limit, now) {
    let a = this.m.get(key); if (!a) { a = []; this.m.set(key, a); }
    while (a.length && now - a[0] > 60000) a.shift();
    if (a.length >= limit) return false;
    a.push(now); return true;
  }
  sweep(now) { for (const [k, a] of this.m) { while (a.length && now - a[0] > 60000) a.shift(); if (!a.length) this.m.delete(k); } }
}
