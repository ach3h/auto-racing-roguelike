// 开发调参覆盖层 config/balance.json（规格 v1.2 头部：「开发以 config/balance.json 覆盖本文数值」）
// 默认叠加；浏览器 ?balance=spec / 无头 --balance spec 时不叠加 = 纯规格 §12.1 数值（对比用）
// 支持：game/cards/impl/track 深合并；_zones {A:{baseProb..}} 按 id 改 overtake.zones；_setsPatch 改套装效果
export function applyBalance(cfg, ov) {
  if (!ov) return cfg;
  const walk = (dst, src) => { for (const k in src) { if (k.startsWith('_')) continue; if (src[k] && typeof src[k] === 'object' && !Array.isArray(src[k]) && dst[k]) walk(dst[k], src[k]); else dst[k] = src[k]; } };
  for (const f of ['game', 'cards', 'impl', 'track']) if (ov[f]) walk(cfg[f], ov[f]);
  for (const id in ov._zones || {}) { const z = cfg.game.overtake.zones.find((q) => q.id === id); if (z) Object.assign(z, ov._zones[id]); }
  for (const p of ov._setsPatch || []) {
    const st = cfg.sets.sets.find((s) => s.brand === p.brand); if (!st) continue;
    for (const e of st.tiers[p.tier].effects) if (e.key === p.key) e.value = p.value;
  }
  cfg.balanceApplied = true;
  return cfg;
}
