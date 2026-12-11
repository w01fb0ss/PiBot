import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { PiBotStore } from '../core/PiBotStore';
import { ApprovalView, TaskRunView } from '../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';
import { PiBotIcon } from '../components/PiBotIcon';
import { StatCardView } from '../components/StatCardView';
import { formatClockTime, formatListTime, getLanguage, t, t1, t2 } from '../core/I18n';

@Component
export struct TasksTab {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @State isRefreshing: boolean = false;
  @State connectionPath: string = 'offline';
  @State approvals: Array<ApprovalView> = [];
  @State tasks: Array<TaskRunView> = [];
  @State routinesPausedUntil: string | null = null;
  @State nextRoutineName: string = '';
  @State nextRoutineAt: string = '';
  @State showPausePicker: boolean = false;
  @State uiLang: 'zh' | 'en' = getLanguage();

  private unsubscribe: (() => void) | null = null;

  aboutToAppear(): void {
    const store = PiBotStore.get();
    this.syncFromStore(store);
    this.unsubscribe = store.subscribe(() => this.syncFromStore(store));
  }

  aboutToDisappear(): void {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  private syncFromStore(store: PiBotStore): void {
    this.connectionPath = store.connectionPath;
    this.approvals = store.approvals.slice();
    this.tasks = store.tasks.slice();
    this.routinesPausedUntil = store.routinesPausedUntil;
    this.nextRoutineName = store.nextRoutineName;
    this.nextRoutineAt = store.nextRoutineAt;
    this.uiLang = getLanguage();
  }

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private tr(key: string): string {
    return t(key, this.uiLang);
  }

  private tr1(key: string, varName: string, value: string | number): string {
    return t1(key, varName, value, this.uiLang);
  }

  private tr2(
    key: string,
    v1: string,
    val1: string | number,
    v2: string,
    val2: string | number,
  ): string {
    return t2(key, v1, val1, v2, val2, this.uiLang);
  }

  private isOnline(): boolean {
    return (
      this.connectionPath === 'lan' ||
      this.connectionPath === 'direct' ||
      this.connectionPath === 'punched' ||
      this.connectionPath === 'relay'
    );
  }

  private localTodayKey(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }

  private activeTasks(): Array<TaskRunView> {
    return this.tasks.filter(
      (task) =>
        task.status === 'running' || task.status === 'queued' || task.status === 'waiting_approval',
    );
  }

  private finishedTasks(): Array<TaskRunView> {
    return this.tasks.filter(
      (task) =>
        task.status === 'completed' || task.status === 'failed' || task.status === 'stopped',
    );
  }

  private latestRoutines(): Array<TaskRunView> {
    const seen: Set<string> = new Set();
    const out: Array<TaskRunView> = [];
    for (const task of this.tasks) {
      const key = task.routineId ?? task.title;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(task);
      }
    }
    return out;
  }

  private isRoutinesPaused(): boolean {
    if (!this.routinesPausedUntil) return false;
    return Date.parse(this.routinesPausedUntil) > Date.now();
  }

  private formatFutureClock(iso: string): string {
    const dt = new Date(iso);
    if (!Number.isFinite(dt.getTime())) return '';
    const today = new Date();
    const clock = formatClockTime(iso);
    if (dt.toDateString() === today.toDateString()) return clock;
    return `${dt.getMonth() + 1}/${dt.getDate()} ${clock}`;
  }

  private taskStatusLabel(status: string): string {
    if (status === 'queued') return this.tr('runQueued');
    if (status === 'running') return this.tr('runRunning');
    if (status === 'waiting_approval') return this.tr('runWaiting');
    if (status === 'completed') return this.tr('runDone');
    if (status === 'failed') return this.tr('runFailed');
    if (status === 'stopped') return this.tr('runStopped');
    return status;
  }

  private runningTaskCount(): number {
    return this.activeTasks().length;
  }

