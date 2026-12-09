import type { Params, Result } from "@pibot/protocol-base";
import type { ChannelMethods } from "./api/methods.ts";

export * from "./api/entities.ts";
export * from "./api/methods.ts";
export type ChannelMethodParams = {
  [K in keyof typeof ChannelMethods]: Params<typeof ChannelMethods, K>;
};
export type ChannelMethodResults = {
  [K in keyof typeof ChannelMethods]: Result<typeof ChannelMethods, K>;
};
