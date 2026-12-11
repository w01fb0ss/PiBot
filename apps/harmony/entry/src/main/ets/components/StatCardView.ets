import { ConfigurationConstant } from '@kit.AbilityKit';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';

@Component
export struct StatCardView {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @Prop value: number = 0;
  @Prop label: string = '';
  @Prop warn: boolean = false;

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  build() {
    Column({ space: 2 }) {
      Text(`${this.value}`)
        .fontSize(21)
        .fontWeight(FontWeight.Medium)
        .fontColor(this.warn && this.value > 0 ? this.colors().danger : this.colors().textPrimary)
      Text(this.label)
        .fontSize(12)
        .fontColor(this.colors().textSecondary)
        .maxLines(1)
    }
    .alignItems(HorizontalAlign.Start)
    .layoutWeight(1)
    .padding({ left: 12, right: 12, top: 10, bottom: 10 })
    .backgroundColor(this.colors().cardTranslucent)
    .borderRadius(16)
  }
}
