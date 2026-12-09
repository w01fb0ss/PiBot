export type GuardAvatar = {
  shape: string;
  color: string;
  eyes: string;
  image: string | null;
};

export type GuardRenderState = {
  labels: {
    pause: string;
    resume: string;
    stop: string;
    allow: string;
    skip: string;
    escHint: string;
    hint: string;
  };
  rows: {
    botId: string;
    avatar: GuardAvatar;
    /** Avatar colour token name (`--avatar-<color>`); the dot falls back to the default. */
    color?: string;
    mode: "background" | "foreground" | "paused" | "waiting";
    text: string;
    canPause: boolean;
    canResume: boolean;
    /** Shown on actively running rows (hidden when paused so mouse and keyboard return to user). */
    showEscHint: boolean;
    confirm: { requestId: string; text: string; allowLabel?: string } | null;
  }[];
};

export interface GuardWindow {
  show(state: GuardRenderState): void;
  hide(): void;
  destroy(): void;
}
