#!/usr/bin/env python3
"""UI 点击区重叠 / 遮挡自检（Playwright）。
遍历 标题 / 赛前 / 教程各步 / 起步灯 / 比赛中抽卡·技能·进站预约·即将进站·选胎·换胎！+A17 条 / 结算 等状态，多个视口：
  1) 每个可交互元素（button / 卡牌 / 技能键 / 积分榜 / 时机条面板…）取 5 个采样点做 elementFromPoint，点不到自己 = 被遮挡；
  2) 任意两个互不包含的可交互元素的命中区交集 > 4 px² 且交集中心被其中之一命中 = 重叠。
有任何遮挡 / 重叠 → 退出码 1。用法：python3 tools/ui_overlap_test.py --base http://127.0.0.1:8080/ [--shots DIR] [--quick]"""
import argparse, json, sys, os
from playwright.sync_api import sync_playwright

AUDIT_JS = r"""
() => {
  const SEL = 'button, #cards .card, #hand .skill:not(.empty), #standings, #pitGame, #launchPanel';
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
  const els = [...document.querySelectorAll(SEL)].filter((e) => {
    if (e.id === 'launchPanel') return false; // 面板本身只是容器（吞点击），按钮单独检测；遮挡由下层元素的采样点体现
    if (!vis(e)) return false;
    const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2;
  });
  const clip = (r) => ({ l: Math.max(r.left, app.left, 0), t: Math.max(r.top, app.top, 0), r: Math.min(r.right, app.right, W), b: Math.min(r.bottom, app.bottom, H) });
  // 模态层：教程遮罩 / 起步面板 / 换胎时机条面板是有意盖住下层按钮的（下层同时被压暗）。被它们盖住只记 info；
  // 但模态层自己的按钮（知道了 / 起步 / 换胎！）被任何别的东西盖住，或模态下层元素反而盖在模态按钮之上，都算真问题。
  const modal = (e) => !!(e && e.closest && e.closest('#tutorial, #launchPanel, #pitGame, .screen'));
  const topModal = (e) => !!(e && e.closest && e.closest('#tutorial, .screen')); // 教程遮罩 / 全屏页：可盖住任何东西（含起步面板）
  const rep = { occluded: [], overlaps: [], info: [], n: els.length, items: [] };
  const R = new Map();
  for (const e of els) {
    const c = clip(e.getBoundingClientRect()); if (c.r - c.l < 2 || c.b - c.t < 2) continue; R.set(e, c);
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


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--base', default='http://127.0.0.1:8080/'); ap.add_argument('--shots'); ap.add_argument('--quick', action='store_true')
    ap.add_argument('--vp', help='只跑某个视口名'); ap.add_argument('--tag', default=''); ap.add_argument('--json')
    a = ap.parse_args(); globals()['TAG'] = a.tag; allr, errs, bad = [], [], 0
    with sync_playwright() as pw:
        for vp in VIEWPORTS:
            if a.vp and a.vp != vp[0]: continue
            try: res, er = run_viewport(pw, a.base, vp, a.shots, a.quick)
            except Exception as e:
                print(f'✗ [{vp[0]}] 脚本异常：{str(e)[:300]}'); bad += 1; continue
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
