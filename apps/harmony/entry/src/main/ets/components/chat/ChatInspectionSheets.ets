import { ConfigurationConstant } from '@kit.AbilityKit';
import { PiBotStore } from '../../core/PiBotStore';
import {
  AuditEntryView,
  BackgroundCommandView,
  ChangedFileView,
  ChatControlsView,
  CheckpointView,
  PlanStepView,
  RunReceiptView,
} from '../../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../../core/ThemeTokens';
import { t, t1, t2 } from '../../core/I18n';
import { PiBotIcon } from '../PiBotIcon';

@Component
export struct ChatInspectionSheets {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @Prop activeSheet: string = 'none';
  @Prop conversationId: string = '';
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
  @Prop checkpoints: Array<CheckpointView> = [];
  @Prop loadingCheckpoints: boolean = false;
  @Prop bgCommands: Array<BackgroundCommandView> = [];
  @Prop auditEntries: Array<AuditEntryView> = [];
  @Prop loadingRunLogs: boolean = false;
  @Prop activeReceipt: RunReceiptView | null = null;
  @Prop loadingReceipt: boolean = false;
  @Prop diffFilePath: string = '';
  @Prop diffLines: Array<string> = [];
  @Prop loadingDiff: boolean = false;

  @State runLogTab: 'commands' | 'audit' = 'commands';

  onClose?: () => void;
  onOpenFileDiff?: (filePath: string) => void;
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

