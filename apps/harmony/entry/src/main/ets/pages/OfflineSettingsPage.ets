import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { PiBotIcon } from '../components/PiBotIcon';
import { getLanguage, t, t1 } from '../core/I18n';
import { PiBotStore } from '../core/PiBotStore';
import {
  OfflineLedgerEntry,
} from '../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';

interface OfflineModelItem {
  grantId: string;
  providerId: string;
  providerName: string;
  modelName: string;
  delivered?: boolean;
}

interface OfflineBotItem {
  id: string;
  name: string;
  kind?: string;
  offline?: boolean;
  grantId?: string;
}

interface OfflineManifestData {
  version?: string;
  models?: Array<OfflineModelItem>;
  bots?: Array<OfflineBotItem>;
}

interface OfflineManifestResponse {
  version?: string;
  manifest?: OfflineManifestData;
}

@Entry
@Component
struct OfflineSettingsPage {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @State uiLang: 'zh' | 'en' = getLanguage();
  @State computerName: string = '';
  @State loading: boolean = false;
  @State manifestLoaded: boolean = false;
  @State models: Array<OfflineModelItem> = [];
  @State bots: Array<OfflineBotItem> = [];
  @State ledger: Array<OfflineLedgerEntry> = [];

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private tr(key: string): string {
    return t(key, this.uiLang);
  }

  private tr1(key: string, varName: string, value: string | number): string {
    return t1(key, varName, value, this.uiLang);
  }

  aboutToAppear(): void {
    this.uiLang = getLanguage();
    const store = PiBotStore.get();
    const active = store.computers.find((c) => c.id === store.activeComputerId) ?? store.computers[0];
    this.computerName = active ? active.name : '';
    if (active) {
      this.loadManifest();
    }
  }

  private syncFromStore(): void {
    const store = PiBotStore.get();
    this.ledger = [...store.offlineLedger];
    const manifest = store.offlineManifest;
    if (!manifest) return;
    this.manifestLoaded = true;
    const allModels = Array.isArray(manifest.models) ? manifest.models : [];
    const allBots = Array.isArray(manifest.bots) ? manifest.bots : [];
    const usedGrants = new Set<string>();
    for (const b of allBots) {
      if (b.offline && b.grantId) {
        usedGrants.add(b.grantId);
      }
    }
    this.models = allModels
      .filter((m) => m.delivered && (usedGrants.size === 0 || usedGrants.has(m.grantId)))
      .map((m): OfflineModelItem => ({
        grantId: m.grantId,
        providerId: m.providerId,
        providerName: m.providerName,
        modelName: m.modelName,
        delivered: m.delivered,
      }));
    this.bots = allBots.map((b): OfflineBotItem => ({
      id: b.id,
      name: b.name,
      kind: b.kind,
      offline: b.offline,
      grantId: b.grantId ?? undefined,
    }));
  }

  private async loadManifest(): Promise<void> {
    const store = PiBotStore.get();
    this.syncFromStore();
    this.loading = true;
    try {
      await store.refreshOfflineManifest();
      this.syncFromStore();
    } catch {
      // Offline or older desktop: keep cached manifest & ledger.
    } finally {
      this.loading = false;
    }
  }

