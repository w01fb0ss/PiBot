import { ConfigurationConstant } from '@kit.AbilityKit';
import { resolveColors } from '../core/ThemeTokens';
import { PiBotIcon } from './PiBotIcon';

/** Settings row with a tinted round icon, title, optional hint and trailing value. */
@Component
export struct SettingIconRowView {
  @Prop iconName: string = 'laptop';
  @Prop dotBg: string = '#00A693';
  @Prop title: string = '';
  @Prop hint: string = '';
  @Prop trailing: string = '';
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  onTap?: () => void;

  build() {
    Row({ space: 12 }) {
      Stack({ alignContent: Alignment.Center }) {
        Column()
          .width(34)
          .height(34)
          .borderRadius(17)
          .backgroundColor(this.dotBg)
        PiBotIcon({
          name: this.iconName,
          iconColor: '#FFFFFF',
          iconSize: 17,
          iconStrokeWidth: 1.8,
        })
      }
      Column({ space: 2 }) {
        Text(this.title)
          .fontSize(15)
          .fontWeight(FontWeight.Medium)
          .fontColor(resolveColors(this.colorMode).textPrimary)
        if (this.hint) {
          Text(this.hint)
            .fontSize(12.5)
            .lineHeight(18)
            .fontColor(resolveColors(this.colorMode).textSecondary)
        }
      }
      .alignItems(HorizontalAlign.Start)
      .layoutWeight(1)

      if (this.trailing) {
        Text(this.trailing)
          .fontSize(13)
          .fontColor(resolveColors(this.colorMode).textSecondary)
      }
    }
    .width('100%')
    .padding({ left: 16, right: 16, top: 13, bottom: 13 })
    .onClick(() => {
      if (this.onTap) this.onTap();
    })
  }
}
