import { z } from 'zod';

export const THEME_COOKIE_NAME = 'voney_theme';
export const THEME_STORAGE_KEY = 'voney_theme';
export const THEME_EVENT_NAME = 'voney:theme-updated';
export const MAX_THEME_COOKIE_BYTES = 512;

export const THEME_PRESET_IDS = [
  'emerald',
  'ocean',
  'indigo',
  'sunset',
  'violet',
  'graphite',
] as const;

export const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9A-Fa-f]{6}$/, 'Color must be a 6-digit hex code (e.g. #00BC7D)')
  .transform((hex) => hex.toUpperCase());

export const customThemeColorsSchema = z.object({
  primary: hexColorSchema,
  gradientEnd: hexColorSchema,
  glowAccent: hexColorSchema,
});

export const themeConfigSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('preset'),
    presetId: z.enum(THEME_PRESET_IDS),
    updatedAt: z.number().int().nonnegative(),
  }),
  z.object({
    mode: z.literal('custom'),
    presetId: z.enum(THEME_PRESET_IDS).default('emerald'),
    custom: customThemeColorsSchema,
    updatedAt: z.number().int().nonnegative(),
  }),
]);

export type ThemePresetId = (typeof THEME_PRESET_IDS)[number];
export type CustomThemeColors = z.infer<typeof customThemeColorsSchema>;
export type ThemeConfigRecord = z.infer<typeof themeConfigSchema>;

/** Safely parses a URI-encoded cookie payload into a validated ThemeConfigRecord or null. */
export function parseThemeCookieValue(rawValue: string | undefined): ThemeConfigRecord | null {
  if (!rawValue || rawValue.length > MAX_THEME_COOKIE_BYTES) {
    return null;
  }

  try {
    const decoded = decodeURIComponent(rawValue);
    if (decoded.length > MAX_THEME_COOKIE_BYTES) {
      return null;
    }
    const json: unknown = JSON.parse(decoded);
    const parsed = themeConfigSchema.safeParse(json);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Serializes a validated ThemeConfigRecord for compact non-HttpOnly cookie storage. */
export function serializeThemeCookieValue(config: ThemeConfigRecord): string {
  const parsed = themeConfigSchema.parse(config);
  const encoded = encodeURIComponent(JSON.stringify(parsed));
  if (encoded.length > MAX_THEME_COOKIE_BYTES) {
    throw new Error('Theme cookie payload exceeds maximum byte limit');
  }
  return encoded;
}
