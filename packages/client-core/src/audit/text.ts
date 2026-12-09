/**
 * Record text made safe to show on one line. Its own module so the per-area presenters can use
 * it without importing facts.ts, which imports them.
 */
export function safeAuditText(value: string | undefined, limit = 200): string {
  const text = (value ?? "")
    // Only characters a URL can hold: text written right after a link without a space (common
    // in Chinese) would otherwise become part of the host and show as punycode.
    .replace(/https?:\/\/[\w\-.~:/?#[\]@!$&'()*+,;=%]+/giu, (site) => {
      try {
        return new URL(site).hostname;
      } catch {
        return "";
      }
    })
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  return text.length <= limit
    ? text
    : `${text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/u, "")}…`;
}
