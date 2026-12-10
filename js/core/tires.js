// TireModel（§6.2）：磨损累加、圈时损失、悬崖、磨穿
export function tireLoss(tcfg, compound, w, cliffMul = 1) {
  const c = tcfg[compound];
  const wc = Math.min(w, 1);
  let x = c.baseDelta + c.linLoss * wc;
  if (w > tcfg.cliffStart) x += cliffMul * tcfg.cliffK * ((wc - tcfg.cliffStart) * (wc - tcfg.cliffStart)); // v1.4：** 2 改乘法（§16.4.2 第 5 项）
  if (w >= 1.0) x += tcfg.wornPenaltySec;
  return x;
}
// TYR → 磨损倍率（§3.1）
export function wearMulFromTYR(attrCfg, TYR) {
  return Math.max(attrCfg.minWearMul, 1 - attrCfg.tyrWearCoef * (TYR - attrCfg.base));
}
// 圈数缩放后的寿命（§12.2）
export function scaledLife(tcfg, compound, s, minLife) {
  const life = tcfg[compound].life * s;
  return Math.max(minLife ? minLife[compound] || 1 : 1, life);
}
// 单个 stint 损失（圈初磨损，供验算与 tools/race_mc.py 的 tire_calc 对照）
export function stintLoss(tcfg, compound, laps, wearMul = 1) {
  let t = 0;
  for (let i = 0; i < laps; i++) t += tireLoss(tcfg, compound, (i * wearMul) / tcfg[compound].life);
  return t;
}
