import { randomUUID } from "node:crypto";
import {
  type ChannelAccount,
  type ChannelCredentials,
  ChannelCredentialsSchema,
  type ChannelFailure,
  type ChannelPlatform,
} from "@pibot/channels-contract";
import { channelsEn, channelsZh } from "@pibot/channels-contract/i18n";
import { RpcError, RpcErrorCodes } from "@pibot/protocol-base";
import {
  type ChannelAccountRecord,
  type ChannelConversationRecord,
  knownChannelName,
} from "../store/index.ts";
import { type ChannelAdapterRegistry, createAdapterRegistry } from "./adapters/registry.ts";
import {
  type ChannelAdapter,
  type ChannelAdapterOptions,
  type ChannelConnection,
  ChannelError,
  type InboundMessage,
  type SuggestionQuery,
} from "./adapters/types.ts";
import { ApprovalCards } from "./approvals.ts";
import type { ChannelChatPort, ChannelKernelPort, ChannelLog, ChannelRepos } from "./context.ts";
import { ReplyDelivery, type ReplyFile } from "./delivery.ts";
import { ChannelDirectory } from "./directory.ts";
import { InboundHandler } from "./inbound.ts";
import { Notices } from "./notices.ts";
import { OnboardingCards } from "./onboarding.ts";
import { OutboundQueue } from "./outbound.ts";
import { PickerCards } from "./picker.ts";
import { QuestionCards } from "./questions.ts";
import { channelHello, menuCommands } from "./switch-card.ts";

const SECRET_SCOPE = "channel-credentials";
const CONNECT_TIMEOUT_MS = 20_000;
/** Reconnect after a dropped connection: 1 s doubling to a minute. */
const MAX_BACKOFF_MS = 60_000;

export interface ChannelSecrets {
  get(scope: string, name: string): Promise<string | undefined>;
  set(scope: string, name: string, value: string): Promise<void>;
  remove(scope: string, name: string): boolean;
}
export interface ChannelAuditFacts {
  approvalId?: string;
  botId?: string;
  contentLength?: number;
  conversationId?: string;
  fileCount?: number;
  decision?: "once" | "round" | "always" | "deny";
  personId?: string;
  role?: "owner" | "authorized";
  scopeCount?: number | "all";
  status?: "pending" | "active" | "blocked";
  /**
   * A plain name for the records page when the caller knows one the record cannot look up
   * (a removed contact, a declined request, the routine). Never message text.
   */
  label?: string;
  /** conversation.updated: authorised people besides the owner who may direct the group. */
  directorsCount?: number;
}
export interface ChannelServiceDeps {
  repos: ChannelRepos;
  secrets: ChannelSecrets;
  kernel: ChannelKernelPort;
  chat: ChannelChatPort;
  adapters: ChannelAdapter[] | ChannelAdapterRegistry;
  fetch: typeof fetch;
  /** Optional API base URL override for local fake-server tests; never set in production. */
  apiBaseUrl?: string;
  /** Optional timing overrides for deterministic local tests. */
  clock?: () => Date;
  quietCheckMs?: number;
  remindBeforeMs?: number;
  log: ChannelLog;
  /** `channels.changed` to the desktop. */
  changed(platform?: ChannelPlatform): void;
  audit(event: { kind: string; platform: ChannelPlatform; detail?: ChannelAuditFacts }): void;
  /** A reply message's images and files, sent after its text. */
  replyFiles?: (messageId: string) => Promise<ReplyFile[]>;
}
interface Live {
  status: ChannelAccount["status"];
  failure: ChannelFailure | null;
  connectedAt: string | null;
  connection?: ChannelConnection;
  abort: AbortController;
  retry?: ReturnType<typeof setTimeout>;
  backoff: number;
}

