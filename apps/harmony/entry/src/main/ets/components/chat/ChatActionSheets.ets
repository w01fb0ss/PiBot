import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { PiBotStore } from '../../core/PiBotStore';
import {
  ChatControlsView,
  MessageView,
  TopicItemView,
  WorkplaceFolderView,
} from '../../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../../core/ThemeTokens';
import { t, t1 } from '../../core/I18n';
import { PiBotIcon } from '../PiBotIcon';

@Component
export struct ChatActionSheets {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @Prop activeSheet: string = 'none';
  @Prop conversationId: string = '';
  @Prop title: string = '';
  @Prop kind: 'bot' | 'group' = 'bot';
  @Prop isOnline: boolean = false;
  @Prop botAccent: string = '#7C5CFF';
  @Prop controls: ChatControlsView = {
    topicTitle: '',
    topics: [],
    folderId: 'home',
    folderName: '',
    isHomeFolder: true,
    folders: [],
    mode: 'execute',
    modeVersion: 0,
    yoloEnabled: false,
    planItems: [],
    changesRunId: '',
    changesFiles: [],
    browserOpen: false,
    browserTakeover: false,
  };
  @Prop selectedMessage: MessageView | null = null;

  onClose?: () => void;
  onSwitchSheet?: (sheet: string) => void;
  onOpenCheckpoints?: () => void;
  onOpenRunLogs?: () => void;
  onPickPhotos?: () => void;
  onPickFiles?: () => void;
  onCopyText?: (text: string) => void;
  onToast?: (msg: string) => void;

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private close(): void {
    if (this.onClose) this.onClose();
  }

  private toast(msg: string): void {
    if (this.onToast) this.onToast(msg);
  }

  @Builder
  private sheetActionRow(icon: string, label: string, onTap: () => void) {
    Row({ space: 12 }) {
      PiBotIcon({
        name: icon,
        iconColor: this.colors().textPrimary,
        iconSize: 19,
        iconStrokeWidth: 1.8,
      })
      Text(label)
        .fontSize(15.5)
        .fontColor(this.colors().textPrimary)
        .layoutWeight(1)
    }
    .width('100%')
    .padding({ left: 12, right: 12, top: 13, bottom: 13 })
    .borderRadius(12)
    .backgroundColor(this.colors().bubble)
    .onClick(onTap)
  }

  @Builder
  private modeOptionRow(
    mode: 'execute' | 'plan',
    title: string,
    desc: string,
    selected: boolean,
  ) {
    Row({ space: 10 }) {
      Column({ space: 3 }) {
        Text(title)
          .fontSize(15)
          .fontWeight(FontWeight.Bold)
          .fontColor(this.colors().textPrimary)
        Text(desc)
          .fontSize(12.5)
          .fontColor(this.colors().textSecondary)
      }
      .alignItems(HorizontalAlign.Start)
      .layoutWeight(1)

      if (selected) {
        PiBotIcon({
          name: 'check',
          iconColor: this.botAccent,
          iconSize: 18,
          iconStrokeWidth: 2.2,
        })
      }
    }
    .width('100%')
    .padding({ left: 12, right: 12, top: 12, bottom: 12 })
    .borderRadius(12)
    .backgroundColor(selected ? this.colors().bubble : Color.Transparent)
    .border({ width: 1, color: selected ? this.botAccent : this.colors().border })
    .onClick(async () => {
      this.close();
      if (!selected) {
        const ok = await PiBotStore.get().setExecutionMode(this.conversationId, mode);
        if (ok) this.toast(mode === 'plan' ? t('toastSwitchedToPlan') : t('toastSwitchedToExec'));
      }
    })
  }

