import { ConfigurationConstant } from '@kit.AbilityKit';
import { ConversationView } from '../../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../../core/ThemeTokens';
import { getLanguage, t } from '../../core/I18n';
import { ConversationAvatarView } from '../PiBotAvatar';
import { PiBotIcon } from '../PiBotIcon';

export interface RecordScopeSelection {
  kind: 'bot' | 'group';
  id: string;
}

@Component
export struct RecordScopeSheet {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @Prop uiLang: 'zh' | 'en' = getLanguage();
  @Prop bots: Array<ConversationView> = [];
  @Prop groups: Array<ConversationView> = [];
  @Prop selectedKind: string = '';
  @Prop selectedId: string = '';

  onSelect?: (scope: RecordScopeSelection | null) => void;
  onClose?: () => void;

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private tr(key: string): string {
    return t(key, this.uiLang);
  }

  private pick(scope: RecordScopeSelection | null): void {
    if (this.onSelect) this.onSelect(scope);
  }

  private close(): void {
    if (this.onClose) this.onClose();
  }

  build() {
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

        Text(this.tr('recordScopeTitle'))
          .fontSize(17)
          .fontWeight(FontWeight.Bold)
          .fontColor(this.colors().textPrimary)
          .width('100%')

        Scroll() {
          Column({ space: 8 }) {
            Row({ space: 10 }) {
              Text(this.tr('recordScopeAll'))
                .fontSize(15)
                .fontWeight(this.selectedId === '' ? FontWeight.Bold : FontWeight.Normal)
                .fontColor(this.colors().textPrimary)
                .layoutWeight(1)
              if (this.selectedId === '') {
                PiBotIcon({
                  name: 'check',
                  iconColor: this.colors().tasksTint.fill,
                  iconSize: 18,
                  iconStrokeWidth: 2.2,
                })
              }
            }
            .width('100%')
            .padding({ left: 12, right: 12, top: 12, bottom: 12 })
            .borderRadius(12)
            .backgroundColor(this.selectedId === '' ? this.colors().bubble : Color.Transparent)
            .onClick(() => this.pick(null))

            if (this.bots.length > 0) {
              Text(this.tr('recordScopeBots'))
                .fontSize(12.5)
                .fontWeight(FontWeight.Medium)
                .fontColor(this.colors().textSecondary)
                .width('100%')
                .padding({ top: 4, left: 4 })

              ForEach(
                this.bots,
                (bot: ConversationView) => {
                  Row({ space: 10 }) {
                    ConversationAvatarView({
                      kind: 'bot',
                      looks: bot.looks,
                      memberCount: 1,
                      isMain: bot.isMain,
                      avatarSize: 28,
                    })
                    Text(bot.name)
                      .fontSize(14.5)
                      .fontWeight(
                        this.selectedKind === 'bot' && this.selectedId === bot.id
                          ? FontWeight.Bold
                          : FontWeight.Normal,
                      )
                      .fontColor(this.colors().textPrimary)
                      .layoutWeight(1)
                    if (this.selectedKind === 'bot' && this.selectedId === bot.id) {
                      PiBotIcon({
                        name: 'check',
                        iconColor: this.colors().tasksTint.fill,
                        iconSize: 18,
                        iconStrokeWidth: 2.2,
                      })
                    }
                  }
                  .width('100%')
                  .padding({ left: 12, right: 12, top: 10, bottom: 10 })
                  .borderRadius(12)
                  .backgroundColor(
                    this.selectedKind === 'bot' && this.selectedId === bot.id
                      ? this.colors().bubble
                      : Color.Transparent,
                  )
                  .onClick(() => this.pick({ kind: 'bot', id: bot.id }))
                },
                (bot: ConversationView) => `bot_${bot.id}_${this.selectedId === bot.id}`,
              )
            }

            if (this.groups.length > 0) {
              Text(this.tr('recordScopeGroups'))
                .fontSize(12.5)
                .fontWeight(FontWeight.Medium)
                .fontColor(this.colors().textSecondary)
                .width('100%')
                .padding({ top: 4, left: 4 })

              ForEach(
                this.groups,
                (grp: ConversationView) => {
                  Row({ space: 10 }) {
                    ConversationAvatarView({
                      kind: 'group',
                      looks: grp.looks,
                      memberCount: grp.memberCount,
                      isMain: false,
                      avatarSize: 28,
                    })
                    Text(grp.name)
                      .fontSize(14.5)
                      .fontWeight(
                        this.selectedKind === 'group' && this.selectedId === grp.id
                          ? FontWeight.Bold
                          : FontWeight.Normal,
                      )
                      .fontColor(this.colors().textPrimary)
                      .layoutWeight(1)
                    if (this.selectedKind === 'group' && this.selectedId === grp.id) {
                      PiBotIcon({
                        name: 'check',
                        iconColor: this.colors().tasksTint.fill,
                        iconSize: 18,
                        iconStrokeWidth: 2.2,
                      })
                    }
                  }
                  .width('100%')
                  .padding({ left: 12, right: 12, top: 10, bottom: 10 })
                  .borderRadius(12)
                  .backgroundColor(
                    this.selectedKind === 'group' && this.selectedId === grp.id
                      ? this.colors().bubble
                      : Color.Transparent,
                  )
                  .onClick(() => this.pick({ kind: 'group', id: grp.id }))
                },
                (grp: ConversationView) => `grp_${grp.id}_${this.selectedId === grp.id}`,
              )
            }
          }
        }
        .constraintSize({ maxHeight: 360 })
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
