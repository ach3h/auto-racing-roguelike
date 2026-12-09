# 自动赛车肉鸽 · MVP 网页版

竖屏 HTML5（手机优先，桌面可玩）。纯静态、无后端、零运行时依赖（原生 ES Modules + Canvas2D + DOM）。
规格：`docs/mvp_spec.md` v1.2（30s 圈、宽赛道、横向换线、3 个超车区）；美术：风格 A「晨星日间」（`assets/manifest.json`）。

在线试玩：https://achlab.top/autorace/

## 运行

```bash
cd game
python3 -m http.server 8080        # 任意静态服务器均可（ES Modules 不支持 file://）
# 打开 http://localhost:8080/
```

URL 参数：

| 参数 | 作用 |
|---|---|
| `?debug=1` | 调试面板：倍速 1/2/4/8、圈数 5/10/15/25、种子、无限积分、超车概率、AI 意图、暂停、自动玩家、导出 JSON 日志 |
| `&seed=42 &laps=10 &speed=4 &auto=1 &autostart=1 &tut=0` | 调试面板的初值（`autostart` 直接开赛） |
| `?balance=spec` | 不叠加 `config/balance.json` 开发调参层 = 纯规格 v1.2 §12.1 数值（对比用；默认叠加） |
| `?export=track` | 导出程序烘焙图 / 无装饰底图 / 中心线 PNG + JSON（给美术整图脚本；见 `window.__export`） |

键盘：空格/D 抽签，1/2/3 选卡（选胎时为软/中/硬），S 跳过，Q/W/E/R 技能，P 进站。

## 工具（Node ≥ 18）

```bash
node tools/headless.mjs 1000 [--ap base|timed] [--laps 25] [--balance spec] [--set game.ai.growthPerLap=2.6] [--set zone.A.baseProb=0.3] [--json out.json]  # D13 无头批量；--ap timed = 掐时机放技能的自动玩家；输出含 meanPartPicks / meanSkillPicks（每局选零件 / 技能张数）、meanSlotsFilled、meanPartLvSum、meanFinalPaceBonus
node tools/check_determinism.mjs   # 验收(4)：录制→同种子回放（含 8× 倍速）哈希一致
node tools/verify_tires.mjs        # 复现 §6.2 逐圈轮胎表与 §6.4 策略总时间
BASE=http://localhost:8080/ python3 tools/selftest_browser.py  # Playwright 竖屏截图 + 控制台错误/404 + FPS + 导出赛道图（写到 TRACK_OUT，默认 ./track_export）
python3 tools/sync_assets.py       # 按美术 manifest.json 同步资产（仅风格 A）、子集化像素字体、生成 config/assets.json
```

固定构筑 / 策略测试入口（只给无头平衡测试用，正常游戏不受影响）：

```bash
node tools/headless.mjs 1000 --plan S8-S8-S9 --tyr 80 --s07 each [--per-seed seeds.json]
```

- `--plan`：玩家固定胎序与每段圈数（圈数之和 = 25，起步胎取第一段），在对应圈预约进站并选下一段胎种；
- `--tyr`：护胎固定为该值，玩家磨损倍率只按 `max(0.5, 1 − 0.006 × (TYR − 50))` 算（忽略零件 / 套装 / S04 的磨损修正，自动玩家也不再用 S04/S08）；
- `--s07 each|once|none`：预约进站时自动生效闪电进站（−3 s），视同“抽到”这张卡，受 S07 每局限一次约束：`each` 与 `once` 现在都最多一次（本局已抽到 S07 时不再注入，自动玩家用自己抽到的那张）；`none` 不注入；
- 输出多了 `meanFinishT`（玩家平均完赛时间，秒）与 `stopsDist`；`--per-seed` 写出每局 seed / 名次 / 完赛时间，便于同种子配对比较。

### 策划验算脚本 `design_tools/`

