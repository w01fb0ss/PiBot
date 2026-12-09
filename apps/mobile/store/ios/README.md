# App Store materials (iPhone and iPad)

The App Store Connect listing for the Pi Bot phone app, kept next to the code so wording and
privacy answers change together with the app. Nothing here is uploaded automatically.

## Layout

The layout follows fastlane `deliver` so the files can be uploaded later without retyping
(`deliver` is not a dependency of this repository):

| Path | Field | Limit |
|---|---|---|
| `metadata/<locale>/name.txt` | App name | 30 |
| `metadata/<locale>/subtitle.txt` | Subtitle | 30 |
| `metadata/<locale>/promotional_text.txt` | Promotional text (can change without a review) | 170 |
| `metadata/<locale>/description.txt` | Description | 4000 |
| `metadata/<locale>/keywords.txt` | Keywords, comma separated | 100 |
| `metadata/<locale>/release_notes.txt` | What's New | 4000 |
| `metadata/<locale>/support_url.txt`, `marketing_url.txt`, `privacy_url.txt` | URLs | |
| `metadata/copyright.txt`, `primary_category.txt`, `secondary_category.txt` | Shared fields | |
| `metadata/review_information/notes.txt` | Notes for App Review | 4000 |
| `app_privacy_details.json` | App Privacy answers (fastlane format) | |
| `screenshots/<locale>/` | Screenshots, captured from the shot list below (not yet taken) | |

Locales: `en-US` (English, primary) and `zh-Hans` (Simplified Chinese). Every text file stays
within its limit in characters; the Chinese keywords also stay under 100 bytes, in case a
counter measures bytes. Keywords contain no other companies' trademarks (App Review
Guideline 2.3.7) and do not repeat the app name.

Category: Productivity (primary), Developer Tools (secondary).

## Price and availability

Free, with no in-app purchases, ads or in-app tip/donation links (App Review allows outside
donation links only for registered non-profits). Available in every storefront except mainland
China: that storefront needs an ICP app filing number and, for generative AI features such as
offline replies, the regulator's approval. Add it later to the same app once both are settled.

## Age rating

Suggested answers to the age rating questionnaire:

| Question | Answer | Why |
|---|---|---|
| Violence, sexual content, profanity, horror, drugs, alcohol, gambling, contests, medical or wellness topics | None | The app ships no content of its own. |
| Messaging and chat between users | No | Chats are with the user's own Bots on the user's own computer; users cannot reach each other. |
| User-generated content shared with others | No | Nothing is published or shared between users. |
| Advertising | No | No ads. |
| Parental controls, age assurance | No | |
| Unrestricted web access | **Decide** | The phone can watch the Bot's browser on the paired computer and, after taking over, type any address into it (`src/features/browser/`). The phone itself opens no web page. Answering Yes is the cautious choice and raises the rating to the highest band; remote-desktop apps that show another computer's screen usually answer No. |
| AI-generated content (if asked) | Yes | Bot replies come from the model the user configures on the computer. |

## App Privacy

Answers for the "App Privacy" section, taken from the code of the iOS build. Pi Bot has no
analytics, advertising, crash-reporting or tracking SDK, and no Pi Bot account.

**Tracking: No.** No IDFA, no App Tracking Transparency prompt, no data shared with data brokers,
and every privacy manifest in the build declares `NSPrivacyTracking = false`
(`app.config.ts` › `ios.privacyManifests`).

**Data collected: Identifiers › Device ID**, for App Functionality, not linked to the user, not used
for tracking (`app_privacy_details.json`). Only builds with remote push (`PIBOT_IOS_PUSH=1`)
do this: to issue a push token, `expo-notifications` sends Expo (`exp.host`) the APNs device
token and a random installation ID (`getExpoPushTokenAsync`, called from
`src/push/notifications.ts`). Expo is a third party chosen by the developer, so this counts as
collection. The relay forwards each push request without storing the token
(`apps/relay/src/push/`). Without push, the answer is "Data Not Collected".

Every other data type: **not collected**. The reasons:

| Data | Where it goes | Why it is not "collected" |
|---|---|---|
| Chats, photos, files you send, to-dos (User Content) | The user's own paired computer, end-to-end encrypted (`packages/link`: Noise with X25519, ChaCha20-Poly1305, SHA-256), directly on the LAN or through the relay | Neither the developer nor any partner can read it; the relay only forwards ciphertext and stores no messages. |
| Photos the Bots may view (User Content › Photos) | The user's own computer, E2EE, only after the user turns on photo sharing for that computer (`src/features/phone-data/`) | Same as above. Images are re-encoded as JPEG before sending, and the app never asks for photo location access. |
| Offline replies (User Content) | The model provider the user configured on the computer, called directly from the phone with the user's own key, only when the user turns this on (`src/offline/`) | The provider is chosen and paid for by the user, like a mail server in a mail app; it is not the developer's partner. **Decide** whether to state this more conservatively (see below). |
| IP address | The relay (`relay.pibot.space`) and the STUN service the computer picked | Used only to deliver the connection in real time and not stored; the relay keeps only daily counts of accepted connections by device kind, with no identifier. No location is derived. |
| Location, contacts, health, financial info, browsing or search history, purchases, sensitive info, diagnostics, usage data | Nowhere | The app has no permission or code for them. No update check on iOS: `src/features/updates/` runs on Android only. |

If App Review or the owner prefers the cautious reading of offline replies, add **User Content ›
Other User Content**, App Functionality, not linked, not tracking. It only applies when the user
turns on offline replies for that phone.

Privacy policy URL: `https://pibot.space/en/privacy/` (English), `https://pibot.space/privacy/`
(bilingual). The detailed list of every connection is in `docs/privacy/`.

## Export compliance

