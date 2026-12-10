import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { PiBotStore } from '../core/PiBotStore';
import {
  ConversationView,
  TaskRunView,
} from '../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';
import { formatListTime, getLanguage, t } from '../core/I18n';
import { PiBotIcon } from '../components/PiBotIcon';

interface TaskDetailParams {
  taskId: string;
}

@Entry
@Component
struct TaskDetailPage {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @StorageProp('statusBarHeightVp') statusBarHeight: number = 38;
  @State uiLang: 'zh' | 'en' = getLanguage();
  @State taskId: string = '';
  @State run: TaskRunView | null = null;
  @State busy: boolean = false;
  @State toastText: string = '';

  private unsubscribe: (() => void) | null = null;
  private toastTimer: number = -1;

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private tr(key: string): string {
    return this.uiLang ? t(key) : t(key);
  }

  private showToast(msg: string): void {
    this.toastText = msg;
    if (this.toastTimer >= 0) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastText = '';
      this.toastTimer = -1;
    }, 2000);
  }

  private statusLabel(status: string): string {
    switch (status) {
      case 'running':
        return this.tr('taskStatusRunning');
      case 'queued':
        return this.tr('taskStatusQueued');
      case 'waiting_approval':
        return this.tr('taskStatusWaiting');
      case 'completed':
        return this.tr('taskStatusCompleted');
      case 'failed':
        return this.tr('taskStatusFailed');
      case 'stopped':
        return this.tr('taskStatusStopped');
      case 'paused':
        return this.tr('taskStatusPaused');
      default:
        return status;
    }
  }

  private statusColor(status: string): string {
    if (status === 'completed') return this.colors().ok;
    if (status === 'failed') return this.colors().danger;
    if (status === 'running' || status === 'queued') return this.colors().tasksTint.ink;
    return this.colors().textSecondary;
  }

  private matchingBot(): ConversationView | undefined {
    if (!this.run) return undefined;
    const store = PiBotStore.get();
    if (this.run.botId) {
      const byId = store.conversations.find((c) => c.id === this.run?.botId);
      if (byId) return byId;
    }
    return store.conversations.find((c) => c.name === this.run?.botName);
  }

  aboutToAppear(): void {
    this.uiLang = getLanguage();
    const params = router.getParams() as TaskDetailParams | undefined;
    if (params) {
      this.taskId = params.taskId;
    }
    const store = PiBotStore.get();
    this.syncFromStore(store);
    this.unsubscribe = store.subscribe(() => this.syncFromStore(store));
  }

  aboutToDisappear(): void {
    if (this.toastTimer >= 0) {
      clearTimeout(this.toastTimer);
      this.toastTimer = -1;
    }
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  private syncFromStore(store: PiBotStore): void {
    this.run = store.tasks.find((item) => item.id === this.taskId) ?? this.run;
  }

  build() {
    Stack({ alignContent: Alignment.Top }) {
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
          .onClick(() => {
            router.back();
          })

          Text(this.tr('taskDetailTitle'))
            .fontSize(18)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .layoutWeight(1)

          Button({ type: ButtonType.Circle }) {
            PiBotIcon({
              name: 'refresh',
              iconColor: this.colors().textPrimary,
              iconSize: 18,
              iconStrokeWidth: 1.8,
            })
          }
          .width(36)
          .height(36)
          .backgroundColor(Color.Transparent)
          .onClick(() => {
            PiBotStore.get().refreshTasks();
            this.showToast(this.tr('toastRefreshed'));
          })
        }
        .width('100%')
        .padding({ left: 10, right: 12, top: this.statusBarHeight + 6, bottom: 10 })
        .backgroundColor(this.colors().card)
        .border({ width: { bottom: 0.5 }, color: this.colors().border })

        if (!this.run) {
          Column() {
            Text(this.tr('taskNotFound'))
              .fontSize(14)
              .fontColor(this.colors().textSecondary)
          }
          .width('100%')
          .layoutWeight(1)
          .justifyContent(FlexAlign.Center)
          .alignItems(HorizontalAlign.Center)
        } else {
          Scroll() {
            Column({ space: 14 }) {
              // Summary card
              Column({ space: 10 }) {
                Row({ space: 8 }) {
                  Text(this.run.title || this.tr('routineTaskFallback'))
                    .fontSize(18)
                    .fontWeight(FontWeight.Bold)
                    .fontColor(this.colors().textPrimary)
                    .layoutWeight(1)
                  Text(this.statusLabel(this.run.status))
                    .fontSize(12)
                    .fontWeight(FontWeight.Medium)
                    .fontColor(this.statusColor(this.run.status))
                    .padding({ left: 9, right: 9, top: 4, bottom: 4 })
                    .borderRadius(10)
                    .backgroundColor(this.colors().bubble)
                }
                .width('100%')

                Divider().color(this.colors().border)

                Row() {
                  Text(this.tr('taskBotLabel'))
                    .fontSize(14)
                    .fontColor(this.colors().textSecondary)
                  Blank()
                  Text(this.run.botName)
                    .fontSize(14)
                    .fontWeight(FontWeight.Medium)
                    .fontColor(this.colors().textPrimary)
                }
                .width('100%')

                Row() {
                  Text(this.tr('taskStartLabel'))
                    .fontSize(14)
                    .fontColor(this.colors().textSecondary)
                  Blank()
                  Text(formatListTime(this.run.createdAt, this.uiLang))
                    .fontSize(14)
                    .fontColor(this.colors().textPrimary)
                }
                .width('100%')

                if (this.run.finishedAt) {
                  Row() {
                    Text(this.tr('taskEndLabel'))
                      .fontSize(14)
                      .fontColor(this.colors().textSecondary)
                    Blank()
                    Text(formatListTime(this.run.finishedAt, this.uiLang))
                      .fontSize(14)
                      .fontColor(this.colors().textPrimary)
                  }
                  .width('100%')
                }
              }
              .width('100%')
              .padding(16)
              .borderRadius(20)
              .backgroundColor(this.colors().card)
              .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })

              if (this.run.progressText.length > 0) {
                Column({ space: 6 }) {
                  Text(this.tr('taskOutputLabel'))
                    .fontSize(13)
                    .fontWeight(FontWeight.Medium)
                    .fontColor(this.colors().textSecondary)
                    .width('100%')
                  Text(this.run.progressText)
                    .fontSize(14)
                    .lineHeight(20)
                    .fontColor(
                      this.run.status === 'failed'
                        ? this.colors().danger
                        : this.colors().textPrimary,
                    )
                    .width('100%')
                    .copyOption(CopyOptions.LocalDevice)
                }
                .width('100%')
                .padding(16)
                .borderRadius(20)
                .backgroundColor(this.colors().card)
                .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })
              }

              // Action buttons
              Column({ space: 10 }) {
                if (this.run.status === 'running' || this.run.status === 'queued') {
                  Button(this.busy ? this.tr('taskStopping') : this.tr('taskStopBtn'))
                    .width('100%')
                    .height(44)
                    .fontSize(15)
                    .fontWeight(FontWeight.Medium)
                    .enabled(!this.busy)
                    .backgroundColor(this.colors().dangerBg)
                    .fontColor(this.colors().danger)
                    .borderRadius(22)
                    .onClick(async () => {
                      if (!this.run || this.busy) return;
                      this.busy = true;
                      const ok = await PiBotStore.get().abortTaskRun(this.run.id);
                      this.busy = false;
                      this.showToast(ok ? this.tr('taskStopSent') : this.tr('taskStopFailed'));
                    })
                }

                if (this.run.routineId) {
                  Button(this.busy ? this.tr('taskTriggering') : this.tr('runNow'))
                    .width('100%')
                    .height(44)
                    .fontSize(15)
                    .fontWeight(FontWeight.Medium)
                    .enabled(!this.busy)
                    .backgroundColor(this.colors().tasksTint.fill)
                    .fontColor(this.colors().onTone)
                    .borderRadius(22)
                    .onClick(async () => {
                      if (!this.run?.routineId || this.busy) return;
                      this.busy = true;
                      await PiBotStore.get().runRoutineNow(this.run.routineId);
                      this.busy = false;
                      this.showToast(this.tr('taskTriggered'));
                    })
                }

                if (this.matchingBot()) {
                  Button(this.tr('taskOpenBotChat'))
                    .width('100%')
                    .height(44)
                    .fontSize(15)
                    .fontWeight(FontWeight.Medium)
                    .backgroundColor(this.colors().card)
                    .fontColor(this.colors().textPrimary)
                    .border({ width: 1, color: this.colors().border })
                    .borderRadius(22)
                    .onClick(() => {
                      const bot = this.matchingBot();
                      if (bot) {
                        router.pushUrl({
                          url: 'pages/ConversationPage',
                          params: {
                            conversationId: bot.id,
                            name: bot.name,
                            kind: bot.kind,
                          },
                        });
                      }
                    })
                }
              }
              .width('100%')
            }
            .width('100%')
            .padding({ left: 16, right: 16, top: 14, bottom: 32 })
          }
          .align(Alignment.TopStart)
          .layoutWeight(1)
        }
      }
      .width('100%')
      .height('100%')
      .backgroundColor(this.colors().bg)

      if (this.toastText.length > 0) {
        Text(this.toastText)
          .fontSize(13)
          .fontColor(this.colors().onTone)
          .backgroundColor(this.colors().toastBg)
          .padding({ left: 14, right: 14, top: 8, bottom: 8 })
          .borderRadius(18)
          .margin({ top: 104 })
      }
    }
    .width('100%')
    .height('100%')
  }
}
