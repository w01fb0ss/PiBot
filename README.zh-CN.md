# Pi Bot

**告诉 Pi 你要什么，一群 AI Bot 就在你自己的电脑上分工做完；有风险的步骤都等你点头，人在外面也能用手机批准。**
开源、本地优先，支持 macOS、Windows、Linux，另有安卓 App。agent 内核是 [pi](https://github.com/earendil-works/pi)。

- **默认安全**：命令在沙箱里跑，每次工具调用都经过同一个策略引擎，每处改动都列出来给你审查；macOS 上能从自动检查点回滚。
- **随时随地批准**：安卓 App 和电脑之间端到端加密连接。在手机上点一下批准，Bot 做完把结果发回来。
- **带上你的编程 agent**：Claude Code、Codex、Cursor、OpenCode、Antigravity 作为 Bot 加入，能私聊也能进群，同样经过审批。
- **数据是你的**：Apache-2.0 开源，没有遥测，可以用 Ollama 本地模型或自己的 API Key。

<p align="center">
  <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-blue"></a>
  <a href="https://github.com/w01fb0ss/PiBot/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/w01fb0ss/PiBot?include_prereleases"></a>
  <img alt="Platforms" src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux%20%7C%20Android-lightgrey">
  <a href="https://pibot.space"><img alt="Website" src="https://img.shields.io/badge/website-pibot.space-8b5cf6"></a>
  <a href="https://pibot.space/cn/guides/"><img alt="文档" src="https://img.shields.io/badge/docs-pibot.space%2Fcn%2Fguides-0ea5e9"></a>
</p>

<p align="center">
  <a href="docs/assets/pibot-intro-60s.mp4"><img src="docs/assets/pibot-intro-15s.gif" width="800" alt="15 秒看 Pi Bot（点开看 60 秒有声完整版）"></a>
</p>

<p align="center">▶ <a href="docs/assets/pibot-intro-60s.mp4">看 60 秒视频</a> · <a href="https://pibot.space">下载</a> · <a href="docs/guide/README.md">使用指南</a> · <a href="https://pibot.space/cn/guides/">在线文档</a></p>

[English](README.md) · [中文](README.zh-CN.md) · [日本語](README.ja.md) · [Türkçe](README.tr.md)

Pi Bot 是一个桌面应用：一群有名字的 Bot 在你自己的电脑上干活。你可以和某个 Bot 私聊，也可以把几个 Bot
拉进群聊；给它们一个工作文件夹，它们会做计划、跑命令、改文件、互相交接，有风险的步骤都等你批准。
「大脑」也运行在你的电脑上：聊天、文件、记忆和密钥都留在本机，只有你选的模型服务商会看到你发出的提示。

官网与下载：<https://pibot.space> · 使用指南：[docs/guide](docs/guide/README.md) · 在线文档：<https://pibot.space/cn/guides/>

## 赞助商

<a href="https://modelgo.ai/?utm_source=pibot&amp;utm_medium=sponsorship&amp;utm_content=readme&amp;campaign_id=pibot&amp;ad_group_id=readme" target="_blank" rel="noopener noreferrer">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/sponsors/modelgo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/sponsors/modelgo-light.svg" />
    <img src="docs/assets/sponsors/modelgo-light.svg" alt="ModelGo" height="36" />
  </picture>
</a>

一个 API key，调用全球大模型

## 最近更新

**v0.2.1**
- **界面语言包**：除了中文和 English，可以在「设置 › 通用 › 语言包」导出英文原文、翻译后导入，手机也跟着显示；也可以直接让 Pi 切换、导入、删除或制作语言包。审批、权限和密钥相关的文字始终保留英文。
- **优先用你自己的浏览器**：说用 Chrome、Edge 或 Firefox 时，Bot 先通过 Pi Bot 插件在你的浏览器里操作，带着你的登录，能输入、按快捷键、上传文件、等网页请求完成、点网站自己画的按钮；插件做不了的才改用操作电脑，而且在弹卡片之前就判断好。
- **模型**：OpenRouter 一键连接，不用复制 Key（免费账户从免费模型开始）；话题和群任务的模型旁边就能设思考强度；DeepSeek Harness 可以作为外部 Agent 加成 Bot（预览），命令照样走 Pi Bot 的审批。
- **文件更安全、运行更顺**：Bot 删除的文件默认进系统回收站，随时能找回；例行任务能沿用你允许过的访问令牌；整理长对话时显示正在整理第几段；群计划每个完成的步骤列出交付的文件。
- **更多**：三个平台（含 Windows）都能直接读旧版 Office（`.doc`/`.xls`/`.ppt`/`.rtf`）；Windows 更新时显示「正在更新 Pi Bot…」；比 Bot 先到的短信验证码不再漏掉；官网 Mac 安装包经 Apple 公证；社区修复了 Windows 路径、OpenCode、定时日期和文件夹监视的问题。

**v0.2.0**
- **通讯软件接入**：在「设置 › 远程访问 › 通讯软件」接入 Telegram、飞书、企业微信、钉钉、Slack 和 Discord，直接从你电脑向外连接（不经 Pi Bot 服务器），在聊天里找 Bot、用 `/` 切换、点审批卡、收发图片和文件。
- **手机处理全部审批与 iOS 版**：操作电脑授权、登录选账号、代发草稿、例行任务确认全都能在手机上点；iPhone 版已在 [TestFlight](https://testflight.apple.com/join/uUHRmfsu) 公开测试。
- **例行任务少打扰**：审批默认「以后这个任务都允许」，任务卡白话列出能做什么、随时逐条撤回；每个任务可单独开「自动批准」、只允许操作某个应用（如日历）；第一次运行即试运行，单步卡住事后可「允许并补跑这一步」。
- **编程 Agent、Pi 建 Bot 与本机记忆**：Codex 每条命令走 Pi Bot 审批卡（支持隔离外运行一次与工作收据用量）；一句话或发图/视频让 Pi 建好 Bot、内置生图；本机记忆新增关系图、白话审批卡与参考层溢出；操作电脑时灵动岛可随时暂停/停止并支持 `Esc` 急停；群聊统筹自己推进并把成品发回群里。
- **更多**：内置只读抖音连接、macOS/Linux 支持旧版 Office（`.doc`/`.xls`/`.ppt`）、可选 You.com 联网搜索、macOS 正式公证签名，以及 Windows 和 Linux（Ubuntu 24.04）多项修复。

**v0.1.3**
- 外部 Agent（Claude Code、Codex、Antigravity、Cursor）能用和普通 Bot 一样的 Pi Bot 工具，权限和审计一样。
- 审批卡片先写为什么要问，新增「这一轮都允许」；Pi 派活时可以让这个任务里的操作自动批准。
- 群计划可以走「文案 → 出图 → 视频」：图片按要求的比例，视频参数按模型自动调整，几段合成一条成片，失败的视频一键重试。
- 手机和执行端显示直连还是中继、原因和延迟，睡眠唤醒后自动恢复；iOS 版完成适配，可以[自己编译](apps/mobile/docs/ios-build.zh-CN.md)。

**v0.1.2**
- 灵动岛可以拖到屏幕任意位置并记住位置，在设置里调透明度。
- 桌面和安卓都放开了 6 人建群上限。
- 参数格式更复杂的第三方 MCP 工具（比如邮箱）能正常用了；群计划的恢复和执行回执更稳。

**v0.1.1**
- 本机 Magpie 网关支持图片和视频模型；联网搜索新增 Keenable。
- 技能导入上限放宽、技能可一键给「所有 Bot」，修复 Windows 上灵动岛和浏览器扩展的问题。

**v0.1.0**，第一个公开 Beta：导入 ChatGPT、Claude、Gemini 的导出记录，或 Claude Code、Codex、Cursor、OpenCode、Antigravity
的会话；Pi 把任务派给 Bot 和群；灵动岛和 Pi Bot 浏览器扩展；生图、生视频和媒体工作台。

[全部版本](https://github.com/w01fb0ss/PiBot/releases) · [官网更新说明](https://pibot.space/cn/releases/)

## 能做什么

- **Bot 与角色**：给 Bot 起名字、选角色（开发、研究、写作、翻译……），各自的模型、技能、权限和记忆。
- **私聊和群聊**：群里有统筹 Bot 做计划、把步骤交给成员、汇总结果；计划经你确认后才执行。
- **工作文件夹与改动**：Bot 在你选的文件夹里工作，每处改动都列出来、可以审查；macOS 上还能从自动检查点恢复。
- **审批与权限**：每次工具调用都经过同一个策略引擎；命令在沙箱里运行
  （[`@anthropic-ai/sandbox-runtime`](https://github.com/anthropics/sandbox-runtime)），审批、命令和对外发送都写进审计日志。
- **例行任务与待办**：定时、文件夹触发、连接事件触发的任务。
- **连接**：应用、MCP 服务、技能和知识库。
- **模型**：Ollama 本地模型、OpenRouter、自带 API Key，以及支持的订阅登录。
- **更多设备（可选）**：Android 手机 App、装在其他电脑或服务器上的执行端、可以自建的中继，以及通过 ACP 在编辑器里使用。

Pi Bot 支持 macOS 13 Ventura 及以上、Windows 10 / 11 和 64 位 Linux。没有遥测，Pi Bot 自己的服务器收不到你的聊天和文件。除了你选的模型服务商，只在检查更新、Bot 访问网站和搜索、以及你打开的功能（手机、执行端、连接）时联网，打开前会说明。
每一项对外连接见 [docs/privacy](docs/privacy/zh/outbound-connections.md)。

## 安装

从 <https://pibot.space> 下载桌面版，然后看[安装与第一次使用](docs/guide/zh/01-getting-started.md)。

- **macOS**：从 0.2.1 起，官网的 DMG 安装包使用 Apple Developer ID 正式签名并经过 Apple 公证。已安装的 0.2.0 照常在应用内更新，数据都在。第一次以公证版运行时（用新 DMG 覆盖旧版，或之后某次应用内更新切换过来），如果系统询问是否允许访问钥匙串，请选「始终允许」，并在「设置 › 操作电脑」重新打开辅助功能和屏幕录制；如果系统设置里 Pi Bot 已经是打开的、Pi Bot 里却仍显示未开启，请在那个列表里选中 Pi Bot 点「−」移除，再点「+」加回来。
- **Windows**：暂未购买 Windows 代码签名证书，出现 SmartScreen 时点「更多信息 › 仍要运行」。Windows 和 Linux（AppImage）可以在应用里直接更新。

安卓版也在官网下载。iOS 版正在 TestFlight 公开测试：先在 iPhone 上安装 TestFlight，再打开 https://testflight.apple.com/join/uUHRmfsu ；有 Mac 和 Xcode 也可以[自己编译](apps/mobile/docs/ios-build.zh-CN.md)。

所有安装包都由 GitHub Actions 从本仓库构建，附 `SHA256SUMS` 可以校验。

## 从源码构建

需要 [`.nvmrc`](.nvmrc) 里的 Node 版本和 pnpm 12。

```sh
git clone https://github.com/w01fb0ss/PiBot.git
cd PiBot
nvm use
pnpm install
pnpm dev        # 开发模式启动桌面应用
```

设置 `PIBOT_DATA_DIR` 可以让开发数据和已安装的 Pi Bot 分开。其他命令：

| 命令 | 用途 |
|---|---|
| `pnpm check` | 冻结安装、类型检查、lint、策略矩阵和测试 |
| `pnpm check:changed [base]` | 同样的检查，只查改动的部分 |
| `pnpm verify` | `check`、构建、界面启动检查和端到端验收 |
| `pnpm build` | electron-vite 构建（不打安装包） |

## 仓库结构

| 路径 | 内容 |
|---|---|
| `apps/desktop` | Electron 应用（主进程、界面、打包） |
| `apps/mobile` | Android App（React Native + Expo） |
| `apps/relay` | 手机和执行端连接用的中继（Cloudflare Worker） |
| `apps/runner`、`apps/cli` | 无界面执行端和命令行入口 |
| `apps/plugins` | 内置插件（MCP 和 / 或技能） |
| `packages/teams/builtin` | 随应用打包、离线可用的角色和群；完整角色库在 [pibot-roles](https://github.com/w01fb0ss/pibot-roles) |
| `packages/*` | 大脑和各项能力，分五层，见 [AGENTS.md](AGENTS.md) |
| `docs/guide`、`docs/privacy` | 使用指南和对外连接说明 |
| `tests`、`tools` | 端到端验收、假模型和开发工具 |

agent 内核是 [pi](https://github.com/earendil-works/pi)，作为锁定版本的 npm 依赖，只在 `packages/agent`
里使用。大脑不依赖 Electron，同一份代码也能无界面运行。

## 交流群

欢迎加入 Pi Bot 的 Telegram 群：提问、分享你的 Bot 在做什么，第一时间看到新版本。[t.me/+zzEe3q-8QflkOTJl](https://t.me/+zzEe3q-8QflkOTJl)

## 社区致谢

感谢 [LINUX DO](https://linux.do/) 社区对开源项目的支持，为大家提供了交流和分享的平台。

## 参与贡献

欢迎提 Issue 和 PR。请先读 [CONTRIBUTING.md](CONTRIBUTING.md) 和 [AGENTS.md](AGENTS.md) 里的规则；
安全问题请按 [SECURITY.md](SECURITY.md) 私下报告，不要发公开 Issue。

## Star 趋势

<a href="https://www.star-history.com/#w01fb0ss/PiBot&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=w01fb0ss/PiBot&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=w01fb0ss/PiBot&type=Date" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=w01fb0ss/PiBot&type=Date" />
  </picture>
</a>

## 许可

[Apache License 2.0](LICENSE)。署名见 [NOTICE](NOTICE) 和 [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES)。
