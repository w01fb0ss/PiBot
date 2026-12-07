# Pi Bot 鸿蒙版手机端（HarmonyOS NEXT）

采用 **方案 A（原生 ArkTS / ArkUI 壳层 + 复用 TS 核心层 `@pibot/mobile-core`）** 构建，面向 HarmonyOS NEXT（API 12+ / Stage 模型）。

## 架构概览

- **共享纯 TS 核心层**（`packages/mobile-core`）：
  - 定义 10 个平台无关的 Native Ports（`SecureStorePort`、`SqlitePort`、`CryptoPort`、`BiometricPort`、`WebSocketPort`、`MdnsPort`、`WebRtcDataPort`、`MediaPort`、`FilePort`、`SmsPort`、`PushPort`）。
  - 封装配对与 6 位安全码校验、最多 16 台电脑管理、局域网/中继重连退避、离线消息队列、危险审批生物识别门禁、隐私通知过滤与 `MobileCoreBridge`（JSVM-API 入口）。
- **鸿蒙原生壳层**（`apps/harmony`）：
  - `entry/src/main/ets/adapters/`：逐一对接 HarmonyOS NEXT 原生 Kit：
    - `AssetSecureStoreAdapter.ets` → `@kit.AssetStoreKit`（HUKS 硬件加密凭据存储）
    - `ArkDataSqliteAdapter.ets` → `@kit.ArkData`（`relationalStore` SQLite 存储）
    - `CryptoAdapter.ets` → `@kit.CryptoArchitectureKit`
    - `UserAuthAdapter.ets` → `@kit.UserAuthenticationKit`（人脸/指纹/锁屏密码解锁危险审批）
    - `NetworkAdapter.ets` → `@kit.NetworkKit`（`webSocket` 中继连接 + `mdns` 局域网发现）
    - `ScanAdapter.ets` → `@kit.ScanKit`（系统级扫码配对）
    - `PushLiveViewAdapter.ets` → `@kit.PushKit`（`HarmonyPushToken[...]`）+ `@kit.NotificationKit` + `@kit.LiveViewKit`（实况窗）
    - `MediaFileShareAdapter.ets` → `@kit.MediaLibraryKit`（`PhotoViewPicker`）+ `@kit.CoreFileKit`（`DocumentViewPicker`）
    - `SmsUnsupportedAdapter.ets` → 遵循 PiBot 硬约束 #4，明确返回 `unsupported_on_harmony`
  - `entry/src/main/ets/pages/`：完整 5 大 Tab（对话、待办、任务、审批、设备）+ 会话页、审批详情页、扫码配对页、手机数据权限页、离线回复说明页与 Share Kit 分享接收页。
- **中继推送扩展**（`apps/relay`、`packages/link`、`packages/remote-contract`）：
  - 兼容 `HarmonyPushToken[...]` 格式；在 Relay 环境变量配置 `HARMONY_PUSH_PROJECT_ID` 与 `HARMONY_PUSH_ACCESS_TOKEN` 后，通过 Huawei Push Kit REST v3 发送隐私安全通知或唤醒信号。

## 构建步骤

1. 在仓库根目录打包共享核心层供 JSVM 加载：
   ```sh
   pnpm --filter @pibot/harmony bundle:core
   ```
   产物输出至 `apps/harmony/entry/src/main/resources/rawfile/pibot-mobile-core.js`。
2. 使用 **DevEco Studio 5.0+** 打开 `apps/harmony/` 目录，配置签名后构建 HAP/APP：
   ```sh
   cd apps/harmony
   hvigorw assembleHap
   ```
3. 如需启用远程推送，在 AppGallery Connect 开通 Push Kit，并在 Relay 侧配置 `HARMONY_PUSH_PROJECT_ID` 和 `HARMONY_PUSH_ACCESS_TOKEN`。
