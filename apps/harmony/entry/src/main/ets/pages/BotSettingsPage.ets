import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { PiBotStore } from '../core/PiBotStore';
import {
  AvatarLookView,
  ConversationView,
} from '../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';
import { getLanguage, t, t1, t2 } from '../core/I18n';
import { BotAvatarView } from '../components/PiBotAvatar';
import { PiBotIcon } from '../components/PiBotIcon';
import {
  BotIdParam,
  BotScopedListParam,
  BotSettingsParams,
  BotSheet,
  BotUpdateDescParam,
  BotUpdateModelParam,
  BotUpdateNameParam,
  GrantRevokeParam,
  MemoryGraphDetailParam,
  MemoryGraphListParam,
  MemoryRemoveParam,
  ModelsListParam,
  PermissionRowItem,
  PermissionsSetParam,
  RawBotProfile,
  RawConnectorEntry,
  RawGrantEntry,
  RawMemoryEntry,
  RawMemoryGraphDetail,
  RawMemoryGraphNode,
  RawMemoryGraphResult,
  RawModelEntry,
  RawPermissionsResult,
  RawRoutineEntry,
  RawSkillEntry,
  RoutineIdParam,
  RoutineToggleParam,
} from "../components/settings/BotSettingsTypes";
import { BotCoreSheets } from "../components/settings/BotCoreSheets";
import { BotAdvancedSheets } from "../components/settings/BotAdvancedSheets";

@Entry
@Component
struct BotSettingsPage {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @StorageProp('statusBarHeightVp') statusBarHeight: number = 38;
  @State uiLang: 'zh' | 'en' = getLanguage();
  @State botId: string = '';
  @State botName: string = t('botSettings');
  @State botDesc: string = '';
  @State currentModelId: string = '';
  @State currentProvider: string = '';
  @State botLook: AvatarLookView = { name: 'Pi', shape: 'blob', color: 'violet', eyes: 'round' };
  @State models: Array<RawModelEntry> = [];
  @State skills: Array<RawSkillEntry> = [];
  @State routines: Array<RawRoutineEntry> = [];
  @State memories: Array<RawMemoryEntry> = [];
  @State graphNodes: Array<RawMemoryGraphNode> = [];
  @State graphEdgeCount: number = 0;
  @State selectedGraphDetail: RawMemoryGraphDetail | null = null;
  @State permissions: Array<PermissionRowItem> = [];
  @State connectors: Array<RawConnectorEntry> = [];
  @State grants: Array<RawGrantEntry> = [];
  @State loading: boolean = false;
  @State busy: boolean = false;
  @State toastText: string = '';
  @State activeSheet: BotSheet = 'none';
  @State textDraft: string = '';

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

  private modelLabel(): string {
    if (!this.currentModelId) return this.tr('defaultModel');
    const found = this.models.find((m) => m.id === this.currentModelId);
    if (found) {
      return found.provider ? `${found.provider} / ${found.name ?? found.id}` : (found.name ?? found.id);
    }
    return this.currentProvider ? `${this.currentProvider} / ${this.currentModelId}` : this.currentModelId;
  }

  aboutToAppear(): void {
    this.uiLang = getLanguage();
    const params = router.getParams() as BotSettingsParams | undefined;
    if (params) {
      this.botId = params.botId;
      if (params.name) this.botName = params.name;
    }
    const cached: ConversationView | undefined = PiBotStore.get().conversations.find(
      (c) => c.id === this.botId,
    );
    if (cached) {
      this.botName = cached.name;
      if (cached.looks[0]) this.botLook = cached.looks[0];
    }
    this.loadBotSettings();
  }

  aboutToDisappear(): void {
    if (this.toastTimer >= 0) {
      clearTimeout(this.toastTimer);
      this.toastTimer = -1;
    }
  }

