import { exportDouyinGameCache } from '../src/douyin-game-login.mjs';

try {
  const { version } = exportDouyinGameCache();
  console.log(`已准备抖音游戏资源 ${version}。将 work/douyin-cache 随 work 一起同步。`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
