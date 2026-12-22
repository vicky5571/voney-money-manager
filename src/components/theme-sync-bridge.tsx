'use client';

import { useEffect } from 'react';
import { updateThemePreference } from '@/app/actions/theme';
import type { ThemeConfigRecord } from '@/lib/validations/theme';
import {
  reconcileThemeOnBoot,
  syncPendingTheme,
} from '@/lib/theme/theme-storage';
import { createBrowserThemeAdapters } from '@/lib/theme/theme-browser';

interface ThemeSyncBridgeProps {
  userId: string;
  remoteTheme: ThemeConfigRecord | null;
}

/** Reconciles persisted theme_config with local cache on authenticated mount and retries on reconnect. */
export function ThemeSyncBridge({ userId, remoteTheme }: ThemeSyncBridgeProps) {
  useEffect(() => {
    const adapters = createBrowserThemeAdapters(updateThemePreference);
    void reconcileThemeOnBoot({ userId, remoteTheme }, adapters);

    const handleOnline = () => {
      void syncPendingTheme(userId, createBrowserThemeAdapters(updateThemePreference));
    };

    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
    };
  }, [userId, remoteTheme]);

  return null;
}
