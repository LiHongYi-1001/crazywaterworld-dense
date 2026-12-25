# Android 2.0.7 · 2026 年 12 月 25 日修订版

[下载新版 APK](https://github.com/LiHongYi-1001/crazywaterworld-dense/releases/download/multi-platform-2026-12-25/crazywaterworld-android-arm64-2.0.7.apk) · [查看更新日志](CHANGELOG-20261225.md) · [校验清单](https://github.com/LiHongYi-1001/crazywaterworld-dense/releases/download/multi-platform-2026-12-25/SHA256SUMS.txt)

安装包面向 Android 7.0（API 24）及以上、支持 arm64-v8a 的设备。显示版本为 2.0.7，本次内部版本为 10。包名 com.fkssj.panel，沿用原版调试签名和权限。本机服务端口保留 17321。

**小米 14 和华为平板已通过实机测试**（用户反馈）。本次修订版与 12 月 19 日版的 APK 文件名相同，升级时请认准 [12 月 25 日发布页](https://github.com/LiHongYi-1001/crazywaterworld-dense/releases/tag/multi-platform-2026-12-25) 和内部版本号 10。

## 覆盖安装或首次安装

1. 升级前先在旧版账号页导出备份，妥善保管。暂停挂机，停止旧版本的本机服务。
2. 将下载的 **crazywaterworld-android-arm64-2.0.7.apk** 传到手机，使用文件管理器打开。如果设备询问安装权限，只给当前使用的来源临时授权，完成后可关闭。选择“更新”或“安装”。
3. 若旧版为本仓库 12 月 19 日的原包，可直接覆盖。若系统报告签名不一致或版本降级，请保留现有程序与数据，先核实来源和版本。卸载可能清除账号和设置。
4. 安装后打开“疯狂水世界面板”，首次启动等待内嵌程序刷新并联网核对资源。可在账号页使用 APP 登录或导入账号备份，检查角色和区服。按需允许通知及后台运行，避免系统在锁屏时停止服务。
5. 需要长期挂机时，在系统的应用电池设置中选择“不受限制”，有自启动选项时可按需开启。手机重启后重新打开应用并确认服务状态。手动进入游戏前先暂停托管。

## 圣诞派对

- 在 **活动 → 双旦活动** 先设置 **采摘篮保留数量**，输入完移出焦点并等待保存。默认 0 表示允许用完已有采摘篮。
- 开启活动总开关，再打开 **自动合成棋子**、**使用采摘篮**、**图鉴奖励**，最后点击账号页头的 **开始挂机**。**开启全部 11 项自动任务** 包括消耗篮子。仅需领奖时请保持前两个开关关闭。
- 合成优先，采摘时每次使用 1 个已有篮子，随后再合成。空位不足、保留量达标或上一笔结果待确认时暂停。不会自动购买篮子或花钻石。

![安卓离线设置示例](christmas-party-settings.png)

[12 月 19 日版](https://github.com/LiHongYi-1001/crazywaterworld-dense/releases/tag/multi-platform-2026-12-19) 保留供查阅。[新版 PDF 教程](../../downloads/crazywaterworld-android-install-guide-2.0.7.pdf) 包含安装、电池设置和圣诞派对示例。Android 14 模拟器已完成覆盖安装、冷启动和设置保存验证。自动化回归使用模拟账号。

仅供非商业学习交流。请只使用自己的账号，先备份数据，再按需开启任务。自动操作可能改变游戏进度并带来账号风险。