  private botHint(bot: OfflineBotItem): string {
    if (bot.kind === 'agent') return this.tr('agentNeedsComputer');
    if (!bot.offline) return this.tr('offlineBotOff');
    return bot.grantId ? this.tr('offlineBotReady') : this.tr('offlineBotNotReady');
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Column()
        .width('100%')
        .height(140)
        .linearGradient({
          angle: 150,
          colors: [
            ['#301084FE', 0.0],
            ['#001084FE', 1.0],
          ],
        })
        .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP])

      Column() {
        Row({ space: 10 }) {
          Stack({ alignContent: Alignment.Center }) {
            PiBotIcon({
              name: 'back',
              iconColor: this.colors().textPrimary,
              iconSize: 22,
              iconStrokeWidth: 2,
            })
          }
          .width(36)
          .height(36)
          .borderRadius(18)
          .backgroundColor(this.colors().glassBg)
          .onClick(() => router.back())

          Text(this.tr('offlineTitle'))
            .fontSize(18)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .layoutWeight(1)
        }
        .width('100%')
        .padding({ left: 16, right: 16, top: 10, bottom: 10 })

        Scroll() {
          Column({ space: 14 }) {
            if (!this.computerName) {
              Column({ space: 8 }) {
                PiBotIcon({
                  name: 'laptop',
                  iconColor: this.colors().textSecondary,
                  iconSize: 32,
                  iconStrokeWidth: 1.6,
                })
                Text(this.tr('offlineNoComputer'))
                  .fontSize(14)
                  .fontColor(this.colors().textSecondary)
              }
              .width('100%')
              .padding({ top: 48 })
            } else {
              Text(this.tr('offlineLead'))
                .fontSize(13)
                .lineHeight(18)
                .fontColor(this.colors().textSecondary)
                .width('100%')

              if (this.loading && !this.manifestLoaded) {
                Text(this.tr('loading'))
                  .fontSize(13)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')
              } else if (!this.manifestLoaded) {
                Text(this.tr1('offlineNotSynced', 'name', this.computerName))
                  .fontSize(13)
                  .lineHeight(18)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')
              } else {
                Text(this.tr('offlineModels'))
                  .fontSize(13)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')

                Column() {
                  if (this.models.length === 0) {
                    Row() {
                      Text(this.tr('offlineNoModels'))
                        .fontSize(14.5)
                        .fontColor(this.colors().textSecondary)
                    }
                    .width('100%')
                    .padding({ left: 14, right: 14, top: 14, bottom: 14 })
                  } else {
                    ForEach(
                      this.models,
                      (model: OfflineModelItem, index: number) => {
                        if (index > 0) {
                          Divider().color(this.colors().border).margin({ left: 14, right: 14 })
                        }
                        Column({ space: 2 }) {
                          Text(model.modelName)
                            .fontSize(15)
                            .fontWeight(FontWeight.Medium)
                            .fontColor(this.colors().textPrimary)
                          Text(`${model.providerName} · ${this.tr('offlineKeyHere')}`)
                            .fontSize(12.5)
                            .fontColor(this.colors().textSecondary)
                        }
                        .width('100%')
                        .alignItems(HorizontalAlign.Start)
                        .padding({ left: 14, right: 14, top: 12, bottom: 12 })
                      },
                      (model: OfflineModelItem) => model.grantId,
                    )
                  }
                }
                .width('100%')
                .backgroundColor(this.colors().card)
                .borderRadius(20)
                .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })

                Text(this.tr('offlineBots'))
                  .fontSize(13)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')

                Column() {
                  ForEach(
                    this.bots,
                    (bot: OfflineBotItem, index: number) => {
                      if (index > 0) {
                        Divider().color(this.colors().border).margin({ left: 14, right: 14 })
                      }
                      Column({ space: 2 }) {
                        Text(bot.name)
                          .fontSize(15)
                          .fontWeight(FontWeight.Medium)
                          .fontColor(this.colors().textPrimary)
                        Text(this.botHint(bot))
                          .fontSize(12.5)
                          .fontColor(this.colors().textSecondary)
                      }
                      .width('100%')
                      .alignItems(HorizontalAlign.Start)
                      .padding({ left: 14, right: 14, top: 12, bottom: 12 })
                    },
                    (bot: OfflineBotItem) => bot.id,
                  )
                }
                .width('100%')
                .backgroundColor(this.colors().card)
                .borderRadius(20)
                .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })
              }

              Text(this.tr('offlineLedger'))
                .fontSize(13)
                .fontWeight(FontWeight.Medium)
                .fontColor(this.colors().textSecondary)
                .width('100%')

              Column() {
                if (this.ledger.length === 0) {
                  Row() {
                    Text(this.tr('offlineLedgerEmpty'))
                      .fontSize(14.5)
                      .fontColor(this.colors().textSecondary)
                  }
                  .width('100%')
                  .padding({ left: 14, right: 14, top: 14, bottom: 14 })
                } else {
                  ForEach(
                    this.ledger,
                    (item: OfflineLedgerEntry, index: number) => {
                      if (index > 0) {
                        Divider().color(this.colors().border).margin({ left: 14, right: 14 })
                      }
                      Row({ space: 10 }) {
                        Column({ space: 2 }) {
                          Text(item.botName)
                            .fontSize(14.5)
                            .fontWeight(FontWeight.Medium)
                            .fontColor(this.colors().textPrimary)
                          Text(`${item.modelId} · ${item.at.slice(0, 16).replace('T', ' ')}`)
                            .fontSize(12)
                            .fontColor(this.colors().textSecondary)
                        }
                        .alignItems(HorizontalAlign.Start)
                        .layoutWeight(1)

                        Text(item.synced ? this.tr('offlineSynced') : this.tr('offlinePendingSync'))
                          .fontSize(11.5)
                          .fontColor(item.synced ? this.colors().ok : this.colors().warning)
                      }
                      .width('100%')
                      .padding({ left: 14, right: 14, top: 12, bottom: 12 })
                    },
                    (item: OfflineLedgerEntry) => item.id,
                  )
                }
              }
              .width('100%')
              .backgroundColor(this.colors().card)
              .borderRadius(20)
              .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })

              Text(this.tr('offlineLedgerHint'))
                .fontSize(12.5)
                .lineHeight(18)
                .fontColor(this.colors().textSecondary)
                .width('100%')
            }
          }
          .padding({ left: 16, right: 16, top: 4, bottom: 32 })
        }
        .align(Alignment.TopStart)
        .layoutWeight(1)
      }
      .width('100%')
      .height('100%')
    }
    .width('100%')
    .height('100%')
    .backgroundColor(this.colors().bg)
  }
}
