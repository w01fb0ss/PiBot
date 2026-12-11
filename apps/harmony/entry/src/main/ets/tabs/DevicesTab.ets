import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { DeviceLinkCard } from '../components/DeviceLinkCard';
import { PiBotIcon } from '../components/PiBotIcon';
import { SettingIconRowView } from '../components/SettingIconRowView';
import { getLanguage, t, t1 } from '../core/I18n';
import { LanguagePackEntryView, PairedComputerView } from '../core/model/ViewModels';
import { PiBotStore } from '../core/PiBotStore';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';

/**
 * Devices tab matching `apps/mobile/src/features/devices/DevicesScreen.tsx`:
 * LinkCard at top + SettingRow cards with colored circular icon dots.
 */
@Component
export struct DevicesTab {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @State uiLang: 'zh' | 'en' = getLanguage();
  @State connectionPath: string = 'offline';
  @State lastError: string = '';
  @State lanDiag: string = '';
  @State computers: Array<PairedComputerView> = [];
  @State activeComputerId: string | null = null;
  @State desktopVersion: string = '';
  @State lastRttMs: number = -1;
  @State privacyExpanded: boolean = false;
  @State notificationsEnabled: boolean = true;
  @State pushAvailability: string = 'unconfigured';
  @State pushRegistered: boolean = false;
  @State languagePref: 'system' | 'zh' | 'en' = 'system';
  @State languagePacks: Array<LanguagePackEntryView> = [];
  @State activeLanguagePackLocale: string = '';
  @State appearancePref: 'system' | 'light' | 'dark' = 'system';
  /** Unpairing is confirmed by the page-level dialog owned by Index. */
  onRequestUnpair?: () => void;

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
    this.lastError = store.lastError;
    this.lanDiag = store.lanDiag;
    this.computers = [...store.computers];
    this.activeComputerId = store.activeComputerId;
    this.desktopVersion = store.desktopVersion;
    this.lastRttMs = store.lastRttMs;
    this.notificationsEnabled = store.notificationsEnabled;
    this.pushAvailability = store.pushAvailability;
    this.pushRegistered = store.pushRegistered;
    this.languagePref = store.languagePref;
    this.languagePacks = store.languagePacks.slice();
    this.activeLanguagePackLocale = store.activeLanguagePackLocale;
    this.appearancePref = store.appearancePref;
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
      this.connectionPath === 'punched' ||
      this.connectionPath === 'direct' ||
      this.connectionPath === 'relay'
    );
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

  private relayHost(url: string): string {
    return url.replace(/^wss?:\/\//, '').split('/')[0] ?? url;
  }

  build() {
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

          DeviceLinkCard({
            computer: this.activeComputer(),
            connectionPath: this.connectionPath,
            lastError: this.lastError,
            desktopVersion: this.desktopVersion,
            lastRttMs: this.lastRttMs,
            lanDiag: this.lanDiag,
            uiLang: this.uiLang,
          })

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

              if (this.languagePacks.length > 0) {
                Flex({
                  wrap: FlexWrap.Wrap,
                  space: { main: { value: 6, unit: 1 }, cross: { value: 6, unit: 1 } },
                }) {
                  ForEach(
                    this.languagePacks,
                    (pack: LanguagePackEntryView) => {
                      Text(pack.name)
                        .fontSize(12.5)
                        .fontWeight(
                          this.activeLanguagePackLocale === pack.locale
                            ? FontWeight.Medium
                            : FontWeight.Normal,
                        )
                        .fontColor(
                          this.activeLanguagePackLocale === pack.locale
                            ? this.colors().onTone
                            : this.colors().textPrimary,
                        )
                        .padding({ left: 10, right: 10, top: 5, bottom: 5 })
                        .borderRadius(12)
                        .backgroundColor(
                          this.activeLanguagePackLocale === pack.locale
                            ? this.colors().brand
                            : this.colors().bubble,
                        )
                        .onClick(() => {
                          PiBotStore.get().selectLanguagePack(pack.locale);
                        })
                    },
                    (pack: LanguagePackEntryView) =>
                      `${pack.locale}_${this.activeLanguagePackLocale === pack.locale}`,
                  )
                }
                .width('100%')
                .padding({ top: 4 })
              }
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
                if (this.onRequestUnpair) this.onRequestUnpair();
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
}
