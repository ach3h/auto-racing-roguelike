#!/usr/bin/env python3
"""A35 启动加载页 / 首页 / 联机子面板：元素矩形与 assets/ui/boot_menu/boot_menu_ui.json 的 layout 逐项核对（逻辑 px，容差 0.5）。
H = 694 / 844 两套设计基准全部核对；另测 H = 760 / 800 / 910：底部块 / 加载卡 / 联机面板都应贴屏底 36（块高不变），明日预告仅 H≥800 显示，logo 取 694 栏（H<770）或 844 栏。
用法：python3 tools/boot_layout_check.py [BASE=http://127.0.0.1:8793/]；有不符 → 退出码 1。"""
import sys, json, os
from playwright.sync_api import sync_playwright
BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8793/'
J = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'ui', 'boot_menu', 'boot_menu_ui.json')))
RECT = "(sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(), a = document.getElementById('hm').getBoundingClientRect(); return [r.left - a.left, r.top - a.top, r.width, r.height, getComputedStyle(e).display]; }"
LOADING = r'''() => { const B = window.__bootui, hm = document.getElementById('hm'); B.running = false; clearInterval(B.tipT); hm.classList.add('hm-boot'); hm.classList.remove('hm-fin'); B.r = {config: 1, font: 1, art: 0.3, online_meta: 0}; B.finished = false; B.prog = B.shown = 0.5; B.run = 0; B.paint(); B.draw(100); }'''
bad = []; n = 0
def chk(pg, label, sel, want, tol=0.5, size=True):
    global n; n += 1
    got = pg.evaluate(RECT, sel)
    if not got: bad.append(f'{label} {sel} 不存在'); return
    w = list(want) + ([] if len(want) == 4 else [])
    for i in range(4 if size else 2):
        if want[i] is None: continue
        if abs(got[i] - want[i]) > tol: bad.append(f'{label} {sel}: 实际 {[round(v, 1) for v in got[:4]]} ≠ 期望 {want}'); return
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome')
    for H in (694, 760, 800, 844, 910):
        ctx = b.new_context(viewport={'width': 390, 'height': H}, device_scale_factor=1); ctx.add_init_script("localStorage.setItem('ar.ostip','1');localStorage.setItem('ar.tut','999')")
        pg = ctx.new_page(); pg.goto(BASE, wait_until='networkidle'); pg.wait_for_function('document.body.classList.contains("booted")', timeout=30000); pg.wait_for_timeout(300)
        design = 694 if H < 770 else 844; D = str(design); dH = H - design   # 与设计基准的差：底部块贴屏底 → 整体平移 dH；logo / 发车线用设计栏的 y
        home, load, sheet = J['layout']['home'][D], J['layout']['loading'][D], J['layout']['online_sheet'][D]
        tag = f'H={H}'
        # logo / 副标语 / 发车线：按设计栏（H<770 → 694 栏，≥770 → 844 栏），不随 H 平移
        chk(pg, tag, '#hm-logo', [home['logo']['art_xy'][0] * 2, home['logo']['art_xy'][1] * 2, 380, 84])
        chk(pg, tag, '#hm-plate', [home['tagline_plate']['art_xy'][0] * 2, home['tagline_plate']['art_xy'][1] * 2, 242, 28])
        chk(pg, tag, '#hm-line', [home['start_line']['art_xy'][0] * 2, home['start_line']['art_xy'][1] * 2, 88, 12])
        # 底部块：y 整体 + dH
        def Y(r): return [r[0], r[1] + dH, r[2], r[3]]
        c = home['challenge_card']
        chk(pg, tag, '#hm-main', Y(c['rect'])); chk(pg, tag, '#btn-daily', Y(c['btn']['rect']))
        chk(pg, tag, '#hm-env', [c['env_icon']['art_xy'][0] * 2, c['env_icon']['art_xy'][1] * 2 + dH, 32, 32])
        for i, (sel, lm) in enumerate(zip(['#btn-meta', '#btn-start', '#btn-online'], home['tiles'])):
            chk(pg, tag, sel, Y(lm['rect']))
        u = home['util']; chk(pg, tag, '#nickChip', Y(u['nick']['rect'])); chk(pg, tag, '#btn-sound2', Y(u['sound']['rect'])); chk(pg, tag, '#btn-tut', Y(u['help']['rect']))
        f = home['footer']; chk(pg, tag, '#hm-footer i', Y(f['plate_rect']))
        want_fc = H >= 800; got_fc = pg.evaluate(RECT, '#hm-fc'); n += 1
        if want_fc != (got_fc[4] != 'none'): bad.append(f'{tag} 明日预告显示 {got_fc[4] != "none"} ≠ 期望 {want_fc}')
        if want_fc and '844' in J['layout']['home']: chk(pg, tag, '#hm-fc', [12, J['layout']['home']['844']['forecast']['rect'][1] + dH, 366, 88])
        # 联机子面板
        pg.click('#btn-online'); pg.wait_for_timeout(450)
        chk(pg, tag, '#hm-sheet', Y(sheet['sheet']['rect'])); chk(pg, tag, '#hs-close', Y(sheet['close']['rect'])); chk(pg, tag, '#btn-create', Y(sheet['create_btn']['rect'])); chk(pg, tag, '#btn-join', Y(sheet['join_btn']['rect']))
        for i, r in enumerate(sheet['code_boxes']['rects']): chk(pg, tag, f'#hs-boxes i:nth-child({i + 1})', Y(r))
        pg.keyboard.press('Escape'); pg.wait_for_timeout(100)
        # 加载卡（定格）
        pg.evaluate(LOADING); pg.wait_for_timeout(100)
        chk(pg, tag, '#hm-load', Y(load['card']['rect']))
        chk(pg, tag, '#ld-tire', [load['tire']['art_xy'][0] * 2, load['tire']['art_xy'][1] * 2 + dH, 24, 24])
        chk(pg, tag, '#ld-track', [load['track']['art_xy'][0] * 2, load['track']['art_xy'][1] * 2 + dH, 342, 36])
        for i, it in enumerate(load['stage_row']['items']): chk(pg, tag, f'#ld-stages .ld-dot:nth-of-type({i + 1})', [it['dot_xy'][0], it['dot_xy'][1] + dH, 16, 16])
        chk(pg, tag, '#ld-div', [load['divider']['x'][0], load['divider']['y'] + dH, load['divider']['x'][1] - load['divider']['x'][0], 2])
        # 车位置公式 car_x_art = 6 + prog × 126（prog=0.5 → 69 art = 138 逻辑，相对进度条左上）
        tr = pg.evaluate(RECT, '#ld-track'); cr = pg.evaluate(RECT, '#ld-car'); n += 1
        if abs((cr[0] - tr[0]) - 138) > 0.5: bad.append(f'{tag} 车位置 {cr[0] - tr[0]} ≠ 138（car_x_art = 6 + prog × 126）')
        # 贴屏底：卡底 = H − 36 − 阴影（卡高 188 含 4 投影）；块底 = H − 36
        ctx.close()
    b.close()
for m in bad: print('FAIL', m)
print(f'共核对 {n} 项，不符 {len(bad)} 项'); sys.exit(1 if bad else 0)
