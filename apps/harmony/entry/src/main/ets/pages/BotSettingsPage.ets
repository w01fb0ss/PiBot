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

interface BotSettingsParams {
  botId: string;
  name?: string;
}

interface RawBotProfile {
  id?: string;
  name?: string;
  description?: string;
  modelId?: string | null;
  model?: string;
  provider?: string;
  systemPrompt?: string;
  avatarShape?: string;
  avatarColor?: string;
  avatarEyes?: string;
  avatarImage?: string;
}

interface RawModelEntry {
  id: string;
  name?: string;
  provider?: string;
}

interface RawSkillEntry {
  id?: string;
  skillId?: string;
  name?: string;
  description?: string;
  enabled?: boolean;
}

interface RawRoutineEntry {
  id: string;
  name?: string;
  title?: string;
  schedule?: string;
  cron?: string;
  enabled?: boolean;
}

interface RawMemoryEntry {
  id: string;
  content?: string;
  summary?: string;
}

interface BotIdParam {
  botId: string;
}

interface BotScopedListParam {
  botId: string;
  limit: number;
}

interface ModelsListParam {
  availableOnly: boolean;
}

interface BotUpdateNameParam {
  botId: string;
  name: string;
}

interface BotUpdateDescParam {
  botId: string;
  description: string;
}

interface BotUpdateModelParam {
  botId: string;
  modelId: string;
}

interface RoutineToggleParam {
  id: string;
  enabled: boolean;
}

interface RoutineIdParam {
  id: string;
}

interface MemoryRemoveParam {
  botId: string;
  id: string;
  confirmed: boolean;
}

interface RawMemoryGraphNode {
  id: string;
  label?: string;
  memoryType?: string | null;
  usedCount?: number;
}

interface RawMemoryGraphResult {
  nodes?: Array<RawMemoryGraphNode>;
  edges?: Array<Object>;
}

interface MemoryGraphListParam {
  scope: string;
  ownerId: string;
  nodesLimit: number;
  edgesLimit: number;
}

interface RawGrantEntry {
  id: string;
  category?: string;
  toolName?: string;
  scope?: string;
  summary?: string;
  label?: string;
}

interface GrantRevokeParam {
  id: string;
}

interface RawPermissionsResult {
  levels?: Record<string, string>;
}

interface PermissionRowItem {
  category: string;
  level: string;
}

interface PermissionsSetParam {
  botId: string;
  levels: Record<string, string>;
}

interface RawConnectorEntry {
  id: string;
  name?: string;
  enabled?: boolean;
  status?: string;
}

interface MemoryGraphDetailParam {
  scope: string;
  ownerId: string;
  id: string;
}

interface RawMemoryGraphDetail {
  memory?: RawMemoryEntry;
  related?: Array<RawMemoryGraphNode>;
}