export class ChannelsService {
  private readonly registry: ChannelAdapterRegistry;
  private readonly live = new Map<string, Live>();
  private readonly refreshingNames = new Set<string>();
  private readonly accountChanges = new Map<ChannelPlatform, Promise<unknown>>();
  private readonly lifetime = new AbortController();
  private readonly outbound = new OutboundQueue();
  private readonly directory: ChannelDirectory;
  private readonly delivery: ReplyDelivery;
  private readonly approvals: ApprovalCards;
  private readonly notices: Notices;
  private readonly onboarding: OnboardingCards;
  private readonly picker: PickerCards;
  private readonly questions: QuestionCards;
  private readonly inbound: InboundHandler;
  private readonly channelRuns = new Set<string>();
  private readonly chats = new Map<string, Promise<void>>();
  private commandSyncTimer?: ReturnType<typeof setTimeout>;
  private off?: () => void;

  constructor(private readonly d: ChannelServiceDeps) {
    this.registry = Array.isArray(d.adapters) ? createAdapterRegistry(d.adapters) : d.adapters;
    const signal = this.lifetime.signal;
    const connection = (id: string) => this.live.get(id)?.connection;
    const language = () => d.chat.language();
    const nowMs = () => (d.clock ? d.clock().getTime() : Date.now());
    const ownerTargetsForAccount = (accountId: string): ChannelConversationRecord[] => {
      const sameAccount = d.repos.conversations
        .ownerDms()
        .filter((c) => c.kind === "dm" && c.accountId === accountId);
      return sameAccount.length ? sameAccount.slice(0, 1) : this.approvals.targets();
    };

    this.directory = new ChannelDirectory(d.kernel, () => d.repos.settings.aliases());
    this.delivery = new ReplyDelivery(
      d.repos,
      connection,
      this.outbound,
      language,
      d.log,
      signal,
      ({ accountId, channelConversationId, botId, length }) => {
        const platform = d.repos.accounts.get(accountId)?.platform;
        if (platform)
          d.audit({
            kind: "channels.sent",
            platform,
            detail: {
              conversationId: channelConversationId,
              botId,
              contentLength: length,
            },
          });
      },
      (runId) => this.rememberRun(runId),
      d.replyFiles,
    );
    this.approvals = new ApprovalCards(
      d.repos,
      d.kernel,
      this.directory,
      connection,
      this.outbound,
      (id) => this.platformName(id),
      language,
      d.log,
      signal,
      (accountId, approvalId, decision) => {
        const platform = d.repos.accounts.get(accountId)?.platform;
        if (platform)
          d.audit({
            kind: "channels.approval",
            platform,
            detail: { approvalId, decision, personId: d.repos.people.owner(accountId)?.id },
          });
      },
      d.remindBeforeMs,
    );
    this.notices = new Notices(
      d.repos,
      d.kernel,
      this.directory,
      connection,
      this.outbound,
      () => this.approvals.targets(),
      (runId) => this.channelRuns.has(runId) || d.repos.replyRoutes.isChannelInput(runId),
      () => d.chat.openedConversationId(),
      language,
      d.audit,
      d.log,
      signal,
      d.clock,
      d.quietCheckMs,
    );
    this.onboarding = new OnboardingCards(
      d.repos,
      d.kernel,
      this.directory,
      this.outbound,
      connection,
      ownerTargetsForAccount,
      (id) => this.platformName(id),
      language,
      (id, approve) => this.resolvePairing(id, approve),
      (platform) => d.changed(platform),
      d.audit,
      d.log,
      signal,
      nowMs,
    );
    this.questions = new QuestionCards(
      d.repos,
      d.kernel,
      this.directory,
      this.delivery,
      this.outbound,
      connection,
      () => this.approvals.targets(),
      () => d.chat.openedConversationId(),
      (text) => this.notices.deferIfQuiet(text),
      language,
      d.log,
      signal,
      nowMs,
    );
    this.picker = new PickerCards(
      this.outbound,
      connection,
      language,
      (pending, chosen) => this.inbound.deliverPicked(pending, chosen),
      d.log,
      signal,
      nowMs,
    );
    this.inbound = new InboundHandler(
      d.repos,
      d.kernel,
      this.directory,
      {
        ...d.chat,
        // Remember IM-started runs so they never also produce a "reply finished" notice.
        toBot: async (input) => this.remember(await d.chat.toBot(input)),
        toGroup: async (input) => this.remember(await d.chat.toGroup(input)),
      },
      this.delivery,
      this.outbound,
      this.onboarding,
      this.picker,
      // A number answering an approval card is never a message to a Bot (spec §6a).
      async (account, person, m) =>
        (await this.approvals.tryNumberedReply(account.id, person, m)) ||
        this.questions.tryTextReply(account, person, m),
      connection,
      () => d.changed(),
      d.log,
      signal,
      d.audit,
    );
  }

