#!/usr/bin/env python3
"""一屏验收脚本（docs/meta_spec.md §19.8；OS-D14 由 notes/onescreen/onescreen_check.py 拷入并扩充）：无滚动 / 无溢出 / 字号下限。
比 notes 版多测：A35 首页 / 联机子面板 / 加载页、技能选择弹层、ⓘ 详情弹层、商店设施页、联赛 L1 分段 + 传奇榜分页、赛前准备、局内结算（每日挑战）、标题；给 --ws 时加测联机菜单 / 加入 / 大厅。
用法：python3 tools/onescreen_check.py [BASE=http://127.0.0.1:8793/] [OUT=./shots_after] [--ws ws://127.0.0.1:8797]  （先在 game/ 下 python3 -m http.server 8793）
退出码：0 全部通过；1 有失败项。失败项写入 OUT/report.json；每个界面 × 每个视口截一张图（隐藏调试条）。
视口矩阵 → 逻辑高度 H：375×667→694（最小）、360×640→694、390×844→844、430×932→846、360×840→910（最大）、1280×720 桌面→694。
"""
import sys, json, os
WS = None
if '--ws' in sys.argv: i = sys.argv.index('--ws'); WS = sys.argv[i + 1]; del sys.argv[i:i + 2]
from playwright.sync_api import sync_playwright
BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8793/'
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'shots_after')
os.makedirs(OUT, exist_ok=True)
VPS = [(375, 667, True), (360, 640, True), (390, 844, True), (430, 932, True), (360, 840, True), (1280, 720, False)]
CHECK = r'''(label) => {
  const out = {label, fails: [], info: {}};
  const app = document.querySelector('#app'), ar = app.getBoundingClientRect(), k = ar.width / 390;
  const body = document.querySelector('#m-body'), dlg = document.querySelector('.m-dlg'), settle = document.querySelector('.m-settle');
  out.info.H = app.clientHeight; out.info.scale = +k.toFixed(3);
  for (const el of document.querySelectorAll('#screen-meta *, #screen-result *, #screen-prerace *, #screen-online *, #screen-title *')) {
    const cs = getComputedStyle(el);
    if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1) out.fails.push({t: 'SCROLL', el: el.id || el.className, sh: el.scrollHeight, ch: el.clientHeight});
    if (['SELECT', 'TEXTAREA'].includes(el.tagName) && el.getBoundingClientRect().width) out.fails.push({t: 'NATIVE_SELECT', el: el.className});
  }
  if (body) { const br = body.getBoundingClientRect();
    for (const el of body.querySelectorAll('*')) { const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
      if (r.bottom > br.bottom + 0.5) { out.fails.push({t: 'BELOW_BODY', el: el.className, over: +(r.bottom - br.bottom).toFixed(1), txt: (el.textContent || '').slice(0, 10)}); break; }
      if (r.right > ar.right + 0.5 || r.left < ar.left - 0.5) { out.fails.push({t: 'OUT_X', el: el.className, txt: (el.textContent || '').slice(0, 10)}); break; } } }
  for (const el of [body, dlg, settle].filter(Boolean)) { const r = el.getBoundingClientRect(); if (r.bottom > ar.bottom + 0.5 || r.top < ar.top - 0.5) out.fails.push({t: 'HOST_OUTSIDE_APP', el: el.className}); }
  for (const el of document.querySelectorAll('#screen-meta .tx, #screen-meta .chip, #screen-meta button, #screen-meta .bench')) {
    const r = el.getBoundingClientRect(); if (!r.width) continue; const cs = getComputedStyle(el);
    if (cs.overflow === 'hidden' && (el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2) && (el.textContent || '').trim()) out.fails.push({t: 'TEXT_CLIPPED', el: el.className, txt: (el.textContent || '').slice(0, 14)}); }
  const ts = document.querySelector('#screen-title'); // A35 首页 / 加载页：可见元素不得伸出 #app（车冲线后的 #ld-car 在加载卡隐藏时不计）
  if (ts && !ts.classList.contains('hidden')) for (const el of ts.querySelectorAll('*')) { if (el.closest('.hidden') || getComputedStyle(el).display === 'none' || el.id === 'hm-bunting') continue; const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    if (r.right > ar.right + 0.6 || r.left < ar.left - 0.6 || r.bottom > ar.bottom + 0.6 || r.top < ar.top - 0.6) { out.fails.push({t: 'TITLE_OUT_OF_APP', el: el.id || el.className, txt: (el.textContent || '').slice(0, 10)}); break; } }
  let minf = 99, who = '';
  for (const el of document.querySelectorAll('#screen-meta *, #screen-result *, #screen-prerace *, #screen-online *, #screen-title *')) {
    if (el.closest('.hidden')) continue; if (parseFloat(getComputedStyle(el).fontSize) === 0) continue; // 美术烤字按钮（font-size:0 只留无障碍文本）
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue; const r = el.getBoundingClientRect(); if (!r.width) continue;
    let kk = 1, p = el; while (p && p.id !== 'app') { const t = getComputedStyle(p).transform; if (t && t !== 'none') kk *= new DOMMatrix(t).a; p = p.parentElement; }
    const f = parseFloat(getComputedStyle(el).fontSize) * kk * k; if (f < minf) { minf = f; who = (el.className || el.id) + ':' + (el.textContent || '').slice(0, 8); } }
  out.info.minFontPx = +minf.toFixed(2); out.info.minFontEl = who;
  if (minf < 9.0) out.fails.push({t: 'FONT_TOO_SMALL', px: +minf.toFixed(2), el: who});
  return out; }'''