  private async loadBotSettings(): Promise<void> {
    if (!this.botId) return;
    const store = PiBotStore.get();
    this.loading = true;
    const botParam: BotIdParam = { botId: this.botId };
    const listParam: BotScopedListParam = { botId: this.botId, limit: 100 };
    const modelParam: ModelsListParam = { availableOnly: true };
    const graphParam: MemoryGraphListParam = {
      scope: 'bot',
      ownerId: this.botId,
      nodesLimit: 100,
      edgesLimit: 200,
    };
    try {
      const res = await Promise.all([
        store.callRpcJson('bots.profile', JSON.stringify(botParam)).catch((): string | null => null),
        store.callRpcJson('models.list', JSON.stringify(modelParam)).catch((): string | null => null),
        store.callRpcJson('skills.list', JSON.stringify(listParam)).catch((): string | null => null),
        store.callRpcJson('routines.list', JSON.stringify(botParam)).catch((): string | null => null),
        store.callRpcJson('memory.list', JSON.stringify(listParam)).catch((): string | null => null),
        store.callRpcJson('memory.graph.list', JSON.stringify(graphParam)).catch((): string | null => null),
        store.callRpcJson('grants.list', JSON.stringify(botParam)).catch((): string | null => null),
        store.callRpcJson('permissions.get', JSON.stringify(botParam)).catch((): string | null => null),
        store.callRpcJson('connectors.list', JSON.stringify(botParam)).catch((): string | null => null),
      ]);
      if (res[0]) {
        const p = JSON.parse(res[0]) as RawBotProfile;
        if (p.name) this.botName = p.name;
        this.botDesc = p.description ?? '';
        this.currentModelId = p.modelId ?? p.model ?? '';
        this.currentProvider = p.provider ?? '';
        if (p.avatarShape || p.avatarColor) {
          this.botLook = {
            name: this.botName,
            shape: p.avatarShape ?? this.botLook.shape,
            color: p.avatarColor ?? this.botLook.color,
            eyes: p.avatarEyes ?? this.botLook.eyes,
            image: p.avatarImage ?? this.botLook.image,
          };
        }
      }
      if (res[1]) {
        const list = JSON.parse(res[1]) as Array<RawModelEntry>;
        this.models = Array.isArray(list) ? list : [];
      }
      if (res[2]) {
        const list = JSON.parse(res[2]) as Array<RawSkillEntry>;
        this.skills = Array.isArray(list) ? list : [];
      }
      if (res[3]) {
        const list = JSON.parse(res[3]) as Array<RawRoutineEntry>;
        this.routines = Array.isArray(list) ? list : [];
      }
      if (res[4]) {
        const list = JSON.parse(res[4]) as Array<RawMemoryEntry>;
        this.memories = Array.isArray(list) ? list : [];
      }
      if (res[5]) {
        const graph = JSON.parse(res[5]) as RawMemoryGraphResult;
        this.graphNodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
        this.graphEdgeCount = Array.isArray(graph?.edges) ? graph.edges.length : 0;
      }
      if (res[6]) {
        const list = JSON.parse(res[6]) as Array<RawGrantEntry>;
        this.grants = Array.isArray(list) ? list : [];
      }
      if (res[7]) {
        const permRes = JSON.parse(res[7]) as RawPermissionsResult;
        const lv = permRes?.levels;
        if (lv) {
          const keys = Object.keys(lv);
          const rows: Array<PermissionRowItem> = [];
          for (let i = 0; i < keys.length; i++) {
            rows.push({ category: keys[i], level: lv[keys[i]] });
          }
          this.permissions = rows;
        }
      }
      if (res[8]) {
        const list = JSON.parse(res[8]) as Array<RawConnectorEntry>;
        this.connectors = Array.isArray(list) ? list : [];
      }
    } finally {
      this.loading = false;
    }
  }

  private async updatePermission(category: string, nextLevel: string): Promise<void> {
    if (this.busy) return;
    const store = PiBotStore.get();
    if (nextLevel === 'allow') {
      const ok = await store.authenticateUser(this.tr('authChangePermission'));
      if (!ok) return;
    }
    this.busy = true;
    try {
      const levels: Record<string, string> = {};
      levels[category] = nextLevel;
      const p: PermissionsSetParam = { botId: this.botId, levels };
      await store.callRpcJson('permissions.set', JSON.stringify(p));
      this.permissions = this.permissions.map((row): PermissionRowItem =>
        row.category === category ? { category: row.category, level: nextLevel } : row,
      );
      this.showToast(this.tr('toastPermissionUpdated'));
    } catch {
      this.showToast(this.tr('toastPermissionFailed'));
    } finally {
      this.busy = false;
    }
  }

  private async openGraphNodeDetail(node: RawMemoryGraphNode): Promise<void> {
    const store = PiBotStore.get();
    this.selectedGraphDetail = null;
    this.activeSheet = 'graph_detail';
    try {
      const p: MemoryGraphDetailParam = { scope: 'bot', ownerId: this.botId, id: node.id };
      const raw = await store.callRpcJson('memory.graph.detail', JSON.stringify(p));
      if (raw) {
        this.selectedGraphDetail = JSON.parse(raw) as RawMemoryGraphDetail;
      }
    } catch {
      // Keep empty state on failure.
    }
  }

