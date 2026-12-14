// 服务器配置：读取与客户端同一份 game/config（game / cards / sets / track / impl / balance / track.baked），计算构建哈希 bv
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { applyBalance } from '../js/core/balance.js';
import { prepareConfig, prepareTrackDef } from '../js/core/config.js';
import { BV_FILES, computeBV } from '../js/net/protocol.js';
export const GAME_DIR = process.env.AR_GAME_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export function loadGameConfig() {
  const rd = (n) => JSON.parse(fs.readFileSync(path.join(GAME_DIR, 'config', n + '.json'), 'utf8'));
  const cfg = { game: rd('game'), cards: rd('cards'), sets: rd('sets'), track: rd('track'), impl: rd('impl'), trackBaked: rd('track.baked') };
  applyBalance(cfg, rd('balance'));
  prepareConfig(cfg);
  // v2.0e 多赛道（D45）：联机可选赛道的几何（只几何，不套 meta 数值修正）；id 列表取 meta.json tracks.defs
  cfg.trackDefs = {};
  try { const defs = rd('meta').tracks?.defs || {}; for (const id in defs) { const f = (defs[id].file || 'tracks/' + id + '.json').replace(/\.json$/, ''); let bk = null; try { bk = rd(f + '.baked'); } catch (e) { bk = null; } cfg.trackDefs[id] = prepareTrackDef(rd(f), bk); } } catch (e) { cfg.trackDefs = {}; }
  return cfg;
}
export function serverBV() { return computeBV(BV_FILES.map((f) => fs.readFileSync(path.join(GAME_DIR, f), 'utf8'))); }
