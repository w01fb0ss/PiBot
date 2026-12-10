import { ConfigurationConstant } from '@kit.AbilityKit';
import {
  AvatarLookView,
  MessageAttachmentView,
  MessageQuestionView,
  MessageView,
  QuestionOptionView,
  ToolStepView,
} from '../../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../../core/ThemeTokens';
import { formatClockTime, t, t1 } from '../../core/I18n';
import { BotAvatarView } from '../PiBotAvatar';
import { PiBotIcon } from '../PiBotIcon';
import { MarkdownText } from '../MarkdownText';

@Component
export struct ChatMessageItem {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @Prop msg: MessageView = {
    id: '',
    conversationId: '',
    role: 'assistant',
    senderName: '',
    text: '',
    createdAt: '',
    status: 'sent',
  };
  @Prop kind: 'bot' | 'group' = 'bot';
  @Prop botAccent: string = '#7C5CFF';
  @Prop botLook: AvatarLookView = { name: '', shape: 'blob', color: 'violet', eyes: 'round' };
  @Prop isOnline: boolean = false;
  @Prop toolsExpanded: boolean = false;
  @Prop answeredLabel: string = '';

  onToggleTools?: (msgId: string) => void;
  onSelectMessage?: (msg: MessageView) => void;
  onPreviewAttachment?: (msgId: string, att: MessageAttachmentView) => void;
  onOpenReceipt?: (runId: string) => void;
  onAnswerQuestion?: (msgId: string, opt: QuestionOptionView) => void;

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  @Builder
  private questionCardBuilder(msgId: string, q: MessageQuestionView) {
    Column({ space: 8 }) {
      if (q.question.length > 0) {
        Text(q.question)
          .fontSize(14)
          .fontWeight(FontWeight.Medium)
          .lineHeight(20)
          .fontColor(this.colors().textPrimary)
          .width('100%')
      }
      if (this.answeredLabel.length > 0) {
        Row({ space: 6 }) {
          PiBotIcon({
            name: 'check',
            iconColor: this.colors().ok,
            iconSize: 15,
            iconStrokeWidth: 2.2,
          })
          Text(t1('selectedAnswerFmt', 'label', this.answeredLabel))
            .fontSize(13)
            .fontColor(this.colors().ok)
        }
        .width('100%')
      } else {
        ForEach(
          q.options,
          (opt: QuestionOptionView) => {
            Column({ space: 2 }) {
              Text(opt.label)
                .fontSize(14)
                .fontWeight(FontWeight.Medium)
                .fontColor(this.colors().textPrimary)
                .width('100%')
              if (opt.description && opt.description.length > 0) {
                Text(opt.description)
                  .fontSize(12)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')
              }
            }
            .width('100%')
            .padding({ left: 12, right: 12, top: 9, bottom: 9 })
            .borderRadius(12)
            .backgroundColor(this.colors().bubble)
            .border({ width: 1, color: this.colors().border })
            .onClick(() => {
              if (this.onAnswerQuestion) {
                this.onAnswerQuestion(msgId, opt);
              }
            })
          },
          (opt: QuestionOptionView) => opt.id,
        )
      }
    }
    .width('100%')
    .padding(12)
    .borderRadius(14)
    .backgroundColor(this.colors().card)
    .border({ width: 1, color: this.botAccent })
  }

