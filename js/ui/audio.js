// 基础音效：WebAudio 合成（无外部文件）。引擎循环 / 超车 / 抽卡 / 选卡 / 进站 / 倒计时
export class Sfx {
  constructor() { this.on = false; this.ctx = null; this.eng = null; }
  ensure() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain(); this.master.gain.value = 0.25; this.master.connect(this.ctx.destination);
  }
  setOn(v) {
    this.on = v; if (v) { this.ensure(); this.ctx && this.ctx.resume(); } else this.engineStop();
  }
  tone(freq, dur, type = 'square', vol = 0.3, slide = 0) {
    if (!this.on || !this.ctx) return;
    const t = this.ctx.currentTime, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t); if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  }
  play(name) {
    switch (name) {
      case 'draw': this.tone(660, 0.08); setTimeout(() => this.tone(880, 0.08), 70); break;
      case 'pick': this.tone(990, 0.12, 'triangle', 0.35); break;
      case 'pass': this.tone(300, 0.35, 'sawtooth', 0.25, 600); break;
      case 'fail': this.tone(200, 0.2, 'square', 0.15, -80); break;
      case 'pit': this.tone(180, 0.4, 'sawtooth', 0.2, -100); break;
      case 'tick': this.tone(1200, 0.04, 'square', 0.15); break;
      case 'light': this.tone(440, 0.18, 'square', 0.25); break;
      case 'go': this.tone(880, 0.4, 'square', 0.3); break;
      case 'lap': this.tone(523, 0.1, 'triangle', 0.25); setTimeout(() => this.tone(784, 0.15, 'triangle', 0.25), 90); break;
      case 'skill': this.tone(400, 0.25, 'triangle', 0.3, 500); break;
      case 'timeout': this.tone(160, 0.3, 'square', 0.2, -60); break;
      case 'win': [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => this.tone(f, 0.25, 'triangle', 0.3), i * 140)); break;
    }
  }
  engine(speedK) {
    if (!this.on || !this.ctx) return;
    if (!this.eng) {
      const o = this.ctx.createOscillator(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
      o.type = 'sawtooth'; f.type = 'lowpass'; f.frequency.value = 500; g.gain.value = 0.05;
      o.connect(f); f.connect(g); g.connect(this.master); o.start();
      this.eng = { o, g };
    }
    this.eng.o.frequency.setTargetAtTime(60 + 90 * speedK, this.ctx.currentTime, 0.1);
  }
  engineStop() { if (this.eng) { try { this.eng.o.stop(); } catch (e) {} this.eng = null; } }
}
