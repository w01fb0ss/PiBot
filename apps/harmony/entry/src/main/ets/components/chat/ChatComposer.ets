import { ConfigurationConstant } from '@kit.AbilityKit';
import { ConversationView } from '../../core/model/ViewModels';
import { PickedAttachment } from '../../adapters/MediaFileShareAdapter';
import { PiBotColors, resolveColors } from '../../core/ThemeTokens';
import { t } from '../../core/I18n';
import { ConversationAvatarView } from '../PiBotAvatar';
import { PiBotIcon } from '../PiBotIcon';
import { resolveBotRim } from '../../core/BotTint';

@Component
export struct ChatComposer {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @Prop kind: 'bot' | 'group' = 'bot';
  @Prop isOnline: boolean = false;
  @Prop botAccent: string = '#7C5CFF';
  @Prop mode: 'execute' | 'plan' = 'execute';
  @Prop activeRunId: string = '';
  @Prop sending: boolean = false;
  @Prop stopping: boolean = false;
  @Prop groupMembers: Array<ConversationView> = [];
  @Link draftText: string;
  @Link pendingAttachments: Array<PickedAttachment>;

  onOpenPlus?: () => void;
  onOpenMode?: () => void;
  onSend?: () => void;
  onStop?: () => void;

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private mentionMatches(): Array<ConversationView> {
    if (this.kind !== 'group' || this.groupMembers.length === 0) return [];
    const match = /(?:^|\s)@([^\s@]*)$/.exec(this.draftText);
    if (!match) return [];
    const query = (match[1] ?? '').toLowerCase();
    return this.groupMembers
      .filter((b) => !query || b.name.toLowerCase().includes(query))
      .slice(0, 6);
  }

  private insertMention(bot: ConversationView): void {
    this.draftText = this.draftText.replace(/(^|\s)@([^\s@]*)$/, `$1@${bot.name} `);
  }

