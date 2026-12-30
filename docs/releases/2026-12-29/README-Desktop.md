# Windows 独立版 1.0.0 · r19

[下载 Windows 源码 ZIP](https://github.com/LiHongYi-1001/crazywaterworld-dense/releases/download/multi-platform-2026-12-29/crazywaterworld-desktop-source-1.0.0-20261229-r19.zip) · [图文部署教程](https://github.com/LiHongYi-1001/crazywaterworld-dense/releases/download/multi-platform-2026-12-29/crazywaterworld-desktop-deployment-guide-1.0.0.pdf) · [更新日志](https://github.com/LiHongYi-1001/crazywaterworld-dense/blob/multi-platform-2026-12-29/docs/releases/2026-12-29/CHANGELOG-20261229.md) · [校验清单](https://github.com/LiHongYi-1001/crazywaterworld-dense/releases/download/multi-platform-2026-12-29/SHA256SUMS.txt)

适用于 Windows 10 / 11。请选择 `crazywaterworld-desktop-source-1.0.0-20261229-r19.zip`。GitHub 自动生成的 Source code 和 Code → Download ZIP 对应仓库多用户版。

## 从旧版升级

1. 暂停挂机，导出账号备份，按 Ctrl+C 停止旧控制台。保留原目录，另行备份完整的 `data` 文件夹，其中包含设置和用量账本。
2. 将 r19 解压到新目录，按下方说明安装依赖、构建界面。**首次启动前**把旧版完整的 `data` 复制到新目录。如果原来设置了 `CW_DATA_DIR`，继续使用原路径。
3. 双击新目录中的 `start-console.cmd`，刷新网页。核对角色、开关、预算、巨轮参与整点和派对采摘篮保留量，再恢复挂机。请只运行一个控制台实例。

## 首次部署

安装 Node.js 20.19 及以上的 20.x 版本或 22.12 及以上版本。本次构建使用 Node.js 24。请先在同一台电脑的微信里打开一次游戏并等待加载完成。首次安装依赖和同步资源需要联网。

在解压后的文件夹找到 `package.json` 和 `start-console.cmd`，在地址栏输入 `cmd` 并回车，依次执行以下命令。

```powershell
npm.cmd ci
npm.cmd run build:ui
```

双击 `start-console.cmd` 并保持窗口开启。浏览器打开 [本机控制台](http://127.0.0.1:17324/)。如果设置过 `CW_PORT`，请按窗口显示的端口访问。通过 **账号 → 添加账号** 核对区服和角色，检查配置后再开始挂机。

## 确认已更新

打开 **挂机配置 → 世界 → 联盟城战**，顶部应出现城战接续状态和最近检查时间。再点 **万吨巨轮**，查看「今日参与」。图文教程第 9 页标出了两处入口。

Windows ZIP 打包时 Android 尚在 r15，因此包内说明仍提到 r15。随后发布的 [Android r19](https://github.com/LiHongYi-1001/crazywaterworld-dense/blob/multi-platform-2026-12-29/docs/releases/2026-12-29/README-Android.md) 已同步这批更新。两端分别保存本机数据。

[电脑版许可](https://github.com/LiHongYi-1001/crazywaterworld-dense/blob/multi-platform-2026-12-29/docs/releases/2026-12-29/LICENSE-Desktop.txt) · [下载页](https://github.com/LiHongYi-1001/crazywaterworld-dense/releases/tag/multi-platform-2026-12-29)

请只使用自己的账号，避免在多台设备上同时托管同一角色。自动操作会改变游戏进度，可能带来账号风险。请勿公开账号备份、数据目录或运行日志。
