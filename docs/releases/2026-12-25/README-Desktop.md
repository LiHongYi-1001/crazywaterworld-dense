# 电脑版 1.0.0 · 2026 年 12 月 25 日修订版

本次使用 [crazywaterworld-desktop-source-1.0.0-20261225.zip](https://github.com/LiHongYi-1001/crazywaterworld-dense/releases/download/multi-platform-2026-12-25/crazywaterworld-desktop-source-1.0.0-20261225.zip)。未带日期的同名 ZIP 为原版。请使用本页链接的带日期源码包。

## 已有安装

1. 在方便中断挂机时，正常关闭旧控制台进程。先在本地备份账号和设置，保管好 data 文件夹。已部署本次修订版的目录可直接双击 `start-console.cmd` 再刷新网页。
2. 从旧 ZIP 升级时，将新版解压到新目录，按下文安装依赖。确认旧控制台已停止后，把旧目录的 data 文件夹复制到新目录。保留原目录以便回退。请勿让两个控制台同时托管同一账号。
3. 进入 **活动 → 双旦活动**。如找不到活动，更新电脑版微信游戏缓存并连接账号刷新活动页。离线时可在“时间待确认”中查看已缓存活动。

## 首次部署

适用于 Windows 10 或 Windows 11。安装 Node.js 20.19+ 或 22.12+，本次测试使用 Node.js 24。在电脑版微信里打开一次《疯狂水世界》，确保本地有本期协议。首次核对资源时需要联网。

1. 解压新版源码包。打开包含 `package.json` 和 `start-console.cmd` 的文件夹，从地址栏输入 `cmd` 并回车。
2. 依次执行以下两条命令。

```powershell
npm.cmd ci
npm.cmd run build:ui
```

3. 双击 `start-console.cmd`，保持命令窗口开启。浏览器访问 [本机控制台](http://127.0.0.1:17324/)。脚本默认使用 17324。如需更改端口，可在同一个命令窗口执行 `set CW_PORT=17325` 后运行 `start-console.cmd`，再访问所选端口。直接运行 Node 入口仍默认为 17323。
4. 到 **账号 → 添加账号** 核对角色及区服。配置完成后点击 **开始挂机**。退出时在命令窗口按 Ctrl+C，如果系统询问是否终止批处理，输入 Y 再回车。

## 圣诞派对

在 **活动 → 双旦活动** 先设置 **采摘篮保留数量**，输入后点击空白处等待保存。打开活动总开关，选择 **自动合成棋子**、**使用采摘篮** 和 **图鉴奖励**。**开启全部 11 项自动任务** 也会启用采摘，保留 0 表示允许用完现有篮子。工具不购买篮子、不花钻石。升级后两个新开关默认关闭。

[查看设置示例](christmas-party-settings.png) · [更新日志](CHANGELOG-20261225.md) · [文件校验](https://github.com/LiHongYi-1001/crazywaterworld-dense/releases/download/multi-platform-2026-12-25/SHA256SUMS.txt)

[新版 PDF 教程](../../downloads/crazywaterworld-desktop-deployment-guide-1.0.0.pdf) 包含部署、端口设置和圣诞派对示例。账号导出文件、运行日志和 data 目录可能含私密信息，请勿公开上传。

仅供非商业学习交流。请只使用自己的账号，先备份数据，再按需开启任务。自动操作可能改变游戏进度并带来账号风险。
