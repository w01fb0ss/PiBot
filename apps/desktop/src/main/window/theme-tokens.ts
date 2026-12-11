import tokens from "@pibot/ui/tokens.css?raw";

function themeToken(dark: boolean) {
  const selector = dark ? '[data-theme="dark"] {' : ':root[data-theme="light"] {';
  const block = tokens.slice(tokens.indexOf(selector)).split("}")[0] ?? "";
  return (name: string) => {
    const color = new RegExp(`--${name}:\\s*([^;]+);`).exec(block)?.[1];
    if (!color) throw new Error(`Missing window theme token: ${name}`);
    return color.trim();
  };
}

export function windowColors(dark: boolean) {
  const value = themeToken(dark);
  return { background: value("bg"), color: value("side"), symbolColor: value("text") };
}

/**
 * Opaque #rrggbb values for windows drawn outside the renderer (the Windows 「正在更新」 helper),
 * which cannot blend the tokens' alpha themselves.
 */
export function opaqueWindowColors(dark: boolean) {
  const value = themeToken(dark);
  const background = value("bg");
  const over = (name: string) => flatten(value(name), background);
  return {
    background: over("bg"),
    text: over("text"),
    muted: over("text2"),
    border: over("b3"),
    track: over("b2"),
    accent: over("accent"),
  };
}

/** Composites a #rrggbb or #rrggbbaa token over an opaque #rrggbb background. */
function flatten(color: string, background: string) {
  const channels = (hex: string) => {
    const match = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(hex);
    if (!match?.[1]) throw new Error(`Unsupported window theme colour: ${hex}`);
    const rgb = match[1];
    return {
      rgb: [0, 2, 4].map((at) => Number.parseInt(rgb.slice(at, at + 2), 16)),
      alpha: match[2] ? Number.parseInt(match[2], 16) / 255 : 1,
    };
  };
  const top = channels(color);
  const base = channels(background).rgb;
  return `#${top.rgb
    .map((channel, index) =>
      Math.round(channel * top.alpha + (base[index] ?? 0) * (1 - top.alpha))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}
