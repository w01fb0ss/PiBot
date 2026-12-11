import { ConfigurationConstant } from '@kit.AbilityKit';
import { ConversationView } from '../../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../../core/ThemeTokens';
import { getLanguage, t, t1 } from '../../core/I18n';
import { ConversationAvatarView } from '../PiBotAvatar';
import { PiBotIcon } from '../PiBotIcon';

export interface GroupMemoryItemView {
  id: string;
  content?: string;
  summary?: string;
}

@Component
export struct GroupSettingsSheets {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @Prop activeSheet: string = 'none';
  @Prop uiLang: 'zh' | 'en' = getLanguage();
  @Prop busy: boolean = false;
  @Prop allBots: Array<ConversationView> = [];
  @Prop memberIds: Array<string> = [];
  @Prop coordinatorBotId: string = '';
  @Prop autoRoundLimit: number = 3;
  @Prop mode: 'execute' | 'plan' = 'execute';
  @Prop memories: Array<GroupMemoryItemView> = [];
  @Link renameDraft: string;

  onClose?: () => void;
  onSaveName?: () => void;
  onToggleMember?: (bot: ConversationView) => void;
  onSaveCoordinator?: (botId: string) => void;
  onSaveRounds?: (n: number) => void;
  onSaveMode?: (nextMode: 'execute' | 'plan') => void;
  onDeleteMemory?: (item: GroupMemoryItemView) => void;

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private tr(key: string): string {
    return t(key, this.uiLang);
  }

  private close(): void {
    if (this.onClose) this.onClose();
  }

