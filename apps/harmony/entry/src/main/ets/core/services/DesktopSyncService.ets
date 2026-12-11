import { hilog } from '@kit.PerformanceAnalysisKit';
import { t } from '../I18n';
import { AvatarLookView, ConversationView } from '../model/ViewModels';
import {
  AppAboutResult,
  BotListEntry,
  GroupListEntry,
  SidebarListEntry,
  SidebarListResponse,
} from '../model/RpcTypes';
import { KEY_CONVERSATIONS, SECRET_CRED_PREFIX } from '../model/StoreKeys';
import { sortConversations } from './ChatMapperService';
import { StoreContext } from './StoreContext';

export class DesktopSyncService {
  private readonly ctx: StoreContext;

  constructor(ctx: StoreContext) {
    this.ctx = ctx;
  }

  async refreshDesktopState(): Promise<void> {
    if (!this.ctx.session) return;
    const session = this.ctx.session;
    const prevById: Map<string, ConversationView> = new Map();
    for (const c of this.ctx.conversations) {
      prevById.set(c.id, c);
    }

    const botsPromise = session
      .callJson('bots.list', JSON.stringify({ limit: 200 }))
      .catch((err: Error): string => {
        hilog.error(0x0000, 'PiBotLink', 'bots.list.failed %{public}s', String(err));
        return '';
      });
    const groupsPromise = session
      .callJson('groups.list', JSON.stringify({ limit: 200 }))
      .catch((err: Error): string => {
        hilog.error(0x0000, 'PiBotLink', 'groups.list.failed %{public}s', String(err));
        return '';
      });
    const sidebarPromise = session
      .callJson('sidebar.list', JSON.stringify({ limit: 200 }))
      .catch((err: Error): string => {
        hilog.warn(0x0000, 'PiBotLink', 'sidebar.list.failed %{public}s', String(err));
        return '';
      });
    const approvalsPromise = this.ctx.refreshApprovals();
    this.ctx.refreshRoutineProposals();
    this.ctx.refreshHeldPlans();

    const results = await Promise.all([botsPromise, groupsPromise, sidebarPromise, approvalsPromise]);
    const botsRaw = results[0];
    const groupsRaw = results[1];
    const sidebarRaw = results[2];

    const convs: Array<ConversationView> = [];
    const botLooksById: Map<string, AvatarLookView> = new Map();

    if (botsRaw) {
      try {
        const botsList = JSON.parse(botsRaw) as Array<BotListEntry>;
        if (Array.isArray(botsList)) {
          for (const b of botsList) {
            const look: AvatarLookView = {
              name: b.name ?? 'Pi',
              shape: b.avatarShape ?? 'blob',
              color: b.avatarColor ?? 'violet',
              eyes: b.avatarEyes ?? 'round',
              image: b.avatarImage && b.avatarImage.length <= 65536 ? b.avatarImage : undefined,
            };
            botLooksById.set(b.id, look);
            const prev = prevById.get(b.id);
            convs.push({
              id: b.id,
              kind: 'bot',
              name: b.name ?? 'Pi',
              topicId: b.defaultTopicId,
              looks: [look],
              memberCount: 1,
              isMain: b.isMain === true,
              pinned: false,
              pinOrder: -1,
              lastMessagePreview: prev?.lastMessagePreview ?? '',
              updatedAt: prev?.updatedAt ?? b.updatedAt ?? b.createdAt ?? new Date().toISOString(),
              unreadCount: 0,
              offlineReplyEnabled: false,
            });
          }
        }
      } catch (err) {
        hilog.error(0x0000, 'PiBotLink', 'bots.list.parse_failed %{public}s', String(err));
      }
    }

    if (groupsRaw) {
      try {
        const groupsList = JSON.parse(groupsRaw) as Array<GroupListEntry>;
        if (Array.isArray(groupsList)) {
          for (const g of groupsList) {
            const sortedMembers = [...(g.members ?? [])].sort(
              (a, b) => (a.position ?? 0) - (b.position ?? 0),
            );
            const groupLooks: Array<AvatarLookView> = [];
            for (const m of sortedMembers) {
              const look = botLooksById.get(m.botId);
              if (look) groupLooks.push(look);
              if (groupLooks.length >= 4) break;
            }
            const prev = prevById.get(g.id);
            convs.push({
              id: g.id,
              kind: 'group',
              name: g.name ?? t('groupChat'),
              topicId: g.conversationId ?? g.defaultTopicId,
              looks: groupLooks,
              memberIds: sortedMembers.map((m) => m.botId),
              memberCount: sortedMembers.length || groupLooks.length || 1,
              isMain: false,
              pinned: false,
              pinOrder: -1,
              lastMessagePreview: prev?.lastMessagePreview ?? '',
              updatedAt: prev?.updatedAt ?? g.updatedAt ?? g.createdAt ?? new Date().toISOString(),
              unreadCount: 0,
              offlineReplyEnabled: false,
            });
          }
        }
      } catch (err) {
        hilog.error(0x0000, 'PiBotLink', 'groups.list.parse_failed %{public}s', String(err));
      }
    }

    if (sidebarRaw) {
      try {
        const parsed = JSON.parse(sidebarRaw) as SidebarListResponse | Array<SidebarListEntry>;
        const entries: Array<SidebarListEntry> = Array.isArray(parsed)
          ? parsed
          : (parsed.entries ?? []);
        const unreadSet: Set<string> = new Set();
        const pinMap: Map<string, number> = new Map();
        for (const entry of entries) {
          if (!entry.conversationKey) continue;
          if (entry.unread) unreadSet.add(entry.conversationKey);
          if (entry.pinnedAt) pinMap.set(entry.conversationKey, pinMap.size);
        }
        for (let i = 0; i < convs.length; i++) {
          const c = convs[i];
          const key = `${c.kind === 'bot' ? 'dm' : 'group'}:${c.id}`;
          const pinOrder = pinMap.has(key) ? (pinMap.get(key) ?? -1) : -1;
          convs[i] = {
            id: c.id,
            kind: c.kind,
            name: c.name,
            topicId: c.topicId,
            looks: c.looks,
            memberCount: c.memberCount,
            isMain: c.isMain,
            pinned: pinOrder >= 0,
            pinOrder,
            lastMessagePreview: c.lastMessagePreview,
            updatedAt: c.updatedAt,
            unreadCount: unreadSet.has(key) ? 1 : 0,
            offlineReplyEnabled: c.offlineReplyEnabled,
          };
        }
      } catch (err) {
        hilog.warn(0x0000, 'PiBotLink', 'sidebar.list.parse_failed %{public}s', String(err));
      }
    }

    this.ctx.conversations = sortConversations(convs);
    this.ctx.sqlite.put(KEY_CONVERSATIONS, JSON.stringify(this.ctx.conversations));

    hilog.info(
      0x0000,
      'PiBotLink',
      'state.refreshed convs=%{public}d approvals=%{public}d',
      this.ctx.conversations.length,
      this.ctx.approvals.length,
    );
    this.ctx.notify();
    await Promise.all([
      this.ctx.loadConversationPreviews(),
      this.ctx.refreshTodos(),
      this.ctx.refreshTasks(),
      this.ctx.refreshLanguagePacks(),
    ]);
  }


