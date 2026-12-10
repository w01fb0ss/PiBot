import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import {
  ApprovalView,
  ConversationView,
  HeldPlanView,
  PairedComputerView,
  PiBotStore,
  RoutineProposalView,
  TaskRunView,
  TodoView,
} from '../core/PiBotStore';
import { PiBotColors, resolveColors, TabTintTokens } from '../core/ThemeTokens';
import { ConversationAvatarView } from '../components/PiBotAvatar';
import { PiBotIcon } from '../components/PiBotIcon';
import { formatClockTime, formatListTime, getLanguage, setLanguage, t, t1, t2 } from '../core/I18n';

interface TabDescriptor {
  index: number;
  label: string;
  icon: string;
}

interface TodoStickerItem {
  key: string;
  emoji: string;
}

const TODO_COLORS: Array<string> = [
  'coral',
  'apricot',
  'lemon',
  'mint',
  'sky',
  'lavender',
  'blossom',
  'stone',
];

const TODO_STICKERS: Array<TodoStickerItem> = [
  { key: 'phone', emoji: '📞' },
  { key: 'cake', emoji: '🎂' },
  { key: 'plane', emoji: '✈️' },
  { key: 'pill', emoji: '💊' },
  { key: 'work', emoji: '💼' },
  { key: 'home', emoji: '🏠' },
  { key: 'money', emoji: '💰' },
  { key: 'book', emoji: '📚' },
  { key: 'run', emoji: '🏃' },
  { key: 'heart', emoji: '❤️' },
  { key: 'star', emoji: '⭐' },
  { key: 'meeting', emoji: '🗓️' },
];

function resolveTodoColorHex(color?: string): string {
  switch (color) {
    case 'coral':
      return '#F06A6A';
    case 'apricot':
      return '#F59E56';
    case 'lemon':
      return '#E8C547';
    case 'mint':
      return '#4DC496';
    case 'sky':
      return '#4CA3FA';
    case 'lavender':
      return '#9B7BF7';
    case 'blossom':
      return '#F07BB5';
    case 'stone':
      return '#9CA3AF';
    default:
      return '#F59E56';
  }
}

function resolveTodoStickerEmoji(sticker?: string): string {
  if (!sticker) return '';
  for (let i = 0; i < TODO_STICKERS.length; i++) {
    if (TODO_STICKERS[i].key === sticker) return TODO_STICKERS[i].emoji;
  }
  return '';
}

interface CalendarCell {
  key: string;
  day: number;
  inMonth: boolean;
  isToday: boolean;
  hasTodo: boolean;
}

@Component
struct AnimatedLinkWire {
  @Prop @Watch('syncAnim') live: boolean = false;
  @Prop wireColor: string = '#00673A';
  @State shiftX: number = -24;

  aboutToAppear(): void {
    this.syncAnim();
  }

  private syncAnim(): void {
    if (this.live) {
      this.shiftX = -24;
      setTimeout(() => {
        if (!this.live) return;
        animateTo(
          {
            duration: 1000,
            curve: Curve.Linear,
            iterations: -1,
            playMode: PlayMode.Normal,
          },
          () => {
            this.shiftX = 0;
          },
        );
      }, 30);
    } else {
      animateTo({ duration: 150, iterations: 1 }, () => {
        this.shiftX = 0;
      });
    }
  }

  build() {
    Stack({ alignContent: Alignment.Start }) {
      Line()
        .width(420)
        .height(4)
        .startPoint([0, 2])
        .endPoint([420, 2])
        .stroke(this.wireColor)
        .strokeWidth(4)
        .strokeDashArray([10, 14])
        .translate({ x: this.shiftX })
    }
    .width('100%')
    .height(4)
    .borderRadius(2)
    .clip(true)
  }
}

@Component
struct BreathingStatusDot {
  @Prop @Watch('syncAnim') live: boolean = false;
  @Prop dotColor: string = '#00673A';
  @State dotScale: number = 1.0;
  @State dotOpacity: number = 1.0;

  aboutToAppear(): void {
    this.syncAnim();
  }

  private syncAnim(): void {
    if (this.live) {
      this.dotScale = 1.0;
      this.dotOpacity = 1.0;
      setTimeout(() => {
        if (!this.live) return;
        animateTo(
          {
            duration: 800,
            curve: Curve.EaseInOut,
            iterations: -1,
            playMode: PlayMode.Alternate,
          },
          () => {
            this.dotScale = 1.3;
            this.dotOpacity = 0.55;
          },
        );
      }, 30);
    } else {
      animateTo({ duration: 150, iterations: 1 }, () => {
        this.dotScale = 1.0;
        this.dotOpacity = 1.0;
      });
    }
  }

  build() {
    Column()
      .width(8)
      .height(8)
      .borderRadius(4)
      .backgroundColor(this.dotColor)
      .scale({ x: this.dotScale, y: this.dotScale })
      .opacity(this.dotOpacity)
  }
}

@Component
struct SettingIconRowView {
  @Prop iconName: string = 'laptop';
  @Prop dotBg: string = '#00A693';
  @Prop title: string = '';
  @Prop hint: string = '';
  @Prop trailing: string = '';
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  onTap?: () => void;

  build() {
    Row({ space: 12 }) {
      Stack({ alignContent: Alignment.Center }) {
        Column()
          .width(34)
          .height(34)
          .borderRadius(17)
          .backgroundColor(this.dotBg)
        PiBotIcon({
          name: this.iconName,
          iconColor: '#FFFFFF',
          iconSize: 17,
          iconStrokeWidth: 1.8,
        })
      }
      Column({ space: 2 }) {
        Text(this.title)
          .fontSize(15)
          .fontWeight(FontWeight.Medium)
          .fontColor(resolveColors(this.colorMode).textPrimary)
        if (this.hint) {
          Text(this.hint)
            .fontSize(12.5)
            .lineHeight(18)
            .fontColor(resolveColors(this.colorMode).textSecondary)
        }
      }
      .alignItems(HorizontalAlign.Start)
      .layoutWeight(1)

      if (this.trailing) {
        Text(this.trailing)
          .fontSize(13)
          .fontColor(resolveColors(this.colorMode).textSecondary)
      }
    }
    .width('100%')
    .padding({ left: 16, right: 16, top: 13, bottom: 13 })
    .onClick(() => {
      if (this.onTap) this.onTap();
    })
  }
}

