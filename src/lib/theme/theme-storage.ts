import {
  THEME_STORAGE_KEY,
  serializeThemeCookieValue,
  themeConfigSchema,
  type ThemeConfigRecord,
} from '@/lib/validations/theme';
import { resolveThemeTokens } from '@/lib/theme/color-math';
import type { ResolvedThemeTokens } from '@/lib/theme/presets';

export interface StoredThemeEnvelope {
  config: ThemeConfigRecord | null;
  updatedAt: number;
  dirty: boolean;
  ownerUserId: string | null;
}

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

export interface ThemeStorageAdapters {
  storage: StorageLike | null;
  readCookie: () => string | null;
  writeCookie: (serialized: string) => void;
  deleteCookie: () => void;
  applyTokens: (tokens: ResolvedThemeTokens) => void;
  isOnline: () => boolean;
  now: () => number;
  persistRemote: (config: ThemeConfigRecord | null) => Promise<{ success: boolean; error?: string }>;
  emitUpdated: () => void;
}

export interface SyncOutcome {
  synced: boolean;
  error?: string;
}

export interface ThemeSnapshot {
  config: ThemeConfigRecord | null;
  tokens: ResolvedThemeTokens;
  isDirty: boolean;
}

export function parseThemeEnvelope(raw: string | null): StoredThemeEnvelope | null {
  if (!raw) return null;
  try {
    const parsedJson: unknown = JSON.parse(raw);
    if (!parsedJson || typeof parsedJson !== 'object') return null;
    const obj = parsedJson as Record<string, unknown>;
    if (
      typeof obj.updatedAt !== 'number' ||
      !Number.isInteger(obj.updatedAt) ||
      obj.updatedAt < 0
    ) {
      return null;
    }
    if (typeof obj.dirty !== 'boolean') return null;
    if (obj.ownerUserId !== null && typeof obj.ownerUserId !== 'string') return null;

    if (obj.config === null) {
      return {
        config: null,
        updatedAt: obj.updatedAt,
        dirty: obj.dirty,
        ownerUserId: obj.ownerUserId,
      };
    }
    const cfg = themeConfigSchema.safeParse(obj.config);
    if (!cfg.success) return null;
    return {
      config: cfg.data,
      updatedAt: obj.updatedAt,
      dirty: obj.dirty,
      ownerUserId: obj.ownerUserId,
    };
  } catch {
    return null;
  }
}

export function readStoredTheme(storage: StorageLike | null): StoredThemeEnvelope | null {
  if (!storage) return null;
  try {
    return parseThemeEnvelope(storage.getItem(THEME_STORAGE_KEY));
  } catch {
    return null;
  }
}

function writeEnvelope(storage: StorageLike | null, envelope: StoredThemeEnvelope): void {
  if (!storage) return;
  try {
    storage.setItem(THEME_STORAGE_KEY, JSON.stringify(envelope));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function mirrorCookie(config: ThemeConfigRecord | null, adapters: ThemeStorageAdapters): void {
  if (config === null) {
    adapters.deleteCookie();
    return;
  }
  adapters.writeCookie(serializeThemeCookieValue(config));
}

function configsEqual(a: ThemeConfigRecord | null, b: ThemeConfigRecord | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Retries persisting a pending dirty theme record belonging to userId, guarding rapid-tap races. */
export async function syncPendingTheme(
  userId: string,
  adapters: ThemeStorageAdapters,
): Promise<SyncOutcome> {
  const stored = readStoredTheme(adapters.storage);
  if (!stored || !stored.dirty || stored.ownerUserId !== userId) {
    return { synced: true };
  }
  if (!adapters.isOnline()) {
    return { synced: false, error: 'offline' };
  }

  const targetUpdatedAt = stored.updatedAt;
  const targetConfig = stored.config;
  const res = await adapters.persistRemote(targetConfig);
  if (!res.success) {
    return { synced: false, error: res.error ?? 'sync_failed' };
  }

  const latest = readStoredTheme(adapters.storage);
  if (latest && latest.ownerUserId === userId && latest.updatedAt === targetUpdatedAt) {
    writeEnvelope(adapters.storage, { ...latest, dirty: false });
    adapters.emitUpdated();
  }
  return { synced: true };
}

/** Reconciles localStorage/cookie cache with authenticated remote theme_config without leaking across users. */
export async function reconcileThemeOnBoot(
  params: { userId: string; remoteTheme: ThemeConfigRecord | null },
  adapters: ThemeStorageAdapters,
): Promise<void> {
  const { userId, remoteTheme } = params;
  const local = readStoredTheme(adapters.storage);
  const adoptRemote = () => {
    const next: StoredThemeEnvelope = {
      config: remoteTheme,
      updatedAt: remoteTheme?.updatedAt ?? 0,
      dirty: false,
      ownerUserId: userId,
    };
    writeEnvelope(adapters.storage, next);
    mirrorCookie(remoteTheme, adapters);
    adapters.applyTokens(resolveThemeTokens(remoteTheme));
    adapters.emitUpdated();
  };

  if (!local || local.ownerUserId !== userId) {
    adoptRemote();
    return;
  }

  if (!local.dirty) {
    if (!configsEqual(local.config, remoteTheme)) {
      adoptRemote();
      return;
    }
    mirrorCookie(local.config, adapters);
    adapters.applyTokens(resolveThemeTokens(local.config));
    return;
  }

  if (remoteTheme !== null && remoteTheme.updatedAt > local.updatedAt) {
    adoptRemote();
    return;
  }

  mirrorCookie(local.config, adapters);
  adapters.applyTokens(resolveThemeTokens(local.config));
  if (adapters.isOnline()) {
    await syncPendingTheme(userId, adapters);
  }
}

/** Applies a theme change optimistically to DOM/cookie/localStorage and syncs remotely when online. */
export async function persistThemeWithSync(
  config: ThemeConfigRecord | null,
  ownerUserId: string | null,
  adapters: ThemeStorageAdapters,
): Promise<SyncOutcome> {
  const prev = readStoredTheme(adapters.storage);
  const nextUpdatedAt = Math.max(adapters.now(), (prev?.updatedAt ?? 0) + 1);
  const stampedConfig = config ? { ...config, updatedAt: nextUpdatedAt } : null;

  writeEnvelope(adapters.storage, {
    config: stampedConfig,
    updatedAt: nextUpdatedAt,
    dirty: true,
    ownerUserId,
  });
  mirrorCookie(stampedConfig, adapters);
  adapters.applyTokens(resolveThemeTokens(stampedConfig));
  adapters.emitUpdated();

  if (!ownerUserId) return { synced: false, error: 'unauthenticated' };
  if (!adapters.isOnline()) return { synced: false, error: 'offline' };
  return syncPendingTheme(ownerUserId, adapters);
}
