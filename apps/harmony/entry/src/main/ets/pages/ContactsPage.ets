import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { PiBotStore } from '../core/PiBotStore';
import {
  ConversationView,
} from '../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';
import { getLanguage, t, t1 } from '../core/I18n';
import { ConversationAvatarView } from '../components/PiBotAvatar';
import { PiBotIcon } from '../components/PiBotIcon';

interface ContactsParams {
  openCreateGroup?: boolean;
}

interface BotProfilePayload {
  name?: string;
  description?: string;
  model?: string;
  provider?: string;
  systemPrompt?: string;
}

interface CreateGroupRpcParams {
  name: string;
  botIds: Array<string>;
}

interface BotProfileRpcParams {
  botId: string;
}

@Entry
@Component
struct ContactsPage {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @StorageProp('statusBarHeightVp') statusBarHeight: number = 38;
  @State uiLang: 'zh' | 'en' = getLanguage();
  @State connectionPath: string = 'offline';
  @State bots: Array<ConversationView> = [];
  @State groups: Array<ConversationView> = [];
  @State selectedContact: ConversationView | null = null;
  @State selectedProfile: BotProfilePayload | null = null;
  @State loadingProfile: boolean = false;
  @State showCreateGroup: boolean = false;
  @State newGroupName: string = '';
  @State selectedBotIds: Array<string> = [];
  @State creatingGroup: boolean = false;
  @State errorText: string = '';

  private unsubscribe: (() => void) | null = null;

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private isOnline(): boolean {
    return (
      this.connectionPath === 'lan' ||
      this.connectionPath === 'punched' ||
      this.connectionPath === 'direct' ||
      this.connectionPath === 'relay'
    );
  }

  private tr(key: string): string {
    return this.uiLang ? t(key) : t(key);
  }

  aboutToAppear(): void {
    const store = PiBotStore.get();
    this.syncFromStore(store);
    this.unsubscribe = store.subscribe(() => this.syncFromStore(store));
    const params = router.getParams() as ContactsParams | undefined;
    if (params?.openCreateGroup && this.isOnline()) {
      this.errorText = '';
      this.newGroupName = '';
      this.selectedBotIds = this.bots.length > 0 ? [this.bots[0].id] : [];
      this.showCreateGroup = true;
    }
  }