  private memberBots(): Array<ConversationView> {
    return this.allBots.filter((b) => this.memberIds.includes(b.id));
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

        if (this.activeSheet === 'rename') {
          Text(this.tr('editGroupNameTitle'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')
          TextInput({ placeholder: this.tr('inputNewGroupName'), text: this.renameDraft })
            .height(44)
            .borderRadius(12)
            .backgroundColor(this.colors().bubble)
            .fontColor(this.colors().textPrimary)
            .padding({ left: 12, right: 12 })
            .onChange((val: string) => {
              this.renameDraft = val;
            })
          Row({ space: 10 }) {
            Button(this.tr('cancel'))
              .layoutWeight(1)
              .height(42)
              .backgroundColor(this.colors().bubble)
              .fontColor(this.colors().textPrimary)
              .borderRadius(21)
              .onClick(() => this.close())
            Button(this.tr('saveBtn'))
              .layoutWeight(1)
              .height(42)
              .enabled(!this.busy && this.renameDraft.trim().length > 0)
              .backgroundColor(this.colors().brand)
              .fontColor(this.colors().onTone)
              .borderRadius(21)
              .onClick(() => {
                if (this.onSaveName) this.onSaveName();
              })
          }
          .width('100%')
        } else if (this.activeSheet === 'members') {
          Text(this.tr('manageMembersTitle'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')
          Text(this.tr('manageMembersHint'))
            .fontSize(12.5)
            .fontColor(this.colors().textSecondary)
            .width('100%')
          Scroll() {
            Column({ space: 6 }) {
              ForEach(
                this.allBots,
                (bot: ConversationView) => {
                  Row({ space: 10 }) {
                    ConversationAvatarView({
                      kind: 'bot',
                      looks: bot.looks,
                      memberCount: 1,
                      isMain: bot.isMain,
                      avatarSize: 34,
                    })
                    Text(bot.name)
                      .fontSize(15)
                      .fontColor(this.colors().textPrimary)
                      .layoutWeight(1)
                    if (this.memberIds.includes(bot.id)) {
                      PiBotIcon({
                        name: 'check',
                        iconColor: this.colors().brand,
                        iconSize: 18,
                        iconStrokeWidth: 2.2,
                      })
                    }
                  }
                  .width('100%')
                  .padding({ left: 10, right: 10, top: 9, bottom: 9 })
                  .borderRadius(12)
                  .backgroundColor(
                    this.memberIds.includes(bot.id) ? this.colors().bubble : Color.Transparent,
                  )
                  .onClick(() => {
                    if (this.onToggleMember) this.onToggleMember(bot);
                  })
                },
                (bot: ConversationView) => `${bot.id}_${this.memberIds.includes(bot.id)}`,
              )
            }
          }
          .constraintSize({ maxHeight: 320 })
          .width('100%')
        } else if (this.activeSheet === 'coordinator') {
          Text(this.tr('selectCoordinatorTitle'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')
          Scroll() {
            Column({ space: 6 }) {
              ForEach(
                this.memberBots(),
                (bot: ConversationView) => {
                  Row({ space: 10 }) {
                    ConversationAvatarView({
                      kind: 'bot',
                      looks: bot.looks,
                      memberCount: 1,
                      isMain: bot.isMain,
                      avatarSize: 32,
                    })
                    Text(bot.name)
                      .fontSize(15)
                      .fontColor(this.colors().textPrimary)
                      .layoutWeight(1)
                    if (this.coordinatorBotId === bot.id) {
                      PiBotIcon({
                        name: 'check',
                        iconColor: this.colors().brand,
                        iconSize: 18,
                        iconStrokeWidth: 2.2,
                      })
                    }
                  }
                  .width('100%')
                  .padding({ left: 10, right: 10, top: 9, bottom: 9 })
                  .borderRadius(12)
                  .backgroundColor(
                    this.coordinatorBotId === bot.id ? this.colors().bubble : Color.Transparent,
                  )
                  .onClick(() => {
                    if (this.onSaveCoordinator) this.onSaveCoordinator(bot.id);
                  })
                },
                (bot: ConversationView) => `${bot.id}_${this.coordinatorBotId === bot.id}`,
              )
            }
          }
          .constraintSize({ maxHeight: 300 })
          .width('100%')
        } else if (this.activeSheet === 'rounds') {
          Text(this.tr('autoRoundsLimitTitle'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')
          Scroll() {
            Column({ space: 6 }) {
              ForEach(
                [1, 2, 3, 4, 5, 6, 8, 10],
                (n: number) => {
                  Row() {
                    Text(t1('roundsCountFmt', 'count', n, this.uiLang))
                      .fontSize(15)
                      .fontColor(this.colors().textPrimary)
                      .layoutWeight(1)
                    if (this.autoRoundLimit === n) {
                      PiBotIcon({
                        name: 'check',
                        iconColor: this.colors().brand,
                        iconSize: 18,
                        iconStrokeWidth: 2.2,
                      })
                    }
                  }
                  .width('100%')
                  .padding({ left: 12, right: 12, top: 11, bottom: 11 })
                  .borderRadius(12)
                  .backgroundColor(
                    this.autoRoundLimit === n ? this.colors().bubble : Color.Transparent,
                  )
                  .onClick(() => {
                    if (this.onSaveRounds) this.onSaveRounds(n);
                  })
                },
                (n: number) => `${n}_${this.autoRoundLimit === n}`,
              )
            }
          }
          .constraintSize({ maxHeight: 300 })
          .width('100%')
        } else if (this.activeSheet === 'mode') {
          Text(this.tr('groupExecModeTitle'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')
          Row() {
            Column({ space: 2 }) {
              Text(this.tr('execModeLabel'))
                .fontSize(15)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
              Text(this.tr('groupExecModeDesc'))
                .fontSize(12.5)
                .fontColor(this.colors().textSecondary)
            }
            .alignItems(HorizontalAlign.Start)
            .layoutWeight(1)
            if (this.mode === 'execute') {
              PiBotIcon({
                name: 'check',
                iconColor: this.colors().brand,
                iconSize: 18,
                iconStrokeWidth: 2.2,
              })
            }
          }
          .width('100%')
          .padding(12)
          .borderRadius(12)
          .backgroundColor(this.mode === 'execute' ? this.colors().bubble : Color.Transparent)
          .border({ width: 1, color: this.mode === 'execute' ? this.colors().brand : this.colors().border })
          .onClick(() => {
            if (this.onSaveMode) this.onSaveMode('execute');
          })

          Row() {
            Column({ space: 2 }) {
              Text(this.tr('planModeLabel'))
                .fontSize(15)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
              Text(this.tr('groupPlanModeDesc'))
                .fontSize(12.5)
                .fontColor(this.colors().textSecondary)
            }
            .alignItems(HorizontalAlign.Start)
            .layoutWeight(1)
            if (this.mode === 'plan') {
              PiBotIcon({
                name: 'check',
                iconColor: this.colors().brand,
                iconSize: 18,
                iconStrokeWidth: 2.2,
              })
            }
          }
          .width('100%')
          .padding(12)
          .borderRadius(12)
          .backgroundColor(this.mode === 'plan' ? this.colors().bubble : Color.Transparent)
          .border({ width: 1, color: this.mode === 'plan' ? this.colors().brand : this.colors().border })
          .onClick(() => {
            if (this.onSaveMode) this.onSaveMode('plan');
          })
        } else if (this.activeSheet === 'memory') {
          Text(this.tr('groupMemoryLabel'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')
          if (this.memories.length === 0) {
            Text(this.tr('noGroupMemories'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 14, bottom: 14 })
          } else {
            Scroll() {
              Column({ space: 8 }) {
                ForEach(
                  this.memories,
                  (item: GroupMemoryItemView) => {
                    Row({ space: 10 }) {
                      Text(item.summary || item.content || '')
                        .fontSize(13.5)
                        .lineHeight(19)
                        .fontColor(this.colors().textPrimary)
                        .layoutWeight(1)
                      Button({ type: ButtonType.Circle }) {
                        PiBotIcon({
                          name: 'trash',
                          iconColor: this.colors().danger,
                          iconSize: 16,
                          iconStrokeWidth: 1.8,
                        })
                      }
                      .width(32)
                      .height(32)
                      .backgroundColor(this.colors().dangerBg)
                      .onClick(() => {
                        if (this.onDeleteMemory) this.onDeleteMemory(item);
                      })
                    }
                    .width('100%')
                    .padding(12)
                    .borderRadius(12)
                    .backgroundColor(this.colors().bubble)
                  },
                  (item: GroupMemoryItemView) => item.id,
                )
              }
            }
            .constraintSize({ maxHeight: 320 })
            .width('100%')
          }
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
