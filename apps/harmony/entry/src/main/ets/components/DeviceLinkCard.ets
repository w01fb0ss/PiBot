import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { PiBotStore } from '../core/PiBotStore';
import { PairedComputerView } from '../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';
import { PiBotIcon } from './PiBotIcon';
import { AnimatedLinkWire, BreathingStatusDot } from './LinkVisuals';
import { getLanguage, t } from '../core/I18n';

@Component
export struct DeviceLinkCard {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @Prop computer: PairedComputerView | null = null;
  @Prop connectionPath: string = 'offline';
  @Prop lastError: string = '';
  @Prop desktopVersion: string = '';
  @Prop lastRttMs: number = 0;
  @Prop lanDiag: string = '';
  @Prop uiLang: 'zh' | 'en' = getLanguage();

  @State showConnectionHint: boolean = false;
  @State measuringRtt: boolean = false;

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private tr(key: string): string {
    return t(key, this.uiLang);
  }

  private isOnline(): boolean {
    return (
      this.connectionPath === 'lan' ||
      this.connectionPath === 'direct' ||
      this.connectionPath === 'punched' ||
      this.connectionPath === 'relay'
    );
  }

  private formatSafetyCode(code: string): string {
    return code.length >= 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
  }

  build() {
    if (this.computer) {
      Column({ space: 10 }) {
        Row({ space: 10 }) {
          Stack({ alignContent: Alignment.Center }) {
            Column()
              .width(46)
              .height(46)
              .borderRadius(14)
              .backgroundColor(this.colors().bubble)
            PiBotIcon({
              name: 'phone',
              iconColor: this.colors().textPrimary,
              iconSize: 22,
              iconStrokeWidth: 1.8,
            })
          }

          AnimatedLinkWire({
            live: this.isOnline() || this.connectionPath === 'connecting',
            wireColor: this.isOnline()
              ? this.colors().ok
              : this.connectionPath === 'connecting'
                ? this.colors().textSecondary
                : this.colors().border,
          })
            .layoutWeight(1)

          Stack({ alignContent: Alignment.Center }) {
            Column()
              .width(46)
              .height(46)
              .borderRadius(14)
              .backgroundColor(this.colors().bubble)
            PiBotIcon({
              name: 'laptop',
              iconColor: this.colors().textPrimary,
              iconSize: 22,
              iconStrokeWidth: 1.8,
            })
          }
        }
        .width('100%')
        .alignItems(VerticalAlign.Center)

        Row({ space: 8 }) {
          Row({ space: 6 }) {
            BreathingStatusDot({
              live: this.isOnline(),
              dotColor: this.isOnline() ? this.colors().ok : this.colors().approvalsTint.ink,
            })

            Text(
              this.isOnline()
                ? this.tr('linkConnected')
                : this.connectionPath === 'connecting'
                  ? this.tr('linkConnecting')
                  : this.tr('linkOffline'),
            )
              .fontSize(13)
              .fontWeight(FontWeight.Medium)
              .fontColor(
                this.isOnline() ? this.colors().ok : this.colors().approvalsTint.ink,
              )

            if (this.connectionPath === 'relay') {
              Text(this.tr('pathRelay'))
                .fontSize(13)
                .fontColor(this.colors().textSecondary)
                .decoration({ type: TextDecorationType.Underline })
                .onClick(() => {
                  this.showConnectionHint = !this.showConnectionHint;
                })
            } else if (this.connectionPath === 'lan') {
              Text(`· ${this.tr('pathLan')}`)
                .fontSize(13)
                .fontColor(this.colors().textSecondary)
            } else if (this.connectionPath === 'punched') {
              Text(`· ${this.tr('pathTunnel')}`)
                .fontSize(13)
                .fontColor(this.colors().textSecondary)
            } else if (this.connectionPath === 'direct') {
              Text(`· ${this.tr('pathDirect')}`)
                .fontSize(13)
                .fontColor(this.colors().textSecondary)
            }
          }
          .alignItems(VerticalAlign.Center)

          Blank()

          Text(this.computer.name)
            .fontSize(13)
            .fontColor(this.colors().textSecondary)
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
        }
        .width('100%')
        .alignItems(VerticalAlign.Center)

        if (
          this.connectionPath === 'lan' ||
          this.connectionPath === 'punched' ||
          this.connectionPath === 'direct'
        ) {
          Text(this.tr('pathDirectHint'))
            .fontSize(12.5)
            .lineHeight(18)
            .fontColor(this.colors().textSecondary)
            .width('100%')
        }

        if (this.connectionPath === 'relay' && this.showConnectionHint) {
          Text(this.tr('pathRelayHint'))
            .fontSize(12.5)
            .lineHeight(18)
            .fontColor(this.colors().textSecondary)
            .width('100%')
        }

        if (!this.isOnline() && this.connectionPath !== 'connecting') {
          if (this.lastError) {
            Text(this.lastError)
              .fontSize(12)
              .fontColor(this.colors().approvalsTint.ink)
              .width('100%')
          }
          Button(this.tr('reconnectNow'))
            .width('100%')
            .height(38)
            .fontSize(13.5)
            .backgroundColor(this.colors().bubble)
            .fontColor(this.colors().textPrimary)
            .borderRadius(19)
            .onClick(() => PiBotStore.get().connectActive())
        }

        Flex({
          wrap: FlexWrap.Wrap,
          justifyContent: FlexAlign.SpaceBetween,
          alignItems: ItemAlign.Center,
        }) {
          Row({ space: 4 }) {
            Text(this.tr('code'))
              .fontSize(12.5)
              .fontColor(this.colors().textPrimary)
            Text(this.formatSafetyCode(this.computer.safetyCode))
              .fontSize(12.5)
              .fontColor(this.colors().textPrimary)
              .letterSpacing(1.2)
          }
          .margin({ right: 8, bottom: 2 })

          Text(this.tr('codeHint'))
            .fontSize(12.5)
            .lineHeight(18)
            .fontColor(this.colors().textSecondary)
        }
        .width('100%')

        Divider().color(this.colors().border).margin({ top: 4, bottom: 4 })
        Column({ space: 6 }) {
          Row() {
            Text(this.tr('netDiagTitle'))
              .fontSize(13)
              .fontWeight(FontWeight.Medium)
              .fontColor(this.colors().textPrimary)
              .layoutWeight(1)
            Button(this.measuringRtt ? this.tr('netDiagMeasuring') : this.tr('netDiagMeasureBtn'))
              .height(26)
              .fontSize(11.5)
              .enabled(!this.measuringRtt && this.isOnline())
              .backgroundColor(this.colors().bubble)
              .fontColor(this.colors().textPrimary)
              .borderRadius(13)
              .padding({ left: 10, right: 10 })
              .onClick(async () => {
                this.measuringRtt = true;
                await PiBotStore.get().measureLinkRtt();
                this.measuringRtt = false;
              })
          }
          .width('100%')

          Row() {
            Text(this.tr('netDiagDesktopVersion'))
              .fontSize(12)
              .fontColor(this.colors().textSecondary)
              .layoutWeight(1)
            Text(this.desktopVersion ? `v${this.desktopVersion}` : this.tr('netDiagUnknown'))
              .fontSize(12)
              .fontColor(this.colors().textPrimary)
          }
          .width('100%')

          Row() {
            Text(this.tr('netDiagRttLabel'))
              .fontSize(12)
              .fontColor(this.colors().textSecondary)
              .layoutWeight(1)
            Text(this.lastRttMs > 0 ? `${this.lastRttMs} ms` : '—')
              .fontSize(12)
              .fontColor(this.lastRttMs > 0 ? this.colors().ok : this.colors().textSecondary)
          }
          .width('100%')

          if (this.lanDiag.length > 0) {
            Row({ space: 8 }) {
              Text(this.tr('netDiagRelayReason'))
                .fontSize(12)
                .fontColor(this.colors().textSecondary)
              Text(this.lanDiag)
                .fontSize(11.5)
                .fontColor(this.colors().textSecondary)
                .maxLines(1)
                .textOverflow({ overflow: TextOverflow.Ellipsis })
                .layoutWeight(1)
                .textAlign(TextAlign.End)
            }
            .width('100%')
          }
        }
        .width('100%')
      }
      .width('100%')
      .padding(16)
      .backgroundColor(this.colors().card)
      .borderRadius(20)
      .shadow({ radius: 10, color: '#10000000', offsetY: 1 })
    } else {
      Column({ space: 10 }) {
        Text(this.tr('pairTitle'))
          .fontSize(16)
          .fontWeight(FontWeight.Bold)
          .fontColor(this.colors().textPrimary)
        Text(this.tr('pairHint'))
          .fontSize(13)
          .fontColor(this.colors().textSecondary)
        Button(this.tr('pairScan'))
          .width('100%')
          .height(44)
          .borderRadius(22)
          .backgroundColor(this.colors().tealPrimary)
          .fontColor('#FFFFFF')
          .onClick(() => router.pushUrl({ url: 'pages/PairingPage' }))
      }
      .width('100%')
      .padding(16)
      .backgroundColor(this.colors().card)
      .borderRadius(20)
      .shadow({ radius: 10, color: '#10000000', offsetY: 1 })
      .alignItems(HorizontalAlign.Start)
    }
  }
}
