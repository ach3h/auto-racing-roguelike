#!/usr/bin/env python3
"""UI 点击区重叠 / 遮挡自检（Playwright）。
遍历 标题 / 赛前 / 教程各步 / 起步灯 / 比赛中抽卡·技能·进站预约·即将进站·选胎·换胎！+A17 条 / 结算 等状态，多个视口：
  1) 每个可交互元素（button / 卡牌 / 技能键 / 积分榜 / 时机条面板…）取 5 个采样点做 elementFromPoint，点不到自己 = 被遮挡；
  2) 任意两个互不包含的可交互元素的命中区交集 > 4 px² 且交集中心被其中之一命中 = 重叠。
有任何遮挡 / 重叠 → 退出码 1。用法：python3 tools/ui_overlap_test.py --base http://127.0.0.1:8080/ [--shots DIR] [--quick]"""
import argparse, json, sys, os
from playwright.sync_api import sync_playwright

LOADING_JS = """() => { const B = window.__bootui, hm = document.getElementById('hm'); B.running = false; clearInterval(B.tipT); hm.classList.add('hm-boot'); hm.classList.remove('hm-fin');
  B.r = {config: 1, font: 1, art: 0.3, online_meta: 0}; B.finished = false; B.prog = B.shown = 0.5; B.run = 0; B.paint(); B.tipI = 3; B.showTip(true); B.draw(100); }"""  # 启动加载页定格（A35）
AUDIT_JS = r"""
() => {
  const SEL = 'button, select, #screen-meta .dcard, #cards .card, #hand .skill:not(.empty), #standings, #pitGame, #launchPanel';
  const vis = (el) => {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.1) return false;
    }
    return getComputedStyle(el).pointerEvents !== 'none';
  };
  const W = window.innerWidth, H = window.innerHeight;
  const app = document.getElementById('app').getBoundingClientRect();
  const name = (e) => e ? (e.id ? '#' + e.id : (e.className && typeof e.className === 'string' ? e.tagName.toLowerCase() + '.' + e.className.trim().split(/\s+/).join('.') : e.tagName.toLowerCase())) : 'null';
  // v2.0 局外界面：有全屏弹层（车手详情 / 赛季结算 / 模拟广告）时，只检测弹层内的元素；#m-body 内元素按滚动容器可视区裁剪
  const cover = document.querySelector('.m-modal, .m-settle, .meta-ad, #hm-ol:not(.hidden)'); // A35：首页联机子面板打开时，只检测面板内元素（下层首页键被压暗）
  const els = [...document.querySelectorAll(SEL)].filter((e) => {
    if (cover && !cover.contains(e)) return false;
    if (e.id === 'launchPanel') return false; // 面板本身只是容器（吞点击），按钮单独检测；遮挡由下层元素的采样点体现
    if (!vis(e)) return false;
    const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2;
  });
  const mb = document.getElementById('m-body') ? document.getElementById('m-body').getBoundingClientRect() : null;
  const clip = (r, e) => { const c = { l: Math.max(r.left, app.left, 0), t: Math.max(r.top, app.top, 0), r: Math.min(r.right, app.right, W), b: Math.min(r.bottom, app.bottom, H) };
    if (mb && e && e.closest('#m-body')) { c.l = Math.max(c.l, mb.left); c.t = Math.max(c.t, mb.top); c.r = Math.min(c.r, mb.right); c.b = Math.min(c.b, mb.bottom); } return c; };
  // 模态层：教程遮罩 / 起步面板 / 换胎时机条面板是有意盖住下层按钮的（下层同时被压暗）。被它们盖住只记 info；
  // 但模态层自己的按钮（知道了 / 起步 / 换胎！）被任何别的东西盖住，或模态下层元素反而盖在模态按钮之上，都算真问题。
  const modal = (e) => !!(e && e.closest && e.closest('#tutorial, #launchPanel, #pitGame, .screen, #ol-modal'));
  const topModal = (e) => !!(e && e.closest && e.closest('#tutorial, .screen, #ol-modal')); // 教程遮罩 / 全屏页 / 联机断线弹窗：可盖住任何东西（含起步面板）
  const rep = { occluded: [], overlaps: [], info: [], n: els.length, items: [] };
  const R = new Map();
  for (const e of els) {
    const c = clip(e.getBoundingClientRect(), e); if (c.r - c.l < 2 || c.b - c.t < 2) continue; R.set(e, c);
    rep.items.push(name(e));
    const pts = [[.5, .5], [.15, .2], [.85, .2], [.15, .8], [.85, .8]], bad = [];
    for (const [fx, fy] of pts) {
      const x = c.l + (c.r - c.l) * fx, y = c.t + (c.b - c.t) * fy, top = document.elementFromPoint(x, y);
      if (!top || !(e === top || e.contains(top))) bad.push(name(top));
    }
    // 一半以上的采样点被别的元素盖住 → 实际点不到
    if (bad.length >= 3) {
      const tops = pts.map(([fx, fy]) => document.elementFromPoint(c.l + (c.r - c.l) * fx, c.t + (c.b - c.t) * fy));
      const o = { el: name(e), by: [...new Set(bad)], blocked: bad.length + '/5' };
      ((!modal(e) && tops.every((t) => modal(t) || e.contains(t))) || (modal(e) && tops.every((t) => topModal(t) || e.contains(t)) && !topModal(e)) ? rep.info : rep.occluded).push(o);
    }
  }
  const list = [...R.keys()];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i], b = list[j]; if (a.contains(b) || b.contains(a)) continue;
    const A = R.get(a), B = R.get(b), l = Math.max(A.l, B.l), t = Math.max(A.t, B.t), r = Math.min(A.r, B.r), bt = Math.min(A.b, B.b);
    if (r - l < 1 || bt - t < 1 || (r - l) * (bt - t) < 4) continue;
    const top = document.elementFromPoint((l + r) / 2, (t + bt) / 2);
    if (top && (a.contains(top) || b.contains(top))) {
      const win = a.contains(top) ? a : b, lose = win === a ? b : a;
      if ((modal(win) && !modal(lose)) || (topModal(win) && !topModal(lose))) { rep.info.push({ el: name(lose), by: [name(win)], blocked: '重叠（模态层有意盖住）' }); continue; }
      rep.overlaps.push({ a: name(a), b: name(b), area: Math.round((r - l) * (bt - t)), at: [Math.round(l), Math.round(t), Math.round(r), Math.round(bt)], winner: name(win) });
    }
  }
  return rep;
}
"""

