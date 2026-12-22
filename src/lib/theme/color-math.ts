import type { ThemeConfigRecord } from '@/lib/validations/theme';
import {
  DEFAULT_THEME_PRESET_ID,
  THEME_PRESETS,
  type ResolvedThemeTokens,
} from '@/lib/theme/presets';

const DARK_INK = '#0F172A' as const;
const LIGHT_INK = '#FFFFFF' as const;
// APCA-W3 0.0.98G-4g threshold for large/bold UI text (hero balance & primary buttons).
const APCA_MIN_CONTRAST = 45;

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface OnPrimaryResolution {
  color: '#FFFFFF' | '#0F172A';
  /** Worst-case APCA |Lc| contrast (0..108) of white text across primary and gradient midpoint. */
  minWhiteContrast: number;
  isLowContrast: boolean;
}

function clampChannel(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

export function hexToRgb(hex: string): RgbColor {
  const normalized = hex.trim().replace(/^#/, '');
  return {
    r: parseInt(normalized.slice(0, 2), 16),
    g: parseInt(normalized.slice(2, 4), 16),
    b: parseInt(normalized.slice(4, 6), 16),
  };
}

export function rgbToHex({ r, g, b }: RgbColor): string {
  const toPair = (channel: number) => clampChannel(channel).toString(16).padStart(2, '0');
  return `#${toPair(r)}${toPair(g)}${toPair(b)}`.toUpperCase();
}

/** Mixes two 6-digit hex colors linearly in sRGB space; ratio is clamped to [0, 1]. */
export function mixHex(hexA: string, hexB: string, ratio: number): string {
  const t = Math.max(0, Math.min(1, ratio));
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  return rgbToHex({
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  });
}

function toLinearChannel(channel: number): number {
  const s = channel / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/** Computes WCAG 2.1 relative luminance in [0, 1] for a 6-digit hex color. */
export function getRelativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  return (
    0.2126 * toLinearChannel(r) +
    0.7152 * toLinearChannel(g) +
    0.0722 * toLinearChannel(b)
  );
}

/** Computes WCAG 2.1 contrast ratio in [1, 21] between two 6-digit hex colors. */
export function getContrastRatio(hexA: string, hexB: string): number {
  const l1 = getRelativeLuminance(hexA);
  const l2 = getRelativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function toApcaLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const lin = (c: number) => Math.pow(c / 255, 2.4);
  const y = 0.2126729 * lin(r) + 0.7151522 * lin(g) + 0.072175 * lin(b);
  return y <= 0.022 ? y + Math.pow(0.022 - y, 1.414) : y;
}

/**
 * Computes signed APCA-W3 (0.0.98G-4g) perceptual contrast Lc.
 * Positive = dark text on light background; negative = light text on dark background.
 */
export function getApcaLc(textHex: string, bgHex: string): number {
  const yTxt = toApcaLuminance(textHex);
  const yBg = toApcaLuminance(bgHex);
  if (Math.abs(yBg - yTxt) < 0.0005) return 0;

  if (yBg > yTxt) {
    const sapc = (Math.pow(yBg, 0.56) - Math.pow(yTxt, 0.57)) * 1.14;
    return sapc < 0.1 ? 0 : (sapc - 0.027) * 100;
  }

  const sapc = (Math.pow(yBg, 0.65) - Math.pow(yTxt, 0.62)) * 1.14;
  return sapc > -0.1 ? 0 : (sapc + 0.027) * 100;
}

/** Computes unsigned APCA |Lc| perceptual contrast magnitude (0..108). */
export function getApcaContrast(textHex: string, bgHex: string): number {
  return Math.abs(getApcaLc(textHex, bgHex));
}

/**
 * Picks readable foreground ink (#FFFFFF or #0F172A) using APCA perceptual contrast.
 * Scores primary (solid buttons & card start) and gradient midpoint (where hero copy sits)
 * so a bright far corner cannot override solid-button legibility.
 */
export function resolveOnPrimary(primaryHex: string, gradEndHex?: string): OnPrimaryResolution {
  const midHex = gradEndHex ? mixHex(primaryHex, gradEndHex, 0.5) : primaryHex;
  const whitePrimary = getApcaContrast(LIGHT_INK, primaryHex);
  const whiteMid = getApcaContrast(LIGHT_INK, midHex);
  const minWhiteContrast = Math.min(whitePrimary, whiteMid);

  const darkPrimary = getApcaContrast(DARK_INK, primaryHex);
  const darkMid = getApcaContrast(DARK_INK, midHex);
  const avgWhite = (whitePrimary + whiteMid) / 2;
  const avgDark = (darkPrimary + darkMid) / 2;

  return {
    color: avgDark > avgWhite ? DARK_INK : LIGHT_INK,
    minWhiteContrast,
    isLowContrast: minWhiteContrast < APCA_MIN_CONTRAST,
  };
}

/** Resolves a validated ThemeConfigRecord (or null) into exact brand CSS/SVG tokens. */
export function resolveThemeTokens(config: ThemeConfigRecord | null): ResolvedThemeTokens {
  if (!config) {
    return THEME_PRESETS[DEFAULT_THEME_PRESET_ID].tokens;
  }

  if (config.mode === 'preset') {
    return (THEME_PRESETS[config.presetId] ?? THEME_PRESETS[DEFAULT_THEME_PRESET_ID]).tokens;
  }

  const { primary, gradientEnd, glowAccent } = config.custom;
  return {
    primary,
    primaryHover: mixHex(primary, '#000000', 0.14),
    primarySoft: mixHex(primary, '#FFFFFF', 0.92),
    primarySoftBorder: mixHex(primary, '#FFFFFF', 0.8),
    onPrimary: resolveOnPrimary(primary, gradientEnd).color,
    gradFrom: primary,
    gradVia: mixHex(primary, gradientEnd, 0.5),
    gradTo: gradientEnd,
    glow1: mixHex(glowAccent, '#FFFFFF', 0.25),
    glow2: glowAccent,
    glow3: mixHex(glowAccent, gradientEnd, 0.45),
    glow4: mixHex(glowAccent, '#FFFFFF', 0.42),
    glow5: mixHex(glowAccent, primary, 0.35),
    glow6: mixHex(gradientEnd, primary, 0.3),
    metaColor: mixHex(primary, '#000000', 0.12),
    areaMid: mixHex(primary, '#000000', 0.1),
    ringRef: mixHex(gradientEnd, '#FFFFFF', 0.35),
    ringCursor: mixHex(gradientEnd, '#FFFFFF', 0.55),
  };
}

/** Maps resolved theme tokens strictly to the allowlisted --brand-* CSS custom properties. */
export function tokensToCssVars(tokens: ResolvedThemeTokens): Record<string, string> {
  return {
    '--brand-primary': tokens.primary,
    '--brand-primary-hover': tokens.primaryHover,
    '--brand-primary-soft': tokens.primarySoft,
    '--brand-primary-soft-border': tokens.primarySoftBorder,
    '--brand-on-primary': tokens.onPrimary,
    '--brand-grad-from': tokens.gradFrom,
    '--brand-grad-via': tokens.gradVia,
    '--brand-grad-to': tokens.gradTo,
    '--brand-glow-1': tokens.glow1,
    '--brand-glow-2': tokens.glow2,
    '--brand-glow-3': tokens.glow3,
    '--brand-glow-4': tokens.glow4,
    '--brand-glow-5': tokens.glow5,
    '--brand-glow-6': tokens.glow6,
    '--brand-meta-color': tokens.metaColor,
    '--brand-area-mid': tokens.areaMid,
    '--brand-ring-ref': tokens.ringRef,
    '--brand-ring-cursor': tokens.ringCursor,
  };
}

export function getThemeDisplayLabel(config: ThemeConfigRecord | null): string {
  if (!config) return THEME_PRESETS[DEFAULT_THEME_PRESET_ID].label;
  if (config.mode === 'custom') return 'Custom';
  return (THEME_PRESETS[config.presetId] ?? THEME_PRESETS[DEFAULT_THEME_PRESET_ID]).label;
}
