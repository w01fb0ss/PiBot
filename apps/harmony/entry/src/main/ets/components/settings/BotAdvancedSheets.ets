import { ConfigurationConstant } from '@kit.AbilityKit';
import { PiBotColors, resolveColors } from '../../core/ThemeTokens';
import { getLanguage, t } from '../../core/I18n';
import {
  PermissionRowItem,
  RawConnectorEntry,
  RawGrantEntry,
  RawMemoryGraphDetail,
  RawMemoryGraphNode,
} from './BotSettingsTypes';

@Component
export struct BotAdvancedSheets {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @Prop activeSheet: string = 'none';
  @Prop uiLang: 'zh' | 'en' = getLanguage();
  @Prop graphNodes: Array<RawMemoryGraphNode> = [];
  @Prop selectedGraphDetail: RawMemoryGraphDetail | null = null;
  @Prop permissions: Array<PermissionRowItem> = [];
  @Prop connectors: Array<RawConnectorEntry> = [];
  @Prop grants: Array<RawGrantEntry> = [];

  onClose?: () => void;
  onOpenGraphNode?: (node: RawMemoryGraphNode) => void;
  onUpdatePermission?: (category: string, level: string) => void;
  onRevokeGrant?: (item: RawGrantEntry) => void;

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private tr(key: string): string {
    return t(key, this.uiLang);
  }

  private close(): void {
    if (this.onClose) this.onClose();
  }

