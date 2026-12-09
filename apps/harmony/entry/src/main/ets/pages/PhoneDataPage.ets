import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { PiBotIcon } from '../components/PiBotIcon';
import { getLanguage, t, t1 } from '../core/I18n';
import { PiBotStore } from '../core/PiBotStore';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';

@Entry
@Component
struct PhoneDataPage {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @State uiLang: 'zh' | 'en' = getLanguage();
  @State photosEnabled: boolean = false;
  @State computerName: string = '';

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
    const store = PiBotStore.get();
    const active = store.computers.find((c) => c.id === store.activeComputerId) ?? store.computers[0];
    this.computerName = active ? active.name : '';
    if (active) {
      store.isPhotosEnabled(active.id).then((enabled) => {
        this.photosEnabled = enabled;
      });
    }
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Column()
        .width('100%')
        .height(140)
        .linearGradient({
          angle: 150,
          colors: [
            ['#30FF2670', 0.0],
            ['#00FF2670', 1.0],
          ],
        })
        .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP])

      Column() {
        Row({ space: 10 }) {
          Stack({ alignContent: Alignment.Center }) {
            PiBotIcon({
              name: 'back',
              iconColor: this.colors().textPrimary,
              iconSize: 22,
              iconStrokeWidth: 2,
            })
          }
          .width(36)
          .height(36)
          .borderRadius(18)
          .backgroundColor(this.colors().glassBg)
          .onClick(() => router.back())

          Text(this.tr('phoneDataTitle'))
            .fontSize(18)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .layoutWeight(1)
        }
        .width('100%')
        .padding({ left: 16, right: 16, top: 10, bottom: 10 })

        Scroll() {
          Column({ space: 14 }) {
            if (!this.computerName) {
              Column({ space: 8 }) {
                PiBotIcon({
                  name: 'laptop',
                  iconColor: this.colors().textSecondary,
                  iconSize: 32,
                  iconStrokeWidth: 1.6,
                })
                Text(this.tr('phoneDataNoComputer'))
                  .fontSize(14)
                  .fontColor(this.colors().textSecondary)
              }
              .width('100%')
              .padding({ top: 48 })
            } else {
              Text(this.tr1('phoneDataLead', 'name', this.computerName))
                .fontSize(13)
                .lineHeight(18)
                .fontColor(this.colors().textSecondary)
                .width('100%')

              Column() {
                Row({ space: 12 }) {
                  Column({ space: 3 }) {
                    Text(this.tr('phoneDataMedia'))
                      .fontSize(15)
                      .fontWeight(FontWeight.Medium)
                      .fontColor(this.colors().textPrimary)
                    Text(
                      this.uiLang === 'en'
                        ? 'Not yet supported on HarmonyOS: the computer cannot read photos from this phone.'
                        : '鸿蒙版暂不支持：电脑无法读取这台手机的相册。',
                    )
                      .fontSize(12.5)
                      .lineHeight(17)
                      .fontColor(this.colors().textSecondary)
                  }
                  .alignItems(HorizontalAlign.Start)
                  .layoutWeight(1)

                  Toggle({ type: ToggleType.Switch, isOn: false })
                    .enabled(false)
                }
                .width('100%')
                .padding({ left: 14, right: 14, top: 12, bottom: 12 })

                Divider().color(this.colors().border).margin({ left: 14, right: 14 })

                Row({ space: 12 }) {
                  Column({ space: 3 }) {
                    Text(this.tr('phoneDataSms'))
                      .fontSize(15)
                      .fontWeight(FontWeight.Medium)
                      .fontColor(this.colors().textPrimary)
                    Text(
                      this.uiLang === 'en'
                        ? 'HarmonyOS does not let apps read SMS verification codes.'
                        : '鸿蒙系统不允许应用读取短信验证码。',
                    )
                      .fontSize(12.5)
                      .lineHeight(17)
                      .fontColor(this.colors().textSecondary)
                  }
                  .alignItems(HorizontalAlign.Start)
                  .layoutWeight(1)

                  Toggle({ type: ToggleType.Switch, isOn: false })
                    .enabled(false)
                }
                .width('100%')
                .padding({ left: 14, right: 14, top: 12, bottom: 12 })
              }
              .width('100%')
              .backgroundColor(this.colors().card)
              .borderRadius(20)
              .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })

              Text(this.tr('phoneDataRecent'))
                .fontSize(13)
                .fontWeight(FontWeight.Medium)
                .fontColor(this.colors().textSecondary)
                .width('100%')

              Column() {
                Row() {
                  Text(this.tr('phoneDataRecentEmpty'))
                    .fontSize(14.5)
                    .fontColor(this.colors().textSecondary)
                }
                .width('100%')
                .padding({ left: 14, right: 14, top: 14, bottom: 14 })
              }
              .width('100%')
              .backgroundColor(this.colors().card)
              .borderRadius(20)
              .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })
            }
          }
          .padding({ left: 16, right: 16, top: 4, bottom: 32 })
        }
        .align(Alignment.TopStart)
        .layoutWeight(1)
      }
      .width('100%')
      .height('100%')
    }
    .width('100%')
    .height('100%')
    .backgroundColor(this.colors().bg)
  }
}