TAG = ''
VIEWPORTS = [('390x844', 390, 844, True), ('375x667', 375, 667, True), ('360x780', 360, 780, True), ('430x932', 430, 932, True),
             ('desktop1440x900', 1440, 900, False), ('landscape844x390', 844, 390, True)]


TUT_JS = r"""() => {
  const out = [], box = document.getElementById('tut-box').getBoundingClientRect(), sp = document.getElementById('tut-spot'), app = document.getElementById('app').getBoundingClientRect();
  if (box.left < app.left - 1 || box.right > app.right + 1 || box.top < app.top - 1 || box.bottom > app.bottom + 1) out.push('说明卡超出画面');
  if (getComputedStyle(sp).display !== 'none') { const r = sp.getBoundingClientRect(); const ix = Math.min(r.right, box.right) - Math.max(r.left, box.left), iy = Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top); if (ix > 2 && iy > 2) out.push('说明卡盖住了高亮目标'); if (r.width < 8 || r.height < 8) out.push('高亮区过小'); }
  if (/[{}]/.test(document.getElementById('tutorial').textContent)) out.push('文案里还有未替换的 {占位符}');
  return out; }"""


class Run:
    def __init__(self, pw, base, vp, shots, tag=''):
        self.name, w, h, touch = vp; self.base = base; self.shots = shots; self.res = []; self.errs = []
        self.b = pw.chromium.launch(executable_path='/usr/bin/google-chrome') if os.path.exists('/usr/bin/google-chrome') else pw.chromium.launch()
        self.ctx = self.b.new_context(viewport={'width': w, 'height': h}, is_mobile=touch, has_touch=touch, device_scale_factor=2 if touch else 1)
        self.tag = tag

    def newpage(self, q):
        pg = self.ctx.new_page(); self.pg = pg
        pg.on('console', lambda m: self.errs.append(f'{m.type}: {m.text}') if m.type == 'error' else None)
        pg.on('pageerror', lambda e: self.errs.append(f'pageerror: {e}'))
        pg.on('response', lambda r: self.errs.append(f'{r.status} {r.url}') if r.status >= 400 else None)
        pg.goto(self.base + q); pg.wait_for_selector('body.ready', timeout=90000); pg.wait_for_timeout(300)
        return pg

    def audit(self, label):
        self.pg.wait_for_timeout(180)
        r = self.pg.evaluate(AUDIT_JS); r['state'] = label; r['vp'] = self.name; self.res.append(r)
        if self.shots and (r['occluded'] or r['overlaps'] or os.environ.get('ALLSHOTS')):
            os.makedirs(self.shots, exist_ok=True)
            self.pg.screenshot(path=f"{self.shots}/{self.tag}{self.name}_{label}.png")
        return r

    def ev(self, js): return self.pg.evaluate(js)
    def step(self, n): self.ev(f'(()=>{{const r=window.__game.race; for(let i=0;i<{n};i++) r.step(); r.drainEvents&&0;}})()')
    def until(self, cond, maxn=60000):
        return self.ev(f'(()=>{{const r=window.__game.race; for(let i=0;i<{maxn};i++){{ if({cond}) return true; r.step(); }} return false;}})()')
    def close(self): self.b.close()