  private rememberRun(runId: string) {
    this.channelRuns.add(runId);
    if (this.channelRuns.size > 1000)
      this.channelRuns.delete(this.channelRuns.values().next().value as string);
  }
  private remember<T extends { runId: string }>(result: T) {
    this.rememberRun(result.runId);
    return result;
  }
  private platformName(accountId: string) {
    const platform = this.d.repos.accounts.get(accountId)?.platform ?? "telegram";
    return (this.d.chat.language() === "zh" ? channelsZh : channelsEn)[
      `channels.platform.${platform}`
    ];
  }

  /** Re-syncs `/` command menus on all connected adapters after Bot/group/alias changes. */
  scheduleCommandSync() {
    if (this.lifetime.signal.aborted) return;
    clearTimeout(this.commandSyncTimer);
    this.commandSyncTimer = setTimeout(() => {
      this.commandSyncTimer = undefined;
      void this.syncAllCommands();
    }, 300);
    this.commandSyncTimer.unref?.();
  }

  private async syncAllCommands() {
    if (this.lifetime.signal.aborted) return;
    try {
      // Only public, reserved entries in the global menu; target commands are scoped.
      const commands = menuCommands([], this.d.chat.language());
      for (const live of this.live.values()) {
        if (!live.connection?.setCommands || live.abort.signal.aborted) continue;
        void live.connection.setCommands(commands, live.abort.signal).catch(() => {
          // Command menus are a convenience; mentions and names still work without them.
        });
      }
    } catch {
      // Transient list failure; next bot/group change will resync.
    }
  }

  /** Immediately flushes deferred quiet-hours notices if quiet hours were disabled or ended. */
  notifySettingsChanged() {
    this.notices.flushQuiet();
  }

  start() {
    this.off = this.d.kernel.subscribe((event) => {
      if (event.method.startsWith("bots.") || event.method.startsWith("groups.")) {
        this.directory.invalidate();
        if (event.method === "bots.changed" || event.method === "groups.changed")
          this.scheduleCommandSync();
      }
      if (event.method === "approval.requested") void this.approvals.requested(event.payload);
      else if (event.method === "approval.resolved") void this.approvals.resolved(event.payload);
      else if (event.method === "teams.dispatch.changed") this.delivery.replay();
      else {
        this.delivery.handle(event);
        this.questions.handle(event);
        this.notices.handle(event);
      }
    });
    this.d.repos.conversations.pruneMessages();
    for (const account of this.d.repos.accounts.list())
      if (account.enabled) void this.open(account);
  }
  async stop() {
    this.off?.();
    clearTimeout(this.commandSyncTimer);
    this.lifetime.abort();
    await Promise.allSettled(this.accountChanges.values());
    await Promise.allSettled([...this.live.keys()].map((id) => this.close(id)));
    this.outbound.dispose();
    this.delivery.dispose();
    this.approvals.dispose();
    this.notices.dispose();
    this.onboarding.dispose();
    this.picker.dispose();
    this.questions.dispose();
    this.inbound.dispose();
  }

