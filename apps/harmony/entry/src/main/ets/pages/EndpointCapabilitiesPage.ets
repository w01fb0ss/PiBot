import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { formatListTime, getLanguage, t, t1 } from '../core/I18n';
import { PiBotStore } from '../core/PiBotStore';
import {
  ConversationView,
} from '../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';
import { PiBotIcon } from '../components/PiBotIcon';

interface EndpointDeviceItem {
  id: string;
  kind: string;
  name: string;
  platform?: string;
  online: boolean;
  path?: string;
}

interface EndpointDevicesResult {
  items?: Array<EndpointDeviceItem>;
  nextAfter?: string;
}

interface CapabilityLocalizedName {
  zh?: string;
  en?: string;
}

interface CapabilityScope {
  botIds: Array<string> | null;
  groupIds: Array<string> | null;
}

interface EndpointCapabilityItem {
  endpointId: string;
  endpointKind: string;
  capabilityId: string;
  version: number;
  name: CapabilityLocalizedName;
  state: string;
  availability: string;
  online: boolean;
  scope: CapabilityScope;
  lastCalledAt?: string;
}

interface EndpointListResult {
  items?: Array<EndpointCapabilityItem>;
  nextAfter?: string;
}

interface CapabilityExpectedPayload {
  version: number;
  state: string;
  scope: CapabilityScope;
}

interface CapabilitySetPayload {
  endpointId: string;
  capabilityId: string;
  enabled: boolean;
  scope: CapabilityScope;
  expected: CapabilityExpectedPayload;
}

interface PendingToggleConfirm {
  row: EndpointCapabilityItem;
  enabled: boolean;
}

