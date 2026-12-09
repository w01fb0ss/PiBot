import type { ChannelPlatform } from "@pibot/channels-contract";
import { channelsEn, channelsZh } from "@pibot/channels-contract/i18n";
import type { OutboundButton, OutboundMessage } from "./adapters/types.ts";

type Language = "zh" | "en";
type Command = { name: string; description: string };
const t = (language: Language) => (language === "zh" ? channelsZh : channelsEn);
const RESERVED = new Set(["start", "help", "pi", "switch"]);

function ownCommands(commands: readonly Command[]): Command[] {
  return commands.filter((c) => !RESERVED.has(c.name.toLowerCase()));
}

/** A chat message, not a manual: agents such as Codex bring a hundred skills with paragraph-long descriptions. */
const HELP_LIMIT = 15;
const DESCRIPTION_LIMIT = 60;

function shortDescription(description: string): string {
  const first = description.split(/(?<=[.。!！?？])\s/u)[0]?.trim() ?? "";
  return first.length > DESCRIPTION_LIMIT ? `${first.slice(0, DESCRIPTION_LIMIT - 1)}…` : first;
}

function commandLines(
  commands: readonly Command[],
  language: Language,
  limit = HELP_LIMIT,
): string[] {
  const copy = t(language);
  if (!commands.length) return [copy["channels.im.help.empty"]];
  // The agent's own commands before its skills ("$name"), which are the long tail.
  const ordered = [...commands].sort(
    (a, b) => Number(a.name.startsWith("$")) - Number(b.name.startsWith("$")),
  );
  const shown = ordered.slice(0, limit);
  const rest = ordered.length - shown.length;
  return [
    copy["channels.im.help.list"],
    ...shown.map((c) => {
      const description = shortDescription(c.description);
      return `/${c.name}${description ? ` — ${description}` : ""}`;
    }),
    ...(rest > 0 ? [copy["channels.im.help.rest"].replace("{count}", String(rest))] : []),
  ];
}

export function channelHello(platform: ChannelPlatform, language: Language): string {
  const copy = t(language);
  switch (platform) {
    case "telegram":
    case "discord":
      return `${copy["channels.im.hello"]} ${copy["channels.im.hello.slashMenu"]}`;
    case "feishu":
      return `${copy["channels.im.hello.text"]} ${copy["channels.im.hello.feishuMenu"]}`;
    case "dingtalk":
    case "wecom":
      return copy["channels.im.hello.text"];
    case "slack":
      return `${copy["channels.im.hello.text"]}\n\n${copy["channels.im.slackHint"]}`;
  }
}

export function channelPickerHeading(language: Language): string {
  return t(language)["channels.im.switch.heading"];
}

export function channelHelp(
  platform: ChannelPlatform,
  language: Language,
  commands: readonly Command[],
): string {
  const copy = t(language);
  return [
    copy["channels.im.help.switch"],
    copy["channels.im.help.once"],
    copy["channels.im.help.pi"],
    "",
    ...commandLines(ownCommands(commands), language),
    ...(platform === "slack" ? ["", copy["channels.im.slackHint"]] : []),
  ].join("\n");
}

export function channelUnknownCommand(
  name: string,
  commands: readonly Command[],
  language: Language,
): string {
  const copy = t(language);
  return [
    copy["channels.im.command.unknown"].replace("{name}", name),
    ...commandLines(ownCommands(commands), language, 10),
    copy["channels.im.help.more"],
  ].join("\n");
}

export function menuCommands(commands: readonly Command[], language: Language): Command[] {
  const copy = t(language);
  return [
    { name: "switch", description: copy["channels.im.switch.menu"] },
    { name: "pi", description: copy["channels.im.switch.pi"] },
    { name: "help", description: copy["channels.im.switch.help"] },
    ...ownCommands(commands),
  ];
}

export function switchCard(
  name: string,
  commands: readonly Command[],
  language: Language,
): OutboundMessage {
  const copy = t(language);
  const available = ownCommands(commands)
    // Telegram caps callback data at 64 bytes; leave margin for the action prefix.
    .filter((c) => Buffer.byteLength(`im:/${c.name}`) <= 60)
    .slice(0, 6);
  const buttons: OutboundButton[][] = [];
  for (let i = 0; i < available.length; i += 2) {
    buttons.push(
      available.slice(i, i + 2).map((c) => ({
        label: (c.description && (language === "en" || /\p{Script=Han}/u.test(c.description))
          ? c.description
          : `/${c.name}`
        ).slice(0, 48),
        data: `im:/${c.name}`,
      })),
    );
  }
  buttons.push([
    { label: copy["channels.im.switch.again"], data: "im:/switch" },
    { label: copy["channels.im.switch.pi"], data: "im:/pi" },
  ]);
  return {
    markdown: copy["channels.im.switch.body"].replace("{name}", name),
    card: {
      kind: "picker",
      title: copy["channels.im.switch.title"].replace("{name}", name),
      status: "info",
    },
    buttons,
  };
}

/** Platforms without native card headers display the switch title as the first text line. */
export function plainCardMarkdown(message: OutboundMessage): string {
  return message.card?.kind === "picker" && message.card.status === "info" && message.card.title
    ? `**${message.card.title}**

${message.markdown}`
    : message.markdown;
}
