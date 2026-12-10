import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { PiBotStore } from '../core/PiBotStore';
import {
  AvatarLookView,
  ConversationView,
} from '../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';
import { getLanguage, t, t1 } from '../core/I18n';
import { ConversationAvatarView } from '../components/PiBotAvatar';
import { PiBotIcon } from '../components/PiBotIcon';

interface GroupSettingsParams {
  groupId: string;
  name?: string;
}

interface RawGroupMember {
  botId: string;
  position?: number;
}

interface RawGroupDetail {
  id: string;
  name?: string;
  members?: Array<RawGroupMember>;
  coordinatorBotId?: string | null;
  autoRoundLimit?: number;
}

interface RawGroupExecution {
  mode?: string;
  version?: number;
}

interface RawGroupMemoryItem {
  id: string;
  content?: string;
  summary?: string;
  updatedAt?: string;
}

interface GroupIdParam {
  groupId: string;
}

interface GroupUpdateNameParam {
  groupId: string;
  name: string;
}

interface GroupUpdateCoordinatorParam {
  groupId: string;
  coordinatorBotId: string;
}

interface GroupUpdateRoundsParam {
  groupId: string;
  autoRoundLimit: number;
}

interface GroupMemberParam {
  groupId: string;
  botId: string;
}

interface GroupModeSetParam {
  groupId: string;
  expectedVersion: number;
  mode: 'execute' | 'plan';
}

interface GroupMemoryRemoveParam {
  groupId: string;
  id: string;
  confirmed: boolean;
}

type GroupSheet = 'none' | 'rename' | 'members' | 'coordinator' | 'rounds' | 'mode' | 'memory';

@Entry
@Component
struct GroupSettingsPage {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @StorageProp('statusBarHeightVp') statusBarHeight: number = 38;
  @State uiLang: 'zh' | 'en' = getLanguage();
  @State groupId: string = '';
  @State groupName: string = t('groupSettings');
  @State memberIds: Array<string> = [];
  @State coordinatorBotId: string = '';
  @State autoRoundLimit: number = 3;
  @State mode: 'execute' | 'plan' = 'execute';
  @State modeVersion: number = 0;
  @State memories: Array<RawGroupMemoryItem> = [];
  @State allBots: Array<ConversationView> = [];
  @State loading: boolean = false;
  @State busy: boolean = false;
  @State errorText: string = '';
  @State toastText: string = '';
  @State activeSheet: GroupSheet = 'none';
  @State renameDraft: string = '';

  private toastTimer: number = -1;

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private tr(key: string): string {
    return this.uiLang ? t(key) : t(key);
  }