  view(account: ChannelAccountRecord): ChannelAccount {
    const live = this.live.get(account.id);
    return {
      id: account.id,
      platform: account.platform,
      label: account.label,
      enabled: account.enabled,
      status: account.enabled ? (live?.status ?? "error") : "off",
      failure: account.enabled ? (live?.failure ?? null) : null,
      connectedAt: live?.connectedAt ?? null,
      createdAt: account.createdAt,
    };
  }
  list() {
    return { accounts: this.d.repos.accounts.list().map((a) => this.view(a)) };
  }

  private rememberPersonName(account: ChannelAccountRecord, sender: { id: string; name: string }) {
    if (this.d.repos.people.updateDisplayName(account.id, sender.id, sender.name))
      this.d.changed(account.platform);
  }

  /** Settings reads stay responsive; only unresolved identities on the visible page are refreshed. */
  refreshPeopleNames(
    rows: readonly { accountId: string; platformUserId: string; displayName: string }[],
  ) {
    const pending = rows.filter((person) => {
      const key = `${person.accountId}:${person.platformUserId}`;
      if (
        knownChannelName(person.platformUserId, person.displayName) ||
        this.refreshingNames.has(key)
      )
        return false;
      if (!this.live.get(person.accountId)?.connection?.resolvePersonName) return false;
      this.refreshingNames.add(key);
      return true;
    });
    const changedPlatforms = new Set<ChannelPlatform>();
    const refresh = async () => {
      for (;;) {
        const person = pending.shift();
        if (!person) return;
        const key = `${person.accountId}:${person.platformUserId}`;
        const live = this.live.get(person.accountId);
        try {
          if (!live?.connection?.resolvePersonName) continue;
          const name = await live.connection.resolvePersonName(
            person.platformUserId,
            live.abort.signal,
          );
          const account = this.d.repos.accounts.get(person.accountId);
          if (
            name &&
            account?.enabled &&
            this.live.get(account.id) === live &&
            !live.abort.signal.aborted
          ) {
            // A message may already have supplied a newer name while this lookup was pending.
            if (
              this.d.repos.people.updateDisplayName(account.id, person.platformUserId, name, true)
            )
              changedPlatforms.add(account.platform);
          }
        } catch {
          // Directory lookup is display-only. The next message or settings read can retry it.
        } finally {
          this.refreshingNames.delete(key);
        }
      }
    };
    void Promise.all(Array.from({ length: Math.min(4, pending.length) }, () => refresh())).then(
      () => {
        // One refresh notification per account page, rather than reload Settings for every name.
        if (!this.lifetime.signal.aborted)
          for (const platform of changedPlatforms) this.d.changed(platform);
      },
    );
  }

  /** Keep the existing connection and credentials live while a replacement is verified. */
  connect(credentials: ChannelCredentials, signal: AbortSignal): Promise<ChannelAccount> {
    return this.changeAccount(credentials.platform, async () => {
      const adapter = this.adapter(credentials.platform);
      const replacement = AbortSignal.any([signal, this.lifetime.signal]);
      const options = this.adapterOptions(
        AbortSignal.any([replacement, AbortSignal.timeout(CONNECT_TIMEOUT_MS)]),
      );
      let identity: Pick<ChannelConnection, "label" | "platformAccountId">;
      try {
        options.signal.throwIfAborted();
        if (adapter.probe) identity = await adapter.probe(credentials, options);
        else {
          const candidate = await adapter.connect(credentials, this.ignoring(), options);
          await candidate.close();
          identity = candidate;
        }
        options.signal.throwIfAborted();
      } catch (error) {
        throw this.rpcFailure(error);
      }
      const account = await this.saveCredentials(credentials, identity, replacement);
      this.d.audit({ kind: "channels.connected", platform: account.platform });
      void this.open(account);
      this.d.changed(account.platform);
      return this.view(account);
    });
  }

