# macOS 适配记录

## 从源码启动

使用 Node.js 20.11 或更高版本。在 Mac 版微信中进入一次《疯狂水世界》，等待游戏加载协议和配置资源。进入项目目录，安装本机依赖并构建界面。

```sh
npm ci
npm run build:ui
sh ./start-console.command
```

[启动入口](../start-console.command) 会切换到项目目录，优先使用包内的 `runtime/bin/node`，源码环境使用系统已安装的 `node`。源文件带有执行权限时可从 Finder 双击。默认打开 [本机控制台](http://127.0.0.1:17323/)，已有的 `CW_PORT` 和 `CW_NO_BROWSER` 设置可继续使用。

源码首次启动时，若缺少运行依赖或界面产物，会使用本机 npm 安装依赖并构建界面。已有完整依赖和界面产物时可直接启动。

进入控制台后可从「账号」页导入自己的游戏账号备份。账号、设置和运行记录默认写入项目下的 `data/`，迁移时按私有数据处理。macOS 的扫码和电脑抓包需单独适配及验收。

## 微信资源定位

[资源目录查找](../src/wechat-resource-paths.mjs) 会在以下两个位置枚举 Mac 版微信的用户缓存目录。

```text
~/Library/Containers/com.tencent.xinWeChat/Data/Documents/app_data/radium/users/
~/Library/Containers/com.tencent.WeChat/Data/Documents/app_data/radium/users/
```

| 资源 | 定位方式 |
| --- | --- |
| 协议 | 已指定的 `CW_PROTO_BUNDLE` 优先。自动定位时依次检查微信缓存、控制台根目录和 `protocol/` 内的 `_src_chunks_.wxapkg`，以及项目内的 `work/extracted/_src_chunks_/src/chunks/game.js`。 [协议读取](../src/protocol-source.mjs) |
| 配置 | 已指定且文件存在的 `CW_CONFIG_PACK` 优先，其次查找已同步的成套资源，再从微信 `gamecaches/config_cn` 缓存与 `work/cdn` 的本地配置中择新。 [配置读取](../src/config.mjs) |
| 素材 | 查找含 `cacheList.json` 的微信 `gamecaches` 目录，可通过 `npm run sync-art` 建立本地素材索引。 [素材同步](../tools/sync-art.mjs) |

启动提示缺少协议时，先确认游戏已载入资源。出现缓存访问权限提示时，可指定自己可读的协议资源，`CW_PROTO_BUNDLE` 支持 `_src_chunks_.wxapkg` 或解包后的 `src/chunks/game.js`。配置缓存缺失时可用 `CW_CONFIG_PACK` 指定已有的 `config_cn` 包。

## 验证记录

- Windows 本机通过了启动脚本语法检查。离线测试模拟了两个 Mac 微信容器，验证了最新版协议、配置和素材路径的定位，以及显式指定协议包的优先级。 [离线测试](../tools/selftest-wxapkg.mjs)
- 分发验证覆盖 arm64 和 x64 压缩包完整性、Node.js 二进制架构及启动入口的执行权限。解包后的控制台在 Windows 主机上通过了启动和页面读取检查。
- macOS 真机待验收，范围包括终端启动、浏览器打开、实际微信缓存读取和个人账号备份导入。

## 按需构建分发包

[构建入口](../tools/package-macos.py) 需要 Node.js、npm 和 Python 3.11 或更高版本。Apple 芯片选择 `arm64`，Intel 芯片选择 `x64`。需要分发时按目标架构执行命令，产物位于 `work/macos/`。

```sh
python3 tools/package-macos.py arm64
python3 tools/package-macos.py x64
```

构建时按脚本中记录的 SHA-256 校验官方 Node.js 运行时。压缩包包含代码、使用说明、运行依赖和 Node.js，用户数据在运行时写入 `data/`。
