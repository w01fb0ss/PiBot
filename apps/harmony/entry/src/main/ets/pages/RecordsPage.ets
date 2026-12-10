import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { PiBotStore } from '../core/PiBotStore';
import { AuditEntryView, ConversationView } from '../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';
import { PiBotIcon } from '../components/PiBotIcon';
import { formatClockTime, formatListTime, getLanguage, t, t1 } from '../core/I18n';

type RecordFilter = 'all' | 'chat' | 'routine' | 'command' | 'connector' | 'failed';

interface FilterChipItem {
  key: RecordFilter;
  labelKey: string;
}

@Entry
@Component
struct RecordsPage {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @StorageProp('statusBarHeightVp') statusBarHeight: number = 38;
  @State uiLang: 'zh' | 'en' = getLanguage();
  @State connectionPath: string = 'offline';
  @State entries: Array<AuditEntryView> = [];
  @State bots: Array<ConversationView> = [];
  @State selectedBotId: string = '';
  @State filter: RecordFilter = 'all';
  @State loading: boolean = true;
  @State isRefreshing: boolean = false;
  @State expandedId: string = '';
  @State syncedAt: string = '';
  @State toastText: string = '';

  private unsubscribe: (() => void) | null = null;
  private toastTimer: number = -1;
  private readonly filterItems: Array<FilterChipItem> = [
    { key: 'all', labelKey: 'recordFilterAll' },
    { key: 'chat', labelKey: 'recordFilterChat' },
    { key: 'routine', labelKey: 'recordFilterRoutine' },
    { key: 'command', labelKey: 'recordFilterCommand' },
    { key: 'connector', labelKey: 'recordFilterConnector' },
    { key: 'failed', labelKey: 'recordFilterFailed' },
  ];

