# CentOS 8.2 部署步骤

适用环境为 CentOS 8.2 x86_64。部署在 `/opt/app`，由 systemd 以 `crazywaterworld` 用户启动，端口为 `17323`。Linux 命令在同一个 SSH 会话执行。将示例 `ops@server.example.com` 换成实际 SSH 登录地址。已装好 r3 且同步过资源，直接从第 5 步续装 Chrome。

CentOS Linux 8 已停止维护，本指南用于现有主机的私网兼容验收。 [CentOS 生命周期](https://www.centos.org/centos-linux-eol/)

## 1. 检查服务器

```bash
cat /etc/centos-release
uname -m
uname -r
getconf GNU_LIBC_VERSION
rpm -q libstdc++ systemd
```

**预期结果** CentOS 8.2、`x86_64`、glibc 2.28 或更高版本，并能列出 `libstdc++` 和 `systemd`。 [Node.js 平台要求](https://github.com/nodejs/node/blob/v24.23.0/BUILDING.md#platform-list)

## 2. 安装 Node.js

```bash
(
  set -e
  sudo install -d -m 0755 /opt/app
  sudo install -d -m 0750 -o "$(id -un)" -g "$(id -gn)" /opt/app/packages
  sudo install -d -m 0700 /opt/app/backups

  if [ ! -e /opt/app/node24 ] && [ ! -L /opt/app/node24 ]; then
    cd "$(mktemp -d /opt/app/packages/node-XXXXXXXX)"
    node_archive=node-v24.23.0-linux-x64.tar.xz
    node_dir=/opt/app/runtime/node-v24.23.0-linux-x64
    curl -fLSs "https://nodejs.org/dist/v24.23.0/$node_archive" -o "$node_archive"
    printf '%s  %s\n' '2fc22187ff0f84142061112bb34fa8e1f5161172f0735b8aa98ba45917fa2369' "$node_archive" | sha256sum -c -
    sudo install -d -m 0755 "$node_dir"
    sudo tar -xJf "$node_archive" --strip-components=1 -C "$node_dir"
    sudo ln -sT "$node_dir" /opt/app/node24
  fi

  /opt/app/node24/bin/node -p 'process.version + " " + process.versions.sqlite'
)
```

**预期结果** 输出 `v24.23.0 3.54.1`。 [Node.js 发行包和校验值](https://nodejs.org/en/blog/release/v24.23.0)

## 3. 安装控制台

在 Windows 项目根目录上传部署包和校验文件。

```powershell
scp work/centos/crazywaterworld-dense-centos-20261202-r3-quickstart.tar.gz work/centos/crazywaterworld-dense-centos-20261202-r3-quickstart.tar.gz.sha256 ops@server.example.com:/opt/app/packages/
```

首次安装在 Linux 执行。

```bash
(
  set -e
  cd /opt/app/packages
  package="$PWD/crazywaterworld-dense-centos-20261202-r3-quickstart.tar.gz"
  sha256sum -c "$package.sha256"

  getent passwd crazywaterworld >/dev/null ||
    sudo useradd --system --user-group --home-dir /opt/app/home --shell /sbin/nologin crazywaterworld
  sudo install -d -m 0750 -o root -g crazywaterworld /opt/app/releases
  sudo install -d -m 0700 -o crazywaterworld -g crazywaterworld \
    /opt/app/home /opt/app/data /opt/app/work /opt/app/protocol

  release=/opt/app/releases/20261202-r3
  sudo test ! -e "$release"
  sudo test ! -L "$release"
  sudo test ! -e /opt/app/current
  sudo test ! -L /opt/app/current
  sudo install -d -m 0750 -o crazywaterworld -g crazywaterworld "$release"
  sudo -u crazywaterworld tar -xzf - --strip-components=1 -C "$release" < "$package"
  sudo -u crazywaterworld -H env PATH=/opt/app/node24/bin:/usr/bin:/bin \
    /opt/app/node24/bin/npm --prefix "$release" ci --omit=dev --omit=optional --no-audit --no-fund
  sudo -u crazywaterworld ln -s /opt/app/work "$release/work"
  sudo -u crazywaterworld ln -s /opt/app/protocol "$release/protocol"
  sudo -u crazywaterworld -H /opt/app/node24/bin/node \
    --import "$release/tools/offline-test-guard.mjs" "$release/tools/selftest-usage-sqlite.mjs"
  sudo ln -sT "$release" /opt/app/current
  readlink -f /opt/app/current
)
```

**预期结果** SHA-256 校验显示 `OK`，SQLite 自检的 `migrationAndRollback` 为「通过」，`current` 指向 `/opt/app/releases/20261202-r3`。

## 4. 同步 Windows 资源

在 Windows 项目根目录打包并上传。

```powershell
tar.exe -czf work-centos82.tar.gz -C work extracted cdn douyin-cache
if ($LASTEXITCODE -eq 0) { scp work-centos82.tar.gz ops@server.example.com:/opt/app/packages/ }
```

在 Linux 解包并验证三个入口文件。

```bash
sudo -u crazywaterworld tar --no-same-owner --no-same-permissions \
  -xzf - -C /opt/app/work < /opt/app/packages/work-centos82.tar.gz &&
sudo -u crazywaterworld test -s /opt/app/work/extracted/_src_chunks_/src/chunks/game.js &&
sudo -u crazywaterworld test -s /opt/app/work/cdn/resources/active.json &&
sudo -u crazywaterworld test -s /opt/app/work/douyin-cache/active.json &&
printf '%s\n' '资源文件通过'
```

**预期结果** 输出「资源文件通过」。

<a id="在-linux-安装扫码浏览器"></a>

## 5. 安装并自检 Chrome

在当前 SSH 会话整段执行。已下载的 RPM 会直接验签后续装。系统依赖使用阿里云 CentOS 8.2.2004 归档库。 [阿里云归档镜像](https://mirrors.aliyun.com/centos-vault/8.2.2004/) · [Google RPM 签名](https://www.google.com/linuxrepositories/)

```bash
dnf_c82() {
  local archive_root centos_key
  archive_root=https://mirrors.aliyun.com/centos-vault/8.2.2004
  centos_key=file:///etc/pki/rpm-gpg/RPM-GPG-KEY-centosofficial
  sudo dnf --refresh \
    --repofrompath="c82-baseos,$archive_root/BaseOS/x86_64/os/" \
    --repofrompath="c82-appstream,$archive_root/AppStream/x86_64/os/" \
    --repo=c82-baseos --repo=c82-appstream \
    --setopt=c82-baseos.gpgcheck=1 --setopt="c82-baseos.gpgkey=$centos_key" \
    --setopt=c82-appstream.gpgcheck=1 --setopt="c82-appstream.gpgkey=$centos_key" \
    --setopt=localpkg_gpgcheck=1 "$@"
}
(
  set -e
  cd /opt/app/packages
  chrome_rpm=google-chrome-stable_current_x86_64.rpm
  if [ ! -s "$chrome_rpm" ]; then
    curl -fLSs "https://dl.google.com/linux/direct/$chrome_rpm" -o "$chrome_rpm.part"
    mv -T "$chrome_rpm.part" "$chrome_rpm"
  fi
  if ! rpm -K "$chrome_rpm"; then
    curl -fLSs https://dl.google.com/linux/linux_signing_key.pub -o google-linux-signing-key.pub
    sudo rpm --import google-linux-signing-key.pub
    rpm -K "$chrome_rpm"
  fi
  dnf_c82 install "$PWD/$chrome_rpm"
  sudo -u crazywaterworld -H /opt/app/node24/bin/node \
    /opt/app/current/tools/check-linux-browser.mjs
)
```

**预期结果** RPM 显示 `digests signatures OK`，末行出现「无头浏览器通过」，路径对应 Google Chrome。

### 支付宝无头扫码的 Chrome Headless Shell

用控制台运行用户安装与项目 Playwright 版本匹配的 Shell，再单独自检。

```bash
sudo -u crazywaterworld -H /opt/app/node24/bin/node \
  /opt/app/current/node_modules/playwright-core/cli.js install chromium --only-shell
sudo -u crazywaterworld -H /opt/app/node24/bin/node \
  /opt/app/current/tools/check-linux-browser.mjs --headless-shell
```

支付宝发起无头扫码时优先启动 Shell，服务日志显示「使用 Chrome Headless Shell」。Shell 缺失或启动失败时，控制台会尝试已安装的完整浏览器，并记录实际使用的模式。抖音使用完整浏览器的无头模式，按上面的步骤自检。CentOS 8.2 上的兼容性以运行用户的自检为准。

## 6. 启动服务

首次用空数据启动，先限制 `17323` 的公网入站访问。

```bash
(
  set -e
  sudo install -m 0644 /opt/app/current/docs/deploy/crazywaterworld.service \
    /etc/systemd/system/crazywaterworld.service
  sudo systemd-analyze verify /etc/systemd/system/crazywaterworld.service
  sudo systemctl daemon-reload
  sudo systemctl enable --now crazywaterworld.service
  systemctl is-active crazywaterworld.service
  systemctl is-enabled crazywaterworld.service
  curl -fsS --max-time 5 --retry 10 --retry-delay 1 --retry-connrefused \
    http://127.0.0.1:17323/api/auth/status
)
```

**预期结果** 显示 `active`、`enabled`，并返回认证状态 JSON。

## 7. 登录验收

首位管理员在服务器的交互式 SSH 会话创建。

```bash
sudo -u crazywaterworld -H env CW_DATA_DIR=/opt/app/data \
  /opt/app/node24/bin/node /opt/app/current/tools/system-admin.mjs init admin
```

在本机另开终端建立 SSH 隧道，再打开 [控制台](http://127.0.0.1:27323/) 登录。

```bash
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:27323:127.0.0.1:17323 ops@server.example.com
```

**预期结果** 管理员能登录，「通用 → 系统管理 → 资源版本」能读到协议、配置和地图。 [公网 HTTPS 与远程管理员设置](系统登录与用户管理.md#首次创建管理员)

<details>
<summary>迁移现有账号和 SQLite 账本</summary>

先停 Windows 控制台，在项目根目录打包并上传。旧机设置了 `CW_DATA_DIR` 时，将 `-C data` 中的 `data` 换成实际数据目录。

```powershell
tar.exe -czf data-centos82.tar.gz -C data .
if ($LASTEXITCODE -eq 0) { scp data-centos82.tar.gz ops@server.example.com:/opt/app/packages/ }
```

在 Linux 执行。

```bash
(
  set -e
  sudo systemctl stop crazywaterworld.service
  migration_stamp="$(date +%Y%m%d-%H%M%S)"
  incoming="/opt/app/data.incoming-$migration_stamp"
  backup="/opt/app/backups/data-before-import-$migration_stamp"
  sudo test ! -e "$incoming"
  sudo test ! -e "$backup"
  sudo install -d -m 0700 -o crazywaterworld -g crazywaterworld "$incoming"
  sudo -u crazywaterworld tar --no-same-owner --no-same-permissions \
    -xzf - -C "$incoming" < /opt/app/packages/data-centos82.tar.gz
  sudo mv -T /opt/app/data "$backup"
  if ! sudo mv -T "$incoming" /opt/app/data; then
    sudo mv -T "$backup" /opt/app/data
    exit 1
  fi
  sudo systemctl start crazywaterworld.service
)
```

**预期结果** 旧管理员、原有账号和账本可查看，迁入前的服务器数据在 `/opt/app/backups`。 [SQLite 账本说明](SQLite账本改造方案.md)

</details>

<details>
<summary>升级已有 SQLite 账本和系统用户存储</summary>

本机以 systemd 运行，且新版代码已部署到 `/opt/app/current` 时，可使用维护脚本。操作会短暂停止控制台。脚本适用于已使用 SQLite 共享账本或账号分库的部署。

```bash
sudo bash /opt/app/current/tools/migrate-history-linux.sh
```

脚本先停服务，把本机完整数据备份到 `/opt/app/backups/history-migration-*/data`，再用服务运行用户核对或迁移用量分库和系统用户存储。已有分区时会校验当前布局。需要指定旧 APP 与微信设备档案归属时，在命令末尾加该系统用户名。核对通过后，脚本启动服务并检查本机 `17323` 是否响应。迁移失败时按提示检查备份与服务状态。 [SQLite 备份、校验与回退条件](SQLite账本改造方案.md)

</details>

<details>
<summary>抖音要求网页人工验证时</summary>

优先在扫码页点「在控制台验证」，直接操作站内的抖音官方验证画面。需要改用服务器验证窗口时，再设置下面的私有图形会话。

在服务器复用第 5 步的 `dnf_c82`。

```bash
dnf_c82 install tigervnc-server-minimal xorg-x11-xauth
sudo install -d -m 0700 -o crazywaterworld -g crazywaterworld /opt/app/display
sudo -u crazywaterworld -H vncpasswd /opt/app/display/passwd
sudo -u crazywaterworld -H bash -c '
  umask 077
  printf "add :91 . %s\n" "$(mcookie)" | xauth -f /opt/app/display/Xauthority
'
```

把以下内容保存为 `/etc/systemd/system/crazywaterworld-display.service`。

```ini
[Unit]
Description=控制台私有验证显示

[Service]
User=crazywaterworld
Group=crazywaterworld
UMask=0077
ExecStart=/usr/bin/Xvnc :91 -geometry 1366x900 -depth 24 -localhost -rfbport 5991 -nolisten tcp -SecurityTypes VncAuth -PasswordFile /opt/app/display/passwd -auth /opt/app/display/Xauthority
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

执行 `sudo systemctl edit crazywaterworld.service`，填入以下内容。

```ini
[Unit]
Wants=crazywaterworld-display.service
After=crazywaterworld-display.service

[Service]
Environment=DISPLAY=:91
Environment=XAUTHORITY=/opt/app/display/Xauthority
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now crazywaterworld-display.service
sudo systemctl restart crazywaterworld.service
sudo -u crazywaterworld -H env DISPLAY=:91 XAUTHORITY=/opt/app/display/Xauthority \
  /opt/app/node24/bin/node /opt/app/current/tools/check-linux-browser.mjs --headed
```

在本机另开终端建立隧道，VNC 客户端连接本机 `5991` 端口。 [TigerVNC](https://tigervnc.org/doc/Xvnc.html)

```bash
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:5991:127.0.0.1:5991 ops@server.example.com
```

**预期结果** 自检输出「有界面浏览器通过」。从控制台点「打开服务器验证窗口」后，VNC 中能看到抖音官方网页。

</details>

## 日常操作

| 操作 | 命令 | 预期结果 |
| --- | --- | --- |
| 看状态 | `systemctl is-active crazywaterworld.service` | `active` |
| 看日志 | `sudo journalctl -u crazywaterworld.service -n 80 --no-pager` | 最近 80 条服务日志 |
| 重启 | `sudo systemctl restart crazywaterworld.service` | 再查状态为 `active` |
| 确认端口 | `sudo ss -lntp 'sport = :17323'` | 一个控制台 Node 进程监听 |
| 切换发布版本 | 停服务并备份 `/opt/app/data` 后，执行 `sudo ln -sfnT /opt/app/releases/目标版本 /opt/app/current`，再启动服务 | `readlink -f /opt/app/current` 指向目标版本，验收通过 |

回退应用前用数据副本确认旧版可读。 [SQLite 备份与回滚](SQLite账本改造方案.md)