def run_viewport(pw, base, vp, shots, quick=False):
    R = Run(pw, base, vp, shots, TAG)
    # ---- A. 首次进入（教程）----
    pg = R.newpage('?seed=7'); R.ev("localStorage.clear()"); pg = R.newpage('?seed=7')
    R.audit('title')
    pg.click('#btn-online'); pg.wait_for_timeout(350); R.audit('title_online_sheet'); pg.fill('#hs-code', 'K7K9'); R.audit('title_online_sheet_code'); pg.keyboard.press('Escape'); pg.wait_for_timeout(120)
    pg.evaluate(LOADING_JS); pg.wait_for_timeout(120); R.audit('loading'); pg.evaluate("document.getElementById('hm').classList.remove('hm-boot')")
    pg.click('#btn-start'); pg.wait_for_timeout(300); R.audit('prerace')
    pg.click('#btn-go'); pg.wait_for_timeout(500)
    k = 0
    while pg.evaluate("!document.getElementById('tutorial').classList.contains('hidden')") and k < 20:
        R.audit(f'tutorial_{k}')
        L = pg.evaluate(TUT_JS)   # 教程说明卡：必须完整在画面内、不与高亮目标重叠、文案占位符都已替换
        for msg in L: R.res[-1]['occluded'].append({'el': '#tut-box', 'by': [msg], 'blocked': 'layout'})
        if pg.evaluate("document.getElementById('tut-next') && getComputedStyle(document.getElementById('tut-next')).display!=='none'"):
            try: pg.click('#tut-next', timeout=1500)
            except Exception:
                R.res[-1]['occluded'].append({'el': '#tut-next（教程按钮真实点击失败）', 'by': ['click timeout'], 'blocked': 'click'})
                pg.evaluate("document.getElementById('tut-next').click()")
        else: break
        k += 1; pg.wait_for_timeout(250)
    R.ctx.close() if False else None
    # ---- A2. 标题页「玩法教程」入口：能打开、能逐步点完、能跳过并回到标题 ----
    pg = R.newpage('?seed=7'); pg.click('#btn-tut'); pg.wait_for_timeout(400)
    ok = pg.evaluate("!document.getElementById('tutorial').classList.contains('hidden')")
    if not ok: R.res.append({'occluded': [{'el': '#btn-tut', 'by': ['教程没打开'], 'blocked': 'click'}], 'overlaps': [], 'info': [], 'n': 0, 'items': [], 'state': 'title_tutorial', 'vp': R.name})
    else:
        R.audit('title_tutorial_0'); pg.click('#tut-next'); pg.wait_for_timeout(200); R.audit('title_tutorial_1'); pg.click('#tut-skip'); pg.wait_for_timeout(500)
        back = pg.evaluate("!document.getElementById('screen-title').classList.contains('hidden') && document.getElementById('tutorial').classList.contains('hidden')")
        if not back: R.res[-1]['occluded'].append({'el': '#tut-skip', 'by': ['跳过后没回到标题'], 'blocked': 'flow'})
    # ---- B. 比赛各状态（跳过教程，暂停后手动推进）----
    pg = R.newpage('?seed=7&tut=0')
    pg.click('#btn-start'); pg.click('#btn-go'); pg.wait_for_timeout(500)
    R.audit('lights')
    R.ev('window.__game.paused = true')
    R.until("r.phase!=='lights' && r.lightsT-r.greenAt>0.05"); R.audit('launch_go')
    R.ev("window.__game.race.input({type:'launch'})"); R.step(30); R.audit('launch_done')
    R.until("r.raceT>3"); R.audit('race_idle')
    R.ev("window.__game.race.draw.points=999")
    R.ev("window.__game.race.input({type:'draw'})"); R.step(2); R.audit('offer')
    # 抽到技能牌：直到手牌 ≥3 张
    R.ev("""(()=>{const r=window.__game.race; for(let k=0;k<60&&r.build.hand.length<3;k++){ r.draw.points=999; r.draw.drawsThisLap=0; r.input({type:'draw'}); r.step(2);
        if(!r.draw.offer) continue; let i=r.draw.offer.cards.findIndex(c=>c.type==='skill'); if(i<0) i=0; r.input({type:'pick', i}); r.step(2);} r.draw.offer=null; })()""")
    R.step(70); R.audit('hand_skills')
    R.ev("window.__game.race.draw.points=999; window.__game.race.draw.drawsThisLap=0; window.__game.race.input({type:'draw'})"); R.step(2); R.audit('offer_with_hand')
    R.ev("window.__game.race.input({type:'skip'})"); R.step(2)
    R.ev("window.__game.race.input({type:'pit'})"); R.step(2); R.audit('pit_booked')
    R.until("r.pitWarn()!=null && r.pitWarn()<1.2"); R.audit('pit_warn_banner')
    R.until("r.pit.state==='choose'"); R.audit('tire_choice')
    R.ev("window.__game.race.input({type:'tire', c:'M'})"); R.step(20); R.audit('pit_lane_approach')
    R.until("r.pitGame && r.pitGame.sweeping", 3000); R.step(10); R.audit('pit_sweep')
    R.ev("window.__game.race.input({type:'pitTap'})"); R.step(6); R.audit('pit_result')
    R.until("!r.player.inPit", 3000); R.step(70); R.audit('after_pit')
    # 声音 / 积分榜折叠
    pg.click('#standings'); R.audit('standings_collapsed')
    if not quick:
        R.ev("(()=>{const g=window.__game; g.paused=false; const r=g.race; for(let i=0;i<200000&&!r.player.finished;i++) r.step();})()")
        pg.wait_for_selector('#screen-result:not(.hidden)', timeout=30000); pg.wait_for_timeout(600); R.audit('result')
        pg.click('#btn-home'); pg.wait_for_timeout(500); R.audit('title_after')
        R.ev("window.__game.screen") 
    out = (R.res, R.errs); R.close(); return out