  build() {
    Column({ space: 6 }) {
      if (this.mentionMatches().length > 0) {
        Column({ space: 2 }) {
          Text(t('mentionMemberLabel'))
            .fontSize(11.5)
            .fontColor(this.colors().textSecondary)
            .width('100%')
            .padding({ left: 10, right: 10, top: 4, bottom: 4 })
          ForEach(
            this.mentionMatches(),
            (bot: ConversationView) => {
              Row({ space: 10 }) {
                ConversationAvatarView({
                  kind: 'bot',
                  looks: bot.looks,
                  memberCount: 1,
                  isMain: bot.isMain,
                  avatarSize: 26,
                })
                Text(bot.name)
                  .fontSize(14.5)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(this.colors().textPrimary)
                  .layoutWeight(1)
              }
              .width('100%')
              .padding({ left: 10, right: 10, top: 8, bottom: 8 })
              .borderRadius(10)
              .onClick(() => {
                this.insertMention(bot);
              })
            },
            (bot: ConversationView) => bot.id,
          )
        }
        .width('100%')
        .padding(6)
        .borderRadius(14)
        .backgroundColor(this.colors().card)
        .border({ width: 1, color: this.colors().border })
        .shadow({ radius: 12, color: this.colors().shadowColor, offsetY: 2 })
      }

      if (this.pendingAttachments.length > 0) {
        Scroll() {
          Row({ space: 8 }) {
            ForEach(
              this.pendingAttachments,
              (att: PickedAttachment) => {
                Row({ space: 6 }) {
                  PiBotIcon({
                    name: att.mimeType.startsWith('image/') ? 'image' : 'file',
                    iconColor: this.botAccent,
                    iconSize: 14,
                    iconStrokeWidth: 1.8,
                  })
                  Text(att.name)
                    .fontSize(12)
                    .fontColor(this.colors().textPrimary)
                    .maxLines(1)
                    .constraintSize({ maxWidth: 130 })
                    .textOverflow({ overflow: TextOverflow.Ellipsis })
                  PiBotIcon({
                    name: 'close',
                    iconColor: this.colors().textSecondary,
                    iconSize: 13,
                    iconStrokeWidth: 2,
                  })
                }
                .height(30)
                .padding({ left: 10, right: 8 })
                .borderRadius(15)
                .backgroundColor(this.colors().card)
                .border({ width: 1, color: this.colors().border })
                .onClick(() => {
                  this.pendingAttachments = this.pendingAttachments.filter((item) => item.id !== att.id);
                })
              },
              (att: PickedAttachment) => att.id,
            )
          }
          .padding({ left: 2, right: 2 })
        }
        .scrollable(ScrollDirection.Horizontal)
        .scrollBar(BarState.Off)
        .width('100%')
      }

      Row({ space: 4 }) {
        Button({ type: ButtonType.Circle }) {
          PiBotIcon({
            name: 'plus',
            iconColor: this.colors().textPrimary,
            iconSize: 20,
            iconStrokeWidth: 1.9,
          })
        }
        .width(38)
        .height(38)
        .backgroundColor(Color.Transparent)
        .onClick(() => {
          if (this.onOpenPlus) this.onOpenPlus();
        })

        TextArea({
          placeholder: !this.isOnline
            ? t('offlineQueuePlaceholder')
            : this.kind === 'group'
              ? t('placeholderGroup')
              : t('placeholder'),
          text: this.draftText,
        })
          .fontSize(15.5)
          .lineHeight(22)
          .fontColor(this.colors().textPrimary)
          .placeholderColor(this.colors().textSecondary)
          .backgroundColor(Color.Transparent)
          .constraintSize({ minHeight: 38, maxHeight: 110 })
          .padding({ left: 4, right: 4, top: 8, bottom: 8 })
          .layoutWeight(1)
          .onChange((val: string) => {
            this.draftText = val;
          })

        if (this.kind === 'bot') {
          Row() {
            Text(this.mode === 'plan' ? t('modePlanShort') : t('modeExecShort'))
              .fontSize(12.5)
              .fontWeight(FontWeight.Medium)
              .fontColor(
                this.mode === 'plan' ? this.botAccent : this.colors().textSecondary,
              )
              .padding({ left: 9, right: 9, top: 4, bottom: 4 })
              .borderRadius(12)
              .backgroundColor(this.colors().bubble)
          }
          .height(38)
          .alignItems(VerticalAlign.Center)
          .margin({ right: 2 })
          .onClick(() => {
            if (this.onOpenMode) this.onOpenMode();
          })
        }

        if (this.activeRunId.length > 0 && !this.draftText.trim() && this.pendingAttachments.length === 0) {
          Button({ type: ButtonType.Circle }) {
            Column()
              .width(12)
              .height(12)
              .borderRadius(2.5)
              .backgroundColor(this.colors().onTone)
          }
          .width(38)
          .height(38)
          .backgroundColor(this.botAccent)
          .opacity(this.stopping ? 0.5 : 1)
          .onClick(() => {
            if (this.onStop) this.onStop();
          })
        } else {
          Button({ type: ButtonType.Circle }) {
            PiBotIcon({
              name: 'up',
              iconColor: this.colors().onTone,
              iconSize: 19,
              iconStrokeWidth: 2.2,
            })
          }
          .width(38)
          .height(38)
          .backgroundColor(this.botAccent)
          .opacity(
            this.sending || (!this.draftText.trim() && this.pendingAttachments.length === 0) ? 0.35 : 1,
          )
          .onClick(() => {
            if (this.onSend) this.onSend();
          })
        }
      }
      .width('100%')
      .alignItems(VerticalAlign.Bottom)
      .padding({ left: 5, right: 5, top: 5, bottom: 5 })
      .borderRadius(26)
      .backgroundColor(this.colors().card)
      .border({ width: 1.5, color: resolveBotRim(this.botAccent) })
      .shadow({ radius: 14, color: this.colors().shadowColor, offsetX: 0, offsetY: 4 })
    }
    .width('100%')
    .padding({ left: 12, right: 12, top: 6, bottom: 22 })
    .backgroundColor(this.colors().bg)
  }
}
