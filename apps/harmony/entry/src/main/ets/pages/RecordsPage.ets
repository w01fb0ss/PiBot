import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { PiBotStore } from '../core/PiBotStore';
import { ConversationView, RecordItemView } from '../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';
import { PiBotIcon } from '../components/PiBotIcon';
import { RecordScopeSelection, RecordScopeSheet } from '../components/records/RecordScopeSheet';
import { RecordDetailSheet } from '../components/records/RecordDetailSheet';
import { formatClockTime, formatListTime, getLanguage, t, t1 } from '../core/I18n';

type RecordFilter = 'all' | 'chat' | 'routine' | 'command' | 'connector' | 'failed';

interface FilterChipItem {
  key: RecordFilter;
  labelKey: string;
}

interface CollapsedRecordGroup {
  id: string;
  rows: Array<RecordItemView>;
}

interface DayRecordSection {
  key: string;
  at: string;
  groups: Array<CollapsedRecordGroup>;
}

@Entry
@Component
struct RecordsPage {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @StorageProp('statusBarHeightVp') statusBarHeight: number = 38;
  @State uiLang: 'zh' | 'en' = getLanguage();
  @State connectionPath: string = 'offline';
  @State records: Array<RecordItemView> = [];
  @State recordsSyncedAt: string = '';
  @State conversations: Array<ConversationView> = [];
  @State filter: RecordFilter = 'all';
  @State scopeKind: string = '';
  @State scopeId: string = '';
  @State showScopeSheet: boolean = false;
  @State selectedRecord: RecordItemView | null = null;
  @State expandedGroupIds: Array<string> = [];
  @State isRefreshing: boolean = false;
  @State loaded: boolean = false;

