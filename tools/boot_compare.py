#!/usr/bin/env python3
"""A35 启动加载页 / 首页：与美术效果图逐像素对照（H=694 / 844）。
用法：python3 tools/boot_compare.py <输出目录> [--base http://127.0.0.1:8793/]
效果图面板由 ../previews/src/boot_menu_preview.py 按 boot_menu_ui.json 合成（390×H 逻辑 px）；游戏侧用 390×H 视口、DPR 1 截图，并把动态内容改成效果图用的示例值（雨 · 冷、席位 3/8、昵称 车手292 …），
再并排输出「游戏 | 效果图 | 差异」三联图（2× 放大）和差异像素占比。差异主要来自字体渲染（效果图用 PIL 画字）和进度条里车 / 胎的动画帧。"""
import sys, os, json
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'previews', 'src'))
from PIL import Image, ImageChops, ImageDraw
from playwright.sync_api import sync_playwright
import boot_menu_preview as P

out = sys.argv[1]; base = 'http://127.0.0.1:8793/'
if '--base' in sys.argv: base = sys.argv[sys.argv.index('--base') + 1]
os.makedirs(out, exist_ok=True)
HOME_JS = """() => {
  const $ = (id) => document.getElementById(id), hm = $('hm');
  $('hm-env').style.backgroundImage = 'url(assets/ui/meta/env/weather_rain_16.png)';
  $('hm-sub').textContent = '雨 · 冷 · 今日剩 2 次';
  hm.querySelectorAll('.hm-lamp').forEach((el, i) => { el.style.backgroundPosition = (-24 * [1, 0, 2][i]) + 'px 0'; });
  $('hm-dot-main').style.display = ''; $('hm-dot-team').style.display = '';
  $('hm-team-sub').textContent = '席位 3 / 8'; $('hm-solo-sub').textContent = '25 圈 · 最佳 P3';
  $('nickChip').querySelector('span').textContent = '车手292';
  $('btn-sound2').querySelector('.hm-t').textContent = '声音 开'; $('btn-sound2').querySelector('.hm-snd').classList.remove('off');
  $('hm-fc').querySelector('.hm-fcbg').style.backgroundImage = 'url(assets/ui/meta/env/forecast_card_rain_183x44.png)';
  $('hm-fc-w').style.backgroundImage = 'url(assets/ui/meta/env/weather_rain_32.png)';
  $('hm-fc-t').textContent = '明日预告：雨 · 冷'; $('hm-fc-s').textContent = '推荐「雨战专家」';
}"""
LOAD_JS = """([prog, stage, tip, frame]) => {
  const B = window.__bootui, hm = document.getElementById('hm'); B.running = false; clearInterval(B.tipT);
  hm.classList.remove('hm-fin'); hm.classList.add('hm-boot'); hm.style.backgroundPositionY = '0px';
  const ids = ['config', 'font', 'art', 'online_meta']; B.r = {}; ids.forEach((k, i) => { B.r[k] = i < stage ? 1 : 0; });
  B.finished = false; B.prog = prog; B.shown = prog; B.run = 0; B.paint(); B.tipI = tip; B.showTip(true); B.draw(80 * frame + 1);
  const t = document.getElementById('ld-tire'); t.style.animation = 'none'; t.style.backgroundPosition = '-72px 0';
}"""
def diff(a, b):
    d = ImageChops.difference(a.convert('RGB'), b.convert('RGB')).convert('L')
    n = sum(1 for v in d.getdata() if v > 24); return d.point(lambda v: 255 if v > 24 else 0), n / (a.width * a.height)
def trio(mine, mock, name):
    d, frac = diff(mine, mock); W, H = mine.size; S = 2
    cv = Image.new('RGB', (W * S * 3 + 40, H * S + 30), (240, 223, 180)); dr = ImageDraw.Draw(cv)
    for i, (im, t) in enumerate([(mine, '游戏'), (mock, '效果图'), (d.convert('RGB'), f'差异 {frac * 100:.1f}%')]):
        cv.paste(im.convert('RGB').resize((W * S, H * S), Image.NEAREST), (10 + i * (W * S + 10), 24)); dr.text((10 + i * (W * S + 10), 6), t, fill=(29, 43, 83))
    cv.save(os.path.join(out, name)); return frac
res = {}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome')
    for H in (694, 844):
        ctx = b.new_context(viewport={'width': 390, 'height': H}, device_scale_factor=1); ctx.add_init_script("localStorage.setItem('ar.ostip','1');localStorage.setItem('ar.tut','999')")
        pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        pg.goto(base, wait_until='networkidle'); pg.wait_for_function('document.body.classList.contains("booted")', timeout=30000); pg.wait_for_timeout(300)
        # 加载页（定格）
        st = (.45, 2, 1, 1) if H == 694 else (.82, 3, 4, 2)
        pg.evaluate(LOAD_JS, list(st)); pg.wait_for_timeout(150); pg.screenshot(path=os.path.join(out, f'{H}_loading_game.png'))
        mine = Image.open(os.path.join(out, f'{H}_loading_game.png')); mock = P.loading(H, *(st[0], st[1], st[2]), frame=st[3]).finish()
        mock.save(os.path.join(out, f'{H}_loading_mock.png')); res[f'loading_{H}'] = trio(mine, mock, f'cmp_{H}_loading.png')
        # 首页
        pg.evaluate("() => { const hm = document.getElementById('hm'); hm.classList.remove('hm-boot', 'hm-fin'); }"); pg.evaluate(HOME_JS); pg.wait_for_timeout(150)
        pg.screenshot(path=os.path.join(out, f'{H}_home_game.png')); mine = Image.open(os.path.join(out, f'{H}_home_game.png')); mock = P.home(H).finish()
        mock.save(os.path.join(out, f'{H}_home_mock.png')); res[f'home_{H}'] = trio(mine, mock, f'cmp_{H}_home.png')
        if H == 844:
            pg.click('#btn-online'); pg.wait_for_timeout(400); pg.fill('#hs-code', '7K'); pg.evaluate("() => document.getElementById('hs-code').blur()"); pg.wait_for_timeout(300)
            pg.screenshot(path=os.path.join(out, '844_sheet_game.png')); mine = Image.open(os.path.join(out, '844_sheet_game.png')); mock = P.home(844, True).finish()
            mock.save(os.path.join(out, '844_sheet_mock.png')); res['sheet_844'] = trio(mine, mock, 'cmp_844_sheet.png')
        print(H, 'errors:', errs[:5])
        ctx.close()
    b.close()
print(json.dumps({k: f'{v * 100:.1f}%' for k, v in res.items()}, ensure_ascii=False))