  aboutToAppear(): void {
    const store = PiBotStore.get();
    this.syncFromStore(store);
    this.unsubscribe = store.subscribe(() => this.syncFromStore(store));
    this.loadRecords();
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

  private showToast(msg: string): void {
    this.toastText = msg;
    if (this.toastTimer >= 0) {
      clearTimeout(this.toastTimer);
    }
    this.toastTimer = setTimeout(() => {
      this.toastText = '';
      this.toastTimer = -1;
    }, 1800);
  }

  private syncFromStore(store: PiBotStore): void {
    this.connectionPath = store.connectionPath;
    this.bots = store.conversations.filter((c) => c.kind === 'bot');
    this.uiLang = getLanguage();
  }

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private tr(key: string): string {
    return t(key, this.uiLang);
  }

  private isOnline(): boolean {
    return (
      this.connectionPath === 'lan' ||
      this.connectionPath === 'direct' ||
      this.connectionPath === 'punched' ||
      this.connectionPath === 'relay'
    );
  }

  private async loadRecords(manual: boolean = false): Promise<void> {
    if (!this.isOnline()) {
      this.loading = false;
      this.isRefreshing = false;
      if (manual) {
        this.showToast(this.tr('recordsOffline'));
      }
      return;
    }
    this.loading = true;
    try {
      const botFilter = this.selectedBotId.length > 0 ? this.selectedBotId : undefined;
      this.entries = await PiBotStore.get().listAuditEntries(botFilter);
      this.syncedAt = new Date().toISOString();
      if (manual) {
        this.showToast(this.tr('toastRefreshed'));
      }
    } finally {
      this.loading = false;
      this.isRefreshing = false;
    }
  }

  private matchesFilter(entry: AuditEntryView): boolean {
    if (this.filter === 'all') return true;
    const kind = entry.kind.toLowerCase();
    const outcome = entry.outcome.toLowerCase();
    if (this.filter === 'failed') {
      return outcome === 'failed' || outcome === 'error' || outcome === 'denied';
    }
    if (this.filter === 'chat') {
      return kind.includes('chat') || kind.includes('message') || kind.includes('turn');
    }
    if (this.filter === 'routine') {
      return kind.includes('routine') || kind.includes('schedule');
    }
    if (this.filter === 'command') {
      return kind.includes('command') || kind.includes('shell') || kind.includes('exec') || kind.includes('tool');
    }
    if (this.filter === 'connector') {
      return kind.includes('connector') || kind.includes('mcp') || kind.includes('plugin');
    }
    return true;
  }

  private filteredEntries(): Array<AuditEntryView> {
    return this.entries.filter((e) => this.matchesFilter(e));
  }

  private outcomeColor(outcome: string): string {
    const low = outcome.toLowerCase();
    if (low === 'failed' || low === 'error' || low === 'denied') return this.colors().danger;
    if (low === 'ok' || low === 'completed' || low === 'allowed' || low === 'success') {
      return this.colors().ok;
    }
    return this.colors().textSecondary;
  }

  build() {
    Stack({ alignContent: Alignment.Top }) {
    Column() {
      // NavBar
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
          try {
            router.back();
          } catch {
            router.replaceUrl({ url: 'pages/Index' });
          }
        })

        Column({ space: 2 }) {
          Text(this.tr('records'))
            .fontSize(17.5)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
          Text(
            this.syncedAt.length > 0
              ? t1('recordsSynced', 'time', formatClockTime(this.syncedAt), this.uiLang)
              : this.tr('recordsNote'),
          )
            .fontSize(11.5)
            .fontColor(this.colors().textSecondary)
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
        }
        .alignItems(HorizontalAlign.Start)
        .layoutWeight(1)

        Button({ type: ButtonType.Circle }) {
          if (this.loading) {
            LoadingProgress()
              .width(18)
              .height(18)
              .color(this.colors().tasksTint.ink)
          } else {
            PiBotIcon({
              name: 'refresh',
              iconColor: this.colors().textPrimary,
              iconSize: 18,
              iconStrokeWidth: 1.9,
            })
          }
        }
        .width(36)
        .height(36)
        .backgroundColor(Color.Transparent)
        .enabled(!this.loading)
        .onClick(() => {
          this.loadRecords(true);
        })
      }
      .width('100%')
      .padding({ left: 10, right: 10, top: this.statusBarHeight + 6, bottom: 10 })
      .backgroundColor(this.colors().card)
      .border({ width: { bottom: 0.5 }, color: this.colors().border })

      // Filter chips
      Scroll() {
        Row({ space: 8 }) {
          ForEach(
            this.filterItems,
            (item: FilterChipItem) => {
              Text(this.tr(item.labelKey))
                .fontSize(13)
                .fontWeight(this.filter === item.key ? FontWeight.Medium : FontWeight.Normal)
                .fontColor(
                  this.filter === item.key ? this.colors().onTone : this.colors().textPrimary,
                )
                .padding({ left: 12, right: 12, top: 6, bottom: 6 })
                .borderRadius(15)
                .backgroundColor(
                  this.filter === item.key ? this.colors().tasksTint.fill : this.colors().card,
                )
                .border({
                  width: this.filter === item.key ? 0 : 0.5,
                  color: this.colors().border,
                })
                .onClick(() => {
                  this.filter = item.key;
                })
            },
            (item: FilterChipItem) => `${item.key}_${this.filter === item.key}_${this.uiLang}`,
          )
        }
        .padding({ left: 16, right: 16, top: 10, bottom: 6 })
      }
      .scrollable(ScrollDirection.Horizontal)
      .scrollBar(BarState.Off)
      .width('100%')

      // Bot scope chips
      if (this.bots.length > 1) {
        Scroll() {
          Row({ space: 8 }) {
            Text(this.tr('recordScopeAll'))
              .fontSize(12)
              .fontColor(
                this.selectedBotId === '' ? this.colors().tasksTint.ink : this.colors().textSecondary,
              )
              .padding({ left: 10, right: 10, top: 5, bottom: 5 })
              .borderRadius(12)
              .backgroundColor(
                this.selectedBotId === '' ? this.colors().tasksTint.washTop : this.colors().bubble,
              )
              .onClick(() => {
                if (this.selectedBotId !== '') {
                  this.selectedBotId = '';
                  this.loadRecords();
                }
              })

            ForEach(
              this.bots,
              (bot: ConversationView) => {
                Text(bot.name)
                  .fontSize(12)
                  .fontColor(
                    this.selectedBotId === bot.id
                      ? this.colors().tasksTint.ink
                      : this.colors().textSecondary,
                  )
                  .padding({ left: 10, right: 10, top: 5, bottom: 5 })
                  .borderRadius(12)
                  .backgroundColor(
                    this.selectedBotId === bot.id
                      ? this.colors().tasksTint.washTop
                      : this.colors().bubble,
                  )
                  .onClick(() => {
                    if (this.selectedBotId !== bot.id) {
                      this.selectedBotId = bot.id;
                      this.loadRecords();
                    }
                  })
              },
              (bot: ConversationView) => `${bot.id}_${this.selectedBotId === bot.id}`,
            )
          }
          .padding({ left: 16, right: 16, top: 2, bottom: 6 })
        }
        .scrollable(ScrollDirection.Horizontal)
        .scrollBar(BarState.Off)
        .width('100%')
      }

      Refresh({ refreshing: $$this.isRefreshing }) {
        Scroll() {
          Column({ space: 10 }) {
            if (!this.isOnline()) {
              Text(this.tr('recordsOffline'))
                .fontSize(12.5)
                .lineHeight(18)
                .fontColor(this.colors().textSecondary)
                .width('100%')
                .padding({ left: 14, right: 14, top: 10, bottom: 10 })
                .backgroundColor(this.colors().cardTranslucent)
                .borderRadius(14)
            }

            if (this.loading && this.entries.length === 0) {
              Text(this.tr('loading'))
                .fontSize(14)
                .fontColor(this.colors().textSecondary)
                .padding({ top: 48, bottom: 48 })
                .width('100%')
                .textAlign(TextAlign.Center)
            } else if (this.filteredEntries().length === 0) {
              Column({ space: 10 }) {
                PiBotIcon({
                  name: 'audit',
                  iconColor: this.colors().textSecondary,
                  iconSize: 38,
                  iconStrokeWidth: 1.5,
                })
                Text(this.isOnline() ? this.tr('recordsEmpty') : this.tr('recordsNotSynced'))
                  .fontSize(14)
                  .fontColor(this.colors().textSecondary)
                  .textAlign(TextAlign.Center)
                  .lineHeight(20)
              }
              .width('100%')
              .padding({ left: 24, right: 24, top: 64, bottom: 40 })
              .alignItems(HorizontalAlign.Center)
            } else {
              ForEach(
                this.filteredEntries(),
                (entry: AuditEntryView) => {
                  Column({ space: 6 }) {
                    Row({ space: 8 }) {
                      Text(entry.kind)
                        .fontSize(11.5)
                        .fontWeight(FontWeight.Medium)
                        .fontColor(this.colors().tasksTint.ink)
                        .padding({ left: 8, right: 8, top: 2, bottom: 2 })
                        .borderRadius(8)
                        .backgroundColor(this.colors().tasksTint.washTop)
                      if (entry.outcome.length > 0) {
                        Text(entry.outcome)
                          .fontSize(11.5)
                          .fontColor(this.outcomeColor(entry.outcome))
                      }
                      Blank()
                      if (entry.at.length > 0) {
                        Text(formatListTime(entry.at, this.uiLang))
                          .fontSize(11.5)
                          .fontColor(this.colors().textSecondary)
                      }
                    }
                    .width('100%')

                    Text(entry.summary || entry.kind)
                      .fontSize(14)
                      .lineHeight(20)
                      .fontColor(this.colors().textPrimary)
                      .maxLines(this.expandedId === entry.id ? 20 : 2)
                      .textOverflow({ overflow: TextOverflow.Ellipsis })
                      .width('100%')
                  }
                  .width('100%')
                  .padding(14)
                  .backgroundColor(this.colors().card)
                  .borderRadius(16)
                  .shadow({ radius: 8, color: this.colors().shadowColor, offsetY: 1 })
                  .onClick(() => {
                    this.expandedId = this.expandedId === entry.id ? '' : entry.id;
                  })
                },
                (entry: AuditEntryView) => `${entry.id}_${this.expandedId === entry.id}`,
              )
            }

            Text(this.tr('recordsFoot'))
              .fontSize(12)
              .lineHeight(18)
              .fontColor(this.colors().textSecondary)
              .textAlign(TextAlign.Center)
              .width('100%')
              .padding({ left: 8, right: 8, top: 8, bottom: 24 })
          }
          .width('100%')
          .padding({ left: 16, right: 16, top: 8, bottom: 28 })
        }
        .width('100%')
        .height('100%')
        .align(Alignment.Top)
        .scrollBar(BarState.Off)
      }
      .layoutWeight(1)
      .onRefreshing(() => {
        this.loadRecords(true);
      })
    }
    .width('100%')
    .height('100%')
    .backgroundColor(this.colors().bg)
    .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])

    if (this.toastText.length > 0) {
      Text(this.toastText)
        .fontSize(13)
        .fontColor(this.colors().onTone)
        .backgroundColor(this.colors().toastBg)
        .padding({ left: 14, right: 14, top: 8, bottom: 8 })
        .borderRadius(18)
        .margin({ top: this.statusBarHeight + 58 })
    }
    }
    .width('100%')
    .height('100%')
  }
}