  @Builder
  private toolStepsBuilder(msgId: string, tools: Array<ToolStepView>) {
    Column({ space: 4 }) {
      Row({ space: 6 }) {
        PiBotIcon({
          name: 'audit',
          iconColor: this.colors().textSecondary,
          iconSize: 14,
          iconStrokeWidth: 1.7,
        })
        Text(
          tools.some((item) => item.status === 'running' || item.status === 'pending')
            ? t1('toolsRunningFmt', 'count', tools.length)
            : t1('toolsDoneFmt', 'count', tools.length),
        )
          .fontSize(12.5)
          .fontColor(this.colors().textSecondary)
        PiBotIcon({
          name: this.toolsExpanded ? 'chevron' : 'chevronRight',
          iconColor: this.colors().textSecondary,
          iconSize: 13,
          iconStrokeWidth: 1.8,
        })
      }
      .padding({ left: 6, right: 8, top: 4, bottom: 4 })
      .borderRadius(8)
      .backgroundColor(this.colors().bubble)
      .onClick(() => {
        if (this.onToggleTools) this.onToggleTools(msgId);
      })

      if (this.toolsExpanded) {
        Column({ space: 4 }) {
          ForEach(
            tools,
            (step: ToolStepView) => {
              Row({ space: 6 }) {
                PiBotIcon({
                  name:
                    step.status === 'done'
                      ? 'check'
                      : step.status === 'running' || step.status === 'pending'
                        ? 'clock'
                        : 'close',
                  iconColor:
                    step.status === 'done'
                      ? this.colors().ok
                      : step.status === 'running' || step.status === 'pending'
                        ? this.colors().accent
                        : this.colors().danger,
                  iconSize: 13,
                  iconStrokeWidth: 2,
                })
                Text(step.summary ? `${step.tool} · ${step.summary}` : step.tool)
                  .fontSize(12)
                  .fontColor(this.colors().textPrimary)
                  .maxLines(2)
                  .textOverflow({ overflow: TextOverflow.Ellipsis })
                  .layoutWeight(1)
              }
              .width('100%')
              .padding({ left: 8, right: 6, top: 3, bottom: 3 })
              .border({
                width: { left: 2 },
                color:
                  step.status === 'running' || step.status === 'pending'
                    ? this.colors().accent
                    : this.colors().border,
              })
            },
            (step: ToolStepView) => `${step.toolCallId}_${step.status}`,
          )
        }
        .width('100%')
        .padding({ left: 6, top: 2 })
      }
    }
    .width('100%')
    .alignItems(HorizontalAlign.Start)
  }

