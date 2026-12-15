// 校验 config/cards.json、sets.json（改卡池后跑一遍；浏览器加载时也会做同样的检查并在页面上报错）
// 用法：node tools/validate_config.mjs   （有错误时退出码 1）
import fs from 'fs';
import { validateConfig } from '../js/core/validate.js';
import { tutorialVars, fillText } from '../js/ui/tutorial.js';
const rd = (n) => JSON.parse(fs.readFileSync(new URL(`../config/${n}.json`, import.meta.url)));
let cfg;
try { cfg = { game: rd('game'), cards: rd('cards'), sets: rd('sets') }; } catch (e) { console.error('JSON 解析失败：', e.message); process.exit(1); }
const { errors, warnings } = validateConfig(cfg);
// 教程文案：每步要有 id / title / target / 1–2 句 lines；{占位符} 必须能由 game.json 解析出来
try {
  const T = rd('tutorial'), V = tutorialVars(cfg), ids = new Set();
  if (!Array.isArray(T.steps) || !T.steps.length) errors.push('tutorial.json: steps 为空');
  for (const [i, st] of (T.steps || []).entries()) {
    const w = `tutorial.json 第 ${i + 1} 步（${st.id}）`;
    if (!st.id || ids.has(st.id)) errors.push(`${w}: id 缺失或重复`); ids.add(st.id);
    if (!st.title) errors.push(`${w}: 缺少 title`);
    if (st.target && typeof st.target !== 'string') errors.push(`${w}: target 必须是 CSS 选择器字符串`);
    if (!Array.isArray(st.lines) || st.lines.length < 1 || st.lines.length > 2) errors.push(`${w}: lines 需要 1–2 句`);
    for (const t of [...(st.lines || []), ...(st.flow || []), ...(st.after || [])]) if (/[{}]/.test(fillText(t, V))) errors.push(`${w}: 文案里有无法解析的占位符：${t}`);
  }
} catch (e) { errors.push('tutorial.json: ' + e.message); }
// v2.0e 多赛道（meta.json tracks）：几何文件在位、超车区 id 与几何对应、轮换表合法、lapSec×laps ≈ 标准比赛时长
try {
  const M = rd('meta'), T = M.tracks;
  if (T) {
    const ids = Object.keys(T.defs || {}), std = cfg.game.race.laps * cfg.game.race.baseLapTime;
    for (const id of T.rotation && T.rotation.order || []) if (!T.defs[id]) errors.push(`meta.json tracks.rotation.order: 未知赛道 ${id}`);
    for (const id of ids) {
      const d = T.defs[id], w = `meta.json tracks.defs.${id}`; let geo = null;
      try { geo = rd((d.file || 'tracks/' + id + '.json').replace(/\.json$/, '')); } catch (e) { errors.push(`${w}: 几何文件缺失或无法解析（${e.message}）`); continue; }
      if (!Array.isArray(geo.points) || geo.points.length < 8) errors.push(`${w}: 几何 points 过少`);
      const gz = (geo.overtakeZones || []).map((z) => z.id), mz = (d.overtake || []).map((z) => z.id);
      if (mz.length && gz.join() !== mz.join()) errors.push(`${w}: overtake id（${mz.join()}）与几何 overtakeZones（${gz.join()}）不一致`);
      if (!(d.laps >= 8) || !(d.lapSec > 0)) errors.push(`${w}: laps / lapSec 非法`);
      else if (Math.abs(d.laps * d.lapSec / std - 1) > 0.1) warnings.push(`${w}: laps×lapSec = ${(d.laps * d.lapSec).toFixed(0)} s，偏离标准 ${std} s 超过 10%`);
      if (d.tireWearMul != null && !(d.tireWearMul > 0)) errors.push(`${w}: tireWearMul 必须 > 0`);
      for (const t of Object.keys(d.env || {})) for (const k of ['weather', 'temperature']) if (d.env[t][k] && Object.values(d.env[t][k]).some((v) => !(v >= 0))) errors.push(`${w}.env.${t}.${k}: 权重非法`);
      for (const t of Object.keys(d.growthDeltaByTier || {})) if (!/^L[1-4]$/.test(t) || typeof d.growthDeltaByTier[t] !== 'number') errors.push(`${w}.growthDeltaByTier.${t}: 非法`);
    }
  }
} catch (e) { errors.push('meta.json tracks: ' + e.message); }
for (const w of warnings) console.warn('警告：' + w);
for (const e of errors) console.error('错误：' + e);
const n = cfg.cards.cards.length;
console.log(errors.length ? `✗ ${errors.length} 个错误` : `✓ 配置有效：${n} 张卡（零件 ${cfg.cards.cards.filter((c) => c.type === 'part').length}、技能 ${cfg.cards.cards.filter((c) => c.type === 'skill').length}），${cfg.sets.sets.length} 个套装${warnings.length ? `，${warnings.length} 条警告` : ''}`);
process.exit(errors.length ? 1 : 0);
