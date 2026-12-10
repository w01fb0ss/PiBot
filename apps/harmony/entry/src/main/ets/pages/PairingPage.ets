import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { getLanguage, t, t1 } from '../core/I18n';
import { PiBotStore } from '../core/PiBotStore';
import {
  PairedComputerView,
} from '../core/model/ViewModels';
import { PairWithDesktopResult } from '../core/pibot_link_bundle';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';

/**
 * Pairing screen aligned with `docs/guide/images/zh/android-pair-guide.png`
 * and backed by real `@pibot/link` Noise IKpsk2 `pibot-pair:` handshake.
 */
@Entry
@Component
struct PairingPage {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @State uiLang: 'zh' | 'en' = getLanguage();
  @State pasteMode: boolean = false;
  @State pastedPayload: string = '';
  @State pairingBusy: boolean = false;
  @State confirming: boolean = false;
  @State pairingStage: string = t('pairStageInit');
  @State pairingResult: PairWithDesktopResult | null = null;
  @State errorMessage: string = '';

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private tr(key: string): string {
    return t(key, this.uiLang);
  }

  private tr1(key: string, varName: string, value: string | number): string {
    return t1(key, varName, value, this.uiLang);
  }

  aboutToAppear(): void {
    this.uiLang = getLanguage();
    this.pairingStage = this.tr('pairStageInit');
  }

  private async startPairing(raw: string): Promise<void> {
    const trimmed = raw.trim();
    if (!trimmed) {
      this.errorMessage = this.tr('pairErrEmpty');
      return;
    }
    this.errorMessage = '';
    this.pairingStage = this.tr('pairStageRelay');
    this.pairingBusy = true;
    try {
      const store = PiBotStore.get();
      store.decodeQrPreview(trimmed);
      const result = await store.performRealPairing(trimmed, (stage: string) => {
        this.pairingStage = this.tr(stage);
      });
      this.pairingResult = result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      hilog.error(0x0000, 'PiBotLink', 'pair.failed %{public}s', msg);
      if (msg.includes('pairing_expired')) {
        this.errorMessage = this.tr('pairErrExpired');
      } else if (msg.includes('invalid_pairing')) {
        this.errorMessage = this.tr('pairErrInvalid');
      } else if (msg.includes('remote_room_empty')) {
        this.errorMessage = this.tr('pairErrRoomEmpty');
      } else {
        this.errorMessage = this.tr1('pairErrGeneric', 'msg', msg);
      }
    } finally {
      this.pairingBusy = false;
    }
  }

  @Builder
  NumberedNote(num: string, text: string) {
    Row({ space: 14 }) {
      Text(num)
        .fontSize(14)
        .fontWeight(FontWeight.Bold)
        .fontColor(this.colors().textPrimary)
      Text(text)
        .fontSize(14)
        .fontColor(this.colors().textSecondary)
        .layoutWeight(1)
    }
    .width('100%')
  }