  build() {
    if (this.msg.role === 'user') {
      Column({ space: 4 }) {
        Column({ space: 6 }) {
          if (this.msg.attachments && this.msg.attachments.length > 0) {
            Flex({ wrap: FlexWrap.Wrap, space: { main: { value: 6, unit: 1 }, cross: { value: 4, unit: 1 } } }) {
              ForEach(
                this.msg.attachments,
                (att: MessageAttachmentView) => {
                  Row({ space: 4 }) {
                    PiBotIcon({
                      name: att.kind === 'image' ? 'image' : 'file',
                      iconColor: this.colors().onTone,
                      iconSize: 12,
                      iconStrokeWidth: 1.8,
                    })
                    Text(att.name)
                      .fontSize(11.5)
                      .fontColor(this.colors().onTone)
                      .maxLines(1)
                      .constraintSize({ maxWidth: 140 })
                      .textOverflow({ overflow: TextOverflow.Ellipsis })
                  }
                  .padding({ left: 8, right: 8, top: 3, bottom: 3 })
                  .borderRadius(8)
                  .backgroundColor('#33FFFFFF')
                  .onClick(() => {
                    if (this.onPreviewAttachment) {
                      this.onPreviewAttachment(this.msg.id, att);
                    }
                  })
                },
                (att: MessageAttachmentView, i: number) => `${i}_${att.name}`,
              )
            }
          }
          if (this.msg.text.length > 0) {
            Text(this.msg.text)
              .fontSize(15.5)
              .lineHeight(22)
              .fontColor(this.colors().onTone)
              .copyOption(CopyOptions.LocalDevice)
          }
        }
        .alignItems(HorizontalAlign.Start)
        .padding({ left: 14, right: 14, top: 10, bottom: 10 })
        .borderRadius({ topLeft: 18, topRight: 18, bottomLeft: 18, bottomRight: 6 })
        .backgroundColor(this.botAccent)
        .constraintSize({ maxWidth: '80%' })
        .onClick(() => {
          if (this.onSelectMessage) this.onSelectMessage(this.msg);
        })

        Row({ space: 6 }) {
          if (this.msg.status === 'queued') {
            PiBotIcon({
              name: 'clock',
              iconColor: this.colors().textSecondary,
              iconSize: 11,
              iconStrokeWidth: 1.8,
            })
            Text(t('queuedNote'))
              .fontSize(11)
              .fontColor(this.colors().textSecondary)
          } else if (this.msg.createdAt.length > 0) {
            Text(formatClockTime(this.msg.createdAt))
              .fontSize(10.5)
              .fontColor(this.colors().textSecondary)
          }
        }
      }
      .width('100%')
      .alignItems(HorizontalAlign.End)
    } else {
      Row({ space: 8 }) {
        BotAvatarView({
          look: this.botLook,
          avatarSize: 28,
        })

        Column({ space: 5 }) {
          Row({ space: 6 }) {
            if (this.kind === 'group') {
              Text(this.msg.senderName)
                .fontSize(12)
                .fontWeight(FontWeight.Medium)
                .fontColor(this.colors().textSecondary)
            }
            if (this.msg.createdAt.length > 0) {
              Text(formatClockTime(this.msg.createdAt))
                .fontSize(10.5)
                .fontColor(this.colors().textSecondary)
            }
          }

          if (this.msg.tools && this.msg.tools.length > 0) {
            this.toolStepsBuilder(this.msg.id, this.msg.tools);
          }

          if (this.msg.text.length > 0 || this.msg.status === 'streaming') {
            Column({ space: 6 }) {
              if (this.msg.text.length > 0) {
                MarkdownText({
                  content: this.msg.text,
                  textColor: this.colors().textPrimary,
                })
              }
              if (this.msg.status === 'streaming') {
                Row({ space: 6 }) {
                  LoadingProgress()
                    .width(14)
                    .height(14)
                    .color(this.botAccent)
                  Text(t('replying'))
                    .fontSize(11.5)
                    .fontColor(this.botAccent)
                }
                .alignItems(VerticalAlign.Center)
              }
            }
            .alignItems(HorizontalAlign.Start)
            .padding({ left: 14, right: 14, top: 10, bottom: 10 })
            .borderRadius({ topLeft: 18, topRight: 18, bottomRight: 18, bottomLeft: 6 })
            .backgroundColor(this.colors().card)
            .border({ width: 0.5, color: this.colors().border })
            .onClick(() => {
              if (this.onSelectMessage) this.onSelectMessage(this.msg);
            })
          }

          if (this.msg.attachments && this.msg.attachments.length > 0) {
            Flex({ wrap: FlexWrap.Wrap, space: { main: { value: 6, unit: 1 }, cross: { value: 6, unit: 1 } } }) {
              ForEach(
                this.msg.attachments,
                (att: MessageAttachmentView) => {
                  Row({ space: 6 }) {
                    PiBotIcon({
                      name: att.kind === 'image' ? 'image' : 'file',
                      iconColor: this.botAccent,
                      iconSize: 15,
                      iconStrokeWidth: 1.8,
                    })
                    Text(att.name)
                      .fontSize(12.5)
                      .fontColor(this.colors().textPrimary)
                      .maxLines(1)
                      .constraintSize({ maxWidth: 180 })
                      .textOverflow({ overflow: TextOverflow.Ellipsis })
                  }
                  .padding({ left: 10, right: 10, top: 6, bottom: 6 })
                  .borderRadius(12)
                  .backgroundColor(this.colors().card)
                  .border({ width: 1, color: this.colors().border })
                  .onClick(() => {
                    if (this.onPreviewAttachment) {
                      this.onPreviewAttachment(this.msg.id, att);
                    }
                  })
                },
                (att: MessageAttachmentView, i: number) => `${i}_${att.id ?? att.name}`,
              )
            }
          }

          if (this.msg.question) {
            this.questionCardBuilder(this.msg.id, this.msg.question)
          }

          if (this.msg.status === 'streaming') {
            Row({ space: 5 }) {
              Circle().width(6).height(6).fill(this.botAccent)
              Text(t('replying'))
                .fontSize(11.5)
                .fontColor(this.botAccent)
            }
          } else if (this.msg.status === 'failed') {
            Text(t('replyFailedLabel'))
              .fontSize(11.5)
              .fontColor(this.colors().danger)
          } else if (this.msg.runId && this.isOnline) {
            Row({ space: 4 }) {
              PiBotIcon({
                name: 'audit',
                iconColor: this.colors().textSecondary,
                iconSize: 12,
                iconStrokeWidth: 1.7,
              })
              Text(t('receiptLabel'))
                .fontSize(11.5)
                .fontColor(this.colors().textSecondary)
            }
            .padding({ left: 6, right: 8, top: 3, bottom: 3 })
            .borderRadius(8)
            .backgroundColor(this.colors().bubble)
            .onClick(() => {
              if (this.msg.runId && this.onOpenReceipt) {
                this.onOpenReceipt(this.msg.runId);
              }
            })
          }
        }
        .alignItems(HorizontalAlign.Start)
        .layoutWeight(1)
        .constraintSize({ maxWidth: '84%' })
      }
      .width('100%')
      .alignItems(VerticalAlign.Top)
    }
  }
}
