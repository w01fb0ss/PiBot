import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { ConversationView, PiBotStore, TaskRunView } from '../core/PiBotStore';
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
        return '运行中';
      case 'queued':
        return '排队中';
      case 'waiting_approval':
        return '等待审批';
      case 'completed':
        return '已完成';
      case 'failed':
        return '失败';
      case 'stopped':
        return '已停止';
      case 'paused':
        return '已暂停';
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

          Text('任务详情')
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
            this.showToast('已刷新');
          })
        }
        .width('100%')
        .padding({ left: 10, right: 12, top: this.statusBarHeight + 6, bottom: 10 })
        .backgroundColor(this.colors().card)
        .border({ width: { bottom: 0.5 }, color: this.colors().border })

        if (!this.run) {
          Column() {
            Text('未找到该任务记录')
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
                  Text(this.run.title || '定时任务')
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
                  Text('执行 Bot')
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
                  Text('开始时间')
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
                    Text('结束时间')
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
                  Text('运行输出 / 详情')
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
                  Button(this.busy ? '正在停止…' : '停止任务')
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
                      this.showToast(ok ? '已发送停止指令' : '停止失败');
                    })
                }

                if (this.run.routineId) {
                  Button(this.busy ? '正在触发…' : this.tr('runNow'))
                    .width('100%')
                    .height(44)
                    .fontSize(15)
                    .fontWeight(FontWeight.Medium)
                    .enabled(!this.busy)
                    .backgroundColor(this.colors().tasksTint.fill)
                    .fontColor('#FFFFFF')
                    .borderRadius(22)
                    .onClick(async () => {
                      if (!this.run?.routineId || this.busy) return;
                      this.busy = true;
                      await PiBotStore.get().runRoutineNow(this.run.routineId);
                      this.busy = false;
                      this.showToast('已触发立即运行');
                    })
                }

                if (this.matchingBot()) {
                  Button('打开对应 Bot 对话')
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
          .fontColor('#FFFFFF')
          .backgroundColor('#CC141414')
          .padding({ left: 14, right: 14, top: 8, bottom: 8 })
          .borderRadius(18)
          .margin({ top: 104 })
      }
    }
    .width('100%')
    .height('100%')
  }
}
