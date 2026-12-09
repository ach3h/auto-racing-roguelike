#!/usr/bin/env python3
# 圈级蒙特卡洛（§12.3）：验证"末位发车靠构筑 + 进站能追到前三"
# 数值全部读自 docs/mvp_spec.md §12.1；只有"玩家构筑曲线"是本脚本的模型假设（见 --build-start / --build-rate / --build-cap）。
# 注意：这是圈级近似（没有横向并排、技能时机、抽卡细节）。正式平衡以 game/tools/headless.mjs（D13）为准。
import argparse, random, statistics
import spec_cfg
from tire_calc import loss

NAME = {'S': '软', 'M': '中', 'H': '硬'}
# §7.1 赌徒"每局随机：硬→软 / 软→硬 / 两停"（规格 JSON 里写的是 "random"，具体三种在此展开）
GAMBLER_STRATS = [[('H', 16), ('S', 9)], [('S', 8), ('H', 17)], [('S', 7), ('M', 11), ('S', 7)]]

def build_params(a, cfg):
    g, at, ov = cfg['race'], cfg['attributes'], cfg['overtake']
    zones = [dict(z) for z in ov['zones']]
    for z in zones:
        v = getattr(a, 'zone_' + z['id'].lower(), None)
        if v is not None: z['baseProb'] = v
    return dict(
        laps=a.laps or g['laps'], base=g['baseLapTime'], grid_gap=g['gridGapSec'], sigma=g['lapNoiseSigma'],
        attr_base=at['base'], k_pace=a.kpace if a.kpace is not None else at['kPace'],
        growth=a.growth if a.growth is not None else cfg['ai']['growthPerLap'],
        no_pit_last=cfg['ai']['noPitLastLaps'], pit=spec_cfg.pit_loss(cfg),
        zones=zones, pmin=ov['minProb'], pmax=ov['maxProb'], trigger=ov['triggerGapSec'],
        passed_pen=ov['passedPenaltySec'], fail_pen=ov['failPenaltySec'], lock_gap=ov['followLockGapSec'],
        tires=cfg['tires'], pers=cfg['ai']['personalities'], grid=cfg['ai']['grid'],
        cap=a.build_cap, rate=a.build_rate, start=a.build_start, luck=a.luck, atk_bonus=a.atk_bonus)

def tire_rule(remaining):  # §7.3 进站后选胎
    return 'S' if remaining <= 8 else 'M' if remaining <= 13 else 'H'

def player_bonus(P, lap, skill):
    """玩家"有效 Pace"加成（相对 50，含零件 + 套装 + 技能 + 速度倍率）= 质量 × min(start + rate×圈, cap)。
    校准依据（2026-12-09，D13 v1.2 基础自动玩家，80 局实际圈时反推）：约 +21（第 4 圈）、+28（第 10 圈）、+39（第 16 圈）、+45（第 20 圈），
    斜率约 2.1；本模型车流更"干净"，取 rate=2.4 时 1.0 档的平均名次 / 前三率与 D13 基础自动玩家（4.62 / 43.7%）接近。skill 是构筑质量倍数。"""
    return skill * min(P['start'] + P['rate'] * lap, P['cap'])