  private planDoneCount(): number {
    return this.controls.planItems.filter((item) => item.status === 'done').length;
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

        if (this.activeSheet === 'run_logs') {
          Text(t('runLogsTitle'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')
          Row({ space: 8 }) {
            Button(t('bgCommandsTab'))
              .layoutWeight(1)
              .height(32)
              .fontSize(12.5)
              .borderRadius(16)
              .backgroundColor(
                this.runLogTab === 'commands' ? this.colors().accent : this.colors().bubble,
              )
              .fontColor(
                this.runLogTab === 'commands' ? this.colors().onTone : this.colors().textPrimary,
              )
              .onClick(() => {
                this.runLogTab = 'commands';
              })
            Button(t('auditLogTab'))
              .layoutWeight(1)
              .height(32)
              .fontSize(12.5)
              .borderRadius(16)
              .backgroundColor(
                this.runLogTab === 'audit' ? this.colors().accent : this.colors().bubble,
              )
              .fontColor(
                this.runLogTab === 'audit' ? this.colors().onTone : this.colors().textPrimary,
              )
              .onClick(() => {
                this.runLogTab = 'audit';
              })
          }
          .width('100%')

          if (this.loadingRunLogs) {
            Text(t('loading'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 14, bottom: 14 })
          } else if (this.runLogTab === 'commands') {
            if (this.bgCommands.length === 0) {
              Text(t('noRunLogs'))
                .fontSize(13.5)
                .fontColor(this.colors().textSecondary)
                .padding({ top: 14, bottom: 14 })
            } else {
              Scroll() {
                Column({ space: 8 }) {
                  ForEach(
                    this.bgCommands,
                    (cmd: BackgroundCommandView) => {
                      Column({ space: 4 }) {
                        Text(cmd.command)
                          .fontSize(13)
                          .fontColor(this.colors().textPrimary)
                          .maxLines(2)
                          .textOverflow({ overflow: TextOverflow.Ellipsis })
                          .width('100%')
                        Text(`${cmd.status} · ${cmd.startedAt.slice(0, 16).replace('T', ' ')}`)
                          .fontSize(11.5)
                          .fontColor(this.colors().textSecondary)
                          .width('100%')
                      }
                      .width('100%')
                      .padding(10)
                      .borderRadius(10)
                      .backgroundColor(this.colors().bubble)
                    },
                    (cmd: BackgroundCommandView) => cmd.id,
                  )
                }
              }
              .constraintSize({ maxHeight: 300 })
              .width('100%')
            }
          } else {
            if (this.auditEntries.length === 0) {
              Text(t('noRunLogs'))
                .fontSize(13.5)
                .fontColor(this.colors().textSecondary)
                .padding({ top: 14, bottom: 14 })
            } else {
              Scroll() {
                Column({ space: 8 }) {
                  ForEach(
                    this.auditEntries,
                    (entry: AuditEntryView) => {
                      Column({ space: 4 }) {
                        Text(entry.summary)
                          .fontSize(13)
                          .fontColor(this.colors().textPrimary)
                          .maxLines(2)
                          .textOverflow({ overflow: TextOverflow.Ellipsis })
                          .width('100%')
                        Text(`${entry.outcome} · ${entry.at.slice(0, 16).replace('T', ' ')}`)
                          .fontSize(11.5)
                          .fontColor(this.colors().textSecondary)
                          .width('100%')
                      }
                      .width('100%')
                      .padding(10)
                      .borderRadius(10)
                      .backgroundColor(this.colors().bubble)
                    },
                    (entry: AuditEntryView) => entry.id,
                  )
                }
              }
              .constraintSize({ maxHeight: 300 })
              .width('100%')
            }
          }
        } else if (this.activeSheet === 'checkpoints') {
          Text(t('checkpointsTitle'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')
          if (this.loadingCheckpoints) {
            Text(t('loading'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 14, bottom: 14 })
          } else if (this.checkpoints.length === 0) {
            Text(t('noCheckpointsAvailable'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 14, bottom: 14 })
          } else {
            Scroll() {
              Column({ space: 8 }) {
                ForEach(
                  this.checkpoints,
                  (cp: CheckpointView) => {
                    Row({ space: 10 }) {
                      Column({ space: 2 }) {
                        Text(cp.label)
                          .fontSize(14)
                          .fontWeight(FontWeight.Medium)
                          .fontColor(this.colors().textPrimary)
                        Text(`${cp.createdAt.slice(0, 16).replace('T', ' ')} · ${t1('changedFilesCountFmt', 'count', cp.fileCount)}`)
                          .fontSize(12)
                          .fontColor(this.colors().textSecondary)
                      }
                      .alignItems(HorizontalAlign.Start)
                      .layoutWeight(1)

                      Button(t('restoreBtn'))
                        .height(30)
                        .fontSize(12)
                        .backgroundColor(this.colors().accentBg)
                        .fontColor(this.colors().accent)
                        .borderRadius(15)
                        .padding({ left: 12, right: 12 })
                        .onClick(async () => {
                          const ok = await PiBotStore.get().restoreCheckpoint(cp.id);
                          this.close();
                          this.toast(ok ? t('toastCheckpointRestored') : t('toastCheckpointRestoreFailed'));
                          if (ok) {
                            PiBotStore.get().loadChatControls(this.conversationId);
                          }
                        })
                    }
                    .width('100%')
                    .padding(12)
                    .borderRadius(12)
                    .backgroundColor(this.colors().bubble)
                  },
                  (cp: CheckpointView) => cp.id,
                )
              }
            }
            .constraintSize({ maxHeight: 320 })
            .width('100%')
          }
        } else if (this.activeSheet === 'plan') {
          Text(t2('planProgressTitle', 'done', this.planDoneCount(), 'total', this.controls.planItems.length))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')

          if (this.controls.planItems.length === 0) {
            Text(t('noPlanSteps'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 14, bottom: 14 })
          } else {
            Scroll() {
              Column({ space: 8 }) {
                ForEach(
                  this.controls.planItems,
                  (step: PlanStepView) => {
                    Column({ space: 6 }) {
                      Row({ space: 10 }) {
                        PiBotIcon({
                          name:
                            step.status === 'done'
                              ? 'check'
                              : step.status === 'in_progress'
                                ? 'clock'
                                : 'dot',
                          iconColor:
                            step.status === 'done'
                              ? this.colors().ok
                              : step.status === 'in_progress'
                                ? this.botAccent
                                : this.colors().textSecondary,
                          iconSize: 16,
                          iconStrokeWidth: 2,
                        })
                        Text(step.title)
                          .fontSize(14)
                          .lineHeight(20)
                          .fontColor(
                            step.status === 'done'
                              ? this.colors().textSecondary
                              : this.colors().textPrimary,
                          )
                          .layoutWeight(1)
                      }
                      .width('100%')

                      if (step.files && step.files.length > 0) {
                        Flex({
                          wrap: FlexWrap.Wrap,
                          space: { main: { value: 6, unit: 1 }, cross: { value: 4, unit: 1 } },
                        }) {
                          ForEach(
                            step.files,
                            (fname: string) => {
                              Row({ space: 4 }) {
                                PiBotIcon({
                                  name: 'file',
                                  iconColor: this.colors().accent,
                                  iconSize: 11,
                                  iconStrokeWidth: 1.8,
                                })
                                Text(fname)
                                  .fontSize(11.5)
                                  .fontColor(this.colors().textSecondary)
                                  .maxLines(1)
                                  .textOverflow({ overflow: TextOverflow.Ellipsis })
                              }
                              .padding({ left: 7, right: 7, top: 2, bottom: 2 })
                              .borderRadius(8)
                              .backgroundColor(this.colors().card)
                            },
                            (fname: string, idx: number) => `${idx}_${fname}`,
                          )
                        }
                        .width('100%')
                        .padding({ left: 26 })
                      }
                    }
                    .width('100%')
                    .padding({ left: 10, right: 10, top: 8, bottom: 8 })
                    .borderRadius(10)
                    .backgroundColor(this.colors().bubble)
                  },
                  (step: PlanStepView) => `${step.id}_${step.status}`,
                )
              }
            }
            .constraintSize({ maxHeight: 320 })
            .width('100%')
          }
        } else if (this.activeSheet === 'receipt') {
          Text(t('receiptLabel'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')

          if (this.loadingReceipt) {
            Text(t('loadingReceipt'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 16, bottom: 16 })
          } else if (!this.activeReceipt) {
            Text(t('noReceiptAvailable'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 16, bottom: 16 })
          } else {
            Column({ space: 8 }) {
              Row() {
                Text(t('statusFieldLabel'))
                  .fontSize(14)
                  .fontColor(this.colors().textSecondary)
                Blank()
                Text(this.activeReceipt.status)
                  .fontSize(14)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(this.colors().ok)
              }
              .width('100%')

              if (this.activeReceipt.durationMs > 0) {
                Row() {
                  Text(t('durationFieldLabel'))
                    .fontSize(14)
                    .fontColor(this.colors().textSecondary)
                  Blank()
                  Text(`${(this.activeReceipt.durationMs / 1000).toFixed(1)} s`)
                    .fontSize(14)
                    .fontColor(this.colors().textPrimary)
                }
                .width('100%')
              }

              Row() {
                Text(t('toolCallsFieldLabel'))
                  .fontSize(14)
                  .fontColor(this.colors().textSecondary)
                Blank()
                Text(t1('toolCallsCountFmt', 'count', this.activeReceipt.toolCount))
                  .fontSize(14)
                  .fontColor(this.colors().textPrimary)
              }
              .width('100%')

              Row() {
                Text(t('changedFilesFieldLabel'))
                  .fontSize(14)
                  .fontColor(this.colors().textSecondary)
                Blank()
                Text(t1('changedFilesCountFmt', 'count', this.activeReceipt.filesChanged))
                  .fontSize(14)
                  .fontColor(this.colors().textPrimary)
              }
              .width('100%')

              if (this.activeReceipt.tokens > 0) {
                Row() {
                  Text(t('tokenUsageFieldLabel'))
                    .fontSize(14)
                    .fontColor(this.colors().textSecondary)
                  Blank()
                  Text(`${this.activeReceipt.tokens}`)
                    .fontSize(14)
                    .fontColor(this.colors().textPrimary)
                }
                .width('100%')
              }

              if (this.activeReceipt.summary.length > 0) {
                Text(this.activeReceipt.summary)
                  .fontSize(13)
                  .lineHeight(19)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')
                  .padding({ top: 4 })
              }
            }
            .width('100%')
            .padding(14)
            .borderRadius(14)
            .backgroundColor(this.colors().bubble)
          }
        } else if (this.activeSheet === 'changes') {
          Text(t('turnFileChangesTitle'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')

          if (this.controls.changesFiles.length === 0) {
            Text(t('noTurnFileChanges'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 14, bottom: 14 })
          } else {
            Scroll() {
              Column({ space: 6 }) {
                ForEach(
                  this.controls.changesFiles,
                  (file: ChangedFileView) => {
                    Column({ space: 6 }) {
                      Row({ space: 8 }) {
                        PiBotIcon({
                          name: 'file',
                          iconColor: this.colors().accent,
                          iconSize: 15,
                          iconStrokeWidth: 1.8,
                        })
                        Text(file.path)
                          .fontSize(13)
                          .fontFamily('monospace')
                          .fontColor(this.colors().textPrimary)
                          .maxLines(1)
                          .textOverflow({ overflow: TextOverflow.Ellipsis })
                          .layoutWeight(1)
                        if (file.additions > 0) {
                          Text(`+${file.additions}`)
                            .fontSize(11.5)
                            .fontWeight(FontWeight.Medium)
                            .fontColor(this.colors().ok)
                        }
                        if (file.deletions > 0) {
                          Text(`-${file.deletions}`)
                            .fontSize(11.5)
                            .fontWeight(FontWeight.Medium)
                            .fontColor(this.colors().danger)
                        }
                      }
                      .width('100%')

                      if (this.diffFilePath === file.path) {
                        if (this.loadingDiff) {
                          Text(t('loadingDiff'))
                            .fontSize(12)
                            .fontColor(this.colors().textSecondary)
                            .width('100%')
                        } else if (this.diffLines.length === 0) {
                          Text(t('noDiffContent'))
                            .fontSize(12)
                            .fontColor(this.colors().textSecondary)
                            .width('100%')
                        } else {
                          Column({ space: 1 }) {
                            ForEach(
                              this.diffLines,
                              (line: string) => {
                                Text(line)
                                  .fontSize(11.5)
                                  .fontFamily('monospace')
                                  .lineHeight(16)
                                  .fontColor(
                                    line.startsWith('+')
                                      ? this.colors().ok
                                      : line.startsWith('-')
                                        ? this.colors().danger
                                        : this.colors().textSecondary,
                                  )
                                  .width('100%')
                              },
                              (line: string, idx: number) => `${idx}_${line.length}`,
                            )
                          }
                          .width('100%')
                          .padding(8)
                          .borderRadius(8)
                          .backgroundColor(this.colors().card)
                        }
                      }
                    }
                    .width('100%')
                    .padding({ left: 10, right: 10, top: 9, bottom: 9 })
                    .borderRadius(10)
                    .backgroundColor(this.colors().bubble)
                    .onClick(() => {
                      if (this.onOpenFileDiff) this.onOpenFileDiff(file.path);
                    })
                  },
                  (file: ChangedFileView) =>
                    `${file.path}_${this.diffFilePath === file.path}_${this.diffLines.length}`,
                )
              }
            }
            .constraintSize({ maxHeight: 340 })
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