  private showToast(msg: string): void {
    this.toastText = msg;
    if (this.toastTimer >= 0) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastText = '';
      this.toastTimer = -1;
    }, 2000);
  }

  private botById(id: string): ConversationView | undefined {
    return this.allBots.find((b) => b.id === id);
  }

  private groupLooks(): Array<AvatarLookView> {
    const looks: Array<AvatarLookView> = [];
    for (const id of this.memberIds) {
      const bot = this.botById(id);
      if (bot && bot.looks[0]) looks.push(bot.looks[0]);
      if (looks.length >= 4) break;
    }
    return looks;
  }

  private memberBots(): Array<ConversationView> {
    return this.allBots.filter((b) => this.memberIds.includes(b.id));
  }

  private coordinatorName(): string {
    const bot = this.botById(this.coordinatorBotId);
    return bot ? bot.name : this.tr('unspecifiedLabel');
  }

  aboutToAppear(): void {
    this.uiLang = getLanguage();
    const params = router.getParams() as GroupSettingsParams | undefined;
    if (params) {
      this.groupId = params.groupId;
      if (params.name) this.groupName = params.name;
    }
    const store = PiBotStore.get();
    this.allBots = store.conversations.filter((c) => c.kind === 'bot');
    const cachedGroup = store.conversations.find((c) => c.id === this.groupId);
    if (cachedGroup) {
      this.groupName = cachedGroup.name;
      if (cachedGroup.memberIds) {
        this.memberIds = [...cachedGroup.memberIds];
      }
    }
    this.loadGroupDetails();
  }

  aboutToDisappear(): void {
    if (this.toastTimer >= 0) {
      clearTimeout(this.toastTimer);
      this.toastTimer = -1;
    }
  }

  private async loadGroupDetails(): Promise<void> {
    if (!this.groupId) return;
    const store = PiBotStore.get();
    this.loading = true;
    this.errorText = '';
    const param: GroupIdParam = { groupId: this.groupId };
    const paramJson = JSON.stringify(param);
    try {
      const res = await Promise.all([
        store.callRpcJson('groups.get', paramJson).catch((): string | null => null),
        store.callRpcJson('groups.execution.get', paramJson).catch((): string | null => null),
        store.callRpcJson('groups.memory.list', paramJson).catch((): string | null => null),
      ]);
      const groupRaw = res[0];
      const execRaw = res[1];
      const memRaw = res[2];
      if (groupRaw) {
        const g = JSON.parse(groupRaw) as RawGroupDetail;
        if (g.name) this.groupName = g.name;
        if (Array.isArray(g.members)) {
          const sorted = [...g.members].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
          this.memberIds = sorted.map((m) => m.botId);
        }
        this.coordinatorBotId = g.coordinatorBotId ?? '';
        if (typeof g.autoRoundLimit === 'number' && g.autoRoundLimit > 0) {
          this.autoRoundLimit = g.autoRoundLimit;
        }
      }
      if (execRaw) {
        const ex = JSON.parse(execRaw) as RawGroupExecution;
        this.mode = ex.mode === 'plan' ? 'plan' : 'execute';
        this.modeVersion = typeof ex.version === 'number' ? ex.version : 0;
      }
      if (memRaw) {
        const parsed = JSON.parse(memRaw) as Array<RawGroupMemoryItem>;
        this.memories = Array.isArray(parsed) ? parsed : [];
      }
    } catch (err) {
      this.errorText = err instanceof Error ? err.message : String(err);
    } finally {
      this.loading = false;
    }
  }

  private async saveGroupName(): Promise<void> {
    const next = this.renameDraft.trim();
    if (!next || this.busy) return;
    this.busy = true;
    try {
      const p: GroupUpdateNameParam = { groupId: this.groupId, name: next };
      await PiBotStore.get().callRpcJson('groups.update', JSON.stringify(p));
      this.groupName = next;
      this.activeSheet = 'none';
      this.showToast(this.tr('toastGroupNameUpdated'));
      PiBotStore.get().refreshDesktopState();
    } catch {
      this.showToast(this.tr('toastGroupNameFailed'));
    } finally {
      this.busy = false;
    }
  }

  private async saveCoordinator(botId: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const p: GroupUpdateCoordinatorParam = { groupId: this.groupId, coordinatorBotId: botId };
      await PiBotStore.get().callRpcJson('groups.update', JSON.stringify(p));
      this.coordinatorBotId = botId;
      this.activeSheet = 'none';
      this.showToast(this.tr('toastCoordinatorUpdated'));
    } catch {
      this.showToast(this.tr('toastCoordinatorFailed'));
    } finally {
      this.busy = false;
    }
  }

  private async saveRounds(count: number): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const p: GroupUpdateRoundsParam = { groupId: this.groupId, autoRoundLimit: count };
      await PiBotStore.get().callRpcJson('groups.update', JSON.stringify(p));
      this.autoRoundLimit = count;
      this.activeSheet = 'none';
      this.showToast(t1('toastRoundsSet', 'count', count, this.uiLang));
    } catch {
      this.showToast(this.tr('toastRoundsFailed'));
    } finally {
      this.busy = false;
    }
  }

  private async saveMode(nextMode: 'execute' | 'plan'): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const p: GroupModeSetParam = {
        groupId: this.groupId,
        expectedVersion: this.modeVersion,
        mode: nextMode,
      };
      await PiBotStore.get().callRpcJson('groups.execution.set', JSON.stringify(p));
      this.activeSheet = 'none';
      this.showToast(nextMode === 'plan' ? this.tr('toastSwitchedToPlan') : this.tr('toastSwitchedToExec'));
      await this.loadGroupDetails();
    } catch {
      this.showToast(this.tr('toastModeFailed'));
    } finally {
      this.busy = false;
    }
  }

  private async toggleMember(bot: ConversationView): Promise<void> {
    if (this.busy) return;
    const isMember = this.memberIds.includes(bot.id);
    if (isMember && this.memberIds.length <= 1) {
      this.showToast(this.tr('toastMinOneMember'));
      return;
    }
    this.busy = true;
    try {
      const store = PiBotStore.get();
      if (isMember) {
        const ok = await store.authenticateUser(t1('authRemoveMember', 'name', bot.name, this.uiLang));
        if (!ok) {
          this.busy = false;
          return;
        }
        const p: GroupMemberParam = { groupId: this.groupId, botId: bot.id };
        await store.callRpcJson('groups.removeMember', JSON.stringify(p));
        this.memberIds = this.memberIds.filter((id) => id !== bot.id);
        this.showToast(t1('toastMemberRemoved', 'name', bot.name, this.uiLang));
      } else {
        const p: GroupMemberParam = { groupId: this.groupId, botId: bot.id };
        await store.callRpcJson('groups.addMember', JSON.stringify(p));
        this.memberIds = [...this.memberIds, bot.id];
        this.showToast(t1('toastMemberAdded', 'name', bot.name, this.uiLang));
      }
      store.refreshDesktopState();
    } catch {
      this.showToast(isMember ? this.tr('toastMemberRemoveFailed') : this.tr('toastMemberAddFailed'));
    } finally {
      this.busy = false;
    }
  }

  private async deleteMemory(item: RawGroupMemoryItem): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const store = PiBotStore.get();
      const ok = await store.authenticateUser(this.tr('authDeleteGroupMemory'));
      if (!ok) {
        this.busy = false;
        return;
      }
      const p: GroupMemoryRemoveParam = { groupId: this.groupId, id: item.id, confirmed: true };
      await store.callRpcJson('groups.memory.remove', JSON.stringify(p));
      this.memories = this.memories.filter((m) => m.id !== item.id);
      this.showToast(this.tr('toastMemoryDeleted'));
    } catch {
      this.showToast(this.tr('toastMemoryDeleteFailed'));
    } finally {
      this.busy = false;
    }
  }

  @Builder
  private settingRow(label: string, value: string, onTap: () => void) {
    Row({ space: 10 }) {
      Text(label)
        .fontSize(15)
        .fontColor(this.colors().textPrimary)
      Blank()
      Text(value)
        .fontSize(14)
        .fontColor(this.colors().textSecondary)
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .constraintSize({ maxWidth: '55%' })
      PiBotIcon({
        name: 'chevronRight',
        iconColor: this.colors().textSecondary,
        iconSize: 16,
        iconStrokeWidth: 1.8,
      })
    }
    .width('100%')
    .padding({ left: 16, right: 14, top: 14, bottom: 14 })
    .onClick(onTap)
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
            router.back();
          })

          Text(this.tr('groupSettings'))
            .fontSize(18)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .layoutWeight(1)

          Button(this.tr('enterChat'))
            .height(32)
            .fontSize(13)
            .backgroundColor(this.colors().bubble)
            .fontColor(this.colors().textPrimary)
            .borderRadius(16)
            .padding({ left: 12, right: 12 })
            .onClick(() => {
              router.pushUrl({
                url: 'pages/ConversationPage',
                params: {
                  conversationId: this.groupId,
                  name: this.groupName,
                  kind: 'group',
                },
              });
            })
        }
        .width('100%')
        .padding({ left: 10, right: 14, top: this.statusBarHeight + 6, bottom: 10 })
        .backgroundColor(this.colors().card)
        .border({ width: { bottom: 0.5 }, color: this.colors().border })

        Scroll() {
          Column({ space: 14 }) {
            // Avatar + Title header
            Column({ space: 8 }) {
              ConversationAvatarView({
                kind: 'group',
                looks: this.groupLooks(),
                memberCount: this.memberIds.length || 1,
                isMain: false,
                avatarSize: 72,
              })
              Text(this.groupName)
                .fontSize(19)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
              Text(t1('memberCountFmt', 'count', this.memberIds.length, this.uiLang))
                .fontSize(13)
                .fontColor(this.colors().textSecondary)
            }
            .width('100%')
            .padding({ top: 14, bottom: 6 })
            .alignItems(HorizontalAlign.Center)

            if (this.errorText.length > 0) {
              Text(this.errorText)
                .fontSize(13)
                .fontColor(this.colors().danger)
                .width('100%')
            }

            // Basic info & members card
            Column() {
              this.settingRow(this.tr('groupNameLabel'), this.groupName, () => {
                this.renameDraft = this.groupName;
                this.activeSheet = 'rename';
              })
              Divider().color(this.colors().border).margin({ left: 16, right: 16 })
              this.settingRow(this.tr('groupMembersLabel'), t1('memberCountFmt', 'count', this.memberIds.length, this.uiLang), () => {
                this.activeSheet = 'members';
              })
            }
            .width('100%')
            .backgroundColor(this.colors().card)
            .borderRadius(20)
            .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })

            // Collaboration & Execution card
            Column() {
              this.settingRow(this.tr('coordinatorLabel'), this.coordinatorName(), () => {
                this.activeSheet = 'coordinator';
              })
              Divider().color(this.colors().border).margin({ left: 16, right: 16 })
              this.settingRow(this.tr('autoRoundsLabel'), t1('roundsCountFmt', 'count', this.autoRoundLimit, this.uiLang), () => {
                this.activeSheet = 'rounds';
              })
              Divider().color(this.colors().border).margin({ left: 16, right: 16 })
              this.settingRow(
                this.tr('execModeLabel'),
                this.mode === 'plan' ? this.tr('planModeLabel') : this.tr('execModeLabel'),
                () => {
                  this.activeSheet = 'mode';
                },
              )
              Divider().color(this.colors().border).margin({ left: 16, right: 16 })
              this.settingRow(this.tr('groupMemoryLabel'), t1('countEntriesFmt', 'count', this.memories.length, this.uiLang), () => {
                this.activeSheet = 'memory';
              })
            }
            .width('100%')
            .backgroundColor(this.colors().card)
            .borderRadius(20)
            .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })

            Text(this.tr('groupDesktopOnly'))
              .fontSize(12.5)
              .lineHeight(18)
              .fontColor(this.colors().textSecondary)
              .width('100%')
              .padding({ left: 4, right: 4 })
          }
          .width('100%')
          .padding({ left: 16, right: 16, top: 8, bottom: 32 })
        }
        .align(Alignment.TopStart)
        .layoutWeight(1)
      }
      .width('100%')
      .height('100%')
      .backgroundColor(this.colors().bg)

      if (this.toastText.length > 0) {
        Text(this.toastText)
          .fontSize(13)
          .fontColor(this.colors().onTone)
          .backgroundColor(this.colors().toastBg)
          .padding({ left: 14, right: 14, top: 8, bottom: 8 })
          .borderRadius(18)
          .margin({ top: 104 })
      }

      if (this.activeSheet !== 'none') {
        Stack({ alignContent: Alignment.Bottom }) {
          Column()
            .width('100%')
            .height('100%')
            .backgroundColor(this.colors().scrim)
            .onClick(() => {
              this.activeSheet = 'none';
            })

          Column({ space: 12 }) {
            Column()
              .width(38)
              .height(4)
              .borderRadius(2)
              .backgroundColor(this.colors().border)

            if (this.activeSheet === 'rename') {
              Text(this.tr('editGroupNameTitle'))
                .fontSize(17)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
                .width('100%')
              TextInput({ placeholder: this.tr('inputNewGroupName'), text: this.renameDraft })
                .height(44)
                .borderRadius(12)
                .backgroundColor(this.colors().bubble)
                .fontColor(this.colors().textPrimary)
                .padding({ left: 12, right: 12 })
                .onChange((val: string) => {
                  this.renameDraft = val;
                })
              Row({ space: 10 }) {
                Button(this.tr('cancel'))
                  .layoutWeight(1)
                  .height(42)
                  .backgroundColor(this.colors().bubble)
                  .fontColor(this.colors().textPrimary)
                  .borderRadius(21)
                  .onClick(() => {
                    this.activeSheet = 'none';
                  })
                Button(this.tr('saveBtn'))
                  .layoutWeight(1)
                  .height(42)
                  .enabled(!this.busy && this.renameDraft.trim().length > 0)
                  .backgroundColor(this.colors().brand)
                  .fontColor(this.colors().onTone)
                  .borderRadius(21)
                  .onClick(() => {
                    this.saveGroupName();
                  })
              }
              .width('100%')
            } else if (this.activeSheet === 'members') {
              Text(this.tr('manageMembersTitle'))
                .fontSize(17)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
                .width('100%')
              Text(this.tr('manageMembersHint'))
                .fontSize(12.5)
                .fontColor(this.colors().textSecondary)
                .width('100%')
              Scroll() {
                Column({ space: 6 }) {
                  ForEach(
                    this.allBots,
                    (bot: ConversationView) => {
                      Row({ space: 10 }) {
                        ConversationAvatarView({
                          kind: 'bot',
                          looks: bot.looks,
                          memberCount: 1,
                          isMain: bot.isMain,
                          avatarSize: 34,
                        })
                        Text(bot.name)
                          .fontSize(15)
                          .fontColor(this.colors().textPrimary)
                          .layoutWeight(1)
                        if (this.memberIds.includes(bot.id)) {
                          PiBotIcon({
                            name: 'check',
                            iconColor: this.colors().brand,
                            iconSize: 18,
                            iconStrokeWidth: 2.2,
                          })
                        }
                      }
                      .width('100%')
                      .padding({ left: 10, right: 10, top: 9, bottom: 9 })
                      .borderRadius(12)
                      .backgroundColor(
                        this.memberIds.includes(bot.id) ? this.colors().bubble : Color.Transparent,
                      )
                      .onClick(() => {
                        this.toggleMember(bot);
                      })
                    },
                    (bot: ConversationView) => `${bot.id}_${this.memberIds.includes(bot.id)}`,
                  )
                }
              }
              .constraintSize({ maxHeight: 320 })
              .width('100%')
            } else if (this.activeSheet === 'coordinator') {
              Text(this.tr('selectCoordinatorTitle'))
                .fontSize(17)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
                .width('100%')
              Scroll() {
                Column({ space: 6 }) {
                  ForEach(
                    this.memberBots(),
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
                          .fontSize(15)
                          .fontColor(this.colors().textPrimary)
                          .layoutWeight(1)
                        if (this.coordinatorBotId === bot.id) {
                          PiBotIcon({
                            name: 'check',
                            iconColor: this.colors().brand,
                            iconSize: 18,
                            iconStrokeWidth: 2.2,
                          })
                        }
                      }
                      .width('100%')
                      .padding({ left: 10, right: 10, top: 9, bottom: 9 })
                      .borderRadius(12)
                      .backgroundColor(
                        this.coordinatorBotId === bot.id ? this.colors().bubble : Color.Transparent,
                      )
                      .onClick(() => {
                        this.saveCoordinator(bot.id);
                      })
                    },
                    (bot: ConversationView) => `${bot.id}_${this.coordinatorBotId === bot.id}`,
                  )
                }
              }
              .constraintSize({ maxHeight: 300 })
              .width('100%')
            } else if (this.activeSheet === 'rounds') {
              Text(this.tr('autoRoundsLimitTitle'))
                .fontSize(17)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
                .width('100%')
              Scroll() {
                Column({ space: 6 }) {
                  ForEach(
                    [1, 2, 3, 4, 5, 6, 8, 10],
                    (n: number) => {
                      Row() {
                        Text(t1('roundsCountFmt', 'count', n, this.uiLang))
                          .fontSize(15)
                          .fontColor(this.colors().textPrimary)
                          .layoutWeight(1)
                        if (this.autoRoundLimit === n) {
                          PiBotIcon({
                            name: 'check',
                            iconColor: this.colors().brand,
                            iconSize: 18,
                            iconStrokeWidth: 2.2,
                          })
                        }
                      }
                      .width('100%')
                      .padding({ left: 12, right: 12, top: 11, bottom: 11 })
                      .borderRadius(12)
                      .backgroundColor(
                        this.autoRoundLimit === n ? this.colors().bubble : Color.Transparent,
                      )
                      .onClick(() => {
                        this.saveRounds(n);
                      })
                    },
                    (n: number) => `${n}_${this.autoRoundLimit === n}`,
                  )
                }
              }
              .constraintSize({ maxHeight: 300 })
              .width('100%')
            } else if (this.activeSheet === 'mode') {
              Text(this.tr('groupExecModeTitle'))
                .fontSize(17)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
                .width('100%')
              Row() {
                Column({ space: 2 }) {
                  Text(this.tr('execModeLabel'))
                    .fontSize(15)
                    .fontWeight(FontWeight.Bold)
                    .fontColor(this.colors().textPrimary)
                  Text(this.tr('groupExecModeDesc'))
                    .fontSize(12.5)
                    .fontColor(this.colors().textSecondary)
                }
                .alignItems(HorizontalAlign.Start)
                .layoutWeight(1)
                if (this.mode === 'execute') {
                  PiBotIcon({
                    name: 'check',
                    iconColor: this.colors().brand,
                    iconSize: 18,
                    iconStrokeWidth: 2.2,
                  })
                }
              }
              .width('100%')
              .padding(12)
              .borderRadius(12)
              .backgroundColor(this.mode === 'execute' ? this.colors().bubble : Color.Transparent)
              .border({ width: 1, color: this.mode === 'execute' ? this.colors().brand : this.colors().border })
              .onClick(() => {
                this.saveMode('execute');
              })

              Row() {
                Column({ space: 2 }) {
                  Text(this.tr('planModeLabel'))
                    .fontSize(15)
                    .fontWeight(FontWeight.Bold)
                    .fontColor(this.colors().textPrimary)
                  Text(this.tr('groupPlanModeDesc'))
                    .fontSize(12.5)
                    .fontColor(this.colors().textSecondary)
                }
                .alignItems(HorizontalAlign.Start)
                .layoutWeight(1)
                if (this.mode === 'plan') {
                  PiBotIcon({
                    name: 'check',
                    iconColor: this.colors().brand,
                    iconSize: 18,
                    iconStrokeWidth: 2.2,
                  })
                }
              }
              .width('100%')
              .padding(12)
              .borderRadius(12)
              .backgroundColor(this.mode === 'plan' ? this.colors().bubble : Color.Transparent)
              .border({ width: 1, color: this.mode === 'plan' ? this.colors().brand : this.colors().border })
              .onClick(() => {
                this.saveMode('plan');
              })
            } else if (this.activeSheet === 'memory') {
              Text(this.tr('groupMemoryLabel'))
                .fontSize(17)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
                .width('100%')
              if (this.memories.length === 0) {
                Text(this.tr('noGroupMemories'))
                  .fontSize(13.5)
                  .fontColor(this.colors().textSecondary)
                  .padding({ top: 14, bottom: 14 })
              } else {
                Scroll() {
                  Column({ space: 8 }) {
                    ForEach(
                      this.memories,
                      (item: RawGroupMemoryItem) => {
                        Row({ space: 10 }) {
                          Text(item.summary || item.content || '')
                            .fontSize(13.5)
                            .lineHeight(19)
                            .fontColor(this.colors().textPrimary)
                            .layoutWeight(1)
                          Button({ type: ButtonType.Circle }) {
                            PiBotIcon({
                              name: 'trash',
                              iconColor: this.colors().danger,
                              iconSize: 16,
                              iconStrokeWidth: 1.8,
                            })
                          }
                          .width(32)
                          .height(32)
                          .backgroundColor(this.colors().dangerBg)
                          .onClick(() => {
                            this.deleteMemory(item);
                          })
                        }
                        .width('100%')
                        .padding(12)
                        .borderRadius(12)
                        .backgroundColor(this.colors().bubble)
                      },
                      (item: RawGroupMemoryItem) => item.id,
                    )
                  }
                }
                .constraintSize({ maxHeight: 320 })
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
    .width('100%')
    .height('100%')
  }
}
