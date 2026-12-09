# 编译 iOS 版

[English](ios-build.md)

iOS 版和安卓版是同一个 Expo / React Native 工程（`apps/mobile`）。目前没有安装包：上 TestFlight 和
App Store 需要付费的 Apple 开发者账号，还在审核中。在这之前，可以自己编译，用免费 Apple ID 装到自己的
iPhone 上。

Xcode 工程（`apps/mobile/ios/`）由 `expo prebuild` 根据 `app.config.ts` 生成，不提交到仓库，和
`apps/mobile/android/` 一样。要改配置请改 `app.config.ts` 再重新生成，不要直接改 Xcode 工程（本机签名设置除外）。

## 需要准备

- 一台 Mac，从 App Store 安装 Xcode（打开一次，同意许可，装好 iOS 平台组件）。
- 命令行工具：`xcode-select --install`，再运行 `sudo xcode-select -s /Applications/Xcode.app`。
- CocoaPods：`brew install cocoapods`（`pod --version` 能输出版本号即可）。
- Node 用仓库 `.nvmrc` 的版本，pnpm 12；在仓库根目录运行 `pnpm install`。
- iPhone 或 iPad，系统 iOS / iPadOS 16.4 或更高。

## 1. 生成 Xcode 工程

```sh
cd apps/mobile
EXPO_NO_TELEMETRY=1 npx expo prebuild --platform ios --clean
```

会生成 `ios/` 并自动运行 `pod install`。构建开关都是环境变量，默认值适合免费 Apple ID：

| 变量 | 默认 | 作用 |
|---|---|---|
| `PIBOT_IOS_PUSH=1` | 关 | 加上推送权限，App 在后台也能收到通知。需要付费账号和 APNs 密钥。关闭时设备页会说明后台推送需要付费账号。 |
| `PIBOT_IOS_SHARE_EXTENSION=1` | 关 | 加上分享扩展，系统分享面板里出现「Pi Bot」。需要 App Group，也就是付费账号。 |
| `EXPO_PUBLIC_IOS_APP_GROUP` | `group.space.pibot.app` | App 和分享扩展共用的 App Group。 |

改了变量后要重新运行 `expo prebuild --clean`。

## 2. 在模拟器上运行

```sh
cd apps/mobile
npx expo run:ios
```

也可以在 Xcode 里打开 `ios/PiBot.xcworkspace` 点运行。模拟器没有相机，配对时改用粘贴：在电脑上打开
「设置 › 设备 › 添加设备 › 手机（扫码）」，复制配对码。模拟器收不到推送；把图片拖进模拟器的「照片」可以测试和电脑共享照片。

## 3. 用免费 Apple ID 装到 iPhone

1. Xcode › Settings › Accounts 登录你的 Apple ID，会出现 **Personal Team**。
2. 打开 `apps/mobile/ios/PiBot.xcworkspace`，选中 **PiBot** target › Signing & Capabilities：
   - 勾选 **Automatically manage signing**，Team 选 Personal Team；
   - 如果提示 Bundle Identifier 已被占用，在本机工程里改成你自己的，例如 `space.pibot.app.yourname`
     （不要改 `app.config.ts`）；
   - 如果看到 Push Notifications 或 App Groups，说明上面的开关开着，关掉后重新 prebuild。
3. 用数据线把 iPhone 连到 Mac，并信任这台电脑。
4. iPhone 上打开「设置 › 隐私与安全性 › **开发者模式**」，按提示重启并确认。
5. 在 Xcode 顶部选这台 iPhone，点运行（⌘R）。第一次装完打不开时，到「设置 › 通用 › VPN 与设备管理」
   信任你的开发者 App。

想要更接近正式版的包（JavaScript 打进 App，不需要 Metro）：Product › Scheme › Edit Scheme › Run ›
Build Configuration 改成 **Release**，再运行一次。

### 免费 Apple ID 的限制

- 签名 **7 天**后过期。App 打不开时，连上数据线用 Xcode 再运行一次即可，聊天和配对都保留。
- 这样签名的 App 同时最多装 3 个。
- 没有后台推送；App 在前台或刚切到后台时的提醒照常。
- 没有「分享到 Pi Bot」（需要分享扩展）。
- iOS 不允许读短信验证码；Bot 需要验证码时会请你手动输入。

## 4. 有付费开发者账号时

1. 设置 `PIBOT_IOS_PUSH=1`，把 APNs 密钥上传到你的 Expo 项目。
2. 在开发者后台创建与 `EXPO_PUBLIC_IOS_APP_GROUP` 一致的 App Group，给 App 和分享扩展都勾上，并设置
   `PIBOT_IOS_SHARE_EXTENSION=1`。
3. 重新运行 `expo prebuild --platform ios --clean`，所有 target 都用付费 Team 签名。

## 常见问题

| 问题 | 处理 |
|---|---|
| `pod install` 失败 | 运行 `pod repo update`，再用 `--clean` 重新 prebuild；确认 `xcode-select -p` 指向 Xcode，而不只是命令行工具。 |
| 提示「未受信任的开发者」 | 「设置 › 通用 › VPN 与设备管理」里信任你的 Apple ID。 |
| 提示需要开发者模式 | 「设置 › 隐私与安全性 › 开发者模式」打开后重启。 |
| Bundle Identifier 不可用 | 只在本机 Xcode 工程的 Signing & Capabilities 里改。 |
| 打开后是关于 Metro 的红色报错页 | Debug 包需要 Metro：在 `apps/mobile` 运行 `npx expo start`，或把 Scheme 改成 Release。 |
| 手机找不到电脑 | 在「设置 › 隐私与安全性 › 本地网络」里允许 Pi Bot，并确认电脑上「设置 › 设备」的「允许已配对设备连接」已打开。 |