  private completedTaskCount(): number {
    const today = this.localTodayKey();
    return this.finishedTasks().filter((task) => {
      if (task.status !== 'completed') return false;
      const dt = new Date(task.finishedAt ?? task.createdAt);
      if (!Number.isFinite(dt.getTime())) return false;
      const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      return key === today;
    }).length;
  }

  build() {
    Stack({ alignContent: Alignment.Top }) {
      Column()
        .width('100%')
        .height(178)
        .linearGradient({
          angle: 150,
          colors: [
            ['#38FF6700', 0.0],
            ['#00FF6700', 1.0],
          ],
        })
        .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP])

      Refresh({ refreshing: $$this.isRefreshing }) {
        Scroll() {
          Column({ space: 14 }) {
            Row() {
              Text(this.tr('tasks'))
                .fontSize(26)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
              Blank()
              Row({ space: 5 }) {
                PiBotIcon({
                  name: 'audit',
                  iconColor: this.colors().textPrimary,
                  iconSize: 15,
                  iconStrokeWidth: 1.7,
                })
                Text(this.tr('records'))
                  .fontSize(13.5)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(this.colors().textPrimary)
              }
              .height(34)
              .padding({ left: 12, right: 14 })
              .backgroundColor(this.colors().cardTranslucent)
              .borderRadius(17)
              .onClick(() => {
                router.pushUrl({ url: 'pages/RecordsPage' });
              })
            }
            .width('100%')

            Row({ space: 8 }) {
              StatCardView({ value: this.runningTaskCount(), label: this.tr('summaryRunning'), warn: false })
              StatCardView({ value: this.approvals.length, label: this.tr('summaryWaiting'), warn: true })
              StatCardView({ value: this.completedTaskCount(), label: this.tr('summaryDone'), warn: false })
            }
            .width('100%')

            if (!this.isOnline()) {
              Text(this.tr('tasksOffline'))
                .fontSize(12.5)
                .lineHeight(18)
                .fontColor(this.colors().textSecondary)
                .width('100%')
                .padding({ left: 14, right: 14, top: 10, bottom: 10 })
                .backgroundColor(this.colors().cardTranslucent)
                .borderRadius(14)
            }

            Column({ space: 8 }) {
              Text(this.tr1('sectionActiveCount', 'count', this.activeTasks().length))
                .fontSize(13.5)
                .fontWeight(FontWeight.Medium)
                .fontColor(this.colors().textSecondary)
                .width('100%')
              if (this.activeTasks().length === 0) {
                Text(this.tr('noActive'))
                  .fontSize(14)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')
                  .padding({ left: 16, right: 16, top: 16, bottom: 16 })
                  .backgroundColor(this.colors().card)
                  .borderRadius(18)
                  .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })
              } else {
                ForEach(this.activeTasks(), (task: TaskRunView) => {
                  Column({ space: 6 }) {
                    Row() {
                      Text(task.title || this.tr('sectionRoutines'))
                        .fontSize(15)
                        .fontWeight(FontWeight.Medium)
                        .fontColor(this.colors().textPrimary)
                        .layoutWeight(1)
                      Text(this.taskStatusLabel(task.status))
                        .fontSize(12)
                        .fontColor(this.colors().tasksTint.ink)
                    }
                    .width('100%')
                    Text(`${task.botName} · ${formatListTime(task.createdAt)}`)
                      .fontSize(12.5)
                      .fontColor(this.colors().textSecondary)
                  }
                  .width('100%')
                  .padding(14)
                  .backgroundColor(this.colors().card)
                  .borderRadius(18)
                  .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })
                }, (task: TaskRunView) => `${task.id}_${task.status}`)
              }
            }
            .width('100%')

            Column({ space: 8 }) {
              Row() {
                Text(this.tr('sectionRoutines'))
                  .fontSize(13.5)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(this.colors().textSecondary)
                Blank()
                Row({ space: 5 }) {
                  PiBotIcon({
                    name: this.isRoutinesPaused() ? 'play' : 'pause',
                    iconColor: this.colors().textPrimary,
                    iconSize: 13,
                    iconStrokeWidth: 1.8,
                  })
                  Text(this.isRoutinesPaused() ? this.tr('resumeAll') : this.tr('pauseAll'))
                    .fontSize(12.5)
                    .fontColor(this.colors().textPrimary)
                }
                .height(32)
                .padding({ left: 12, right: 12 })
                .backgroundColor(this.colors().card)
                .border({ width: 0.5, color: this.colors().border })
                .borderRadius(16)
                .onClick(() => {
                  if (this.isRoutinesPaused()) {
                    PiBotStore.get().resumeAllRoutines();
                  } else {
                    this.showPausePicker = !this.showPausePicker;
                  }
                })
              }
              .width('100%')

              if (this.showPausePicker && !this.isRoutinesPaused()) {
                Column({ space: 8 }) {
                  Text(this.tr('pauseTitle'))
                    .fontSize(13)
                    .fontWeight(FontWeight.Medium)
                    .fontColor(this.colors().textPrimary)
                    .width('100%')
                  Row({ space: 8 }) {
                    Button(this.tr('pauseHour'))
                      .layoutWeight(1)
                      .height(34)
                      .fontSize(12.5)
                      .fontColor(this.colors().textPrimary)
                      .backgroundColor(this.colors().bubble)
                      .borderRadius(17)
                      .onClick(() => {
                        this.showPausePicker = false;
                        PiBotStore.get().pauseAllRoutines(1);
                      })
                    Button(this.tr('pauseDay'))
                      .layoutWeight(1)
                      .height(34)
                      .fontSize(12.5)
                      .fontColor(this.colors().textPrimary)
                      .backgroundColor(this.colors().bubble)
                      .borderRadius(17)
                      .onClick(() => {
                        this.showPausePicker = false;
                        PiBotStore.get().pauseAllRoutines(24);
                      })
                    Button(this.tr('pauseWeek'))
                      .layoutWeight(1)
                      .height(34)
                      .fontSize(12.5)
                      .fontColor(this.colors().textPrimary)
                      .backgroundColor(this.colors().bubble)
                      .borderRadius(17)
                      .onClick(() => {
                        this.showPausePicker = false;
                        PiBotStore.get().pauseAllRoutines(24 * 7);
                      })
                  }
                  .width('100%')
                }
                .width('100%')
                .padding(14)
                .backgroundColor(this.colors().card)
                .borderRadius(18)
                .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })
              }

              if (this.isRoutinesPaused() && this.routinesPausedUntil) {
                Text(this.tr1('pausedUntil', 'time', this.formatFutureClock(this.routinesPausedUntil)))
                  .fontSize(12.5)
                  .fontColor(this.colors().tasksTint.ink)
                  .width('100%')
              }

              if (this.latestRoutines().length === 0) {
                Text(
                  this.nextRoutineName && this.nextRoutineAt
                    ? t2(
                        'noRoutineRunsNext',
                        'name',
                        this.nextRoutineName,
                        'time',
                        this.formatFutureClock(this.nextRoutineAt),
                      )
                    : this.tr('noRoutineRuns'),
                )
                  .fontSize(14)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')
                  .padding({ left: 16, right: 16, top: 16, bottom: 16 })
                  .backgroundColor(this.colors().card)
                  .borderRadius(18)
                  .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })
              } else {
                Column({ space: 8 }) {
                  ForEach(this.latestRoutines(), (run: TaskRunView) => {
                    Row({ space: 10 }) {
                      Column({ space: 3 }) {
                        Text(run.title || this.tr('sectionRoutines'))
                          .fontSize(15)
                          .fontWeight(FontWeight.Medium)
                          .fontColor(this.colors().textPrimary)
                          .maxLines(1)
                          .textOverflow({ overflow: TextOverflow.Ellipsis })
                        Text(
                          this.tr2(
                            'lastRun',
                            'time',
                            formatListTime(run.finishedAt ?? run.createdAt, this.uiLang),
                            'status',
                            this.taskStatusLabel(run.status),
                          ),
                        )
                          .fontSize(12)
                          .fontColor(this.colors().textSecondary)
                      }
                      .alignItems(HorizontalAlign.Start)
                      .layoutWeight(1)

                      if (run.routineId && !this.isRoutinesPaused()) {
                        Button(this.tr('runNow'))
                          .height(30)
                          .fontSize(12)
                          .fontColor(this.colors().tasksTint.ink)
                          .backgroundColor(this.colors().bubble)
                          .borderRadius(15)
                          .padding({ left: 10, right: 10 })
                          .onClick(() => {
                            if (run.routineId) {
                              PiBotStore.get().runRoutineNow(run.routineId);
                            }
                          })
                      }
                    }
                    .width('100%')
                    .padding(14)
                    .backgroundColor(this.colors().card)
                    .borderRadius(18)
                    .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })
                    .onClick(() => {
                      router.pushUrl({
                        url: 'pages/TaskDetailPage',
                        params: { taskId: run.id },
                      });
                    })
                  }, (run: TaskRunView) => `${run.id}_${run.status}`)
                }
                .width('100%')
              }

              Text(this.tr('routineDesktop'))
                .fontSize(12.5)
                .fontColor(this.colors().textSecondary)
                .width('100%')
            }
            .width('100%')

            Column({ space: 8 }) {
              Text(this.tr('sectionDone'))
                .fontSize(13.5)
                .fontWeight(FontWeight.Medium)
                .fontColor(this.colors().textSecondary)
                .width('100%')
              if (this.finishedTasks().length === 0) {
                Text(this.tr('noDone'))
                  .fontSize(14)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')
                  .padding({ left: 16, right: 16, top: 16, bottom: 16 })
                  .backgroundColor(this.colors().card)
                  .borderRadius(18)
                  .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })
              } else {
                Column({ space: 8 }) {
                  ForEach(this.finishedTasks().slice(0, 30), (run: TaskRunView) => {
                    Row({ space: 10 }) {
                      Column({ space: 3 }) {
                        Text(run.title || this.tr('sectionRoutines'))
                          .fontSize(15)
                          .fontWeight(FontWeight.Medium)
                          .fontColor(this.colors().textPrimary)
                          .maxLines(1)
                          .textOverflow({ overflow: TextOverflow.Ellipsis })
                        Text(`${run.botName} · ${formatListTime(run.finishedAt ?? run.createdAt, this.uiLang)}`)
                          .fontSize(12)
                          .fontColor(this.colors().textSecondary)
                      }
                      .alignItems(HorizontalAlign.Start)
                      .layoutWeight(1)

                      Text(this.taskStatusLabel(run.status))
                        .fontSize(12)
                        .fontColor(
                          run.status === 'failed'
                            ? this.colors().danger
                            : run.status === 'completed'
                              ? this.colors().ok
                              : this.colors().textSecondary,
                        )
                    }
                    .width('100%')
                    .padding(14)
                    .backgroundColor(this.colors().card)
                    .borderRadius(18)
                    .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })
                    .onClick(() => {
                      router.pushUrl({
                        url: 'pages/TaskDetailPage',
                        params: { taskId: run.id },
                      });
                    })
                  }, (run: TaskRunView) => `${run.id}_${run.status}`)
                }
                .width('100%')
              }
              Text(this.tr('tasksFoot'))
                .fontSize(12)
                .fontColor(this.colors().textSecondary)
                .width('100%')
                .textAlign(TextAlign.Center)
                .margin({ top: 4 })
            }
            .width('100%')
          }
          .width('100%')
          .padding({ left: 16, right: 16, top: 14, bottom: 118 })
        }
        .width('100%')
        .height('100%')
        .align(Alignment.Top)
        .scrollBar(BarState.Off)
      }
      .onRefreshing(async () => {
        try {
          await PiBotStore.get().refreshTasks();
        } finally {
          this.isRefreshing = false;
        }
      })
    }
    .width('100%')
    .height('100%')
    .backgroundColor(this.colors().bg)
    .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP])
  }
}
