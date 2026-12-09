import type { ChannelAccount, ChannelPairing, ChannelPerson } from "@pibot/channels-contract";
import type { createTranslator } from "@pibot/i18n";

type Translator = ReturnType<typeof createTranslator>;
type NameRecord = Pick<ChannelPerson | ChannelPairing, "displayName" | "nameUnresolved">;

export function channelPersonName(t: Translator, record: NameRecord, account?: ChannelAccount) {
  if (!record.nameUnresolved) return record.displayName;

  const suffix = record.displayName.slice(-5);
  switch (account?.platform) {
    case "feishu":
      return t("channels.people.unknownFeishu", { suffix });
    case "slack":
      return t("channels.people.unknownSlack", { suffix });
    case "wecom":
      return t("channels.people.unknownWecom", { id: record.displayName });
    default:
      return record.displayName;
  }
}

export function channelPersonNameHint(t: Translator, record: NameRecord, account?: ChannelAccount) {
  if (!record.nameUnresolved) return undefined;
  if (account?.platform === "feishu") return t("channels.people.nameHintFeishu");
  if (account?.platform === "slack") return t("channels.people.nameHintSlack");
  return undefined;
}

export function channelPlatformApp(t: Translator, account?: ChannelAccount) {
  if (!account) return "";
  const platform = t(`channels.platform.${account.platform}`);
  // These two adapters only receive their configured account identifier at connection.
  if (account.platform === "dingtalk" || account.platform === "wecom") return platform;
  const app = account.label?.trim();
  return app ? t("channels.people.platformApp", { platform, app }) : platform;
}
