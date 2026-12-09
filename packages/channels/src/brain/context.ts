import type { DatabaseSync } from "node:sqlite";
import type { ChannelPlatform } from "@pibot/channels-contract";
import type { AttachmentInput } from "@pibot/protocol-base";
import {
  ChannelAccountsRepo,
  ChannelConversationsRepo,
  ChannelPeopleRepo,
  ChannelReplyRoutesRepo,
  ChannelSettingsRepo,
  type GuestScope,
} from "../store/index.ts";

export interface ChannelKernelEvent {
  method: string;
  payload: unknown;
}
/**
 * The kernel through the same RPC wrapper the desktop uses (validation, redacted logs, audit),
 * after outbound redaction. Supplied by the app assembly; requests are tagged as a messaging app.
 */
export interface ChannelKernelPort {
  dispatch(
    method: string,
    params: unknown,
    context: {
      deviceId: string;
      signal: AbortSignal;
      channelPlatform?: ChannelPlatform;
      channelLabel?: string;
    },
  ): Promise<unknown>;
  subscribe(listener: (event: ChannelKernelEvent) => void): () => void;
}

/** What a person typed in a messaging app, as the kernel records it (source badge, Pi's tools). */
export interface ChannelDisplay {
  inputOrigin: "channel";
  /** Display-only name for the run receipt, never an authorization identity. */
  originName?: string;
  channel: {
    platform: ChannelPlatform;
    role: "owner" | "authorized";
    senderName?: string;
    /** The text carries the IM group's unaddressed chatter: the run starts as having seen it. */
    untrustedContext?: true;
  };
}
export interface SendResult {
  runId: string;
  userMessageId: string;
  assistantMessageId: string;
  conversationId?: string;
}
/** Sending goes through the same admission as a person's message (queue, busy checks, audit). */
export interface ChannelChatPort {
  toBot(input: {
    botId: string;
    text: string;
    attachments?: AttachmentInput[];
    topicId?: string;
    newTopic?: boolean;
    guest?: GuestScope;
    display: ChannelDisplay;
  }): Promise<SendResult>;
  toGroup(input: {
    groupId: string;
    text: string;
    attachments?: AttachmentInput[];
    display: ChannelDisplay;
    guest?: GuestScope;
  }): Promise<SendResult>;
  openedConversationId(): string | undefined;
  language(): "zh" | "en";
}

export interface ChannelRepos {
  accounts: ChannelAccountsRepo;
  people: ChannelPeopleRepo;
  replyRoutes: ChannelReplyRoutesRepo;
  conversations: ChannelConversationsRepo;
  settings: ChannelSettingsRepo;
}
export const channelRepos = (db: DatabaseSync): ChannelRepos => ({
  accounts: new ChannelAccountsRepo(db),
  people: new ChannelPeopleRepo(db),
  replyRoutes: new ChannelReplyRoutesRepo(db),
  conversations: new ChannelConversationsRepo(db),
  settings: new ChannelSettingsRepo(db),
});

export interface ChannelLog {
  info(event: Record<string, unknown>): void;
  warn(event: Record<string, unknown>): void;
}
