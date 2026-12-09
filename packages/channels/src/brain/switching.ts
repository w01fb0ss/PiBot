import type { ChannelTarget } from "@pibot/channels-contract";
import type { ChannelConversationRecord, ChannelPersonRecord } from "../store/index.ts";
import type { ChannelConnection, InboundMessage } from "./adapters/types.ts";
import { listBotCommands } from "./commands.ts";
import type { ChannelKernelPort, ChannelLog, ChannelRepos } from "./context.ts";
import type { ChannelDirectory } from "./directory.ts";
import { needsCommands, prepareMessage, route, sameTarget } from "./router.ts";
import { menuCommands } from "./switch-card.ts";

/** Pi is always reachable by a paired contact. Every other target needs the existing grant. */
export function allowedTarget(
  person: ChannelPersonRecord,
  target: ChannelTarget,
  pi: ChannelTarget,
) {
  return (
    person.allowed === null ||
    sameTarget(target, pi) ||
    person.allowed.some((a) => sameTarget(a, target))
  );
}

export function defaultTarget(conversation: ChannelConversationRecord, pi: ChannelTarget) {
  return conversation.kind === "group" ? (conversation.target ?? pi) : pi;
}

export async function commandsFor(
  repos: ChannelRepos,
  kernel: ChannelKernelPort,
  conversation: ChannelConversationRecord,
  person: ChannelPersonRecord,
  topic: string,
  target: ChannelTarget,
  signal: AbortSignal,
) {
  const session =
    person.role === "authorized"
      ? repos.replyRoutes.guestConversation(
          { channelConversationId: conversation.id, personId: person.id, topic },
          target,
        )
      : conversation.kind === "dm" && !topic
        ? undefined
        : repos.conversations.thread(conversation.id, topic, target);
  return listBotCommands(kernel, target, signal, session);
}

/** Gather only the permitted current target's commands; unknown slash names must not fall through
 * to a Bot alias when reading its commands failed. */
export async function decideInboundRoute(
  repos: ChannelRepos,
  kernel: ChannelKernelPort,
  directory: ChannelDirectory,
  person: ChannelPersonRecord,
  conversation: ChannelConversationRecord,
  message: InboundMessage,
  signal: AbortSignal,
) {
  const dir = await directory.forPerson(person, signal);
  const known = person.allowed === null ? dir : await directory.all(signal);
  const quoted = message.replyTo
    ? (repos.conversations.message(conversation.id, message.replyTo)?.target ?? null)
    : null;
  const topic =
    person.role === "authorized"
      ? repos.replyRoutes.guestTarget({
          channelConversationId: conversation.id,
          personId: person.id,
          topic: message.topic,
        })
      : repos.conversations.topicTarget(conversation.id, message.topic);
  const fallback =
    repos.conversations.selectedTarget(conversation.id, person.id) ??
    defaultTarget(conversation, dir.pi.target);
  const current = topic ?? fallback;
  const available = (target: ChannelTarget) =>
    [known.pi, ...known.entries].some((entry) => sameTarget(entry.target, target));
  const currentAvailable = available(current);
  const fallbackAvailable = available(fallback);
  const prepared = prepareMessage(message, known);
  const commands = needsCommands(prepared.command, quoted)
    ? currentAvailable && allowedTarget(person, current, dir.pi.target)
      ? await commandsFor(repos, kernel, conversation, person, message.topic, current, signal)
      : []
    : [];
  let decided = route({
    text: message.text,
    ...(message.command ? { command: message.command } : {}),
    quoted,
    topic,
    fallback,
    chatKind: conversation.kind,
    directory: dir,
    knownDirectory: known,
    commands,
  });
  if (
    (decided.kind === "target" && !available(decided.target)) ||
    ((decided.kind === "unknown_command" || (decided.kind === "help" && !decided.start)) &&
      !currentAvailable)
  )
    decided = { kind: "unavailable" };
  return {
    directory: dir,
    current,
    fallback,
    commands,
    decided,
    fallbackAvailable,
    command: prepared.command,
  };
}

interface MenuState {
  target: ChannelTarget;
  permitted: boolean;
  language: "zh" | "en";
  refreshedAt: number;
}

/** Menus belong to a conversation/member, not to an account's globally advertised command list.
 * Refresh once on contact, on switch, and periodically to pick up live agent/skill changes.
 */
export class ScopedCommandMenus {
  private readonly byConnection = new WeakMap<ChannelConnection, Map<string, MenuState>>();

  constructor(
    private readonly repos: ChannelRepos,
    private readonly kernel: ChannelKernelPort,
    private readonly log: ChannelLog,
  ) {}

  async sync(input: {
    connection: ChannelConnection;
    conversation: ChannelConversationRecord;
    person: ChannelPersonRecord;
    message: InboundMessage;
    target: ChannelTarget;
    pi: ChannelTarget;
    language: "zh" | "en";
    signal: AbortSignal;
    commands?: Awaited<ReturnType<typeof commandsFor>>;
    force?: boolean;
  }) {
    const { connection, conversation, person, message, target, pi, language, signal } = input;
    if (!connection.setCommands) return;
    // Discord application commands cannot be scoped to a conversation; its adapter keeps the
    // public reserved commands instead. Telegram supports per-member scopes.
    if (connection.platform !== "telegram") return;
    let cache = this.byConnection.get(connection);
    if (!cache) {
      cache = new Map();
      this.byConnection.set(connection, cache);
    }
    const key = JSON.stringify([message.chatId, message.sender.id]);
    const mayUseMenu = (candidate: ChannelPersonRecord | undefined) => {
      const chat = this.repos.conversations.get(conversation.id);
      return (
        !!candidate &&
        chat?.status === "active" &&
        (chat.kind === "dm" ||
          candidate.role === "owner" ||
          chat.directors.includes(candidate.id)) &&
        allowedTarget(candidate, target, pi)
      );
    };
    const freshPerson = this.repos.people.get(person.id);
    const permitted = mayUseMenu(freshPerson);
    const previous = cache.get(key);
    if (
      !input.force &&
      previous?.permitted === permitted &&
      previous.language === language &&
      sameTarget(previous.target, target) &&
      Date.now() - previous.refreshedAt < 60_000
    )
      return;
    try {
      const commands =
        permitted && freshPerson
          ? (input.commands ??
            (await commandsFor(
              this.repos,
              this.kernel,
              conversation,
              freshPerson,
              "",
              target,
              signal,
            )))
          : [];
      const latest = this.repos.people.get(person.id);
      await connection.setCommands(
        menuCommands(mayUseMenu(latest) ? commands : [], language),
        signal,
        { chatId: message.chatId, chatKind: message.chatKind, senderId: message.sender.id },
      );
      if (cache.size >= 500 && !cache.has(key)) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
      cache.set(key, { target, permitted, language, refreshedAt: Date.now() });
    } catch {
      this.log.warn({ module: "channels.inbound", code: "command_menu_unavailable" });
    }
  }
}
