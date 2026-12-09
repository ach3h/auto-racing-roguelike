// DrawSystem（D7）：积分、费用阶梯、稀有度权重（按圈 + 连抽 + 保底）、三选一生成、超时作废（不退分）
export const RARITIES = ['common', 'rare', 'epic', 'legendary'];

// 同圈第 n 抽费用（n 从 1 开始）：3/5/8/12/17/23，之后 +7、+8…（§4.2）
export function drawCost(dcfg, n) {
  const L = dcfg.costLadder;
  if (n <= L.length) return L[n - 1];
  let c = L[L.length - 1], inc = dcfg.costIncrementAfterLadder;
  for (let i = L.length + 1; i <= n; i++) { c += inc; inc += dcfg.costIncrementGrowth; }
  return c;
}

// lap25：映射到 25 圈口径的圈号（圈数缩放时等比）
export function rarityWeights(dcfg, lap25, n) {
  let row = dcfg.rarityByLap[dcfg.rarityByLap.length - 1];
  for (const r of dcfg.rarityByLap) if (lap25 >= r.fromLap && lap25 <= r.toLap) { row = r; break; }
  const w = { ...row.weights };
  let bonus = null;
  for (const b of dcfg.drawIndexBonus) if (n >= b.fromIndex) bonus = b;
  if (bonus) {
    const can = Math.max(0, w.common - dcfg.minCommonWeight);
    const take = Math.min(bonus.fromCommon, can);
    const k = bonus.fromCommon > 0 ? take / bonus.fromCommon : 0;
    w.common -= take;
    w.epic += bonus.toEpic * k;
    w.legendary += bonus.toLegendary * k;
  }
  return w;
}

export class DrawSystem {
  constructor(cfg, rng) {
    this.cfg = cfg; this.d = cfg.game.draw; this.rng = rng;
    this.points = this.d.startPoints;
    this.drawsThisLap = 0;
    this.pity = 0;
    this.offer = null;
    this.stats = { draws: 0, timeouts: 0, skips: 0, spent: 0, picks: 0, offersSeen: 0, epicSeen: 0 };
    this.cards = cfg.cards.cards;
    this.removed = new Set(); // §5.4 每局限一次的卡（oncePerRace，如 S07）抽到后移出本局卡池
  }
  nextCost() { return drawCost(this.d, this.drawsThisLap + 1); }
  onLapCross() { this.drawsThisLap = 0; }
  // 生成三选一
  makeOffer(build, lap25) {
    const n = this.drawsThisLap; // 已自增后的序号
    const w = rarityWeights(this.d, lap25, n);
    const forceEpic = this.pity >= this.d.pityDraws;
    const forceSlot = forceEpic ? this.rng.int(this.d.offerSlots.length) : -1;
    const owned = build.ownedBrands();
    const chosen = [];
    for (let i = 0; i < this.d.offerSlots.length; i++) {
      let type = this.d.offerSlots[i];
      if (type === 'any') type = this.rng.chance(this.d.anySlotPartChance) ? 'part' : 'skill';
      let rar;
      if (i === forceSlot) rar = this.rng.weighted(['epic', 'legendary'], (r) => w[r]);
      else rar = this.rng.weighted(RARITIES, (r) => w[r]);
      const card = this.pickCard(type, rar, owned, chosen);
      chosen.push(card);
    }
    const hasEpic = chosen.some((c) => c.rarity === 'epic' || c.rarity === 'legendary');
    this.pity = hasEpic ? 0 : this.pity + 1;
    this.stats.offersSeen++; if (hasEpic) this.stats.epicSeen++;
    return chosen;
  }
  pickCard(type, rar, owned, exclude) {
    const ex = new Set([...exclude.map((c) => c.id), ...this.removed]);
    const tryR = [rar, ...RARITIES.slice(0, RARITIES.indexOf(rar)).reverse(), ...RARITIES.slice(RARITIES.indexOf(rar) + 1)];
    for (const r of tryR) {
      const pool = this.cards.filter((c) => c.type === type && c.rarity === r && !ex.has(c.id));
      if (!pool.length) continue;
      return this.rng.weighted(pool, (c) => (c.type === 'part' && c.brand && owned.has(c.brand) ? this.d.ownedBrandWeightMul : 1));
    }
    const any = this.cards.filter((c) => !ex.has(c.id));
    return this.rng.pick(any);
  }
}