`design_tools/` = 策划的 `tools/`（v1.2：`spec_cfg.py`、`tire_calc.py`、`race_mc.py`、`README.md`）原样复制，**不要在这里改**，以策划目录为准，更新时整份覆盖。
脚本在 import 时就从 `../docs/mvp_spec.md` §12.1 读参数（`--spec` 参数对 `tire_calc.py` 的模块级加载不生效），而规格文档不在本仓库里：
本地需要把规格放到（或软链到）`docs/mvp_spec.md`（已 gitignore），例如在工作区结构下 `ln -s ../../docs/mvp_spec.md docs/mvp_spec.md`，然后：

```bash
cd design_tools && python3 tire_calc.py --wear-mul 0.82 --pit 7 && python3 race_mc.py -n 1500
```

## 配置（全部数据驱动）

| 文件 | 内容 |
|---|---|
| `config/game.json` | 规格 v1.2 §12.1 原文 JSON（逐字一致；含 overtake.zones[3]、lateral、battle、track、camera） |
| `config/cards.json` | 25 张卡（15 部件 + 10 技能，持续时间按 §5.4 v1.2 秒数）+ meta（稀有度/品牌色/槽位/拖尾配色） |
| `config/sets.json` | 4 品牌 × 2/3 件套效果 |
| `config/track.json` | 晨星环道 v1.2（geometryId morningstar-v1.2）：30 个控制点 + 段类型 + 超车区 A/B/C（判定点/终点/尾流段）+ 维修区 + 理想走线参数 + 环境放置；总长 = game.track.lengthUnits 6750，恒宽 56.8 单位 |
| `config/impl.json` | 规格未定、实现时补的参数（见「实现取舍」） |
| `config/balance.json` | 开发调参覆盖层（默认叠加；`_changes` 列出每项改动；`?balance=spec` / `--balance spec` 不叠加） |
| `config/assets.json` | 资产路径与切片规格（`tools/sync_assets.py` 由美术 manifest 生成，勿手改） |

## 目录

```
game/
  index.html  css/style.css
  js/core/    rng.js config.js track.js tires.js build.js draw.js race.js autoplayer.js balance.js   ← 纯逻辑，无 DOM，浏览器/Node 共用
  js/render/  sprites.js(切片加载/堆叠绘制) trackart.js(无整图时程序烘焙 256px 瓦片 LRU) renderer.js(镜头/车辆缓存/缠斗/观众/门架/特效)
  js/ui/      icons.js(占位图标) audio.js(WebAudio 合成音效)
  js/main.js  屏幕流程、HUD、输入、主循环、调试面板
  config/     见上
  assets/     由 sync_assets.py 从 ../assets 拷贝（美术源文件只读）
  tools/      headless.mjs check_determinism.mjs verify_tires.mjs sync_assets.py dex45_slices.png
```

自动玩家：`AutoPlayer`（基础版：每圈 2 抽、贪心选卡（零件优先：三选一里有能装进空槽或能升级的零件时只在零件里挑，技能卡不挤掉零件；两种自动玩家共用）、中→硬一停，超车技能在区附近且前车 <0.7s 时放）与 `TimedAutoPlayer`（掐时机：判定类技能在进区前 ≤1s 且前车在判定距离内放，速度类提前 min(0.5×持续,3s) 放以缩短差距）。

模块对照（§14）：D1 track.js+trackart.js · D2 renderer.js · D3 race.js · D4 build.js · D5 race.js(pit) · D6 race.js(AI) · D7 draw.js · D8 main.js(HUD) · D9 race.js(效果) · D10 race.js(镜头状态)+renderer.js · D11 main.js(屏幕/教程/结算) · D12 audio.js · D13 headless.mjs+autoplayer.js。

## 美术资产接口

- 比例：1 世界单位 = 1.2px；逻辑画布 195×N（N = 赛道区高/2），CSS ×2 整数放大到 390 宽；UI 在 390×844 层 1× 绘制。
- 车：`assets/cars/car_<id>_17x36x10.png`（水平条带，10 层左→右 = 底→顶，车头朝下）；`car_player`、`car_ai01..09`；
  3 件套整车涂装 `cars/car_player-set-<brand>_17x36x10.png`；第二个 3 件套侧条纹 `cars/car_player-set-<a>-stripe-<b>_17x36x10.png`（a = 先达成）；
  2 件套挂件 `cars/attach/att_<L|R|C>-<brand>_17x36x10.png`（同尺寸透明条带，与车身逐层交错叠加；第 1/2/3 个 2 件套 → 左翼端板 / 右翼端板 / 中央尾灯）。
  缺图回退 DEX 60×120×36（`tools/dex45_slices.png`，红色调换色）。