FIX = r'''() => { const m = window.__meta, mc = m.mc, s = mc.s; s.wallet.cash = 9e6; s.wallet.scoutTickets = 3; s.wallet.breakthroughTickets = 2; s.team.seats = 8;
  const defs = m.D.drivers; let n = 0; for (const d of defs) { if (n >= 7) break; if (s.team.roster.some((r) => r.id === d.id)) continue; s.team.roster.push({id: d.id, lv: 3 + n, xp: 0, train: {weekKey: 0, weekCount: 0, pts: [0, 0, 0, 0, 0]}, revealed: false}); n++; }
  for (const k of m.M.skills.list) { s.skills[k.id] = s.skills[k.id] || {lv: 1}; }
  try { mc.equip(mc.active().id, 0, 'PS12'); } catch (e) {}
  try { mc.scout(); mc.lock(1); } catch (e) {} m.persist(); m.open('team'); }'''
LOADING = r'''() => { const B = window.__bootui, hm = document.getElementById('hm'); B.running = false; clearInterval(B.tipT); hm.classList.add('hm-boot'); hm.classList.remove('hm-fin');
  B.r = {config: 1, font: 1, art: 0.3, online_meta: 0}; B.finished = false; B.prog = B.shown = 0.5; B.run = 0; B.paint(); B.tipI = 3; B.showTip(true); B.draw(100); }'''
