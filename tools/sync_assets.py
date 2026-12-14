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
fx['speedlines'] = cp('fx/fx_speedlines_195x253x3.png'); fx['speedlines_hi'] = cp('fx/fx_speedlines_hi_195x253x6.png'); fx['crowd_key'] = cp('fx/fx_crowd_stand_key_16x48x4.png'); fx['spark'] = cp('fx/fx_spark_16x16x6.png')
fx['pitsmoke'] = cp('fx/fx_pitsmoke_16x16x8.png'); fx['tiresmoke'] = cp('fx/fx_tiresmoke_12x12x6.png'); fx['confetti'] = cp('fx/fx_confetti_4x4x24.png')
# v1.2 环境 / 缠斗特效
for k, rel in [('duel_spark_s', 'fx/fx_duel_spark_s_12x12x6.png'), ('duel_spark_l', 'fx/fx_duel_spark_l_20x20x8.png'), ('fight', 'fx/fx_fight_icon_16x16x2.png'),
               ('kerbdust', 'fx/fx_kerbdust_14x14x6.png'), ('crowd', 'fx/fx_crowd_stand_16x48x4.png'), ('crowd_fence', 'fx/fx_crowd_fence_8x32x3.png'), ('pitcrew', 'fx/fx_pitcrew_36x46x10.png'), ('spark_big', 'fx/fx_spark_big_32x32x10.png')]:
    fx[k] = cp(rel)
# v1.3 A16 / A17 特效 + AI 抢跑世界层头标
for k, rel in [('launch_smoke', 'fx/fx_launch_smoke_24x20x8.png'), ('jack_flash', 'fx/fx_jack_flash_32x24x6.png'), ('pitcrew_fumble', 'fx/fx_pitcrew_fumble_36x46x2.png'), ('tag_ai_false', 'ui/launch/tag_ai_false_world_29x15.png')]:
    fx[k] = cp(rel)
fx = {k: v for k, v in fx.items() if v}
# v1.3 A16 起步 UI / A17 换胎计时条（DOM 层；坐标见 launch_ui.json / pit_timing_ui.json，art 网格 ×2 = 逻辑 px）
v13ui = {}
for k, rel in [('gantry4', 'ui/launch/ui_gantry4_88x24x6.png'), ('btn_launch', 'ui/launch/btn_launch_183x48x5.png'),
               ('float_launch_perfect', 'ui/launch/float_launch_perfect_59x17.png'), ('float_launch_bad', 'ui/launch/float_launch_bad_55x17.png'), ('float_launch_jump', 'ui/launch/float_launch_false_29x17.png'),
               ('pt_slot', 'ui/pit_timing/pit_timing_slot_9s_24x14.png'), ('pt_green', 'ui/pit_timing/pit_timing_green_9s_16x10.png'), ('pt_gold', 'ui/pit_timing/pit_timing_gold_9s_12x10.png'),
               ('pt_pointer', 'ui/pit_timing/pit_timing_pointer_9x22x2.png'),
               ('btn_pitstop', 'ui/pit_timing/btn_pitstop_183x48x5.png'), ('banner_pit', 'ui/pit_timing/banner_pit_incoming_151x26.png'), ('num_pit', 'ui/pit_timing/num_pit_countdown_20x20x3.png'),
               ('num_pit_pop', 'ui/pit_timing/num_pit_countdown_pop_20x20x3.png'),
               ('float_pit_perfect', 'ui/pit_timing/float_pit_perfect_59x17.png'), ('float_pit_hit', 'ui/pit_timing/float_pit_ok_55x17.png'), ('float_pit_miss', 'ui/pit_timing/float_pit_fail_46x17.png')]:
    p = cp(rel)
    if p:
        m = re.search(r'_(\d+)x(\d+)(?:x(\d+))?\.png$', rel)
        v13ui[k] = {'src': p, 'w': int(m.group(1)), 'h': int(m.group(2)), 'frames': int(m.group(3) or 1), 'slice': sl(rel)}
