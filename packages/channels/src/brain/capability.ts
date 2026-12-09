import { readFile } from "node:fs/promises";
import { isAbsolute } from "node:path";
import type { BrainCapability } from "@pibot/brain/kit";
import type { ChannelPlatform } from "@pibot/channels-contract";
import { MAX_REPLY_ATTACHMENTS, RpcError, RpcErrorCodes } from "@pibot/protocol-base";
import {
  AttachmentsRepo,
  AuditRepo,
  BotsRepo,
  GroupsRepo,
  MessagesRepo,
  resolveAttachmentPath,
} from "@pibot/storage";
import { z } from "zod";
import {
  type ChannelPairingRecord,
  type ChannelPersonRecord,
  knownChannelName,
} from "../store/index.ts";
import { type ChannelAdapterRegistry, createAdapterRegistry } from "./adapters/registry.ts";
import type { ChannelAdapter } from "./adapters/types.ts";
import { type ChannelChatPort, type ChannelKernelPort, channelRepos } from "./context.ts";
import { type ChannelAuditFacts, ChannelsService } from "./service.ts";

export interface ChannelsOptions {
  /** The kernel loopback for messaging apps; without it the capability only serves Settings. */
  kernel?: ChannelKernelPort;
  /** Tests and the CLI may swap platforms (never the real network in tests). */
  adapters?: ChannelAdapter[] | ChannelAdapterRegistry;
  /** Optional API base URL override for local fake-server tests; never set in production. */
  apiBaseUrl?: string;
}

const SendResult = z.object({
  runId: z.string(),
  userMessageId: z.string(),
  assistantMessageId: z.string(),
  conversationId: z.string().optional(),
});