  private unsubscribe: (() => void) | null = null;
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
    this.initRecords();
  }

  aboutToDisappear(): void {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  private syncFromStore(store: PiBotStore): void {
    this.connectionPath = store.connectionPath;
    this.records = store.records.slice();
    this.recordsSyncedAt = store.recordsSyncedAt;
    this.conversations = store.conversations.slice();
    this.uiLang = getLanguage();
  }

  private async initRecords(): Promise<void> {
    const store = PiBotStore.get();
    await store.loadCachedRecords();
    this.loaded = true;
    if (this.isOnline()) {
      await store.syncRecords();
    }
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

  private bots(): Array<ConversationView> {
    return this.conversations.filter((c) => c.kind === 'bot');
  }

  private groups(): Array<ConversationView> {
    return this.conversations.filter((c) => c.kind === 'group');
  }

  private scopeLabel(): string {
    if (!this.scopeId) return this.tr('recordScopeAll');
    const found = this.conversations.find((c) => c.id === this.scopeId);
    return found ? found.name : this.tr('recordScopeAll');
  }

  private dayKey(iso: string): string {
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return 'unknown';
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  }

  private dayLabel(iso: string): string {
    const dt = new Date(iso);
    if (!Number.isFinite(dt.getTime())) return '';
    const now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (dt.toDateString() === now.toDateString()) return this.tr('today');
    if (dt.toDateString() === yesterday.toDateString()) return this.tr('yesterday');
    if (this.uiLang === 'en') {
      const months: Array<string> = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const days: Array<string> = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      return `${days[dt.getDay()] ?? ''}, ${months[dt.getMonth()] ?? ''} ${dt.getDate()}`;
    }
    const daysZh: Array<string> = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    return `${dt.getMonth() + 1}月${dt.getDate()}日 ${daysZh[dt.getDay()] ?? ''}`;
  }

  private filteredRecords(): Array<RecordItemView> {
    return this.records.filter((r) => {
      if (this.filter === 'failed' && !r.failed) return false;
      if (this.filter !== 'all' && this.filter !== 'failed' && r.category !== this.filter) {
        return false;
      }
      if (this.scopeId.length > 0) {
        if (this.scopeKind === 'bot' && r.botId !== this.scopeId) return false;
        if (this.scopeKind === 'group' && r.groupId !== this.scopeId) return false;
      }
      return true;
    });
  }

  private buildDaySections(): Array<DayRecordSection> {
    const rows = this.filteredRecords();
    const sections: Array<DayRecordSection> = [];
    const byDay: Map<string, Array<RecordItemView>> = new Map();
    for (const row of rows) {
      const k = this.dayKey(row.at);
      let bucket = byDay.get(k);
      if (!bucket) {
        bucket = [];
        byDay.set(k, bucket);
        sections.push({ key: k, at: row.at, groups: [] });
      }
      bucket.push(row);
    }
    for (const sec of sections) {
      const items = byDay.get(sec.key) ?? [];
      const collapsed: Array<CollapsedRecordGroup> = [];
      for (const item of items) {
        const prev = collapsed.length > 0 ? collapsed[collapsed.length - 1] : null;
        if (prev && prev.rows[0].repeatKey === item.repeatKey) {
          prev.rows.push(item);
        } else {
          collapsed.push({ id: item.id, rows: [item] });
        }
      }
      sec.groups = collapsed;
    }
    return sections;
  }

  private toggleGroupExpanded(groupId: string): void {
    if (this.expandedGroupIds.includes(groupId)) {
      this.expandedGroupIds = this.expandedGroupIds.filter((id) => id !== groupId);
    } else {
      this.expandedGroupIds = [...this.expandedGroupIds, groupId];
    }
  }

  private outcomeColor(item: RecordItemView): string {
    if (item.failed) return this.colors().danger;
    const low = item.outcome.toLowerCase();
    if (low === 'ok' || low === 'completed' || low === 'allowed' || low === 'success') {
      return this.colors().ok;
    }
    return this.colors().textSecondary;
  }

  @Builder
  private recordRowBuilder(
    item: RecordItemView,
    whenText: string,
    count: number,
    nested: boolean,
    onTap: () => void,
  ) {
    Row({ space: 10 }) {
      Column({ space: 4 }) {
        Row({ space: 6 }) {
          Text(item.kind)
            .fontSize(11)
            .fontWeight(FontWeight.Medium)
            .fontColor(this.colors().tasksTint.ink)
            .padding({ left: 7, right: 7, top: 2, bottom: 2 })
            .borderRadius(7)
            .backgroundColor(this.colors().tasksTint.washTop)
          if (item.botName) {
            Text(item.botName)
              .fontSize(11.5)
              .fontColor(this.colors().textSecondary)
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
          }
          if (item.outcome.length > 0) {
            Text(item.outcome)
              .fontSize(11.5)
              .fontColor(this.outcomeColor(item))
          }
          Blank()
          Text(whenText)
            .fontSize(11.5)
            .fontColor(this.colors().textSecondary)
        }
        .width('100%')

        Row({ space: 6 }) {
          Text(item.summary || item.kind)
            .fontSize(14)
            .lineHeight(20)
            .fontColor(this.colors().textPrimary)
            .maxLines(2)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .layoutWeight(1)
          if (count > 1) {
            Text(t1('recordRepeat', 'count', count, this.uiLang))
              .fontSize(11.5)
              .fontWeight(FontWeight.Medium)
              .fontColor(this.colors().tasksTint.ink)
              .padding({ left: 7, right: 7, top: 2, bottom: 2 })
              .borderRadius(9)
              .backgroundColor(this.colors().bubble)
          }
        }
        .width('100%')
      }
      .alignItems(HorizontalAlign.Start)
      .layoutWeight(1)
    }
    .width('100%')
    .padding({
      left: nested ? 26 : 14,
      right: 14,
      top: 12,
      bottom: 12,
    })
    .onClick(onTap)
  }

  build() {
    Stack({ alignContent: Alignment.Top }) {
      Column() {
        // NavBar matching RecordsScreen.tsx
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
            Text(this.tr('recordsNote'))
              .fontSize(11.5)
              .fontColor(this.colors().textSecondary)
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
          }
          .alignItems(HorizontalAlign.Start)
          .layoutWeight(1)
        }
        .width('100%')
        .padding({ left: 10, right: 14, top: this.statusBarHeight + 6, bottom: 10 })
        .backgroundColor(this.colors().card)
        .border({ width: { bottom: 0.5 }, color: this.colors().border })

        // Single horizontal filter strip + trailing Scope pill (matching RecordsScreen.tsx)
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

            Row({ space: 4 }) {
              Text(this.scopeLabel())
                .fontSize(13)
                .fontWeight(this.scopeId.length > 0 ? FontWeight.Medium : FontWeight.Normal)
                .fontColor(
                  this.scopeId.length > 0 ? this.colors().onTone : this.colors().textPrimary,
                )
              PiBotIcon({
                name: 'chevron',
                iconColor:
                  this.scopeId.length > 0 ? this.colors().onTone : this.colors().textSecondary,
                iconSize: 12,
                iconStrokeWidth: 1.8,
              })
            }
            .padding({ left: 12, right: 10, top: 6, bottom: 6 })
            .borderRadius(15)
            .backgroundColor(
              this.scopeId.length > 0 ? this.colors().tasksTint.fill : this.colors().card,
            )
            .border({
              width: this.scopeId.length > 0 ? 0 : 0.5,
              color: this.colors().border,
            })
            .onClick(() => {
              this.showScopeSheet = true;
            })
          }
          .padding({ left: 16, right: 16, top: 10, bottom: 10 })
        }
        .scrollable(ScrollDirection.Horizontal)
        .scrollBar(BarState.Off)
        .width('100%')

        Refresh({ refreshing: $$this.isRefreshing }) {
          Scroll() {
            Column({ space: 12 }) {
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

              if (this.loaded && !this.recordsSyncedAt && this.records.length === 0) {
                Column({ space: 10 }) {
                  PiBotIcon({
                    name: 'audit',
                    iconColor: this.colors().textSecondary,
                    iconSize: 38,
                    iconStrokeWidth: 1.5,
                  })
                  Text(this.tr('recordsNotSynced'))
                    .fontSize(14)
                    .fontColor(this.colors().textSecondary)
                    .textAlign(TextAlign.Center)
                    .lineHeight(20)
                }
                .width('100%')
                .padding({ left: 24, right: 24, top: 64, bottom: 40 })
                .alignItems(HorizontalAlign.Center)
              } else if (this.buildDaySections().length === 0) {
                Column({ space: 10 }) {
                  PiBotIcon({
                    name: 'audit',
                    iconColor: this.colors().textSecondary,
                    iconSize: 38,
                    iconStrokeWidth: 1.5,
                  })
                  Text(this.tr('recordsEmpty'))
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
                  this.buildDaySections(),
                  (sec: DayRecordSection) => {
                    Column({ space: 8 }) {
                      Text(this.dayLabel(sec.at))
                        .fontSize(13)
                        .fontWeight(FontWeight.Medium)
                        .fontColor(this.colors().textSecondary)
                        .width('100%')
                        .padding({ left: 4 })

                      Column() {
                        ForEach(
                          sec.groups,
                          (group: CollapsedRecordGroup, idx: number) => {
                            Column() {
                              if (idx > 0) {
                                Divider().color(this.colors().border).margin({ left: 14, right: 14 })
                              }
                              this.recordRowBuilder(
                                group.rows[0],
                                group.rows.length > 1
                                  ? `${formatClockTime(group.rows[group.rows.length - 1].at)}–${formatClockTime(group.rows[0].at)}`
                                  : formatClockTime(group.rows[0].at),
                                group.rows.length,
                                false,
                                () => {
                                  if (group.rows.length > 1) {
                                    this.toggleGroupExpanded(group.id);
                                  } else {
                                    this.selectedRecord = group.rows[0];
                                  }
                                },
                              )
                              if (group.rows.length > 1 && this.expandedGroupIds.includes(group.id)) {
                                ForEach(
                                  group.rows,
                                  (child: RecordItemView) => {
                                    Column() {
                                      Divider().color(this.colors().border).margin({ left: 26, right: 14 })
                                      this.recordRowBuilder(
                                        child,
                                        formatClockTime(child.at),
                                        1,
                                        true,
                                        () => {
                                          this.selectedRecord = child;
                                        },
                                      )
                                    }
                                    .width('100%')
                                  },
                                  (child: RecordItemView) => child.id,
                                )
                              }
                            }
                            .width('100%')
                          },
                          (group: CollapsedRecordGroup) =>
                            `${group.id}_${group.rows.length}_${this.expandedGroupIds.includes(group.id)}`,
                        )
                      }
                      .width('100%')
                      .backgroundColor(this.colors().card)
                      .borderRadius(18)
                      .shadow({ radius: 8, color: this.colors().shadowColor, offsetY: 1 })
                    }
                    .width('100%')
                  },
                  (sec: DayRecordSection) => `${sec.key}_${sec.groups.length}_${this.expandedGroupIds.length}`,
                )
              }

              if (this.recordsSyncedAt.length > 0) {
                Text(
                  t1(
                    'recordsSynced',
                    'time',
                    formatListTime(this.recordsSyncedAt, this.uiLang),
                    this.uiLang,
                  ),
                )
                  .fontSize(12)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')
                  .padding({ left: 4, top: 4 })
              }

              Text(this.tr('recordsFoot'))
                .fontSize(12)
                .lineHeight(18)
                .fontColor(this.colors().textSecondary)
                .textAlign(TextAlign.Center)
                .width('100%')
                .padding({ left: 8, right: 8, top: 4, bottom: 24 })
            }
            .width('100%')
            .padding({ left: 16, right: 16, top: 2, bottom: 28 })
          }
          .width('100%')
          .height('100%')
          .align(Alignment.Top)
          .scrollBar(BarState.Off)
        }
        .layoutWeight(1)
        .onRefreshing(async () => {
          try {
            if (this.isOnline()) {
              await PiBotStore.get().syncRecords();
            }
          } finally {
            this.isRefreshing = false;
          }
        })
      }
      .width('100%')
      .height('100%')
      .backgroundColor(this.colors().bg)
      .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])

      if (this.showScopeSheet) {
        RecordScopeSheet({
          uiLang: this.uiLang,
          bots: this.bots(),
          groups: this.groups(),
          selectedKind: this.scopeKind,
          selectedId: this.scopeId,
          onSelect: (sel: RecordScopeSelection | null) => {
            this.scopeKind = sel ? sel.kind : '';
            this.scopeId = sel ? sel.id : '';
            this.showScopeSheet = false;
          },
          onClose: () => {
            this.showScopeSheet = false;
          },
        })
      }

      if (this.selectedRecord) {
        RecordDetailSheet({
          uiLang: this.uiLang,
          record: this.selectedRecord,
          conversations: this.conversations,
          onClose: () => {
            this.selectedRecord = null;
          },
        })
      }
    }
    .width('100%')
    .height('100%')
  }
}
