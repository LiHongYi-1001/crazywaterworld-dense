# r20 更新日志 · Windows 与 Android

2026 年 12 月 31 日构建，2027 年 1 月 1 日发布。上一个公开版为 [r19](https://github.com/LiHongYi-1001/crazywaterworld-dense/releases/tag/multi-platform-2026-12-29)。

| 平台 | 下载 | 升级与图解 |
| --- | --- | --- |
| Windows 10 / 11 | [**1.0.0 · r20 源码 ZIP**](https://github.com/LiHongYi-1001/crazywaterworld-dense/releases/download/multi-platform-2026-12-31/crazywaterworld-desktop-source-1.0.0-20261231-r20.zip) | [部署与迁移](https://github.com/LiHongYi-1001/crazywaterworld-dense/blob/multi-platform-2026-12-31/docs/releases/2026-12-31/README-Desktop.md) · [PDF 第 10 页](https://github.com/LiHongYi-1001/crazywaterworld-dense/releases/download/multi-platform-2026-12-31/crazywaterworld-desktop-deployment-guide-1.0.0.pdf#page=10) |
| Android 7.0 及以上 · ARM64 | [**2.0.7 · r20 APK**](https://github.com/LiHongYi-1001/crazywaterworld-dense/releases/download/multi-platform-2026-12-31/crazywaterworld-android-arm64-2.0.7-r20.apk) | [覆盖安装](https://github.com/LiHongYi-1001/crazywaterworld-dense/blob/multi-platform-2026-12-31/docs/releases/2026-12-31/README-Android.md) · [PDF 第 9 页](https://github.com/LiHongYi-1001/crazywaterworld-dense/releases/download/multi-platform-2026-12-31/crazywaterworld-android-install-guide-2.0.7.pdf#page=9) |

## Windows 1.0.0

- 每个角色可单独设置自动领取挂机奖励的时长。关闭主线自动挑战时，仍能按设置领奖。原有的开关与备份继续有效。
- 右上角新增界面音效菜单。点击声和背景声可分别开关，默认音量为 30%。同一浏览器、同一地址的标签页会同步选择。
- 请使用文件名以 `-r20.zip` 结尾的附件。GitHub 自动生成的 Source code 对应仓库多用户版。

## Android 2.0.7

- 手机和平板同步按累计时长领奖、满额优先与原配置兼容规则。手机上如果看不到「推关与试炼」，请在「世界」下方的分组栏向左滑动。
- 轻触小喇叭可调音、试听或一键静音。切换到其他应用时页面暂停发声。电脑和手机各自保存配置和音效偏好。
- 应用仍显示 2.0.7，内部版本从 19 升至 20。包名、权限和调试签名证书沿用 r19。

## 领奖时间怎么算

在 **挂机配置 → 世界 → 推关与试炼** 打开 **自动领取挂机奖励**，下方会出现 **累计挂机时长**。设置保存后，启动对应角色的挂机。计时从游戏记录的本段开始时间算起，重启或重连后仍沿用该时间。

| 选择 | 领取规则 |
| --- | --- |
| 关闭自动领取 | 停止自动领取挂机收益。 |
| 开启，填 0 | 等到满额再领。旧配置未设置时长时沿用此规则。 |
| 开启，填 1–24 的整数 | 达到所填小时数后检查领取。游戏先满额时，按满额时间领取。 |

例如本段从 08:30 开始，填 2 时通常在 10:30 检查领取。若 10:00 已满额，则按 10:00 检查。实际领取以账号连接、任务运行及游戏确认结果为准。

![安卓模拟器显示自动领取已开启，累计时长为 0 时满额领取](https://raw.githubusercontent.com/LiHongYi-1001/crazywaterworld-dense/multi-platform-2026-12-31/docs/releases/2026-12-31/afk-hours.png)

## 音效怎么调

点击右上角的小喇叭，可分别开关水滴点击声和带气泡的潮声，调节音量或点 **试听**。关闭总开关会保留两项选择和原音量。页面隐藏或失去焦点时暂停发声。听不到声音时，先点按页面，再检查系统媒体音量或浏览器标签页是否静音。

![界面音效菜单中的两个独立开关、音量和试听按钮](https://raw.githubusercontent.com/LiHongYi-1001/crazywaterworld-dense/multi-platform-2026-12-31/docs/releases/2026-12-31/sound.png)

## 升级和验证

**升级前先暂停挂机并备份。** Windows 请关闭旧控制台，在新版首次启动前迁移完整的 `data` 目录，然后启动并刷新网页。Android 请直接覆盖安装同签名旧版，保留应用数据。升级后核对角色、开关、时长与预算，再恢复挂机。

Windows 源码包和 APK 内置程序各通过 56 组离线测试。在 Android 14 模拟器上从 r19 覆盖升级至 r20 后，原设置保留，冷启动后 14 个更新文件均与签名包一致。本次未测试实体手机或真实账号领奖。

[SHA-256 校验清单](https://github.com/LiHongYi-1001/crazywaterworld-dense/releases/download/multi-platform-2026-12-31/SHA256SUMS.txt) · [文件差异](https://github.com/LiHongYi-1001/crazywaterworld-dense/releases/download/multi-platform-2026-12-31/file-changes-20261231.csv) · [开发日志](https://github.com/LiHongYi-1001/crazywaterworld-dense/blob/multi-platform-2026-12-31/docs/开发日志.md) · [电脑版许可](https://github.com/LiHongYi-1001/crazywaterworld-dense/blob/multi-platform-2026-12-31/docs/releases/2026-12-31/LICENSE-Desktop.txt)

请只使用自己的账号，避免在多台设备上同时托管同一角色。自动操作会改变游戏进度，可能带来账号风险。请勿公开账号备份、数据目录或运行日志。