export function channelsCapability(options: ChannelsOptions = {}): BrainCapability {
  return {
    id: "channels",
    register(ctx) {
      const repos = channelRepos(ctx.db);
      const audit = new AuditRepo(ctx.db, ctx.redactor);
      const bots = new BotsRepo(ctx.db);
      const groups = new GroupsRepo(ctx.db);
      const attachments = new AttachmentsRepo(ctx.db);
      const messages = new MessagesRepo(ctx.db);
      const displayName = (record: {
        accountId: string;
        displayName: string;
        platformUserId: string;
      }) => {
        const platform = repos.accounts.get(record.accountId)?.platform;
        const name = knownChannelName(record.platformUserId, record.displayName);
        if (name) return { displayName: name };
        if (platform === "feishu" || platform === "slack")
          return { displayName: record.platformUserId.slice(-5), nameUnresolved: true as const };
        return {
          displayName: record.displayName,
          ...(platform === "wecom" ? { nameUnresolved: true as const } : {}),
        };
      };
      const personView = (record: ChannelPersonRecord) => {
        const { platformUserId: _u, ...person } = record;
        return { ...person, ...displayName(record) };
      };
      const pairingView = (record: ChannelPairingRecord) => {
        const { platformUserId: _u, platformChatId: _c, ...request } = record;
        return { ...request, ...displayName(record) };
      };
      // Only the reply message's own attachments in the Bot's attachment folder: a messaging app
      // never receives an arbitrary local path through this, and local-only notices (sign-in QR
      // codes in chats from before they moved to Connections) are never forwarded.
      const localOnly = (id: string) => {
        const usage = messages.get(id)?.usage;
        return (
          !!usage &&
          typeof usage === "object" &&
          !Array.isArray(usage) &&
          (usage as { localOnly?: unknown }).localOnly === true
        );
      };
      const replyFiles = async (messageId: string) => {
        if (localOnly(messageId)) return [];
        // Files the Bot sent with send_file sit on the bubble that was open when it called the
        // tool, usually an earlier one than the bubble the run finishes on.
        const runId = messages.get(messageId)?.runId;
        const ids = runId
          ? messages.assistantIdsForRun(runId).filter((id) => id === messageId || !localOnly(id))
          : [messageId];
        if (!ids.includes(messageId)) ids.push(messageId);
        const byMessage = attachments.forMessages(ids);
        return ids
          .flatMap((id) => byMessage.get(id) ?? [])
          .slice(0, MAX_REPLY_ATTACHMENTS)
          .flatMap((attachment) => {
            const stored = attachments.get(attachment.id);
            if (!stored || isAbsolute(stored.path)) return [];
            const path = resolveAttachmentPath(ctx.dataDir, stored.path);
            return [
              {
                kind: attachment.kind,
                name: attachment.name,
                mimeType: attachment.mimeType,
                size: attachment.size,
                read: async () => new Uint8Array(await readFile(path)),
              },
            ];
          });
      };
      const recordAudit = (
        kind: string,
        platform: ChannelPlatform,
        detail: ChannelAuditFacts = {},
      ) => {
        const botId = detail.botId ?? bots.getMain()?.id;
        if (!botId) return;
        const action = detail.decision ?? detail.role ?? detail.status ?? detail.scopeCount;
        // The plain name the records page shows: the person who answered an approval, else the
        // contact, the other party of a conversation, or a name the caller passed.
        const person = detail.personId ? repos.people.get(detail.personId) : undefined;
        const conversation =
          !person && detail.conversationId
            ? repos.conversations.get(detail.conversationId)
            : undefined;
        const party = conversation?.personId ? repos.people.get(conversation.personId) : undefined;
        const label =
          (detail.label ? knownChannelName("", detail.label) : undefined) ??
          (person ? knownChannelName(person.platformUserId, person.displayName) : undefined) ??
          (party ? knownChannelName(party.platformUserId, party.displayName) : undefined) ??
          (conversation
            ? knownChannelName(conversation.platformChatId, conversation.title)
            : undefined);
        const directors = Number(detail.directorsCount);
        audit.append({
          botId,
          kind: kind === "channels.approval" ? "channel.request" : "channel.changed",
          summary: "Messaging app / 通讯软件",
          detail: {
            actor: "user",
            ...(kind === "channels.approval" ? { origin: "channel", originChannel: platform } : {}),
            ...(label ? { originLabel: label } : {}),
            target: detail.personId ? `${kind}:${detail.personId}` : kind,
            reasonCode: action === undefined ? platform : `${platform}_${action}`,
            approvalId: detail.approvalId,
            conversationId: detail.conversationId,
            contentLength: detail.contentLength,
            ...(detail.fileCount !== undefined ? { fileCount: detail.fileCount } : {}),
            ...(kind === "channels.conversation.updated" &&
            Number.isSafeInteger(directors) &&
            directors >= 0
              ? { entryCount: directors }
              : {}),
            ...(detail.decision ? { decision: detail.decision === "deny" ? "deny" : "allow" } : {}),
          },
        });
      };
      const chat: ChannelChatPort = {
        async toBot({ botId, text, attachments, topicId, newTopic, guest, display }) {
          const isolated = display.channel.role === "authorized";
          if (isolated && !guest)
            throw new RpcError(RpcErrorCodes.invalidParams, "channel_reply_source");
          const selected = isolated && guest ? repos.replyRoutes.guestDm(guest, botId) : topicId;
          const result = await ctx.chat.send(
            botId,
            text,
            attachments ?? [],
            [],
            selected,
            !isolated && (newTopic ?? false),
            undefined,
            undefined,
            undefined,
            {
              ...display,
              runOrigin: {
                origin: "channel",
                originChannel: display.channel.platform,
                ...(display.originName ? { originLabel: display.originName } : {}),
              },
            },
          );
          return SendResult.parse(result);
        },
        async toGroup({ groupId, text, attachments, display, guest }) {
          const group =
            display.channel.role === "authorized"
              ? guest && groups.channelTopic(groupId, guest)
              : groups.get(groupId);
          if (!group || group.archivedAt)
            throw new RpcError(RpcErrorCodes.invalidParams, "channel_group_topic_unavailable");
          const result = await ctx.groups.send(
            group.id,
            group.conversationId,
            text,
            {
              ...display,
              runOrigin: {
                origin: "channel",
                originChannel: display.channel.platform,
                ...(display.originName ? { originLabel: display.originName } : {}),
              },
            },
            undefined,
            attachments,
          );
          return { ...SendResult.parse(result), conversationId: group.conversationId };
        },
        openedConversationId: () => ctx.chat.openedConversationId(),
        language: () => (ctx.chat.currentLanguage() === "en" ? "en" : "zh"),
      };
      const service = options.kernel
        ? new ChannelsService({
            repos,
            secrets: ctx.secrets,
            kernel: options.kernel,
            chat,
            adapters: Array.isArray(options.adapters)
              ? createAdapterRegistry(options.adapters)
              : (options.adapters ?? createAdapterRegistry()),
            // The person's proxy settings apply: some platforms are only reachable through it.
            fetch: ctx.fetch,
            ...(options.apiBaseUrl ? { apiBaseUrl: options.apiBaseUrl } : {}),
            log: {
              info: (event) => ctx.logger.info(JSON.stringify(event)),
              warn: (event) => ctx.logger.warn(JSON.stringify(event)),
            },
            changed: (platform) => ctx.peer.emit("channels.changed", platform ? { platform } : {}),
            audit: ({ kind, platform, detail }) => recordAudit(kind, platform, detail),
            replyFiles,
          })
        : undefined;
      const require = () => {
        if (!service) throw new RpcError(RpcErrorCodes.invalidParams, "channel_unavailable");
        return service;
      };

      ctx.rpc.handle("channels.list", async () => require().list());
      ctx.rpc.handle("channels.connect", ({ credentials }, { signal }) =>
        require().connect(credentials, signal),
      );
      ctx.rpc.handle("channels.setEnabled", ({ id, enabled }) => require().setEnabled(id, enabled));
      ctx.rpc.handle("channels.remove", ({ id }) => require().remove(id));
      ctx.rpc.handle("channels.pairing.list", async ({ accountId }) => {
        const requests = repos.people.pendingPairings(accountId);
        service?.refreshPeopleNames(requests);
        return { requests: requests.map(pairingView) };
      });
      ctx.rpc.handle("channels.pairing.resolve", ({ id, approve }) =>
        require().resolvePairing(id, approve),
      );
      ctx.rpc.handle("channels.people.list", async ({ accountId, after, limit }) => {
        const page = repos.people.page(accountId, after, limit);
        service?.refreshPeopleNames(page.items);
        return {
          items: page.items.map(personView),
          nextAfter: page.nextAfter,
        };
      });
      ctx.rpc.handle("channels.people.update", async ({ id, allowed }) => {
        const existing = repos.people.get(id);
        if (!existing) throw new RpcError(RpcErrorCodes.invalidParams, "channel_person_unknown");
        repos.people.setAllowed(id, allowed);
        const person = repos.people.get(id);
        if (!person) throw new RpcError(RpcErrorCodes.invalidParams, "channel_person_unknown");
        const platform = repos.accounts.get(person.accountId)?.platform;
        if (platform)
          recordAudit("channels.person.updated", platform, {
            personId: id,
            scopeCount: allowed === null ? "all" : allowed.length,
          });
        ctx.peer.emit("channels.changed", {});
        return personView(person);
      });
      ctx.rpc.handle("channels.people.remove", async ({ id }) => {
        const existing = repos.people.get(id);
        if (!existing) throw new RpcError(RpcErrorCodes.invalidParams, "channel_person_unknown");
        repos.people.remove(id);
        const platform = repos.accounts.get(existing.accountId)?.platform;
        const removedName = knownChannelName(existing.platformUserId, existing.displayName);
        if (platform)
          recordAudit("channels.person.removed", platform, {
            personId: id,
            ...(removedName ? { label: removedName } : {}),
          });
        ctx.peer.emit("channels.changed", {});
        return null;
      });
      ctx.rpc.handle("channels.conversations.list", async ({ accountId, after, limit }) => {
        const page = repos.conversations.page(accountId, after, limit);
        return {
          items: page.items.map(({ platformChatId: _c, ...c }) => c),
          nextAfter: page.nextAfter,
        };
      });
      ctx.rpc.handle("channels.conversations.update", async ({ id, ...patch }) => {
        const updated = repos.conversations.update(id, patch);
        if (!updated)
          throw new RpcError(RpcErrorCodes.invalidParams, "channel_conversation_unknown");
        const platform = repos.accounts.get(updated.accountId)?.platform;
        if (platform)
          recordAudit("channels.conversation.updated", platform, {
            conversationId: id,
            status: updated.status,
          });
        const { platformChatId: _c, ...view } = updated;
        ctx.peer.emit("channels.changed", {});
        return view;
      });
      ctx.rpc.handle("channels.notify.get", async () => repos.settings.notify());
      ctx.rpc.handle("channels.notify.set", async (value) => {
        const saved = repos.settings.setNotify(value);
        service?.notifySettingsChanged();
        ctx.peer.emit("channels.changed", {});
        return saved;
      });
      ctx.rpc.handle("channels.aliases.list", async () => ({ aliases: repos.settings.aliases() }));
      ctx.rpc.handle("channels.aliases.set", async ({ target, alias }) => {
        const saved = repos.settings.setAlias(target, alias);
        service?.scheduleCommandSync();
        ctx.peer.emit("channels.changed", {});
        return saved;
      });
      ctx.rpc.handle("channels.aliases.remove", async ({ target }) => {
        repos.settings.removeAlias(target);
        service?.scheduleCommandSync();
        ctx.peer.emit("channels.changed", {});
        return null;
      });
      return {
        start: () => service?.start(),
        stop: async () => {
          await service?.stop();
        },
      };
    },
  };
}
