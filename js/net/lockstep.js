// v1.4 D19：Lockstep 客户端（§16.3.2）。只依赖 Race（模拟）与调用方传入的时间；不碰 DOM / window
//  - 帧缓冲：只推进到"最新已收帧 − 缓冲 tick"覆盖的步数；没有帧就停住（不外推、不预测）
//  - 自适应抖动缓冲：inputDelayTicks（默认 2）起，按到达间隔抖动放大，上限 bufferMaxTicks；稳定 10 s 后每次回落 1
//  - 追帧：落后很多（重连 / 切后台）时每次 advance 最多 catchUpBurstSteps 步；小幅落后按 ≤ catchUpMaxSpeed 倍速追
//  - 每 hashEveryTicks 在该 tick 的 3 步执行完后回调 onHash(n, h)
export class Lockstep {
  constructor(race, net, hooks = {}) {
    this.r = race; this.N = net;
    this.spt = net.stepsPerTick || 3;
    this.latest = -1;            // 最新已收帧号
    this.buf = net.inputDelayTicks ?? 2; this.bufMin = this.buf; this.bufMax = net.bufferMaxTicks ?? 8;
    this.budget = 0; this.stallMs = 0; this.jitter = 0; this.lastArr = null; this.stableMs = 0;
    this.onHash = hooks.onHash || null; this.onEvents = hooks.onEvents || null;
    this.hashEvery = net.hashEveryTicks ?? 20;
    this.catching = false;
  }
  // 收到帧（n 连续递增；空帧也要调用以推进时钟）。nowMs 用于抖动估计
  onFrame(f, nowMs) {
    if (f.n <= this.latest) return;
    this.r.pushFrame(f); this.latest = f.n;
    if (nowMs != null) {
      if (this.lastArr != null) {
        const dev = Math.abs(nowMs - this.lastArr - 1000 / (this.N.tickHz || 20));
        this.jitter = this.jitter * 0.9 + dev * 0.1;
        const want = Math.min(this.bufMax, Math.max(this.bufMin, this.bufMin + Math.ceil((this.jitter * 2.5) / 50)));
        if (want > this.buf) { this.buf = want; this.stableMs = 0; }
      }
      this.lastArr = nowMs;
    }
  }
  // 批量帧（追帧 / 重连 sync）：只含非空帧 + 末尾帧号
  onFrames(list, lastN) { for (const f of list) this.r.pushFrame(f); this.latest = Math.max(this.latest, lastN); }
  limitStep() { return Math.max(0, (this.latest - this.buf + 1) * this.spt); }
  lagSteps() { return this.limitStep() - this.r.stepN; }
  // 推进：dtMs = 距上次调用的真实时间；返回本次执行的步数
  advance(dtMs) {
    const r = this.r, lim = this.limitStep();
    let n = 0;
    const lag = lim - r.stepN;
    if (lag <= 0) { this.stallMs += dtMs; this.budget = 0; return 0; }
    this.stallMs = 0;
    this.stableMs += dtMs;
    if (this.stableMs > 10000 && this.buf > this.bufMin) { this.buf--; this.stableMs = 0; }
    let want;
    if (lag > this.spt * (this.buf + 40)) { this.catching = true; want = Math.min(lag, this.N.catchUpBurstSteps ?? 600); this.budget = 0; }
    else {
      this.catching = false;
      const speed = lag > this.spt * 2 ? Math.min(this.N.catchUpMaxSpeed ?? 2, 1 + lag / (this.spt * 10)) : 1;
      this.budget += (dtMs / 1000) * 60 * speed;
      want = Math.min(lag, Math.floor(this.budget)); this.budget -= want;
      if (this.budget > 3) this.budget = 3;
    }
    for (; n < want && r.phase !== 'done'; n++) this.stepOne();
    return n;
  }
  stepOne() {
    const r = this.r;
    r.step();
    if (r.stepN % this.spt === 0) {
      const tick = r.stepN / this.spt - 1;
      if (this.onHash && tick % this.hashEvery === 0) this.onHash(tick, r.stateHash());
    }
    const ev = r.drainEvents();
    if (this.onEvents && ev.length) this.onEvents(ev, this);
  }
  // 无渲染快进到 lim（重连追帧 / 全部真人完赛后），每次最多 maxSteps 步
  fastForward(maxSteps) { let n = 0; const lim = this.limitStep(); while (this.r.stepN < lim && n < maxSteps && this.r.phase !== 'done') { this.stepOne(); n++; } return n; }
}
