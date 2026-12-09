# Pi Bot 鸿蒙版手机端（HarmonyOS NEXT）

原生 ArkTS / ArkUI 客户端，通过 `@pibot/mobile-core` 中的 `harmony-link-engine.ts` 复用 `@pibot/link`（Noise IKpsk2 端到端加密、中继 + WebRTC 直连）与 `@pibot/protocol`，面向 HarmonyOS NEXT（API 12+ / Stage 模型）。

## 架构概览

- **TS 链路层**（`packages/mobile-core/src/link`）：
  - `harmony-link-engine.ts`：配对握手、加密会话、中继重连与 WebRTC 直连升级，打包为 ArkTS 可导入的 ESM（`entry/src/main/ets/core/pibot_link_bundle.js`）。
  - `lenient.ts`：与 `apps/mobile` 相同的读取规则——电脑端新增字段会被剔除，已知字段仍按 schema 校验；手机发出的请求保持严格校验。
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

1. 在仓库根目录生成 ArkTS 使用的 JS 产物（链路层、共享文案、图标路径）：
   ```sh
   pnpm --filter @pibot/harmony bundle:core
   ```
   产物输出至 `apps/harmony/entry/src/main/ets/core/pibot_*_bundle.js`（已在 `.gitignore` 中忽略）。
2. 使用 **DevEco Studio 5.0+** 打开 `apps/harmony/` 目录，配置签名后构建 HAP/APP：
   ```sh
   cd apps/harmony
   hvigorw assembleHap
   ```
3. 如需启用远程推送，在 AppGallery Connect 开通 Push Kit，并在 Relay 侧配置 `HARMONY_PUSH_PROJECT_ID` 和 `HARMONY_PUSH_ACCESS_TOKEN`。
