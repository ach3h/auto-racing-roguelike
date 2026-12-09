// 配置加载：game / cards / sets / track / impl / assets（全部数据驱动）
export const CONFIG_FILES = ['game', 'cards', 'sets', 'track', 'impl', 'assets'];
export async function loadConfig(fetchJson, base = 'config/') {
  const out = {};
  await Promise.all(CONFIG_FILES.map(async (n) => { out[n] = await fetchJson(base + n + '.json'); }));
  return out;
}
// 浏览器
export function browserFetchJson(url) {
  return fetch(url, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); });
}
