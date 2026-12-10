import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { PiBotStore } from '../core/PiBotStore';
import {
  ApprovalView,
  ConversationView,
  PairedComputerView,
  TaskRunView,
} from '../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';
import { ConversationAvatarView } from '../components/PiBotAvatar';
import { PiBotIcon } from '../components/PiBotIcon';
import { StatCardView } from '../components/StatCardView';
import { formatListTime, getLanguage, t, t1, t2 } from '../core/I18n';

@Component
export struct ChatTab {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @State isRefreshing: boolean = false;
  @State connectionPath: string = 'offline';
  @State computers: Array<PairedComputerView> = [];
  @State activeComputerId: string | null = null;
  @State conversations: Array<ConversationView> = [];
  @State approvals: Array<ApprovalView> = [];
  @State tasks: Array<TaskRunView> = [];
  @State searchQuery: string = '';
  @State uiLang: 'zh' | 'en' = getLanguage();

  onOpenConvActions?: (conv: ConversationView) => void;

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
    this.computers = store.computers.slice();
    this.activeComputerId = store.activeComputerId;
    this.conversations = store.conversations.slice();
    this.approvals = store.approvals.slice();
    this.tasks = store.tasks.slice();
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

  private runningTaskCount(): number {
    return this.tasks.filter(
      (task) =>
        task.status === 'running' || task.status === 'queued' || task.status === 'waiting_approval',
    ).length;
  }

  private completedTaskCount(): number {
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    return this.tasks.filter((task) => {
      if (task.status !== 'completed') return false;
      const dt = new Date(task.finishedAt ?? task.createdAt);
      if (!Number.isFinite(dt.getTime())) return false;
      const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      return key === today;
    }).length;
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

  private filteredConversations(): Array<ConversationView> {
    const q = this.searchQuery.trim().toLowerCase();
    if (!q) return this.conversations;
    return this.conversations.filter((c) => c.name.toLowerCase().includes(q));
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

  build() {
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
              StatCardView({ value: this.runningTaskCount(), label: this.tr('statWorking'), warn: false })
              StatCardView({ value: this.approvals.length, label: this.tr('statWaiting'), warn: true })
              StatCardView({ value: this.completedTaskCount(), label: this.tr('statDoneToday'), warn: false })
            }
            .width('100%')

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
                      if (this.onOpenConvActions) {
                        this.onOpenConvActions(item);
                      }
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
}
