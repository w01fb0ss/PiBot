import { markdownToPlain } from "./markdown.ts";
import type { OutboundButton, OutboundMessage } from "./types.ts";

/** Maximum UTF-8 bytes allowed in one WeCom `replyStream` chunk is 20,480; keep a safe margin. */
const MAX_STREAM_UTF8_BYTES = 19_500;

function senderName(message: OutboundMessage): string | undefined {
  const name = message.sender?.name ?? message.label;
  return name?.trim() ? name.trim() : undefined;
}

function truncateUtf8(text: string, maxBytes: number): string {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) return text;
  let end = maxBytes;
  // Avoid splitting a multi-byte UTF-8 sequence.
  while (end > 0 && ((buf[end] as number) & 0xc0) === 0x80) end--;
  return `${buf.subarray(0, end).toString("utf8")}…`;
}

/** Formats Markdown for WeCom Smart Bot `replyStream` with a bold Bot identity header. */
export function formatWeComStreamMarkdown(message: OutboundMessage): string {
  const name = senderName(message);
  const full = name ? `**【${name}】**\n${message.markdown}` : message.markdown;
  return truncateUtf8(full, MAX_STREAM_UTF8_BYTES);
}

function buttonStyle(button: OutboundButton): number {
  if (button.data.endsWith(":d")) return 3; // Danger / red
  if (button.data.endsWith(":o")) return 1; // Primary / blue
  return 2; // Neutral / gray
}

/**
 * Builds a WeCom Smart Bot `template_card` (`button_interaction` when interactive buttons are
 * present, `text_notice` for resolved states and status notices) with Bot header metadata.
 */
export function buildWeComTemplateCard(
  message: OutboundMessage,
  taskId: string,
): Record<string, unknown> {
  const name = senderName(message) ?? "Pi";
  const plain = markdownToPlain(message.markdown).trim();
  const lines = plain.split("\n").filter((line) => line.trim().length > 0);
  const title = (message.card?.title ?? lines[0] ?? name).slice(0, 64);
  const bodyLines = message.card?.title ? lines : lines.slice(1);
  const body = (bodyLines.length ? bodyLines.join("\n") : plain).slice(0, 512);
  const buttons = (message.buttons ?? []).flat();
  // A switch card can have six command buttons plus two navigation buttons. Keep both
  // navigation buttons within WeCom's six-button limit.
  const navigation = buttons.filter((b) => b.data === "im:/switch" || b.data === "im:/pi");
  const flatButtons = navigation.length
    ? [
        ...buttons.filter((b) => !navigation.includes(b)).slice(0, 6 - navigation.length),
        ...navigation,
      ]
    : buttons.slice(0, 6);

  if (flatButtons.length > 0) {
    return {
      card_type: "button_interaction",
      source: { desc: name.slice(0, 32), desc_color: 0 },
      main_title: { title, desc: body.slice(0, 128) },
      ...(body.length > 128 ? { sub_title_text: body } : {}),
      task_id: taskId,
      button_list: flatButtons.map((btn) => ({
        text: btn.label.slice(0, 20),
        style: buttonStyle(btn),
        key: btn.data,
      })),
    };
  }

  return {
    card_type: "text_notice",
    source: { desc: name.slice(0, 32), desc_color: 0 },
    main_title: { title, desc: body.slice(0, 128) },
    ...(body.length > 128 ? { sub_title_text: body } : {}),
    task_id: taskId,
  };
}