  build() {
    Stack({ alignContent: Alignment.Bottom }) {
      Column()
        .width('100%')
        .height('100%')
        .backgroundColor(this.colors().scrim)
        .onClick(() => this.close())

      Column({ space: 12 }) {
        Column()
          .width(38)
          .height(4)
          .borderRadius(2)
          .backgroundColor(this.colors().border)

        if (this.activeSheet === 'memory_graph') {
          Text(this.tr('memoryGraphLabel'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')
          if (this.graphNodes.length === 0) {
            Text(this.tr('noMemoryGraph'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 14, bottom: 14 })
          } else {
            Scroll() {
              Column({ space: 8 }) {
                ForEach(
                  this.graphNodes,
                  (node: RawMemoryGraphNode) => {
                    Row({ space: 8 }) {
                      Text(node.label || node.id)
                        .fontSize(13.5)
                        .lineHeight(19)
                        .fontColor(this.colors().textPrimary)
                        .layoutWeight(1)
                      if (node.memoryType) {
                        Text(node.memoryType)
                          .fontSize(11)
                          .fontColor(this.colors().accent)
                          .padding({ left: 6, right: 6, top: 2, bottom: 2 })
                          .borderRadius(8)
                          .backgroundColor(this.colors().accentBg)
                      }
                    }
                    .width('100%')
                    .padding(12)
                    .borderRadius(12)
                    .backgroundColor(this.colors().bubble)
                    .onClick(() => {
                      if (this.onOpenGraphNode) this.onOpenGraphNode(node);
                    })
                  },
                  (node: RawMemoryGraphNode) => node.id,
                )
              }
            }
            .constraintSize({ maxHeight: 340 })
            .width('100%')
          }
        } else if (this.activeSheet === 'graph_detail') {
          Text(this.tr('graphDetailTitle'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')
          if (!this.selectedGraphDetail) {
            Text(this.tr('loading'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 14, bottom: 14 })
          } else {
            Scroll() {
              Column({ space: 10 }) {
                Text(
                  this.selectedGraphDetail.memory?.summary ||
                    this.selectedGraphDetail.memory?.content ||
                    '',
                )
                  .fontSize(14)
                  .lineHeight(20)
                  .fontColor(this.colors().textPrimary)
                  .width('100%')
                  .padding(12)
                  .borderRadius(12)
                  .backgroundColor(this.colors().bubble)
                if ((this.selectedGraphDetail.related ?? []).length > 0) {
                  Text(this.tr('graphRelatedTitle'))
                    .fontSize(13)
                    .fontWeight(FontWeight.Medium)
                    .fontColor(this.colors().textSecondary)
                    .width('100%')
                  ForEach(
                    this.selectedGraphDetail.related ?? [],
                    (rel: RawMemoryGraphNode) => {
                      Text(`• ${rel.label || rel.id}`)
                        .fontSize(13)
                        .fontColor(this.colors().textPrimary)
                        .width('100%')
                    },
                    (rel: RawMemoryGraphNode) => rel.id,
                  )
                }
              }
            }
            .constraintSize({ maxHeight: 340 })
            .width('100%')
          }
        } else if (this.activeSheet === 'permissions') {
          Text(this.tr('permissionsLabel'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')
          Scroll() {
            Column({ space: 8 }) {
              ForEach(
                this.permissions,
                (row: PermissionRowItem) => {
                  Row({ space: 6 }) {
                    Text(row.category)
                      .fontSize(13.5)
                      .fontColor(this.colors().textPrimary)
                      .layoutWeight(1)
                    ForEach(['allow', 'ask', 'deny'], (lv: string) => {
                      Button(
                        lv === 'allow'
                          ? this.tr('permAllow')
                          : lv === 'ask'
                            ? this.tr('permAsk')
                            : this.tr('permDeny'),
                      )
                        .height(26)
                        .fontSize(11)
                        .padding({ left: 8, right: 8 })
                        .borderRadius(13)
                        .backgroundColor(
                          row.level === lv ? this.colors().accent : this.colors().card,
                        )
                        .fontColor(
                          row.level === lv ? this.colors().onTone : this.colors().textSecondary,
                        )
                        .onClick(() => {
                          if (this.onUpdatePermission) this.onUpdatePermission(row.category, lv);
                        })
                    })
                  }
                  .width('100%')
                  .padding(10)
                  .borderRadius(12)
                  .backgroundColor(this.colors().bubble)
                },
                (row: PermissionRowItem) => `${row.category}_${row.level}`,
              )
            }
          }
          .constraintSize({ maxHeight: 340 })
          .width('100%')
        } else if (this.activeSheet === 'connectors') {
          Text(this.tr('connectorsLabel'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')
          if (this.connectors.length === 0) {
            Text(this.tr('noConnectorsAvailable'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 14, bottom: 14 })
          } else {
            Scroll() {
              Column({ space: 8 }) {
                ForEach(
                  this.connectors,
                  (c: RawConnectorEntry) => {
                    Row({ space: 10 }) {
                      Text(c.name || c.id)
                        .fontSize(14)
                        .fontColor(this.colors().textPrimary)
                        .layoutWeight(1)
                      Text(
                        c.enabled !== false
                          ? this.tr('connectorEnabled')
                          : this.tr('connectorDisabled'),
                      )
                        .fontSize(12)
                        .fontColor(
                          c.enabled !== false
                            ? this.colors().ok
                            : this.colors().textSecondary,
                        )
                    }
                    .width('100%')
                    .padding(12)
                    .borderRadius(12)
                    .backgroundColor(this.colors().bubble)
                  },
                  (c: RawConnectorEntry) => c.id,
                )
              }
            }
            .constraintSize({ maxHeight: 340 })
            .width('100%')
          }
        } else if (this.activeSheet === 'grants') {
          Text(this.tr('grantsLabel'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')
          if (this.grants.length === 0) {
            Text(this.tr('noGrantsAvailable'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 14, bottom: 14 })
          } else {
            Scroll() {
              Column({ space: 8 }) {
                ForEach(
                  this.grants,
                  (item: RawGrantEntry) => {
                    Row({ space: 10 }) {
                      Text(item.summary || item.label || item.toolName || item.category || item.id)
                        .fontSize(13.5)
                        .lineHeight(19)
                        .fontColor(this.colors().textPrimary)
                        .layoutWeight(1)
                      Button(this.tr('revokeGrantBtn'))
                        .height(30)
                        .fontSize(12)
                        .backgroundColor(this.colors().dangerBg)
                        .fontColor(this.colors().danger)
                        .borderRadius(15)
                        .padding({ left: 10, right: 10 })
                        .onClick(() => {
                          if (this.onRevokeGrant) this.onRevokeGrant(item);
                        })
                    }
                    .width('100%')
                    .padding(12)
                    .borderRadius(12)
                    .backgroundColor(this.colors().bubble)
                  },
                  (item: RawGrantEntry) => item.id,
                )
              }
            }
            .constraintSize({ maxHeight: 340 })
            .width('100%')
          }
        }
      }
      .width('100%')
      .padding({ left: 18, right: 18, top: 10, bottom: 28 })
      .borderRadius({ topLeft: 22, topRight: 22 })
      .backgroundColor(this.colors().card)
    }
    .width('100%')
    .height('100%')
  }
}