  private async revokeGrant(item: RawGrantEntry): Promise<void> {
    if (this.busy) return;
    const store = PiBotStore.get();
    const ok = await store.authenticateUser(this.tr('authRevokeGrant'));
    if (!ok) return;
    this.busy = true;
    try {
      const p: GrantRevokeParam = { id: item.id };
      await store.callRpcJson('grants.revoke', JSON.stringify(p));
      this.grants = this.grants.filter((g) => g.id !== item.id);
      this.showToast(this.tr('toastGrantRevoked'));
    } catch {
      this.showToast(this.tr('toastGrantRevokeFailed'));
    } finally {
      this.busy = false;
    }
  }

  private async saveName(): Promise<void> {
    const next = this.textDraft.trim();
    if (!next || this.busy) return;
    this.busy = true;
    try {
      const p: BotUpdateNameParam = { botId: this.botId, name: next };
      await PiBotStore.get().callRpcJson('bots.update', JSON.stringify(p));
      this.botName = next;
      this.activeSheet = 'none';
      this.showToast(this.tr('toastNameUpdated'));
      PiBotStore.get().refreshDesktopState();
    } catch {
      this.showToast(this.tr('toastNameUpdateFailed'));
    } finally {
      this.busy = false;
    }
  }

  private async saveDescription(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const p: BotUpdateDescParam = { botId: this.botId, description: this.textDraft.trim() };
      await PiBotStore.get().callRpcJson('bots.update', JSON.stringify(p));
      this.botDesc = this.textDraft.trim();
      this.activeSheet = 'none';
      this.showToast(this.tr('toastDescUpdated'));
    } catch {
      this.showToast(this.tr('toastDescUpdateFailed'));
    } finally {
      this.busy = false;
    }
  }

  private async selectModel(modelId: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const p: BotUpdateModelParam = { botId: this.botId, modelId };
      await PiBotStore.get().callRpcJson('bots.update', JSON.stringify(p));
      this.currentModelId = modelId;
      this.activeSheet = 'none';
      this.showToast(this.tr('toastModelSwitched'));
    } catch {
      this.showToast(this.tr('toastModelSwitchFailed'));
    } finally {
      this.busy = false;
    }
  }

  private async toggleRoutine(r: RawRoutineEntry, enabled: boolean): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const p: RoutineToggleParam = { id: r.id, enabled };
      await PiBotStore.get().callRpcJson('routines.setEnabled', JSON.stringify(p));
      this.routines = this.routines.map((item) =>
        item.id === r.id
          ? {
              id: item.id,
              name: item.name,
              title: item.title,
              schedule: item.schedule,
              cron: item.cron,
              enabled,
            }
          : item,
      );
      this.showToast(enabled ? this.tr('toastRoutineEnabled') : this.tr('toastRoutinePaused'));
    } catch {
      this.showToast(this.tr('toastOpFailed'));
    } finally {
      this.busy = false;
    }
  }

  private async runRoutineNow(r: RawRoutineEntry): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const p: RoutineIdParam = { id: r.id };
      await PiBotStore.get().callRpcJson('routines.runNow', JSON.stringify(p));
      this.showToast(this.tr('taskTriggered'));
    } catch {
      this.showToast(this.tr('toastTriggerFailed'));
    } finally {
      this.busy = false;
    }
  }

  private async deleteMemory(item: RawMemoryEntry): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const store = PiBotStore.get();
      const ok = await store.authenticateUser(this.tr('authDeleteBotMemory'));
      if (!ok) {
        this.busy = false;
        return;
      }
      const p: MemoryRemoveParam = { botId: this.botId, id: item.id, confirmed: true };
      await store.callRpcJson('memory.remove', JSON.stringify(p));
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
        .constraintSize({ maxWidth: '58%' })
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

          Text(this.tr('botSettings'))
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
                  conversationId: this.botId,
                  name: this.botName,
                  kind: 'bot',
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
            Column({ space: 8 }) {
              BotAvatarView({ look: this.botLook, avatarSize: 72 })
              Text(this.botName)
                .fontSize(19)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
              if (this.botDesc.length > 0) {
                Text(this.botDesc)
                  .fontSize(13)
                  .fontColor(this.colors().textSecondary)
                  .textAlign(TextAlign.Center)
                  .maxLines(3)
                  .padding({ left: 16, right: 16 })
              }
            }
            .width('100%')
            .padding({ top: 14, bottom: 6 })
            .alignItems(HorizontalAlign.Center)

            // Profile & Model card
            Column() {
              this.settingRow(this.tr('nameLabel'), this.botName, () => {
                this.textDraft = this.botName;
                this.activeSheet = 'rename';
              })
              Divider().color(this.colors().border).margin({ left: 16, right: 16 })
              this.settingRow(this.tr('descLabel'), this.botDesc || this.tr('notFilled'), () => {
                this.textDraft = this.botDesc;
                this.activeSheet = 'desc';
              })
              Divider().color(this.colors().border).margin({ left: 16, right: 16 })
              this.settingRow(this.tr('modelLabel'), this.modelLabel(), () => {
                this.activeSheet = 'model';
              })
            }
            .width('100%')
            .backgroundColor(this.colors().card)
            .borderRadius(20)
            .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })

            // Capabilities & Resources card
            Column() {
              this.settingRow(this.tr('skillsLabel'), t1('countItemsFmt', 'count', this.skills.length, this.uiLang), () => {
                this.activeSheet = 'skills';
              })
              Divider().color(this.colors().border).margin({ left: 16, right: 16 })
              this.settingRow(this.tr('routinesLabel'), t1('countItemsFmt', 'count', this.routines.length, this.uiLang), () => {
                this.activeSheet = 'routines';
              })
              Divider().color(this.colors().border).margin({ left: 16, right: 16 })
              this.settingRow(this.tr('memoryLabel'), t1('countEntriesFmt', 'count', this.memories.length, this.uiLang), () => {
                this.activeSheet = 'memory';
              })
              Divider().color(this.colors().border).margin({ left: 16, right: 16 })
              this.settingRow(
                this.tr('memoryGraphLabel'),
                t2('memoryGraphNodesFmt', 'nodes', this.graphNodes.length, 'edges', this.graphEdgeCount, this.uiLang),
                () => {
                  this.activeSheet = 'memory_graph';
                },
              )
              Divider().color(this.colors().border).margin({ left: 16, right: 16 })
              this.settingRow(this.tr('permissionsLabel'), t1('countItemsFmt', 'count', this.permissions.length, this.uiLang), () => {
                this.activeSheet = 'permissions';
              })
              Divider().color(this.colors().border).margin({ left: 16, right: 16 })
              this.settingRow(this.tr('connectorsLabel'), t1('countItemsFmt', 'count', this.connectors.length, this.uiLang), () => {
                this.activeSheet = 'connectors';
              })
              Divider().color(this.colors().border).margin({ left: 16, right: 16 })
              this.settingRow(this.tr('grantsLabel'), t1('countItemsFmt', 'count', this.grants.length, this.uiLang), () => {
                this.activeSheet = 'grants';
              })
            }
            .width('100%')
            .backgroundColor(this.colors().card)
            .borderRadius(20)
            .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })

            if (this.loading) {
              Text(this.tr('loading'))
                .fontSize(12.5)
                .fontColor(this.colors().textSecondary)
                .width('100%')
                .textAlign(TextAlign.Center)
            }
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


      if (
        this.activeSheet === "rename" ||
        this.activeSheet === "desc" ||
        this.activeSheet === "model" ||
        this.activeSheet === "skills" ||
        this.activeSheet === "routines" ||
        this.activeSheet === "memory"
      ) {
        BotCoreSheets({
          activeSheet: this.activeSheet,
          uiLang: this.uiLang,
          busy: this.busy,
          currentModelId: this.currentModelId,
          models: this.models,
          skills: this.skills,
          routines: this.routines,
          memories: this.memories,
          textDraft: $textDraft,
          onClose: () => {
            this.activeSheet = "none";
          },
          onSaveName: () => this.saveName(),
          onSaveDesc: () => this.saveDescription(),
          onSelectModel: (id: string) => this.selectModel(id),
          onToggleRoutine: (r: RawRoutineEntry, en: boolean) => this.toggleRoutine(r, en),
          onRunRoutineNow: (r: RawRoutineEntry) => this.runRoutineNow(r),
          onDeleteMemory: (item: RawMemoryEntry) => this.deleteMemory(item),
        })
      }

      if (
        this.activeSheet === "memory_graph" ||
        this.activeSheet === "graph_detail" ||
        this.activeSheet === "permissions" ||
        this.activeSheet === "connectors" ||
        this.activeSheet === "grants"
      ) {
        BotAdvancedSheets({
          activeSheet: this.activeSheet,
          uiLang: this.uiLang,
          graphNodes: this.graphNodes,
          selectedGraphDetail: this.selectedGraphDetail,
          permissions: this.permissions,
          connectors: this.connectors,
          grants: this.grants,
          onClose: () => {
            this.activeSheet = "none";
          },
          onOpenGraphNode: (node: RawMemoryGraphNode) => this.openGraphNodeDetail(node),
          onUpdatePermission: (cat: string, lv: string) => this.updatePermission(cat, lv),
          onRevokeGrant: (item: RawGrantEntry) => this.revokeGrant(item),
        })
      }
    }
    .width("100%")
    .height("100%")
  }
}