def run(P, skill, strat, seed):
    rnd = random.Random(seed)
    skill = skill * max(0.0, rnd.gauss(1.0, P['luck']))   # 每局抽卡运气
    tires, laps = P['tires'], P['laps']
    cars = []
    for i, d in enumerate(P['grid']):
        pe = P['pers'][d['type']]
        s = d['strategy'] if d['strategy'] != 'random' else rnd.choice(GAMBLER_STRATS)
        cars.append(dict(name=d['name'], ai=True, type=d['type'], pe=pe, base=d['pace'], atk=pe['atk'], dfn=pe['def'],
                         wm=pe['wearMul'], sigma=pe.get('noiseSigma', P['sigma']), strat=[tuple(x) for x in s], t=i * P['grid_gap']))
    cars.append(dict(name='P', ai=False, type='player', pe={}, base=P['attr_base'], atk=P['attr_base'], dfn=P['attr_base'],
                     wm=1.0, sigma=P['sigma'], strat=list(strat), t=len(P['grid']) * P['grid_gap']))
    for c in cars:
        c.update(stint=0, comp=c['strat'][0][0], wear=0.0, lapin=0, stops=0)
    for lap in range(laps):
        order = sorted(cars, key=lambda c: c['t'])
        new, tl = {}, {}
        for c in cars: c['pitted'] = False
        for idx, c in enumerate(order):
            if c['ai']:
                c['pace'] = c['base'] + P['growth'] * lap
            else:
                c['pace'] = P['attr_base'] + player_bonus(P, lap, skill)
                c['atk'] = P['attr_base'] + P['atk_bonus'] * skill
            wm = c['wm']
            lt = P['base'] - P['k_pace'] * (c['pace'] - P['attr_base']) + loss(c['comp'], c['wear'], tires) + rnd.gauss(0, c['sigma'])
            pe = c['pe']
            if 'pushGapSec' in pe and idx > 0 and c['t'] - order[idx - 1]['t'] < pe['pushGapSec']:   # 激进型冲刺
                lt += pe['pushLapDelta']; wm *= pe['pushWearMul']
            tl[c['name']] = lt
            # 进站决定（过线时：本圈跑完是否进站）
            remaining = laps - (lap + 1)
            planned = c['stint'] < len(c['strat']) - 1 and c['lapin'] >= c['strat'][c['stint']][1] - 1
            wear_end = c['wear'] + wm / tires[c['comp']]['life']
            forced = c['ai'] and wear_end >= pe['pitWearThreshold']
            allow = remaining > P['no_pit_last'] or wear_end >= 1.0
            if remaining > 0 and allow and (planned or forced):
                lt += P['pit']; c['stops'] += 1; c['pitted'] = True
                if c['stint'] < len(c['strat']) - 1:
                    c['stint'] += 1; nxt = c['strat'][c['stint']][0]
                else:
                    nxt = tire_rule(remaining)
                c['comp'], c['wear'], c['lapin'] = nxt, 0.0, 0
            else:
                c['wear'] = wear_end; c['lapin'] += 1
            new[c['name']] = c['t'] + lt
        # 超车：后车要越过前车必须赢下判定；每圈 3 个超车区，每区每对车 1 次判定
        for i in range(1, len(order)):
            f = order[i]
            for j in range(i - 1, -1, -1):
                l = order[j]
                if f['pitted'] or l['pitted']:
                    continue   # §6.3 进站中不参与超车判定（维修通道里互不阻挡）
                if new[f['name']] >= new[l['name']] + P['lock_gap']:
                    break   # 没追到跟车锁定距离，不需要判定
                delta = tl[l['name']] - tl[f['name']]     # 前车目标圈时 − 后车目标圈时
                dfn = l['dfn'] + (l['pe'].get('blockDefBonus', 0))
                ok = False
                for z in P['zones']:
                    p = z['baseProb'] + z['atkDefCoef'] * (f['atk'] - dfn) + z['corCoef'] * (f['pace'] - l['pace']) + z['paceDeltaCoef'] * delta
                    p = max(P['pmin'], min(P['pmax'], p))
                    if rnd.random() < p: ok = True; break
                    new[f['name']] += P['fail_pen'] / len(P['zones'])
                if ok:
                    new[l['name']] += P['passed_pen']
                else:
                    new[f['name']] = max(new[f['name']], new[l['name']] + P['lock_gap'])
                    break
        for c in cars: c['t'] = new[c['name']]
    order = sorted(cars, key=lambda c: c['t'])
    return [c['name'] for c in order].index('P') + 1

def parse_strat(s):  # "M12-H13"
    out = []
    for part in s.split('-'):
        out.append((part[0].upper(), int(part[1:])))
    return out

