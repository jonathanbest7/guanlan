<div align="center">

<img src="resources/icon.png" alt="观澜" width="112" height="112">

# 观澜 Guanlan

**多路直播同屏的桌面客户端**：一个窗口挂多个虎牙直播间，画面、弹幕、声音各自独立。

[![CI](https://github.com/jonathanbest7/guanlan/actions/workflows/ci.yml/badge.svg)](https://github.com/jonathanbest7/guanlan/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/jonathanbest7/guanlan?label=release)](https://github.com/jonathanbest7/guanlan/releases)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

[下载安装](#下载安装) · [使用说明](#使用说明) · [从源码运行](#从源码运行) · [工作方式](#工作方式) · [路线图](#路线图)

</div>

## 简介

同时追几个直播间时，浏览器得开一堆标签页：声音混在一起、弹幕各管各的、窗口摆来摆去。观澜把这些收进一个窗口。

- 每个房间一格画面，弹幕叠在自己的画面上，声音按房间开关；
- 支持 macOS（Apple Silicon / Intel）和 Windows（x64）；
- 全程不需要登录虎牙。

名字取自《孟子·尽心上》的“观水有术，必观其澜”：直播是一条条“流”，观澜就是把它们放进一屏里一起看。

## 界面预览

![观澜的主界面：左侧是房间面板，右侧是 2×2 排列的四个直播间，弹幕叠在各自的画面上](docs/screenshot.png)

## 功能

- **多房间同屏**：添加任意虎牙直播间（地址、昵称或房间号都行），布局支持 1×1、1×2、2×2、2×3、3×3，房间多了会自动换到刚好装得下的布局，格子之间可以拖动交换位置。
- **常用直播间**：添加过的直播间自动记在左侧面板，之后点一下就能加回画面，不用再粘贴；把房间移出画面不影响常用列表，不想要的在常用列表里单独移除。
- **放大一个房间**：连按两次它的数字键（比如连按两次 `1`）或双击画面，它就铺满整个舞台，其余房间在底下继续播放；再操作一次或按 `Esc` 还原。
- **按房间的声音开关**：默认全部静音；每个格子单独开声音，多个房间可以同时出声，也可以一键全部开声；在设置里打开“单声源”则只让一个房间出声。总音量统一调节。
- **弹幕**：每个房间一条独立的弹幕连接，弹幕叠在自己的画面上；可开关，可调不透明度、速度、字号、行距。
- **清晰度切换**：格子右上角选择，和网页端的档位一致。
- **自动恢复**：断流、卡住、线路不通都会自动换线重连；主播未开播时每分钟自动重试。
- **挂着看**：窗口置顶、关闭到托盘（直播和声音继续）、窗口位置和工作区自动保存，下次启动原样恢复。

## 下载安装

到 [Releases](https://github.com/jonathanbest7/guanlan/releases) 下载对应系统的安装包：

| 系统 | 文件 | 说明 |
| --- | --- | --- |
| macOS（Apple Silicon） | `Guanlan-x.y.z-mac-arm64.dmg` | 拖进“应用程序”即可 |
| macOS（Intel） | `Guanlan-x.y.z-mac-x64.dmg` | 同上 |
| Windows x64 | `Guanlan-x.y.z-win-x64-setup.exe` | 安装版，可以选择安装目录 |
| Windows x64 | `Guanlan-x.y.z-win-x64-portable.exe` | 便携版，双击即用 |

安装包没有代码签名，系统第一次会拦一下：

- **macOS**：提示“无法打开”时，到“系统设置 → 隐私与安全性”里点“仍要打开”；或者在终端执行 `xattr -dr com.apple.quarantine /Applications/Guanlan.app` 后再打开。
- **Windows**：SmartScreen 提示时点“更多信息 → 仍要运行”。

## 使用说明

1. 把虎牙直播间的地址（或房间号、主播昵称）粘贴到左上角，回车。
2. 继续添加，房间会自动排进宫格。
3. 在格子右上角选清晰度，按数字键打开对应房间的声音。

### 快捷键

| 按键 | 作用 |
| --- | --- |
| `1` – `9` | 切换对应房间的声音 |
| 连按两次 `1` – `9` | 放大 / 还原对应房间 |
| 双击画面 | 放大 / 还原该房间 |
| `Esc` | 还原放大 |
| `M` | 全部静音 |
| `D` | 弹幕开关 |
| `P` | 窗口置顶 |
| `S` | 收起 / 展开房间面板 |

### 设置

点工具栏的齿轮打开设置面板：

- **弹幕**：不透明度、速度、字号、行距；
- **单声源**：打开一个房间的声音时自动关掉其它房间；
- **关闭到托盘**：点关闭只是隐藏窗口，直播和声音继续，从托盘（macOS 为菜单栏）找回。

## 从源码运行

需要 Node.js 24 或更新版本。

```bash
npm install
npm run dev        # 开发模式，带热更新
```

如果 `npm install` 之后 `node_modules/electron/dist` 不存在（Electron 的二进制没有下载下来），执行一次：

```bash
node node_modules/electron/install.js
```

下载走 GitHub，需要代理时带上 `NODE_USE_ENV_PROXY=1`，让 Node 的下载读取 `HTTPS_PROXY` 环境变量。

### 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 开发模式，带热更新 |
| `npm run build` | 构建到 `out/` |
| `npm run preview` | 预览构建结果 |
| `npm run check` | 类型检查 + ESLint + 单元测试 |
| `npm test` | 仅单元测试 |
| `npm run probe:huya -- <房间号> [秒数]` | 连一次虎牙弹幕并打印前几条，排查网络环境用 |
| `npm run icons` | 重新生成应用图标与托盘图标 |
| `npm run dist` | 打包当前系统的安装包到 `release/` |
| `npm run dist:mac` / `npm run dist:win` | 只打包 macOS / Windows |

### 打包与发布

- `npm run dist` 在 macOS 上产出 Apple Silicon 和 Intel 两个 dmg，在 Windows 上产出安装版和便携版两个 exe。
- Windows 的安装包请在 Windows 上构建：在 macOS 上跨平台打包时，NSIS 工具是 x86 程序，Apple Silicon 的机器要装 Rosetta 才能运行。
- 每次推送和 Pull Request 会由 [CI](.github/workflows/ci.yml) 跑一遍类型检查、lint、单元测试和构建。
- 推送 `v` 开头的标签（如 `v0.1.0`）会触发 [Release 工作流](.github/workflows/release.yml)，在 macOS 和 Windows 上各构建一遍并发布到 Releases；也可以在 Actions 页面手动触发，这时只产出构建文件、不发版。

### 目录结构

```
src/
  main/                 主进程（ESM）
    huya/               虎牙接口：JCE 编解码、WUP、弹幕信令、房间接口
    platform/           窗口、托盘、会话请求头、JSON 持久化、IPC
    services/           把上面两块装配起来
  preload/              contextBridge，只暴露 invoke / subscribe 两个方法（CJS）
  renderer/src/         界面（React + zustand + Tailwind）
    lib/feed.ts         拉流调度：换线、退避、看门狗
    lib/stream-port.ts  mpegts.js（FLV）与 hls.js（HLS）的接入
    lib/barrage.ts      弹幕渲染
    state/deck.ts       状态仓库
  shared/contract.ts    主进程与渲染进程之间的通道定义
tests/                  单元测试（node:test）
scripts/                图标生成、虎牙弹幕探测
.github/workflows/      CI 与发布
```

## 工作方式

**房间信息与线路**：主进程请求 `mp.huya.com` 的房间接口，拿到昵称、人气、清晰度档位和各条 FLV / HLS 线路。接口给的地址是面向移动端的签名，节点只推几秒就结束；应用不直接用它，而是取地址里的签名材料，照 streamlink 虎牙插件的做法在本地重算签名（匿名 uid、`ctype=huya_live`），每次建连前现签一个新地址，不需要再问接口，也不需要登录。

**视频**：优先用 FLV（mpegts.js，延迟约三秒），线路按网页端的优先级排列。建连前先由主进程对线路发一个 HEAD 请求探测有没有当前清晰度（有的线路没有原画，而且不马上回 404，要拖十秒），没有就跳过；稳定播放满三十秒的线路成为首选，之后重连直接用它、不再探测。建连后立刻报错的不等待直接换线，播放中途断开的按十秒起步指数退避。

**节点的区别对待**：同一个 IP 对同一个房间反复建连几十次之后，节点会把它降级成只给开头几秒、甚至直接 403，换一个 IP 就恢复正常，一般持续几分钟到几十分钟。应用遇到“播了几秒就被结束”会把 FLV 停用一分钟（其间用 HLS 顶替或退避），过了再试，不在各条 FLV 之间来回硬试；画面走走停停、半分钟里实际只走了不到一半的也会换线重连。

**弹幕**：主进程通过 `wss://wsapi.huya.com` 建立信令连接，加入 `live:<主播uid>` 和 `chat:<主播uid>` 两个组（缺 `chat:` 收不到弹幕），每分钟发一次心跳。同一个主播只建一条连接。

**安全**：渲染进程开启了沙箱和上下文隔离，只能通过 preload 暴露的类型化通道访问主进程；页面带内容安全策略。

**HLS 兜底**：只有 AL、HS 两条线路的播放列表取得到（TX 直接拒绝），而且形状很不稳定：有时三片三秒，有时只有一片，有时每片前面都带不连续标记。播放列表和分片都由主进程用 Node 的 fetch 代拉，每次拉取前重新签名；少于两片的线路窗口太短，直接跳过。节点还按 IP 限制播放列表的请求频率，全应用的播放列表请求排成一条队列、九秒一次，被拒了不在加载器里重试，交给调度器退避。

## 已知限制

- 虎牙的节点按 IP 限制新连接的频率，连续快速添加很多房间可能触发 403，应用会把建连间隔拉开并自动退避重试。
- HLS 只能尽力而为：窗口只有几秒到九秒，播放列表形状不稳定，又被节点限流（时松时紧，连续成功十来次后会被拒，拒绝期间继续请求会一直拒）。所以 FLV 可用时永远走 FLV，HLS 只在 FLV 被停用或线路都不可用时顶一阵，能出画面但撑不长。
- 登录也帮不上忙：实测用登录账号签名能免掉 403，但免不掉“只给开头几秒”，所以应用不做登录。
- 签名方式和线路行为是 2026 年 12 月实测的结果，虎牙调整后需要跟着更新 `src/main/huya/signing.ts` 和 `src/main/huya/rooms.ts`。
- 弹幕里的表情按文字原样显示。
- 只在 macOS（Apple Silicon）上做过完整测试；Windows 的适配和自动打包已经完成，但还没有在 Windows 实机上验证过，遇到问题欢迎提 Issue。

## 路线图

- [x] 常用直播间
- [x] 放大单个房间
- [x] 多个房间同时出声、全部开声
- [x] Windows 适配（安装版与便携版）
- [ ] 在 Windows 实机上完整验证
- [ ] **弹幕同屏数量可调**：现在同屏上限固定为 80 条，计划在设置里加一项“同屏弹幕上限”，超出上限的弹幕直接丢弃。
- [ ] **显示粉丝牌（灯牌）**：弹幕推送里自带发送者的牌名和等级（数据已核实），计划在昵称前显示“牌名 + 等级”，带开关。
- [ ] **礼物播报**：礼物推送里有送礼人、礼物名和数量，计划做成一条独立的提示，带开关。
- [ ] **礼物图标与特效**：推送里不带资源地址，需要另找礼物资源表，还在调研；全屏特效不适合多宫格，考虑只做图标。

佩戴灯牌、赠送礼物需要登录账号，不在计划内。

## 常见问题

**需要登录虎牙吗？**
不需要，全程匿名访问。

**刚添加的房间提示 403，或者只有开头几秒？**
虎牙的节点按 IP 限制新连接的频率，短时间反复连接同一个房间会被降级。等几分钟到几十分钟再试，应用自己也会退避重试。

**画面延迟多大？**
FLV 线路约三秒，和网页端一致。

## 数据位置

工作区和窗口状态保存在系统用户数据目录（macOS 为 `~/Library/Application Support/Guanlan/`，Windows 为 `%APPDATA%\Guanlan\`）下的 `workspace.json` 与 `window-state.json`。启动时加 `--user-data-dir=<目录>` 可以改用别的目录。

## 免责声明

- 观澜是非官方的第三方开源工具，与虎牙官方无关，本身不提供任何直播内容，播放的是虎牙网页端公开可访问的直播流。
- 直播内容的版权归原作者、主播和平台所有，使用时请遵守虎牙的用户协议。
- 项目按“现状”提供，虎牙调整接口或节点策略后部分功能可能失效。

## 许可证

[MIT](./LICENSE) © 2026 bj777
