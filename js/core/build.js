// BuildSystem（D8）：6 槽装备/升级/替换、套装计数（含万能件）、属性汇总、技能手牌
export const STATS = ['TOP', 'COR', 'ACC', 'TYR', 'ATK', 'DEF'];

export function emptyMods() {
  return {
    stats: { TOP: 0, COR: 0, ACC: 0, TYR: 0, ATK: 0, DEF: 0 },
    wearMul: 1, dirtyAirMul: 1, skillDurationBonus: 0, skillCooldownDelta: 0, pointsPerLapBonus: 0,
    segSpeedMul: [1, 1, 1], onPassPoints: 0, onPassNitro: null, slipstream: null, cliffMul: 1, handSizeBonus: 0,
  };
}
const SEG_IDX = { straight: 0, corner: 1, exit: 2 };

// 把一组 effect 应用到 mods（零件 / 套装共用；技能的临时效果在 race.js 里处理）
export function applyStaticEffects(mods, effects) {
  for (const e of effects || []) {
    switch (e.key) {
      case 'wearMul': mods.wearMul *= e.value; break;
      case 'dirtyAirReduce': mods.dirtyAirMul *= (1 - e.value); break;
      case 'skillDurationBonus': mods.skillDurationBonus += e.value; break;
      case 'skillCooldownDelta': mods.skillCooldownDelta += e.value; break;
      case 'pointsPerLapBonus': mods.pointsPerLapBonus += e.value; break;
      case 'segSpeedMul': mods.segSpeedMul[SEG_IDX[e.seg]] *= e.value; break;
      case 'onPassPoints': mods.onPassPoints += e.value; break;
      case 'onPassNitro': mods.onPassNitro = { sec: e.value, mul: e.mul }; break;
      case 'slipstream': mods.slipstream = { gap: e.gap, mul: e.value, noDirtyAir: !!e.noDirtyAir }; break;
      case 'cliffMul': mods.cliffMul *= e.value; break;
      case 'handSizeBonus': mods.handSizeBonus += e.value; break;
      case 'wildcardBrand': break;
      default: break;
    }
  }
}

export class Build {
  constructor(cfg) {
    this.cfg = cfg; // {game, cards, sets}
    this.slots = {};
    for (const s of cfg.game.build.partSlots) this.slots[s] = null; // {card, lv}
    this.hand = []; // skill cards (oldest first)
    this.cardById = {};
    for (const c of cfg.cards.cards) this.cardById[c.id] = c;
    this.recompute();
  }
  handSize() { return this.cfg.game.build.skillHandSize + this.mods.handSizeBonus; }
  ownedBrands() { const b = new Set(); for (const s in this.slots) { const p = this.slots[s]; if (p && p.card.brand) b.add(p.card.brand); } return b; }
  setCounts() {
    const counts = {}; let wild = 0;
    for (const st of this.cfg.sets.sets) counts[st.brand] = 0;
    for (const s in this.slots) {
      const p = this.slots[s]; if (!p) continue;
      if (p.card.effects.some((e) => e.key === 'wildcardBrand')) wild++;
      else if (p.card.brand && counts[p.card.brand] != null) counts[p.card.brand]++;
    }
    // 万能件：算作任意品牌 1 件 —— 自动补到“最能升档”的品牌（2→3 优先于 1→2；并列按 sets.json 顺序）
    this.wildTarget = null;
    for (let w = 0; w < wild; w++) {
      let best = null, bestScore = 0;
      for (const b in counts) {
        const n = counts[b];
        const score = n === 2 ? 3 : n === 1 ? 2 : 0;
        if (score > bestScore) { best = b; bestScore = score; }
      }
      if (best) { counts[best]++; this.wildTarget = best; }
    }
    return counts;
  }
  recompute() {
    const m = emptyMods();
    const lm = this.cfg.game.build.levelMul;
    for (const s in this.slots) {
      const p = this.slots[s]; if (!p) continue;
      const mul = p.card.scalesWithLevel === false ? 1 : lm[p.lv - 1];
      for (const k in p.card.stats) m.stats[k] += p.card.stats[k] * mul;
      applyStaticEffects(m, p.card.effects);
    }
    const counts = this.setCounts();
    this.activeSets = [];
    for (const st of this.cfg.sets.sets) {
      const n = counts[st.brand];
      for (const tier of ['2', '3']) {
        if (n >= +tier && st.tiers[tier]) {
          const t = st.tiers[tier];
          if (t.stats) for (const k in t.stats) m.stats[k] += t.stats[k];
          applyStaticEffects(m, t.effects);
          this.activeSets.push({ brand: st.brand, tier: +tier, text: t.text });
        }
      }
    }
    m.skillDurationBonus = Math.min(m.skillDurationBonus, this.cfg.game.build.maxSkillDurationBonus);
    this.counts = counts;
    this.mods = m;
    return m;
  }
  // 选这张卡会发生什么（卡面右上角标，§4.5）
  preview(card) {
    if (card.type === 'part') {
      const cur = this.slots[card.slot];
      if (!cur) return { kind: 'equip', label: '新装备' };
      if (cur.card.id === card.id) {
        if (cur.lv >= this.cfg.game.build.levelMul.length) return { kind: 'refund', label: `满级 +${this.cfg.game.draw.maxLv3DuplicateRefund}分` };
        return { kind: 'upgrade', label: `升级 Lv${cur.lv + 1}` };
      }
      return { kind: 'replace', label: `替换：${shortName(cur.card.name)}` };
    }
    if (this.hand.length >= this.handSize()) return { kind: 'replaceSkill', label: `替换：${this.hand[0].name}` };
    return { kind: 'hand', label: '进手牌' };
  }
  apply(card) {
    const pv = this.preview(card);
    let refund = 0;
    if (card.type === 'part') {
      if (pv.kind === 'equip' || pv.kind === 'replace') this.slots[card.slot] = { card, lv: 1 };
      else if (pv.kind === 'upgrade') this.slots[card.slot].lv++;
      else if (pv.kind === 'refund') refund = this.cfg.game.draw.maxLv3DuplicateRefund;
    } else {
      if (pv.kind === 'replaceSkill') this.hand.shift();
      this.hand.push(card);
    }
    this.recompute();
    // 手牌上限可能因伏特 2 件套消失而变小：多出的最旧手牌丢弃
    while (this.hand.length > this.handSize()) this.hand.shift();
    return { ...pv, refund };
  }
  // 模拟装上后的属性（自动玩家贪心用）
  clone() {
    const b = new Build(this.cfg);
    for (const s in this.slots) b.slots[s] = this.slots[s] ? { ...this.slots[s] } : null;
    b.hand = this.hand.slice();
    b.recompute();
    return b;
  }
  snapshot() {
    const slots = {};
    for (const s in this.slots) slots[s] = this.slots[s] ? { id: this.slots[s].card.id, name: this.slots[s].card.name, lv: this.slots[s].lv } : null;
    return { slots, sets: this.activeSets.map((a) => ({ ...a })), counts: { ...this.counts }, hand: this.hand.map((c) => c.id), stats: { ...this.mods.stats } };
  }
}
export function shortName(n) { return n.replace(/\s+/g, '').replace(/引擎|变速箱/g, (m) => m).slice(0, 6); }
