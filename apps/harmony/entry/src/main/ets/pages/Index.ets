import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { PiBotStore } from '../core/PiBotStore';
import {
  ApprovalView,
  ConversationView,
  HeldPlanView,
  PairedComputerView,
  RoutineProposalView,
  TodoView,
} from '../core/model/ViewModels';
import { PiBotColors, resolveColors, TabTintTokens } from '../core/ThemeTokens';
import { PiBotIcon } from '../components/PiBotIcon';
import { TodoEditorSheet } from '../components/TodoEditorSheet';
import { ChatTab } from '../tabs/ChatTab';
import { TodosTab } from '../tabs/TodosTab';
import { TasksTab } from '../tabs/TasksTab';
import { ApprovalsTab } from '../tabs/ApprovalsTab';
import { DevicesTab } from '../tabs/DevicesTab';
import { getLanguage, t } from '../core/I18n';

interface TabDescriptor {
  index: number;
  label: string;
  icon: string;
}

@Entry
@Component
struct Index {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @State currentTab: number = 0;
  @State computers: Array<PairedComputerView> = [];
  @State activeComputerId: string | null = null;
  @State conversations: Array<ConversationView> = [];
  @State approvals: Array<ApprovalView> = [];
  @State routineProposals: Array<RoutineProposalView> = [];
  @State heldPlans: Array<HeldPlanView> = [];
  @State confirmingUnpair: boolean = false;
  @State convActionTarget: ConversationView | null = null;
  @State showTodoEditor: boolean = false;
  @State editingTodoTarget: TodoView | null = null;
  @State todoDefaultDate: string = '';
  @State selectedDay: string = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`;
  @State uiLang: 'zh' | 'en' = getLanguage();

  private unsubscribe: (() => void) | null = null;

  private readonly tabItems: Array<TabDescriptor> = [
    { index: 0, label: 'chat', icon: 'message' },
    { index: 1, label: 'todos', icon: 'calendar' },
    { index: 2, label: 'tasks', icon: 'clock' },
    { index: 3, label: 'approvals', icon: 'inbox' },
    { index: 4, label: 'devices', icon: 'devices' },
  ];

  private tr(key: string): string {
    return t(key, this.uiLang);
  }

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private tintForTab(idx: number): TabTintTokens {
    const c = this.colors();
    if (idx === 1) return c.todosTint;
    if (idx === 2) return c.tasksTint;
    if (idx === 3) return c.approvalsTint;
    if (idx === 4) return c.devicesTint;
    return c.chatTint;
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
    this.computers = store.computers.slice();
    this.activeComputerId = store.activeComputerId;
    this.conversations = store.conversations.slice();
    this.approvals = store.approvals.slice();
    this.routineProposals = store.routineProposals.slice();
    this.heldPlans = store.heldPlans.slice();
    this.uiLang = getLanguage();
  }

  private activeComputer(): PairedComputerView | null {
    return this.computers.find((c) => c.id === this.activeComputerId) ?? this.computers[0] ?? null;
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
          ChatTab({
            onOpenConvActions: (conv: ConversationView) => {
              this.convActionTarget = conv;
            },
          })
        } else if (this.currentTab === 1) {
          TodosTab({
            selectedDay: $selectedDay,
            onAddTodo: (defaultDate: string) => {
              this.editingTodoTarget = null;
              this.todoDefaultDate = defaultDate;
              this.showTodoEditor = true;
            },
            onEditTodo: (todo: TodoView) => {
              this.editingTodoTarget = todo;
              this.todoDefaultDate = todo.date || this.selectedDay;
              this.showTodoEditor = true;
            },
          })
        } else if (this.currentTab === 2) {
          TasksTab()
        } else if (this.currentTab === 3) {
          ApprovalsTab()
        } else {
          DevicesTab({
            onRequestUnpair: () => {
              this.confirmingUnpair = true;
            },
          })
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

      if (this.showTodoEditor) {
        TodoEditorSheet({
          editingTodo: this.editingTodoTarget,
          defaultDate: this.todoDefaultDate,
          onClose: () => {
            this.showTodoEditor = false;
            this.editingTodoTarget = null;
          },
          onSavedDate: (dateVal: string) => {
            if (dateVal) {
              this.selectedDay = dateVal;
            }
          },
        })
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
