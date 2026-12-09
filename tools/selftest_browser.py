import asyncio, json, sys, base64, os
from playwright.async_api import async_playwright
OUT=os.environ.get('OUT','previews'); BASE=os.environ.get('BASE','http://127.0.0.1:8080/')
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--enable-gpu-rasterization','--ignore-gpu-blocklist'])
        os.makedirs(OUT, exist_ok=True); errs, bad = [], []
        def hook(pg, tag):
            pg.on('console', lambda m: errs.append(f'[{tag}] {m.type}: {m.text}') if m.type in ('error','warning') else None)
            pg.on('pageerror', lambda e: errs.append(f'[{tag}] pageerror: {e}'))
            pg.on('response', lambda r: bad.append(f'[{tag}] {r.status} {r.url}') if r.status >= 400 else None)
            pg.on('requestfailed', lambda r: bad.append(f'[{tag}] failed {r.url}'))
        ctx = await b.new_context(viewport={'width':390,'height':844}, device_scale_factor=2, is_mobile=True, has_touch=True)
        pg = await ctx.new_page(); hook(pg,'mobile')
        await pg.goto(BASE); await pg.wait_for_timeout(2500)
        await pg.screenshot(path=f'{OUT}/01_title.png')
        await pg.click('#btn-start'); await pg.wait_for_timeout(600)
        await pg.screenshot(path=f'{OUT}/02_prerace.png')
        await pg.click('#btn-go'); await pg.wait_for_timeout(800)
        await pg.screenshot(path=f'{OUT}/03_tutorial.png')
        for _ in range(3): await pg.click('#tut-next'); await pg.wait_for_timeout(200)
        await pg.wait_for_timeout(4500)
        await pg.screenshot(path=f'{OUT}/04_lights_go.png')
        await pg.wait_for_timeout(3000)
        await pg.click('#btn-draw'); await pg.wait_for_timeout(500)
        await pg.screenshot(path=f'{OUT}/05_offer.png')
        await pg.click('#cards .card >> nth=0'); await pg.wait_for_timeout(400)
        await pg.screenshot(path=f'{OUT}/06_build.png')
        await pg.click('#btn-pit'); await pg.wait_for_timeout(300)
        await pg.screenshot(path=f'{OUT}/07_pit_booked.png')
        # 调试模式：自动玩家 8× 中段 + FPS
        pg2 = await ctx.new_page(); hook(pg2,'debug')
        await pg2.goto(BASE+'?debug=1&auto=1&speed=1&seed=42&tut=0&autostart=1&panel=0'); await pg2.wait_for_timeout(2000)
        fps = await pg2.evaluate('''() => new Promise(r => { let n=0; const t0=performance.now(); const f=()=>{ n++; if (performance.now()-t0<5000) requestAnimationFrame(f); else r(n/((performance.now()-t0)/1000)); }; requestAnimationFrame(f); })''')
        await pg2.screenshot(path=f'{OUT}/08_race_auto.png')
        await pg2.evaluate("window.__game.race.cam.cooldown=0; window.__game.race.triggerCamera('follow',{reason:'特写自检'})")
        await pg2.wait_for_timeout(700); await pg2.screenshot(path=f'{OUT}/09_closeup.png')
        await pg2.evaluate('window.__setSpeed(16)')
        for i in range(150):
            await pg2.wait_for_timeout(1500)
            st = await pg2.evaluate('({lap: window.__game.race.curLap(), cam: window.__game.race.cam.active, scr: window.__game.screen, off: !!window.__game.race.draw.offer})')
            if st['lap'] >= 13 and not os.path.exists(f'{OUT}/10_midrace.png'): await pg2.screenshot(path=f'{OUT}/10_midrace.png')
            if st['scr']=='result': break
        await pg2.wait_for_timeout(1500)
        await pg2.screenshot(path=f'{OUT}/11_result.png')
        fps2 = await pg2.evaluate('window.__game.race ? 0 : 0')
        # 桌面
        ctx3 = await b.new_context(viewport={'width':1280,'height':800})
        pg3 = await ctx3.new_page(); hook(pg3,'desktop')
        await pg3.goto(BASE+'?tut=0'); await pg3.wait_for_timeout(1500)
        await pg3.click('#btn-start'); await pg3.click('#btn-go'); await pg3.wait_for_timeout(9000)
        await pg3.screenshot(path=f'{OUT}/12_desktop.png')
        # 导出赛道
        pg4 = await ctx3.new_page(); hook(pg4,'export')
        await pg4.goto(BASE+'?export=track'); await pg4.wait_for_function('document.title==="EXPORT_DONE"', timeout=30000)
        ex = await pg4.evaluate('window.__export')
        os.makedirs(os.environ.get('TRACK_OUT','track_export'), exist_ok=True)
        for k, fn in [('full','track_baked_1.2px.png'),('plain','track_baked_plain_1.2px.png'),('center','track_centerline_1.2px.png')]:
            open(os.path.join(os.environ.get('TRACK_OUT','track_export'),fn),'wb').write(base64.b64decode(ex[k].split(',')[1]))
        json.dump(ex['meta'], open(os.path.join(os.environ.get('TRACK_OUT','track_export'),'track_centerline_1.2px.json'),'w'), ensure_ascii=False)
        print(json.dumps({'fps_mobile_10cars': round(fps,1), 'errors': errs, 'bad': bad}, ensure_ascii=False, indent=1))
        await b.close()
asyncio.run(main())