@Entry
@Component
struct Index {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @State currentTab: number = 0;
  @State isRefreshing: boolean = false;
  @State connectionPath: string = 'offline';
  @State lastError: string = '';
  @State lanDiag: string = '';
  @State computers: Array<PairedComputerView> = [];
  @State activeComputerId: string | null = null;
  @State conversations: Array<ConversationView> = [];
  @State approvals: Array<ApprovalView> = [];
  @State routineProposals: Array<RoutineProposalView> = [];
  @State heldPlans: Array<HeldPlanView> = [];
  @State desktopVersion: string = '';
  @State lastRttMs: number = -1;
  @State measuringRtt: boolean = false;
  @State tasks: Array<TaskRunView> = [];
  @State routinesPausedUntil: string | null = null;
  @State nextRoutineName: string = '';
  @State nextRoutineAt: string = '';
  @State showPausePicker: boolean = false;
  @State privacyExpanded: boolean = false;
  @State confirmingUnpair: boolean = false;
  @State convActionTarget: ConversationView | null = null;
  @State showConnectionHint: boolean = false;
  @State notificationsEnabled: boolean = true;
  @State pushAvailability: string = 'unconfigured';
  @State pushRegistered: boolean = false;
  @State languagePref: 'system' | 'zh' | 'en' = 'system';
  @State appearancePref: 'system' | 'light' | 'dark' = 'system';
  @State uiLang: 'zh' | 'en' = getLanguage();
  @State todos: Array<TodoView> = [];
  @State todosSyncedAt: string = '';
  @State todosUndatedCount: number = 0;
  @State searchQuery: string = '';
  @State newTodoTitle: string = '';
  @State newTodoDate: string = '';
  @State newTodoTime: string = '';
  @State newTodoEndDate: string = '';
  @State newTodoColor: string = 'apricot';
  @State newTodoSticker: string = '';
  @State newTodoUndated: boolean = false;
  @State newTodoError: string = '';
  @State confirmingDeleteTodo: boolean = false;
  @State editingTodoId: string | null = null;
  @State showNewTodoInput: boolean = false;
  @State undatedExpanded: boolean = false;
  @State calYear: number = new Date().getFullYear();
  @State calMonth: number = new Date().getMonth() + 1;
  @State selectedDay: string = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`;

  private unsubscribe: (() => void) | null = null;

  private readonly tabItems: Array<TabDescriptor> = [
    { index: 0, label: 'chat', icon: 'message' },
    { index: 1, label: 'todos', icon: 'calendar' },
    { index: 2, label: 'tasks', icon: 'clock' },
    { index: 3, label: 'approvals', icon: 'inbox' },
    { index: 4, label: 'devices', icon: 'laptop' },
  ];

  private tr(key: string): string {
    return t(key, this.uiLang);
  }

  private tr1(key: string, varName: string, value: string | number): string {
    return t1(key, varName, value, this.uiLang);
  }

  private tr2(
    key: string,
    varName1: string,
    value1: string | number,
    varName2: string,
    value2: string | number,
  ): string {
    return t2(key, varName1, value1, varName2, value2, this.uiLang);
  }

  private isOnline(): boolean {
    return (
      this.connectionPath === 'lan' ||
      this.connectionPath === 'punched' ||
      this.connectionPath === 'direct' ||
      this.connectionPath === 'relay'
    );
  }

  private formatSafetyCode(code: string): string {
    return code.length >= 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
  }

  private readonly weekHeadersZh: Array<string> = ['一', '二', '三', '四', '五', '六', '日'];
  private readonly weekHeadersEn: Array<string> = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  private readonly monthsEn: Array<string> = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];

  private weekHeaders(): Array<string> {
    return this.uiLang === 'en' ? this.weekHeadersEn : this.weekHeadersZh;
  }

  private formatMonthTitle(): string {
    if (this.uiLang === 'en') {
      return `${this.monthsEn[this.calMonth - 1] ?? ''} ${this.calYear}`;
    }
    return `${this.calYear}年${this.calMonth}月`;
  }

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private tintForTab(idx: number): TabTintTokens {
    const c = this.colors();
    if (idx === 0) return c.chatTint;
    if (idx === 1) return c.todosTint;
    if (idx === 2) return c.tasksTint;
    if (idx === 3) return c.approvalsTint;
    return c.devicesTint;
  }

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
    this.lastError = store.lastError;
    this.lanDiag = store.lanDiag;
    this.computers = [...store.computers];
    this.activeComputerId = store.activeComputerId;
    this.conversations = [...store.conversations];
    this.approvals = [...store.approvals];
    this.heldPlans = [...store.heldPlans];
    this.routineProposals = [...store.routineProposals];
    this.desktopVersion = store.desktopVersion;
    this.lastRttMs = store.lastRttMs;
    this.tasks = [...store.tasks];
    this.routinesPausedUntil = store.routinesPausedUntil;
    this.nextRoutineName = store.nextRoutineName;
    this.nextRoutineAt = store.nextRoutineAt;
    this.todos = [...store.todos];
    this.todosSyncedAt = store.todosSyncedAt;
    this.todosUndatedCount = store.todosUndatedCount;
    this.notificationsEnabled = store.notificationsEnabled;
    this.pushAvailability = store.pushAvailability;
    this.pushRegistered = store.pushRegistered;
    this.languagePref = store.languagePref;
    this.appearancePref = store.appearancePref;
    this.uiLang = getLanguage();
  }

  private pushHintKey(): string {
    if (this.pushAvailability === 'unconfigured') return 'pushNotSetUp';
    if (this.pushAvailability !== 'ready') return 'pushNoDevice';
    if (!this.notificationsEnabled) return 'pushOff';
    return this.pushRegistered ? 'pushOn' : 'pushPending';
  }

  private activeComputer(): PairedComputerView | null {
    return this.computers.find((c) => c.id === this.activeComputerId) ?? this.computers[0] ?? null;
  }

  private statusText(): string {
    const pc = this.activeComputer();
    if (!pc) return this.tr('linkOffline');
    if (this.connectionPath === 'lan') return `${pc.name} · ${this.tr('pathLan')}`;
    if (this.connectionPath === 'punched') return `${pc.name} · ${this.tr('pathTunnel')}`;
    if (this.connectionPath === 'direct') return `${pc.name} · ${this.tr('pathDirect')}`;
    if (this.connectionPath === 'relay') return `${pc.name} · ${this.tr('pathRelay')}`;
    if (this.connectionPath === 'connecting') return `${pc.name} · ${this.tr('linkConnecting')}`;
    return `${pc.name} · ${this.tr('linkOffline')}`;
  }

  private greetingText(): string {
    const hour = new Date().getHours();
    const greet =
      hour < 12 ? this.tr('greetMorning') : hour < 18 ? this.tr('greetAfternoon') : this.tr('greetEvening');
    if (this.approvals.length > 0) {
      return this.tr2('homeWaiting', 'greet', greet, 'count', this.approvals.length);
    }
    if (this.runningTaskCount() > 0) {
      return this.tr2('homeWorking', 'greet', greet, 'count', this.runningTaskCount());
    }
    return this.tr1('homeIdle', 'greet', greet);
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

  private filteredConversations(): Array<ConversationView> {
    const q = this.searchQuery.trim().toLowerCase();
    if (!q) return this.conversations;
    return this.conversations.filter((c) => c.name.toLowerCase().includes(q));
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
    const startOffset = (first.getDay() + 6) % 7; // Monday = 0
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

  private openNewTodoEditor(): void {
    this.editingTodoId = null;
    this.newTodoTitle = '';
    this.newTodoDate = this.selectedDay || this.localTodayKey();
    this.newTodoTime = '';
    this.newTodoEndDate = '';
    this.newTodoColor = 'apricot';
    this.newTodoSticker = '';
    this.newTodoUndated = false;
    this.newTodoError = '';
    this.confirmingDeleteTodo = false;
    this.showNewTodoInput = true;
  }

  private openEditTodoEditor(todo: TodoView): void {
    this.editingTodoId = todo.id;
    this.newTodoTitle = todo.title;
    this.newTodoDate = todo.date;
    this.newTodoTime = todo.time ?? '';
    this.newTodoEndDate = todo.endDate ?? '';
    this.newTodoColor = todo.color ?? 'apricot';
    this.newTodoSticker = todo.sticker ?? '';
    this.newTodoUndated = !todo.date;
    this.newTodoError = '';
    this.confirmingDeleteTodo = false;
    this.showNewTodoInput = true;
  }

  private openTodoDatePicker(target: 'start' | 'end'): void {
    const baseStr =
      target === 'end'
        ? (this.newTodoEndDate || this.newTodoDate || this.selectedDay)
        : (this.newTodoDate || this.selectedDay || this.localTodayKey());
    const parts = baseStr.split('-');
    const initial =
      parts.length === 3
        ? new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
        : new Date();
    DatePickerDialog.show({
      start: new Date('2020-01-01'),
      end: new Date('2035-12-31'),
      selected: initial,
      onDateAccept: (value: Date) => {
        const y = value.getFullYear();
        const m = String(value.getMonth() + 1).padStart(2, '0');
        const d = String(value.getDate()).padStart(2, '0');
        const picked = `${y}-${m}-${d}`;
        if (target === 'start') {
          this.newTodoDate = picked;
          this.newTodoUndated = false;
          if (this.newTodoEndDate && this.newTodoEndDate < picked) {
            this.newTodoEndDate = '';
          }
        } else {
          this.newTodoEndDate = picked;
        }
      },
    });
  }

  private openTodoTimePicker(): void {
    const initial = new Date();
    const m = /^(\d{1,2}):(\d{2})$/.exec(this.newTodoTime.trim());
    if (m) {
      initial.setHours(Number(m[1]), Number(m[2]), 0, 0);
    }
    TimePickerDialog.show({
      selected: initial,
      useMilitaryTime: true,
      onAccept: (value: TimePickerResult) => {
        const hh = String(value.hour).padStart(2, '0');
        const mm = String(value.minute).padStart(2, '0');
        this.newTodoTime = `${hh}:${mm}`;
      },
    });
  }

  private saveTodoEditor(): void {
    const title = this.newTodoTitle.trim();
    if (!title) {
      this.newTodoError = this.uiLang === 'en' ? 'Please enter a to-do title' : '请输入待办内容';
      return;
    }
    const dateVal = this.newTodoUndated ? '' : this.newTodoDate;
    const endVal = dateVal && this.newTodoEndDate ? this.newTodoEndDate : '';
    if (endVal && endVal < dateVal) {
      this.newTodoError =
        this.uiLang === 'en' ? 'End date cannot be before start date' : '结束日期不能早于开始日期';
      return;
    }
    this.newTodoError = '';
    const timeVal = dateVal ? this.newTodoTime.trim() : '';
    if (this.editingTodoId) {
      PiBotStore.get().updateTodo(
        this.editingTodoId,
        title,
        dateVal,
        timeVal,
        endVal,
        this.newTodoColor,
        this.newTodoSticker,
      );
    } else {
      PiBotStore.get().addTodo(
        title,
        dateVal,
        timeVal,
        endVal,
        this.newTodoColor,
        this.newTodoSticker,
      );
      if (!dateVal) {
        this.undatedExpanded = true;
      } else {
        this.selectedDay = dateVal;
      }
    }
    this.editingTodoId = null;
    this.newTodoTitle = '';
    this.newTodoTime = '';
    this.newTodoEndDate = '';
    this.newTodoUndated = false;
    this.confirmingDeleteTodo = false;
    this.showNewTodoInput = false;
  }

  private relayHost(url: string): string {
    return url.replace(/^wss?:\/\//, '').split('/')[0] ?? url;
  }

  @Builder
  StatCard(value: number, label: string, warn: boolean = false) {
    Column({ space: 2 }) {
      Text(`${value}`)
        .fontSize(21)
        .fontWeight(FontWeight.Medium)
        .fontColor(warn && value > 0 ? this.colors().danger : this.colors().textPrimary)
      Text(label)
        .fontSize(12)
        .fontColor(this.colors().textSecondary)
        .maxLines(1)
    }
    .alignItems(HorizontalAlign.Start)
    .layoutWeight(1)
    .padding({ left: 12, right: 12, top: 10, bottom: 10 })
    .backgroundColor(this.colors().cardTranslucent)
    .borderRadius(16)
  }

  @Builder
  PiBotMascotAvatar(isGroup: boolean = false) {
    Stack({ alignContent: Alignment.BottomEnd }) {
      Stack({ alignContent: Alignment.Center }) {
        Column()
          .width(46)
          .height(46)
          .borderRadius(18)
          .backgroundColor(isGroup ? '#FF309B' : this.colors().brand)
        Row({ space: 7 }) {
          Column()
            .width(4)
            .height(10)
            .borderRadius(2)
            .backgroundColor('#FFFFFF')
          Column()
            .width(4)
            .height(10)
            .borderRadius(2)
            .backgroundColor('#FFFFFF')
        }
        .offset({ y: -1 })
      }
      .width(46)
      .height(46)

      // Star / Group corner badge matching android-chats-guide.png
      Stack({ alignContent: Alignment.Center }) {
        Column()
          .width(18)
          .height(18)
          .borderRadius(9)
          .backgroundColor(isGroup ? '#FF309B' : this.colors().brand)
          .border({ width: 2, color: this.colors().bg })
        Text(isGroup ? this.tr('groupBadgeChar') : '★')
          .fontSize(8)
          .fontColor('#FFFFFF')
      }
      .offset({ x: 2, y: 2 })
    }
    .width(48)
    .height(48)
  }

  @Builder
  SettingIconRow(
    iconName: string,
    dotBg: string,
    title: string,
    hint: string,
    trailing: string,
    onTap?: () => void,
  ) {
    SettingIconRowView({
      iconName,
      dotBg,
      title,
      hint,
      trailing,
      onTap,
    })
  }

  @Builder
  ChatTabContent() {
    Stack({ alignContent: Alignment.Top }) {
      Column()
        .width('100%')
        .height(178)
        .linearGradient({
          angle: 150,
          colors: [
            ['#389159FE', 0.0],
            ['#009159FE', 1.0],
          ],
        })
        .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP])

      Refresh({ refreshing: $$this.isRefreshing }) {
        Scroll() {
          Column({ space: 14 }) {
            // Header Row matching ChatListScreen.tsx (对话 + 通讯录 + +)
          Row({ space: 8 }) {
            Column({ space: 4 }) {
              Text(this.tr('chat'))
                .fontSize(26)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
              Row({ space: 6 }) {
                Circle()
                  .width(7)
                  .height(7)
                  .fill(
                    this.isOnline()
                      ? this.colors().ok
                      : this.colors().textSecondary,
                  )
                Text(this.statusText())
                  .fontSize(13)
                  .fontColor(this.colors().textSecondary)
              }
            }
            .alignItems(HorizontalAlign.Start)
            .layoutWeight(1)

            Button(this.uiLang === 'en' ? 'Contacts' : '通讯录')
              .height(34)
              .fontSize(13.5)
              .fontWeight(FontWeight.Medium)
              .fontColor(this.colors().textPrimary)
              .backgroundColor(this.colors().cardTranslucent)
              .borderRadius(17)
              .padding({ left: 14, right: 14 })
              .onClick(() => {
                router.pushUrl({ url: 'pages/ContactsPage' });
              })

            Stack({ alignContent: Alignment.Center }) {
              PiBotIcon({
                name: 'plus',
                iconColor: this.isOnline()
                  ? this.colors().textPrimary
                  : this.colors().textSecondary,
                iconSize: 18,
                iconStrokeWidth: 1.8,
              })
            }
            .width(34)
            .height(34)
            .backgroundColor(this.colors().cardTranslucent)
            .borderRadius(17)
            .opacity(this.isOnline() ? 1 : 0.45)
            .onClick(() => {
              if (!this.isOnline()) return;
              router.pushUrl({
                url: 'pages/ContactsPage',
                params: { openCreateGroup: true },
              });
            })
          }
          .width('100%')

          Text(this.greetingText())
            .fontSize(13)
            .fontColor(this.colors().textSecondary)
            .width('100%')

          Row({ space: 8 }) {
            this.StatCard(this.runningTaskCount(), this.tr('statWorking'), false)
            this.StatCard(this.approvals.length, this.tr('statWaiting'), true)
            this.StatCard(this.completedTaskCount(), this.tr('statDoneToday'), false)
          }
          .width('100%')

          // SearchField matching apps/mobile/src/ui/controls.tsx (height 40, radius 14, soft shadow)
          Row({ space: 8 }) {
            PiBotIcon({
              name: 'search',
              iconColor: this.colors().textSecondary,
              iconSize: 17,
              iconStrokeWidth: 1.7,
            })
            TextInput({ placeholder: this.tr('search'), text: this.searchQuery })
              .backgroundColor(Color.Transparent)
              .placeholderColor(this.colors().textSecondary)
              .fontColor(this.colors().textPrimary)
              .fontSize(14)
              .layoutWeight(1)
              .onChange((val: string) => {
                this.searchQuery = val;
              })
          }
          .width('100%')
          .height(42)
          .padding({ left: 12, right: 12 })
          .backgroundColor(this.colors().card)
          .borderRadius(14)
          .shadow({ radius: 14, color: this.colors().shadowColor, offsetY: 2 })

          if (this.computers.length === 0) {
            Column({ space: 14 }) {
              this.PiBotMascotAvatar(false)
              Text(this.tr('pairConnectTitle'))
                .fontSize(17)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
              Text(this.tr('pairBannerDesc'))
                .fontSize(13)
                .fontColor(this.colors().textSecondary)
                .textAlign(TextAlign.Center)
                .lineHeight(20)
              Button(this.tr('pairBannerCta'))
                .width('100%')
                .height(46)
                .fontSize(15)
                .fontWeight(FontWeight.Medium)
                .backgroundColor(this.colors().tealPrimary)
                .fontColor(this.colors().onTone)
                .borderRadius(23)
                .onClick(() => router.pushUrl({ url: 'pages/PairingPage' }))
            }
            .width('100%')
            .padding(22)
            .backgroundColor(this.colors().card)
            .borderRadius(20)
            .shadow({ radius: 12, color: this.colors().shadowColor, offsetY: 2 })
            .alignItems(HorizontalAlign.Center)
          } else if (this.filteredConversations().length === 0) {
            Column({ space: 10 }) {
              Text(this.connectionPath === 'connecting' ? this.tr('syncingConversations') : this.tr('noConversationsYet'))
                .fontSize(15)
                .fontColor(this.colors().textSecondary)
              Button(this.tr('refreshConversations'))
                .height(38)
                .fontSize(13.5)
                .backgroundColor(this.colors().card)
                .fontColor(this.colors().chatTint.ink)
                .border({ width: 1, color: this.colors().border })
                .borderRadius(19)
                .padding({ left: 18, right: 18 })
                .onClick(() => PiBotStore.get().connectActive())
            }
            .width('100%')
            .padding(28)
            .alignItems(HorizontalAlign.Center)
          } else {
            Column({ space: 4 }) {
              ForEach(this.filteredConversations(), (item: ConversationView) => {
                Row({ space: 12 }) {
                  ConversationAvatarView({
                    kind: item.kind,
                    looks: item.looks,
                    memberCount: item.memberCount,
                    isMain: item.isMain,
                    avatarSize: 46,
                  })
                  Column({ space: 4 }) {
                    Row({ space: 6 }) {
                      Row({ space: 6 }) {
                        Text(item.name)
                          .fontSize(16)
                          .fontWeight(FontWeight.Medium)
                          .fontColor(this.colors().textPrimary)
                          .maxLines(1)
                          .textOverflow({ overflow: TextOverflow.Ellipsis })
                        if (item.unreadCount > 0) {
                          Circle()
                            .width(8)
                            .height(8)
                            .fill('#1084FE')
                        }
                      }
                      .layoutWeight(1)
                      Row({ space: 4 }) {
                        if (item.pinned) {
                          PiBotIcon({
                            name: 'pin',
                            iconColor: this.colors().textSecondary,
                            iconSize: 11,
                            iconStrokeWidth: 1.7,
                          })
                        }
                        Text(formatListTime(item.updatedAt, this.uiLang))
                          .fontSize(12)
                          .fontColor(this.colors().textSecondary)
                      }
                    }
                    .width('100%')
                    Text(item.lastMessagePreview)
                      .fontSize(13.5)
                      .fontColor(this.colors().textSecondary)
                      .maxLines(1)
                      .textOverflow({ overflow: TextOverflow.Ellipsis })
                      .width('100%')
                  }
                  .alignItems(HorizontalAlign.Start)
                  .layoutWeight(1)
                }
                .width('100%')
                .padding({ top: 10, bottom: 10, left: 4, right: 4 })
                .onClick(() =>
                  router.pushUrl({
                    url: 'pages/ConversationPage',
                    params: { conversationId: item.id, name: item.name, kind: item.kind },
                  }),
                )
                .gesture(
                  LongPressGesture({ repeat: false }).onAction(() => {
                    this.convActionTarget = item;
                  }),
                )
              }, (item: ConversationView) =>
                `${item.id}_${item.updatedAt}_${item.pinned}_${item.unreadCount}_${item.lastMessagePreview.length}`,
              )
            }
            .width('100%')
          }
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
          if (this.isOnline()) {
            await PiBotStore.get().refreshDesktopState();
          } else {
            await PiBotStore.get().connectActive();
          }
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

  /**
   * Todos tab matching `apps/mobile/src/features/todos/TodosScreen.tsx`:
   * Year-Month title + ‹ / › / + header pills + Month Calendar Grid + selected day list.
   */
  @Builder
  TodosTabContent() {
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
            // Header: "2026年12月" + syncedAt subtitle + ‹ › +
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
              if (this.showNewTodoInput) {
                this.showNewTodoInput = false;
              } else {
                this.openNewTodoEditor();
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

          // Month Calendar Card (TodoMonth)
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

          // Selected Day Section (matching "12月5日 周六 · N 项")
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
                  .onClick(() => this.openEditTodoEditor(todo))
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

          // Collapsible Undated Section ("未定日期 · N 项")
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
                      .onClick(() => this.openEditTodoEditor(todo))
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

          // Footnote matching TodosScreen.tsx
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

  @Builder
  TasksTabContent() {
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
            .onClick(() => PiBotStore.get().refreshTasks())
          }
          .width('100%')

          Row({ space: 8 }) {
            this.StatCard(this.runningTaskCount(), this.tr('summaryRunning'), false)
            this.StatCard(this.approvals.length, this.tr('summaryWaiting'), true)
            this.StatCard(this.completedTaskCount(), this.tr('summaryDone'), false)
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

          // Section 1: In progress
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

          // Section 2: Routines + Pause All / Resume All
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

          // Section 3: Recently finished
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

  @Builder
  ApprovalsTabContent() {
    Stack({ alignContent: Alignment.Top }) {
      Column()
        .width('100%')
        .height(178)
        .linearGradient({
          angle: 150,
          colors: [
            ['#38FFA826', 0.0],
            ['#00FFA826', 1.0],
          ],
        })
        .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP])

      Refresh({ refreshing: $$this.isRefreshing }) {
        Scroll() {
          Column({ space: 12 }) {
            Column({ space: 4 }) {
              Text(this.tr('approvals'))
                .fontSize(26)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
              Text(
                this.approvals.length + this.heldPlans.length + this.routineProposals.length > 0
                  ? this.tr1(
                      'approvalsWaitingLine',
                      'count',
                      this.approvals.length + this.heldPlans.length + this.routineProposals.length,
                    )
                : this.tr('approvalsNone'),
            )
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
          }
          .width('100%')
          .alignItems(HorizontalAlign.Start)

          if (!this.isOnline()) {
            Text(this.tr('approvalsOffline'))
              .fontSize(12.5)
              .lineHeight(18)
              .fontColor(this.colors().textSecondary)
              .width('100%')
              .padding({ left: 14, right: 14, top: 10, bottom: 10 })
              .backgroundColor(this.colors().cardTranslucent)
              .borderRadius(14)
          }

          if (this.heldPlans.length > 0) {
            Column({ space: 10 }) {
              Text(this.tr('heldPlansTitle'))
                .fontSize(13.5)
                .fontWeight(FontWeight.Medium)
                .fontColor(this.colors().textSecondary)
                .width('100%')

              ForEach(
                this.heldPlans,
                (plan: HeldPlanView) => {
                  Column({ space: 8 }) {
                    Row({ space: 6 }) {
                      Text(plan.groupName)
                        .fontSize(15)
                        .fontWeight(FontWeight.Bold)
                        .fontColor(this.colors().textPrimary)
                        .layoutWeight(1)
                      if (plan.totalSteps > 0) {
                        Text(`${plan.doneSteps}/${plan.totalSteps}`)
                          .fontSize(11.5)
                          .fontColor(this.colors().approvalsTint.ink)
                          .padding({ left: 8, right: 8, top: 2, bottom: 2 })
                          .borderRadius(8)
                          .backgroundColor(this.colors().approvalsTint.washTop)
                      }
                      Button(this.tr('viewEvidenceBtn'))
                        .height(26)
                        .fontSize(11.5)
                        .backgroundColor(this.colors().bubble)
                        .fontColor(this.colors().textPrimary)
                        .borderRadius(13)
                        .padding({ left: 8, right: 8 })
                        .onClick(() => {
                          router.pushUrl({
                            url: 'pages/GroupEvidencePage',
                            params: {
                              groupId: plan.groupId,
                              groupName: plan.groupName,
                              workflowRunId: plan.workflowRunId,
                            },
                          });
                        })
                    }
                    .width('100%')

                    Text(plan.goal)
                      .fontSize(14)
                      .lineHeight(20)
                      .fontColor(this.colors().textPrimary)
                      .width('100%')

                    Text(plan.reason)
                      .fontSize(12.5)
                      .fontColor(this.colors().textSecondary)
                      .width('100%')

                    Row({ space: 8 }) {
                      Button(this.tr('planContinue'))
                        .layoutWeight(1)
                        .height(34)
                        .fontSize(13)
                        .backgroundColor(this.colors().ok)
                        .fontColor('#FFFFFF')
                        .borderRadius(17)
                        .onClick(() => {
                          PiBotStore.get().chooseHeldPlan(plan, 'continue');
                        })
                      Button(this.tr('planStartNew'))
                        .layoutWeight(1)
                        .height(34)
                        .fontSize(13)
                        .backgroundColor(this.colors().bubble)
                        .fontColor(this.colors().textPrimary)
                        .borderRadius(17)
                        .onClick(async () => {
                          const goal = await PiBotStore.get().chooseHeldPlan(plan, 'new_plan');
                          router.pushUrl({
                            url: 'pages/ConversationPage',
                            params: {
                              conversationId: plan.groupId,
                              name: plan.groupName,
                              kind: 'group',
                              draft: goal || plan.goal,
                            },
                          });
                        })
                      Button(this.tr('planStop'))
                        .layoutWeight(1)
                        .height(34)
                        .fontSize(13)
                        .backgroundColor(this.colors().dangerBg)
                        .fontColor(this.colors().danger)
                        .borderRadius(17)
                        .onClick(() => {
                          PiBotStore.get().chooseHeldPlan(plan, 'stop');
                        })
                    }
                    .width('100%')
                  }
                  .width('100%')
                  .padding(14)
                  .borderRadius(18)
                  .backgroundColor(this.colors().card)
                  .border({ width: 1, color: this.colors().approvalsTint.fill })
                  .shadow({ radius: 8, color: this.colors().shadowColor, offsetY: 1 })
                },
                (plan: HeldPlanView) => plan.workflowRunId,
              )
            }
            .width('100%')
          }

          if (this.routineProposals.length > 0) {
            Column({ space: 10 }) {
              Text(this.tr('routineProposalsTitle'))
                .fontSize(13.5)
                .fontWeight(FontWeight.Medium)
                .fontColor(this.colors().textSecondary)
                .width('100%')

              ForEach(
                this.routineProposals,
                (prop: RoutineProposalView) => {
                  Column({ space: 8 }) {
                    Row({ space: 6 }) {
                      Text(prop.botName)
                        .fontSize(15)
                        .fontWeight(FontWeight.Bold)
                        .fontColor(this.colors().textPrimary)
                        .layoutWeight(1)
                      if (prop.scheduleText.length > 0) {
                        Text(prop.scheduleText)
                          .fontSize(11.5)
                          .fontColor(this.colors().approvalsTint.ink)
                          .padding({ left: 8, right: 8, top: 2, bottom: 2 })
                          .borderRadius(8)
                          .backgroundColor(this.colors().approvalsTint.washTop)
                      }
                    }
                    .width('100%')

                    Text(prop.title)
                      .fontSize(14)
                      .lineHeight(20)
                      .fontColor(this.colors().textPrimary)
                      .width('100%')

                    if (prop.needsComputer) {
                      Text(this.tr('proposalNeedsComputer'))
                        .fontSize(12.5)
                        .fontColor(this.colors().textSecondary)
                        .width('100%')
                    } else {
                      Row({ space: 8 }) {
                        Button(this.tr('proposalAcceptBtn'))
                          .layoutWeight(1)
                          .height(34)
                          .fontSize(13)
                          .backgroundColor(this.colors().ok)
                          .fontColor(this.colors().onTone)
                          .borderRadius(17)
                          .onClick(() => {
                            PiBotStore.get().resolveRoutineProposal(prop, true);
                          })
                        Button(this.tr('proposalDeclineBtn'))
                          .layoutWeight(1)
                          .height(34)
                          .fontSize(13)
                          .backgroundColor(this.colors().dangerBg)
                          .fontColor(this.colors().danger)
                          .borderRadius(17)
                          .onClick(() => {
                            PiBotStore.get().resolveRoutineProposal(prop, false);
                          })
                      }
                      .width('100%')
                    }
                  }
                  .width('100%')
                  .padding(14)
                  .borderRadius(18)
                  .backgroundColor(this.colors().card)
                  .border({ width: 1, color: this.colors().approvalsTint.fill })
                  .shadow({ radius: 8, color: this.colors().shadowColor, offsetY: 1 })
                },
                (prop: RoutineProposalView) => prop.id,
              )
            }
            .width('100%')
          }

          if (this.approvals.length === 0 && this.heldPlans.length === 0 && this.routineProposals.length === 0) {
            Column({ space: 12 }) {
              PiBotIcon({
                name: 'inbox',
                iconColor: this.colors().textSecondary,
                iconSize: 44,
                iconStrokeWidth: 1.5,
              })
              Text(this.tr('approvalsEmpty'))
                .fontSize(17)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
              Text(this.tr('approvalsEmptyHint'))
                .fontSize(13.5)
                .fontColor(this.colors().textSecondary)
                .textAlign(TextAlign.Center)
                .lineHeight(20)
            }
            .width('100%')
            .padding({ left: 28, right: 28, top: 108 })
            .alignItems(HorizontalAlign.Center)
          } else {
            Column({ space: 10 }) {
              ForEach(this.approvals, (card: ApprovalView) => {
                Column({ space: 8 }) {
                  Row({ space: 6 }) {
                    Text(card.botName)
                      .fontSize(15)
                      .fontWeight(FontWeight.Bold)
                      .fontColor(this.colors().textPrimary)
                    if (card.riskLevel === 'dangerous') {
                      Text(this.tr('danger'))
                        .fontSize(11)
                        .fontColor(this.colors().danger)
                        .backgroundColor(this.colors().dangerBg)
                        .padding({ left: 7, right: 7, top: 2, bottom: 2 })
                        .borderRadius(8)
                    }
                    Blank()
                    Text(formatListTime(card.createdAt))
                      .fontSize(12)
                      .fontColor(this.colors().textSecondary)
                  }
                  .width('100%')

                  Text(card.actionTitle)
                    .fontSize(14.5)
                    .fontWeight(FontWeight.Medium)
                    .fontColor(this.colors().textPrimary)
                    .width('100%')

                  if (card.summary.length > 0) {
                    Text(card.summary)
                      .fontSize(13)
                      .lineHeight(18)
                      .fontColor(this.colors().textSecondary)
                      .maxLines(2)
                      .textOverflow({ overflow: TextOverflow.Ellipsis })
                      .width('100%')
                  }

                  Row({ space: 8 }) {
                    if (card.desktopOnly) {
                      Text(this.tr('desktopOnly'))
                        .fontSize(12)
                        .fontColor(this.colors().textSecondary)
                        .layoutWeight(1)
                    } else {
                      Button(this.tr('deny'))
                        .height(34)
                        .fontSize(13)
                        .fontColor(this.colors().danger)
                        .backgroundColor(this.colors().dangerBg)
                        .borderRadius(17)
                        .padding({ left: 14, right: 14 })
                        .onClick(() => PiBotStore.get().decideApproval(card, 'deny'))
                      Button(card.riskLevel === 'dangerous' ? this.tr('approvalReview') : this.tr('allow'))
                        .height(34)
                        .fontSize(13)
                        .fontColor('#FFFFFF')
                        .backgroundColor(
                          card.riskLevel === 'dangerous'
                            ? this.colors().danger
                            : this.colors().brand,
                        )
                        .borderRadius(17)
                        .padding({ left: 14, right: 14 })
                        .onClick(() => PiBotStore.get().decideApproval(card, 'allow'))
                      Blank()
                    }
                    Button(this.tr('approvalOpen'))
                      .height(34)
                      .fontSize(12.5)
                      .fontColor(this.colors().textSecondary)
                      .backgroundColor(this.colors().bubble)
                      .borderRadius(17)
                      .padding({ left: 12, right: 12 })
                      .onClick(() =>
                        router.pushUrl({
                          url: 'pages/ApprovalDetailPage',
                          params: { approvalId: card.id },
                        }),
                      )
                  }
                  .width('100%')
                  .padding({ top: 4 })
                }
                .width('100%')
                .padding(16)
                .backgroundColor(this.colors().card)
                .borderRadius(20)
                .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })
              }, (card: ApprovalView) => card.id)

              Text(this.tr('approvalsFootChat'))
                .fontSize(12)
                .fontColor(this.colors().textSecondary)
                .width('100%')
                .padding({ left: 4, right: 4, top: 4 })
            }
            .width('100%')
          }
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
          await Promise.all([
            PiBotStore.get().refreshApprovals(),
            PiBotStore.get().refreshHeldPlans(),
          ]);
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

  /**
   * Devices tab matching `apps/mobile/src/features/devices/DevicesScreen.tsx`:
   * LinkCard at top + SettingRow cards with colored circular icon dots.
   */
  @Builder
  DevicesTabContent() {
    Stack({ alignContent: Alignment.Top }) {
      Column()
        .width('100%')
        .height(178)
        .linearGradient({
          angle: 150,
          colors: [
            ['#3800A693', 0.0],
            ['#0000A693', 1.0],
          ],
        })
        .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP])

      Scroll() {
        Column({ space: 14 }) {
          Row() {
            Text(this.tr('devices'))
              .fontSize(26)
              .fontWeight(FontWeight.Bold)
              .fontColor(this.colors().textPrimary)
            Blank()
          }
          .width('100%')

          // Top LinkCard (matching apps/mobile/src/features/devices/LinkCard.tsx)
          if (this.activeComputer()) {
            Column({ space: 10 }) {
              // Phone <---dashed wire---> Laptop
              Row({ space: 10 }) {
                Stack({ alignContent: Alignment.Center }) {
                  Column()
                    .width(46)
                    .height(46)
                    .borderRadius(14)
                    .backgroundColor(this.colors().bubble)
                  PiBotIcon({
                    name: 'phone',
                    iconColor: this.colors().textPrimary,
                    iconSize: 22,
                    iconStrokeWidth: 1.8,
                  })
                }

                AnimatedLinkWire({
                  live: this.isOnline() || this.connectionPath === 'connecting',
                  wireColor: this.isOnline()
                    ? this.colors().ok
                    : this.connectionPath === 'connecting'
                      ? this.colors().textSecondary
                      : this.colors().border,
                })
                  .layoutWeight(1)

                Stack({ alignContent: Alignment.Center }) {
                  Column()
                    .width(46)
                    .height(46)
                    .borderRadius(14)
                    .backgroundColor(this.colors().bubble)
                  PiBotIcon({
                    name: 'laptop',
                    iconColor: this.colors().textPrimary,
                    iconSize: 22,
                    iconStrokeWidth: 1.8,
                  })
                }
              }
              .width('100%')
              .alignItems(VerticalAlign.Center)

              // Status + path + computer name
              Row({ space: 8 }) {
                Row({ space: 6 }) {
                  BreathingStatusDot({
                    live: this.isOnline(),
                    dotColor: this.isOnline() ? this.colors().ok : this.colors().approvalsTint.ink,
                  })

                  Text(
                    this.isOnline()
                      ? this.tr('linkConnected')
                      : this.connectionPath === 'connecting'
                        ? this.tr('linkConnecting')
                        : this.tr('linkOffline'),
                  )
                    .fontSize(13)
                    .fontWeight(FontWeight.Medium)
                    .fontColor(
                      this.isOnline() ? this.colors().ok : this.colors().approvalsTint.ink,
                    )

                  if (this.connectionPath === 'relay') {
                    Text(this.tr('pathRelay'))
                      .fontSize(13)
                      .fontColor(this.colors().textSecondary)
                      .decoration({ type: TextDecorationType.Underline })
                      .onClick(() => {
                        this.showConnectionHint = !this.showConnectionHint;
                      })
                  } else if (this.connectionPath === 'lan') {
                    Text(`· ${this.tr('pathLan')}`)
                      .fontSize(13)
                      .fontColor(this.colors().textSecondary)
                  } else if (this.connectionPath === 'punched') {
                    Text(`· ${this.tr('pathTunnel')}`)
                      .fontSize(13)
                      .fontColor(this.colors().textSecondary)
                  } else if (this.connectionPath === 'direct') {
                    Text(`· ${this.tr('pathDirect')}`)
                      .fontSize(13)
                      .fontColor(this.colors().textSecondary)
                  }
                }
                .alignItems(VerticalAlign.Center)

                Blank()

                Text(this.activeComputer()!.name)
                  .fontSize(13)
                  .fontColor(this.colors().textSecondary)
                  .maxLines(1)
                  .textOverflow({ overflow: TextOverflow.Ellipsis })
              }
              .width('100%')
              .alignItems(VerticalAlign.Center)

              if (
                this.connectionPath === 'lan' ||
                this.connectionPath === 'punched' ||
                this.connectionPath === 'direct'
              ) {
                Text(this.tr('pathDirectHint'))
                  .fontSize(12.5)
                  .lineHeight(18)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')
              }

              if (this.connectionPath === 'relay' && this.showConnectionHint) {
                Text(this.tr('pathRelayHint'))
                  .fontSize(12.5)
                  .lineHeight(18)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')
              }

              if (!this.isOnline() && this.connectionPath !== 'connecting') {
                if (this.lastError) {
                  Text(this.lastError)
                    .fontSize(12)
                    .fontColor(this.colors().approvalsTint.ink)
                    .width('100%')
                }
                Button(this.tr('reconnectNow'))
                  .width('100%')
                  .height(38)
                  .fontSize(13.5)
                  .backgroundColor(this.colors().bubble)
                  .fontColor(this.colors().textPrimary)
                  .borderRadius(19)
                  .onClick(() => PiBotStore.get().connectActive())
              }

              // Safety code row (wraps cleanly like flexWrap: "wrap" in LinkCard.tsx)
              Flex({
                wrap: FlexWrap.Wrap,
                justifyContent: FlexAlign.SpaceBetween,
                alignItems: ItemAlign.Center,
              }) {
                Row({ space: 4 }) {
                  Text(this.tr('code'))
                    .fontSize(12.5)
                    .fontColor(this.colors().textPrimary)
                  Text(this.formatSafetyCode(this.activeComputer()!.safetyCode))
                    .fontSize(12.5)
                    .fontColor(this.colors().textPrimary)
                    .letterSpacing(1.2)
                }
                .margin({ right: 8, bottom: 2 })

                Text(this.tr('codeHint'))
                  .fontSize(12.5)
                  .lineHeight(18)
                  .fontColor(this.colors().textSecondary)
              }
              .width('100%')

              // Network Diagnostics Panel (desktop version, path, RTT, relay reason)
              Divider().color(this.colors().border).margin({ top: 4, bottom: 4 })
              Column({ space: 6 }) {
                Row() {
                  Text(this.tr('netDiagTitle'))
                    .fontSize(13)
                    .fontWeight(FontWeight.Medium)
                    .fontColor(this.colors().textPrimary)
                    .layoutWeight(1)
                  Button(this.measuringRtt ? this.tr('netDiagMeasuring') : this.tr('netDiagMeasureBtn'))
                    .height(26)
                    .fontSize(11.5)
                    .enabled(!this.measuringRtt && this.isOnline())
                    .backgroundColor(this.colors().bubble)
                    .fontColor(this.colors().textPrimary)
                    .borderRadius(13)
                    .padding({ left: 10, right: 10 })
                    .onClick(async () => {
                      this.measuringRtt = true;
                      await PiBotStore.get().measureLinkRtt();
                      this.measuringRtt = false;
                    })
                }
                .width('100%')

                Row() {
                  Text(this.tr('netDiagDesktopVersion'))
                    .fontSize(12)
                    .fontColor(this.colors().textSecondary)
                    .layoutWeight(1)
                  Text(this.desktopVersion ? `v${this.desktopVersion}` : this.tr('netDiagUnknown'))
                    .fontSize(12)
                    .fontColor(this.colors().textPrimary)
                }
                .width('100%')

                Row() {
                  Text(this.tr('netDiagRttLabel'))
                    .fontSize(12)
                    .fontColor(this.colors().textSecondary)
                    .layoutWeight(1)
                  Text(this.lastRttMs > 0 ? `${this.lastRttMs} ms` : '—')
                    .fontSize(12)
                    .fontColor(this.lastRttMs > 0 ? this.colors().ok : this.colors().textSecondary)
                }
                .width('100%')

                if (this.lanDiag.length > 0) {
                  Row({ space: 8 }) {
                    Text(this.tr('netDiagRelayReason'))
                      .fontSize(12)
                      .fontColor(this.colors().textSecondary)
                    Text(this.lanDiag)
                      .fontSize(11.5)
                      .fontColor(this.colors().textSecondary)
                      .maxLines(1)
                      .textOverflow({ overflow: TextOverflow.Ellipsis })
                      .layoutWeight(1)
                      .textAlign(TextAlign.End)
                  }
                  .width('100%')
                }
              }
              .width('100%')
            }
            .width('100%')
            .padding(16)
            .backgroundColor(this.colors().card)
            .borderRadius(20)
            .shadow({ radius: 10, color: '#10000000', offsetY: 1 })
          } else {
            Column({ space: 10 }) {
              Text(this.tr('pairTitle'))
                .fontSize(16)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
              Text(this.tr('pairHint'))
                .fontSize(13)
                .fontColor(this.colors().textSecondary)
              Button(this.tr('pairScan'))
                .width('100%')
                .height(44)
                .borderRadius(22)
                .backgroundColor(this.colors().tealPrimary)
                .fontColor('#FFFFFF')
                .onClick(() => router.pushUrl({ url: 'pages/PairingPage' }))
            }
            .width('100%')
            .padding(16)
            .backgroundColor(this.colors().card)
            .borderRadius(20)
            .shadow({ radius: 10, color: '#10000000', offsetY: 1 })
            .alignItems(HorizontalAlign.Start)
          }

          // Other paired computers
          if (this.computers.length > 1) {
            Text(this.tr('otherComputers'))
              .fontSize(13)
              .fontWeight(FontWeight.Medium)
              .fontColor(this.colors().textSecondary)
              .width('100%')

            Column() {
              ForEach(
                this.computers.filter((c) => c.id !== this.activeComputer()?.id),
                (pc: PairedComputerView) => {
                  SettingIconRowView({
                    iconName: 'laptop',
                    dotBg: '#666970',
                    title: pc.name,
                    hint: this.relayHost(pc.relay),
                    trailing: this.tr('connect'),
                    onTap: () => PiBotStore.get().selectComputer(pc.id),
                  })
                },
                (pc: PairedComputerView) => pc.id,
              )
            }
            .width('100%')
            .backgroundColor(this.colors().card)
            .borderRadius(20)
            .shadow({ radius: 10, color: '#10000000', offsetY: 1 })
          }

          // Section: 能力与数据 (matching Capabilities in DevicesScreen.tsx)
          if (this.activeComputer()) {
            Text(this.tr('capabilitiesSection'))
              .fontSize(13)
              .fontWeight(FontWeight.Medium)
              .fontColor(this.colors().textSecondary)
              .width('100%')

            Column() {
              SettingIconRowView({
                iconName: 'puzzle',
                dotBg: '#1084FE',
                title: this.tr('endpointsTitle'),
                hint: this.tr('endpointsEntryHint'),
                trailing: '›',
                onTap: () => router.pushUrl({ url: 'pages/EndpointCapabilitiesPage' }),
              })
              Divider().color(this.colors().border).margin({ left: 62, right: 16 })
              SettingIconRowView({
                iconName: 'camera',
                dotBg: '#FF309B',
                title: this.tr('phoneDataTitle'),
                hint: this.tr('phoneDataEntryHint'),
                trailing: '›',
                onTap: () => router.pushUrl({ url: 'pages/PhoneDataPage' }),
              })
              Divider().color(this.colors().border).margin({ left: 62, right: 16 })
              SettingIconRowView({
                iconName: 'message',
                dotBg: '#00A693',
                title: this.tr('offlineEntryTitle'),
                hint: this.tr('offlineEntryHint'),
                trailing: '›',
                onTap: () => router.pushUrl({ url: 'pages/OfflineSettingsPage' }),
              })
            }
            .width('100%')
            .backgroundColor(this.colors().card)
            .borderRadius(20)
            .shadow({ radius: 10, color: '#10000000', offsetY: 1 })
          }

          // Section: 通知与安全 (matching NotifyCard in DevicesScreen.tsx)
          Text(this.tr('notifyAndSecurity'))
            .fontSize(13)
            .fontWeight(FontWeight.Medium)
            .fontColor(this.colors().textSecondary)
            .width('100%')

          Column() {
            Row({ space: 12 }) {
              Stack({ alignContent: Alignment.Center }) {
                Column()
                  .width(34)
                  .height(34)
                  .borderRadius(17)
                  .backgroundColor('#FFA826')
                PiBotIcon({
                  name: 'bell',
                  iconColor: '#FFFFFF',
                  iconSize: 17,
                  iconStrokeWidth: 1.8,
                })
              }

              Column({ space: 2 }) {
                Text(this.tr('notifyTitle'))
                  .fontSize(15)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(this.colors().textPrimary)
                Text(this.tr('notifyHint'))
                  .fontSize(12.5)
                  .lineHeight(18)
                  .fontColor(this.colors().textSecondary)
              }
              .alignItems(HorizontalAlign.Start)
              .layoutWeight(1)

              Toggle({ type: ToggleType.Switch, isOn: this.notificationsEnabled })
                .onChange((isOn: boolean) => {
                  if (isOn !== this.notificationsEnabled) {
                    PiBotStore.get().setNotificationsEnabled(isOn);
                  }
                })
            }
            .width('100%')
            .padding({ left: 14, right: 14, top: 12, bottom: 12 })

            Divider().color(this.colors().border).margin({ left: 62, right: 16 })
            SettingIconRowView({
              iconName: 'up',
              dotBg: '#FF6700',
              title: this.tr('pushTitle'),
              hint: this.tr(this.pushHintKey()),
              trailing: '',
            })
            Divider().color(this.colors().border).margin({ left: 62, right: 16 })
            SettingIconRowView({
              iconName: 'lock',
              dotBg: '#FF309B',
              title: this.tr('faceSetting'),
              hint: this.tr('faceSettingHint'),
              trailing: '',
            })
          }
          .width('100%')
          .backgroundColor(this.colors().card)
          .borderRadius(20)
          .shadow({ radius: 10, color: '#10000000', offsetY: 1 })

          // Section: 通用 (matching DisplaySettings.tsx: Language + Appearance segmented controls)
          Text(this.tr('generalSection'))
            .fontSize(13)
            .fontWeight(FontWeight.Medium)
            .fontColor(this.colors().textSecondary)
            .width('100%')

          Column() {
            // Language choice
            Column({ space: 8 }) {
              Text(this.tr('languageTitle'))
                .fontSize(15)
                .fontWeight(FontWeight.Medium)
                .fontColor(this.colors().textPrimary)
                .width('100%')
              Row({ space: 4 }) {
                Text(this.tr('followSystem'))
                  .layoutWeight(1)
                  .height(32)
                  .textAlign(TextAlign.Center)
                  .fontSize(13)
                  .fontWeight(
                    this.languagePref === 'system' ? FontWeight.Medium : FontWeight.Regular,
                  )
                  .fontColor(
                    this.languagePref === 'system'
                      ? this.colors().textPrimary
                      : this.colors().textSecondary,
                  )
                  .backgroundColor(
                    this.languagePref === 'system' ? this.colors().card : Color.Transparent,
                  )
                  .borderRadius(9)
                  .shadow(
                    this.languagePref === 'system'
                      ? { radius: 4, color: '#14000000', offsetY: 1 }
                      : { radius: 0, color: Color.Transparent },
                  )
                  .onClick(() => {
                    PiBotStore.get().setLanguagePref('system');
                  })

                Text(this.tr('langZh'))
                  .layoutWeight(1)
                  .height(32)
                  .textAlign(TextAlign.Center)
                  .fontSize(13)
                  .fontWeight(
                    this.languagePref === 'zh' ? FontWeight.Medium : FontWeight.Regular,
                  )
                  .fontColor(
                    this.languagePref === 'zh'
                      ? this.colors().textPrimary
                      : this.colors().textSecondary,
                  )
                  .backgroundColor(
                    this.languagePref === 'zh' ? this.colors().card : Color.Transparent,
                  )
                  .borderRadius(9)
                  .shadow(
                    this.languagePref === 'zh'
                      ? { radius: 4, color: '#14000000', offsetY: 1 }
                      : { radius: 0, color: Color.Transparent },
                  )
                  .onClick(() => {
                    PiBotStore.get().setLanguagePref('zh');
                  })

                Text(this.tr('langEn'))
                  .layoutWeight(1)
                  .height(32)
                  .textAlign(TextAlign.Center)
                  .fontSize(13)
                  .fontWeight(
                    this.languagePref === 'en' ? FontWeight.Medium : FontWeight.Regular,
                  )
                  .fontColor(
                    this.languagePref === 'en'
                      ? this.colors().textPrimary
                      : this.colors().textSecondary,
                  )
                  .backgroundColor(
                    this.languagePref === 'en' ? this.colors().card : Color.Transparent,
                  )
                  .borderRadius(9)
                  .shadow(
                    this.languagePref === 'en'
                      ? { radius: 4, color: '#14000000', offsetY: 1 }
                      : { radius: 0, color: Color.Transparent },
                  )
                  .onClick(() => {
                    PiBotStore.get().setLanguagePref('en');
                  })
              }
              .width('100%')
              .padding(3)
              .backgroundColor(this.colors().bubble)
              .borderRadius(12)
            }
            .width('100%')
            .padding({ left: 14, right: 14, top: 12, bottom: 12 })

            Divider().color(this.colors().border).margin({ left: 14, right: 14 })

            // Appearance choice
            Column({ space: 8 }) {
              Text(this.tr('appearanceTitle'))
                .fontSize(15)
                .fontWeight(FontWeight.Medium)
                .fontColor(this.colors().textPrimary)
                .width('100%')
              Row({ space: 4 }) {
                Text(this.tr('followSystem'))
                  .layoutWeight(1)
                  .height(32)
                  .textAlign(TextAlign.Center)
                  .fontSize(13)
                  .fontWeight(
                    this.appearancePref === 'system' ? FontWeight.Medium : FontWeight.Regular,
                  )
                  .fontColor(
                    this.appearancePref === 'system'
                      ? this.colors().textPrimary
                      : this.colors().textSecondary,
                  )
                  .backgroundColor(
                    this.appearancePref === 'system' ? this.colors().card : Color.Transparent,
                  )
                  .borderRadius(9)
                  .shadow(
                    this.appearancePref === 'system'
                      ? { radius: 4, color: '#14000000', offsetY: 1 }
                      : { radius: 0, color: Color.Transparent },
                  )
                  .onClick(() => {
                    PiBotStore.get().setAppearancePref('system');
                  })

                Text(this.tr('themeLight'))
                  .layoutWeight(1)
                  .height(32)
                  .textAlign(TextAlign.Center)
                  .fontSize(13)
                  .fontWeight(
                    this.appearancePref === 'light' ? FontWeight.Medium : FontWeight.Regular,
                  )
                  .fontColor(
                    this.appearancePref === 'light'
                      ? this.colors().textPrimary
                      : this.colors().textSecondary,
                  )
                  .backgroundColor(
                    this.appearancePref === 'light' ? this.colors().card : Color.Transparent,
                  )
                  .borderRadius(9)
                  .shadow(
                    this.appearancePref === 'light'
                      ? { radius: 4, color: '#14000000', offsetY: 1 }
                      : { radius: 0, color: Color.Transparent },
                  )
                  .onClick(() => {
                    PiBotStore.get().setAppearancePref('light');
                  })

                Text(this.tr('themeDark'))
                  .layoutWeight(1)
                  .height(32)
                  .textAlign(TextAlign.Center)
                  .fontSize(13)
                  .fontWeight(
                    this.appearancePref === 'dark' ? FontWeight.Medium : FontWeight.Regular,
                  )
                  .fontColor(
                    this.appearancePref === 'dark'
                      ? this.colors().textPrimary
                      : this.colors().textSecondary,
                  )
                  .backgroundColor(
                    this.appearancePref === 'dark' ? this.colors().card : Color.Transparent,
                  )
                  .borderRadius(9)
                  .shadow(
                    this.appearancePref === 'dark'
                      ? { radius: 4, color: '#14000000', offsetY: 1 }
                      : { radius: 0, color: Color.Transparent },
                  )
                  .onClick(() => {
                    PiBotStore.get().setAppearancePref('dark');
                  })
              }
              .width('100%')
              .padding(3)
              .backgroundColor(this.colors().bubble)
              .borderRadius(12)
            }
            .width('100%')
            .padding({ left: 14, right: 14, top: 12, bottom: 12 })
          }
          .width('100%')
          .backgroundColor(this.colors().card)
          .borderRadius(20)
          .shadow({ radius: 10, color: '#10000000', offsetY: 1 })

          // Section: 连接与隐私 (matching Connection section in DevicesScreen.tsx)
          Text(this.tr('connectionSection'))
            .fontSize(13)
            .fontWeight(FontWeight.Medium)
            .fontColor(this.colors().textSecondary)
            .width('100%')

          Column() {
            if (this.activeComputer()) {
              SettingIconRowView({
                iconName: 'globe',
                dotBg: '#666970',
                title: this.tr('devicePrivacy'),
                hint: this.privacyExpanded
                  ? this.tr1('relayHint', 'host', this.relayHost(this.activeComputer()!.relay))
                  : '',
                trailing: '',
                onTap: () => {
                  this.privacyExpanded = !this.privacyExpanded;
                },
              })
              Divider().color(this.colors().border).margin({ left: 62, right: 16 })
            }
            SettingIconRowView({
              iconName: 'hand',
              dotBg: '#00A85F',
              title: this.tr('scopeTitle'),
              hint: this.tr('scopeHint'),
              trailing: '',
            })
            if (this.activeComputer()) {
              Divider().color(this.colors().border).margin({ left: 16, right: 16 })
              Row() {
                Text(this.tr('unpair'))
                  .fontSize(15)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(this.colors().danger)
              }
              .width('100%')
              .padding({ left: 16, right: 16, top: 14, bottom: 14 })
              .onClick(() => {
                this.confirmingUnpair = true;
              })
            }
          }
          .width('100%')
          .backgroundColor(this.colors().card)
          .borderRadius(20)
          .shadow({ radius: 10, color: '#10000000', offsetY: 1 })

          Text(this.tr('devicesFoot'))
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
    .width('100%')
    .height('100%')
    .backgroundColor(this.colors().bg)
    .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP])
  }

  @Builder
  FloatingGlassTabBar() {
    Row() {
      Row() {
        ForEach(this.tabItems, (tab: TabDescriptor) => {
          Column({ space: 2 }) {
            Stack({ alignContent: Alignment.TopEnd }) {
              PiBotIcon({
                name: tab.icon,
                iconColor:
                  this.currentTab === tab.index
                    ? this.tintForTab(tab.index).ink
                    : this.colors().textSecondary,
                iconSize: 22,
                iconStrokeWidth: this.currentTab === tab.index ? 2.0 : 1.7,
              })
              if (tab.index === 0 && this.conversations.some((c) => c.unreadCount > 0)) {
                Circle()
                  .width(8)
                  .height(8)
                  .fill('#1084FE')
                  .offset({ x: 3, y: -2 })
              }
              if (tab.index === 3 && this.approvals.length + this.heldPlans.length + this.routineProposals.length > 0) {
                Text(`${this.approvals.length + this.heldPlans.length + this.routineProposals.length}`)
                  .fontSize(10)
                  .fontColor('#FFFFFF')
                  .backgroundColor(this.colors().brand)
                  .padding({ left: 4, right: 4, top: 1, bottom: 1 })
                  .borderRadius(8)
                  .offset({ x: 8, y: -4 })
              }
            }
            Text(
              tab.index === 0
                ? this.tr('chat')
                : tab.index === 1
                  ? this.tr('todos')
                  : tab.index === 2
                    ? this.tr('tasks')
                    : tab.index === 3
                      ? this.tr('approvals')
                      : this.tr('devices'),
            )
              .fontSize(11)
              .fontWeight(this.currentTab === tab.index ? FontWeight.Bold : FontWeight.Normal)
              .fontColor(
                this.currentTab === tab.index
                  ? this.tintForTab(tab.index).ink
                  : this.colors().textSecondary,
              )
          }
          .layoutWeight(1)
          .height(50)
          .justifyContent(FlexAlign.Center)
          .borderRadius(22)
          .backgroundColor(this.currentTab === tab.index ? this.colors().glassOn : Color.Transparent)
          .shadow(
            this.currentTab === tab.index
              ? { radius: 8, color: this.colors().shadowColor, offsetY: 1 }
              : { radius: 0, color: Color.Transparent },
          )
          .onClick(() => {
            this.currentTab = tab.index;
          })
        }, (tab: TabDescriptor) => `${tab.index}_${this.uiLang}`)
      }
      .width('100%')
      .height(62)
      .padding({ left: 6, right: 6 })
      .backgroundColor(this.colors().glassBg)
      .backdropBlur(24)
      .border({ width: 1, color: this.colors().glassEdge })
      .borderRadius(28)
      .shadow({ radius: 18, color: this.colors().shadowColor, offsetY: 4 })
    }
    .width('100%')
    .padding({ left: 14, right: 14, bottom: 8 })
  }

  build() {
    Stack({ alignContent: Alignment.Bottom }) {
      Column() {
        if (this.currentTab === 0) {
          this.ChatTabContent()
        } else if (this.currentTab === 1) {
          this.TodosTabContent()
        } else if (this.currentTab === 2) {
          this.TasksTabContent()
        } else if (this.currentTab === 3) {
          this.ApprovalsTabContent()
        } else {
          this.DevicesTabContent()
        }
      }
      .width('100%')
      .height('100%')
      .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP])

      this.FloatingGlassTabBar()

      if (this.convActionTarget) {
        Stack({ alignContent: Alignment.Bottom }) {
          Column()
            .width('100%')
            .height('100%')
            .backgroundColor('#66000000')
            .onClick(() => {
              this.convActionTarget = null;
            })

          Column({ space: 10 }) {
            Column()
              .width(38)
              .height(4)
              .borderRadius(2)
              .backgroundColor(this.colors().border)

            Text(this.convActionTarget.name)
              .fontSize(17)
              .fontWeight(FontWeight.Bold)
              .fontColor(this.colors().textPrimary)
              .width('100%')

            Button(this.tr('markAsRead'))
              .width('100%')
              .height(44)
              .fontSize(15)
              .backgroundColor(this.colors().bubble)
              .fontColor(this.colors().textPrimary)
              .borderRadius(22)
              .onClick(() => {
                if (this.convActionTarget) {
                  PiBotStore.get().markConversationRead(this.convActionTarget.id);
                }
                this.convActionTarget = null;
              })

            Button(this.convActionTarget.kind === 'group' ? this.tr('groupSettings') : this.tr('botSettings'))
              .width('100%')
              .height(44)
              .fontSize(15)
              .backgroundColor(this.colors().bubble)
              .fontColor(this.colors().textPrimary)
              .borderRadius(22)
              .onClick(() => {
                const target = this.convActionTarget;
                this.convActionTarget = null;
                if (target) {
                  if (target.kind === 'group') {
                    router.pushUrl({
                      url: 'pages/GroupSettingsPage',
                      params: { groupId: target.id, name: target.name },
                    });
                  } else {
                    router.pushUrl({
                      url: 'pages/BotSettingsPage',
                      params: { botId: target.id, name: target.name },
                    });
                  }
                }
              })

            Button(this.tr('cancel'))
              .width('100%')
              .height(42)
              .fontSize(14.5)
              .backgroundColor(Color.Transparent)
              .fontColor(this.colors().textSecondary)
              .onClick(() => {
                this.convActionTarget = null;
              })
          }
          .width('100%')
          .padding({ left: 18, right: 18, top: 10, bottom: 28 })
          .borderRadius({ topLeft: 22, topRight: 22 })
          .backgroundColor(this.colors().card)
        }
        .width('100%')
        .height('100%')
      }

      if (this.showNewTodoInput) {
        Stack({ alignContent: Alignment.Bottom }) {
          Column()
            .width('100%')
            .height('100%')
            .backgroundColor('#66000000')
            .onClick(() => {
              this.showNewTodoInput = false;
              this.confirmingDeleteTodo = false;
            })

          Column({ space: 14 }) {
            Row() {
              Column()
                .width(36)
                .height(4)
                .borderRadius(2)
                .backgroundColor(this.colors().border)
            }
            .width('100%')
            .justifyContent(FlexAlign.Center)

            Row() {
              Text(
                this.editingTodoId
                  ? (this.uiLang === 'en' ? 'Edit to-do' : '编辑待办')
                  : (this.uiLang === 'en' ? 'New to-do' : '新建待办'),
              )
                .fontSize(18)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
                .layoutWeight(1)

              Stack({ alignContent: Alignment.Center }) {
                PiBotIcon({
                  name: 'close',
                  iconColor: this.colors().textSecondary,
                  iconSize: 16,
                  iconStrokeWidth: 2,
                })
              }
              .width(30)
              .height(30)
              .borderRadius(15)
              .backgroundColor(this.colors().bubble)
              .onClick(() => {
                this.showNewTodoInput = false;
                this.confirmingDeleteTodo = false;
              })
            }
            .width('100%')

            Scroll() {
              Column({ space: 14 }) {
                TextInput({
                  placeholder: this.uiLang === 'en' ? 'What needs to be done?' : '输入待办标题…',
                  text: this.newTodoTitle,
                })
                  .height(44)
                  .fontSize(15)
                  .fontColor(this.colors().textPrimary)
                  .placeholderColor(this.colors().textSecondary)
                  .backgroundColor(this.colors().bubble)
                  .borderRadius(14)
                  .padding({ left: 14, right: 14 })
                  .enterKeyType(EnterKeyType.Done)
                  .onChange((val: string) => {
                    this.newTodoTitle = val;
                    if (this.newTodoError && val.trim().length > 0) {
                      this.newTodoError = '';
                    }
                  })
                  .onSubmit(() => this.saveTodoEditor())

                // Date row
                Column({ space: 6 }) {
                  Text(this.uiLang === 'en' ? 'Date' : '日期')
                    .fontSize(12.5)
                    .fontWeight(FontWeight.Medium)
                    .fontColor(this.colors().textSecondary)
                    .width('100%')
                  Row({ space: 8 }) {
                    Row({ space: 6 }) {
                      PiBotIcon({
                        name: 'calendar',
                        iconColor: !this.newTodoUndated
                          ? this.colors().todosTint.ink
                          : this.colors().textSecondary,
                        iconSize: 15,
                        iconStrokeWidth: 1.8,
                      })
                      Text(
                        this.newTodoUndated
                          ? this.tr('todoNoDate')
                          : (this.newTodoDate || this.selectedDay),
                      )
                        .fontSize(13.5)
                        .fontColor(
                          !this.newTodoUndated
                            ? this.colors().todosTint.ink
                            : this.colors().textSecondary,
                        )
                    }
                    .height(36)
                    .padding({ left: 12, right: 14 })
                    .backgroundColor(
                      !this.newTodoUndated ? this.colors().accentBg : this.colors().bubble,
                    )
                    .borderRadius(18)
                    .onClick(() => this.openTodoDatePicker('start'))

                    if (!this.newTodoUndated) {
                      Row({ space: 4 }) {
                        PiBotIcon({
                          name: 'close',
                          iconColor: this.colors().textSecondary,
                          iconSize: 13,
                          iconStrokeWidth: 2,
                        })
                        Text(this.uiLang === 'en' ? 'Clear' : '不定日期')
                          .fontSize(12.5)
                          .fontColor(this.colors().textSecondary)
                      }
                      .height(36)
                      .padding({ left: 10, right: 12 })
                      .backgroundColor(this.colors().bubble)
                      .borderRadius(18)
                      .onClick(() => {
                        this.newTodoUndated = true;
                        this.newTodoTime = '';
                        this.newTodoEndDate = '';
                      })
                    }
                  }
                  .width('100%')
                }
                .width('100%')

                // Time & End Date (only when dated)
                if (!this.newTodoUndated) {
                  Row({ space: 12 }) {
                    Column({ space: 6 }) {
                      Text(this.uiLang === 'en' ? 'Time (optional)' : '时间（选填）')
                        .fontSize(12.5)
                        .fontWeight(FontWeight.Medium)
                        .fontColor(this.colors().textSecondary)
                        .width('100%')
                      Row({ space: 6 }) {
                        Row({ space: 6 }) {
                          PiBotIcon({
                            name: 'clock',
                            iconColor: this.newTodoTime
                              ? this.colors().todosTint.ink
                              : this.colors().textSecondary,
                            iconSize: 14,
                            iconStrokeWidth: 1.8,
                          })
                          Text(
                            this.newTodoTime
                              ? this.newTodoTime
                              : (this.uiLang === 'en' ? 'Pick time' : '选择时间'),
                          )
                            .fontSize(13)
                            .fontColor(
                              this.newTodoTime
                                ? this.colors().todosTint.ink
                                : this.colors().textSecondary,
                            )
                        }
                        .height(36)
                        .padding({ left: 12, right: 12 })
                        .backgroundColor(
                          this.newTodoTime ? this.colors().accentBg : this.colors().bubble,
                        )
                        .borderRadius(18)
                        .onClick(() => this.openTodoTimePicker())

                        if (this.newTodoTime.length > 0) {
                          Stack({ alignContent: Alignment.Center }) {
                            PiBotIcon({
                              name: 'close',
                              iconColor: this.colors().textSecondary,
                              iconSize: 12,
                              iconStrokeWidth: 2,
                            })
                          }
                          .width(28)
                          .height(28)
                          .borderRadius(14)
                          .backgroundColor(this.colors().bubble)
                          .onClick(() => {
                            this.newTodoTime = '';
                          })
                        }
                      }
                    }
                    .alignItems(HorizontalAlign.Start)
                    .layoutWeight(1)

                    Column({ space: 6 }) {
                      Text(this.uiLang === 'en' ? 'End date (optional)' : '结束日期（选填）')
                        .fontSize(12.5)
                        .fontWeight(FontWeight.Medium)
                        .fontColor(this.colors().textSecondary)
                        .width('100%')
                      Row({ space: 6 }) {
                        Row({ space: 6 }) {
                          PiBotIcon({
                            name: 'calendar',
                            iconColor: this.newTodoEndDate
                              ? this.colors().todosTint.ink
                              : this.colors().textSecondary,
                            iconSize: 14,
                            iconStrokeWidth: 1.8,
                          })
                          Text(
                            this.newTodoEndDate
                              ? this.newTodoEndDate
                              : (this.uiLang === 'en' ? 'Single day' : '仅当天'),
                          )
                            .fontSize(13)
                            .fontColor(
                              this.newTodoEndDate
                                ? this.colors().todosTint.ink
                                : this.colors().textSecondary,
                            )
                        }
                        .height(36)
                        .padding({ left: 12, right: 12 })
                        .backgroundColor(
                          this.newTodoEndDate ? this.colors().accentBg : this.colors().bubble,
                        )
                        .borderRadius(18)
                        .onClick(() => this.openTodoDatePicker('end'))

                        if (this.newTodoEndDate.length > 0) {
                          Stack({ alignContent: Alignment.Center }) {
                            PiBotIcon({
                              name: 'close',
                              iconColor: this.colors().textSecondary,
                              iconSize: 12,
                              iconStrokeWidth: 2,
                            })
                          }
                          .width(28)
                          .height(28)
                          .borderRadius(14)
                          .backgroundColor(this.colors().bubble)
                          .onClick(() => {
                            this.newTodoEndDate = '';
                          })
                        }
                      }
                    }
                    .alignItems(HorizontalAlign.Start)
                    .layoutWeight(1)
                  }
                  .width('100%')
                }

                // Color picker (8 colors matching Android TodoSheet)
                Column({ space: 8 }) {
                  Text(this.uiLang === 'en' ? 'Color' : '颜色')
                    .fontSize(12.5)
                    .fontWeight(FontWeight.Medium)
                    .fontColor(this.colors().textSecondary)
                    .width('100%')
                  Row({ space: 12 }) {
                    ForEach(
                      TODO_COLORS,
                      (cKey: string) => {
                        Stack({ alignContent: Alignment.Center }) {
                          Column()
                            .width(28)
                            .height(28)
                            .borderRadius(14)
                            .backgroundColor(resolveTodoColorHex(cKey))
                            .border({
                              width: this.newTodoColor === cKey ? 2.5 : 0,
                              color: this.colors().textPrimary,
                            })
                        }
                        .width(32)
                        .height(32)
                        .onClick(() => {
                          this.newTodoColor = cKey;
                        })
                      },
                      (cKey: string) => `${cKey}_${this.newTodoColor === cKey}`,
                    )
                  }
                  .width('100%')
                }
                .width('100%')

                // Sticker picker (None + 12 emoji stickers matching Android TodoSheet)
                Column({ space: 8 }) {
                  Text(this.uiLang === 'en' ? 'Sticker' : '贴纸')
                    .fontSize(12.5)
                    .fontWeight(FontWeight.Medium)
                    .fontColor(this.colors().textSecondary)
                    .width('100%')
                  Flex({
                    wrap: FlexWrap.Wrap,
                    space: { main: { value: 8, unit: 1 }, cross: { value: 8, unit: 1 } },
                  }) {
                    Button(this.uiLang === 'en' ? 'None' : '无')
                      .fontSize(12.5)
                      .fontColor(
                        this.newTodoSticker === ''
                          ? this.colors().todosTint.ink
                          : this.colors().textSecondary,
                      )
                      .height(38)
                      .padding({ left: 14, right: 14 })
                      .backgroundColor(
                        this.newTodoSticker === ''
                          ? this.colors().accentBg
                          : this.colors().bubble,
                      )
                      .border({
                        width: this.newTodoSticker === '' ? 2 : 0,
                        color: this.colors().todosTint.fill,
                      })
                      .borderRadius(19)
                      .onClick(() => {
                        this.newTodoSticker = '';
                      })

                    ForEach(
                      TODO_STICKERS,
                      (st: TodoStickerItem) => {
                        Button({ type: ButtonType.Circle }) {
                          Text(st.emoji).fontSize(19)
                        }
                        .width(38)
                        .height(38)
                        .backgroundColor(
                          this.newTodoSticker === st.key
                            ? this.colors().accentBg
                            : this.colors().bubble,
                        )
                        .border({
                          width: this.newTodoSticker === st.key ? 2 : 0,
                          color: this.colors().todosTint.fill,
                        })
                        .onClick(() => {
                          this.newTodoSticker = this.newTodoSticker === st.key ? '' : st.key;
                        })
                      },
                      (st: TodoStickerItem) => st.key,
                    )
                  }
                  .width('100%')
                }
                .width('100%')

                if (this.newTodoError.length > 0) {
                  Text(this.newTodoError)
                    .fontSize(12.5)
                    .fontColor(this.colors().danger)
                    .width('100%')
                }

                Button(this.uiLang === 'en' ? 'Save' : '保存')
                  .width('100%')
                  .height(46)
                  .fontSize(15)
                  .fontWeight(FontWeight.Medium)
                  .fontColor('#FFFFFF')
                  .backgroundColor(this.colors().todosTint.fill)
                  .borderRadius(23)
                  .margin({ top: 4 })
                  .onClick(() => this.saveTodoEditor())

                if (this.editingTodoId) {
                  if (this.confirmingDeleteTodo) {
                    Column({ space: 8 }) {
                      Text(this.uiLang === 'en' ? 'Delete this to-do?' : '确定删除这条待办吗？')
                        .fontSize(13)
                        .fontColor(this.colors().textSecondary)
                        .width('100%')
                      Row({ space: 10 }) {
                        Button(this.tr('cancel'))
                          .layoutWeight(1)
                          .height(42)
                          .fontSize(14)
                          .fontColor(this.colors().textPrimary)
                          .backgroundColor(this.colors().bubble)
                          .borderRadius(21)
                          .onClick(() => {
                            this.confirmingDeleteTodo = false;
                          })
                        Button(this.uiLang === 'en' ? 'Delete' : '确认删除')
                          .layoutWeight(1)
                          .height(42)
                          .fontSize(14)
                          .fontColor('#FFFFFF')
                          .backgroundColor(this.colors().danger)
                          .borderRadius(21)
                          .onClick(() => {
                            if (this.editingTodoId) {
                              PiBotStore.get().deleteTodo(this.editingTodoId);
                            }
                            this.editingTodoId = null;
                            this.confirmingDeleteTodo = false;
                            this.showNewTodoInput = false;
                          })
                      }
                      .width('100%')
                    }
                    .width('100%')
                  } else {
                    Button(this.uiLang === 'en' ? 'Delete' : '删除待办')
                      .width('100%')
                      .height(44)
                      .fontSize(14.5)
                      .fontColor(this.colors().danger)
                      .backgroundColor(this.colors().dangerBg)
                      .borderRadius(22)
                      .onClick(() => {
                        this.confirmingDeleteTodo = true;
                      })
                  }
                }
              }
              .width('100%')
              .padding({ bottom: 8 })
            }
            .constraintSize({ maxHeight: '72%' })
            .scrollBar(BarState.Off)
          }
          .width('100%')
          .padding({ left: 20, right: 20, top: 10, bottom: 28 })
          .backgroundColor(this.colors().card)
          .borderRadius({ topLeft: 24, topRight: 24 })
          .shadow({ radius: 24, color: '#26000000', offsetY: -4 })
        }
        .width('100%')
        .height('100%')
        .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
      }

      if (this.confirmingUnpair && this.activeComputer()) {
        Stack({ alignContent: Alignment.Bottom }) {
          Column()
            .width('100%')
            .height('100%')
            .backgroundColor('#66000000')
            .onClick(() => {
              this.confirmingUnpair = false;
            })

          Column({ space: 12 }) {
            Row() {
              Column()
                .width(36)
                .height(4)
                .borderRadius(2)
                .backgroundColor(this.colors().border)
            }
            .width('100%')
            .justifyContent(FlexAlign.Center)
            .padding({ bottom: 4 })

            Text(this.tr('unpairTitle'))
              .fontSize(17)
              .fontWeight(FontWeight.Bold)
              .fontColor(this.colors().textPrimary)
              .width('100%')

            Text(this.tr('unpairHint'))
              .fontSize(13.5)
              .lineHeight(20)
              .fontColor(this.colors().textSecondary)
              .width('100%')

            Button(this.tr('unpair'))
              .width('100%')
              .height(46)
              .fontSize(15)
              .fontWeight(FontWeight.Medium)
              .borderRadius(23)
              .backgroundColor(this.colors().danger)
              .fontColor('#FFFFFF')
              .margin({ top: 4 })
              .onClick(() => {
                const pc = this.activeComputer();
                this.confirmingUnpair = false;
                if (pc) PiBotStore.get().unpairComputer(pc.id);
              })

            Button(this.tr('cancel'))
              .width('100%')
              .height(44)
              .fontSize(15)
              .borderRadius(22)
              .backgroundColor(Color.Transparent)
              .fontColor(this.colors().textSecondary)
              .onClick(() => {
                this.confirmingUnpair = false;
              })
          }
          .width('100%')
          .padding({ left: 20, right: 20, top: 12, bottom: 28 })
          .backgroundColor(this.colors().card)
          .borderRadius({ topLeft: 24, topRight: 24 })
          .shadow({ radius: 24, color: '#26000000', offsetY: -4 })
        }
        .width('100%')
        .height('100%')
        .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
      }
    }
    .width('100%')
    .height('100%')
    .backgroundColor(this.colors().bg)
    .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
  }
}
