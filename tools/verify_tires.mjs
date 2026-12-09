// 对照 docs §6.2 逐圈损失表 和 §6.4 策略总损失（与 ../tools/tire_calc.py 同口径）
import fs from 'fs';
import { tireLoss, stintLoss } from '../js/core/tires.js';
const cfg = JSON.parse(fs.readFileSync(new URL('../config/game.json', import.meta.url)));
const T = cfg.tires, PIT = cfg.pit.laneTimeSec + cfg.pit.stationarySec;
const row = (c, laps) => laps.map((l) => tireLoss(T, c, (l - 1) / T[c].life).toFixed(2));
console.log('逐圈损失（圈初）');
console.log('软', row('S', [1, 2, 3, 4, 5, 6, 7, 8]).join(' '));
console.log('中', row('M', [1, 2, 3, 4, 5, 6, 7, 8, 12, 13]).join(' '));
console.log('硬', row('H', [1, 2, 3, 4, 5, 6, 7, 8, 12, 13, 16, 17, 18, 19]).join(' '));
const strat = (seq) => seq.reduce((a, [c, n]) => a + stintLoss(T, c, n), 0) + PIT * (seq.length - 1);
const S = [[['S', 7], ['H', 18]], [['M', 12], ['M', 13]], [['M', 12], ['H', 13]], [['S', 7], ['M', 11], ['S', 7]]];
for (const s of S) console.log(s.map(([c, n]) => c + n).join('→'), '+' + strat(s).toFixed(1) + 's');
console.log('PIT 总损失', PIT, 's');