- UI 9-slice：manifest `slice=[左,上,右,下]` → CSS `border-image`（顺序 上 右 下 左，宽度 ×2）。
- 特效序列帧（水平条带）：`fx_trail_*_8x8x6`、`fx_streak_*_24x5`（nitro/chiyan/chain/gold）、`fx_spark_16x16x6`、`fx_pitsmoke_16x16x8`、`fx_tiresmoke_12x12x6`、`fx_speedlines_195x253x3`、`fx_confetti_4x4x24`；v1.2 新增 `fx_duel_spark_s/l`、`fx_fight_icon_16x16x2`、`fx_kerbdust_14x14x6`、`fx_speedlines_hi_195x253x6`（按 1/zoom 放大 = 屏幕 1:1）、`fx_crowd_stand(_key)_16x48x4`（+ `crowd_palette.json` 换色，内联进 assets.json）、`fx_pitcrew_36x46x10`（10 帧 5fps，叠在 `pit.garages[].pitBox`）。
- 字体：Fusion Pixel 12/10px（OFL），sync_assets.py 按页面实际用字子集化为 woff（≈34/30KB），系统字体回退。
- 赛道底图（v1.2）：`assets/track/track_art_A_1.2px.png`（美术按开发 v1.2 中心线出的成品图，2658×2891，含草地 / 标线 / 看台底座 / 车库 / 立柱等全部装饰）→ `assets.json track.image`；sync_assets.py 只在尺寸 = 开发导出 `track_centerline_1.2px.json` 的 `sizePx` 且 geometryId 一致时接入，否则 `track.image = null` 回退程序烘焙。接入时不再画程序装饰（树 / 看台 / 路灯 / 区字母）；世界层整图每帧裁剪到视口 1 次 drawImage。`track_deco_A`（装饰层）同步备用，成品图已含故不叠加。
- 道具坐标 `track_props_A_1.2px.json`：门架（横梁 / 灯板 / 大屏按 beam/lights/screenLiftPx 向屏幕上方抬高，车 → 横梁 → 灯板 → 大屏；灯板 7 帧 0→5 跟起步灯、出发后帧 6 全绿 1s）、`standModules`（按看台分组预拼整段条带 × 4 帧，帧 3 = 欢呼，超车 / 过线时切换）、`pit.garages[].pitBox`（换胎动画位置）。
- 赛道导出（`?export=track`，始终为程序烘焙）：`../assets/track/track_baked_1.2px.png`、`track_baked_plain_1.2px.png`（无装饰）、`track_centerline_1.2px.png`、`track_centerline_1.2px.json`（像素坐标中心线 + 段类型 + 宽度 + 理想走线 + 3 区判定点 / 标线起点 + 发车格 1–10 + 起终点 / 门架 + 维修区 / 10 车库 + 看台建议位置 + 缓冲区 / 距离牌 / 广告牌）。不写 `track_*_A_*` 与 `tiles/`。
- HUD：超车区预告 `ui/styleA/hud/zone_tag_{A,B,C}_26x14`（判定点前 1.5s 至出区，赛区右缘）。

## 实现取舍

