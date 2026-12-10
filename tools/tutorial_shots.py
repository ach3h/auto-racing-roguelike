#!/usr/bin/env python3
"""教程各步截图：python3 tools/tutorial_shots.py BASE OUTDIR [WxH]  → OUTDIR/tutorial_<WxH>_<n>_<id>.png ；同时统计控制台错误 / 404"""
import sys, json
from playwright.sync_api import sync_playwright
base, out = sys.argv[1], sys.argv[2]; w, h = map(int, (sys.argv[3] if len(sys.argv) > 3 else '390x844').split('x'))
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome'); errs = []
    c = b.new_context(viewport={'width': w, 'height': h}, is_mobile=w < 700, has_touch=w < 700, device_scale_factor=2 if w < 700 else 1)
    pg = c.new_page()
    pg.on('console', lambda m: errs.append(f'{m.type}: {m.text}') if m.type in ('error', 'warning') else None)
    pg.on('pageerror', lambda e: errs.append(f'pageerror: {e}')); pg.on('response', lambda r: errs.append(f'{r.status} {r.url}') if r.status >= 400 else None)
    pg.goto(base + '?seed=7'); pg.wait_for_selector('body.ready', timeout=90000); pg.evaluate('localStorage.clear()'); pg.reload(); pg.wait_for_selector('body.ready', timeout=90000); pg.wait_for_timeout(500)
    pg.click('#btn-start'); pg.wait_for_timeout(300); pg.click('#btn-go'); pg.wait_for_timeout(600)
    ids = json.loads(pg.evaluate("fetch('config/tutorial.json').then(r=>r.text())"))['steps']; n = 0
    for n, s in enumerate(ids):
        pg.wait_for_timeout(350); pg.screenshot(path=f"{out}/tutorial_{w}x{h}_{n+1}_{s['id']}.png")
        pg.click('#tut-next', timeout=2000)
    pg.wait_for_timeout(600)
    print('tutorial hidden after last:', pg.evaluate("document.getElementById('tutorial').classList.contains('hidden')"), 'seen flag:', pg.evaluate("localStorage.getItem('ar.tut')"))
    pg.screenshot(path=f"{out}/tutorial_{w}x{h}_{n+2}_after_close.png")
    # 标题页重开
    pg.evaluate('window.__game.screen') ; print('errors:', errs)
    b.close()
