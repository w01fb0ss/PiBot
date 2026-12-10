import { ConfigurationConstant } from '@kit.AbilityKit';
import { AttachmentPreviewData } from '../../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../../core/ThemeTokens';
import { t } from '../../core/I18n';
import { PiBotIcon } from '../PiBotIcon';

@Component
export struct AttachmentPreviewModal {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @Prop attName: string = '';
  @Prop attMime: string = '';
  @Prop loading: boolean = false;
  @Prop previewData: AttachmentPreviewData | null = null;
  @Prop previewError: string = '';
  @Prop botAccent: string = '#7C5CFF';

  onClose?: () => void;
  onCopy?: (text: string) => void;

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private close(): void {
    if (this.onClose) this.onClose();
  }

  build() {
    Stack({ alignContent: Alignment.Center }) {
      Column()
        .width('100%')
        .height('100%')
        .backgroundColor('#B3000000')
        .onClick(() => this.close())

      Column({ space: 12 }) {
        Row({ space: 10 }) {
          Text(this.attName)
            .fontSize(15.5)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .layoutWeight(1)
          Button({ type: ButtonType.Circle }) {
            PiBotIcon({
              name: 'close',
              iconColor: this.colors().textPrimary,
              iconSize: 18,
              iconStrokeWidth: 2,
            })
          }
          .width(32)
          .height(32)
          .backgroundColor(this.colors().bubble)
          .onClick(() => this.close())
        }
        .width('100%')

        if (this.loading) {
          Text(t('loadingPreview'))
            .fontSize(13.5)
            .fontColor(this.colors().textSecondary)
            .padding({ top: 32, bottom: 32 })
        } else if (this.previewError.length > 0) {
          Text(this.previewError)
            .fontSize(13.5)
            .fontColor(this.colors().textSecondary)
            .textAlign(TextAlign.Center)
            .padding({ top: 24, bottom: 24 })
        } else if (this.previewData) {
          if (this.previewData.encoding === 'base64') {
            Image(`data:${this.attMime};base64,${this.previewData.data}`)
              .width('100%')
              .constraintSize({ maxHeight: 420 })
              .objectFit(ImageFit.Contain)
              .borderRadius(12)
          } else {
            Scroll() {
              Text(this.previewData.data)
                .fontSize(12.5)
                .lineHeight(18)
                .fontFamily('monospace')
                .fontColor(this.colors().textPrimary)
                .width('100%')
                .copyOption(CopyOptions.LocalDevice)
            }
            .constraintSize({ maxHeight: 380 })
            .width('100%')
            .padding(10)
            .borderRadius(10)
            .backgroundColor(this.colors().bubble)

            Button(t('copyContentBtn'))
              .width('100%')
              .height(38)
              .fontSize(13.5)
              .backgroundColor(this.botAccent)
              .fontColor(this.colors().onTone)
              .borderRadius(19)
              .onClick(() => {
                if (this.previewData && this.onCopy) {
                  this.onCopy(this.previewData.data);
                }
              })
          }
        }
      }
      .width('90%')
      .padding(16)
      .borderRadius(20)
      .backgroundColor(this.colors().card)
    }
    .width('100%')
    .height('100%')
  }
}