  private async saveCredentials(
    credentials: ChannelCredentials,
    identity: Pick<ChannelConnection, "label" | "platformAccountId">,
    signal: AbortSignal,
  ) {
    const repos = this.d.repos.accounts;
    const { platform } = credentials;
    const existing = repos.byPlatform(platform);
    const value = JSON.stringify(credentials);
    if (!existing) {
      signal.throwIfAborted();
      const account = repos.upsert(platform, identity.label, identity.platformAccountId);
      try {
        await this.d.secrets.set(SECRET_SCOPE, account.id, value);
      } catch (error) {
        repos.remove(account.id);
        throw error;
      }
      return account;
    }
    const previous = await this.d.secrets.get(SECRET_SCOPE, existing.id);
    signal.throwIfAborted();
    await this.d.secrets.set(SECRET_SCOPE, existing.id, value);
    await this.close(existing.id);
    try {
      return repos.upsert(platform, identity.label, identity.platformAccountId);
    } catch (error) {
      if (previous === undefined) this.d.secrets.remove(SECRET_SCOPE, existing.id);
      else await this.d.secrets.set(SECRET_SCOPE, existing.id, previous);
      if (existing.enabled) void this.open(existing);
      this.d.changed(platform);
      throw error;
    }
  }

  private changeAccount<T>(platform: ChannelPlatform, change: () => Promise<T>) {
    const next = (this.accountChanges.get(platform) ?? Promise.resolve())
      .catch(() => {
        // Each queued settings action reports its own error.
      })
      .then(() => {
        this.lifetime.signal.throwIfAborted();
        return change();
      });
    this.accountChanges.set(platform, next);
    return next.finally(() => {
      if (this.accountChanges.get(platform) === next) this.accountChanges.delete(platform);
    });
  }

  async setEnabled(id: string, enabled: boolean) {
    return this.changeAccount(this.require(id).platform, async () => {
      const account = this.require(id);
      this.d.repos.accounts.setEnabled(id, enabled);
      if (enabled) void this.open({ ...account, enabled });
      else await this.close(id);
      this.d.audit({
        kind: enabled ? "channels.enabled" : "channels.disabled",
        platform: account.platform,
      });
      this.d.changed(account.platform);
      return this.view({ ...account, enabled });
    });
  }
  async remove(id: string) {
    return this.changeAccount(this.require(id).platform, async () => {
      const account = this.require(id);
      await this.close(id);
      this.d.secrets.remove(SECRET_SCOPE, id);
      this.d.repos.accounts.remove(id);
      this.d.audit({ kind: "channels.removed", platform: account.platform });
      this.d.changed(account.platform);
      return null;
    });
  }
  /** The owner confirmed (or declined) someone's pairing code on the computer or in IM DM. */
  async resolvePairing(id: string, approve: boolean) {
    const request = this.d.repos.people.pairing(id);
    if (!request) throw new RpcError(RpcErrorCodes.invalidParams, "channel_pairing_gone");
    const person = this.d.repos.people.resolvePairing(id, approve);
    const account = this.require(request.accountId);
    const requester = knownChannelName(request.platformUserId, request.displayName);
    this.d.audit({
      kind: approve ? "channels.person.added" : "channels.person.declined",
      platform: account.platform,
      detail: {
        ...(person ? { role: person.role, personId: person.id } : {}),
        ...(requester ? { label: requester } : {}),
      },
    });
    if (person) {
      // Ensure the paired person's DM exists immediately so approval/notification targets see it.
      this.d.repos.conversations.ensure({
        accountId: account.id,
        platformChatId: request.platformChatId,
        kind: "dm",
        title: request.displayName,
        personId: person.id,
      });
      const conn = this.live.get(account.id)?.connection;
      if (conn)
        await this.outbound
          .enqueue(`${account.id}:${request.platformChatId}`, this.lifetime.signal, () =>
            conn.send(
              request.platformChatId,
              { markdown: channelHello(account.platform, this.d.chat.language()) },
              this.lifetime.signal,
            ),
          )
          .catch(() => {
            // They see Pi answer their next message anyway.
          });
    }
    this.d.changed(account.platform);
    return null;
  }