EXTRA_CSS = os.environ.get('EXTRA_CSS', '')  # 例：EXTRA_CSS='#app{flex:none}' 可模拟尚未合入的修复
results = []; bad = 0
def run(pg, label):
    global bad
    r = pg.evaluate(CHECK, label); results.append(r); bad += len(r['fails'])
    pg.add_style_tag(content='.m-debug{display:none!important}'); pg.screenshot(path=f"{OUT}/{label.replace(' ', '_')}.png")
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome' if os.path.exists('/usr/bin/google-chrome') else None)
    for (w, h, mob) in VPS:
        ctx = b.new_context(viewport={'width': w, 'height': h}, is_mobile=mob, has_touch=mob, device_scale_factor=2)
        ctx.add_init_script("try{localStorage.setItem('ar.ostip','1');localStorage.setItem('ar.tut','999')}catch(e){}")  # 截图不带首次提示 toast / 教程
        pg = ctx.new_page(); pg.goto(BASE + '?debug=1&tut=0', wait_until='networkidle'); pg.wait_for_function('window.__meta && document.body.classList.contains("booted")', timeout=20000)
        (EXTRA_CSS and (pg.add_style_tag(content=EXTRA_CSS), pg.evaluate("window.dispatchEvent(new Event('resize'))"))); tag = f'{w}x{h}'
        # A35 首页 / 联机子面板 / 加载页（定格）
        pg.wait_for_timeout(250); run(pg, f'{tag} home')
        pg.click('#btn-online'); pg.wait_for_timeout(350); pg.fill('#hs-code', 'K7'); run(pg, f'{tag} home-online-sheet'); pg.keyboard.press('Escape'); pg.wait_for_timeout(100)
        pg.evaluate(LOADING); pg.wait_for_timeout(120); run(pg, f'{tag} loading'); pg.evaluate("() => document.getElementById('hm').classList.remove('hm-boot')")
        pg.evaluate(FIX); pg.wait_for_timeout(250)
        run(pg, f'{tag} team')
        for t in ['race', 'league', 'scout', 'shop']:
            pg.click(f'.m-tab[data-tab={t}]'); pg.wait_for_timeout(150); run(pg, f'{tag} {t}')
        pg.click('.skcell >> nth=0'); pg.wait_for_timeout(100); run(pg, f'{tag} shop-selected')
        pg.click('.m-tab[data-tab=team]'); pg.click('#m-body .dcard'); pg.wait_for_timeout(150); run(pg, f'{tag} driver-dialog')
        pg.click('.m-dlg [data-a=pg][data-d="1"]'); pg.wait_for_timeout(100); run(pg, f'{tag} driver-dialog-p2')
        pg.evaluate("window.__meta.mc.s.team.roster.find(r => r.id === window.__meta.sheet.id).lv = 20; window.__meta.render()"); pg.click('.m-dlg [data-a=pick][data-slot="0"]'); pg.wait_for_timeout(100); run(pg, f'{tag} skill-picker')
        pg.click('.m-dlg .m-x'); pg.wait_for_timeout(100); pg.click('.m-dlg [data-a=info]'); pg.wait_for_timeout(100); run(pg, f'{tag} info-train')
        pg.click('.m-dlg .m-x'); pg.wait_for_timeout(100); pg.click('.m-dlg .m-x'); pg.wait_for_timeout(100)
        # v2.0d：A 级王牌横幅（弹层 430 → 458）+ ⓘ 全文
        pg.evaluate("() => { const m = window.__meta, s = m.mc.s; s.team.seats = 8; for (const id of ['DR028']) if (!m.mc.entry(id)) s.team.roster.push({id, lv: 30, xp: 0, bt: 0, train: {pts: [0,0,0,0,0], weekKey: null, weekCount: 0}, revealed: false}); m.mc.entry('DR028').lv = 30; m.openSheet({type: 'driver', id: 'DR028', back: null}); }"); pg.wait_for_timeout(150); run(pg, f'{tag} driver-dialog-ace')
        pg.click('.m-dlg [data-a=info][data-k=ace_DR028]'); pg.wait_for_timeout(100); run(pg, f'{tag} info-ace')
        pg.click('.m-dlg .m-x'); pg.wait_for_timeout(100); pg.click('.m-dlg .m-x'); pg.wait_for_timeout(100)
        pg.click('.m-tab[data-tab=scout]'); pg.click('[data-a=dex]'); pg.wait_for_timeout(100); run(pg, f'{tag} dex'); pg.click('.m-dlg .m-x')
        pg.click('.m-tab[data-tab=race]'); pg.click('[data-a=info][data-k=race]'); pg.wait_for_timeout(100); run(pg, f'{tag} info-race'); pg.click('.m-dlg .m-x')
        pg.click('.m-tab[data-tab=shop]'); pg.click('[data-a=seg][data-v=fac]'); pg.wait_for_timeout(100); run(pg, f'{tag} shop-facility')
        pg.evaluate("""() => { const m = window.__meta, L = m.mc.s.league; m.__bak = JSON.stringify(L); L.tier = 'L1'; L.stars = 9; L.lifetimeStars = 14; L.legend = {stars: 9, since: 0}; L.protectSeasons = 1;
          for (let i = 0; i < 14; i++) L.history.push({seasonKey: '2026-W' + (49 - i), tier: i % 3 ? 'L1' : 'L2', to: 'L1', moved: i % 3 ? 0 : 1, points: 60 + i, rank: 1 + i % 10, rewards: {}, days: 7}); m.lgTab = 'week'; m.tab = 'league'; m.render(); }"""); pg.wait_for_timeout(100); run(pg, f'{tag} league-L1')
        pg.click('[data-a=seg][data-v=legend]'); pg.wait_for_timeout(100); run(pg, f'{tag} league-legend')
        pg.click('[data-a=pg][data-k=lgd][data-d="1"]'); pg.wait_for_timeout(100); run(pg, f'{tag} league-legend-p2')
        pg.evaluate("() => { const m = window.__meta; Object.assign(m.mc.s.league, JSON.parse(m.__bak)); m.lgTab = 'week'; m.render(); }")
        pg.click('.m-tab[data-tab=league]'); pg.evaluate("document.querySelector('[data-a=dbg][data-k=week]').click()")
        try: pg.wait_for_selector('.m-settle', timeout=120000); pg.wait_for_timeout(250); run(pg, f'{tag} season-settle')
        except Exception as e: results.append({'label': f'{tag} season-settle', 'fails': [{'t': 'NO_SETTLE', 'err': str(e)[:60]}], 'info': {}}); bad += 1
        # 赛前准备 → 局内结算（每日挑战奖励块）→ 回标题
        try:
            pg.click('[data-a=settleok]'); pg.click('.m-tab[data-tab=race]'); pg.evaluate("window.__meta.mc.s.daily.attempts = []; window.__meta.render()")
            pg.click('#m-body [data-a=start]'); pg.wait_for_selector('#screen-prerace:not(.hidden)', timeout=8000); pg.wait_for_timeout(300); run(pg, f'{tag} prerace')
            pg.click('#btn-go'); pg.wait_for_timeout(500)
            pg.evaluate('() => { const g = window.__game, r = g.race; let n = 0; while (r.phase !== "done" && n++ < 200000) { if (r.phase === "race" && !r.launch.closed && r.raceT > 0.2) r.input({type:"launch"}); r.step(); g.metaHook && g.metaHook(r.events); r.drainEvents(); } }')
            pg.wait_for_selector('#screen-result:not(.hidden) .m-reward', timeout=30000); pg.wait_for_timeout(700); run(pg, f'{tag} result')
            pg.click('#btn-again'); pg.wait_for_selector('#screen-meta:not(.hidden) .m-tab', timeout=8000); pg.click('.m-tab[data-tab=team]'); pg.click('#screen-meta [data-a=homeask]'); pg.wait_for_timeout(100); run(pg, f'{tag} home-confirm'); pg.click('.m-dlg [data-a=home]'); pg.wait_for_timeout(400); run(pg, f'{tag} title')
        except Exception as e: results.append({'label': f'{tag} prerace/result', 'fails': [{'t': 'FLOW_ERR', 'err': str(e)[:120]}], 'info': {}}); bad += 1
        ctx.close()
        if WS:  # 联机各屏（大厅 / 房间）：只验一屏 + 字号，不跑整场
            ctx = b.new_context(viewport={'width': w, 'height': h}, is_mobile=mob, has_touch=mob, device_scale_factor=2); ctx.add_init_script("try{localStorage.setItem('ar.nick','小明');localStorage.setItem('ar.tut','999')}catch(e){}")
            pg = ctx.new_page(); pg.goto(BASE + '?tut=0&ws=' + WS, wait_until='domcontentloaded'); pg.wait_for_function('window.__online && document.body.classList.contains("booted")', timeout=30000); pg.wait_for_timeout(500)
            try:
                run(pg, f'{tag} ol-menu')
                # 先建房（「加入 → 返回」会改写地址栏把 ?ws= 去掉，之后再建房会连到页面同源 /ws）
                pg.click('#btn-online'); pg.wait_for_timeout(300); pg.click('#btn-create'); pg.wait_for_function("/^[0-9A-Z]{4}$/.test(document.getElementById('ol-room').textContent)", timeout=15000); pg.wait_for_timeout(300); run(pg, f'{tag} ol-lobby')
                pg.goto(BASE + '?tut=0&ws=' + WS, wait_until='domcontentloaded'); pg.wait_for_function('window.__online && document.body.classList.contains("booted")', timeout=30000); pg.wait_for_timeout(500)
                pg.click('#btn-online'); pg.wait_for_timeout(300); pg.fill('#hs-code', 'K7K9'); pg.click('#btn-join'); pg.wait_for_selector('#ol-join:not(.hidden)', timeout=5000); pg.wait_for_timeout(300); pg.fill('#ol-codeIn', 'K7'); run(pg, f'{tag} ol-join')
            except Exception as e: results.append({'label': f'{tag} online', 'fails': [{'t': 'FLOW_ERR', 'err': str(e)[:120]}], 'info': {}}); bad += 1
            ctx.close()
    b.close()
json.dump(results, open(f'{OUT}/report.json', 'w'), ensure_ascii=False, indent=1)
for r in results:
    kinds = sorted({f['t'] for f in r['fails']})
    print(f"{'PASS' if not r['fails'] else 'FAIL'}  {r['label']:34s} H={r['info'].get('H')} minFont={r['info'].get('minFontPx')}px  {','.join(kinds)}")
print('TOTAL FAILS', bad); sys.exit(1 if bad else 0)
