export {
  DINGTALK_CAPABILITIES,
  type DingTalkAdapterConfig,
  dingtalkAdapter,
} from "./adapters/dingtalk.ts";
export {
  DISCORD_CAPABILITIES,
  type DiscordAdapterConfig,
  discordAdapter,
} from "./adapters/discord.ts";
export {
  FEISHU_CAPABILITIES,
  type FeishuAdapterConfig,
  feishuAdapter,
} from "./adapters/feishu.ts";
export {
  markdownToPlain,
  markdownToTelegramHtml,
  splitText,
} from "./adapters/markdown.ts";
export {
  ChannelAdapterRegistry,
  createAdapterRegistry,
  defaultAdapters,
} from "./adapters/registry.ts";
export {
  SLACK_CAPABILITIES,
  type SlackAdapterConfig,
  slackAdapter,
} from "./adapters/slack.ts";
export {
  TELEGRAM_CAPABILITIES,
  type TelegramAdapterConfig,
  telegramAdapter,
} from "./adapters/telegram.ts";
export {
  type ActionPress,
  type ChannelAdapter,
  type ChannelAdapterCapabilities,
  type ChannelAdapterOptions,
  type ChannelConnection,
  ChannelError,
  type ChannelHandlers,
  type InboundMessage,
  type OutboundButton,
  type OutboundCardMeta,
  type OutboundMessage,
  type OutboundSender,
  type SuggestionItem,
  type SuggestionQuery,
} from "./adapters/types.ts";
export {
  WECOM_CAPABILITIES,
  type WeComAdapterConfig,
  wecomAdapter,
} from "./adapters/wecom.ts";
export { type ChannelsOptions, channelsCapability } from "./capability.ts";
export type {
  ChannelChatPort,
  ChannelDisplay,
  ChannelKernelEvent,
  ChannelKernelPort,
  ChannelLog,
  ChannelRepos,
} from "./context.ts";
export { OutboundQueue } from "./outbound.ts";
export { type Directory, type DirectoryEntry, type Route, route, sameTarget } from "./router.ts";
export { type ChannelSecrets, type ChannelServiceDeps, ChannelsService } from "./service.ts";
