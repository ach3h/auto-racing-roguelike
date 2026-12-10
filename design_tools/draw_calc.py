#!/usr/bin/env python3
# §4.3 抽签次数估算：积分收入（含 v1.3 递增圈奖励）× 阶梯费用 → 一场能抽几次（确定性策略，不含选卡运气）
# 数值读自 docs/mvp_spec.md §12.1（draw.startPoints / draw.lapReward / draw.costLadder / race.laps）。
import argparse
import spec_cfg

def cost_at(n, cfg):
    """同一圈内第 n 抽(1 起)的费用"""
    d = cfg['draw']; lad = d['costLadder']
    if n <= len(lad): return lad[n - 1]
    c, inc = lad[-1], d['costIncrementAfterLadder']
    for _ in range(n - len(lad)):
        c += inc; inc += d['costIncrementGrowth']
    return c

def reward(lap, cfg):
    """第 lap 圈跑完过线时发的积分（lap = 1..laps-1）；兼容 v1.2 的 pointsPerLap"""
    d = cfg['draw']
    if 'lapReward' in d:
        r = d['lapReward']
        return r['base'] + r['step'] * ((lap - 1) // r['everyLaps'])
    return d['pointsPerLap']

def simulate(cfg, per_lap_cap, spend_all=False, timeout=0.0, bank_until=0):
    """策略：每圈最多抽 per_lap_cap 次（买得起才抽）；spend_all=False 时只在积分 ≥ 本次费用 + 预留 0 时抽
    bank_until：前 N 圈只抽 1 次（攒分），之后放开到 per_lap_cap。
    timeout：超时（白花积分、没拿到卡）的比例，只用来换算"有效选卡次数"。返回 (总抽数, 有效选卡数, 剩余积分, 每圈抽数列表)"""
    laps = cfg['race']['laps']; pts = cfg['draw']['startPoints']; per_lap = []
    total = 0
    for lap in range(1, laps + 1):
        cap = 1 if lap <= bank_until else per_lap_cap
        n = 0
        while n < cap and pts >= cost_at(n + 1, cfg):
            pts -= cost_at(n + 1, cfg); n += 1
        total += n; per_lap.append(n)
        if lap < laps: pts += reward(lap, cfg)
    return total, total * (1 - timeout), pts, per_lap

def income(cfg):
    laps = cfg['race']['laps']
    return cfg['draw']['startPoints'] + sum(reward(l, cfg) for l in range(1, laps))

def theoretical_max(cfg):
    """理论上限：把所有积分按"每圈第 1、2、3… 抽的边际费用从低到高"凑，不考虑积分到账先后"""
    laps = cfg['race']['laps']; pool = income(cfg)
    costs = sorted(cost_at(k, cfg) for k in range(1, 9) for _ in range(laps))
    n = 0
    for c in costs:
        if pool >= c: pool -= c; n += 1
        else: break
    return n

def main():
    ap = argparse.ArgumentParser(description='§4.3 抽签次数估算')
    ap.add_argument('--spec'); ap.add_argument('--timeout', type=float, default=0.15, help='超时作废比例（默认 15%%）')
    ap.add_argument('--base', type=int); ap.add_argument('--step', type=int); ap.add_argument('--every', type=int)
    a = ap.parse_args()
    cfg = spec_cfg.load(a.spec)
    if 'lapReward' in cfg['draw']:
        for k, v in (('base', a.base), ('step', a.step), ('everyLaps', a.every)):
            if v is not None: cfg['draw']['lapReward'][k] = v
    laps = cfg['race']['laps']
    print(f"规格 {cfg['_specVersion']}  发车 {cfg['draw']['startPoints']}  圈奖励 {cfg['draw'].get('lapReward', cfg['draw'].get('pointsPerLap'))}")
    print('逐圈奖励（第 1..%d 次过线）：%s' % (laps - 1, [reward(l, cfg) for l in range(1, laps)]))
    print(f'基础积分总量 {income(cfg)}；理论抽数上限 {theoretical_max(cfg)}\n')
    print(f"{'策略':<34}{'总抽数':>6}{'有效选卡':>8}{'剩余分':>6}  每圈抽数")
    pols = [('每圈最多 1 抽', 1, 0), ('每圈最多 2 抽', 2, 0), ('每圈最多 3 抽（见分就抽）', 3, 0),
            ('每圈最多 4 抽（爆发型）', 4, 0), ('前 8 圈 1 抽攒分，之后最多 3 抽', 3, 8), ('前 8 圈 1 抽攒分，之后最多 4 抽', 4, 8),
            ('前 12 圈 1 抽攒分，之后最多 4 抽', 4, 12)]
    for name, cap, bank in pols:
        t, eff, rest, pl = simulate(cfg, cap, bank_until=bank, timeout=a.timeout)
        print(f'{name:<30}{t:>8}{eff:>10.1f}{rest:>8}  {"".join(str(x) for x in pl)}')

if __name__ == '__main__':
    main()
