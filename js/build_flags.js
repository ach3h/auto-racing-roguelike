// 构建标记（T-10）：正式版固定 test:false。测试版部署（/autorace-test/）时由部署命令把本文件覆盖为
//   export const BUILD = { test: true, ws: '/autorace/ws', label: 'TEST' };
// 测试模式只能由部署目录里的这个文件打开，URL 参数无法打开（X-59）。
export const BUILD = { test: false };
