import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { ConversationView, RecordItemView } from '../../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../../core/ThemeTokens';
import { formatListTime, getLanguage, t } from '../../core/I18n';

@Component
export struct RecordDetailSheet {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @Prop uiLang: 'zh' | 'en' = getLanguage();
  @Prop record: RecordItemView | null = null;
  @Prop conversations: Array<ConversationView> = [];

  onClose?: () => void;

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private tr(key: string): string {
    return t(key, this.uiLang);
  }

  private close(): void {
    if (this.onClose) this.onClose();
  }

  private targetConversation(): ConversationView | null {
    if (!this.record) return null;
    if (this.record.groupId) {
      return this.conversations.find((c) => c.id === this.record?.groupId) ?? null;
    }
    if (this.record.botId) {
      return this.conversations.find((c) => c.id === this.record?.botId) ?? null;
    }
    return null;
  }

  build() {
    if (this.record) {
      Stack({ alignContent: Alignment.Bottom }) {
        Column()
          .width('100%')
          .height('100%')
          .backgroundColor(this.colors().scrim)
          .onClick(() => this.close())

        Column({ space: 12 }) {
          Column()
            .width(38)
            .height(4)
            .borderRadius(2)
            .backgroundColor(this.colors().border)

          Text(this.tr('recordDetail'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')

          Column({ space: 8 }) {
            Row() {
              Text(this.tr('recordKind'))
                .fontSize(13)
                .fontColor(this.colors().textSecondary)
              Blank()
              Text(this.record.kind)
                .fontSize(13)
                .fontWeight(FontWeight.Medium)
                .fontColor(this.colors().tasksTint.ink)
            }
            .width('100%')

            if (this.record.outcome.length > 0) {
              Row() {
                Text(this.tr('recordStatus'))
                  .fontSize(13)
                  .fontColor(this.colors().textSecondary)
                Blank()
                Text(this.record.outcome)
                  .fontSize(13)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(this.record.failed ? this.colors().danger : this.colors().ok)
              }
              .width('100%')
            }

            if (this.record.at.length > 0) {
              Row() {
                Text(this.tr('recordStarted'))
                  .fontSize(13)
                  .fontColor(this.colors().textSecondary)
                Blank()
                Text(formatListTime(this.record.at, this.uiLang))
                  .fontSize(13)
                  .fontColor(this.colors().textPrimary)
              }
              .width('100%')
            }

            if (this.record.botName || this.targetConversation()) {
              Row() {
                Text(this.tr('recordPlace'))
                  .fontSize(13)
                  .fontColor(this.colors().textSecondary)
                Blank()
                Text(this.targetConversation()?.name ?? this.record.botName ?? '')
                  .fontSize(13)
                  .fontColor(this.colors().textPrimary)
              }
              .width('100%')
            }
          }
          .width('100%')
          .padding(14)
          .borderRadius(14)
          .backgroundColor(this.colors().bubble)

          Scroll() {
            Text(this.record.summary || this.record.kind)
              .fontSize(14)
              .lineHeight(21)
              .fontColor(this.colors().textPrimary)
              .copyOption(CopyOptions.LocalDevice)
              .width('100%')
          }
          .constraintSize({ maxHeight: 200 })
          .width('100%')
          .padding(14)
          .borderRadius(14)
          .backgroundColor(this.colors().bubble)

          if (this.record.source === 'routine' && this.record.runId) {
            Button(this.tr('viewRunRecord'))
              .width('100%')
              .height(44)
              .fontSize(14.5)
              .fontWeight(FontWeight.Medium)
              .backgroundColor(this.colors().tasksTint.fill)
              .fontColor(this.colors().onTone)
              .borderRadius(22)
              .onClick(() => {
                const runId = this.record?.runId ?? '';
                this.close();
                if (runId) {
                  router.pushUrl({
                    url: 'pages/TaskDetailPage',
                    params: { taskId: runId },
                  });
                }
              })
          } else if (this.targetConversation()) {
            Button(this.tr('recordPlace'))
              .width('100%')
              .height(44)
              .fontSize(14.5)
              .fontWeight(FontWeight.Medium)
              .backgroundColor(this.colors().tasksTint.fill)
              .fontColor(this.colors().onTone)
              .borderRadius(22)
              .onClick(() => {
                const conv = this.targetConversation();
                this.close();
                if (conv) {
                  router.pushUrl({
                    url: 'pages/ConversationPage',
                    params: { conversationId: conv.id, name: conv.name, kind: conv.kind },
                  });
                }
              })
          }
        }
        .width('100%')
        .padding({ left: 18, right: 18, top: 10, bottom: 28 })
        .borderRadius({ topLeft: 22, topRight: 22 })
        .backgroundColor(this.colors().card)
      }
      .width('100%')
      .height('100%')
    }
  }
}