@Entry
@Component
struct EndpointCapabilitiesPage {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @State uiLang: 'zh' | 'en' = getLanguage();
  @State devices: Array<EndpointDeviceItem> = [];
  @State selectedDevice: EndpointDeviceItem | null = null;
  @State capabilities: Array<EndpointCapabilityItem> = [];
  @State loading: boolean = false;
  @State errorMsg: string = '';
  @State pendingConfirm: PendingToggleConfirm | null = null;
  @State draftBotIds: Array<string> | null = null;
  @State draftGroupIds: Array<string> | null = null;
  @State allBots: Array<ConversationView> = [];
  @State allGroups: Array<ConversationView> = [];
  @State busyAction: boolean = false;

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
    const convs = PiBotStore.get().conversations;
    this.allBots = convs.filter((c) => c.kind === 'bot');
    this.allGroups = convs.filter((c) => c.kind === 'group');
    this.loadDevices();
  }

  private openScopeSheet(row: EndpointCapabilityItem, targetEnabled: boolean): void {
    this.pendingConfirm = { row, enabled: targetEnabled };
    this.draftBotIds = row.scope.botIds === null ? null : [...row.scope.botIds];
    this.draftGroupIds = row.scope.groupIds === null ? null : [...row.scope.groupIds];
  }

  private toggleDraftId(kind: 'bot' | 'group', id: string): void {
    if (kind === 'bot') {
      const cur = this.draftBotIds ?? [];
      this.draftBotIds = cur.includes(id) ? cur.filter((v) => v !== id) : [...cur, id];
    } else {
      const cur = this.draftGroupIds ?? [];
      this.draftGroupIds = cur.includes(id) ? cur.filter((v) => v !== id) : [...cur, id];
    }
  }

  private async loadDevices(): Promise<void> {
    const store = PiBotStore.get();
    if (!store.activeComputerId) {
      this.devices = [];
      return;
    }
    this.loading = true;
    this.errorMsg = '';
    try {
      const raw = await store.callRpcJson('devices.endpoints', JSON.stringify({ limit: 10 }));
      if (!raw) {
        this.errorMsg = this.tr('endpointsNoCache');
      } else {
        const parsed = JSON.parse(raw) as EndpointDevicesResult;
        this.devices = Array.isArray(parsed.items) ? parsed.items : [];
      }
    } catch {
      this.errorMsg = this.tr('endpointsOldComputer');
    } finally {
      this.loading = false;
    }
  }

  private async loadCapabilities(device: EndpointDeviceItem): Promise<void> {
    const store = PiBotStore.get();
    this.selectedDevice = device;
    this.capabilities = [];
    this.loading = true;
    this.errorMsg = '';
    try {
      const raw = await store.callRpcJson(
        'endpoints.list',
        JSON.stringify({ endpointId: device.id, limit: 10 }),
      );
      if (!raw) {
        this.errorMsg = this.tr('endpointsNoCache');
      } else {
        const parsed = JSON.parse(raw) as EndpointListResult;
        this.capabilities = Array.isArray(parsed.items) ? parsed.items : [];
      }
    } catch {
      this.errorMsg = this.tr('endpointsOldComputer');
    } finally {
      this.loading = false;
    }
  }

  private async confirmToggle(confirm: PendingToggleConfirm): Promise<void> {
    const store = PiBotStore.get();
    const row = confirm.row;
    const nextScope: CapabilityScope = {
      botIds: this.draftBotIds === null ? null : [...this.draftBotIds],
      groupIds: this.draftGroupIds === null ? null : [...this.draftGroupIds],
    };
    const scopeChanged = JSON.stringify(nextScope) !== JSON.stringify(row.scope);
    this.pendingConfirm = null;
    this.busyAction = true;
    this.errorMsg = '';
    try {
      if ((confirm.enabled && row.state === 'off') || (confirm.enabled && scopeChanged)) {
        const verified = await store.authenticateUser(
          this.tr1('endpointsBiometricPrompt', 'name', this.capabilityName(row)),
        );
        if (!verified) {
          this.busyAction = false;
          return;
        }
      }
      const payload: CapabilitySetPayload = {
        endpointId: row.endpointId,
        capabilityId: row.capabilityId,
        enabled: confirm.enabled,
        scope: nextScope,
        expected: {
          version: row.version,
          state: row.state,
          scope: row.scope,
        },
      };
      await store.callRpcJson('endpoints.capability.set', JSON.stringify(payload));
      if (this.selectedDevice) {
        await this.loadCapabilities(this.selectedDevice);
      }
    } catch {
      this.errorMsg = this.tr('endpointsUnavailable');
      if (this.selectedDevice) {
        await this.loadCapabilities(this.selectedDevice);
      }
    } finally {
      this.busyAction = false;
    }
  }

  private deviceIcon(kind: string): string {
    if (kind === 'runner') return 'server';
    if (kind === 'phone') return 'phone';
    return 'laptop';
  }

  private deviceName(device: EndpointDeviceItem): string {
    return device.kind === 'desktop' ? this.tr('endpointComputer') : device.name;
  }

  private platformLabel(platform?: string): string {
    if (platform === 'darwin') return this.tr('platformMac');
    if (platform === 'win32') return this.tr('platformWindows');
    if (platform === 'linux') return this.tr('platformLinux');
    if (platform === 'android') return this.tr('platformAndroid');
    if (platform === 'ios') return this.tr('platformIos');
    return this.tr('endpointPlatformUnknown');
  }

  private pathLabel(path?: string): string {
    if (path === 'lan') return this.tr('endpointLan');
    if (path === 'punched') return this.tr('endpointPunched');
    if (path === 'relay') return this.tr('endpointRelay');
    if (path === 'address' || path === 'direct') return this.tr('endpointDirect');
    return '';
  }

  private describeDevice(device: EndpointDeviceItem): string {
    const parts: Array<string> = [this.platformLabel(device.platform)];
    if (device.kind === 'runner') parts.push(this.tr('deviceRunner'));
    parts.push(this.tr(device.online ? 'deviceOnline' : 'deviceOffline'));
    if (device.online) {
      const storePath =
        device.kind === 'desktop' ? PiBotStore.get().connectionPath : (device.path ?? '');
      const label = this.pathLabel(storePath);
      if (label) parts.push(label);
    }
    return parts.join(' · ');
  }

  private capabilityName(row: EndpointCapabilityItem): string {
    if (this.uiLang === 'en') return row.name.en ?? row.name.zh ?? row.capabilityId;
    return row.name.zh ?? row.name.en ?? row.capabilityId;
  }

  private stateLabel(state: string): string {
    if (state === 'auto_on') return this.tr('endpointsAuto');
    if (state === 'user_on') return this.tr('endpointsOn');
    return this.tr('endpointsOff');
  }

  private scopeCount(ids: Array<string> | null): string {
    if (ids === null) return this.tr('endpointsAll');
    if (ids.length === 0) return this.tr('endpointsNone');
    return this.tr1('endpointsSelected', 'count', ids.length);
  }

  private describeCapability(row: EndpointCapabilityItem): string {
    const parts: Array<string> = [
      this.stateLabel(row.state),
      `${this.tr('endpointsBots')} ${this.scopeCount(row.scope.botIds)} · ${this.tr('endpointsGroups')} ${this.scopeCount(row.scope.groupIds)}`,
    ];
    if (row.lastCalledAt) {
      parts.push(this.tr1('endpointsLastCall', 'time', formatListTime(row.lastCalledAt, this.uiLang)));
    }
    return parts.join(' · ');
  }

  private availabilityWarning(row: EndpointCapabilityItem): string {
    const parts: Array<string> = [];
    if (row.availability === 'local_switch_off') parts.push(this.tr('endpointsLocalOff'));
    else if (row.availability === 'unsupported') parts.push(this.tr('endpointsUnsupported'));
    if (!row.online) parts.push(this.tr('deviceOffline'));
    return parts.join(' · ');
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Column()
        .width('100%')
        .height(140)
        .linearGradient({
          angle: 150,
          colors: [
            ['#3800A693', 0.0],
            ['#0000A693', 1.0],
          ],
        })
        .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP])

      Column() {
        // NavBar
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
          .backgroundColor(this.colors().cardTranslucent)
          .onClick(() => {
            if (this.selectedDevice) {
              this.selectedDevice = null;
              this.capabilities = [];
              this.errorMsg = '';
            } else {
              router.back();
            }
          })

          Text(this.selectedDevice ? this.deviceName(this.selectedDevice) : this.tr('endpointsTitle'))
            .fontSize(18)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .layoutWeight(1)

          Row({ space: 4 }) {
            PiBotIcon({
              name: 'refresh',
              iconColor: this.colors().textPrimary,
              iconSize: 15,
              iconStrokeWidth: 1.8,
            })
            Text(this.tr('refresh'))
              .fontSize(13)
              .fontColor(this.colors().textPrimary)
          }
          .padding({ left: 10, right: 12, top: 6, bottom: 6 })
          .borderRadius(16)
          .backgroundColor(this.colors().cardTranslucent)
          .onClick(() => {
            if (this.selectedDevice) {
              this.loadCapabilities(this.selectedDevice);
            } else {
              this.loadDevices();
            }
          })
        }
        .width('100%')
        .padding({ left: 16, right: 16, top: 10, bottom: 10 })

        Scroll() {
          Column({ space: 12 }) {
            if (this.errorMsg) {
              Text(this.errorMsg)
                .fontSize(13)
                .fontColor(this.colors().danger)
                .width('100%')
            }

            if (this.loading && !this.selectedDevice && this.devices.length === 0) {
              Text(this.tr('loading'))
                .fontSize(13)
                .fontColor(this.colors().textSecondary)
                .width('100%')
                .textAlign(TextAlign.Center)
                .padding({ top: 24 })
            } else if (!this.selectedDevice) {
              // Device list
              Text(this.tr('devicesPickHint'))
                .fontSize(13)
                .lineHeight(18)
                .fontColor(this.colors().textSecondary)
                .width('100%')

              if (this.devices.length === 0 && !this.loading) {
                Column({ space: 8 }) {
                  PiBotIcon({
                    name: 'laptop',
                    iconColor: this.colors().textSecondary,
                    iconSize: 32,
                    iconStrokeWidth: 1.6,
                  })
                  Text(this.tr('endpointsEmpty'))
                    .fontSize(14)
                    .fontColor(this.colors().textSecondary)
                }
                .width('100%')
                .padding({ top: 48 })
              } else {
                Text(this.tr('devicesListSection'))
                  .fontSize(13)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')

                Column() {
                  ForEach(
                    this.devices,
                    (device: EndpointDeviceItem, index: number) => {
                      if (index > 0) {
                        Divider().color(this.colors().border).margin({ left: 60, right: 14 })
                      }
                      Row({ space: 12 }) {
                        Stack({ alignContent: Alignment.Center }) {
                          Column()
                            .width(34)
                            .height(34)
                            .borderRadius(17)
                            .backgroundColor(
                              device.online ? this.colors().devicesTint.fill : this.colors().textSecondary,
                            )
                          PiBotIcon({
                            name: this.deviceIcon(device.kind),
                            iconColor: this.colors().onTone,
                            iconSize: 17,
                            iconStrokeWidth: 1.8,
                          })
                        }

                        Column({ space: 2 }) {
                          Text(this.deviceName(device))
                            .fontSize(15)
                            .fontWeight(FontWeight.Medium)
                            .fontColor(this.colors().textPrimary)
                          Text(this.describeDevice(device))
                            .fontSize(12.5)
                            .fontColor(this.colors().textSecondary)
                        }
                        .alignItems(HorizontalAlign.Start)
                        .layoutWeight(1)

                        PiBotIcon({
                          name: 'chevronRight',
                          iconColor: this.colors().textSecondary,
                          iconSize: 16,
                          iconStrokeWidth: 1.8,
                        })
                      }
                      .width('100%')
                      .padding({ left: 14, right: 14, top: 12, bottom: 12 })
                      .onClick(() => this.loadCapabilities(device))
                    },
                    (device: EndpointDeviceItem) => device.id,
                  )
                }
                .width('100%')
                .backgroundColor(this.colors().card)
                .borderRadius(20)
                .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })

                Text(this.tr('devicesOfflineFoot'))
                  .fontSize(12.5)
                  .lineHeight(18)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')
              }
            } else {
              // Runner authorization notice (aligned with RunnerAuthorizationStatus.tsx)
              if (this.selectedDevice.kind === 'runner') {
                Row({ space: 10 }) {
                  PiBotIcon({
                    name: 'shield',
                    iconColor: this.selectedDevice.online
                      ? this.colors().devicesTint.ink
                      : this.colors().approvalsTint.ink,
                    iconSize: 18,
                    iconStrokeWidth: 1.8,
                  })
                  Column({ space: 2 }) {
                    Text(this.selectedDevice.online ? this.tr('endpointOnlineDesc') : this.tr('endpointOfflineDesc'))
                      .fontSize(13.5)
                      .fontWeight(FontWeight.Medium)
                      .fontColor(this.colors().textPrimary)
                    Text(this.tr('endpointToggleHint'))
                      .fontSize(12)
                      .lineHeight(17)
                      .fontColor(this.colors().textSecondary)
                  }
                  .alignItems(HorizontalAlign.Start)
                  .layoutWeight(1)
                }
                .width('100%')
                .padding(14)
                .borderRadius(16)
                .backgroundColor(this.colors().card)
                .border({ width: 0.5, color: this.colors().border })
              }

              // Capability list for selected device
              if (this.loading && this.capabilities.length === 0) {
                Text(this.tr('loading'))
                  .fontSize(13)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')
                  .textAlign(TextAlign.Center)
                  .padding({ top: 24 })
              } else if (this.capabilities.length === 0) {
                Column({ space: 8 }) {
                  PiBotIcon({
                    name: 'puzzle',
                    iconColor: this.colors().textSecondary,
                    iconSize: 32,
                    iconStrokeWidth: 1.6,
                  })
                  Text(this.tr('endpointsEmpty'))
                    .fontSize(14)
                    .fontColor(this.colors().textSecondary)
                }
                .width('100%')
                .padding({ top: 48 })
              } else {
                Text(this.tr('capabilitiesSectionTitle'))
                  .fontSize(13)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')

                Column() {
                  ForEach(
                    this.capabilities,
                    (row: EndpointCapabilityItem, index: number) => {
                      if (index > 0) {
                        Divider().color(this.colors().border).margin({ left: 14, right: 14 })
                      }
                      Row({ space: 10 }) {
                        Column({ space: 3 }) {
                          Text(this.capabilityName(row))
                            .fontSize(15)
                            .fontWeight(FontWeight.Medium)
                            .fontColor(this.colors().textPrimary)
                          Text(this.describeCapability(row))
                            .fontSize(12.5)
                            .lineHeight(17)
                            .fontColor(this.colors().textSecondary)
                          if (this.availabilityWarning(row)) {
                            Text(this.availabilityWarning(row))
                              .fontSize(12)
                              .fontColor(this.colors().approvalsTint.ink)
                          }
                        }
                        .alignItems(HorizontalAlign.Start)
                        .layoutWeight(1)
                        .onClick(() => {
                          if (!this.busyAction) {
                            this.openScopeSheet(row, row.state !== 'off');
                          }
                        })

                        Toggle({ type: ToggleType.Switch, isOn: row.state !== 'off' })
                          .enabled(
                            !this.busyAction &&
                              (row.state !== 'off' ||
                                (row.online && row.availability === 'available')),
                          )
                          .onChange((isOn: boolean) => {
                            const currentOn = row.state !== 'off';
                            if (isOn !== currentOn) {
                              this.openScopeSheet(row, isOn);
                            }
                          })
                      }
                      .width('100%')
                      .padding({ left: 14, right: 14, top: 12, bottom: 12 })
                    },
                    (row: EndpointCapabilityItem) =>
                      `${row.endpointId}:${row.capabilityId}:${row.state}:${row.version}`,
                  )
                }
                .width('100%')
                .backgroundColor(this.colors().card)
                .borderRadius(20)
                .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })

                Text(`${this.tr('endpointsBiometricHint')}\n${this.tr('endpointsPermissionsHint')}`)
                  .fontSize(12.5)
                  .lineHeight(18)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')
              }
            }
          }
          .padding({ left: 16, right: 16, top: 4, bottom: 32 })
        }
        .align(Alignment.TopStart)
        .layoutWeight(1)
      }
      .width('100%')
      .height('100%')

      // Modal Bottom Sheet for capability toggle + Bot/Group scope editing (aligned with EndpointScopeSheet.tsx)
      if (this.pendingConfirm) {
        Stack({ alignContent: Alignment.Bottom }) {
          Column()
            .width('100%')
            .height('100%')
            .backgroundColor(this.colors().scrim)
            .onClick(() => {
              this.pendingConfirm = null;
              if (this.selectedDevice) {
                this.loadCapabilities(this.selectedDevice);
              }
            })

          Column({ space: 12 }) {
            Column()
              .width(38)
              .height(4)
              .borderRadius(2)
              .backgroundColor(this.colors().border)

            Row() {
              Text(this.capabilityName(this.pendingConfirm.row))
                .fontSize(17)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
                .layoutWeight(1)
              Toggle({ type: ToggleType.Switch, isOn: this.pendingConfirm.enabled })
                .onChange((isOn: boolean) => {
                  if (this.pendingConfirm) {
                    this.pendingConfirm = { row: this.pendingConfirm.row, enabled: isOn };
                  }
                })
            }
            .width('100%')

            Scroll() {
              Column({ space: 12 }) {
                // Bot scope
                Text(this.tr('endpointsBots'))
                  .fontSize(13)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')

                Column({ space: 6 }) {
                  Row() {
                    Text(this.tr('endpointsAll'))
                      .fontSize(14.5)
                      .fontColor(this.colors().textPrimary)
                      .layoutWeight(1)
                    Toggle({ type: ToggleType.Switch, isOn: this.draftBotIds === null })
                      .onChange((allOn: boolean) => {
                        this.draftBotIds = allOn ? null : [];
                      })
                  }
                  .width('100%')

                  if (this.draftBotIds !== null) {
                    ForEach(
                      this.allBots,
                      (bot: ConversationView) => {
                        Row() {
                          Text(bot.name)
                            .fontSize(14)
                            .fontColor(this.colors().textPrimary)
                            .layoutWeight(1)
                          if (this.draftBotIds !== null && this.draftBotIds.includes(bot.id)) {
                            PiBotIcon({
                              name: 'check',
                              iconColor: this.colors().tealPrimary,
                              iconSize: 17,
                              iconStrokeWidth: 2.2,
                            })
                          }
                        }
                        .width('100%')
                        .padding({ left: 8, right: 8, top: 8, bottom: 8 })
                        .borderRadius(8)
                        .backgroundColor(
                          this.draftBotIds !== null && this.draftBotIds.includes(bot.id)
                            ? this.colors().card
                            : Color.Transparent,
                        )
                        .onClick(() => {
                          this.toggleDraftId('bot', bot.id);
                        })
                      },
                      (bot: ConversationView) =>
                        `${bot.id}_${this.draftBotIds !== null && this.draftBotIds.includes(bot.id)}`,
                    )
                  }
                }
                .width('100%')
                .padding(12)
                .borderRadius(14)
                .backgroundColor(this.colors().bubble)

                // Group scope
                Text(this.tr('endpointsGroups'))
                  .fontSize(13)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')

                Column({ space: 6 }) {
                  Row() {
                    Text(this.tr('endpointsAll'))
                      .fontSize(14.5)
                      .fontColor(this.colors().textPrimary)
                      .layoutWeight(1)
                    Toggle({ type: ToggleType.Switch, isOn: this.draftGroupIds === null })
                      .onChange((allOn: boolean) => {
                        this.draftGroupIds = allOn ? null : [];
                      })
                  }
                  .width('100%')

                  if (this.draftGroupIds !== null) {
                    ForEach(
                      this.allGroups,
                      (group: ConversationView) => {
                        Row() {
                          Text(group.name)
                            .fontSize(14)
                            .fontColor(this.colors().textPrimary)
                            .layoutWeight(1)
                          if (this.draftGroupIds !== null && this.draftGroupIds.includes(group.id)) {
                            PiBotIcon({
                              name: 'check',
                              iconColor: this.colors().tealPrimary,
                              iconSize: 17,
                              iconStrokeWidth: 2.2,
                            })
                          }
                        }
                        .width('100%')
                        .padding({ left: 8, right: 8, top: 8, bottom: 8 })
                        .borderRadius(8)
                        .backgroundColor(
                          this.draftGroupIds !== null && this.draftGroupIds.includes(group.id)
                            ? this.colors().card
                            : Color.Transparent,
                        )
                        .onClick(() => {
                          this.toggleDraftId('group', group.id);
                        })
                      },
                      (group: ConversationView) =>
                        `${group.id}_${this.draftGroupIds !== null && this.draftGroupIds.includes(group.id)}`,
                    )
                  }
                }
                .width('100%')
                .padding(12)
                .borderRadius(14)
                .backgroundColor(this.colors().bubble)
              }
            }
            .constraintSize({ maxHeight: 340 })
            .width('100%')

            if (this.pendingConfirm.enabled) {
              Text(this.tr('endpointsBiometricHint'))
                .fontSize(12)
                .fontColor(this.colors().textSecondary)
                .width('100%')
            }

            Row({ space: 10 }) {
              Button(this.tr('cancel'))
                .layoutWeight(1)
                .height(42)
                .fontSize(14)
                .backgroundColor(this.colors().bubble)
                .fontColor(this.colors().textPrimary)
                .borderRadius(21)
                .onClick(() => {
                  this.pendingConfirm = null;
                  if (this.selectedDevice) {
                    this.loadCapabilities(this.selectedDevice);
                  }
                })
              Button(
                this.tr(
                  this.pendingConfirm.enabled ? 'endpointsEnable' : 'endpointsDisable',
                ),
              )
                .layoutWeight(1)
                .height(42)
                .fontSize(14)
                .backgroundColor(this.colors().tealPrimary)
                .fontColor(this.colors().onTone)
                .borderRadius(21)
                .onClick(() => {
                  if (this.pendingConfirm) {
                    this.confirmToggle(this.pendingConfirm);
                  }
                })
            }
            .width('100%')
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
    .width('100%')
    .height('100%')
    .backgroundColor(this.colors().bg)
  }
}