def main():
    ap = argparse.ArgumentParser(description='§12.3 圈级蒙特卡洛（数值读自规格 §12.1）')
    ap.add_argument('--spec', help='规格文档路径（默认 ../docs/mvp_spec.md）')
    ap.add_argument('-n', '--n', type=int, default=1500, help='每档局数（默认 1500）')
    ap.add_argument('--growth', type=float, help='覆盖 ai.growthPerLap')
    ap.add_argument('--zone-a', type=float, help='覆盖 A 区 baseProb')
    ap.add_argument('--zone-b', type=float, help='覆盖 B 区 baseProb')
    ap.add_argument('--zone-c', type=float, help='覆盖 C 区 baseProb')
    ap.add_argument('--kpace', type=float, help='覆盖 attributes.kPace')
    ap.add_argument('--laps', type=int, help='覆盖 race.laps（注意：轮胎寿命不随之缩放）')
    ap.add_argument('--tiers', default='0.6,0.8,1.0,1.2', help='构筑质量档位（1.0 ≈ D13 基础自动玩家）')
    ap.add_argument('--strats', default='M12-H13,S7-M11-S7', help='玩家策略，逗号分隔，如 S7-H18,M12-M13')
    ap.add_argument('--build-start', type=float, default=8.0, help='[模型假设] 第 1 圈的有效 Pace 加成（质量 1.0）')
    ap.add_argument('--build-rate', type=float, default=2.4, help='[模型假设] 每圈有效 Pace 增长（质量 1.0；2.4 使 1.0 档结果接近 D13 基础自动玩家）')
    ap.add_argument('--build-cap', type=float, default=999.0, help='[模型假设] 有效 Pace 加成上限（默认不封顶）')
    ap.add_argument('--luck', type=float, default=0.10, help='[模型假设] 每局构筑运气的相对标准差（0.10 = ±10%%）')
    ap.add_argument('--atk-bonus', type=float, default=15.0, help='[模型假设] 质量 1.0 时玩家 ATK 加成')
    ap.add_argument('--seed', type=int, default=0, help='种子起点')
    a = ap.parse_args()
    cfg = spec_cfg.load(a.spec)
    P = build_params(a, cfg)
    zs = '  '.join(f"{z['id']}:{z['baseProb']:.2f}" for z in P['zones'])
    print(f"规格 {cfg['_specVersion']}  圈数 {P['laps']}  基准圈时 {P['base']}s  kPace {P['k_pace']}  噪声 σ {P['sigma']}s  进站 {P['pit']}s  "
          f"AI 成长 {P['growth']}/圈  超车区 baseProb {zs}  发车间隔 {P['grid_gap']}s  每档 {a.n} 局")
    cap = '' if P['cap'] >= 999 else f", 上限 {P['cap']}"
    print(f"玩家模型：有效 Pace 加成 = 质量×({P['start']} + {P['rate']}×圈{cap})，ATK +{P['atk_bonus']}×质量，每局运气 σ {P['luck']:.0%}（1.0 ≈ D13 基础自动玩家）\n")
    print(f"{'构筑质量':<6} {'策略':<14} {'平均名次':>6} {'前三':>6} {'P1':>6}")
    for skill in [float(x) for x in a.tiers.split(',')]:
        for st in a.strats.split(','):
            strat = parse_strat(st)
            assert sum(n for _, n in strat) == P['laps'], f'策略 {st} 圈数之和不等于 {P["laps"]}'
            r = [run(P, skill, strat, a.seed + s) for s in range(a.n)]
            label = '→'.join(f'{NAME[c]}{n}' for c, n in strat)
            print(f"{skill:<10.1f} {label:<14} {statistics.mean(r):>8.2f} {sum(x <= 3 for x in r) / len(r):>7.1%} {sum(x == 1 for x in r) / len(r):>6.1%}")

if __name__ == '__main__':
    main()