type BotSheet =
  | 'none'
  | 'rename'
  | 'desc'
  | 'model'
  | 'skills'
  | 'routines'
  | 'memory'
  | 'memory_graph'
  | 'graph_detail'
  | 'permissions'
  | 'connectors'
  | 'grants';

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

            if (this.activeSheet === 'rename' || this.activeSheet === 'desc') {
              Text(this.activeSheet === 'rename' ? this.tr('editNameTitle') : this.tr('editDescTitle'))
                .fontSize(17)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
                .width('100%')
              TextArea({
                placeholder: this.activeSheet === 'rename' ? this.tr('inputNamePlaceholder') : this.tr('inputDescPlaceholder'),
                text: this.textDraft,
              })
                .constraintSize({ minHeight: this.activeSheet === 'rename' ? 44 : 88, maxHeight: 160 })
                .borderRadius(12)
                .backgroundColor(this.colors().bubble)
                .fontColor(this.colors().textPrimary)
                .padding(12)
                .onChange((val: string) => {
                  this.textDraft = val;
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
                  .enabled(!this.busy && (this.activeSheet === 'desc' || this.textDraft.trim().length > 0))
                  .backgroundColor(this.colors().brand)
                  .fontColor(this.colors().onTone)
                  .borderRadius(21)
                  .onClick(() => {
                    if (this.activeSheet === 'rename') this.saveName();
                    else this.saveDescription();
                  })
              }
              .width('100%')
            } else if (this.activeSheet === 'model') {
              Text(this.tr('selectModelTitle'))
                .fontSize(17)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
                .width('100%')
              if (this.models.length === 0) {
                Text(this.tr('noModelsAvailable'))
                  .fontSize(13.5)
                  .fontColor(this.colors().textSecondary)
                  .padding({ top: 14, bottom: 14 })
              } else {
                Scroll() {
                  Column({ space: 6 }) {
                    ForEach(
                      this.models,
                      (m: RawModelEntry) => {
                        Row({ space: 10 }) {
                          Column({ space: 2 }) {
                            Text(m.name ?? m.id)
                              .fontSize(14.5)
                              .fontWeight(FontWeight.Medium)
                              .fontColor(this.colors().textPrimary)
                            if (m.provider) {
                              Text(m.provider)
                                .fontSize(12)
                                .fontColor(this.colors().textSecondary)
                            }
                          }
                          .alignItems(HorizontalAlign.Start)
                          .layoutWeight(1)
                          if (this.currentModelId === m.id) {
                            PiBotIcon({
                              name: 'check',
                              iconColor: this.colors().brand,
                              iconSize: 18,
                              iconStrokeWidth: 2.2,
                            })
                          }
                        }
                        .width('100%')
                        .padding({ left: 12, right: 12, top: 10, bottom: 10 })
                        .borderRadius(12)
                        .backgroundColor(
                          this.currentModelId === m.id ? this.colors().bubble : Color.Transparent,
                        )
                        .onClick(() => {
                          this.selectModel(m.id);
                        })
                      },
                      (m: RawModelEntry) => `${m.id}_${this.currentModelId === m.id}`,
                    )
                  }
                }
                .constraintSize({ maxHeight: 340 })
                .width('100%')
              }
            } else if (this.activeSheet === 'skills') {
              Text(this.tr('configuredSkillsTitle'))
                .fontSize(17)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
                .width('100%')
              if (this.skills.length === 0) {
                Text(this.tr('noBotSkills'))
                  .fontSize(13.5)
                  .fontColor(this.colors().textSecondary)
                  .padding({ top: 14, bottom: 14 })
              } else {
                Scroll() {
                  Column({ space: 6 }) {
                    ForEach(
                      this.skills,
                      (sk: RawSkillEntry) => {
                        Column({ space: 3 }) {
                          Text(sk.name ?? sk.skillId ?? sk.id ?? 'Skill')
                            .fontSize(14.5)
                            .fontWeight(FontWeight.Medium)
                            .fontColor(this.colors().textPrimary)
                            .width('100%')
                          if (sk.description) {
                            Text(sk.description)
                              .fontSize(12.5)
                              .fontColor(this.colors().textSecondary)
                              .maxLines(2)
                              .textOverflow({ overflow: TextOverflow.Ellipsis })
                              .width('100%')
                          }
                        }
                        .width('100%')
                        .padding(12)
                        .borderRadius(12)
                        .backgroundColor(this.colors().bubble)
                      },
                      (sk: RawSkillEntry, idx: number) => `${sk.id ?? sk.skillId ?? idx}`,
                    )
                  }
                }
                .constraintSize({ maxHeight: 320 })
                .width('100%')
              }
            } else if (this.activeSheet === 'routines') {
              Text(this.tr('routinesLabel'))
                .fontSize(17)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
                .width('100%')
              if (this.routines.length === 0) {
                Text(this.tr('noBotRoutines'))
                  .fontSize(13.5)
                  .fontColor(this.colors().textSecondary)
                  .padding({ top: 14, bottom: 14 })
              } else {
                Scroll() {
                  Column({ space: 8 }) {
                    ForEach(
                      this.routines,
                      (r: RawRoutineEntry) => {
                        Column({ space: 8 }) {
                          Row({ space: 10 }) {
                            Column({ space: 2 }) {
                              Text(r.name ?? r.title ?? this.tr('routineTaskFallback'))
                                .fontSize(14.5)
                                .fontWeight(FontWeight.Medium)
                                .fontColor(this.colors().textPrimary)
                              if (r.schedule || r.cron) {
                                Text(r.schedule ?? r.cron ?? '')
                                  .fontSize(12)
                                  .fontColor(this.colors().textSecondary)
                              }
                            }
                            .alignItems(HorizontalAlign.Start)
                            .layoutWeight(1)
                            Toggle({ type: ToggleType.Switch, isOn: r.enabled !== false })
                              .onChange((isOn: boolean) => {
                                if (isOn !== (r.enabled !== false)) {
                                  this.toggleRoutine(r, isOn);
                                }
                              })
                          }
                          .width('100%')

                          Button(this.tr('runNow'))
                            .height(32)
                            .fontSize(12.5)
                            .backgroundColor(this.colors().card)
                            .fontColor(this.colors().brand)
                            .border({ width: 1, color: this.colors().brand })
                            .borderRadius(16)
                            .padding({ left: 14, right: 14 })
                            .alignSelf(ItemAlign.Start)
                            .onClick(() => {
                              this.runRoutineNow(r);
                            })
                        }
                        .width('100%')
                        .padding(12)
                        .borderRadius(12)
                        .backgroundColor(this.colors().bubble)
                      },
                      (r: RawRoutineEntry) => `${r.id}_${r.enabled}`,
                    )
                  }
                }
                .constraintSize({ maxHeight: 340 })
                .width('100%')
              }
            } else if (this.activeSheet === 'memory') {
              Text(this.tr('memoryLabel'))
                .fontSize(17)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
                .width('100%')
              if (this.memories.length === 0) {
                Text(this.tr('noBotMemories'))
                  .fontSize(13.5)
                  .fontColor(this.colors().textSecondary)
                  .padding({ top: 14, bottom: 14 })
              } else {
                Scroll() {
                  Column({ space: 8 }) {
                    ForEach(
                      this.memories,
                      (item: RawMemoryEntry) => {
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
                      (item: RawMemoryEntry) => item.id,
                    )
                  }
                }
                .constraintSize({ maxHeight: 340 })
                .width('100%')
              }
            } else if (this.activeSheet === 'memory_graph') {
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
                          this.openGraphNodeDetail(node);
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
                              this.updatePermission(row.category, lv);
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
                              this.revokeGrant(item);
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
    .width('100%')
    .height('100%')
  }
}