# v2.0 A23–A31 局外成长 UI（assets/ui/meta/，整目录复制；meta_ui.json 为布局表）+ 多帧 9-slice 预切
_meta_src = os.path.join(ART, 'ui', 'meta')
if os.path.isdir(_meta_src):
    _meta_dst = os.path.join(ROOT, 'assets', 'ui', 'meta'); shutil.rmtree(_meta_dst, ignore_errors=True); shutil.copytree(_meta_src, _meta_dst)
    import subprocess, sys; subprocess.run([sys.executable, os.path.join(ROOT, 'tools', 'meta_slice_frames.py')], check=True)
# v2.0 A35 启动加载页 / 首页（assets/ui/boot_menu/，整目录复制；boot_menu_ui.json 为布局表）+ 2 帧卡片预切单帧；logo 190×42（首页 / 加载页同一 logo，CSS ×2 显示）
_boot_src = os.path.join(ART, 'ui', 'boot_menu')
if os.path.isdir(_boot_src):
    _boot_dst = os.path.join(ROOT, 'assets', 'ui', 'boot_menu'); shutil.rmtree(_boot_dst, ignore_errors=True); shutil.copytree(_boot_src, _boot_dst)
    import subprocess, sys; subprocess.run([sys.executable, os.path.join(ROOT, 'tools', 'boot_slice_frames.py')], check=True)
cp('ui/logo/logo_A_190x42.png'); cp('ui/logo/title_tagline_plate_121x14.png')
# v1.4 A18–A22 联机 UI（assets/ui/online/，世界锚定件在 world/ 子目录）：按文件名主干索引 → {src, w, h, frames, slice}；布局见 online_ui.json（写进 js/ui/online.js / css/online.css）
# v2.0 A35：首页菜单换成 ui/boot_menu（方案 B），这些旧联机菜单素材不再同步 / 不再预加载（美术可删，见 docs/art_asset_format.md §14.6）
ONLINE_DEPRECATED = {'screen_title_online_art.png', 'btn_menu_solo_115x24x3.png', 'btn_menu_create_115x24x3.png', 'btn_menu_join_115x24x3.png', 'chip_nickname_9s_16x12.png'}
online = {}
for rel in sorted(files):
    if rel.startswith('ui/online/') and rel.endswith('.png') and os.path.basename(rel) not in ONLINE_DEPRECATED:
        p = cp(rel)
        if not p: continue
        b = os.path.basename(rel)[:-4]
        m = re.search(r'_(\d+)x(\d+)(?:x(\d+))?$', b)
        k = re.sub(r'_\d+x\d+(x\d+)?$', '', b)
        online[('world/' if '/world/' in rel else '') + k] = {'src': p, 'w': int(m.group(1)) if m else None, 'h': int(m.group(2)) if m else None, 'frames': int(m.group(3) or 1) if m else 1, 'slice': sl(rel)}
