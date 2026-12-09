import type { TranslationKey } from "@pibot/i18n";
import type { AuditEntry } from "@pibot/protocol";
import type { AuditT } from "./facts.ts";
import { safeAuditText } from "./text.ts";

type Tone = "ok" | "warn" | "danger" | "muted";
const platforms = ["telegram", "feishu", "dingtalk", "wecom", "slack", "discord"] as const;
type Platform = (typeof platforms)[number];

export function isChannelAudit(entry: Pick<AuditEntry, "kind">): boolean {
  return entry.kind === "channel.request" || entry.kind === "channel.changed";
}

/**
 * Messaging-app records store the event in `target` ("channels.sent" or
 * "channels.person.updated:<person id>") and "<platform>_<what>" in `reasonCode`; the page reads
 * both back into words and never echoes either.
 */
function channelFacts(entry: AuditEntry) {
  const subkind = (entry.detail.target ?? "").split(":")[0] ?? "";
  const code = entry.detail.reasonCode ?? "";
  const cut = code.indexOf("_");
  const head = cut < 0 ? code : code.slice(0, cut);
  const platform = platforms.find((value) => value === head);
  return { subkind, platform, action: platform && cut >= 0 ? code.slice(cut + 1) : "" };
}

export function channelPlatformName(platform: Platform | undefined, t: AuditT): string {
  return platform ? t(`channels.platform.${platform}`) : t("audit.channel.platform");
}

const conversationKeys: Record<string, TranslationKey> = {
  active: "audit.channel.conversation.active",
  blocked: "audit.channel.conversation.blocked",
  pending: "audit.channel.conversation.pending",
};
const namedConversationKeys: Record<string, TranslationKey> = {
  active: "audit.channel.conversation.activeNamed",
  blocked: "audit.channel.conversation.blockedNamed",
  pending: "audit.channel.conversation.pendingNamed",
};

/**
 * The plain name stored with the record: on an approval the person who answered (the row's
 * actor), otherwise the other party, sender, contact, conversation or routine. Older records
 * have none and keep the generic sentence.
 */
function channelLabel(entry: AuditEntry): string {
  return safeAuditText(entry.detail.originLabel, 200);
}

export function channelAuditSummary(entry: AuditEntry, t: AuditT): string {
  const { subkind, platform, action } = channelFacts(entry);
  const vars = { platform: channelPlatformName(platform, t) };
  const name = channelLabel(entry);
  const named = { ...vars, name };
  switch (subkind) {
    case "channels.connected":
      return t("audit.channel.connected", vars);
    case "channels.removed":
      return t("audit.channel.removed", vars);
    case "channels.enabled":
      return t("audit.channel.enabled", vars);
    case "channels.disabled":
      return t("audit.channel.disabled", vars);
    // Only that a reply went out and to whom: the record never holds the message.
    case "channels.sent":
      return name ? t("audit.channel.sentNamed", named) : t("audit.channel.sent", vars);
    // Who answered is the row's actor (the account owner's name), so the title leaves it out.
    case "channels.approval":
      return t("audit.channel.approval", vars);
    case "channels.inbound_attachments": {
      const count = entry.detail.fileCount ?? 0;
      return name
        ? t("audit.channel.inboundNamed", { ...named, count })
        : t("audit.channel.inbound", { ...vars, count });
    }
    case "channels.routine_delivered": {
      const failed = action === "failed" || action === "timeout";
      if (name)
        return t(failed ? "audit.channel.routineFailedNamed" : "audit.channel.routineNamed", named);
      return t(failed ? "audit.channel.routineFailed" : "audit.channel.routine", vars);
    }
    case "channels.conversation.updated":
      return name
        ? t(namedConversationKeys[action] ?? "audit.channel.conversation.otherNamed", named)
        : t(conversationKeys[action] ?? "audit.channel.conversation.other", vars);
    case "channels.person.added":
      if (action === "owner") return t("audit.channel.person.owner", vars);
      return name
        ? t("audit.channel.person.addedNamed", named)
        : t("audit.channel.person.added", vars);
    case "channels.person.declined":
      return name
        ? t("audit.channel.person.declinedNamed", named)
        : t("audit.channel.person.declined", vars);
    case "channels.person.updated": {
      const scope =
        action === "all"
          ? t("audit.channel.scope.all")
          : t("audit.channel.scope.count", { count: Number(action) || 0 });
      return name
        ? t("audit.channel.person.updatedNamed", { ...named, scope })
        : t("audit.channel.person.updated", { ...vars, scope });
    }
    case "channels.person.removed":
      return name
        ? t("audit.channel.person.removedNamed", named)
        : t("audit.channel.person.removed", vars);
    default:
      return t("audit.channel.other", vars);
  }
}

/** What the stored name is, for the detail line. */
const labelKeys: Record<string, TranslationKey> = {
  "channels.approval": "audit.detail.operator",
  "channels.sent": "audit.channel.conversation",
  "channels.conversation.updated": "audit.channel.conversation",
  "channels.inbound_attachments": "audit.channel.sender",
  "channels.routine_delivered": "audit.channel.routineName",
  "channels.person.added": "audit.channel.contact",
  "channels.person.declined": "audit.channel.contact",
  "channels.person.updated": "audit.channel.contact",
  "channels.person.removed": "audit.channel.contact",
};

const decisions: Record<string, { key: TranslationKey; tone: Tone }> = {
  once: { key: "audit.channel.decision.once", tone: "ok" },
  round: { key: "audit.channel.decision.round", tone: "ok" },
  always: { key: "audit.channel.decision.always", tone: "warn" },
  deny: { key: "audit.channel.decision.deny", tone: "danger" },
};

export function channelAuditResult(entry: AuditEntry, t: AuditT): { text: string; tone: Tone } {
  const { subkind, action } = channelFacts(entry);
  if (subkind === "channels.approval") {
    const decision = decisions[action];
    if (decision) return { text: t(decision.key), tone: decision.tone };
  }
  if (subkind === "channels.sent" || subkind === "channels.routine_delivered")
    return { text: t("audit.result.sent"), tone: "muted" };
  if (subkind === "channels.person.declined")
    return { text: t("activity.deniedUnknown"), tone: "muted" };
  return { text: "", tone: "muted" };
}

/** Detail lines: which app, and sizes only (never content or the stored ids). */
export function channelAuditFacts(entry: AuditEntry, t: AuditT) {
  const { platform } = channelFacts(entry);
  const facts: { label: string; value: string }[] = [
    { label: t("audit.channel.platform"), value: channelPlatformName(platform, t) },
  ];
  const { subkind } = channelFacts(entry);
  const name = channelLabel(entry);
  const labelKey = labelKeys[subkind];
  if (name && labelKey) facts.push({ label: t(labelKey), value: name });
  if (subkind === "channels.conversation.updated" && entry.detail.entryCount !== undefined)
    facts.push({
      label: t("audit.channel.directors"),
      value: entry.detail.entryCount
        ? t("audit.channel.directors.some", { count: entry.detail.entryCount })
        : t("audit.channel.directors.none"),
    });
  if (entry.detail.contentLength !== undefined && entry.detail.fileCount === undefined)
    facts.push({
      label: t("audit.channel.length"),
      value: t("audit.channel.chars", { count: entry.detail.contentLength }),
    });
  if (entry.detail.fileCount !== undefined)
    facts.push({ label: t("audit.channel.files"), value: String(entry.detail.fileCount) });
  return facts;
}
