// 车辆 Sprite-Stack 切片加载（沿用 racing-demo 约定：水平条带，层 左→右 = 下→上，车头朝下）
// 资产缺失时回退：DEX#45 条带 + 红色色相换色（程序化涂装）
const IMG_CACHE = new Map();
export function loadImage(src) {
  if (IMG_CACHE.has(src)) return IMG_CACHE.get(src);
  const pr = new Promise((res) => {
    if (!src) return res(null);
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => res(null);
    im.src = src;
  });
  IMG_CACHE.set(src, pr);
  return pr;
}
// 并行预加载 assets.json 内全部 png（避免逐张串行等待）
// onEach(done, total)：每张图 onload / onerror 触发一次（启动加载页进度条用）
export function preloadAll(assets, onEach) {
  const urls = new Set();
  const walk = (o, k) => { if (k === 'imageOnline') return; if (typeof o === 'string') { if (/\.png$/.test(o)) urls.add(o); } else if (o && typeof o === 'object') for (const k in o) walk(o[k], k); };
  walk(assets);
  const total = urls.size; let done = 0;
  if (onEach) onEach(0, total);
  return Promise.all([...urls].map((u) => loadImage(u).then((r) => { if (onEach) onEach(++done, total); return r; })));
}
function hexToRgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function rgb2hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s = 0; const l = (mx + mn) / 2;
  if (mx !== mn) { const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6; }
  return [h, s, l];
}
function hsl2rgb(h, s, l) {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = (t) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}
// 把红色系像素换成涂装色（保留明度）
export function recolorRed(img, hex) {
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const x = c.getContext('2d'); x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height), a = d.data;
  const [th, ts] = rgb2hsl(...hexToRgb(hex));
  for (let i = 0; i < a.length; i += 4) {
    if (!a[i + 3]) continue;
    const [h, s, l] = rgb2hsl(a[i], a[i + 1], a[i + 2]);
    if (s > 0.35 && (h < 0.06 || h > 0.94)) { const [r, g, b] = hsl2rgb(th, Math.max(ts * 0.9, s * 0.8), l); a[i] = r; a[i + 1] = g; a[i + 2] = b; }
  }
  x.putImageData(d, 0, 0);
  return c;
}
// 剪影（阴影用）：所有层取并集
function silhouette(sheet) {
  const c = document.createElement('canvas'); c.width = sheet.W; c.height = sheet.L;
  const x = c.getContext('2d');
  for (let z = 0; z < sheet.N; z++) x.drawImage(sheet.img, z * sheet.W, 0, sheet.W, sheet.L, 0, 0, sheet.W, sheet.L);
  x.globalCompositeOperation = 'source-in'; x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height);
  return c;
}
function mkSheet(img, spec, ppu) {
  const s = { img, W: spec.sliceW, L: spec.sliceH, N: spec.count, spacing: spec.layerSpacing ?? 1 };
  // 世界长度 → 像素：worldLength × ppu；切片按此缩放（17×36 档正好 1:1）
  s.scale = ((spec.worldLength || 30) * ppu) / s.L;
  s.shadow = silhouette(s);
  return s;
}
// 载入全部美术：车（默认 / AI / 3 件套 / 双 3 件套侧条纹 / 2 件套挂件）、道具、tileset、特效、发光贴图
export async function loadArt(assets) {
  const C = assets.cars, ppu = assets.pxPerUnit, def = C.default, fb = C.fallback;
  const fbImg = await loadImage(fb.sheet);
  const car = async (src, color) => {
    const im = await loadImage(src);
    if (im) return mkSheet(im, def, ppu);
    if (!fbImg) return null;
    return mkSheet(recolorRed(fbImg, color), fb, ppu);
  };
  const opt = async (src, spec) => { const im = await loadImage(src); return im ? mkSheet(im, spec || def, ppu) : null; };
  const out = { cars: { ai: [], set3: {}, stripe: {}, attach: { L: {}, R: {}, C: {} } }, themes: {}, fx: {} };
  out.cars.player = await car(C.player && C.player.sheet, assets.liveryColors.player);
  // v1.4 A19 联机真人涂装（car_human-p1 / p2）与世界层标记
  const OL = assets.online || {};
  out.cars.human = [await opt(OL['world/car_human-p1'] && OL['world/car_human-p1'].src), await opt(OL['world/car_human-p2'] && OL['world/car_human-p2'].src)];
  out.online = { roof: await loadImage(OL['world/mark_roof'] && OL['world/mark_roof'].src), gridRow: await loadImage(OL['world/grid_row910'] && OL['world/grid_row910'].src) };
  for (let i = 0; i < 9; i++) out.cars.ai.push(await car(C.ai && C.ai[i], assets.liveryColors.ai[i]));
  for (const b in C.set3 || {}) out.cars.set3[b] = await opt(C.set3[b]);
  for (const k in C.stripe || {}) out.cars.stripe[k] = await opt(C.stripe[k]);
  for (const pos in C.attach || {}) for (const b in C.attach[pos]) out.cars.attach[pos][b] = await opt(C.attach[pos][b]);
  for (const k in assets.fx || {}) out.fx[k] = await loadImage(assets.fx[k]);
  // 赛道成品图（缺图 → null → 程序烘焙）
  out.track = { image: assets.track && assets.track.image ? await loadImage(assets.track.image) : null, props: null };
  // v1.4 联机底图（并排 9 / 10 格已烤入）：不阻塞单机启动，进联机大厅时再等它（out.track.imageOnlineP）
  out.track.imageOnline = null;
  out.track.imageOnlineP = assets.track && assets.track.image && assets.track.imageOnline ? null : Promise.resolve(null);
  out.track.loadOnline = () => out.track.imageOnlineP || (out.track.imageOnlineP = loadImage(assets.track.imageOnline).then((im) => (out.track.imageOnline = im)));
  for (const id in assets.themes || {}) {
    const T = assets.themes[id], t = { ui: {}, props: {}, tileset: null };
    for (const [k, N] of [['podium_p1_22x16x11', 11], ['podium_p2_22x16x7', 7], ['podium_p3_22x16x5', 5]])
      if (T.ui && T.ui[k]) { const im = await loadImage(T.ui[k].src); if (im) t.ui[k] = { img: im, W: 22, L: 16, N, spacing: 1, scale: 1, shadow: null }; }
    for (const k in T.props || {}) { const p = T.props[k]; const im = await loadImage(p.src); if (im) t.props[k] = { img: im, W: p.sliceW, L: p.sliceH, N: p.count, spacing: 1, scale: 1, shadow: null }; }
    for (const k in t.props) t.props[k].shadow = silhouette(t.props[k]);
    if (T.tileset) { const im = await loadImage(T.tileset.src); if (im) t.tileset = { img: im, tile: T.tileset.tile, names: T.tileset.names }; }
    if (T.tilesetWide) { const im = await loadImage(T.tilesetWide.src); if (im) t.tilesetWide = { img: im, tile: T.tilesetWide.tile, names: T.tilesetWide.names }; }
    t.wide = {}; // v1.2 宽赛道地面件 / 门架 / 车库 / 看台底座等（缺图 → 程序占位）
    for (const k in T.wide || {}) { const im = await loadImage(T.wide[k].src); if (im) t.wide[k] = { img: im, frames: T.wide[k].frames || 1 }; }
    out.themes[id] = t;
  }
  return out;
}
// 实时堆叠绘制（racing-demo drawStackSprite 同款：逐层旋转 + 向屏幕上方偏移，最近邻）
// extra：同尺寸挂件条带（2 件套小旗 / 尾灯），与车身逐层交错叠加
export function drawStack(ctx, sh, x, y, ang, zoom, extra, noShadow) {
  const sc = sh.scale * zoom, rot = ang - Math.PI / 2, c = Math.cos(rot), s = Math.sin(rot);
  const W = sh.W, L = sh.L;
  if (!noShadow && sh.shadow) {
    ctx.globalAlpha = 0.35;
    ctx.setTransform(c * sc, s * sc, -s * sc, c * sc, x + 2 * zoom, y + 2 * zoom);
    ctx.drawImage(sh.shadow, -W / 2, -L / 2);
    ctx.globalAlpha = 1;
  }
  const sp = sh.spacing * zoom * Math.max(1, sh.scale);
  for (let z = 0; z < sh.N; z++) {
    ctx.setTransform(c * sc, s * sc, -s * sc, c * sc, Math.round(x), Math.round(y - z * sp));
    ctx.drawImage(sh.img, z * W, 0, W, L, -W / 2, -L / 2, W, L);
    if (extra) for (const e of extra) if (e && z < e.N) ctx.drawImage(e.img, z * e.W, 0, e.W, e.L, -e.W / 2, -e.L / 2, e.W, e.L);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}
