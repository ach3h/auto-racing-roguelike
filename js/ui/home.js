// v2.0 A35 首页（方案 B：「今日挑战」主卡 + 车队 / 单机 / 联机三入口 + 昵称 / 声音 / 教程 + 联机子面板）。DOM 在 index.html #hm，样式 css/boot.css，布局表 assets/ui/boot_menu/boot_menu_ui.json。
// 这里只管内容刷新和联机子面板；按钮的业务（开始比赛 / 打开车队 / 教程 / 声音）仍由 main.js 绑定（ID 沿用：btn-start 单机、btn-meta 车队、btn-tut、btn-sound2、nickChip）。
const $ = (id) => document.getElementById(id);
const VER = '2.0';
const REC = { rain: 'ES01', hot: 'ES02', cold: 'ES03' }; // 明日预告「推荐技能」：与比赛页同一套对应
export const HOME = {
  /** G = { CFG, sfx, getMETA(), getOL(), best(), laps } */
  init(G) {
    this.G = G; this.hm = $('hm');
    $('hm-ver').textContent = `Lap Rush · v${VER} · Fusion Pixel (OFL)`;
    const tap = (el, fn) => el.addEventListener('click', (e) => { e.preventDefault(); G.sfx.ensure(); if (!el.disabled) fn(e); });
    tap($('btn-daily'), () => { const M = G.getMETA(); if (M) M.startDaily(); });
    tap($('btn-online'), () => this.openOnline());
    tap($('hs-close'), () => this.closeOnline());
    $('hm-ol').querySelector('.hm-scrim').addEventListener('click', () => this.closeOnline());
    tap($('btn-create'), () => { const OL = G.getOL(); this.closeOnline(); if (OL) OL.create(); });
    tap($('btn-join'), () => this.join());
    const inp = $('hs-code');
    inp.addEventListener('input', () => this.setCode(inp.value));
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); this.join(); } else if (e.key === 'Escape') this.closeOnline(); });
    inp.addEventListener('focus', () => this.setCode(inp.value)); inp.addEventListener('blur', () => this.setCode(inp.value));
    $('hs-boxes').addEventListener('click', () => inp.focus());
    $('hm-ol').addEventListener('click', (e) => { if (e.target.closest('#hs-boxes')) inp.focus(); });
    this.setCode('');
  },
  // 屏高：logo 栏（H<770 用 694 栏，≥770 用 844 栏）+ 明日预告（H≥800）
  place(H) { const m = this.hm || $('hm'); if (!m) return; m.classList.toggle('hA', H < 770); m.classList.toggle('hB', H >= 770); m.classList.toggle('hF', H >= 800); },
  openOnline() {
    const OL = this.G.getOL(); if (!OL || !OL.enabled) return;
    this.setCode(''); $('hs-code').value = ''; $('hm-ol').classList.remove('hidden');
    setTimeout(() => $('hs-code').focus({ preventScroll: true }), 60);
  },
  closeOnline() { $('hm-ol').classList.add('hidden'); $('hs-code').blur(); },
  setCode(v) {
    const s = Array.from(String(v).toUpperCase()).filter((ch) => /[0-9A-Z]/.test(ch)).slice(0, 4).join('');
    const inp = $('hs-code'); if (inp.value !== s) inp.value = s;
    const on = document.activeElement === inp;
    $('hs-boxes').querySelectorAll('i').forEach((b, i) => { b.textContent = s[i] || ''; b.classList.toggle('cur', on && i === Math.min(s.length, 3)); });
    $('btn-join').disabled = s.length < 4; this.code = s;
  },
  join() { if (this.code.length < 4) return; const OL = this.G.getOL(), c = this.code; this.closeOnline(); if (OL) OL.openJoin(c, true); }, // 加入失败时的提示仍在联机「加入房间」页（Online.showErr）
  refreshSound() {
    const on = this.G.sfx.on; $('btn-sound2').querySelector('.hm-t').textContent = on ? '声音 开' : '声音 关'; $('btn-sound2').querySelector('.hm-snd').classList.toggle('off', !on);
  },
  refresh() {
    const G = this.G, M = G.getMETA(), OL = G.getOL(), hm = this.hm, E = G.CFG.game.environment, laps = G.CFG.game.race.laps || 25;
    hm.classList.toggle('nometa', !M); hm.classList.toggle('noonline', !(OL && OL.enabled));
    const b = G.best(); $('hm-solo-sub').textContent = `${laps} 圈 · ${b ? `最佳 P${b.pos}` : '暂无记录'}`;
    this.refreshSound();
    if (!M) return;
    const mc = M.mc, d = mc.rollDay(); M.persist();
    const env = d.env, used = d.attempts.length, left = Math.max(0, 3 - used), info = mc.attemptInfo();
    $('hm-env').style.backgroundImage = `url(assets/ui/meta/env/weather_${env.weather}_16.png)`; // 16 art = 32 逻辑（2×）
    $('hm-sub').textContent = `${E.weatherTable[env.weather].label} · ${E.temperatureTable[env.temp].label} · ${left > 0 ? `今日剩 ${left} 次` : '今日已打满 · 可继续练习'}`;
    this.hm.querySelectorAll('.hm-lamp').forEach((el, i) => { const f = used > i ? 1 : [0, 2, 3][i]; el.style.backgroundPosition = `${-24 * f}px 0`; });
    $('btn-daily').querySelector('span').textContent = info.prize ? '开始今日挑战' : '练习赛';
    $('hm-dot-main').style.display = info.prize ? '' : 'none';
    $('hm-team-sub').textContent = `席位 ${mc.s.team.roster.length}/${mc.s.team.seats}`;
    $('hm-dot-team').style.display = (mc.s.pendingSettle || mc.s.wallet.scoutTickets > 0 || mc.s.wallet.breakthroughTickets > 0) ? '' : 'none';
    // 明日预告（H≥800 才显示）：复用 ui/meta/env/forecast_card_*
    const te = mc.tomorrowEnv(), rid = REC[te.weather] || REC[te.temp], sk = rid ? mc.skill(rid) : null;
    $('hm-fc').querySelector('.hm-fcbg').style.backgroundImage = `url(assets/ui/meta/env/forecast_card_${te.weather}_183x44.png)`;
    $('hm-fc-w').style.backgroundImage = `url(assets/ui/meta/env/weather_${te.weather}_32.png)`;
    $('hm-fc-t').textContent = `明日预告：${E.weatherTable[te.weather].label} · ${E.temperatureTable[te.temp].label}`;
    $('hm-fc-s').textContent = sk ? `推荐「${sk.name}」` : `约 ${te.tempC}°（±3°）`;
  },
};