REWARD_JS = r"""() => {
  const rw = document.querySelector('.m-reward'); if (!rw) return ['没有奖励面板'];
  const a = rw.getBoundingClientRect(), out = [];
  const hit = (sel, label) => { for (const e of document.querySelectorAll(sel)) { const r = e.getBoundingClientRect(); if (r.width < 2) continue; if (Math.min(a.right, r.right) - Math.max(a.left, r.left) > 2 && Math.min(a.bottom, r.bottom) - Math.max(a.top, r.top) > 2) out.push('奖励面板盖住' + label); } };
  hit('#res-build .sl', '构筑条'); hit('#btn-again, #btn-home', '结算按钮'); hit('#res-stats', '统计表'); hit('#res-badge', '徽章'); hit('#res-podium .pn', '领奖台');
  const st = document.getElementById('res-stats').getBoundingClientRect(); if (a.top < st.bottom - 1) out.push('奖励面板压住统计表（' + Math.round(a.top - st.bottom) + 'px）');
  const ap = document.getElementById('app').getBoundingClientRect(); if (a.left < ap.left - 1 || a.right > ap.right + 1 || a.bottom > ap.bottom + 1) out.push('奖励面板超出画面');
  if (rw.scrollHeight > rw.clientHeight + 1) out.push('奖励面板文字溢出');
  return out; }"""

SEED_META_JS = r"""() => { const m = window.__meta; const mc = m.mc, s = mc.s; s.wallet.cash = 90000; s.wallet.scoutTickets = 2; s.wallet.breakthroughTickets = 2; s.wallet.trophies = 3;
  const r = mc.active(); r.xp = 5000; for (let i = 0; i < 16; i++) mc.levelUp(r.id);
  for (const id of ['PS12', 'PS05', 'ES01', 'PS03', 'PS07', 'ES04']) mc.buySkill(id); mc.buySkill('PS12'); mc.equip(r.id, 0, 'PS12'); mc.equip(r.id, 1, 'ES01');
  mc.scout(); mc.lock(1); mc.scout(); mc.sign(0); mc.train(r.id, 1); mc.expandSeat(); mc.upgradeRepair(); m.persist(); return true; }"""


