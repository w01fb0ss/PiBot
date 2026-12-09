import type { ChannelPlatform } from "@pibot/channels-contract";
import type { Tone } from "@pibot/ui";

export interface PlatformVisual {
  platform: ChannelPlatform;
  tone: Tone;
  letterZh: string;
  letterEn: string;
}

/** Visual metadata for the 6 messaging platforms shipped in this release. */
export const PLATFORM_VISUALS: readonly PlatformVisual[] = [
  { platform: "telegram", tone: "blue", letterZh: "T", letterEn: "T" },
  { platform: "feishu", tone: "teal", letterZh: "飞", letterEn: "F" },
  { platform: "dingtalk", tone: "blue", letterZh: "钉", letterEn: "D" },
  { platform: "wecom", tone: "green", letterZh: "企", letterEn: "W" },
  { platform: "slack", tone: "violet", letterZh: "S", letterEn: "S" },
  { platform: "discord", tone: "violet", letterZh: "D", letterEn: "D" },
] as const;

export function platformVisual(platform: ChannelPlatform): PlatformVisual {
  return (
    PLATFORM_VISUALS.find((item) => item.platform === platform) ??
    (PLATFORM_VISUALS[0] as PlatformVisual)
  );
}