  private async suggest(accountId: string, query: SuggestionQuery) {
    const person = this.d.repos.people.find(accountId, query.sender.id);
    if (!person) return [];
    return this.directory.suggest(person, query.query, this.lifetime.signal);
  }

  private adapter(platform: ChannelPlatform) {
    const adapter = this.registry.get(platform);
    if (!adapter) throw new RpcError(RpcErrorCodes.invalidParams, "channel_unsupported");
    return adapter;
  }
  private require(id: string) {
    const account = this.d.repos.accounts.get(id);
    if (!account) throw new RpcError(RpcErrorCodes.invalidParams, "channel_unknown");
    return account;
  }
  private rpcFailure(error: unknown) {
    const failure = error instanceof ChannelError ? error.failure : "internal";
    if (failure === "internal") this.d.log.warn({ module: "channels", code: "connect_failed" });
    return new RpcError(RpcErrorCodes.invalidParams, `channel_${failure}`);
  }
  private ignoring() {
    return { message() {}, action() {}, status() {}, cursor() {} };
  }

  private adapterOptions(
    signal: AbortSignal,
    account?: ChannelAccountRecord,
  ): ChannelAdapterOptions {
    return {
      fetch: this.d.fetch,
      signal,
      cursor: account?.cursor ?? null,
      platformAccountId: account?.platformAccountId ?? null,
      ...(this.d.apiBaseUrl ? { apiBaseUrl: this.d.apiBaseUrl } : {}),
    };
  }

