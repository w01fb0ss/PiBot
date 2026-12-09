import type { ChannelPlatform } from "@pibot/channels-contract";
import { dingtalkAdapter } from "./dingtalk.ts";
import { discordAdapter } from "./discord.ts";
import { feishuAdapter } from "./feishu.ts";
import { slackAdapter } from "./slack.ts";
import { telegramAdapter } from "./telegram.ts";
import type { ChannelAdapter } from "./types.ts";
import { wecomAdapter } from "./wecom.ts";

/**
 * Holds registered messaging-platform adapters keyed by `ChannelPlatform`.
 * Platform integrations register here without changing the brain service or core routing.
 */
export class ChannelAdapterRegistry {
  private readonly adapters = new Map<ChannelPlatform, ChannelAdapter>();

  constructor(initial: readonly ChannelAdapter[] = []) {
    for (const adapter of initial) this.register(adapter);
  }

  register(adapter: ChannelAdapter): this {
    this.adapters.set(adapter.platform, adapter);
    return this;
  }

  get(platform: ChannelPlatform): ChannelAdapter | undefined {
    return this.adapters.get(platform);
  }

  has(platform: ChannelPlatform): boolean {
    return this.adapters.has(platform);
  }

  platforms(): ChannelPlatform[] {
    return [...this.adapters.keys()];
  }
}

/** Default built-in adapters enabled in this build. Additional platform adapters register here. */
export function defaultAdapters(): ChannelAdapter[] {
  return [
    telegramAdapter(),
    feishuAdapter(),
    wecomAdapter(),
    dingtalkAdapter(),
    slackAdapter(),
    discordAdapter(),
  ];
}

export function createAdapterRegistry(
  adapters?: readonly ChannelAdapter[],
): ChannelAdapterRegistry {
  return new ChannelAdapterRegistry(adapters ?? defaultAdapters());
}