1. **赛道尺度（v1.2）**：总长 6750 单位（`game.track.lengthUnits`，范围 6000–6750），基础圈时 30s → vRef 225 单位/s；全程恒宽 56.8 单位 = 68.2px = 4.0 车宽（1 车宽 = 14.2 单位 = 17px），满足 ≥3.5 车宽；美术推荐的 72/62px 变宽不采用（美术确认恒宽可用）。cancelLockDistance 100 单位 ≈ 0.44s。
2. **平衡（v1.2）**：game.json = 规格 §12.1 原文（`ai.growthPerLap` 2.6 已由策划并入规格）；`balance.json` 开发调参层当前为空。实验 B 区 baseProb 0.30→0.35（各 1000 局）：掐时机变体 P1 8.9%（<12% 未达标），已退回 0.30。
   - 超车判定按区取参数：`p = clamp(base_z + kAD_z·(ATK−DEF) + kCOR_z·(COR_a−COR_d) + kΔ_z·Δ, .05, .9)`，A 判定点在主直道后 1/3（DRS 点），B 在背直道尽头 T4 发卡弯刹车点，C 在 T5–T7 连续弯 T6 出口；地面标线从判定点前 1.5s 开始。
   - 横向（D3b，软约束无碰撞）：理想走线外-内-外由曲率自动生成；后车 ≤0.5s 向下一区内侧探头（另一侧被占则换边），横向速度 ≤1.5 车宽/s、加速度 ≤4；防守型 AI / 开 S02 的玩家关门 0.5 车宽；纵向重叠的车横向间距 ≥1.1 车宽、最多 3 车并排；同一条线（横向重叠）才有 0.12s 跟车锁定与最小车距，错开时可并排但没赢判定不能领先；乱流 / A 区尾流（+3%）只在横向重叠 >0.5 车宽时生效。朝向随横向速度偏转。
   - 缠斗（仅表现）：车距 ≤0.3s 或并排 → 车身 ±1px / ±2° @8Hz 晃动、并排 <1.3 车宽时 1–2 次/秒火花、玩家与对手之间 ⚔、右上「缠斗！」淡出 0.5s；超车 / 过线时附近看台欢呼。
   - 每车 64 角度预渲染缓存（含影子 + 1px 深色描边，白车在红白路肩上更清楚），默认镜头每车 1 次 drawImage；特写缩放时直接逐层绘制。
   - 每辆车停到自己车队的车库前（boxDist + (车号−4)×34 单位），通道总时长不变（8+2s）。
3. TireLoss 按圈起点磨损计算整圈（与 §6.2 表一致）；磨损按行驶距离连续累加。
4. 属性 → 速度按每车归一（段系数 Σlen/f = L），保证 T_lap 与 §3.2 公式一致。
5. P15 百搭计入「升级收益最大」的品牌（2→3 优先于 1→2）。
6. 技能超车加成上限 0.95（S10 黄金时刻 = 1）；超车失败后该车本圈在该区关闭；同一区允许连续超多车。
7. 维修通道跨越起终点线；S07 缩短通道时间；S07 每局限一次（cards.json `oncePerRace: true`：选进手牌后从本局卡池移除，DrawSystem.removed）；出站让行窗口 [-0.35, +0.12]s。
8. AI 换胎：计划胎优先；计划外按 §7.3 剩余圈规则；撑不到终点时自动换更硬的胎；计划外最多 0 次（磨穿时 +1）。
9. 镜头导演状态放在模拟内（确定性）；渲染侧跟拍旋转角速度 ≤180°/s，特写结束 0.35s smoothstep 转回默认朝向；≥4× 倍速镜头锁定、>2× 关闭特写（§12 disableAboveSimSpeed）。
10. UI 用 DOM（390 宽逻辑像素，整体 transform 缩放，比例 9:16–9:21），赛道区 = H − 338，操作区固定 338px，任何面板不遮赛道。逻辑层无 DOM，便于移植小游戏。
11. 美术定稿风格 A，仅用 A；B 夜间主题与发光层已移除。标题/结算美术层（195×422）中的按钮/面板为烘焙图，文字按其坐标叠加；高度 < 844 时整体等比缩小。
12. 赛道成品图整张加载（约 1.5MB PNG，解码约 31MB 位图）；与游戏几何对齐已核对：中心线最大偏差 0.07px、发车格 / 3 区判定点 / 维修入出口与导出 json 一致。大屏为保证文字可读保持正向（不随赛道旋转）。路灯本轮无美术图，不画。
13. 3 件套整车换涂装按「先达成」决定主涂装，第二个 3 件套用 `car_player-set-<先>-stripe-<后>`；AI 性格图标特写时隐藏。
14. `result.championship = null` 为多站锦标赛预留。
