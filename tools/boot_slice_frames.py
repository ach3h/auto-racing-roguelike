#!/usr/bin/env python3
"""把 assets/ui/boot_menu 里的 2 帧 9-slice 卡片（card_main / card_tile：0 正常 / 1 按下）预切成单帧 assets/ui/boot_menu/_f/<名>_f<N>.png
（CSS border-image 不能选帧）。sync_assets.py 复制 ui/boot_menu 之后会调用；也可单独运行。"""
import os, re
from PIL import Image
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
D = os.path.join(ROOT, 'assets', 'ui', 'boot_menu'); O = os.path.join(D, '_f'); os.makedirs(O, exist_ok=True)
for f in sorted(os.listdir(D)):
    m = re.match(r'(card_main_9s|card_tile_9s)_(\d+)x(\d+)x(\d+)\.png$', f)
    if not m: continue
    n = int(m.group(4)); im = Image.open(os.path.join(D, f)).convert('RGBA'); w = im.width // n
    for i in range(n): im.crop((i * w, 0, (i + 1) * w, im.height)).save(os.path.join(O, f'{m.group(1)}_f{i}.png'))
print('boot_menu 单帧切片：', len(os.listdir(O)))
