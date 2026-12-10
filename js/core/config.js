import { validateConfig } from './validate.js';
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
