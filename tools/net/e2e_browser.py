#!/usr/bin/env python3
"""v1.4 联机双浏览器端到端（Playwright）：A 建房 → B 用链接 ?room= 加入 → 准备 → 开赛 → A 真点「起步」→ 双方自动驾驶跑完 → 结算页 → 再来一局按钮状态。
可选 --drop：比赛中 B 断网 5 s 后恢复（验证 AI 接管 + 重连追帧 + 名牌灰 / 回归条）。截图到 --shots。
用法：python3 tools/net/e2e_browser.py --base http://127.0.0.1:8090/ --ws ws://127.0.0.1:8797 [--shots DIR] [--drop]"""
import argparse, os, sys, time, json
from playwright.sync_api import sync_playwright

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--base', default='http://127.0.0.1:8090/'); ap.add_argument('--ws', default=''); ap.add_argument('--shots', default='')
    ap.add_argument('--drop', action='store_true'); ap.add_argument('--joinui', action='store_true'); ap.add_argument('--freshtut', action='store_true'); ap.add_argument('--timeout', type=int, default=600)
    a = ap.parse_args(); q = ('&ws=' + a.ws) if a.ws else ''
    T = '?x=1' if a.freshtut else '?tut=0'  # --freshtut：全新 localStorage、不带 tut=0，验证联机全程不出教程
    errs, fails = [], []
    def chk(c, m):
        print(('✓ ' if c else '✗ ') + m); (None if c else fails.append(m))
    with sync_playwright() as pw:
        exe = '/usr/bin/google-chrome' if os.path.exists('/usr/bin/google-chrome') else None
        b = pw.chromium.launch(executable_path=exe) if exe else pw.chromium.launch()
        def ctx(nick):
            c = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
            c.add_init_script(f"try{{localStorage.setItem('ar.nick',{json.dumps(nick)});{'' if a.freshtut else "localStorage.setItem('ar.tut','999')"}}}catch(e){{}}")
            return c
        cA, cB = ctx('小明'), ctx('阿强')
        A, B = cA.new_page(), cB.new_page()
        for nm, p in (('A', A), ('B', B)):
            p.on('console', lambda m, nm=nm: errs.append(f'[{nm}] {m.type}: {m.text}') if m.type == 'error' else None)
            p.on('pageerror', lambda e, nm=nm: errs.append(f'[{nm}] pageerror: {e}'))
        NOTUT = "(()=>{const t=document.getElementById('tutorial');return !(t&&!t.classList.contains('hidden'))&&!document.body.classList.contains('tut-on')&&!(window.__game&&window.__game.tutorial)&&localStorage.getItem('ar.tut')===null})()"
        def notut(stage):
            if a.freshtut: chk(A.evaluate(NOTUT) and (B.url == 'about:blank' or B.evaluate(NOTUT)), f'联机不出教程：{stage}（双方全新 localStorage）')
        shot = lambda p, n: a.shots and (os.makedirs(a.shots, exist_ok=True), p.screenshot(path=f'{a.shots}/{n}.png'))
        A.goto(a.base + T + q); A.wait_for_selector('body.ready', timeout=90000); A.wait_for_function('window.__online', timeout=30000)
        chk(A.evaluate("document.body.classList.contains('olmenu')"), '菜单：联机三键 + 昵称条已接入')
        shot(A, '01_menu'); notut('菜单')
        A.click('#btn-create'); A.wait_for_function("/^[0-9A-Z]{4}$/.test(document.getElementById('ol-room').textContent)", timeout=15000)
        code = A.inner_text('#ol-room'); chk(True, f'建房成功，房间码 {code}'); shot(A, '02_lobby_host')
        if a.joinui:  # 走菜单「加入房间」→ 输入 4 位房间码 → 加入（而非 ?room= 链接）
            B.goto(a.base + T + q); B.wait_for_selector('body.ready', timeout=90000); B.wait_for_function('window.__online', timeout=30000)
            B.click('#btn-join'); B.wait_for_selector('#ol-join:not(.hidden)', timeout=5000)
            chk(B.evaluate("document.getElementById('ol-joinGo').disabled"), '加入页：未输满 4 位时「加入」为禁用帧')
            B.click('#ol-codeIn'); B.keyboard.type(code.lower(), delay=80); B.wait_for_timeout(300); shot(B, '02b_join_code')
            chk(not B.evaluate("document.getElementById('ol-joinGo').disabled"), '输满 4 位房间码 → 「加入」可点')
            B.click('#ol-joinGo')
        else:
            B.goto(a.base + T + f'&room={code}' + q); B.wait_for_selector('body.ready', timeout=90000)
        B.wait_for_function("document.querySelectorAll('#ol-cards .card.c1 .nm').length > 0", timeout=15000)
        A.wait_for_function("document.querySelectorAll('#ol-cards .card .nm').length === 2", timeout=10000)
        chk(A.evaluate("document.getElementById('ol-main').disabled"), '房主：对手未准备时「开赛」为禁用帧')
        notut('大厅'); shot(A, '03_lobby_joined'); shot(B, '03_lobby_guest')
        B.click('#ol-cards .card.mine .tc.t0')  # 加入者选软胎
        B.wait_for_timeout(300); B.click('#ol-main')
        A.wait_for_function("!document.getElementById('ol-main').disabled", timeout=10000)
        chk(True, '加入者准备 → 房主「开赛」可点'); shot(A, '04_lobby_ready')
        A.click('#ol-main')
        for p in (A, B): p.wait_for_function("document.body.classList.contains('online') && window.__game.screen==='race'", timeout=20000)
        chk(True, '双方进入联机比赛'); A.wait_for_timeout(1500); shot(A, '05_grid'); notut('红灯')
        # A 真点起步键（绿灯后）；B 全程自动驾驶
        B.evaluate("window.__online.bot = true")
        A.wait_for_function("window.__game.race && window.__game.race.phase==='race'", timeout=30000)
        A.wait_for_timeout(250); A.click('#btn-launch'); A.wait_for_timeout(1200)
        claim = A.evaluate("window.__game.race.grid && window.__game.race.grid.claim")
        chk(claim is not None, f'抢位结果 {claim}'); shot(A, '06_claim'); notut('起步后')
        A.evaluate("window.__online.bot = true")
        A.wait_for_timeout(4000); shot(A, '07_race'); shot(B, '07_race_B')
        names = A.evaluate("[...document.querySelectorAll('#ol-tags .tag')].map(e=>e.textContent)")
        chk(set(names) == {'小明', '阿强'}, f'名牌 {names}')
        if a.drop:
            cB.set_offline(True); B.evaluate("window.__online.client.t && window.__online.client.t.ws && window.__online.client.t.ws.close()")
            A.wait_for_function("!document.getElementById('ol-opp').classList.contains('hidden')", timeout=20000)
            chk(True, '对手掉线条出现'); shot(A, '08_opp_drop'); shot(B, '08_self_drop')
            chk(A.evaluate("window.__game.race.slots[1-window.__game.race.meS].ctl")=='ai', '对手槽位由 AI 接管')
            time.sleep(4); cB.set_offline(False)
            B.wait_for_function("window.__online.client.st==='racing' && window.__game.race.me.ctl==='human'", timeout=40000)
            chk(True, 'B 30 s 内重连并回归'); shot(A, '09_opp_back')
        # 跑完：等结算页
        t0 = time.time()
        for p in (A, B): p.wait_for_selector('#ol-result:not(.hidden)', timeout=a.timeout * 1000)
        chk(True, f'双方进入联机结算（{time.time() - t0:.0f}s）')
        A.wait_for_timeout(500); notut('结算'); shot(A, '10_result_A'); shot(B, '10_result_B')
        hA = A.evaluate("window.__online.client.result.hash"); hB = B.evaluate("window.__online.client.result.hash")
        lA = A.evaluate("window.__online.client.race && window.__online.client.race.stateHash()"); lB = B.evaluate("window.__online.client.race && window.__online.client.race.stateHash()")
        chk(hA == hB == lA == lB, f'终局哈希 服务器 {hA} / A {lA} / B {lB}')
        rows = A.evaluate("document.querySelectorAll('#ol-rrank .r').length"); chk(rows == 10, f'结算名次 {rows} 行')
        A.click('#ol-again'); A.wait_for_timeout(400); shot(A, '11_again_wait')
        B.click('#ol-tolobby')
        for p in (A, B): p.wait_for_selector('#ol-lobby:not(.hidden)', timeout=10000)
        chk(True, '「返回大厅」双方回到大厅'); shot(A, '12_back_lobby'); notut('再来一局 / 回大厅')
        b.close()
    errs = [e for e in errs if 'favicon' not in e and not (a.drop and ('WebSocket connection to' in e or 'ERR_INTERNET_DISCONNECTED' in e))]  # 断网期间重连失败是预期
    if errs: print('控制台错误：'); [print('  ', e) for e in errs[:20]]
    ok = not fails and not errs
    print('PASS' if ok else f'FAIL（{len(fails)} 项失败，{len(errs)} 条控制台错误）'); sys.exit(0 if ok else 1)

if __name__ == '__main__': main()