def run_meta(pw, base, vp, shots):
    """v2.0 局外界面：五标签（各含滚动到底）/ 车手详情 / 赛前准备 / 奖励面板 / 赛季结算卡 / 模拟广告；调试条关闭（无 ?debug=1）。"""
    R = Run(pw, base, vp, shots, TAG + 'meta_')
    pg = R.newpage('?seed=7&tut=0'); R.ev('localStorage.clear()'); pg = R.newpage('?seed=7&tut=0')
    pg.wait_for_function('window.__meta', timeout=30000)
    R.audit('meta_title')
    if pg.evaluate("!!document.querySelector('.m-debug')"): R.res[-1]['occluded'].append({'el': '.m-debug', 'by': ['调试条在非 debug 下出现'], 'blocked': 'flow'})
    R.ev(SEED_META_JS)
    pg.click('#btn-meta'); pg.wait_for_selector('#screen-meta:not(.hidden) .m-tab', timeout=5000); pg.wait_for_timeout(300)
    if pg.evaluate("!!document.querySelector('.m-debug')"): R.res.append({'occluded': [{'el': '.m-debug', 'by': ['调试条在非 debug 下出现'], 'blocked': 'flow'}], 'overlaps': [], 'info': [], 'n': 0, 'items': [], 'state': 'meta_debug_off', 'vp': R.name})
    def scroll_audit(label):
        R.audit(label); pg.evaluate("document.getElementById('m-body').scrollTop = 99999"); R.audit(label + '_bottom'); pg.evaluate("document.getElementById('m-body').scrollTop = 0")
    for t in ['team', 'race', 'league', 'scout', 'shop']:
        pg.click(f'.m-tab[data-tab={t}]'); pg.wait_for_timeout(150); scroll_audit('meta_' + t)
    pg.click('.m-tab[data-tab=team]'); pg.click('#screen-meta #m-body .dcard'); pg.wait_for_timeout(200); R.audit('meta_driver_detail')
    pg.evaluate("document.querySelector('.m-dlg').scrollTop = 99999"); R.audit('meta_driver_detail_bottom')
    pg.click('.m-dlg .m-x')
    # v2.0d：A 级王牌横幅弹层 + 联赛 L1 本周星条 / 传奇榜页
    pg.evaluate("() => { const m = window.__meta, s = m.mc.s; m.__bakT = JSON.stringify(s.team); m.__bakL = JSON.stringify(s.league); s.team.seats = 8; if (!m.mc.entry('DR028')) s.team.roster.push({id: 'DR028', lv: 30, xp: 0, bt: 0, train: {pts: [0,0,0,0,0], weekKey: null, weekCount: 0}, revealed: false}); m.openSheet({type: 'driver', id: 'DR028', back: null}); }"); pg.wait_for_timeout(200); R.audit('meta_driver_ace')
    pg.click('.m-dlg .m-x')
    pg.evaluate("() => { const m = window.__meta, L = m.mc.s.league; L.tier = 'L1'; L.stars = 7; L.legend = null; m.tab = 'league'; m.lgTab = 'week'; m.render(); }"); pg.wait_for_timeout(150); R.audit('meta_league_L1_stars')
    pg.evaluate("() => { const m = window.__meta, L = m.mc.s.league; L.stars = 12; L.legend = {stars: 12, since: 'x'}; m.lgTab = 'legend'; m.render(); }"); pg.wait_for_timeout(150); R.audit('meta_league_legend')
    pg.evaluate("() => { const m = window.__meta, s = m.mc.s; Object.assign(s.team, JSON.parse(m.__bakT)); Object.assign(s.league, JSON.parse(m.__bakL)); m.lgTab = 'week'; m.tab = 'team'; m.render(); }")
    pg.click('.m-tab[data-tab=race]'); pg.click('[data-a=prep][data-k=partPack]'); pg.wait_for_timeout(200); scroll_audit('meta_race_prep')
    pg.click('[data-a=start]'); pg.wait_for_selector('#screen-prerace:not(.hidden)', timeout=5000); pg.wait_for_timeout(300); R.audit('meta_prerace')
    pg.click('#btn-go'); pg.wait_for_timeout(800); R.audit('meta_race_start')
    R.ev('() => 0'); pg.evaluate('() => { const g = window.__game, r = g.race; let n = 0; while (r.phase !== "done" && n++ < 200000) { if (r.phase === "race" && !r.launch.closed && r.raceT > 0.2) r.input({type:"launch"}); r.step(); g.metaHook && g.metaHook(r.events); r.drainEvents(); } }')
    pg.wait_for_selector('#screen-result:not(.hidden) .m-reward', timeout=30000); pg.wait_for_timeout(700); R.audit('meta_result_reward')
    for msg in pg.evaluate(REWARD_JS): R.res[-1]['occluded'].append({'el': '.m-reward', 'by': [msg], 'blocked': 'layout'})
    pg.click('#btn-again'); pg.wait_for_selector('#screen-meta:not(.hidden) .m-tab', timeout=5000)
    pg.click('.m-tab[data-tab=race]'); pg.click('[data-a=start]'); pg.wait_for_selector('.meta-ad', timeout=5000); pg.wait_for_timeout(300); R.audit('meta_mock_ad')
    pg.click('#ad-close'); pg.wait_for_timeout(200)
    pg.click('.m-tab[data-tab=league]'); pg.evaluate("window.__meta.debugAct('week')"); pg.wait_for_selector('.m-settle', timeout=240000); pg.wait_for_timeout(300); R.audit('meta_season_settle')
    pg.click('[data-a=settleok]'); pg.wait_for_timeout(200); scroll_audit('meta_league_after')
    pg.click('.m-tab[data-tab=team]'); pg.click('#screen-meta [data-a=homeask]'); pg.wait_for_timeout(150); R.audit('meta_home_confirm'); pg.click('.m-dlg [data-a=home]'); pg.wait_for_timeout(400); R.audit('meta_back_title')
    out = (R.res, R.errs); R.close(); return out


