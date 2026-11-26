#!/bin/sh
set -eu
cd "$(dirname "$0")"

if [ -x ./runtime/bin/node ]; then
  node=./runtime/bin/node
elif command -v node >/dev/null 2>&1; then
  node=node
else
  printf '%s\n' '请使用内置 Node.js 的 macOS 压缩包，或安装 Node.js 20.11 以上版本。' >&2
  exit 1
fi

if ! "$node" -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 20 || major === 20 && minor >= 11 ? 0 : 1)'; then
  printf '%s\n' '启动需要 Node.js 20.11 以上版本，请检查压缩包是否与 Mac 芯片匹配。' >&2
  exit 1
fi
"$node" tools/prepare-console.mjs

export CW_PORT="${CW_PORT:-17323}"
exec "$node" src/app.mjs console
