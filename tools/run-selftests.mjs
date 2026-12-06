// 显式离线测试清单：不自动运行证书/代理/注册表/采集测试；每项独立临时数据目录。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const tools = names => names.map(name => `tools/selftest-${name}.mjs`);
const groups = {
  core: ['src/selftest.mjs', ...tools(['automation','automation-round-snapshots','usage-scoped','hero-show-rewards','daily-schedule','ad-shop','trial-sweeps','hero-equipment','hero-details','guild','chat','fleet-formation','pirate-hunt','phone-login','city-war-follow-order','account-resource-limits'])],
  extra: tools(['arena-growth-recruit','base-material-settlement','gap-welfare-progression','gap-catcher-physics','gap-mine-combat','gap-hero-badges','gear-warehouse','gap-snap-http','gap-ultra-tactics','gap-remaining-activities','gap-pirate-routine','gap-catcher','gap-ultra-formations','gap-snap','gap-ultra','gap-blind-box','gap-batch-one','gap-mutual','guild-mutual-schedule','gap-merchant','gap-pet-room','gap-league','gap-trial-auto','gap-guild-contributions','gap-hero-extra','gap-world-strategy','gap-world-extras','gap-expedition','gap-appoint','gap-client-contract','activity-rankings','antique','claim-cleanup','console-comments','eighteen-comments','extra-automation','fleet-maintenance','city-war-speed','fleet-settlement','guild-aid-manual','guild-mutual','guild-ship','hero-recruit-rewards','league-collect','missing-rewards','nine-comments','optimization','orders-controls','pet-queue','pirate-recovery','pirate-sweeps','radar-confirmation','radar-parallel','remediation','rewards-follow','seasonal-suite','settings','sixteen-comments','snowball','target-limits','treasure-cycle','treasure-loot','trial-modes','unified-automation','war-forge','week-order-manual','world-live-view','world-map-geometry','world-map-details','world-city-actions','world-map-touch']),
  merge: tools(['gift-codes','gift-code-ui','hero-raid','merge-rewards-ads','season-rewards','merge-client','client-heartbeat','console-output','console-background','console-read-requests','settings-persistence','describe','spend-evidence','manual-priority','factory-recovery','system-auth','account-ownership','user-game-disposition','pet-room-assignment',
    'merchant-planner','merchant-monitor','merchant-integration','upstream-adoptions','shop-trades','merge-performance','no-privilege-ads','project-layout','trace-log','runtime-reliability','config-cache','mail','resource-sync','console-build-status','mainline-auto','mainline-formation','lineup-presets','world-boss-auto-batch','world-boss-pets','world-boss-reports','battle-pacing','upstream-priority','production-adoption','manual-building','inventory-priority','upstream-controls','production-eligibility','demand-feasibility','account-status','alipay-login','douyin-scan','offline-core','homeland'])
};
const selection = process.argv[2] || 'all';
const withoutProtocol = selection === 'offline';
const files = withoutProtocol ? tools(['offline-core','gift-code-ui','account-status','trace-log'])
  : selection === 'all' ? Object.values(groups).flat() : groups[selection];
if (!files) throw Error('未知测试组：' + selection);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-offline-tests-'));
const results = [];
for (const file of files) {
  const data = path.join(temp, path.basename(file, '.mjs')); fs.mkdirSync(data);
  console.log('\n=== ' + file + ' ===');
  const result = spawnSync(process.execPath, ['--import', './tools/offline-test-guard.mjs', file], {
    cwd: root, stdio: 'inherit', timeout: 120000,
    env: { ...process.env, CW_DATA_DIR: data, CW_TEST_ARTIFACT_DIR: path.join(data, 'artifacts'), CW_NO_BROWSER: '1', CW_ALLOW_MUTATE: '0',
      ...(withoutProtocol ? { CW_PROTO_BUNDLE: path.join(data, 'missing-protocol.js') } : {}) }
  });
  results.push({ file, status: result.status, error: result.error?.message, signal: result.signal });
}
fs.writeFileSync(path.join(temp, 'results.json'), JSON.stringify(results, null, 2));
const failed = results.filter(r => r.status !== 0 || r.error);
console.log(`\n离线回归：${results.length - failed.length}/${results.length} 个脚本通过；记录 ${path.join(temp, 'results.json')}`);
for (const result of failed) console.error('失败：', result);
process.exitCode = failed.length ? 1 : 0;
