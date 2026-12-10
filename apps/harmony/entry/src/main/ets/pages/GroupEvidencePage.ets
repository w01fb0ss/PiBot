import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { PiBotIcon } from '../components/PiBotIcon';
import { getLanguage, t } from '../core/I18n';
import { PiBotStore } from '../core/PiBotStore';
import {
  GroupEvidenceItemView,
} from '../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';

interface GroupEvidenceParams {
  groupId: string;
  groupName?: string;
  workflowRunId: string;
  stepId?: string;
}

@Entry
@Component
struct GroupEvidencePage {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @StorageProp('statusBarHeightVp') statusBarHeight: number = 38;
  @State uiLang: 'zh' | 'en' = getLanguage();
  @State groupId: string = '';
  @State groupName: string = '';
  @State workflowRunId: string = '';
  @State stepId: string = 'step-1';
  @State items: Array<GroupEvidenceItemView> = [];
  @State thumbs: Record<string, string> = {};
  @State loading: boolean = false;
  @State busy: boolean = false;
  @State toastText: string = '';

  private toastTimer: number = -1;

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private tr(key: string): string {
    return t(key, this.uiLang);
  }

  private showToast(msg: string): void {
    this.toastText = msg;
    if (this.toastTimer >= 0) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastText = '';
      this.toastTimer = -1;
    }, 2200);
  }

  aboutToAppear(): void {
    this.uiLang = getLanguage();
    const params = router.getParams() as GroupEvidenceParams | undefined;
    if (params) {
      this.groupId = params.groupId;
      this.groupName = params.groupName ?? '';
      this.workflowRunId = params.workflowRunId;
      if (params.stepId) this.stepId = params.stepId;
    }
    this.loadEvidence();
  }

  aboutToDisappear(): void {
    if (this.toastTimer >= 0) clearTimeout(this.toastTimer);
  }

  private async loadEvidence(): Promise<void> {
    if (!this.groupId || !this.workflowRunId) return;
    this.loading = true;
    try {
      this.items = await PiBotStore.get().listGroupEvidence(
        this.groupId,
        this.workflowRunId,
        this.stepId,
      );
    } finally {
      this.loading = false;
    }
  }

  private async loadThumb(shotId: string): Promise<void> {
    if (this.thumbs[shotId]) return;
    const dataUrl = await PiBotStore.get().readGroupEvidenceThumbnail(
      this.groupId,
      this.workflowRunId,
      this.stepId,
      shotId,
    );
    if (dataUrl) {
      const next: Record<string, string> = {};
      const keys = Object.keys(this.thumbs);
      for (let i = 0; i < keys.length; i++) {
        next[keys[i]] = this.thumbs[keys[i]];
      }
      next[shotId] = dataUrl;
      this.thumbs = next;
    }
  }

  private async resolveStep(action: 'retry' | 'accept'): Promise<void> {
    if (this.busy || !this.groupId || !this.workflowRunId) return;
    this.busy = true;
    try {
      const ok = await PiBotStore.get().resolveGroupWorkflow(
        this.groupId,
        this.workflowRunId,
        this.stepId,
        action,
      );
      this.showToast(ok ? this.tr('toastWorkflowRetried') : this.tr('toastWorkflowFailed'));
      if (ok) router.back();
    } finally {
      this.busy = false;
    }
  }

  build() {
    Stack({ alignContent: Alignment.Bottom }) {
      Column() {
        Row({ space: 10 }) {
          Button({ type: ButtonType.Circle }) {
            PiBotIcon({
              name: 'back',
              iconColor: this.colors().textPrimary,
              iconSize: 20,
              iconStrokeWidth: 2,
            })
          }
          .width(36)
          .height(36)
          .backgroundColor(Color.Transparent)
          .onClick(() => router.back())

          Column({ space: 2 }) {
            Text(this.tr('evidenceTitle'))
              .fontSize(17)
              .fontWeight(FontWeight.Bold)
              .fontColor(this.colors().textPrimary)
            if (this.groupName.length > 0) {
              Text(this.groupName)
                .fontSize(12)
                .fontColor(this.colors().textSecondary)
            }
          }
          .alignItems(HorizontalAlign.Start)
          .layoutWeight(1)
        }
        .width('100%')
        .padding({ left: 10, right: 16, top: this.statusBarHeight + 6, bottom: 10 })
        .backgroundColor(this.colors().card)
        .border({ width: { bottom: 0.5 }, color: this.colors().border })

        Scroll() {
          Column({ space: 12 }) {
            if (this.loading) {
              Text(this.tr('loading'))
                .fontSize(13.5)
                .fontColor(this.colors().textSecondary)
                .padding({ top: 24 })
            } else if (this.items.length === 0) {
              Text(this.tr('evidenceEmpty'))
                .fontSize(14)
                .fontColor(this.colors().textSecondary)
                .padding({ top: 24 })
            } else {
              ForEach(
                this.items,
                (item: GroupEvidenceItemView) => {
                  Column({ space: 10 }) {
                    Row({ space: 8 }) {
                      Text(item.label)
                        .fontSize(14.5)
                        .fontWeight(FontWeight.Medium)
                        .fontColor(this.colors().textPrimary)
                        .layoutWeight(1)
                      Text(
                        item.status === 'pass'
                          ? this.tr('evidencePass')
                          : item.status === 'fail'
                            ? this.tr('evidenceFail')
                            : this.tr('evidenceUnverified'),
                      )
                        .fontSize(11.5)
                        .fontColor(
                          item.status === 'pass'
                            ? this.colors().ok
                            : item.status === 'fail'
                              ? this.colors().danger
                              : this.colors().warning,
                        )
                        .padding({ left: 8, right: 8, top: 2, bottom: 2 })
                        .borderRadius(8)
                        .backgroundColor(
                          item.status === 'pass'
                            ? this.colors().okBg
                            : item.status === 'fail'
                              ? this.colors().dangerBg
                              : this.colors().bubble,
                        )
                    }
                    .width('100%')

                    if (item.screenshotIds.length > 0) {
                      ForEach(item.screenshotIds, (shotId: string) => {
                        if (this.thumbs[shotId]) {
                          Image(this.thumbs[shotId])
                            .width('100%')
                            .height(180)
                            .objectFit(ImageFit.Contain)
                            .borderRadius(12)
                            .backgroundColor(this.colors().canvasBg)
                        } else {
                          Button(this.tr('evidenceLoadShot'))
                            .height(34)
                            .fontSize(12.5)
                            .backgroundColor(this.colors().bubble)
                            .fontColor(this.colors().textPrimary)
                            .borderRadius(17)
                            .onClick(() => this.loadThumb(shotId))
                        }
                      })
                    }
                  }
                  .width('100%')
                  .padding(14)
                  .borderRadius(16)
                  .backgroundColor(this.colors().card)
                  .border({ width: 0.5, color: this.colors().border })
                },
                (item: GroupEvidenceItemView) => item.id,
              )
            }
          }
          .width('100%')
          .padding({ left: 16, right: 16, top: 12, bottom: 24 })
        }
        .layoutWeight(1)
        .width('100%')

        Row({ space: 10 }) {
          Button(this.tr('evidenceRetryStep'))
            .layoutWeight(1)
            .height(44)
            .fontSize(14)
            .enabled(!this.busy)
            .backgroundColor(this.colors().bubble)
            .fontColor(this.colors().textPrimary)
            .borderRadius(22)
            .onClick(() => this.resolveStep('retry'))
          Button(this.tr('evidenceAcceptStep'))
            .layoutWeight(1)
            .height(44)
            .fontSize(14)
            .enabled(!this.busy)
            .backgroundColor(this.colors().ok)
            .fontColor(this.colors().onTone)
            .borderRadius(22)
            .onClick(() => this.resolveStep('accept'))
        }
        .width('100%')
        .padding({ left: 16, right: 16, top: 10, bottom: 24 })
        .backgroundColor(this.colors().card)
        .border({ width: { top: 0.5 }, color: this.colors().border })
      }
      .width('100%')
      .height('100%')
      .backgroundColor(this.colors().bg)

      if (this.toastText.length > 0) {
        Text(this.toastText)
          .fontSize(13)
          .fontColor(this.colors().onTone)
          .backgroundColor(this.colors().toastBg)
          .padding({ left: 16, right: 16, top: 8, bottom: 8 })
          .borderRadius(18)
          .margin({ bottom: 84 })
      }
    }
    .width('100%')
    .height('100%')
  }
}