  async saveLanHints(
    computerId: string,
    credJson: string,
    lanAddresses: Array<string>,
  ): Promise<void> {
    try {
      const parsed = JSON.parse(credJson) as Record<string, Object>;
      const prev = Array.isArray(parsed['lanAddresses'])
        ? (parsed['lanAddresses'] as Array<string>)
        : [];
      const merged: Array<string> = [];
      for (const addr of lanAddresses) {
        if (addr && !merged.includes(addr)) merged.push(addr);
      }
      for (const addr of prev) {
        if (addr && !merged.includes(addr) && merged.length < 12) merged.push(addr);
      }
      if (JSON.stringify(merged) === JSON.stringify(prev)) return;
      parsed['lanAddresses'] = merged;
      await this.ctx.secureStore.set(`${SECRET_CRED_PREFIX}${computerId}`, JSON.stringify(parsed));
    } catch {
      // Best-effort LAN hint persistence.
    }
  }



  async measureLinkRtt(): Promise<number> {
    if (!this.ctx.session) {
      this.ctx.lastRttMs = -1;
      this.ctx.notify();
      return -1;
    }
    const t0 = Date.now();
    try {
      const raw = await this.ctx.session.callJson('app.about');
      const rtt = Math.max(1, Date.now() - t0);
      this.ctx.lastRttMs = rtt;
      try {
        const about = JSON.parse(raw) as AppAboutResult;
        if (about?.version) this.ctx.desktopVersion = about.version;
      } catch {
        // Ignore parse error; RTT measurement succeeded.
      }
      this.ctx.notify();
      return rtt;
    } catch {
      this.ctx.lastRttMs = -1;
      this.ctx.notify();
      return -1;
    }
  }


}