  build() {
    Column() {
      // Top Back Bar
      Row() {
        Button(this.tr('pairBack'))
          .height(34)
          .fontSize(14)
          .backgroundColor(Color.Transparent)
          .fontColor(this.colors().textSecondary)
          .onClick(() => {
            if (this.pasteMode && !this.pairingResult) {
              this.pasteMode = false;
              this.errorMessage = '';
            } else {
              router.back();
            }
          })
        Blank()
      }
      .width('100%')
      .padding({ left: 10, right: 16, top: 8 })

      if (!this.pairingResult) {
        // Scrollable body guarantees zero overlap with bottom buttons on any screen height.
        Scroll() {
          Column({ space: 16 }) {
            Text(this.pasteMode ? this.tr('pairPasteTitle') : this.tr('pairConnectTitle'))
              .fontSize(24)
              .fontWeight(FontWeight.Bold)
              .fontColor(this.colors().textPrimary)
              .textAlign(TextAlign.Center)

            Text(this.tr('pairGuideHint'))
              .fontSize(14)
              .fontColor(this.colors().textSecondary)
              .textAlign(TextAlign.Center)
              .lineHeight(22)

            if (!this.pasteMode) {
              // Scan QR mode (matches android-pair-guide.png)
              Stack({ alignContent: Alignment.Center }) {
                Column()
                  .width(220)
                  .height(220)
                  .borderRadius(32)
                  .backgroundColor(this.colors().qrFrameBg)
                if (this.pairingBusy) {
                  Column({ space: 12 }) {
                    LoadingProgress()
                      .width(44)
                      .height(44)
                      .color(this.colors().onTone)
                    Text(this.pairingStage)
                      .fontSize(13)
                      .fontColor(this.colors().onTone)
                  }
                } else {
                  SymbolGlyph($r('sys.symbol.qrcode'))
                    .fontSize(92)
                    .fontColor([this.colors().qrGlyph])
                }
              }
              .margin({ top: 6, bottom: 6 })
              .onClick(async () => {
                if (this.pairingBusy) return;
                const scanned = await PiBotStore.get().scanner.scanPairingQr();
                if (scanned) {
                  await this.startPairing(scanned);
                }
              })

              Column({ space: 10 }) {
                this.NumberedNote('1', this.tr('pairNote1'))
                this.NumberedNote('2', this.tr('pairNote2'))
                this.NumberedNote('3', this.tr('pairNote3'))
              }
              .width('100%')
              .padding({ left: 28, right: 28, top: 4 })
            } else {
              // Dedicated clean Paste mode (no QR box crowding or button overlap)
              Column({ space: 12 }) {
                TextArea({
                  placeholder: this.tr('pairPastePlaceholder'),
                  text: this.pastedPayload,
                })
                  .width('100%')
                  .height(140)
                  .fontSize(14)
                  .fontColor(this.colors().textPrimary)
                  .backgroundColor(this.colors().bubble)
                  .borderRadius(16)
                  .padding(14)
                  .onChange((val: string) => {
                    this.pastedPayload = val;
                    if (this.errorMessage) this.errorMessage = '';
                  })

                if (this.pairingBusy) {
                  Row({ space: 10 }) {
                    LoadingProgress()
                      .width(22)
                      .height(22)
                      .color(this.colors().tealPrimary)
                    Text(this.tr('pairHandshakeBusy'))
                      .fontSize(13)
                      .fontColor(this.colors().textSecondary)
                  }
                  .padding({ top: 4 })
                }
              }
              .width('100%')
              .padding({ left: 24, right: 24, top: 8 })
            }

            if (this.errorMessage) {
              Text(this.errorMessage)
                .fontSize(13)
                .fontColor(this.colors().danger)
                .backgroundColor(this.colors().dangerBg)
                .padding({ left: 14, right: 14, top: 10, bottom: 10 })
                .borderRadius(12)
                .width('100%')
                .textAlign(TextAlign.Center)
                .margin({ left: 24, right: 24 })
            }
          }
          .width('100%')
          .padding({ top: 4, bottom: 20 })
          .alignItems(HorizontalAlign.Center)
        }
        .layoutWeight(1)
        .width('100%')
        .scrollBar(BarState.Off)

        // Bottom Pinned Pill Buttons
        Column({ space: 12 }) {
          if (!this.pasteMode) {
            Button(this.tr('pairAllowCamera'))
              .width('100%')
              .height(52)
              .fontSize(16)
              .fontWeight(FontWeight.Medium)
              .enabled(!this.pairingBusy)
              .backgroundColor(this.colors().tealPrimary)
              .fontColor(this.colors().onTone)
              .borderRadius(26)
              .onClick(async () => {
                const scanned = await PiBotStore.get().scanner.scanPairingQr();
                if (scanned) {
                  await this.startPairing(scanned);
                }
              })

            Button(this.tr('pairPasteTitle'))
              .width('100%')
              .height(52)
              .fontSize(16)
              .fontWeight(FontWeight.Medium)
              .enabled(!this.pairingBusy)
              .backgroundColor(this.colors().card)
              .fontColor(this.colors().textPrimary)
              .border({ width: 1, color: this.colors().border })
              .borderRadius(26)
              .onClick(() => {
                this.errorMessage = '';
                this.pasteMode = true;
              })
          } else {
            Button(this.pairingBusy ? this.tr('pairBusy') : this.tr('pairStart'))
              .width('100%')
              .height(52)
              .fontSize(16)
              .fontWeight(FontWeight.Medium)
              .enabled(!this.pairingBusy)
              .backgroundColor(this.colors().tealPrimary)
              .fontColor(this.colors().onTone)
              .borderRadius(26)
              .onClick(() => this.startPairing(this.pastedPayload))

            Button(this.tr('pairBackToScan'))
              .width('100%')
              .height(52)
              .fontSize(16)
              .fontWeight(FontWeight.Medium)
              .enabled(!this.pairingBusy)
              .backgroundColor(this.colors().card)
              .fontColor(this.colors().textPrimary)
              .border({ width: 1, color: this.colors().border })
              .borderRadius(26)
              .onClick(() => {
                this.errorMessage = '';
                this.pasteMode = false;
              })
          }
        }
        .width('100%')
        .padding({ left: 24, right: 24, top: 8, bottom: 26 })
        .backgroundColor(this.colors().bg)
      } else {
        Column({ space: 16 }) {
          Text(this.tr('pairVerifyCodePrompt'))
            .fontSize(14)
            .fontColor(this.colors().textSecondary)
          Text(this.pairingResult.computerName)
            .fontSize(20)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
          Text(this.pairingResult.safetyCode)
            .fontSize(36)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().tealPrimary)
            .letterSpacing(8)
            .padding({ left: 24, right: 24, top: 18, bottom: 18 })
            .backgroundColor(this.colors().card)
            .borderRadius(20)
            .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 2 })

          Row({ space: 12 }) {
            Button(this.tr('pairMismatchCancel'))
              .layoutWeight(1)
              .height(48)
              .borderRadius(24)
              .backgroundColor(this.colors().dangerBg)
              .fontColor(this.colors().danger)
              .onClick(() => {
                this.pairingResult = null;
              })
            Button(this.confirming ? this.tr('pairEntering') : this.tr('pairMatchConfirm'))
              .layoutWeight(1)
              .height(48)
              .borderRadius(24)
              .enabled(!this.confirming)
              .backgroundColor(this.colors().tealPrimary)
              .fontColor(this.colors().onTone)
              .onClick(async () => {
                if (!this.pairingResult || this.confirming) return;
                this.confirming = true;
                try {
                  const pc: PairedComputerView = {
                    id: this.pairingResult.publicKey.slice(0, 16),
                    name: this.pairingResult.computerName,
                    relay: this.pairingResult.relay,
                    safetyCode: this.pairingResult.safetyCode,
                  };
                  await PiBotStore.get().confirmPairing(pc, this.pairingResult.credentialJson);
                  router.clear();
                  router.replaceUrl({ url: 'pages/Index' });
                } catch (err) {
                  this.confirming = false;
                  const msg = err instanceof Error ? err.message : String(err);
                  hilog.error(0x0000, 'PiBotLink', 'pair.confirm.failed %{public}s', msg);
                  this.errorMessage = this.tr1('pairErrSave', 'msg', msg);
                  this.pairingResult = null;
                }
              })
          }
          .width('100%')
          .padding({ top: 12 })
        }
        .width('100%')
        .padding(24)
        .alignItems(HorizontalAlign.Center)
      }
    }
    .width('100%')
    .height('100%')
    .backgroundColor(this.colors().bg)
  }
}
