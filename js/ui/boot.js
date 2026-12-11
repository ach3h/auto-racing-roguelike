// v2.0 A35 启动加载页（方案 B：纸面加载卡 + 赛道进度条 + 红车）。DOM / 样式在 index.html #hm-load、css/boot.css；布局表 assets/ui/boot_menu/boot_menu_ui.json。
// 接口（main.js boot() 调用）：BOOT.stage(id, ratio 0..1) 汇报阶段内进度；BOOT.done() 在 showTitle() 之后调用，触发完成序列并加 body.booted。
// 总进度 = Σ(已完成阶段权重) + 当前阶段权重 × 阶段内比例（单调不回退）；车位置 car_x_art = 6 + prog × 126；显示百分比向目标平滑，完成前最多显示 99。
const $ = (id) => document.getElementById(id);
const MIN_MS = 700, HOLD_MS = 150, OUT_MS = 280, RUN_PX_S = 480, SCROLL_PX_S = 160, PERIOD = 192;
// 阶段表与提示文案：与 boot_menu_ui.json（stages / tips）一致；JSON 取到后以 JSON 为准，取不到用这里的默认
let STAGES = [
  { id: 'config', label: '配置', title: '载入配置…', weight: 0.10 },
  { id: 'font', label: '字体', title: '载入字体…', weight: 0.08 },
  { id: 'art', label: '美术', title: '载入美术…', weight: 0.62 },
  { id: 'online_meta', label: '联机', title: '连接联机与局外…', weight: 0.20 },
];
let TIPS = [
  '小提示：起步灯变绿的瞬间再点「起步」，抢跑会被罚时。', '小提示：每天第 1 次挑战免费，第 2 次可看广告，之后是练习赛。', '小提示：雨天带「雨战专家」，冷天带「耐寒体质」，成绩差很多。',
  '小提示：进站时指针停在绿区再按「换胎」，金区出站更快。', '小提示：星探每次挖掘给 3 名候选，锁定的不会被刷新。', '小提示：A 级车手自带「王牌技能」，不占普通技能槽。',
];
const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };

