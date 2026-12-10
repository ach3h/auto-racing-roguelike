// 校验 config/cards.json、sets.json（改卡池后跑一遍；浏览器加载时也会做同样的检查并在页面上报错）
// 用法：node tools/validate_config.mjs   （有错误时退出码 1）
import fs from 'fs';
import { validateConfig } from '../js/core/validate.js';
const rd = (n) => JSON.parse(fs.readFileSync(new URL(`../config/${n}.json`, import.meta.url)));
let cfg;
try { cfg = { game: rd('game'), cards: rd('cards'), sets: rd('sets') }; } catch (e) { console.error('JSON 解析失败：', e.message); process.exit(1); }
const { errors, warnings } = validateConfig(cfg);
for (const w of warnings) console.warn('警告：' + w);
for (const e of errors) console.error('错误：' + e);
const n = cfg.cards.cards.length;
console.log(errors.length ? `✗ ${errors.length} 个错误` : `✓ 配置有效：${n} 张卡（零件 ${cfg.cards.cards.filter((c) => c.type === 'part').length}、技能 ${cfg.cards.cards.filter((c) => c.type === 'skill').length}），${cfg.sets.sets.length} 个套装${warnings.length ? `，${warnings.length} 条警告` : ''}`);
process.exit(errors.length ? 1 : 0);
