# 自动赛车肉鸽 · MVP 网页版

竖屏 HTML5（手机优先，桌面可玩）。纯静态、无后端、零运行时依赖（原生 ES Modules + Canvas2D + DOM）。
规格：`docs/mvp_spec.md` v1.1（含平衡调整）；美术：风格 A「晨星日间」（`assets/manifest.json`）。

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
| `?balance=spec` | 叠加 `config/balance.json`，恢复规格 v1.0 原数值（对比用；默认即 v1.1） |
| `?export=track` | 导出整张赛道烘焙 PNG / 中心线 PNG / 中心线 JSON（给美术描画；见 `window.__export`） |

键盘：空格/D 抽签，1/2/3 选卡（选胎时为软/中/硬），S 跳过，Q/W/E/R 技能，P 进站。

## 工具（Node ≥ 18）

```bash
node tools/headless.mjs 1000 [--ap base|timed] [--laps 25] [--balance spec] [--set game.ai.growthPerLap=2.5] [--json out.json]  # D13 无头批量；--ap timed = 掐时机放技能的自动玩家
node tools/check_determinism.mjs   # 验收(4)：录制→同种子回放（含 8× 倍速）哈希一致
node tools/verify_tires.mjs        # 复现 §6.2 逐圈轮胎表与 §6.4 策略总时间
BASE=http://localhost:8080/ python3 tools/selftest_browser.py  # Playwright 竖屏截图 + 控制台错误/404 + FPS + 导出赛道图
python3 tools/sync_assets.py       # 按美术 manifest.json 同步资产（仅风格 A）、子集化像素字体、生成 config/assets.json
```

## 配置（全部数据驱动）

| 文件 | 内容 |
|---|---|
| `config/game.json` | 规格 v1.1 §12.1 原文 JSON（逐字一致） |
| `config/cards.json` | 25 张卡（15 部件 + 10 技能）+ meta（稀有度/品牌色/槽位/拖尾配色） |
| `config/sets.json` | 4 品牌 × 2/3 件套效果 |
| `config/track.json` | 晨星环道：27 个控制点 + 段类型 + 超车区 A/B + 维修区；Catmull-Rom 采样，总长归一 9000 单位 |
| `config/impl.json` | 规格未定、实现时补的参数（见「实现取舍」） |
| `config/balance.json` | v1.0 对比覆盖层（默认不启用；`?balance=spec` / `--balance spec` 时叠加） |
| `config/assets.json` | 资产路径与切片规格（`tools/sync_assets.py` 由美术 manifest 生成，勿手改） |

## 目录

```
game/
  index.html  css/style.css
  js/core/    rng.js config.js track.js tires.js build.js draw.js race.js autoplayer.js balance.js   ← 纯逻辑，无 DOM，浏览器/Node 共用
  js/render/  sprites.js(切片加载/堆叠绘制) trackart.js(赛道烘焙 256px 瓦片 LRU) renderer.js(镜头/车辆/特效)
  js/ui/      icons.js(占位图标) audio.js(WebAudio 合成音效)
  js/main.js  屏幕流程、HUD、输入、主循环、调试面板
  config/     见上
  assets/     由 sync_assets.py 从 ../assets 拷贝（美术源文件只读）
  tools/      headless.mjs check_determinism.mjs verify_tires.mjs sync_assets.py dex45_slices.png
```

自动玩家：`AutoPlayer`（基础版：每圈 2 抽、贪心选卡、中→硬一停，超车技能在区附近且前车 <0.7s 时放）与 `TimedAutoPlayer`（掐时机：判定类技能在进区前 ≤1s 且前车在判定距离内放，速度类提前 min(0.5×持续,3s) 放以缩短差距）。

模块对照（§14）：D1 track.js+trackart.js · D2 renderer.js · D3 race.js · D4 build.js · D5 race.js(pit) · D6 race.js(AI) · D7 draw.js · D8 main.js(HUD) · D9 race.js(效果) · D10 race.js(镜头状态)+renderer.js · D11 main.js(屏幕/教程/结算) · D12 audio.js · D13 headless.mjs+autoplayer.js。

## 美术资产接口

- 比例：1 世界单位 = 1.2px；逻辑画布 195×N（N = 赛道区高/2），CSS ×2 整数放大到 390 宽；UI 在 390×844 层 1× 绘制。
- 车：`assets/cars/car_<id>_17x36x10.png`（水平条带，10 层左→右 = 底→顶，车头朝下）；`car_player`、`car_ai01..09`；
  3 件套整车涂装 `cars/car_player-set-<brand>_17x36x10.png`；第二个 3 件套侧条纹 `cars/car_player-set-<a>-stripe-<b>_17x36x10.png`（a = 先达成）；
  2 件套挂件 `cars/attach/att_<L|R|C>-<brand>_17x36x10.png`（同尺寸透明条带，与车身逐层交错叠加；第 1/2/3 个 2 件套 → 左翼端板 / 右翼端板 / 中央尾灯）。
  缺图回退 DEX 60×120×36（`tools/dex45_slices.png`，红色调换色）。
