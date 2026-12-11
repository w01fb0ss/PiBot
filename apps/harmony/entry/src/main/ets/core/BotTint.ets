/** Maps a Bot avatar colour name to the chat accent and composer rim colours. */
export function resolveBotAccent(colorName: string | undefined, fallback: string): string {
  switch (colorName) {
    case 'blue':
    case 'sky':
      return '#1084FE';
    case 'teal':
    case 'mint':
    case 'green':
      return '#00A693';
    case 'orange':
    case 'amber':
      return '#FF6700';
    case 'pink':
    case 'rose':
    case 'coral':
      return '#E84393';
    case 'red':
    case 'crimson':
      return '#E03E52';
    case 'indigo':
      return '#5B5CE6';
    case 'violet':
    case 'purple':
      return '#9159FE';
    default:
      return fallback;
  }
}

export function resolveBotRim(hex: string): string {
  // 45% alpha hex prefix (`#73RRGGBB`) for the composer border, matching `withAlpha(tone.wash, 0.45)`.
  if (hex.startsWith('#') && hex.length === 7) {
    return `#73${hex.slice(1)}`;
  }
  return hex;
}
