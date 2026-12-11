import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { ChatControlsView } from '../../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../../core/ThemeTokens';
import { t, t1, t2 } from '../../core/I18n';
import { PiBotIcon } from '../PiBotIcon';

@Component
export struct ChatControlStrip {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @Prop conversationId: string = '';
  @Prop title: string = '';
  @Prop kind: 'bot' | 'group' = 'bot';
  @Prop topicId: string = '';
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

  onOpenSheet?: (sheet: 'folder' | 'plan' | 'changes' | 'yolo') => void;

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private folderChipLabel(): string {
    if (this.controls.isHomeFolder) {
      return this.controls.folderName || t('botFolderDefault');
    }
    return this.controls.folderName || t('workFolderLabel');
  }

  private planDoneCount(): number {
    return this.controls.planItems.filter((item) => item.status === 'done').length;
  }

  build() {
    Scroll() {
      Row({ space: 8 }) {
        if (this.kind === 'bot') {
          Row({ space: 5 }) {
            PiBotIcon({
              name: 'folder',
              iconColor: this.colors().textSecondary,
              iconSize: 14,
              iconStrokeWidth: 1.7,
            })
            Text(this.folderChipLabel())
              .fontSize(12.5)
              .fontColor(this.colors().textPrimary)
              .maxLines(1)
            PiBotIcon({
              name: 'chevron',
              iconColor: this.colors().textSecondary,
              iconSize: 12,
              iconStrokeWidth: 1.8,
            })
          }
          .height(30)
          .padding({ left: 10, right: 8 })
          .borderRadius(15)
          .backgroundColor(this.colors().card)
          .border({ width: 1, color: this.colors().border })
          .onClick(() => {
            if (this.onOpenSheet) this.onOpenSheet('folder');
          })
        }

        if (this.controls.planItems.length > 0) {
          Row({ space: 5 }) {
            PiBotIcon({
              name: 'audit',
              iconColor: this.botAccent,
              iconSize: 14,
              iconStrokeWidth: 1.7,
            })
            Text(t2('planProgressChip', 'done', this.planDoneCount(), 'total', this.controls.planItems.length))
              .fontSize(12.5)
              .fontWeight(FontWeight.Medium)
              .fontColor(this.botAccent)
          }
          .height(30)
          .padding({ left: 10, right: 10 })
          .borderRadius(15)
          .backgroundColor(this.colors().card)
          .border({ width: 1, color: this.botAccent })
          .onClick(() => {
            if (this.onOpenSheet) this.onOpenSheet('plan');
          })
        }

        Row({ space: 5 }) {
          PiBotIcon({
            name: 'file',
            iconColor: this.controls.changesFiles.length > 0 ? this.colors().accent : this.colors().textSecondary,
            iconSize: 14,
            iconStrokeWidth: 1.7,
          })
          Text(
            this.controls.changesFiles.length > 0
              ? t1('changesCountChip', 'count', this.controls.changesFiles.length)
              : t('changesChip'),
          )
            .fontSize(12.5)
            .fontColor(
              this.controls.changesFiles.length > 0 ? this.colors().accent : this.colors().textPrimary,
            )
        }
        .height(30)
        .padding({ left: 10, right: 10 })
        .borderRadius(15)
        .backgroundColor(
          this.controls.changesFiles.length > 0 ? this.colors().accentBg : this.colors().card,
        )
        .border({
          width: 1,
          color: this.controls.changesFiles.length > 0 ? this.colors().accent : this.colors().border,
        })
        .onClick(() => {
          if (this.onOpenSheet) this.onOpenSheet('changes');
        })

        if (this.kind === 'bot' && this.controls.browserOpen) {
          Row({ space: 5 }) {
            PiBotIcon({
              name: 'globe',
              iconColor: this.controls.browserTakeover
                ? this.colors().approvalsTint.ink
                : this.colors().accent,
              iconSize: 14,
              iconStrokeWidth: 1.7,
            })
            Text(this.controls.browserTakeover ? t('browserTakeoverChip') : t('browserChip'))
              .fontSize(12.5)
              .fontWeight(FontWeight.Medium)
              .fontColor(
                this.controls.browserTakeover
                  ? this.colors().approvalsTint.ink
                  : this.colors().accent,
              )
          }
          .height(30)
          .padding({ left: 10, right: 10 })
          .borderRadius(15)
          .backgroundColor(
            this.controls.browserTakeover
              ? this.colors().approvalsTint.washTop
              : this.colors().accentBg,
          )
          .border({
            width: 1,
            color: this.controls.browserTakeover
              ? this.colors().approvalsTint.fill
              : this.colors().accent,
          })
          .onClick(() => {
            router.pushUrl({
              url: 'pages/BrowserPage',
              params: {
                botId: this.conversationId,
                botName: this.title,
                topicId: this.topicId || undefined,
              },
            });
          })
        }

        if (this.kind === 'bot') {
          Row({ space: 5 }) {
            Text(this.controls.yoloEnabled ? t('yoloOnChip') : t('yoloOffChip'))
              .fontSize(12.5)
              .fontWeight(this.controls.yoloEnabled ? FontWeight.Medium : FontWeight.Normal)
              .fontColor(
                this.controls.yoloEnabled
                  ? this.colors().approvalsTint.ink
                  : this.colors().textPrimary,
              )
          }
          .height(30)
          .padding({ left: 10, right: 10 })
          .borderRadius(15)
          .backgroundColor(
            this.controls.yoloEnabled ? this.colors().approvalsTint.washTop : this.colors().card,
          )
          .border({
            width: 1,
            color: this.controls.yoloEnabled ? this.colors().approvalsTint.fill : this.colors().border,
          })
          .onClick(() => {
            if (this.onOpenSheet) this.onOpenSheet('yolo');
          })
        }
      }
      .padding({ left: 12, right: 12, top: 8, bottom: 8 })
    }
    .scrollable(ScrollDirection.Horizontal)
    .scrollBar(BarState.Off)
    .align(Alignment.Start)
    .width('100%')
    .backgroundColor(this.colors().bg)
    .border({ width: { bottom: 0.5 }, color: this.colors().border })
  }
}