# 布局坐标（launch_ui.json / pit_timing_ui.json）已按 art 网格写进 css/style.css 与 main.js；不内联（其中的文件名会被预加载器当成路径）
# v1.2 宽赛道地面件（track/wide/*，几何无关，按文件名主干索引；烘焙 / 实时叠加用）
wide = {}
for rel in sorted(files):
    if rel.startswith('track/wide/') and rel.endswith('.png') and '废弃' not in str(files[rel].get('status', '')):  # 已废弃条目（v1.2 五灯灯板）不再同步
        p = cp(rel)
        if p:
            b = os.path.basename(rel)[:-4]
            k = b if b.startswith('road_') else re.sub(r'_\d+x\d+(x\d+)?$', '', b)
            wide[k] = {'src': p, 'frames': files[rel].get('frames') or 1}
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
                     'screens/screen_result_art', 'screens/podium_p1_22x16x11', 'screens/podium_p2_22x16x7', 'screens/podium_p3_22x16x5'] + \
                    [f'hud/zone_tag_{z}_26x14' for z in 'ABC'] + [f'hud/slot_cell_{b}' for b in BR] + [f'hud/set_chip_{b}' for b in BR] + [f'hud/pip_on_{b}' for b in BR] + ['hud/pip_off']:
        rel = f'ui/{st}/{rel_name}.png'; p = cp(rel)
        if p: ui[rel_name.split('/')[-1]] = {'src': p, 'slice': sl(rel)}
    # v2.0 A35：旧标题底图 screen_title_art_v13 / screen_title_online_art 已被首页方案 B（ui/boot_menu）取代，不再同步
    props = {}
    for f in glob.glob(os.path.join(ART, 'props', st, '*.png')):
        rel = os.path.relpath(f, ART); p = cp(rel)
        if p:
            m = files.get(rel, {}); nm = re.sub(r'^prop_|_\d+x\d+x\d+\.png$', '', os.path.basename(f))
            props[nm] = {'src': p, 'sliceW': m.get('sliceW'), 'sliceH': m.get('sliceH'), 'count': m.get('layers')}
    tiles = None
    if have(f'track/tiles/{st}/tileset_16.png'):
        tiles = {'src': cp(f'track/tiles/{st}/tileset_16.png'), 'tile': 16, 'names': files[f'track/tiles/{st}/tileset_16.png'].get('tiles')}
    tiles_wide = None
    if have(f'track/tiles/{st}/tileset_wide_16.png'):
        tiles_wide = {'src': cp(f'track/tiles/{st}/tileset_wide_16.png'), 'tile': 16, 'names': files[f'track/tiles/{st}/tileset_wide_16.png'].get('tiles')}
    themes[sid] = {'name': name, 'palette': pal, 'ui': {k: v for k, v in ui.items() if v}, 'props': props, 'tileset': tiles, 'tilesetWide': tiles_wide, 'wide': wide}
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
# 赛道成品图（风格 A）：必须与当前几何一致才接入（尺寸 = 开发导出 track_centerline_1.2px.json 的 sizePx，且 geometryId 一致或未标注）。
# 不一致（例如按旧几何画的图）→ track.image = null，游戏回退程序烘焙。
track_out = {'image': None, 'deco': None, 'props': None, 'sizePx': None, 'geometryId': None, 'skipped': None}
_tdef = json.load(open(os.path.join(ROOT, 'config', 'track.json')))
_gid = _tdef.get('geometryId')
_meta_p = os.path.join(ART, 'track', 'track_centerline_1.2px.json')
_meta = json.load(open(_meta_p)) if os.path.exists(_meta_p) else {}
_expect = _meta.get('sizePx') if _meta.get('geometryId') == _gid else None
track_out['geometryId'] = _gid
_rel = 'track/track_art_A_1.2px.png'
if have(_rel):
    f = files[_rel]
    sz = [int(v) for v in str(f.get('size', '0×0')).split('×')] if '×' in str(f.get('size', '')) else None
    ok = _expect is not None and sz == _expect and f.get('geometryId', _gid) == _gid
    if ok:
        track_out['image'] = cp(_rel); track_out['sizePx'] = sz
        if have('track/track_props_A_1.2px.json'): track_out['props'] = cp('track/track_props_A_1.2px.json')
        # v1.4 联机底图：去掉错位的第 9 格框、烤入第 9 / 10 格并排框；须与单机图同尺寸同原点（按 PNG 实际尺寸核对）
        _ro = 'track/track_art_A_online_1.2px.png'
        if have(_ro):
            import struct
            with open(os.path.join(ART, _ro), 'rb') as _fh: _hd = _fh.read(24)
            _wh = list(struct.unpack('>II', _hd[16:24]))
            if _wh == sz: track_out['imageOnline'] = cp(_ro)
            else: print(f'联机赛道图尺寸 {_wh} ≠ 单机图 {sz}，未接入（联机回退单机图 + 运行时并排框贴图）')
        # v1.3：成品图已含全部装饰，不再同步 deco 层
    else:
        track_out['skipped'] = f'{_rel}: size {sz} / 期望 {_expect}（geometryId {_gid}）不一致，回退程序烘焙'
