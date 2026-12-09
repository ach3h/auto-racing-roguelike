// 对比覆盖层（config/balance.json = v1.0 原值）：浏览器 ?balance=spec / 无头 --balance spec 时叠加
export function applyBalance(cfg, ov) {
  if (!ov) return cfg;
  const walk = (dst, src) => { for (const k in src) { if (k.startsWith('_')) continue; if (src[k] && typeof src[k] === 'object' && !Array.isArray(src[k]) && dst[k]) walk(dst[k], src[k]); else dst[k] = src[k]; } };
  for (const f of ['game', 'cards', 'impl', 'track']) if (ov[f]) walk(cfg[f], ov[f]);
  for (const p of ov._setsPatch || []) {
    const st = cfg.sets.sets.find((s) => s.brand === p.brand); if (!st) continue;
    for (const e of st.tiers[p.tier].effects) if (e.key === p.key) e.value = p.value;
    if (p.key === 'segSpeedMul') st.tiers[p.tier].text = `直道速度+${Math.round((p.value - 1) * 100)}%`;
  }
  cfg.balanceApplied = true;
  return cfg;
}
