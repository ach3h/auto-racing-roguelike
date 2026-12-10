// v1.4 §16.8.4：生成 js/net/bv.js（构建哈希 = 联机相关 JS + 配置的哈希）。改了 js/core、js/net/{protocol,lockstep}.js 或 config 后、部署前运行；--check 只校验
import fs from 'fs';
import { BV_FILES, computeBV } from '../js/net/protocol.js';
const root = new URL('../', import.meta.url);
export const bvNow = () => computeBV(BV_FILES.map((f) => fs.readFileSync(new URL(f, root), 'utf8')));
if (import.meta.url === `file://${process.argv[1]}`) {
  const bv = bvNow(), out = new URL('js/net/bv.js', root);
  const txt = `// 自动生成（node tools/gen_bv.mjs）：联机构建哈希，须与服务器部署的同一批文件一致，否则握手返回 VERSION_MISMATCH\nexport const BV = '${bv}';\n`;
  if (process.argv.includes('--check')) { const cur = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : ''; const ok = cur === txt; console.log(ok ? `bv.js OK（${bv}）` : `bv.js 过期：应为 ${bv} → 运行 node tools/gen_bv.mjs`); process.exit(ok ? 0 : 1); }
  fs.writeFileSync(out, txt); console.log('BV =', bv);
}