# v2.0e 多赛道 A36–A43：赛道 UI 整目录（assets/ui/tracks/，tracks_ui.json 为布局表）+ 三条新赛道整图 / 联机图 / props。
# 成品图必须与开发导出的几何一致（尺寸 = assets/track/track_centerline_<id>_1.2px.json 的 sizePx，且 props.geometry.source = dev-export），否则 image = null → 程序烘焙兜底。
_tui_src = os.path.join(ART, 'ui', 'tracks')
if os.path.isdir(_tui_src):
    _tui_dst = os.path.join(ROOT, 'assets', 'ui', 'tracks'); shutil.rmtree(_tui_dst, ignore_errors=True); shutil.copytree(_tui_src, _tui_dst)
tracks_out = {}
try: _tdefs = json.load(open(os.path.join(ROOT, 'config', 'meta.json'))).get('tracks', {}).get('defs', {})
except Exception: _tdefs = {}
import struct
def _pngwh(p):
    with open(p, 'rb') as fh: hd = fh.read(24)
    return list(struct.unpack('>II', hd[16:24]))
for _id in _tdefs:
    _o = {'image': None, 'imageOnline': None, 'props': None, 'sizePx': None, 'skipped': None}
    _cl = os.path.join(ART, 'track', f'track_centerline_{_id}_1.2px.json')
    _exp = json.load(open(_cl)).get('sizePx') if os.path.exists(_cl) else None
    _ri, _ro, _rp = f'track/tracks/{_id}/track_art_{_id}_A_1.2px.png', f'track/tracks/{_id}/track_art_{_id}_A_online_1.2px.png', f'track/tracks/{_id}/track_props_{_id}_1.2px.json'
    _src = None
    if os.path.exists(os.path.join(ART, _rp)):
        try: _src = json.load(open(os.path.join(ART, _rp))).get('geometry', {}).get('source')
        except Exception: _src = None
    if have(_ri) and _exp and _pngwh(os.path.join(ART, _ri)) == _exp and _src == 'dev-export':
        _o['image'] = cp(_ri); _o['sizePx'] = _exp; _o['props'] = cp(_rp) if have(_rp) else None
        if have(_ro) and _pngwh(os.path.join(ART, _ro)) == _exp: _o['imageOnline'] = cp(_ro)
    else:
        _o['skipped'] = f'{_ri}: 尺寸 / 几何来源（{_src}）与开发导出 {_exp} 不一致或缺图 → 程序烘焙'
        print('赛道图未接入：', _o['skipped'])
    tracks_out[_id] = _o
out = {
  '_comment': '由 tools/sync_assets.py 依据 ../assets/manifest.json 生成；手改会被覆盖（自定义项放 config/assets.local.json 不存在时忽略）。null/缺省 = 程序化占位。',
  'pxPerUnit': 1.2, 'logical': {'w': 195, 'h': 422, 'scale': 2},
  'cars': cars,
  'liveryColors': {'player': '#f2f2f0', 'ai': ['#b9bfcc', '#ff8a1f', '#8a5cf6', '#2f4fa8', '#ff5fa2', '#3a3d46', '#2c6b3a', '#c9a227', '#8a1a2c']},
  'icons': icons, 'fx': fx, 'fonts': fonts, 'themes': themes,
  'track': track_out,
  'tracks': tracks_out,
  'v13ui': v13ui,
  'online': online,
  # 观众换色表（美术 fx/crowd_palette.json 未列入 manifest → 内联数据，不复制文件，避免 404）
  'crowdPalette': (lambda p: json.load(open(p)) if os.path.exists(p) else None)(os.path.join(ART, 'fx', 'crowd_palette.json')),
}
json.dump(out, open(os.path.join(ROOT, 'config', 'assets.json'), 'w'), ensure_ascii=False, indent=1)
shutil.copyfile(DEX, os.path.join(ROOT, 'assets', 'cars', 'dex45_slices.png'))
print(f'copied {len(copied)} files; fonts: {fonts}')
if track_out['skipped']: print('赛道成品图未接入：', track_out['skipped'])
# 卡池 / 套装校验（与浏览器加载时同一套规则）；有错误时同步脚本以非 0 退出
import subprocess, sys
_v = subprocess.run(['node', os.path.join(ROOT, 'tools', 'validate_config.mjs')])
if _v.returncode: sys.exit('config 校验失败（见上方错误），请修正 config/cards.json / sets.json')