export const BOOT = {
  r: {}, target: 0, prog: 0, shown: 0, finished: false, running: false, run: 0, bgY: 0, cur: -1, tipI: 0, started: false, t0: performance.now(),
  start() {
    if (this.started) return; this.started = true;
    this.hm = $('hm'); if (!this.hm) return;
    for (const s of STAGES) this.r[s.id] = 0;
    this.running = true; this.last = performance.now(); requestAnimationFrame((t) => this.tick(t));
    this.paint();
    fetch('assets/ui/boot_menu/boot_menu_ui.json').then((r) => r.json()).then((j) => {
      if (j.stages && j.stages.items) STAGES = j.stages.items.map((s) => ({ id: s.id, label: s.label, title: s.title, weight: s.weight }));
      if (j.tips && j.tips.list && j.tips.list.length) TIPS = j.tips.list;
      this.paint();
    }).catch(() => {});
    this.tipI = Math.floor(Math.random() * TIPS.length); this.showTip(true);
    this.tipT = setInterval(() => this.showTip(false), 2600);
  },
  // 阶段内比例（只增不减）
  stage(id, ratio) {
    if (!this.started) this.start();
    if (!(id in this.r)) return;
    this.r[id] = Math.max(this.r[id], Math.max(0, Math.min(1, ratio)));
    let t = 0; for (const s of STAGES) t += s.weight * (this.r[s.id] || 0);
    this.target = Math.max(this.target, Math.min(1, t));
    this.paint();
  },
  curIndex() { const i = STAGES.findIndex((s) => (this.r[s.id] || 0) < 1); return i < 0 ? STAGES.length - 1 : i; },
  paint() {
    if (!this.hm) return;
    const ci = this.curIndex(), dots = this.hm.querySelectorAll('#ld-stages .ld-dot'), lbs = this.hm.querySelectorAll('#ld-stages .hm-t');
    STAGES.forEach((s, i) => {
      const done = (this.r[s.id] || 0) >= 1, st = done ? 2 : i === ci ? 1 : 0;
      if (dots[i]) dots[i].style.backgroundPosition = `${-16 * st}px 0`;
      if (lbs[i]) { lbs[i].textContent = s.label; lbs[i].classList.toggle('done', st === 2); lbs[i].classList.toggle('cur', st === 1); }
    });
    $('ld-name').textContent = STAGES[ci].title;
  },
  showTip(first) {
    const el = $('ld-tip'); if (!el) return;
    const put = () => { el.firstElementChild.textContent = TIPS[this.tipI % TIPS.length]; };
    if (first) { put(); return; }
    el.classList.add('off'); setTimeout(() => { this.tipI = (this.tipI + 1) % TIPS.length; put(); el.classList.remove('off'); }, 220);
  },
  tick(t) {
    if (!this.running) return;
    const dt = Math.min(0.1, (t - this.last) / 1000); this.last = t; const k60 = dt * 60;
    this.prog = Math.max(this.prog, this.prog + (this.target - this.prog) * (1 - Math.pow(1 - 0.18, k60)));
    this.shown += (this.target - this.shown) * (1 - Math.pow(1 - 0.2, k60));
    if (!reduced() && this.scrolling !== false) this.bgY = (this.bgY + SCROLL_PX_S * dt);
    if (this.runOn) this.run += RUN_PX_S * dt;
    this.draw(t); requestAnimationFrame((n) => this.tick(n));
  },
  draw(t) {
    const hm = this.hm; if (!hm) return;
    if (this.decel) { const p = Math.min(1, (t - this.decel.t0) / this.decel.ms), e = 1 - (1 - p) * (1 - p); this.bgY = this.decel.from + this.decel.dist * e; }
    hm.style.backgroundPositionY = `${Math.round(this.bgY)}px`;
    const carA = 6 + this.prog * 126, fr = Math.floor(t / 80) % 3;
    const car = $('ld-car'), spd = $('ld-speed'), tr = $('ld-trail');
    const cx = Math.round(carA * 2 + this.run);
    car.style.left = `${cx}px`; car.style.backgroundPosition = `${-56 * fr}px 0`;
    spd.style.left = `${cx + 4 - 32}px`; spd.style.backgroundPosition = `${-32 * fr}px 0`;
    tr.style.width = `${Math.max(0, Math.round((carA + 8 - 4) * 2 + this.run))}px`;
    const pct = this.finished ? 100 : Math.min(99, Math.floor(this.shown * 100 + 0.5));
    $('ld-pct').textContent = `${pct}%`;
  },
  // 完成序列：progress=1 → 停 150 ms → 车冲出终点（480 px/s）+ 加载卡下滑淡出 280 ms → 首页卡片自下而上错峰进入；最少显示 700 ms。instant = 跳过（autostart / 测试）
  done({ instant = false } = {}) {
    if (this.donePromise) return this.donePromise;
    for (const s of STAGES) this.r[s.id] = 1; this.target = 1; this.paint();
    const finish = () => {
      clearInterval(this.tipT); this.running = false; this.decel = null;
      const hm = this.hm; if (hm) { hm.classList.remove('hm-boot', 'hm-fin'); hm.style.backgroundPositionY = '0px'; }
      document.body.classList.add('ready', 'booted'); // ready = booted = 首页可点（完成序列结束）；自检脚本都等它
    };
    this.donePromise = new Promise((resolve) => {
      if (!this.hm || instant) { finish(); return resolve(); }
      const el = performance.now() - this.t0, wait = Math.max(MIN_MS - el, 420);
      setTimeout(() => {
        this.prog = 1; this.finished = true; this.draw(performance.now());
        setTimeout(() => {
          this.runOn = true;
          const now = performance.now(), rem = PERIOD - (this.bgY % PERIOD), dist = rem < 96 ? rem + PERIOD : rem;
          this.scrolling = false; this.decel = reduced() ? null : { t0: now, ms: 700, from: this.bgY, dist };
          this.hm.classList.remove('hm-boot'); this.hm.classList.add('hm-fin');
          setTimeout(() => { finish(); resolve(); }, OUT_MS + 520 + 60);
        }, HOLD_MS);
      }, wait);
    });
    return this.donePromise;
  },
};

window.__bootui = BOOT; // 自检脚本（tools/boot_compare.py / boot_layout_check.py）读取 / 定格加载页用
