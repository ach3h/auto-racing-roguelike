# tools/ 数值验算脚本（非正式代码）

对应规格：`docs/mvp_spec.md` **v1.3**（15 秒一圈、3 个超车区、递增圈奖励、起步反应）。所有数值都从规格 **§12.1 配置 JSON** 直接读取（`spec_cfg.py` 负责解析），改规格后不用改脚本。
正式平衡以 `game/tools/headless.mjs`（D13，真实模拟 + 自动玩家）为准；这里的脚本只用来快速看趋势。

| 文件 | 作用 |
|---|---|
| `spec_cfg.py` | 读 `docs/mvp_spec.md` 里 "### 12.1" 后的第一个 ```json 代码块；`pit_loss()` = `pit.laneTimeSec + pit.stationarySec`（10 s） |
| `tire_calc.py` | §6 轮胎策略粗算：25 圈内 0–3 停所有胎序 × 圈数分配的总损失（轮胎 + 进站，不含车流），并复现 §6.2 逐圈表、§6.4 对照表 |
| `draw_calc.py` | §4.3 抽签次数估算：发车积分 + 递增圈奖励（`draw.lapReward`）× 阶梯费用，按几种确定性策略算一场抽几次、剩多少积分、理论上限 |
| `race_mc.py` | §12.3 圈级蒙特卡洛：玩家末位发车，按构筑质量档位 × 进站策略统计平均名次 / 前三率 / P1 率 |

## 运行（Python 3，无第三方依赖）

```bash
cd tools
python3 tire_calc.py                 # 最优策略前 12 + §6.4 对照
python3 tire_calc.py --table         # 加印 §6.2 逐圈损失表
python3 tire_calc.py --wear-mul 0.82 --pit 3.5   # 例：TYR 80（磨损 −18%）+ 闪电进站（v1.3 −1.5 s，进站 5 → 3.5 s）

python3 draw_calc.py                 # §4.3 抽数估算（--base/--step/--every 可覆盖圈奖励）
python3 tire_calc.py --spec ../notes/mvp_spec_v12b.md   # v1.3 起 --spec 真正生效（以前 import 时就读默认规格）
python3 race_mc.py --launch perfect --launch-eff 0.5   # §2.4 玩家起步：none/good/perfect/jump；AI 起步随机始终开启
python3 race_mc.py                   # 默认 4 档 × 2 策略 × 1500 局（约 5 秒）
python3 race_mc.py --growth 2.5 --zone-b 0.35  # 覆盖 ai.growthPerLap 和 B 区 baseProb
python3 race_mc.py -n 3000 --tiers 1.0 --strats S7-H18,M12-M13,M12-H13
```

`race_mc.py` 参数：
- 覆盖规格值：`--growth`（ai.growthPerLap）、`--zone-a/--zone-b/--zone-c`（各区 baseProb）、`--kpace`、`--laps`；`--spec` 指定别的规格文件。
- 跑法：`-n` 每档局数、`--tiers` 构筑质量档位、`--strats` 玩家策略（格式 `M12-H13`，圈数之和须等于总圈数）、`--seed`。
- 模型假设（规格里没有，脚本自定）：`--build-start 8 --build-rate 2.4 --build-cap`（玩家"有效 Pace"加成 = 质量 × (8 + 2.4 × 圈)，含零件 / 套装 / 技能 / 速度倍率）、`--luck 0.10`（每局抽卡运气 ±10%）、`--atk-bonus 15`。
  默认值的校准：D13 基础自动玩家按实际圈时反推，有效加成约第 4 圈 +21、第 10 圈 +28、第 16 圈 +39、第 20 圈 +45；圈级模型的车流更"干净"，所以取 2.4/圈，使 **质量 1.0 + 中→硬 ≈ D13 基础自动玩家**（平均名次约 4.6）。

## 圈级模型做了什么 / 没做什么

- 做了：§3.2 圈时公式（含轮胎损失、噪声，赌徒 σ 0.2）；AI 每圈成长；§7 性格（ATK/DEF、磨损倍率、激进型冲刺、防守型 DEF +10、磨损阈值提前进站、§7.3 选胎规则、最后 2 圈不进站）；§3.3 三个超车区各判定一次（base + kAD·(ATK−DEF) + kCOR·ΔPace + kΔ·Δ圈时，夹在 0.05–0.90），失败锁定在前车后 0.12 s；进站 5 s 且进站当圈不参与超车判定。
- 没做：横向并排、乱流 / 尾流、技能时机、真实抽卡。所以 baseProb 的影响比真实游戏小，P1 率普遍比 D13 低；看相对趋势，不看绝对值。

## v1.3 改动说明（2026-12-10）

- `tire_calc.py`：修复 `--spec` 无效（以前 import 时就读默认规格，`loss()` 默认值也在 import 时固定）；现在默认规格延迟到真正用到时才读。§6.4 对照多列"软 8→软 8→软 9"。
- `race_mc.py`：第 1 圈完赛时间加入起步偏移（玩家：`--launch` + `--launch-eff`；AI：`launch.ai` 随机反应、激进型偏快和 3% 抢跑，每车固定消耗 3 个随机数，不同 `--launch` 模式下随机流一致）；输出多一列"第 1 圈后名次"。读 v1.2 规格（无 `launch` 字段）时行为不变。
- `draw_calc.py`：新增。
- 模型假设 `--build-start 8 --build-rate 2.4` 未改：质量 1.0 ≈ v1.2 基础自动玩家，≈ 1.07 对应零件优先自动玩家（见规格 §12.3）；圈奖励递增后构筑曲线会变，请用 D13 实测重新校准。