The app implements standard cryptography itself, in addition to the system's TLS: the phone link
uses the Noise protocol (X25519, ChaCha20-Poly1305, SHA-256, HKDF, through `@noble/*`), and
WebRTC DataChannels use DTLS. Communication apps do not qualify for the "primary function is not
information security" exemption, so:

- Info.plist carries **no** `ITSAppUsesNonExemptEncryption` key. `false` would claim the
  exemption, which is untrue; `true` without an `ITSEncryptionExportComplianceCode` is refused at
  upload (ITMS-90592, "export compliance key value []"). Apple issues a code only for approved
  documentation, and standard algorithms need documentation only for France.
- App Encryption Documentation (answered 2026-12): proprietary algorithms **No**; standard
  algorithms instead of or in addition to the OS's **Yes**; available in France **No**. No
  document is required, so no code exists.
- Each build therefore shows "Missing Compliance": answer the same way (uses encryption, standard
  algorithms, not France).
- **France is excluded** from availability (Pricing and Availability) until a French encryption
  declaration (ANSSI) is filed and uploaded; then set `ios.config.usesNonExemptEncryption: true`
  and `ios.infoPlist.ITSEncryptionExportComplianceCode` (the issued code) in `app.config.ts`, and
  add France back.
- U.S.: mass-market encryption (ECCN 5D992.c) using only standard algorithms.

## Permission strings

All usage strings are defined once in `src/i18n/messages.ts` and written to `en.lproj` and
`zh-Hans.lproj` (`InfoPlist.strings`); the base `Info.plist` carries both languages for other
locales.

| Key | English | 中文 | Used by |
|---|---|---|---|
| `NSCameraUsageDescription` | Scan your computer's pairing code and take photos to send to your Bots | 扫描电脑上的配对码，拍照发给 Bot | Pairing scanner, composer camera |
| `NSLocalNetworkUsageDescription` | Connect directly to your paired computer on the same Wi-Fi | 与同一 Wi-Fi 下已配对的电脑直接连接 | LAN discovery (Bonjour `_pibot-link._tcp`) and direct link |
| `NSFaceIDUsageDescription` | Confirm with Face ID before allowing a risky action, such as approving a dangerous step or loosening a Bot's permissions | 放行有风险的操作前用面容 ID 确认，例如批准危险步骤或放宽 Bot 的权限 | Dangerous approvals, loosening permissions, deleting memories |
| `NSPhotoLibraryUsageDescription` | Pick photos to send to your Bots, and let Bots on your paired computer view photos you allow when you turn this on | 选照片发给 Bot；在你打开开关后，让已配对电脑上的 Bot 查看你允许的照片 | Photo sharing for Bots (the picker itself needs no access) |
| `NSPhotoLibraryAddUsageDescription` | Save images from your conversations to Photos | 把对话里的图片存到相册 | Saving an image from a chat |

Not declared on purpose: microphone (`plugins/with-data-only-webrtc.ts` removes it; Pi Bot uses
WebRTC for data only and never records audio), location, contacts, calendars, tracking.

## iOS configuration

Set in `app.config.ts`:

- Bundle ID `space.pibot.app` (Android keeps `space.pibot.mobile`); version from the desktop `package.json`; build number
  `major*10000 + minor*100 + patch` (0.2.0 → 200). Each upload needs a new build number: for a
  second upload of the same version, set `PIBOT_IOS_BUILD=1`, `2`, … before `expo prebuild` to get
  `200.1`, `200.2`. TestFlight external testing reviews the first build of each version; later
  builds of the same version usually go to the public link without another review.
- Signing team: set `PIBOT_APPLE_TEAM_ID` (the 10-character Team ID) before `expo prebuild`, or
  the regenerated project shows Team "None" and must be picked by hand in Signing & Capabilities.
- `supportsTablet: true`: the app runs natively on iPad, so iPad screenshots are required.
- No `UIBackgroundModes`: the iOS app registers no background task (the push wake task is
  Android-only), so `plugins/with-ios-foreground-only.ts` removes the `fetch` mode
  expo-task-manager adds, and remote notifications are visible alerts only.
- Remote push (`PIBOT_IOS_PUSH=1`) adds the `aps-environment` entitlement; the share extension
  (`PIBOT_IOS_SHARE_EXTENSION=1`) needs an App Group. Both need the paid developer account.
- `ios.privacyManifests` lists the required-reason APIs used by React Native and the Expo
  modules (UserDefaults, file timestamps, system boot time, disk space).
- The Android-only module `modules/pibot-android` declares `"platforms": ["android"]`, so iOS
  autolinking skips it, and its JS entry returns nothing on iOS.

## Screenshots

Required sizes: iPhone 6.9" (1320 × 2868 portrait, simulator "iPhone 17 Pro Max") and iPad 13"
(2064 × 2752 portrait, simulator "iPad Pro 13-inch"). Smaller devices are scaled from these.
Capture each shot in English and Chinese, light appearance, with demo data only: a fresh desktop
data folder, a demo computer name such as "Studio Mac", the built-in Pi plus two or three Bots
with made-up names, a demo folder, and no real keys, chats, photos or personal data.

Shot list (same order for both sizes and both languages):

1. **Chats**: the chat list with Pi, a group and two Bots; "Studio Mac" online.
2. **A conversation**: Pi replying to a short request, with a finished task result card.
3. **Approval**: an approval card ("Create file report.md in Demo folder") showing why approval
   is needed, with Allow and Deny.
4. **Tasks**: one running task, a group plan with steps, a routine run.
5. **To-dos**: the month calendar with a few to-dos on the selected day.
6. **Devices**: the paired computer, the connection shown as direct on the local network.
7. Optional, iPad only: a group conversation with the task progress panel.

The simulator cannot use the camera, so pair it with "Paste pairing code".
