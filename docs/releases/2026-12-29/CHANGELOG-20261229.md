# 2026 年 12 月 29 日 · Windows 与 Android r19

[Windows 1.0.0 · r19](https://github.com/LiHongYi-1001/crazywaterworld-dense/releases/download/multi-platform-2026-12-29/crazywaterworld-desktop-source-1.0.0-20261229-r19.zip) · [Android 2.0.7 · 内部版本 19](https://github.com/LiHongYi-1001/crazywaterworld-dense/releases/download/multi-platform-2026-12-29/crazywaterworld-android-arm64-2.0.7-r19.apk) · [发布页](https://github.com/LiHongYi-1001/crazywaterworld-dense/releases/tag/multi-platform-2026-12-29) · [SHA-256 校验清单](https://github.com/LiHongYi-1001/crazywaterworld-dense/releases/download/multi-platform-2026-12-29/SHA256SUMS.txt)

本版汇总自 [12 月 27 日公开版 r11](https://github.com/LiHongYi-1001/crazywaterworld-dense/releases/tag/multi-platform-2026-12-27) 以来的八批变更。Windows 与 Android 均已更新到 r19。

## 怎样看懂今天的出征记录

### 联盟城战

打开 **挂机配置 → 世界 → 联盟城战**，或在总览搜索「联盟城战」。先看最近检查时间和服务器时段，再看每支舰队的职责、状态和耐久。舰队仍在排队、行军、战斗或维修时，日志可能显示本轮「跳过」。

「今日出征 / 上限」按本工具确认的出征统计，每支舰队每次计一次。原生委任另计。待确认请求单列，仍占用原有预算。查看页面不会额外出征或维修。

### 万吨巨轮

打开 **挂机配置 → 世界 → 万吨巨轮**，在「今日参与」查看出征时段、舰队和用油。**游戏奖励**来自服务器，**已确认出征**来自本地账本，派出多队不保证获得多次奖励。整点外也能查看。刷新延迟时会保留本次连接当天最后一次有效的奖励数，并标注同步时间。

以下截图来自未登录游戏的 Android 14 模拟器。零值和「未同步」仅为界面示例。

| 联盟城战 | 万吨巨轮 |
| --- | --- |
| ![城战接续与检查时间](https://raw.githubusercontent.com/LiHongYi-1001/crazywaterworld-dense/multi-platform-2026-12-29/docs/releases/2026-12-29/war.png) | ![巨轮今日参与和用油](https://raw.githubusercontent.com/LiHongYi-1001/crazywaterworld-dense/multi-platform-2026-12-29/docs/releases/2026-12-29/treasure.png) |

## 家园与海商王修复

- **家园 → 合成工坊** 修复简易打捞网产出过滤漏斗后一直等待确认的问题。开启家园挂机后，程序会核对来源格、产物和棋盘变化。能核实的旧记录按原预留体力结算一次，无法核实的保留并暂停。请保留用量账本。
- **活动 → 海商王** 现在能识别独立的开期消息。后续活动总表缺少贸易字段时保留已知期次，收到关闭消息或到期后停止。走商、领奖和钻石预算继续使用原设置。

## r12 至 r19 变更对照

| 批次 | 日期 | 变化 |
| --- | --- | --- |
| r19 | 12 月 29 日 | 联盟城战显示运行状态、各队战况、出征上限、维修与用油。安卓同步 r16 至 r19。 |
| r18 | 12 月 29 日 | 万吨巨轮增加当天分时明细、奖励和待确认出征。兜底时段没有可参与的整点时给出提示。 |
| r17 | 12 月 29 日 | 修复游戏已开放海商王、控制台仍提示未开放的问题。 |
| r16 | 12 月 29 日 | 修复打捞网产出过滤漏斗后家园合成工坊停滞的问题。 |
| r15 | 12 月 28 日 | 联盟城战增加可选策略「刷功勋 · 本盟队数最少」。在已宣战的有效敌城中选本盟进攻舰队最少的目标，同数时优先近城。原策略保持不变。 |
| r14 | 12 月 28 日 | 双旦活动增加「破浪迎新」。每日特惠、美食盛宴、跨年狂欢沿用原开关，钻石团购仅展示状态。 |
| r13 | 12 月 27 日 | 开服冲榜按各榜开放时间分别检查。订单榜暂未开放时，继续检查其他榜单。 |
| r12 | 12 月 27 日 | 万吨巨轮支持按角色勾选北京时间整点，修复益世界 APP 账号领取广告奖励时被误拦截的问题。 |

## 升级前后

- [Windows 升级步骤](https://github.com/LiHongYi-1001/crazywaterworld-dense/blob/multi-platform-2026-12-29/docs/releases/2026-12-29/README-Desktop.md) · [Android 覆盖安装](https://github.com/LiHongYi-1001/crazywaterworld-dense/blob/multi-platform-2026-12-29/docs/releases/2026-12-29/README-Android.md)。先暂停并备份，再升级。Windows ZIP 内提到的安卓 r15 是打包时的进度，本期安卓请下载文件名带 `-r19.apk` 的附件。
- 开启「只在勾选的整点参与」后，若未选时间，巨轮会暂停参与。勾选按北京时间每天重复。关闭限制会保留原勾选记录。
- 圣诞派对采摘篮保留量为 0 时可用完库存。只想领奖，请关闭「自动合成棋子」和「使用采摘篮」。[待确认记录核对步骤](https://github.com/LiHongYi-1001/crazywaterworld-dense/blob/multi-platform-2026-12-29/docs/releases/2026-12-27/CHANGELOG-20261227.md)

## 验证范围

Windows 已在独立目录安装依赖并构建界面。Windows 源码包和签名 APK 内置程序各通过 49 组离线测试。Android 14 模拟器已验证 r15 覆盖升级至 r19、冷启动和原设置保留。本次未在实体手机上测试。

[开发日志](https://github.com/LiHongYi-1001/crazywaterworld-dense/blob/multi-platform-2026-12-29/docs/开发日志.md) · [文件差异](https://github.com/LiHongYi-1001/crazywaterworld-dense/releases/download/multi-platform-2026-12-29/file-changes-20261229.csv) · [电脑版许可](https://github.com/LiHongYi-1001/crazywaterworld-dense/blob/multi-platform-2026-12-29/docs/releases/2026-12-29/LICENSE-Desktop.txt)

请只使用自己的账号，避免在多台设备上同时托管同一角色。自动操作会改变游戏进度，可能带来账号风险。请勿公开账号备份、数据目录或运行日志。
