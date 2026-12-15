// v1.4 D18：联机协议（客户端与服务器共用；不依赖 DOM / Node API）§16.3.3–16.3.4
export const PV = 1;
export const ERR = {
  ROOM_NOT_FOUND: '房间不存在或已解散',
  ROOM_FULL: '房间已满（最多 2 人）',
  RACE_STARTED: '比赛已经开始了',
  VERSION_MISMATCH: '版本已更新，请刷新页面',
  RATE_LIMITED: '操作太频繁，请稍后再试',
  BAD_REQUEST: '请求无效',
  NOT_HOST: '只有房主可以开赛',
  NOT_READY: '对手还没准备',
  SERVER_FULL: '服务器繁忙，请稍后再试',
  KICKED: '载入超时，已退出房间',
};
export const errText = (c) => ERR[c] || '网络错误';
export const ROOM_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export function normRoom(code) {
  const c = String(code || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (c.length !== 4) return null;
  for (const ch of c) if (!ROOM_ALPHABET.includes(ch)) return null;
  return c;
}
// 昵称：≤8 个字符，去掉控制字符与首尾空白
export function cleanNick(n, max = 8) {
  const s = Array.from(String(n || '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e<>&"]/g, '').trim()).slice(0, max).join('');
  return s || '车手';
}
const isInt = (x, a, b) => Number.isInteger(x) && x >= a && x <= b;
// 比赛输入 a 的校验 / 规整（服务器转发前调用；客户端发送前也调用）。返回规整后的新对象或 null
export function cleanInput(a) {
  if (!a || typeof a !== 'object') return null;
  switch (a.k) {
    case 'launch': { const o = { k: 'launch', r: isInt(a.r, 0, 10000) ? a.r : 0, j: a.j === 1 ? 1 : 0 }; if (isInt(a.b, 0, 5000)) o.b = a.b; return o; } // b = 客户端实测"绿灯帧到达 → 显示"的缓冲延迟 ms（服务器校验用，转发前去掉）
    case 'draw': return { k: 'draw' };
    case 'pick': return isInt(a.i, 0, 2) && isInt(a.o, 1, 100000) ? { k: 'pick', i: a.i, o: a.o } : null;
    case 'skip': return isInt(a.o, 1, 100000) ? { k: 'skip', o: a.o } : null;
    case 'skill': return isInt(a.i, 0, 5) && typeof a.c === 'string' && a.c.length <= 12 ? { k: 'skill', i: a.i, c: a.c } : null;
    case 'pit': return { k: 'pit' };
    case 'tire': return ['S', 'M', 'H'].includes(a.c) ? { k: 'tire', c: a.c } : null;
    case 'pitTap': return isInt(a.g, 0, 2000) ? { k: 'pitTap', g: a.g } : null;
    default: return null;
  }
}
export function encode(m) { return JSON.stringify(m); }
export function decode(data, maxBytes = 2048) {
  if (typeof data !== 'string') { try { data = new TextDecoder().decode(data); } catch (e) { return null; } }
  if (data.length > maxBytes) return null;
  try { const m = JSON.parse(data); return m && typeof m === 'object' && typeof m.t === 'string' ? m : null; } catch (e) { return null; }
}
// 构建哈希 bv（§16.8.4）：联机相关 JS + 配置的 FNV-1a（文本按 UTF-16 码元折叠），客户端 / 服务器用同一函数
export const BV_FILES = ['js/core/autoplayer.js', 'js/core/balance.js', 'js/core/build.js', 'js/core/config.js', 'js/core/draw.js', 'js/core/normtable.js', 'js/core/race.js', 'js/core/rng.js', 'js/core/tires.js', 'js/core/track.js', 'js/core/validate.js', 'js/net/protocol.js', 'js/net/lockstep.js',
  'config/game.json', 'config/cards.json', 'config/sets.json', 'config/track.json', 'config/impl.json', 'config/balance.json', 'config/track.baked.json',
  'config/tracks/galeway.json', 'config/tracks/galeway.baked.json', 'config/tracks/serpent.json', 'config/tracks/serpent.baked.json', 'config/tracks/harbor.json', 'config/tracks/harbor.baked.json']; // v2.0e：联机可选赛道（几何进 bv）
export function computeBV(texts) { // texts: 与 BV_FILES 同序的文件内容
  let h1 = 2166136261, h2 = 0x9747b28c;
  for (const t of texts) {
    const s = String(t).replace(/\r\n/g, '\n');
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 ^= c; h1 = Math.imul(h1, 16777619); h2 = Math.imul(h2 ^ c, 0x5bd1e995); h2 ^= h2 >>> 15; }
    h1 ^= 10; h1 = Math.imul(h1, 16777619);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}
