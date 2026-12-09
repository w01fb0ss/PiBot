import type { OutboundButton, OutboundMessage } from "./types.ts";

export interface FeishuCardBuildOptions {
  streaming?: boolean;
  includeWhoButton?: boolean;
  whoLabel?: string;
}

function senderName(message: OutboundMessage): string | undefined {
  const name = message.sender?.name ?? message.label;
  return name?.trim() ? name.trim() : undefined;
}

function headerTemplate(message: OutboundMessage): string {
  const kind = message.card?.kind;
  const status = message.card?.status;
  if (kind === "approval") {
    if (status === "resolved") return "grey";
    if (status === "info") return "yellow";
    return "orange";
  }
  if (kind === "notice") return "turquoise";
  if (kind === "picker") return "indigo";
  return "blue";
}

function buttonType(button: OutboundButton): "primary" | "danger" | "default" {
  if (button.data.endsWith(":d")) return "danger";
  if (button.data.endsWith(":o")) return "primary";
  return "default";
}

/**
 * Builds a Feishu interactive card payload for replies, approvals, notices, and pickers.
 * Keeps Bot identity in the card header and maps Pi Bot action buttons to card callbacks.
 */
export function buildFeishuCard(
  message: OutboundMessage,
  options: FeishuCardBuildOptions = {},
): Record<string, unknown> {
  const name = senderName(message);
  const kind = message.card?.kind ?? "reply";
  const title =
    kind === "approval"
      ? (message.card?.title ?? name ?? "审批确认")
      : (name ?? message.card?.title);

  const elements: Record<string, unknown>[] = [
    {
      tag: "markdown",
      content: options.streaming ? `${message.markdown}\n\n*…*` : message.markdown,
    },
  ];

  if (message.buttons?.length) {
    for (const row of message.buttons) {
      if (!row.length) continue;
      elements.push({
        tag: "action",
        actions: row.map((btn) => ({
          tag: "button",
          text: { tag: "plain_text", content: btn.label },
          type: buttonType(btn),
          value: {
            pibot_action: btn.data,
            pibot_card_kind: kind,
          },
        })),
      });
    }
  } else if (options.includeWhoButton && !options.streaming && kind === "reply") {
    elements.push({ tag: "hr" });
    elements.push({
      tag: "action",
      actions: [
        {
          tag: "button",
          text: { tag: "plain_text", content: options.whoLabel ?? "找谁" },
          type: "default",
          value: { pibot_who: "open" },
        },
      ],
    });
  }

  return {
    config: { wide_screen_mode: true, update_multi: true },
    ...(title
      ? {
          header: {
            template: headerTemplate(message),
            title: { tag: "plain_text", content: title.slice(0, 100) },
          },
        }
      : {}),
    elements,
  };
}
