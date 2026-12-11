// v2.0 局外成长 · 公共工具：时间键（UTC+8 服务器时间）、FNV-1a 哈希、确定性 RNG
export function fnv1a(str) { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h >>> 0; }
export function mulberry(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export function pickWeighted(rnd, w) { const ks = Object.keys(w); let tot = 0; for (const k of ks) tot += w[k]; let x = rnd() * tot; for (const k of ks) { x -= w[k]; if (x < 0) return k; } for (let i = ks.length - 1; i >= 0; i--) if (w[ks[i]] > 0) return ks[i]; return ks[ks.length - 1]; } // 兜底只返回权重 > 0 的键（权重 0 永不抽中）
// 日键 / 周键：按 tzOffsetMin（默认 480 = UTC+8）换算；周一 0:00 为周起点（ISO 周）
export function localDate(ms, tz = 480) { return new Date(ms + tz * 60000); }
export function dateKey(ms, tz = 480) { return localDate(ms, tz).toISOString().slice(0, 10); }
export function weekKey(ms, tz = 480) {
  const d = localDate(ms, tz); const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); const wk = Math.ceil(((t - y0) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(wk).padStart(2, '0')}`;
}
export function monthKey(ms, tz = 480) { return dateKey(ms, tz).slice(0, 7); }
export function nextMidnight(ms, tz = 480) { const d = localDate(ms, tz); const m = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1); return m - tz * 60000; }
export function nextMonday(ms, tz = 480) { const d = localDate(ms, tz); const day = d.getUTCDay() || 7; const m = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + (8 - day)); return m - tz * 60000; }
export const clone = (o) => JSON.parse(JSON.stringify(o));
