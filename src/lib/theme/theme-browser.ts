import {
  THEME_COOKIE_NAME,
  THEME_EVENT_NAME,
  THEME_STORAGE_KEY,
  parseThemeCookieValue,
  type ThemeConfigRecord,
} from '@/lib/validations/theme';
import { resolveThemeTokens, tokensToCssVars } from '@/lib/theme/color-math';
import type { ResolvedThemeTokens } from '@/lib/theme/presets';
import {
  parseThemeEnvelope,
  type StorageLike,
  type ThemeSnapshot,
  type ThemeStorageAdapters,
} from '@/lib/theme/theme-storage';

const DEFAULT_SNAPSHOT: ThemeSnapshot = {
  config: null,
  tokens: resolveThemeTokens(null),
  isDirty: false,
};

let cachedRawKey: string | null = null;
let cachedSnapshot: ThemeSnapshot = DEFAULT_SNAPSHOT;

/** Applies allowlisted --brand-* CSS vars on <html> and updates <meta name="theme-color">. */
export function applyThemeToDocument(tokens: ResolvedThemeTokens): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  for (const [prop, value] of Object.entries(tokensToCssVars(tokens))) {
    root.style.setProperty(prop, value);
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', tokens.metaColor);
  }
}

export function readThemeCookieClient(): string | null {
  if (typeof document === 'undefined') return null;
  const prefix = `${THEME_COOKIE_NAME}=`;
  const match = document.cookie.split('; ').find((entry) => entry.startsWith(prefix));
  return match ? match.slice(prefix.length) : null;
}

export function writeThemeCookieClient(serialized: string): void {
  if (typeof document === 'undefined') return;
  const secure =
    typeof window !== 'undefined' && window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${THEME_COOKIE_NAME}=${serialized}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}

export function deleteThemeCookieClient(): void {
  if (typeof document === 'undefined') return;
  const secure =
    typeof window !== 'undefined' && window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${THEME_COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
}

export function createBrowserThemeAdapters(
  persistRemote: (config: ThemeConfigRecord | null) => Promise<{ success: boolean; error?: string }>,
): ThemeStorageAdapters {
  let storage: StorageLike | null = null;
  try {
    storage = typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    storage = null;
  }
  return {
    storage,
    readCookie: readThemeCookieClient,
    writeCookie: writeThemeCookieClient,
    deleteCookie: deleteThemeCookieClient,
    applyTokens: applyThemeToDocument,
    isOnline: () => (typeof navigator === 'undefined' ? true : navigator.onLine),
    now: () => Date.now(),
    persistRemote,
    emitUpdated: () => {
      if (typeof window !== 'undefined') window.dispatchEvent(new Event(THEME_EVENT_NAME));
    },
  };
}

/** Cached client snapshot for React useSyncExternalStore. */
export function getThemeClientSnapshot(): ThemeSnapshot {
  if (typeof window === 'undefined') return DEFAULT_SNAPSHOT;
  let rawStorage: string | null = null;
  try {
    rawStorage = window.localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    rawStorage = null;
  }
  const rawCookie = readThemeCookieClient();
  const rawKey = `${rawStorage ?? ''}|${rawCookie ?? ''}`;
  if (rawKey === cachedRawKey) return cachedSnapshot;

  cachedRawKey = rawKey;
  const envelope = parseThemeEnvelope(rawStorage);
  const config = envelope ? envelope.config : parseThemeCookieValue(rawCookie ?? undefined);
  cachedSnapshot = {
    config,
    tokens: resolveThemeTokens(config),
    isDirty: envelope?.dirty ?? false,
  };
  return cachedSnapshot;
}

export function getDefaultThemeSnapshot(): ThemeSnapshot {
  return DEFAULT_SNAPSHOT;
}
