import { ConfigurationConstant } from '@kit.AbilityKit';
import { PiBotStore } from '../core/PiBotStore';
import { TodoView } from '../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';
import { PiBotIcon } from '../components/PiBotIcon';
import { resolveTodoColorHex, resolveTodoStickerEmoji } from '../core/TodoPalette';
import { formatClockTime, getLanguage, t, t1, t2 } from '../core/I18n';

interface CalendarCell {
  key: string;
  day: number;
  inMonth: boolean;
  isToday: boolean;
  hasTodo: boolean;
}

@Component
export struct TodosTab {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @State isRefreshing: boolean = false;
  @State connectionPath: string = 'offline';
  @State todos: Array<TodoView> = [];
  @State todosSyncedAt: string = '';
  @State todosUndatedCount: number = 0;
  @State uiLang: 'zh' | 'en' = getLanguage();
  @State undatedExpanded: boolean = false;
  @State calYear: number = new Date().getFullYear();
  @State calMonth: number = new Date().getMonth() + 1;
  @Link selectedDay: string;

  onAddTodo?: (defaultDate: string) => void;
  onEditTodo?: (todo: TodoView) => void;

  private unsubscribe: (() => void) | null = null;
  private readonly weekHeadersZh: Array<string> = ['一', '二', '三', '四', '五', '六', '日'];
  private readonly weekHeadersEn: Array<string> = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  private readonly monthsEn: Array<string> = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];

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
    this.todos = store.todos.slice();
    this.todosSyncedAt = store.todosSyncedAt;
    this.todosUndatedCount = store.todosUndatedCount;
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

  private isOnline(): boolean {
    return (
      this.connectionPath === 'lan' ||
      this.connectionPath === 'direct' ||
      this.connectionPath === 'punched' ||
      this.connectionPath === 'relay'
    );
  }

  private weekHeaders(): Array<string> {
    return this.uiLang === 'en' ? this.weekHeadersEn : this.weekHeadersZh;
  }

  private formatMonthTitle(): string {
    if (this.uiLang === 'en') {
      return `${this.monthsEn[this.calMonth - 1] ?? this.calMonth} ${this.calYear}`;
    }
    return `${this.calYear}年${this.calMonth}月`;
  }

  private localTodayKey(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }

  private todoMatchesDay(todo: TodoView, dayKeyStr: string): boolean {
    if (!todo.date) return false;
    if (todo.endDate && todo.endDate >= todo.date) {
      return todo.date <= dayKeyStr && dayKeyStr <= todo.endDate;
    }
    return todo.date === dayKeyStr;
  }

  private shiftCalendarMonth(delta: number): void {
    let m = this.calMonth + delta;
    let y = this.calYear;
    if (m < 1) {
      m = 12;
      y -= 1;
    } else if (m > 12) {
      m = 1;
      y += 1;
    }
    this.calYear = y;
    this.calMonth = m;
    const mm = `${m}`.padStart(2, '0');
    const monthStr = `${y}-${mm}`;
    const today = this.localTodayKey();
    this.selectedDay = today.startsWith(monthStr) ? today : `${monthStr}-01`;
    PiBotStore.get().refreshTodos(monthStr);
  }

  private buildCalendarCells(): Array<CalendarCell> {
    const todayKey = this.localTodayKey();
    const first = new Date(this.calYear, this.calMonth - 1, 1);
    const startOffset = (first.getDay() + 6) % 7;
    const daysInMonth = new Date(this.calYear, this.calMonth, 0).getDate();
    const cells: Array<CalendarCell> = [];
    const mm = `${this.calMonth}`.padStart(2, '0');
    for (let i = 0; i < startOffset; i++) {
      cells.push({
        key: `pad-start-${i}`,
        day: 0,
        inMonth: false,
        isToday: false,
        hasTodo: false,
      });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dd = `${d}`.padStart(2, '0');
      const key = `${this.calYear}-${mm}-${dd}`;
      cells.push({
        key,
        day: d,
        inMonth: true,
        isToday: key === todayKey,
        hasTodo: this.todos.some((todo) => this.todoMatchesDay(todo, key)),
      });
    }
    while (cells.length % 7 !== 0) {
      cells.push({
        key: `pad-end-${cells.length}`,
        day: 0,
        inMonth: false,
        isToday: false,
        hasTodo: false,
      });
    }
    return cells;
  }

  private selectedDayTodos(): Array<TodoView> {
    return this.todos.filter((todo) => this.todoMatchesDay(todo, this.selectedDay));
  }

  private undatedTodos(): Array<TodoView> {
    return this.todos.filter((todo) => !todo.date && !todo.completed);
  }

  private monthHasAnyTodo(): boolean {
    const mm = `${this.calMonth}`.padStart(2, '0');
    const first = `${this.calYear}-${mm}-01`;
    const last = `${this.calYear}-${mm}-31`;
    return this.todos.some((todo) => {
      if (!todo.date) return false;
      const end = todo.endDate ?? todo.date;
      return todo.date <= last && end >= first;
    });
  }

  private formatSelectedDayLabel(): string {
    const parts = this.selectedDay.split('-');
    if (parts.length !== 3) return this.selectedDay;
    const y = Number(parts[0]);
    const m = Number(parts[1]);
    const d = Number(parts[2]);
    const dt = new Date(y, m - 1, d);
    if (this.uiLang === 'en') {
      const shortWeekEn: Array<string> = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      return `${shortWeekEn[dt.getDay()] ?? ''}, ${this.monthsEn[m - 1] ?? m} ${d}`;
    }
    const shortWeek: Array<string> = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    return `${m}月${d}日 ${shortWeek[dt.getDay()] ?? ''}`;
  }

  build() {
    Stack({ alignContent: Alignment.Top }) {
      Column()
        .width('100%')
        .height(178)
        .linearGradient({
          angle: 150,
          colors: [
            ['#381084FE', 0.0],
            ['#001084FE', 1.0],
          ],
        })
        .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP])

      Refresh({ refreshing: $$this.isRefreshing }) {
        Scroll() {
          Column({ space: 14 }) {
            Row({ space: 6 }) {
              Column({ space: 2 }) {
                Text(this.formatMonthTitle())
                  .fontSize(26)
                  .fontWeight(FontWeight.Bold)
                  .fontColor(this.colors().textPrimary)
                if (this.todosSyncedAt.length > 0) {
                  Text(this.tr1('todoSyncedAt', 'time', `${this.tr('today')} ${formatClockTime(this.todosSyncedAt)}`))
                    .fontSize(12.5)
                    .fontColor(this.colors().textSecondary)
                }
              }
              .alignItems(HorizontalAlign.Start)
              .layoutWeight(1)

              Stack({ alignContent: Alignment.Center }) {
                PiBotIcon({
                  name: 'back',
                  iconColor: this.colors().textPrimary,
                  iconSize: 17,
                  iconStrokeWidth: 1.8,
                })
              }
              .width(34)
              .height(34)
              .backgroundColor(this.colors().cardTranslucent)
              .borderRadius(17)
              .onClick(() => this.shiftCalendarMonth(-1))

              Stack({ alignContent: Alignment.Center }) {
                PiBotIcon({
                  name: 'chevronRight',
                  iconColor: this.colors().textPrimary,
                  iconSize: 17,
                  iconStrokeWidth: 1.8,
                })
              }
              .width(34)
              .height(34)
              .backgroundColor(this.colors().cardTranslucent)
              .borderRadius(17)
              .onClick(() => this.shiftCalendarMonth(1))

              Stack({ alignContent: Alignment.Center }) {
                PiBotIcon({
                  name: 'plus',
                  iconColor: '#FFFFFF',
                  iconSize: 18,
                  iconStrokeWidth: 2.0,
                })
              }
              .width(34)
              .height(34)
              .backgroundColor(this.colors().todosTint.fill)
              .borderRadius(17)
              .onClick(() => {
                if (this.onAddTodo) {
                  this.onAddTodo(this.selectedDay || this.localTodayKey());
                }
              })
            }
            .width('100%')

            if (!this.isOnline()) {
              Text(this.todosSyncedAt.length > 0 ? this.tr('todoOffline') : this.tr('todoNeverSynced'))
                .fontSize(12.5)
                .lineHeight(18)
                .fontColor(this.colors().textSecondary)
                .width('100%')
                .padding({ left: 14, right: 14, top: 10, bottom: 10 })
                .backgroundColor(this.colors().cardTranslucent)
                .borderRadius(14)
            }

            Column({ space: 8 }) {
              Row() {
                ForEach(this.weekHeaders(), (w: string) => {
                  Text(w)
                    .fontSize(12)
                    .fontColor(this.colors().textSecondary)
                    .textAlign(TextAlign.Center)
                    .layoutWeight(1)
                }, (w: string, i: number) => `${this.uiLang}_${i}_${w}`)
              }
              .width('100%')

              Flex({ wrap: FlexWrap.Wrap }) {
                ForEach(this.buildCalendarCells(), (cell: CalendarCell) => {
                  Column({ space: 2 }) {
                    if (cell.inMonth) {
                      Text(`${cell.day}`)
                        .fontSize(14)
                        .fontWeight(
                          cell.key === this.selectedDay || cell.isToday
                            ? FontWeight.Bold
                            : FontWeight.Normal,
                        )
                        .fontColor(
                          cell.key === this.selectedDay
                            ? '#FFFFFF'
                            : cell.isToday
                              ? this.colors().todosTint.ink
                              : this.colors().textPrimary,
                        )
                        .width(32)
                        .height(32)
                        .textAlign(TextAlign.Center)
                        .borderRadius(16)
                        .backgroundColor(
                          cell.key === this.selectedDay
                            ? this.colors().todosTint.fill
                            : Color.Transparent,
                        )
                      Circle()
                        .width(5)
                        .height(5)
                        .fill(cell.hasTodo ? this.colors().todosTint.fill : Color.Transparent)
                    }
                  }
                  .width('14.28%')
                  .height(42)
                  .justifyContent(FlexAlign.Center)
                  .onClick(() => {
                    if (cell.inMonth) {
                      this.selectedDay = cell.key;
                    }
                  })
                }, (cell: CalendarCell) => `${cell.key}_${cell.hasTodo}_${this.selectedDay === cell.key}`)
              }
              .width('100%')
            }
            .width('100%')
            .padding(12)
            .backgroundColor(this.colors().card)
            .borderRadius(20)
            .shadow({ radius: 12, color: this.colors().shadowColor, offsetY: 2 })

            if (!this.monthHasAnyTodo()) {
              Text(this.tr('todoEmptyMonth'))
                .fontSize(12.5)
                .fontColor(this.colors().textSecondary)
                .textAlign(TextAlign.Center)
                .width('100%')
                .padding({ left: 16, right: 16 })
            }

            Text(
              t2(
                'todoDayCount',
                'date',
                this.formatSelectedDayLabel(),
                'count',
                this.selectedDayTodos().length,
              ),
            )
              .fontSize(13.5)
              .fontWeight(FontWeight.Medium)
              .fontColor(this.colors().textSecondary)
              .width('100%')

            if (this.selectedDayTodos().length === 0) {
              Text(this.uiLang === 'en' ? 'Nothing for this day.' : '这一天还没有待办。')
                .fontSize(14)
                .fontColor(this.colors().textSecondary)
                .width('100%')
                .padding(16)
                .backgroundColor(this.colors().card)
                .borderRadius(20)
                .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })
            } else {
              Column({ space: 8 }) {
                ForEach(this.selectedDayTodos(), (todo: TodoView) => {
                  Row({ space: 10 }) {
                    Column()
                      .width(4)
                      .height(30)
                      .borderRadius(2)
                      .backgroundColor(resolveTodoColorHex(todo.color))
                    Checkbox()
                      .select(todo.completed)
                      .selectedColor(resolveTodoColorHex(todo.color))
                      .onChange(() => PiBotStore.get().toggleTodo(todo.id))
                    Column({ space: 3 }) {
                      Row({ space: 6 }) {
                        if (resolveTodoStickerEmoji(todo.sticker).length > 0) {
                          Text(resolveTodoStickerEmoji(todo.sticker))
                            .fontSize(15)
                        }
                        Text(todo.title)
                          .fontSize(15)
                          .fontColor(todo.completed ? this.colors().textSecondary : this.colors().textPrimary)
                          .decoration({
                            type: todo.completed ? TextDecorationType.LineThrough : TextDecorationType.None,
                          })
                          .layoutWeight(1)
                      }
                      .width('100%')
                      Row({ space: 6 }) {
                        if (todo.time) {
                          Text(todo.time)
                            .fontSize(12)
                            .fontColor(this.colors().todosTint.ink)
                        }
                        if (todo.endDate && todo.endDate !== todo.date) {
                          Text(`→ ${todo.endDate}`)
                            .fontSize(12)
                            .fontColor(this.colors().textSecondary)
                        }
                        if (todo.syncState === 'pending_sync') {
                          Text(this.tr('todoUnsynced'))
                            .fontSize(12)
                            .fontColor(this.colors().textSecondary)
                        }
                      }
                    }
                    .alignItems(HorizontalAlign.Start)
                    .layoutWeight(1)
                    .onClick(() => {
                      if (this.onEditTodo) {
                        this.onEditTodo(todo);
                      }
                    })
                  }
                  .width('100%')
                  .padding(14)
                  .backgroundColor(this.colors().card)
                  .borderRadius(16)
                  .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })
                }, (todo: TodoView) => `${todo.id}_${todo.completed}_${todo.title}_${todo.time ?? ''}_${todo.color ?? ''}_${todo.sticker ?? ''}_${todo.endDate ?? ''}_${todo.syncState}`)
              }
              .width('100%')
            }

            if (Math.max(this.undatedTodos().length, this.todosUndatedCount) > 0) {
              Row({ space: 6 }) {
                Text(
                  t1(
                    'todoUndated',
                    'count',
                    Math.max(this.undatedTodos().length, this.todosUndatedCount),
                  ),
                )
                  .fontSize(13.5)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(this.colors().textSecondary)
                  .layoutWeight(1)
                Text(
                  this.undatedExpanded
                    ? (this.uiLang === 'en' ? 'Hide' : '收起')
                    : (this.uiLang === 'en' ? 'Show' : '展开'),
                )
                  .fontSize(12.5)
                  .fontColor(this.colors().todosTint.ink)
              }
              .width('100%')
              .onClick(() => {
                this.undatedExpanded = !this.undatedExpanded;
              })

              if (this.undatedExpanded && this.undatedTodos().length > 0) {
                Column({ space: 8 }) {
                  ForEach(this.undatedTodos(), (todo: TodoView) => {
                    Row({ space: 12 }) {
                      Checkbox()
                        .select(todo.completed)
                        .selectedColor(this.colors().todosTint.fill)
                        .onChange(() => PiBotStore.get().toggleTodo(todo.id))
                      Text(todo.title)
                        .fontSize(15)
                        .fontColor(this.colors().textPrimary)
                        .layoutWeight(1)
                        .onClick(() => {
                          if (this.onEditTodo) {
                            this.onEditTodo(todo);
                          }
                        })
                    }
                    .width('100%')
                    .padding(14)
                    .backgroundColor(this.colors().card)
                    .borderRadius(16)
                    .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })
                  }, (todo: TodoView) => `${todo.id}_${todo.completed}_${todo.title}`)
                }
                .width('100%')
              }
            }

            Text(this.tr('todosFoot'))
              .fontSize(12)
              .lineHeight(18)
              .fontColor(this.colors().textSecondary)
              .width('100%')
              .padding({ left: 4, right: 4, top: 4 })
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
          await PiBotStore.get().refreshTodos();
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
