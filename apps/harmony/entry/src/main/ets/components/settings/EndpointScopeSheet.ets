import { ConfigurationConstant } from '@kit.AbilityKit';
import { ConversationView } from '../../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../../core/ThemeTokens';
import { getLanguage, t } from '../../core/I18n';
import { PiBotIcon } from '../PiBotIcon';

@Component
export struct EndpointScopeSheet {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @Prop capabilityTitle: string = '';
  @Prop enabledValue: boolean = false;
  @Prop uiLang: 'zh' | 'en' = getLanguage();
  @Prop allBots: Array<ConversationView> = [];
  @Prop allGroups: Array<ConversationView> = [];
  @Link draftBotIds: Array<string> | null;
  @Link draftGroupIds: Array<string> | null;

  onToggleEnabled?: (isOn: boolean) => void;
  onToggleDraftId?: (kind: 'bot' | 'group', id: string) => void;
  onCancel?: () => void;
  onConfirm?: () => void;

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private tr(key: string): string {
    return t(key, this.uiLang);
  }

  build() {
    Stack({ alignContent: Alignment.Bottom }) {
      Column()
        .width('100%')
        .height('100%')
        .backgroundColor(this.colors().scrim)
        .onClick(() => {
          if (this.onCancel) this.onCancel();
        })

      Column({ space: 12 }) {
        Column()
          .width(38)
          .height(4)
          .borderRadius(2)
          .backgroundColor(this.colors().border)

        Row() {
          Text(this.capabilityTitle)
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .layoutWeight(1)
          Toggle({ type: ToggleType.Switch, isOn: this.enabledValue })
            .onChange((isOn: boolean) => {
              if (this.onToggleEnabled) this.onToggleEnabled(isOn);
            })
        }
        .width('100%')

        Scroll() {
          Column({ space: 12 }) {
            Text(this.tr('endpointsBots'))
              .fontSize(13)
              .fontWeight(FontWeight.Medium)
              .fontColor(this.colors().textSecondary)
              .width('100%')

            Column({ space: 6 }) {
              Row() {
                Text(this.tr('endpointsAll'))
                  .fontSize(14.5)
                  .fontColor(this.colors().textPrimary)
                  .layoutWeight(1)
                Toggle({ type: ToggleType.Switch, isOn: this.draftBotIds === null })
                  .onChange((allOn: boolean) => {
                    this.draftBotIds = allOn ? null : [];
                  })
              }
              .width('100%')

              if (this.draftBotIds !== null) {
                ForEach(
                  this.allBots,
                  (bot: ConversationView) => {
                    Row() {
                      Text(bot.name)
                        .fontSize(14)
                        .fontColor(this.colors().textPrimary)
                        .layoutWeight(1)
                      if (this.draftBotIds !== null && this.draftBotIds.includes(bot.id)) {
                        PiBotIcon({
                          name: 'check',
                          iconColor: this.colors().tealPrimary,
                          iconSize: 17,
                          iconStrokeWidth: 2.2,
                        })
                      }
                    }
                    .width('100%')
                    .padding({ left: 8, right: 8, top: 8, bottom: 8 })
                    .borderRadius(8)
                    .backgroundColor(
                      this.draftBotIds !== null && this.draftBotIds.includes(bot.id)
                        ? this.colors().card
                        : Color.Transparent,
                    )
                    .onClick(() => {
                      if (this.onToggleDraftId) this.onToggleDraftId('bot', bot.id);
                    })
                  },
                  (bot: ConversationView) =>
                    `${bot.id}_${this.draftBotIds !== null && this.draftBotIds.includes(bot.id)}`,
                )
              }
            }
            .width('100%')
            .padding(12)
            .borderRadius(14)
            .backgroundColor(this.colors().bubble)

            Text(this.tr('endpointsGroups'))
              .fontSize(13)
              .fontWeight(FontWeight.Medium)
              .fontColor(this.colors().textSecondary)
              .width('100%')

            Column({ space: 6 }) {
              Row() {
                Text(this.tr('endpointsAll'))
                  .fontSize(14.5)
                  .fontColor(this.colors().textPrimary)
                  .layoutWeight(1)
                Toggle({ type: ToggleType.Switch, isOn: this.draftGroupIds === null })
                  .onChange((allOn: boolean) => {
                    this.draftGroupIds = allOn ? null : [];
                  })
              }
              .width('100%')

              if (this.draftGroupIds !== null) {
                ForEach(
                  this.allGroups,
                  (group: ConversationView) => {
                    Row() {
                      Text(group.name)
                        .fontSize(14)
                        .fontColor(this.colors().textPrimary)
                        .layoutWeight(1)
                      if (this.draftGroupIds !== null && this.draftGroupIds.includes(group.id)) {
                        PiBotIcon({
                          name: 'check',
                          iconColor: this.colors().tealPrimary,
                          iconSize: 17,
                          iconStrokeWidth: 2.2,
                        })
                      }
                    }
                    .width('100%')
                    .padding({ left: 8, right: 8, top: 8, bottom: 8 })
                    .borderRadius(8)
                    .backgroundColor(
                      this.draftGroupIds !== null && this.draftGroupIds.includes(group.id)
                        ? this.colors().card
                        : Color.Transparent,
                    )
                    .onClick(() => {
                      if (this.onToggleDraftId) this.onToggleDraftId('group', group.id);
                    })
                  },
                  (group: ConversationView) =>
                    `${group.id}_${this.draftGroupIds !== null && this.draftGroupIds.includes(group.id)}`,
                )
              }
            }
            .width('100%')
            .padding(12)
            .borderRadius(14)
            .backgroundColor(this.colors().bubble)
          }
        }
        .constraintSize({ maxHeight: 340 })
        .width('100%')

        if (this.enabledValue) {
          Text(this.tr('endpointsBiometricHint'))
            .fontSize(12)
            .fontColor(this.colors().textSecondary)
            .width('100%')
        }

        Row({ space: 10 }) {
          Button(this.tr('cancel'))
            .layoutWeight(1)
            .height(42)
            .fontSize(14)
            .backgroundColor(this.colors().bubble)
            .fontColor(this.colors().textPrimary)
            .borderRadius(21)
            .onClick(() => {
              if (this.onCancel) this.onCancel();
            })
          Button(this.tr(this.enabledValue ? 'endpointsEnable' : 'endpointsDisable'))
            .layoutWeight(1)
            .height(42)
            .fontSize(14)
            .backgroundColor(this.colors().tealPrimary)
            .fontColor(this.colors().onTone)
            .borderRadius(21)
            .onClick(() => {
              if (this.onConfirm) this.onConfirm();
            })
        }
        .width('100%')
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
