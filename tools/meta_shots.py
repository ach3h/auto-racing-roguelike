# v2.0 局外界面预览截图（手机竖屏 390×844）：previews/v2/*.png；同时收集 console 错误
import sys, json
from playwright.sync_api import sync_playwright
base = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8731/'
out = sys.argv[2] if len(sys.argv) > 2 else 'previews/v2'
errs = []
with sync_playwright() as p:
    import os; b = p.chromium.launch(executable_path='/usr/bin/google-chrome') if os.path.exists('/usr/bin/google-chrome') else p.chromium.launch(); ctx = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
    pg = ctx.new_page(); pg.on('console', lambda m: m.type == 'error' and errs.append(m.text)); pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(base + '?debug=1&tut=0', wait_until='networkidle'); pg.wait_for_function('window.__meta && document.body.classList.contains("booted")', timeout=20000)
    pg.wait_for_timeout(500); pg.screenshot(path=f'{out}/00_title.png')
    pg.evaluate('''() => { const m = window.__meta; m.mc.s.wallet.cash = 60000; m.mc.s.wallet.scoutTickets = 1; m.mc.s.wallet.breakthroughTickets = 1; const r = m.mc.active(); r.xp = 3000;
      for (let i = 0; i < 6; i++) m.mc.levelUp(r.id); m.mc.buySkill('PS12'); m.mc.buySkill('PS05'); m.mc.buySkill('ES01'); m.mc.equip(r.id, 0, 'PS12'); m.mc.scout(); m.persist(); m.open('team'); }''')
    pg.wait_for_timeout(300); pg.screenshot(path=f'{out}/01_team.png')
    for i, t in enumerate(['race', 'league', 'scout', 'shop']):
        pg.click(f'.m-tab[data-tab={t}]'); pg.wait_for_timeout(200); pg.screenshot(path=f'{out}/0{i+2}_{t}.png')
    pg.click('.m-tab[data-tab=scout]'); pg.click('[data-a=lock][data-i="1"]'); pg.wait_for_timeout(200); pg.screenshot(path=f'{out}/07_scout_locked.png')
    pg.click('.m-tab[data-tab=team]'); pg.click('#m-body .dcard'); pg.wait_for_timeout(200); pg.screenshot(path=f'{out}/08_driver_detail.png')
    pg.click('.m-dlg .m-x'); pg.click('.m-tab[data-tab=race]'); pg.click('[data-a=prep][data-k=partPack]'); pg.wait_for_timeout(200); pg.screenshot(path=f'{out}/09_race_prep.png')
    # 第 1 场：直接开赛 → 赛前（选胎）→ 比赛 → 用自动玩家跑完 → 结算
    pg.click('[data-a=start]'); pg.wait_for_timeout(400); pg.screenshot(path=f'{out}/10_prerace.png')
    pg.click('#btn-go'); pg.wait_for_timeout(1500); pg.screenshot(path=f'{out}/11_race.png')
    pg.evaluate('() => { const g = window.__game, r = g.race; let n = 0; while (r.phase !== "done" && n++ < 200000) { if (r.phase === "race" && !r.launch.closed && r.raceT > 0.2) r.input({type:"launch"}); r.step(); g.metaHook && g.metaHook(r.events); r.drainEvents(); } }')
    pg.wait_for_timeout(2500); pg.screenshot(path=f'{out}/12_result_reward.png')
    pg.click('#btn-again'); pg.wait_for_timeout(300)
    # 第 2 场：模拟广告
    pg.click('[data-a=start]'); pg.wait_for_timeout(600); pg.screenshot(path=f'{out}/13_mock_ad.png')
    pg.click('#ad-close'); pg.wait_for_timeout(200)
    # 调试：一键加速一周 → 赛季结算卡
    pg.click('.m-tab[data-tab=league]'); pg.evaluate("document.querySelector('[data-a=dbg][data-k=week]').click()"); pg.wait_for_selector('.m-settle', timeout=120000); pg.wait_for_timeout(300); pg.screenshot(path=f'{out}/14_season_settle.png')
    pg.click('[data-a=settleok]'); pg.wait_for_timeout(200); pg.screenshot(path=f'{out}/15_league_after.png')
    pg.evaluate('() => { const m = window.__meta; m.mc.s.debugEnv = { weather: "rain", temp: "hot" }; m.mc.s.daily.env = m.mc.envFor(m.mc.s.daily.dateKey, m.mc.s.league.tier); m.open("race"); }'); pg.wait_for_timeout(200); pg.screenshot(path=f'{out}/16_race_rain_hot.png')
    b.close()
print(json.dumps({'errors': errs}, ensure_ascii=False))
