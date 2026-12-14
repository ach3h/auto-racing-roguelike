import { validateConfig } from './validate.js';
import { Track } from './track.js';
// 配置加载：game / cards / sets / track / impl / assets（全部数据驱动）
export const CONFIG_FILES = ['game', 'cards', 'sets', 'track', 'impl', 'assets'];
export async function loadConfig(fetchJson, base = 'config/') {
  const out = {};
  await Promise.all(CONFIG_FILES.map(async (n) => { out[n] = await fetchJson(base + n + '.json'); }));
  try { out.trackBaked = await fetchJson(base + 'track.baked.json'); } catch (e) { out.trackBaked = null; } // v1.4 可选
  return out;
}
// 浏览器
export function browserFetchJson(url) {
  return fetch(url, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); });
}
// 派生配置：赛道长度取 game.track.lengthUnits（v1.2 §12.1），v1.3 加位置比例
export function prepareConfig(cfg) {
  // 卡池 / 套装校验：有错误直接抛出（浏览器显示在页面上，headless / 确定性脚本直接失败）
  const V = validateConfig(cfg); cfg._validation = V;
  if (V.errors.length) { const e = new Error('配置错误：\n' + V.errors.join('\n')); e.configErrors = V.errors; throw e; }
  const T = cfg.game.track || {};
  // v1.4：烘焙赛道表（不参与 JSON 序列化 / trackKey）
  if (cfg.trackBaked) Object.defineProperty(cfg.track, '_baked', { value: cfg.trackBaked, enumerable: false, configurable: true, writable: true });
  if (T.lengthUnits) cfg.track.targetLength = T.lengthUnits;
  // v1.3：超车区判定点 / 维修入口出口按赛道长度比例放置（§3.2、§12.1 track.zonePosRatio / pitEntryRatio / pitExitRatio）
  if (T.zonePosRatio || T.pitEntryRatio != null || T.pitExitRatio != null) cfg.track.posRatio = { zones: T.zonePosRatio || null, pitEntry: T.pitEntryRatio, pitExit: T.pitExitRatio };
  return cfg;
}
// v2.0e 多赛道（§20.9.3 E1）：额外赛道 config/tracks/<id>.json（+ <id>.baked.json）。targetLength 写在赛道文件里；
// 不套用 game.track.zonePosRatio / pitEntryRatio / pitExitRatio（那是晨星专用的比例，超车区 / 维修区按控制点定位）。晨星仍走 prepareConfig，逐位不变
export function prepareTrackDef(def, baked = null) {
  delete def.posRatio;
  if (baked) Object.defineProperty(def, '_baked', { value: baked, enumerable: false, configurable: true, writable: true });
  return def;
}
// defs = meta.tracks.defs（{ id: { file: 'tracks/<id>.json' } }）→ { id: def }；烘焙表缺失时退回运行时计算
export async function loadTrackDefs(fetchJson, defs, base = 'config/') {
  const out = {};
  await Promise.all(Object.keys(defs || {}).map(async (id) => {
    const f = defs[id].file || ('tracks/' + id + '.json');
    const def = await fetchJson(base + f); let baked = null;
    try { baked = await fetchJson(base + f.replace(/\.json$/, '.baked.json')); } catch (e) { baked = null; }
    out[id] = prepareTrackDef(def, baked);
  }));
  return out;
}
// 按 id 取赛道（联机 / 自由赛 / 每日挑战共用）：cfg.trackDefs = loadTrackDefs 的结果；'morningstar' / 未知 / 缺省 → null（= 晨星，调用方用默认 Track）
export function trackById(cfg, id) {
  if (!id || id === 'morningstar' || !cfg.trackDefs || !cfg.trackDefs[id]) return null;
  const C = cfg._trackCache || Object.defineProperty(cfg, '_trackCache', { value: {}, enumerable: false }) ._trackCache;
  return C[id] || (C[id] = new Track(cfg.trackDefs[id]));
}
export const trackIds = (cfg) => ['morningstar', ...Object.keys(cfg.trackDefs || {})];