- UI 9-slice：manifest `slice=[左,上,右,下]` → CSS `border-image`（顺序 上 右 下 左，宽度 ×2）。
- 特效序列帧（水平条带）：`fx_trail_*_8x8x6`、`fx_streak_*_24x5`（nitro/chiyan/chain/gold）、`fx_spark_16x16x6`、`fx_pitsmoke_16x16x8`、`fx_tiresmoke_12x12x6`、`fx_speedlines_195x253x3`、`fx_confetti_4x4x24`。
- 字体：Fusion Pixel 12/10px（OFL），sync_assets.py 按页面实际用字子集化为 woff（≈34/30KB），系统字体回退。
- 赛道底图：`assets/track/track_art_A_1.2px.png`（美术成品图，3414×3721，与程序烘焙同原点）由 sync_assets.py 写入 `assets.json` 的 `track.image`，缺图回退程序烘焙（256px 瓦片）；`track_props_A_1.2px.json` 提供龙门架坐标，横梁 `prop_gantry_56x5x14` 实时叠在车辆上方。`track_deco_A` 不使用。
- 赛道导出（`?export=track`，始终为程序烘焙）：`../assets/track/track_baked_1.2px.png`、`track_centerline_1.2px.png`（3414×3721）、`track_centerline_1.2px.json`（像素坐标中心线 + 段类型 + 超车区/维修区）。

## 实现取舍

1. **赛道尺度**：track.json 宽 64→37 单位（≈44px），laneChangeOffset 16 不变；总长 9000 单位（vRef = 150 单位/s）。规格数值以秒为单位，世界缩放不影响 §6 / §3 验证（verify_tires 结果与规格表一致）；唯一以单位计的 cancelLockDistance 150 ≈ 1s。美术建议的约 1100×1800px 整图放不下 36px 车长 + 0.2–0.25s 跟车间距，故整图 3414×3721px，游戏内按 256px 瓦片懒烘焙。
2. **平衡（规格 v1.1 已采纳）**：v1.0 原值下自动玩家 1000 局平均名次 1.00（终盘约 +43 Pace，名次粘滞）。v1.1 改为 AI 成长 2.5/圈、部件等级倍率 [1,1.25,1.5]、赤焰 2 件套直道 +2%，已并入 game.json / sets.json 作为默认；`balance.json` 保留 v1.0 原值供对比。
3. TireLoss 按圈起点磨损计算整圈（与 §6.2 表一致）；磨损按行驶距离连续累加。
4. 属性 → 速度按每车归一（段系数 Σlen/f = L），保证 T_lap 与 §3.2 公式一致。
5. P15 百搭计入「升级收益最大」的品牌（2→3 优先于 1→2）。
6. 技能超车加成上限 0.95（S10 黄金时刻 = 1）；超车失败后该车本圈在该区关闭；同一区允许连续超多车。
7. 维修通道跨越起终点线；S07 缩短通道时间；出站让行窗口 [-0.35, +0.12]s。
8. AI 换胎：计划胎优先；计划外按 §7.3 剩余圈规则；撑不到终点时自动换更硬的胎；计划外最多 0 次（磨穿时 +1）。
9. 镜头导演状态放在模拟内（确定性）；渲染侧跟拍旋转角速度 ≤180°/s，特写结束 0.35s smoothstep 转回默认朝向；≥4× 倍速镜头锁定、>2× 关闭特写（§12 disableAboveSimSpeed）。
10. UI 用 DOM（390 宽逻辑像素，整体 transform 缩放，比例 9:16–9:21），赛道区 = H − 338，操作区固定 338px，任何面板不遮赛道。逻辑层无 DOM，便于移植小游戏。
11. 美术定稿风格 A，仅用 A；B 夜间主题与发光层已移除。标题/结算美术层（195×422）中的按钮/面板为烘焙图，文字按其坐标叠加；高度 < 844 时整体等比缩小。
12. 赛道成品图整张加载（约 2.5MB PNG，解码约 50MB 内存），按 256px 瓦片切出缓存；发车格 / 起终点 / 维修位与游戏逻辑一致（见 track_props）。
13. 3 件套整车换涂装按「先达成」决定主涂装，第二个 3 件套用 `car_player-set-<先>-stripe-<后>`；AI 性格图标特写时隐藏。
14. `result.championship = null` 为多站锦标赛预留。
