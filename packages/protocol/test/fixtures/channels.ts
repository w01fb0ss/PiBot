// Messaging apps: extends the existing contract matrix with the channel methods and events.
import type { EventPayloads, MethodParams, MethodResults } from "../../src/aggregate/api.ts";

const id = "00000000-0000-4000-8000-000000000001";
const at = "2026-12-02T00:00:00.000Z";
type Fixture<K extends keyof MethodParams> = {
  params: MethodParams[K];
  result: MethodResults[K];
  badParams: unknown;
  badResult: unknown;
};
const account = {
  id,
  platform: "telegram" as const,
  label: "@pi_bot",
  enabled: true,
  status: "connected" as const,
  failure: null,
  connectedAt: at,
  createdAt: at,
};
const person = {
  id,
  accountId: id,
  displayName: "Lin",
  role: "owner" as const,
  allowed: null,
  createdAt: at,
};
const conversation = {
  id,
  accountId: id,
  kind: "dm" as const,
  title: "Lin",
  personId: id,
  target: null,
  status: "active" as const,
  directors: [],
  lastMessageAt: at,
};
const notify = {
  targets: [id],
  events: { approval: true, reply_done: false },
  summaries: false,
  quiet: { from: 1320, to: 420 },
  approvals: true,
};
const bot = { kind: "bot" as const, botId: id };

export const channelMethodCases = {
  "channels.list": {
    params: {},
    result: { accounts: [account] },
    badParams: { platform: "telegram" },
    badResult: { accounts: [{ ...account, status: "online" }] },
  },
  "channels.connect": {
    params: { credentials: { platform: "telegram", token: "123:abc" }, disclosureAccepted: true },
    result: account,
    badParams: {
      credentials: { platform: "telegram", token: "123:abc" },
      disclosureAccepted: false,
    },
    badResult: { ...account, platform: "icq" },
  },
  "channels.setEnabled": {
    params: { id, enabled: false },
    result: { ...account, enabled: false, status: "off" },
    badParams: { id },
    badResult: { ...account, enabled: "no" },
  },
  "channels.remove": { params: { id }, result: null, badParams: {}, badResult: { ok: true } },
  "channels.pairing.list": {
    params: { accountId: id },
    result: {
      requests: [
        { id, accountId: id, displayName: "Lin", code: "ABCD2345", role: "owner", expiresAt: at },
      ],
    },
    badParams: { accountId: "x" },
    badResult: {
      requests: [
        { id, accountId: id, displayName: "Lin", code: "abcd0123", role: "owner", expiresAt: at },
      ],
    },
  },
  "channels.pairing.resolve": {
    params: { id, approve: true },
    result: null,
    badParams: { id, approve: "yes" },
    badResult: { ok: true },
  },
  "channels.people.list": {
    params: { accountId: id, limit: 50 },
    result: { items: [person], nextAfter: null },
    badParams: { accountId: id, limit: 500 },
    badResult: { items: [{ ...person, role: "admin" }], nextAfter: null },
  },
  "channels.people.update": {
    params: { id, allowed: [bot] },
    result: { ...person, role: "authorized", allowed: [bot] },
    badParams: { id, allowed: [{ kind: "bot" }] },
    badResult: { ...person, allowed: "all" },
  },
  "channels.people.remove": { params: { id }, result: null, badParams: {}, badResult: {} },
  "channels.conversations.list": {
    params: { limit: 50 },
    result: { items: [conversation], nextAfter: null },
    badParams: { limit: 0 },
    badResult: { items: [{ ...conversation, kind: "channel" }], nextAfter: null },
  },
  "channels.conversations.update": {
    params: { id, target: bot, status: "active" },
    result: { ...conversation, target: bot },
    badParams: { id, status: "pending" },
    badResult: { ...conversation, directors: "all" },
  },
  "channels.notify.get": {
    params: {},
    result: notify,
    badParams: { all: true },
    badResult: { ...notify, quiet: { from: 1440, to: 0 } },
  },
  "channels.notify.set": {
    params: notify,
    result: notify,
    badParams: { ...notify, events: { never: true } },
    badResult: { ...notify, targets: "all" },
  },
  "channels.aliases.list": {
    params: {},
    result: { aliases: [{ target: bot, alias: "xiaoyan" }] },
    badParams: { alias: "x" },
    badResult: { aliases: [{ target: bot, alias: "小研" }] },
  },
  "channels.aliases.set": {
    params: { target: bot, alias: "xiaoyan" },
    result: { target: bot, alias: "xiaoyan" },
    badParams: { target: bot, alias: "1x" },
    badResult: { target: bot },
  },
  "channels.aliases.remove": {
    params: { target: bot },
    result: null,
    badParams: { target: { kind: "bot" } },
    badResult: { ok: true },
  },
} satisfies { [K in keyof MethodParams & `channels.${string}`]: Fixture<K> };

export const channelEventCases = {
  "channels.changed": {
    payload: { platform: "telegram" as const } satisfies EventPayloads["channels.changed"],
    bad: { platform: "icq" },
  },
};
