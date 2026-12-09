#!/usr/bin/env python3
"""把美术交付 ../assets/（只读，以 manifest.json 为准）同步进 game/assets/，并生成 config/assets.json。
缺失的条目不写入（游戏回退程序化占位，避免 404）。字体按游戏实际用到的字符子集化为 woff。
用法：python3 tools/sync_assets.py
"""
import json, os, re, shutil, glob
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART = os.path.normpath(os.path.join(ROOT, '..', 'assets'))
man = json.load(open(os.path.join(ART, 'manifest.json')))
files = {f['path'][len('assets/'):]: f for f in man['files']}
have = lambda rel: rel in files and os.path.exists(os.path.join(ART, rel))
copied = []
for d in ['cars', 'icons', 'fx', 'ui', 'props', 'track']:
    shutil.rmtree(os.path.join(ROOT, 'assets', d), ignore_errors=True)
os.makedirs(os.path.join(ROOT, 'assets', 'cars'), exist_ok=True)
DEX = os.path.join(ROOT, 'tools', 'dex45_slices.png')
def cp(rel):
    if not have(rel): return None
    dst = os.path.join(ROOT, 'assets', rel)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    shutil.copyfile(os.path.join(ART, rel), dst)
    copied.append(rel)
    return 'assets/' + rel
def sl(rel): return files.get(rel, {}).get('slice')

BR = ['chiyan', 'cangqiong', 'panshi', 'volt']
cars = {
  'default': {'sliceW': 17, 'sliceH': 36, 'count': 10, 'noseDir': 'down', 'layerSpacing': 1, 'worldLength': 30},
  'player': {'sheet': cp('cars/car_player_17x36x10.png')},
  'ai': [cp(f'cars/car_ai{i:02d}_17x36x10.png') for i in range(1, 10)],
  'set3': {b: cp(f'cars/car_player-set-{b}_17x36x10.png') for b in BR},
  'stripe': {},
  'attach': {pos: {b: cp(f'cars/attach/att_{pos}-{b}_17x36x10.png') for b in BR} for pos in 'LRC'},
  'fallback': {'sheet': 'assets/cars/dex45_slices.png', 'sliceW': 60, 'sliceH': 120, 'count': 36, 'noseDir': 'down', 'layerSpacing': 0.3, 'worldLength': 30, 'recolor': 'red-hue'},
}
for a in BR:
    for b in BR:
        if a != b:
            p = cp(f'cars/car_player-set-{a}-stripe-{b}_17x36x10.png')
            if p: cars['stripe'][f'{a}+{b}'] = p
icons = {}
for i in range(1, 16): icons[f'P{i:02d}'] = cp(f'icons/parts/icon_p{i:02d}_32.png')
for i in range(1, 11): icons[f'S{i:02d}'] = cp(f'icons/skills/icon_s{i:02d}_32.png')
for b in BR + ['any']: icons['brand_' + b] = cp(f'icons/brands/badge_{b}_16.png')
for s in ['ENG', 'AERO', 'BRK', 'SUS', 'GBX', 'ECU']: icons['slot_' + s] = cp(f'icons/slots/icon_slot_{s}_16.png')
for t in 'SMH': icons['tire_' + t] = cp(f'icons/tires/icon_tire_{t}_16.png')
pmap = {'steady': 'steady', 'aggressive': 'aggressive', 'defender': 'defensive', 'balanced': 'balanced', 'gambler': 'gambler'}
for k, v in pmap.items(): icons['ai_' + k] = cp(f'icons/ai/icon_ai_{v}_9x9.png')
for m in ['coin_16', 'wrench_16', 'gear_16', 'rank_up_8', 'rank_down_8']: icons[m] = cp(f'icons/misc/icon_{m}.png')
icons = {k: v for k, v in icons.items() if v}
fx = {}
for n in ['nitro', 'chiyan', 'chain', 'gold']:
    fx['trail_' + n] = cp(f'fx/fx_trail_{n}_8x8x6.png'); fx['streak_' + n] = cp(f'fx/fx_streak_{n}_24x5.png')
