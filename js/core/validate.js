// 配置校验（cards.json / sets.json）：卡池是纯数据，增删改卡后由这里报错（浏览器加载时 + node tools/validate_config.mjs）
import { STATS } from './build.js';

// 代码认识的效果 key（新增 key 需要同时在 build.js / race.js 里实现）
export const EFFECT_KEYS = {
  part: ['wearMul', 'dirtyAirReduce', 'skillDurationBonus', 'skillCooldownDelta', 'pointsPerLapBonus', 'segSpeedMul', 'onPassPoints', 'onPassNitro', 'slipstream', 'cliffMul', 'handSizeBonus', 'wildcardBrand'],
  skill: ['speedMul', 'stat', 'slipstream', 'wearMul', 'lapTimeDelta', 'overtakeBonus', 'overtakeAlways', 'noDirtyAir', 'pitSaving', 'tireRestore', 'onPassNitro'],
};
const NEED_VALUE = new Set(['wearMul', 'dirtyAirReduce', 'skillDurationBonus', 'skillCooldownDelta', 'pointsPerLapBonus', 'segSpeedMul', 'onPassPoints', 'onPassNitro', 'slipstream', 'cliffMul', 'handSizeBonus', 'speedMul', 'stat', 'lapTimeDelta', 'overtakeBonus', 'pitSaving', 'tireRestore']);
const SEGS = ['straight', 'corner', 'exit'];
const CAM_TYPES = ['zoom', 'follow'];
const TRAILS = ['nitro', 'chain', 'gold', 'chiyan'];

export function validateConfig(cfg) {
  const errs = [], warn = [];
  const cards = (cfg.cards && cfg.cards.cards) || [], meta = (cfg.cards && cfg.cards.meta) || {};
  const slots = (cfg.game.build && cfg.game.build.partSlots) || [];
  const rar = Object.keys(meta.rarities || {}), brands = Object.keys(meta.brands || {});
  if (!cards.length) errs.push('cards.json: cards 为空');
  const ids = new Set();
  const checkEffects = (where, list, kind) => {
    if (!Array.isArray(list)) { errs.push(`${where}: effects 必须是数组`); return; }
    for (const e of list) {
      if (!e || typeof e.key !== 'string') { errs.push(`${where}: effect 缺少 key`); continue; }
      const ok = kind === 'set' ? EFFECT_KEYS.part : EFFECT_KEYS[kind];
      if (!ok.includes(e.key)) errs.push(`${where}: 未知效果 key "${e.key}"（${kind === 'skill' ? '技能' : '零件/套装'}可用：${ok.join(', ')}）`);
      if (NEED_VALUE.has(e.key) && typeof e.value !== 'number') errs.push(`${where}: 效果 ${e.key} 需要数值 value`);
      if (e.key === 'stat' && !STATS.includes(e.stat)) errs.push(`${where}: stat 效果的 stat 必须是 ${STATS.join('/')}`);
      if (e.key === 'segSpeedMul' && !SEGS.includes(e.seg)) errs.push(`${where}: segSpeedMul 的 seg 必须是 ${SEGS.join('/')}`);
      if ((e.key === 'slipstream') && typeof e.gap !== 'number') errs.push(`${where}: slipstream 需要 gap（秒）`);
      if (e.key === 'onPassNitro' && typeof e.mul !== 'number') errs.push(`${where}: onPassNitro 需要 mul（速度倍率）`);
    }
  };
  for (const [i, c] of cards.entries()) {
    const w = `cards.json 第 ${i + 1} 张${c && c.id ? `（${c.id}）` : ''}`;
    if (!c || typeof c.id !== 'string' || !c.id) { errs.push(`${w}: 缺少 id`); continue; }
    if (ids.has(c.id)) errs.push(`${w}: id 重复`); ids.add(c.id);
    if (!c.name) errs.push(`${w}: 缺少 name`);
    if (c.type !== 'part' && c.type !== 'skill') { errs.push(`${w}: type 必须是 part 或 skill`); continue; }
    if (!rar.includes(c.rarity)) errs.push(`${w}: rarity "${c.rarity}" 不在 meta.rarities（${rar.join('/')}）`);
    if (c.stats) for (const k in c.stats) { if (!STATS.includes(k)) errs.push(`${w}: stats 里的 "${k}" 不是属性（${STATS.join('/')}）`); else if (typeof c.stats[k] !== 'number') errs.push(`${w}: stats.${k} 必须是数字`); }
    checkEffects(w, c.effects || [], c.type);
    if (!Array.isArray(c.cardText) || c.cardText.length < 1 || c.cardText.length > 2) errs.push(`${w}: cardText 需要 1–2 行`);
    else for (const t of c.cardText) if (typeof t === 'string' && (t.match(/[\u4e00-\u9fff]/g) || []).length > 8) warn.push(`${w}: 卡面短文案 "${t}" 超过 8 个字（§9.3）`);
    if (c.type === 'part') {
      if (!slots.includes(c.slot)) errs.push(`${w}: 零件 slot "${c.slot}" 不在 game.build.partSlots（${slots.join('/')}）`);
      if (c.brand != null && !brands.includes(c.brand)) errs.push(`${w}: brand "${c.brand}" 不在 meta.brands（${brands.join('/')}）`);
    } else {
      const d = c.duration;
      const okDur = typeof d === 'number' ? d >= 0 : d && ((typeof d.laps === 'number' && d.laps > 0) || d.untilPit === true);
      if (!okDur) errs.push(`${w}: 技能 duration 必须是秒数，或 {"laps": n} / {"untilPit": true}`);
      if (c.camera && !CAM_TYPES.includes(c.camera.type)) errs.push(`${w}: camera.type 必须是 ${CAM_TYPES.join('/')}`);
      if (c.trail != null && !TRAILS.includes(c.trail)) errs.push(`${w}: trail 必须是 ${TRAILS.join('/')}`);
      if (c.oncePerRace != null && typeof c.oncePerRace !== 'boolean') errs.push(`${w}: oncePerRace 必须是 true/false`);
    }
  }
  // 抽卡可用性：三选一的槽位类型都要有卡
  for (const t of ['part', 'skill']) if (!cards.some((c) => c.type === t)) errs.push(`cards.json: 没有任何 ${t} 卡，三选一无法生成`);
  // 套装
  const sets = (cfg.sets && cfg.sets.sets) || [];
  for (const [i, st] of sets.entries()) {
    const w = `sets.json 第 ${i + 1} 个套装（${st && st.brand}）`;
    if (!brands.includes(st.brand)) errs.push(`${w}: brand 不在 cards.json meta.brands`);
    for (const tier in st.tiers || {}) {
      if (!['2', '3'].includes(tier)) errs.push(`${w}: tiers 只能是 "2" / "3"`);
      const T = st.tiers[tier];
      if (T.stats) for (const k in T.stats) if (!STATS.includes(k)) errs.push(`${w} ${tier} 件: stats 里的 "${k}" 不是属性`);
      checkEffects(`${w} ${tier} 件`, T.effects || [], 'set');
    }
  }
  for (const b of brands) if (!cards.some((c) => c.type === 'part' && c.brand === b)) warn.push(`cards.json: 品牌 ${b} 没有零件，套装永远凑不齐`);
  return { errors: errs, warnings: warn };
}