  build() {
    Stack({ alignContent: Alignment.Bottom }) {
      Column()
        .width('100%')
        .height('100%')
        .backgroundColor('#66000000')
        .onClick(() => this.close())

      Column({ space: 12 }) {
        Column()
          .width(38)
          .height(4)
          .borderRadius(2)
          .backgroundColor(this.colors().border)

        if (this.activeSheet === 'topics') {
          Row() {
            Text(t('topicsTitle'))
              .fontSize(17)
              .fontWeight(FontWeight.Bold)
              .fontColor(this.colors().textPrimary)
            Blank()
            Button(t('newTopicBtn'))
              .height(32)
              .fontSize(13)
              .backgroundColor(this.botAccent)
              .fontColor(this.colors().onTone)
              .borderRadius(16)
              .padding({ left: 12, right: 12 })
              .onClick(async () => {
                this.close();
                const ok = await PiBotStore.get().createTopic(this.conversationId);
                if (ok) this.toast(t('toastTopicCreated'));
              })
          }
          .width('100%')

          if (this.controls.topics.length === 0) {
            Text(t('noOtherTopics'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 16, bottom: 16 })
          } else {
            Scroll() {
              Column({ space: 6 }) {
                ForEach(
                  this.controls.topics,
                  (topic: TopicItemView) => {
                    Row({ space: 10 }) {
                      Text(`# ${topic.title || t('untitledTopic')}`)
                        .fontSize(15)
                        .fontWeight(topic.isCurrent ? FontWeight.Bold : FontWeight.Normal)
                        .fontColor(this.colors().textPrimary)
                        .maxLines(1)
                        .textOverflow({ overflow: TextOverflow.Ellipsis })
                        .layoutWeight(1)
                      if (topic.isCurrent) {
                        PiBotIcon({
                          name: 'check',
                          iconColor: this.botAccent,
                          iconSize: 18,
                          iconStrokeWidth: 2.2,
                        })
                      }
                    }
                    .width('100%')
                    .padding({ left: 12, right: 12, top: 12, bottom: 12 })
                    .borderRadius(12)
                    .backgroundColor(topic.isCurrent ? this.colors().bubble : Color.Transparent)
                    .onClick(async () => {
                      this.close();
                      if (!topic.isCurrent) {
                        const ok = await PiBotStore.get().switchTopic(this.conversationId, topic.id);
                        if (ok) this.toast(t('toastTopicSwitched'));
                      }
                    })
                  },
                  (topic: TopicItemView) => `${topic.id}_${topic.isCurrent}`,
                )
              }
            }
            .constraintSize({ maxHeight: 320 })
            .width('100%')
          }
        } else if (this.activeSheet === 'more') {
          Text(t('moreActionsTitle'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')

          this.sheetActionRow('refresh', t('refreshMessagesAction'), () => {
            this.close();
            PiBotStore.get().loadHistory(this.conversationId);
            PiBotStore.get().loadChatControls(this.conversationId);
            this.toast(t('toastRefreshed'));
          })

          this.sheetActionRow('message', t('switchTopicAction'), () => {
            if (this.onSwitchSheet) this.onSwitchSheet('topics');
          })

          if (this.kind === 'group') {
            this.sheetActionRow('settings', t('groupSettings'), () => {
              this.close();
              router.pushUrl({
                url: 'pages/GroupSettingsPage',
                params: { groupId: this.conversationId, name: this.title },
              });
            })
          }

          if (this.kind === 'bot') {
            this.sheetActionRow('settings', t('botSettings'), () => {
              this.close();
              router.pushUrl({
                url: 'pages/BotSettingsPage',
                params: { botId: this.conversationId, name: this.title },
              });
            })
            this.sheetActionRow('archive', t('compactContextAction'), async () => {
              this.close();
              this.toast(t('toastCompacting'));
              const ok = await PiBotStore.get().compactTopic(this.conversationId);
              this.toast(ok ? t('toastCompacted') : t('toastCompactFailed'));
            })
            this.sheetActionRow('refresh', t('checkpointsAction'), () => {
              if (this.onOpenCheckpoints) this.onOpenCheckpoints();
            })
            this.sheetActionRow('terminal', t('runLogsAction'), () => {
              if (this.onOpenRunLogs) this.onOpenRunLogs();
            })
          }
        } else if (this.activeSheet === 'folder') {
          Text(t('workFolderLabel'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')

          Scroll() {
            Column({ space: 6 }) {
              Row({ space: 10 }) {
                PiBotIcon({
                  name: 'home',
                  iconColor: this.colors().textPrimary,
                  iconSize: 18,
                  iconStrokeWidth: 1.8,
                })
                Text(t('botFolderDefault'))
                  .fontSize(15)
                  .fontWeight(this.controls.isHomeFolder ? FontWeight.Bold : FontWeight.Normal)
                  .fontColor(this.colors().textPrimary)
                  .layoutWeight(1)
                if (this.controls.isHomeFolder) {
                  PiBotIcon({
                    name: 'check',
                    iconColor: this.botAccent,
                    iconSize: 18,
                    iconStrokeWidth: 2.2,
                  })
                }
              }
              .width('100%')
              .padding({ left: 12, right: 12, top: 12, bottom: 12 })
              .borderRadius(12)
              .backgroundColor(this.controls.isHomeFolder ? this.colors().bubble : Color.Transparent)
              .onClick(async () => {
                this.close();
                const ok = await PiBotStore.get().setWorkplaceFolder(this.conversationId, 'home');
                if (ok) this.toast(t('toastSwitchedBotFolder'));
              })

              ForEach(
                this.controls.folders,
                (folder: WorkplaceFolderView) => {
                  Row({ space: 10 }) {
                    PiBotIcon({
                      name: 'folder',
                      iconColor: this.colors().textPrimary,
                      iconSize: 18,
                      iconStrokeWidth: 1.8,
                    })
                    Column({ space: 2 }) {
                      Text(folder.name)
                        .fontSize(15)
                        .fontWeight(
                          this.controls.folderId === folder.id ? FontWeight.Bold : FontWeight.Normal,
                        )
                        .fontColor(this.colors().textPrimary)
                        .maxLines(1)
                        .textOverflow({ overflow: TextOverflow.Ellipsis })
                      if (folder.path) {
                        Text(folder.path)
                          .fontSize(11.5)
                          .fontColor(this.colors().textSecondary)
                          .maxLines(1)
                          .textOverflow({ overflow: TextOverflow.Ellipsis })
                      }
                    }
                    .alignItems(HorizontalAlign.Start)
                    .layoutWeight(1)
                    if (this.controls.folderId === folder.id) {
                      PiBotIcon({
                        name: 'check',
                        iconColor: this.botAccent,
                        iconSize: 18,
                        iconStrokeWidth: 2.2,
                      })
                    }
                  }
                  .width('100%')
                  .padding({ left: 12, right: 12, top: 10, bottom: 10 })
                  .borderRadius(12)
                  .backgroundColor(
                    this.controls.folderId === folder.id ? this.colors().bubble : Color.Transparent,
                  )
                  .onClick(async () => {
                    this.close();
                    const ok = await PiBotStore.get().setWorkplaceFolder(this.conversationId, folder.id);
                    if (ok) this.toast(t1('toastSwitchedFolder', 'name', folder.name));
                  })
                },
                (folder: WorkplaceFolderView) => folder.id,
              )
            }
          }
          .constraintSize({ maxHeight: 300 })
          .width('100%')
        } else if (this.activeSheet === 'yolo') {
          Row() {
            Column({ space: 4 }) {
              Text(t('yoloModeTitle'))
                .fontSize(17)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
              Text(t('yoloModeDesc'))
                .fontSize(13)
                .lineHeight(18)
                .fontColor(this.colors().textSecondary)
            }
            .alignItems(HorizontalAlign.Start)
            .layoutWeight(1)

            Toggle({ type: ToggleType.Switch, isOn: this.controls.yoloEnabled })
              .selectedColor(this.colors().approvalsTint.fill)
              .onChange(async (isOn: boolean) => {
                if (isOn !== this.controls.yoloEnabled) {
                  await PiBotStore.get().setYoloEnabled(this.conversationId, isOn);
                  this.toast(isOn ? t('toastYoloOn') : t('toastYoloOff'));
                }
              })
          }
          .width('100%')
          .padding({ top: 4, bottom: 8 })
        } else if (this.activeSheet === 'plus') {
          Text(t('addAttachmentTitle'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')

          this.sheetActionRow('image', t('photosAndVideosAction'), () => {
            if (this.onPickPhotos) this.onPickPhotos();
          })
          this.sheetActionRow('file', t('pickFileAction'), () => {
            if (this.onPickFiles) this.onPickFiles();
          })
        } else if (this.activeSheet === 'mode') {
          Text(t('sendModeTitle'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')

          this.modeOptionRow(
            'execute',
            t('execModeLabel'),
            t('chatExecModeDesc'),
            this.controls.mode === 'execute',
          )
          this.modeOptionRow(
            'plan',
            t('planModeLabel'),
            t('chatPlanModeDesc'),
            this.controls.mode === 'plan',
          )
        } else if (this.activeSheet === 'message' && this.selectedMessage) {
          Text(t('messageActionsTitle'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')

          this.sheetActionRow('copy', t('copyFullTextAction'), () => {
            const txt = this.selectedMessage?.text ?? '';
            this.close();
            if (txt && this.onCopyText) this.onCopyText(txt);
          })

          if (this.kind === 'bot' && this.selectedMessage.role === 'user' && this.isOnline) {
            this.sheetActionRow('refresh', t('retryFromMessageAction'), async () => {
              const targetId = this.selectedMessage?.id ?? '';
              this.close();
              if (targetId) {
                const ok = await PiBotStore.get().retryFromMessage(this.conversationId, targetId);
                this.toast(ok ? t('toastResent') : t('toastRetryUnsupported'));
              }
            })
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