fx['speedlines'] = cp('fx/fx_speedlines_195x253x3.png'); fx['spark'] = cp('fx/fx_spark_16x16x6.png')
fx['pitsmoke'] = cp('fx/fx_pitsmoke_16x16x8.png'); fx['tiresmoke'] = cp('fx/fx_tiresmoke_12x12x6.png'); fx['confetti'] = cp('fx/fx_confetti_4x4x24.png')
fx = {k: v for k, v in fx.items() if v}
themes = {}
for sid, name in [('A', '晨星日间')]:  # 美术定稿：仅风格 A
    st = f'style{sid}'
    pal = json.load(open(os.path.join(ART, 'ui', st, 'palette.json'))) if have(f'ui/{st}/palette.json') else {}
    cp(f'ui/{st}/palette.json')
    ui = {}
    for kind in ['part', 'skill']:
        for r in ['common', 'rare', 'epic', 'legendary']:
            rel = f'ui/{st}/cards/frame_{kind}_{r}.png'
            p = cp(rel)
            if p: ui[f'frame_{kind}_{r}'] = {'src': p, 'slice': sl(rel)}
    for n in BR + ['skill']:
        p = cp(f'ui/{st}/cards/artwin_{n}.png');  ui['artwin_' + n] = {'src': p} if p else None
        rel = f'ui/{st}/cards/chip_{n}.png'; p = cp(rel); ui['chip_' + n] = {'src': p, 'slice': sl(rel)} if p else None
    for n in ['new', 'replace', 'upgrade', 'hand']:
        rel = f'ui/{st}/cards/tag_{n}.png'; p = cp(rel); ui['tag_' + n] = {'src': p, 'slice': sl(rel)} if p else None
    for rel_name in ['panel_9s', 'hud/topbar', 'hud/rank_table_bg', 'hud/gap_plate', 'hud/bar_bg', 'hud/bar_countdown_fill', 'hud/bar_wear_ok', 'hud/bar_wear_warn', 'hud/bar_wear_cliff',
                     'hud/skill_slot', 'hud/skill_slot_empty', 'hud/skill_cooldown_32x32x8', 'hud/slot_cell_empty', 'hud/set_chip_off',
                     'buttons/btn_primary_on', 'buttons/btn_primary_off', 'buttons/btn_skip', 'buttons/btn_pit_idle', 'buttons/btn_pit_booked', 'buttons/btn_pit_lock', 'buttons/btn_pit_select',
                     'screens/screen_title_art', 'screens/screen_result_art', 'screens/podium_p1_22x16x11', 'screens/podium_p2_22x16x7', 'screens/podium_p3_22x16x5'] + \
                    [f'hud/slot_cell_{b}' for b in BR] + [f'hud/set_chip_{b}' for b in BR] + [f'hud/pip_on_{b}' for b in BR] + ['hud/pip_off']:
        rel = f'ui/{st}/{rel_name}.png'; p = cp(rel)
        if p: ui[rel_name.split('/')[-1]] = {'src': p, 'slice': sl(rel)}
    props = {}
    for f in glob.glob(os.path.join(ART, 'props', st, '*.png')):
        rel = os.path.relpath(f, ART); p = cp(rel)
        if p:
            m = files.get(rel, {}); nm = re.sub(r'^prop_|_\d+x\d+x\d+\.png$', '', os.path.basename(f))
            props[nm] = {'src': p, 'sliceW': m.get('sliceW'), 'sliceH': m.get('sliceH'), 'count': m.get('layers')}
    tiles = None
    if have(f'track/tiles/{st}/tileset_16.png'):
        tiles = {'src': cp(f'track/tiles/{st}/tileset_16.png'), 'tile': 16, 'names': files[f'track/tiles/{st}/tileset_16.png'].get('tiles')}
    themes[sid] = {'name': name, 'palette': pal, 'ui': {k: v for k, v in ui.items() if v}, 'props': props, 'tileset': tiles}
# 字体子集
fonts = {}
try:
    from fontTools import subset
    text = set()
    for pat in ['index.html', 'js/**/*.js', 'config/*.json']:
        for f in glob.glob(os.path.join(ROOT, pat), recursive=True):
            text |= set(open(f, encoding='utf-8').read())
    text |= set('0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ+-−×%.:/()[]·▲▼…，。！？：、（）「」—')
    chars = ''.join(sorted(c for c in text if ord(c) >= 32))
    os.makedirs(os.path.join(ROOT, 'assets', 'fonts'), exist_ok=True)
    for px in ['12', '10']:
        src = os.path.join(ART, 'fonts', f'fusion-pixel-{px}px-proportional-zh_hans.ttf')
        if not os.path.exists(src): continue
        out = os.path.join(ROOT, 'assets', 'fonts', f'fusion-pixel-{px}px-zh_hans.subset.woff')
        opts = subset.Options(); opts.flavor = 'woff'; opts.layout_features = ['*']
        f = subset.load_font(src, opts); s = subset.Subsetter(opts); s.populate(text=chars); s.subset(f); subset.save_font(f, out, opts)
        fonts['pixel' + px] = os.path.relpath(out, ROOT)
    if have('fonts/OFL.txt'): cp('fonts/OFL.txt')
except Exception as e:
    print('font subset failed:', e)
# 赛道成品图（风格 A）：与 track_baked 同原点同尺寸，直接替代程序烘焙；props JSON 给实时叠加（龙门架横梁等）
track_out = {'image': None, 'props': None, 'sizePx': None}
if have('track/track_art_A_1.2px.png'):
    track_out['image'] = cp('track/track_art_A_1.2px.png')
    track_out['sizePx'] = [int(v) for v in files['track/track_art_A_1.2px.png'].get('size', '0×0').split('×')] if files['track/track_art_A_1.2px.png'].get('size') else None
if have('track/track_props_A_1.2px.json'):
    track_out['props'] = cp('track/track_props_A_1.2px.json')
out = {
  '_comment': '由 tools/sync_assets.py 依据 ../assets/manifest.json 生成；手改会被覆盖（自定义项放 config/assets.local.json 不存在时忽略）。null/缺省 = 程序化占位。',
  'pxPerUnit': 1.2, 'logical': {'w': 195, 'h': 422, 'scale': 2},
  'cars': cars,
  'liveryColors': {'player': '#f2f2f0', 'ai': ['#b9bfcc', '#ff8a1f', '#8a5cf6', '#2f4fa8', '#ff5fa2', '#3a3d46', '#2c6b3a', '#c9a227', '#8a1a2c']},
  'icons': icons, 'fx': fx, 'fonts': fonts, 'themes': themes,
  'track': track_out,
}
json.dump(out, open(os.path.join(ROOT, 'config', 'assets.json'), 'w'), ensure_ascii=False, indent=1)
shutil.copyfile(DEX, os.path.join(ROOT, 'assets', 'cars', 'dex45_slices.png'))
print(f'copied {len(copied)} files; fonts: {fonts}')
