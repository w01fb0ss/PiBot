import { ConfigurationConstant } from '@kit.AbilityKit';

/**
 * Full color & tint token table synchronized with `@pibot/ui/tokens` and
 * `apps/mobile/src/theme/tint.ts` (Immersive Colour + Glass Capsule system).
 */
export interface TabTintTokens {
  washTop: string;
  ink: string;
  fill: string;
  onFill: string;
}

export interface PiBotColors {
  bg: string;
  card: string;
  cardTranslucent: string;
  bubble: string;
  glassBg: string;
  glassOn: string;
  glassEdge: string;
  brand: string;
  accent: string;
  accentBg: string;
  ok: string;
  okBg: string;
  warning: string;
  danger: string;
  dangerBg: string;
  textPrimary: string;
  textSecondary: string;
  border: string;
  shadowColor: string;
  scrim: string;
  toastBg: string;
  canvasBg: string;
  qrFrameBg: string;
  qrGlyph: string;
  onTone: string;
  tealPrimary: string;
  chatTint: TabTintTokens;
  todosTint: TabTintTokens;
  tasksTint: TabTintTokens;
  approvalsTint: TabTintTokens;
  devicesTint: TabTintTokens;
}

export const LIGHT_COLORS: PiBotColors = {
  bg: '#FCFCFC',
  card: '#FFFFFF',
  cardTranslucent: '#B3FCFCFC',
  bubble: '#F1F1F3',
  glassBg: '#8CFFFFFF',
  glassOn: '#E6FFFFFF',
  glassEdge: '#D9FFFFFF',
  brand: '#9159FE',
  accent: '#0C64C1',
  accentBg: '#171084FE',
  ok: '#00673A',
  okBg: '#1700C972',
  warning: '#B45309',
  danger: '#C21D2E',
  dangerBg: '#17FF263C',
  textPrimary: '#141414',
  textSecondary: '#666970',
  border: '#1A141414',
  shadowColor: '#18000000',
  scrim: '#66000000',
  toastBg: '#CC141414',
  canvasBg: '#101014',
  qrFrameBg: '#0B0B0D',
  qrGlyph: '#55555A',
  onTone: '#FFFFFF',
  tealPrimary: '#00695D',
  chatTint: { washTop: '#249159FE', ink: '#6939C6', fill: '#9159FE', onFill: '#FFFFFF' },
  todosTint: { washTop: '#3D1084FE', ink: '#0954A3', fill: '#1084FE', onFill: '#FFFFFF' },
  tasksTint: { washTop: '#3DFF6700', ink: '#A33F00', fill: '#FF6700', onFill: '#FFFFFF' },
  approvalsTint: { washTop: '#3DFFA826', ink: '#885713', fill: '#FFA826', onFill: '#FFFFFF' },
  devicesTint: { washTop: '#3D00A693', ink: '#00695D', fill: '#00A693', onFill: '#FFFFFF' },
};

export const DARK_COLORS: PiBotColors = {
  bg: '#121214',
  card: '#1C1C20',
  cardTranslucent: '#B81C1C20',
  bubble: '#27272C',
  glassBg: '#CC1E1E24',
  glassOn: '#FF2D2D36',
  glassEdge: '#26FFFFFF',
  brand: '#A475FF',
  accent: '#4DA3FF',
  accentBg: '#244DA3FF',
  ok: '#34D399',
  okBg: '#2434D399',
  warning: '#FBBF24',
  danger: '#FF5C6C',
  dangerBg: '#24FF5C6C',
  textPrimary: '#F5F5F7',
  textSecondary: '#A1A1AA',
  border: '#26FFFFFF',
  shadowColor: '#40000000',
  scrim: '#80000000',
  toastBg: '#E627272C',
  canvasBg: '#101014',
  qrFrameBg: '#1C1C20',
  qrGlyph: '#8E8E93',
  onTone: '#FFFFFF',
  tealPrimary: '#00897B',
  chatTint: { washTop: '#459159FE', ink: '#C4A6FF', fill: '#9159FE', onFill: '#FFFFFF' },
  todosTint: { washTop: '#451084FE', ink: '#6BB5FF', fill: '#1084FE', onFill: '#FFFFFF' },
  tasksTint: { washTop: '#45FF6700', ink: '#FF9B59', fill: '#FF6700', onFill: '#FFFFFF' },
  approvalsTint: { washTop: '#45FFA826', ink: '#FFC973', fill: '#FFA826', onFill: '#FFFFFF' },
  devicesTint: { washTop: '#4500A693', ink: '#4DD8C7', fill: '#00A693', onFill: '#FFFFFF' },
};

export function resolveColors(colorMode: ConfigurationConstant.ColorMode): PiBotColors {
  return colorMode === ConfigurationConstant.ColorMode.COLOR_MODE_DARK
    ? DARK_COLORS
    : LIGHT_COLORS;
}