  private async open(account: ChannelAccountRecord) {
    if (this.lifetime.signal.aborted) return;
    const previous = this.live.get(account.id);
    if (previous?.connection || previous?.status === "connecting") return;
    const live: Live = previous ?? {
      status: "connecting",
      failure: null,
      connectedAt: null,
      abort: new AbortController(),
      backoff: 1000,
    };
    clearTimeout(live.retry);
    live.retry = undefined;
    live.status = "connecting";
    this.live.set(account.id, live);
    const active = () =>
      !live.abort.signal.aborted &&
      !this.lifetime.signal.aborted &&
      this.live.get(account.id) === live;
    const fail = (failure: ChannelFailure) => {
      if (!active()) return;
      live.status = "error";
      live.failure = failure;
      this.d.changed(account.platform);
    };
    let credentials: ChannelCredentials;
    try {
      const saved = await this.d.secrets.get(SECRET_SCOPE, account.id);
      if (!active()) return;
      if (!saved) return fail("credentials_invalid");
      credentials = ChannelCredentialsSchema.parse(JSON.parse(saved));
    } catch {
      return fail("secrets_unavailable");
    }
    const enqueueChat = (chatId: string, run: () => void | Promise<void>) => {
      if (!active()) return;
      // One chat at a time, in arrival order: two quick messages reach the Bot in order.
      const key = `${account.id}:${chatId}`;
      const next = (this.chats.get(key) ?? Promise.resolve())
        .catch(() => {
          // A failed update does not block later deliveries in the same chat.
        })
        .then(() => {
          if (!active()) return;
          return run();
        })
        .catch((error) => {
          this.d.log.warn({ module: "channels.inbound", code: "internal" });
          throw error;
        });
      this.chats.set(key, next);
      const settled = () => {
        if (this.chats.get(key) === next) this.chats.delete(key);
      };
      void next.then(settled, settled);
      return next;
    };
    const handleMessage = (m: InboundMessage) =>
      enqueueChat(m.chatId, async () => {
        const current = this.d.repos.accounts.get(account.id);
        if (!current?.enabled) return;
        if (!m.sender.isBot) this.rememberPersonName(current, m.sender);
        await this.inbound.handle(current, m);
      });
    let connection: ChannelConnection | undefined;
    try {
      connection = await this.adapter(account.platform).connect(
        credentials,
        {
          message: handleMessage,
          action: (press) =>
            enqueueChat(press.chatId, async () => {
              if (!active()) return;
              const current = this.d.repos.accounts.get(account.id);
              if (!current?.enabled) return;
              this.rememberPersonName(current, press.sender);
              if (await this.approvals.press(account.id, press)) return;
              if (await this.onboarding.press(account.id, press)) return;
              if (await this.picker.press(account.id, press)) return;
              if (await this.questions.press(account.id, press)) return;
              const command = /^im:\/([^\s/\p{Cc}\p{Cf}]{1,200})$/u.exec(press.data)?.[1];
              if (command) {
                await press.ack();
                // A card click is a new addressed message, not a reply to a previous Bot.
                // The normal admission path rechecks the sender, current group and target.
                await this.inbound.handle(current, {
                  chatId: press.chatId,
                  chatKind: press.chatKind,
                  chatTitle:
                    this.d.repos.conversations.find(account.id, press.chatId)?.title ??
                    press.sender.name,
                  topic: press.topic ?? "",
                  messageId: `action:${press.eventId ?? randomUUID()}`,
                  sender: { ...press.sender, isBot: false },
                  text: `/${command}`,
                  command: { name: command.toLowerCase(), args: "" },
                  addressed: true,
                  rawMeta: { actionMessageId: press.messageId },
                });
                return;
              }
              await press.ack();
            }),
          suggest: (query) => this.suggest(account.id, query),
          language: () => this.d.chat.language(),
          privateChatId: (senderId) => {
            const person = this.d.repos.people.find(account.id, senderId);
            return person
              ? this.d.repos.conversations.dmForPerson(account.id, person.id)?.platformChatId
              : undefined;
          },
          status: (state) => {
            if (!active()) return;
            live.status = state.connected ? "connected" : "error";
            live.failure = state.connected ? null : state.failure;
            if (state.connected) live.connectedAt ??= new Date().toISOString();
            this.d.changed(account.platform);
          },
          cursor: (cursor) => {
            if (active()) this.d.repos.accounts.setCursor(account.id, cursor);
          },
        },
        this.adapterOptions(live.abort.signal, account),
      );
      if (!active()) {
        await connection.close();
        return;
      }
      if (
        connection.label !== account.label ||
        (connection.platformAccountId && connection.platformAccountId !== account.platformAccountId)
      )
        this.d.repos.accounts.bindIdentity(
          account.id,
          connection.label,
          connection.platformAccountId,
        );
      live.connection = connection;
      live.status = "connected";
      live.failure = null;
      live.connectedAt = new Date().toISOString();
      live.backoff = 1000;
      connection.start?.();
      this.d.changed(account.platform);
      // Approvals that expired while Pi Bot was closed must not leave live buttons behind.
      void this.approvals.sweep(account.id);
      const liveConnection = connection;
      void liveConnection
        .setCommands?.(menuCommands([], this.d.chat.language()), live.abort.signal)
        .catch(() => {
          // The / menu is a convenience; mentions and names still work without it.
        });
    } catch (error) {
      if (!active()) return;
      await connection?.close().catch(() => {
        // The failed transport may already have released its resources.
      });
      if (!active()) return;
      live.connection = undefined;
      const failure = error instanceof ChannelError ? error.failure : "internal";
      fail(failure);
      // Wrong credentials stay wrong until the person reconnects in Settings.
      if (failure === "credentials_invalid" || failure === "taken_by_other_computer") return;
      live.retry = setTimeout(() => {
        live.retry = undefined;
        if (!active()) return;
        // The persisted cursor may have moved since this connection started.
        const current = this.d.repos.accounts.get(account.id);
        if (current?.enabled) void this.open(current);
      }, live.backoff);
      live.backoff = Math.min(live.backoff * 2, MAX_BACKOFF_MS);
    }
  }
  private async close(id: string) {
    const live = this.live.get(id);
    if (!live) return;
    this.live.delete(id);
    clearTimeout(live.retry);
    live.abort.abort();
    await live.connection?.close().catch(() => {
      // Already closed by the abort; nothing left to release.
    });
  }
}
