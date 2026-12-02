#!/usr/bin/env bash
set -euo pipefail
umask 077

current=/opt/app/current
data=/opt/app/data
backups=/opt/app/backups
node=/opt/app/node24/bin/node
service=crazywaterworld.service

die() { printf '%s\n' "$*" >&2; exit 1; }

if [[ ${1:-} == --help ]]; then
  printf '%s\n' '用法：sudo bash /opt/app/current/tools/migrate-history-linux.sh [旧设备档案所属系统用户名]'
  exit 0
fi
(( $# <= 1 )) || die '只接受一个可选参数，即旧设备档案所属的系统用户名。'
(( EUID == 0 )) || die '请以 root 执行，迁移工具会使用控制台的服务用户。'
[[ -x "$node" && -d "$data" && -r "$current/tools/tenant-storage.mjs" && \
   -r "$current/tools/usage-ledger-shards.mjs" ]] || die '找不到新版迁移工具、Node 或数据目录。'
for command_name in systemctl runuser curl flock; do
  command -v "$command_name" >/dev/null || die "找不到命令 $command_name。"
done

[[ $(systemctl show --property=LoadState --value "$service") == loaded ]] || die '找不到控制台 systemd 服务。'
service_user=$(systemctl show --property=User --value "$service")
[[ -n "$service_user" ]] || die '控制台服务未配置运行用户。'
exec_start=$(systemctl show --property=ExecStart --value "$service")
[[ "$exec_start" == *"$node $current/src/app.mjs console"* ]] || die '控制台服务没有指向 /opt/app/current 的新版入口。'
cd "$current"
run_node() { runuser -u "$service_user" -- "$node" "$@"; }

# 确认整套新版源码可加载，再停止正式服务。
run_node --input-type=module -e 'await import("./src/tenant-storage-migration.mjs"); await import("./src/usage-ledger-shard-migration.mjs");'
if [[ ! -d "$backups" ]]; then install -d -m 0700 "$backups"; fi
exec 9>"$backups/.history-migration.lock"
flock -n 9 || die '另一份历史迁移脚本正在运行。'

backup=''
backup_ready=0
trap 'status=$?; if (( status != 0 )); then
  if (( backup_ready )); then
    printf "迁移未完成。停机备份位于 %s/data，请核对服务状态。\n" "$backup" >&2
  else
    printf "尚未完成停机备份，请核对服务状态。\n" >&2
  fi
fi' EXIT

systemctl stop "$service"
[[ $(systemctl show --property=ActiveState --value "$service") == inactive ]] || die '控制台未停止。'
backup=$(mktemp -d "$backups/history-migration-XXXXXXXX")
cp -a -- "$data/." "$backup/data"
backup_ready=1
printf '停机备份 %s/data\n' "$backup"

usage_mode=$(run_node -e '
  const m = require(process.argv[1]);
  if (m.version === 2 && m.backend === "sqlite") console.log("shared");
  else if (m.version === 3 && m.backend === "sqlite-sharded") console.log("sharded");
  else throw Error("无法识别用量账本格式");
' "$data/automation-usage.json")
if [[ "$usage_mode" == shared ]]; then
  prepared=$(run_node tools/usage-ledger-shards.mjs prepare "$data")
  printf '%s\n' "$prepared"
  migration_id=$("$node" -p 'JSON.parse(process.argv[1]).migrationId' "$prepared")
  run_node tools/usage-ledger-shards.mjs activate "$data" "$migration_id"
fi
usage_check=$(run_node tools/usage-ledger-shards.mjs verify "$data")
printf '%s\n' "$usage_check"
if [[ "$usage_mode" == shared ]]; then
  "$node" -e 'if (JSON.parse(process.argv[1]).unchanged !== true) throw Error("新用量分库校验不一致");' "$usage_check"
fi

migrated=0
if [[ ! -e "$data/system-user-storage.json" ]]; then
  run_node tools/tenant-storage.mjs migrate "$data" "$@"
  migrated=1
elif (( $# != 0 )); then
  printf '%s\n' '系统用户存储已经启用，本次继续核对现有分库。'
fi
tenant_check=$(run_node tools/tenant-storage.mjs verify "$data")
printf '%s\n' "$tenant_check"
if (( migrated )); then
  "$node" -e 'if (JSON.parse(process.argv[1]).unchanged !== true) throw Error("新系统用户分区校验不一致");' "$tenant_check"
fi

# 保留旧共享文件和停机备份，供停机回退及无归属旧数据核对。
systemctl start "$service"
for attempt in {1..15}; do
  if systemctl is-active --quiet "$service" &&
     curl --noproxy '*' --fail --silent --max-time 2 --output /dev/null http://127.0.0.1:17323/; then
    printf '迁移核对通过，控制台已启动并响应 17323。\n'
    exit 0
  fi
  sleep 1
done
die '控制台未在等待时间内响应，请检查 systemd 服务日志。'
