import type { SQLOutputValue } from "node:sqlite";
import { type ChannelTarget, ChannelTargetSchema } from "@pibot/channels-contract";

export type Row = Record<string, SQLOutputValue>;
export const text = (value: SQLOutputValue | undefined) =>
  value === null || value === undefined ? null : String(value);
/** Targets are stored as canonical JSON so equal targets compare equal in SQL. */
export const targetKey = (target: ChannelTarget) =>
  target.kind === "bot"
    ? JSON.stringify({ kind: "bot", botId: target.botId })
    : JSON.stringify({ kind: "group", groupId: target.groupId });
export const parseTarget = (value: SQLOutputValue | undefined) =>
  value === null || value === undefined
    ? null
    : ChannelTargetSchema.parse(JSON.parse(String(value)));
/** Keyset page by id: `after` is the last id of the previous page. */
export function pageById<T>(rows: T[], limit: number, id: (row: T) => string) {
  const items = rows.slice(0, limit);
  return { items, nextAfter: rows.length > limit ? id(items[items.length - 1] as T) : null };
}
