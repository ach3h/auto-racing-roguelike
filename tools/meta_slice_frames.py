#!/usr/bin/env python3
"""把 assets/ui/meta 里的多帧 9-slice 图（按钮 / chip / 倒计时胶囊 / 积分表行）预切成单帧文件 assets/ui/meta/_f/<名>_f<N>.png
（CSS border-image 不能选帧）。sync_assets.py 复制 ui/meta 之后会调用；也可单独运行。"""
import os, re, sys
from PIL import Image
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
D = os.path.join(ROOT, 'assets', 'ui', 'meta'); O = os.path.join(D, '_f'); os.makedirs(O, exist_ok=True)
for f in sorted(os.listdir(D)):
    m = re.match(r'(btn_meta_(?:blank|small|mini)_\w+_9s|chip_tag_9s|pill_countdown_9s|league_row_9s|seg_tab_9s)_(\d+)x(\d+)x(\d+)\.png$', f)
    if not m: continue
    base = m.group(1) + ('_h18' if m.group(1) == 'league_row_9s' and m.group(3) == '18' else '')  # 一屏版紧凑积分行 12×18 与第一版 12×20 并存
    n = int(m.group(4)); im = Image.open(os.path.join(D, f)).convert('RGBA'); w = im.width // n
    for i in range(n): im.crop((i * w, 0, (i + 1) * w, im.height)).save(os.path.join(O, f'{base}_f{i}.png'))
print('meta 单帧切片：', len(os.listdir(O)))
