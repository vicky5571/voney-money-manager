'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { updateThemePreference } from '@/app/actions/theme';
import {
  THEME_EVENT_NAME,
  type CustomThemeColors,
  type ThemePresetId,
} from '@/lib/validations/theme';
import {
  persistThemeWithSync,
  readStoredTheme,
  type SyncOutcome,
} from '@/lib/theme/theme-storage';
import {
  createBrowserThemeAdapters,
  getDefaultThemeSnapshot,
  getThemeClientSnapshot,
} from '@/lib/theme/theme-browser';

function subscribeTheme(callback: () => void): () => void {
  window.addEventListener('storage', callback);
  window.addEventListener(THEME_EVENT_NAME, callback);
  return () => {
    window.removeEventListener('storage', callback);
    window.removeEventListener(THEME_EVENT_NAME, callback);
  };
}

function getCurrentOwnerUserId(): string | null {
  try {
    return readStoredTheme(window.localStorage)?.ownerUserId ?? null;
  } catch {
    return null;
  }
}

/** Subscribes to local/cookie theme state and exposes instant optimistic theme mutators. */
export function useTheme() {
  const snapshot = useSyncExternalStore(
    subscribeTheme,
    getThemeClientSnapshot,
    getDefaultThemeSnapshot,
  );

  const applyPreset = useCallback(async (presetId: ThemePresetId): Promise<SyncOutcome> => {
    const adapters = createBrowserThemeAdapters(updateThemePreference);
    return persistThemeWithSync(
      { mode: 'preset', presetId, updatedAt: adapters.now() },
      getCurrentOwnerUserId(),
      adapters,
    );
  }, []);

  const applyCustom = useCallback(
    async (custom: CustomThemeColors, basePresetId: ThemePresetId = 'emerald'): Promise<SyncOutcome> => {
      const adapters = createBrowserThemeAdapters(updateThemePreference);
      return persistThemeWithSync(
        { mode: 'custom', presetId: basePresetId, custom, updatedAt: adapters.now() },
        getCurrentOwnerUserId(),
        adapters,
      );
    },
    [],
  );

  const resetTheme = useCallback(async (): Promise<SyncOutcome> => {
    const adapters = createBrowserThemeAdapters(updateThemePreference);
    return persistThemeWithSync(null, getCurrentOwnerUserId(), adapters);
  }, []);

  return {
    config: snapshot.config,
    tokens: snapshot.tokens,
    isDirty: snapshot.isDirty,
    applyPreset,
    applyCustom,
    resetTheme,
  };
}