def run_online(pw, base, ws, vp, shots):
    """v1.4 联机各状态：菜单三键 + 昵称条 / 加入（输入中、报错）/ 大厅（等人、双人、已准备）/ 赛中（灯、起步后、网络条、断线弹窗）/ 结算。需本机房间服务器（--ws）。"""
    q = '&ws=' + ws
    A = Run(pw, base, vp, shots, TAG + 'ol_'); B = Run(pw, base, vp, None, TAG + 'olB_')
    for X, nick in ((A, '小明'), (B, '阿强')): X.ctx.add_init_script("try{localStorage.setItem('ar.nick','%s');localStorage.setItem('ar.tut','999')}catch(e){}" % nick)
    pa = A.newpage('?tut=0' + q); pa.wait_for_function('window.__online', timeout=30000)
    A.audit('ol_menu')
    pa.click('#btn-online'); pa.wait_for_timeout(300); pa.fill('#hs-code', 'K7'); A.audit('ol_join_typing')   # A35：联机子面板里输房间号
    pa.fill('#hs-code', 'ZZZZ'); pa.click('#btn-join'); pa.wait_for_selector('#ol-join:not(.hidden)', timeout=5000); pa.wait_for_function("document.getElementById('ol-err').classList.contains('on')", timeout=10000); A.audit('ol_join_error')
    pa.click('#ol-join .ol-back'); pa.wait_for_timeout(400)
    pa.click('#btn-online'); pa.wait_for_timeout(300); pa.click('#btn-create'); pa.wait_for_function("/^[0-9A-Z]{4}$/.test(document.getElementById('ol-room').textContent)", timeout=15000); A.audit('ol_lobby_alone')
    code = pa.inner_text('#ol-room')
    pb = B.newpage(f'?tut=0&room={code}' + q); pb.wait_for_function("document.querySelectorAll('#ol-cards .card.mine').length>0", timeout=15000)
    pa.wait_for_function("document.querySelectorAll('#ol-cards .card .nm').length===2", timeout=10000); A.audit('ol_lobby_two'); B.pg = pb; B.audit('ol_lobby_guest')
    pb.click('#ol-main'); pa.wait_for_function("!document.getElementById('ol-main').disabled", timeout=10000); A.audit('ol_lobby_ready')
    pa.click('#ol-main')
    for p in (pa, pb): p.wait_for_function("document.body.classList.contains('online') && window.__game.screen==='race'", timeout=45000)
    pb.evaluate('window.__online.bot = true'); pa.wait_for_timeout(1500); A.audit('ol_race_lights')
    pa.wait_for_function("window.__game.race.phase==='race'", timeout=30000); pa.wait_for_timeout(200); pa.click('#btn-launch'); pa.evaluate('window.__online.bot = true')
    pa.wait_for_timeout(3000); A.audit('ol_race')
    pa.evaluate("document.getElementById('ol-bar').classList.remove('hidden'); document.body.classList.add('olbar')"); A.audit('ol_race_netbar')
    A.ctx.set_offline(True); pa.evaluate("window.__online.client.t && window.__online.client.t.ws && window.__online.client.t.ws.close()")
    pa.wait_for_function("window.__online.client.st==='reconnecting' || window.__online.client.st==='lost'", timeout=45000); pa.wait_for_selector('#ol-modal:not(.hidden)', timeout=10000); A.audit('ol_disconnect_modal')
    A.ctx.set_offline(False)
    try: pa.click('#ol-reconnect', timeout=4000)   # 恢复网络后客户端常已自动重连（弹窗收起，按钮不再可点）：点不到就直接等 racing（基线 9b432d8 同样如此，非 T-8 回归）
    except Exception: pass
    pa.wait_for_function("window.__online.client.st==='racing'", timeout=30000)
    pa.wait_for_selector('#ol-result:not(.hidden)', timeout=400000); pa.wait_for_timeout(500); A.audit('ol_result')
    A.errs = [e for e in A.errs if 'WebSocket connection to' not in e and 'ERR_INTERNET_DISCONNECTED' not in e]
    out = (A.res, A.errs + B.errs); A.close(); B.close(); return out


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--base', default='http://127.0.0.1:8080/'); ap.add_argument('--shots'); ap.add_argument('--quick', action='store_true')
    ap.add_argument('--vp', help='只跑某个视口名'); ap.add_argument('--ws', help='v1.4：本机房间服务器地址（如 ws://127.0.0.1:8797），给出则加测联机菜单 / 加入 / 大厅 / 赛中 / 结算'); ap.add_argument('--online-only', action='store_true'); ap.add_argument('--no-meta', action='store_true'); ap.add_argument('--tag', default=''); ap.add_argument('--json')
    a = ap.parse_args(); globals()['TAG'] = a.tag; allr, errs, bad = [], [], 0
    with sync_playwright() as pw:
        for vp in VIEWPORTS:
            if a.vp and a.vp != vp[0]: continue
            try:
                res, er = ([], []) if a.online_only else run_viewport(pw, a.base, vp, a.shots, a.quick)
                if not a.online_only and not a.no_meta: r3, e3 = run_meta(pw, a.base, vp, a.shots); res += r3; er += e3
            except Exception as e:
                print(f'✗ [{vp[0]}] 脚本异常：{str(e)[:300]}'); bad += 1; continue
            if a.ws:
                try: r2, e2 = run_online(pw, a.base, a.ws, vp, a.shots); res += r2; er += e2
                except Exception as e: print(f'✗ [{vp[0]}] 联机脚本异常：{str(e)[:300]}'); bad += 1
            allr += res; errs += [f'[{vp[0]}] {x}' for x in er]
            nb = sum(1 for r in res if r['occluded'] or r['overlaps'])
            print(f'{"✗" if nb else "✓"} [{vp[0]}] {len(res)} 个状态，{sum(r["n"] for r in res)} 个可交互元素采样，{nb} 个状态有遮挡/重叠')
    for r in allr:
        for o in r['occluded']: print(f"  遮挡  [{r['vp']}] {r['state']}: {o['el']} 被 {o['by']} 盖住（{o['blocked']}）"); bad += 1
        for o in r['overlaps']: print(f"  重叠  [{r['vp']}] {r['state']}: {o['a']} × {o['b']} 面积 {o['area']}px² @ {o['at']}，交集处由 {o['winner']} 响应"); bad += 1
    if errs: print('控制台错误 / 404：'); [print('  ', e) for e in sorted(set(errs))[:20]]; bad += len(errs)
    if a.json: json.dump(allr, open(a.json, 'w'), ensure_ascii=False, indent=1)
    print('PASS' if not bad else f'FAIL（{bad} 项）'); sys.exit(1 if bad else 0)


if __name__ == '__main__': main()
