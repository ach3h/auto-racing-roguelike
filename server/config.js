// 服务器配置：读取与客户端同一份 game/config（game / cards / sets / track / impl / balance / track.baked），计算构建哈希 bv
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { applyBalance } from '../js/core/balance.js';
import { prepareConfig } from '../js/core/config.js';
import { BV_FILES, computeBV } from '../js/net/protocol.js';
export const GAME_DIR = process.env.AR_GAME_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export function loadGameConfig() {
  const rd = (n) => JSON.parse(fs.readFileSync(path.join(GAME_DIR, 'config', n + '.json'), 'utf8'));
  const cfg = { game: rd('game'), cards: rd('cards'), sets: rd('sets'), track: rd('track'), impl: rd('impl'), trackBaked: rd('track.baked') };
  applyBalance(cfg, rd('balance'));
  prepareConfig(cfg);
  return cfg;
}
export function serverBV() { return computeBV(BV_FILES.map((f) => fs.readFileSync(path.join(GAME_DIR, f), 'utf8'))); }
