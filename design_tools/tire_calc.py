#!/usr/bin/env python3
# 轮胎策略粗算（§6）：N 圈内各种进站策略的总时间损失（只看轮胎 + 进站，不含车流）
# 数值全部来自 docs/mvp_spec.md §12.1（tires / pit / race.laps）。
import argparse, itertools
import spec_cfg

_DEFAULT = {}

def default_tires():
    """默认规格的 tires 配置。延迟到第一次用到时才读（v1.3 修复：以前 import 时就读默认规格，--spec 对 import 阶段无效）"""
    if 'tires' not in _DEFAULT:
        _DEFAULT['tires'] = spec_cfg.load()['tires']
    return _DEFAULT['tires']

def loss(c, w, tires=None):
    """§6.2 单圈轮胎损失（相对基准圈时，秒），w = 圈初磨损（1.0 = 寿命用尽）"""
    t = tires or default_tires()
    d = t[c]
    wc = min(w, 1.0)
    x = d['baseDelta'] + d['linLoss'] * wc
    if w > t['cliffStart']:
        x += t['cliffK'] * (wc - t['cliffStart']) ** 2
    if w >= 1.0:
        x += t['wornPenaltySec']
    return x

def stint(c, n, wear_mul=1.0, tires=None):
    t = tires or default_tires()
    return sum(loss(c, i * wear_mul / t[c]['life'], t) for i in range(n))   # 圈初磨损

def strat_time(seq, pit, wear_mul=1.0, tires=None):
    return sum(stint(c, n, wear_mul, tires) for c, n in seq) + pit * (len(seq) - 1)

def parts(total, k, min_len=1):
    if k == 1:
        if total >= min_len: yield (total,)
        return
    for i in range(min_len, total - min_len * (k - 1) + 1):
        for r in parts(total - i, k - 1, min_len): yield (i,) + r

def search(laps, pit, max_stops=3, wear_mul=1.0, tires=None):
    """每种胎序取最优圈数分配，返回 [(总损失, 胎序, 圈数分配)]，按总损失升序"""
    res = []
    for stops in range(max_stops + 1):
        for comps in itertools.product('SMH', repeat=stops + 1):
            best = None
            for p in parts(laps, stops + 1):
                t = strat_time(list(zip(comps, p)), pit, wear_mul, tires)
                if best is None or t < best[0]: best = (t, p)
            if best: res.append((best[0], comps, best[1]))
    res.sort()
    return res

def fmt(comps, p):
    name = {'S': '软', 'M': '中', 'H': '硬'}
    return ' → '.join(f'{name[c]}{n}' for c, n in zip(comps, p))

def main():
    ap = argparse.ArgumentParser(description='§6 轮胎策略粗算（数值读自规格 §12.1）')
    ap.add_argument('--spec', help='规格文档路径（默认 ../docs/mvp_spec.md）')
    ap.add_argument('--laps', type=int, help='比赛圈数（默认 race.laps）')
    ap.add_argument('--pit', type=float, help='进站总损失秒数（默认 pit.laneTimeSec + pit.stationarySec）')
    ap.add_argument('--wear-mul', type=float, default=1.0, help='磨损倍率（TYR / 套装，默认 1.0）')
    ap.add_argument('--max-stops', type=int, default=3)
    ap.add_argument('--top', type=int, default=12, help='列出前几名策略')
    ap.add_argument('--table', action='store_true', help='打印 §6.2 逐圈轮胎损失表')
    a = ap.parse_args()
    cfg = spec_cfg.load(a.spec)
    tires = cfg['tires']
    laps = a.laps or cfg['race']['laps']
    pit = a.pit if a.pit is not None else spec_cfg.pit_loss(cfg)
    print(f"规格 {cfg['_specVersion']}（{cfg['_specPath']}）  圈数 {laps}  基准圈时 {cfg['race']['baseLapTime']}s  进站损失 {pit}s  磨损倍率 {a.wear_mul}")
    for k in 'SMH':
        d = tires[k]
        print(f"  {k}: 新胎 {d['baseDelta']:+.2f}s  寿命 {d['life']} 圈  线性 +{d['linLoss']}s  悬崖 {tires['cliffStart']:.0%} 起 K={tires['cliffK']}  磨穿 +{tires['wornPenaltySec']}s/圈")
    if a.table:
        print('\n§6.2 逐圈损失（圈初磨损，秒）：')
        for k in 'SMH':
            n = tires[k]['life'] + 2
            print(f"  {k}: " + ' '.join(f'{i+1}:{loss(k, i * a.wear_mul / tires[k]["life"], tires):+.2f}' for i in range(n)))
    res = search(laps, pit, a.max_stops, a.wear_mul, tires)
    print(f'\n最优策略前 {a.top}（每种胎序取最优圈数分配；总损失 = 轮胎损失合计 + 进站）：')
    best = res[0][0]
    for t, c, p in res[:a.top]:
        stops = len(c) - 1
        print(f'  {t:+7.2f}s  (+{t - best:4.2f})  {stops} 停  {fmt(c, p)}')
    print('\n§6.4 对照（固定圈数分配）：')
    for seq in ([('S', 7), ('H', 18)], [('M', 12), ('M', 13)], [('M', 12), ('H', 13)], [('S', 7), ('M', 11), ('S', 7)], [('S', 8), ('S', 8), ('S', 9)], [('H', 25)]):
        if sum(n for _, n in seq) != laps: continue
        print(f"  {fmt([c for c,_ in seq], [n for _,n in seq]):<22} {strat_time(seq, pit, a.wear_mul, tires):+7.2f}s")

if __name__ == '__main__':
    main()