  aboutToDisappear(): void {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  private syncFromStore(store: PiBotStore): void {
    this.uiLang = getLanguage();
    this.connectionPath = store.connectionPath;
    const all = [...store.conversations];
    this.bots = all
      .filter((c) => c.kind === 'bot')
      .sort((a, b) => a.name.localeCompare(b.name));
    this.groups = all
      .filter((c) => c.kind === 'group')
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  private async openContactDetail(row: ConversationView): Promise<void> {
    if (row.kind === 'group') {
      router.pushUrl({
        url: 'pages/GroupSettingsPage',
        params: {
          groupId: row.id,
          name: row.name,
        },
      });
      return;
    }
    router.pushUrl({
      url: 'pages/BotSettingsPage',
      params: {
        botId: row.id,
        name: row.name,
      },
    });
  }

  private openChat(row: ConversationView): void {
    this.selectedContact = null;
    router.pushUrl({
      url: 'pages/ConversationPage',
      params: {
        conversationId: row.id,
        name: row.name,
        kind: row.kind,
      },
    });
  }

  private toggleBotSelection(botId: string): void {
    if (this.selectedBotIds.includes(botId)) {
      this.selectedBotIds = this.selectedBotIds.filter((id) => id !== botId);
    } else {
      this.selectedBotIds = [...this.selectedBotIds, botId];
    }
  }

  private async submitCreateGroup(): Promise<void> {
    const name = this.newGroupName.trim();
    if (!name || this.selectedBotIds.length === 0 || this.creatingGroup) return;
    this.creatingGroup = true;
    this.errorText = '';
    try {
      const params: CreateGroupRpcParams = { name, botIds: this.selectedBotIds };
      await PiBotStore.get().callRpcJson('groups.create', JSON.stringify(params));
      this.showCreateGroup = false;
      this.newGroupName = '';
      this.selectedBotIds = [];
      await PiBotStore.get().refreshDesktopState();
    } catch (err) {
      this.errorText = err instanceof Error ? err.message : String(err);
    } finally {
      this.creatingGroup = false;
    }
  }

  @Builder
  private contactRowBuilder(row: ConversationView) {
    Row({ space: 12 }) {
      ConversationAvatarView({
        kind: row.kind,
        looks: row.looks,
        memberCount: row.memberCount,
        isMain: row.isMain,
        avatarSize: 40,
      })
      Column({ space: 2 }) {
        Text(row.name)
          .fontSize(15.5)
          .fontWeight(FontWeight.Medium)
          .fontColor(this.colors().textPrimary)
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
        if (row.kind === 'group') {
          Text(
            this.uiLang === 'en'
              ? `${row.memberCount} members`
              : `${row.memberCount} 位成员`,
          )
            .fontSize(12.5)
            .fontColor(this.colors().textSecondary)
        }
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
    .padding({ left: 16, right: 16, top: 10, bottom: 10 })
    .onClick(() => {
      this.openContactDetail(row);
    })
  }

  build() {
    Stack({ alignContent: Alignment.Bottom }) {
      Column() {
        // NavBar aligned with ContactsScreen.tsx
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
            router.back();
          })

          Text(this.tr('contacts'))
            .fontSize(18)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .layoutWeight(1)

          Row({ space: 5 }) {
            PiBotIcon({
              name: 'plus',
              iconColor: this.isOnline() ? this.colors().textPrimary : this.colors().textSecondary,
              iconSize: 15,
              iconStrokeWidth: 2,
            })
            Text(this.tr('newGroup'))
              .fontSize(13)
              .fontWeight(FontWeight.Medium)
              .fontColor(this.isOnline() ? this.colors().textPrimary : this.colors().textSecondary)
          }
          .height(34)
          .padding({ left: 12, right: 12 })
          .borderRadius(17)
          .backgroundColor(this.colors().bubble)
          .opacity(this.isOnline() ? 1 : 0.45)
          .onClick(() => {
            if (!this.isOnline()) return;
            this.errorText = '';
            this.newGroupName = '';
            this.selectedBotIds = this.bots.length > 0 ? [this.bots[0].id] : [];
            this.showCreateGroup = true;
          })
        }
        .width('100%')
        .padding({ left: 10, right: 14, top: this.statusBarHeight + 6, bottom: 10 })
        .backgroundColor(this.colors().card)
        .border({ width: { bottom: 0.5 }, color: this.colors().border })

        Scroll() {
          Column({ space: 14 }) {
            if (!this.isOnline()) {
              Text(this.tr('listOffline'))
                .fontSize(13)
                .fontColor(this.colors().approvalsTint.ink)
                .width('100%')
                .padding({ left: 14, right: 14, top: 10, bottom: 10 })
                .borderRadius(12)
                .backgroundColor(this.colors().approvalsTint.washTop)
            }

            if (this.bots.length > 0) {
              Text(this.tr('contactsBots'))
                .fontSize(13)
                .fontWeight(FontWeight.Medium)
                .fontColor(this.colors().textSecondary)
                .width('100%')
                .padding({ left: 4 })

              Column() {
                ForEach(
                  this.bots,
                  (row: ConversationView, idx: number) => {
                    if (idx > 0) {
                      Divider().color(this.colors().border).margin({ left: 68, right: 16 })
                    }
                    this.contactRowBuilder(row)
                  },
                  (row: ConversationView) => `${row.id}_${row.name}`,
                )
              }
              .width('100%')
              .backgroundColor(this.colors().card)
              .borderRadius(20)
              .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })
            }

            if (this.groups.length > 0) {
              Text(this.tr('contactsGroups'))
                .fontSize(13)
                .fontWeight(FontWeight.Medium)
                .fontColor(this.colors().textSecondary)
                .width('100%')
                .padding({ left: 4, top: 4 })

              Column() {
                ForEach(
                  this.groups,
                  (row: ConversationView, idx: number) => {
                    if (idx > 0) {
                      Divider().color(this.colors().border).margin({ left: 68, right: 16 })
                    }
                    this.contactRowBuilder(row)
                  },
                  (row: ConversationView) => `${row.id}_${row.name}_${row.memberCount}`,
                )
              }
              .width('100%')
              .backgroundColor(this.colors().card)
              .borderRadius(20)
              .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })
            }

            if (this.bots.length === 0 && this.groups.length === 0) {
              Column({ space: 10 }) {
                PiBotIcon({
                  name: 'message',
                  iconColor: this.colors().textSecondary,
                  iconSize: 32,
                  iconStrokeWidth: 1.5,
                })
                Text(this.tr('noContacts'))
                  .fontSize(14)
                  .fontColor(this.colors().textSecondary)
              }
              .width('100%')
              .padding({ top: 80 })
              .alignItems(HorizontalAlign.Center)
            }
          }
          .width('100%')
          .padding({ left: 16, right: 16, top: 14, bottom: 32 })
        }
        .align(Alignment.TopStart)
        .layoutWeight(1)
      }
      .width('100%')
      .height('100%')
      .backgroundColor(this.colors().bg)

      // Contact detail / settings bottom sheet
      if (this.selectedContact) {
        Stack({ alignContent: Alignment.Bottom }) {
          Column()
            .width('100%')
            .height('100%')
            .backgroundColor(this.colors().scrim)
            .onClick(() => {
              this.selectedContact = null;
            })

          Column({ space: 14 }) {
            Column()
              .width(38)
              .height(4)
              .borderRadius(2)
              .backgroundColor(this.colors().border)

            Row({ space: 12 }) {
              ConversationAvatarView({
                kind: this.selectedContact.kind,
                looks: this.selectedContact.looks,
                memberCount: this.selectedContact.memberCount,
                isMain: this.selectedContact.isMain,
                avatarSize: 48,
              })
              Column({ space: 3 }) {
                Text(this.selectedContact.name)
                  .fontSize(18)
                  .fontWeight(FontWeight.Bold)
                  .fontColor(this.colors().textPrimary)
                Text(
                  this.selectedContact.kind === 'group'
                    ? t1('memberCountFmt', 'count', this.selectedContact.memberCount, this.uiLang)
                    : this.selectedContact.isMain
                      ? this.tr('mainBotLabel')
                      : 'Bot',
                )
                  .fontSize(12.5)
                  .fontColor(this.colors().textSecondary)
              }
              .alignItems(HorizontalAlign.Start)
              .layoutWeight(1)
            }
            .width('100%')

            if (this.loadingProfile) {
              Text(this.tr('loading'))
                .fontSize(13)
                .fontColor(this.colors().textSecondary)
                .width('100%')
            } else if (this.selectedProfile) {
              if (this.selectedProfile.description) {
                Text(this.selectedProfile.description)
                  .fontSize(13.5)
                  .lineHeight(20)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')
              }
              if (this.selectedProfile.model) {
                Row() {
                  Text(this.tr('modelLabel'))
                    .fontSize(13.5)
                    .fontColor(this.colors().textSecondary)
                  Blank()
                  Text(
                    this.selectedProfile.provider
                      ? `${this.selectedProfile.provider} / ${this.selectedProfile.model}`
                      : this.selectedProfile.model,
                  )
                    .fontSize(13.5)
                    .fontWeight(FontWeight.Medium)
                    .fontColor(this.colors().textPrimary)
                }
                .width('100%')
                .padding({ left: 12, right: 12, top: 10, bottom: 10 })
                .borderRadius(12)
                .backgroundColor(this.colors().bubble)
              }
            }

            Button(this.tr('enterChat'))
              .width('100%')
              .height(44)
              .fontSize(15)
              .fontWeight(FontWeight.Medium)
              .backgroundColor(this.colors().brand)
              .fontColor(this.colors().onTone)
              .borderRadius(22)
              .onClick(() => {
                if (this.selectedContact) {
                  this.openChat(this.selectedContact);
                }
              })
          }
          .width('100%')
          .padding({ left: 20, right: 20, top: 10, bottom: 30 })
          .borderRadius({ topLeft: 22, topRight: 22 })
          .backgroundColor(this.colors().card)
        }
        .width('100%')
        .height('100%')
      }

      // Create Group bottom sheet
      if (this.showCreateGroup) {
        Stack({ alignContent: Alignment.Bottom }) {
          Column()
            .width('100%')
            .height('100%')
            .backgroundColor(this.colors().scrim)
            .onClick(() => {
              this.showCreateGroup = false;
            })

          Column({ space: 12 }) {
            Column()
              .width(38)
              .height(4)
              .borderRadius(2)
              .backgroundColor(this.colors().border)

            Text(this.tr('newGroup'))
              .fontSize(17)
              .fontWeight(FontWeight.Bold)
              .fontColor(this.colors().textPrimary)
              .width('100%')

            TextInput({ placeholder: this.tr('groupNamePlaceholder'), text: this.newGroupName })
              .height(44)
              .borderRadius(12)
              .backgroundColor(this.colors().bubble)
              .fontColor(this.colors().textPrimary)
              .placeholderColor(this.colors().textSecondary)
              .padding({ left: 12, right: 12 })
              .onChange((val: string) => {
                this.newGroupName = val;
              })

            Text(t1('selectMembersCount', 'count', this.selectedBotIds.length, this.uiLang))
              .fontSize(13)
              .fontColor(this.colors().textSecondary)
              .width('100%')

            Scroll() {
              Column({ space: 6 }) {
                ForEach(
                  this.bots,
                  (bot: ConversationView) => {
                    Row({ space: 10 }) {
                      ConversationAvatarView({
                        kind: 'bot',
                        looks: bot.looks,
                        memberCount: 1,
                        isMain: bot.isMain,
                        avatarSize: 32,
                      })
                      Text(bot.name)
                        .fontSize(14.5)
                        .fontColor(this.colors().textPrimary)
                        .layoutWeight(1)
                      if (this.selectedBotIds.includes(bot.id)) {
                        PiBotIcon({
                          name: 'check',
                          iconColor: this.colors().brand,
                          iconSize: 18,
                          iconStrokeWidth: 2.2,
                        })
                      }
                    }
                    .width('100%')
                    .padding({ left: 10, right: 10, top: 8, bottom: 8 })
                    .borderRadius(10)
                    .backgroundColor(
                      this.selectedBotIds.includes(bot.id)
                        ? this.colors().bubble
                        : Color.Transparent,
                    )
                    .onClick(() => {
                      this.toggleBotSelection(bot.id);
                    })
                  },
                  (bot: ConversationView) => `${bot.id}_${this.selectedBotIds.includes(bot.id)}`,
                )
              }
            }
            .constraintSize({ maxHeight: 240 })
            .width('100%')

            if (this.errorText.length > 0) {
              Text(this.errorText)
                .fontSize(12.5)
                .fontColor(this.colors().danger)
                .width('100%')
            }

            Row({ space: 10 }) {
              Button(this.tr('cancel'))
                .layoutWeight(1)
                .height(42)
                .backgroundColor(this.colors().bubble)
                .fontColor(this.colors().textPrimary)
                .borderRadius(21)
                .onClick(() => {
                  this.showCreateGroup = false;
                })
              Button(this.creatingGroup ? this.tr('creatingGroup') : this.tr('createGroup'))
                .layoutWeight(1)
                .height(42)
                .enabled(
                  !this.creatingGroup &&
                    this.newGroupName.trim().length > 0 &&
                    this.selectedBotIds.length > 0,
                )
                .backgroundColor(this.colors().brand)
                .fontColor(this.colors().onTone)
                .borderRadius(21)
                .onClick(() => {
                  this.submitCreateGroup();
                })
            }
            .width('100%')
          }
          .width('100%')
          .padding({ left: 20, right: 20, top: 10, bottom: 28 })
          .borderRadius({ topLeft: 22, topRight: 22 })
          .backgroundColor(this.colors().card)
        }
        .width('100%')
        .height('100%')
      }
    }
    .width('100%')
    .height('100%')
  }
}
