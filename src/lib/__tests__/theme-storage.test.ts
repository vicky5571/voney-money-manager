import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ThemeConfigRecord } from '@/lib/validations/theme';
import type { ResolvedThemeTokens } from '@/lib/theme/presets';
import {
  readStoredTheme,
  reconcileThemeOnBoot,
  persistThemeWithSync,
  syncPendingTheme,
  type ThemeStorageAdapters,
  type StoredThemeEnvelope,
} from '@/lib/theme/theme-storage';

interface TestHarness {
  adapters: ThemeStorageAdapters;
  getRawStorage: () => string | null;
  setRawStorage: (val: string | null) => void;
  getCookie: () => string | null;
  getDeletedCookieCount: () => number;
  getApplied: () => ResolvedThemeTokens[];
  getRemoteCalls: () => Array<ThemeConfigRecord | null>;
  getDispatchedEvents: () => string[];
  setOnline: (online: boolean) => void;
  setNow: (ms: number) => void;
  setRemoteImpl: (
    fn: (config: ThemeConfigRecord | null) => Promise<{ success: boolean; error?: string }>,
  ) => void;
}

function createHarness(initial?: {
  storage?: string | null;
  cookie?: string | null;
  online?: boolean;
  now?: number;
}): TestHarness {
  let rawStorage: string | null = initial?.storage ?? null;
  let cookie: string | null = initial?.cookie ?? null;
  let deletedCookieCount = 0;
  let online = initial?.online ?? true;
  let nowMs = initial?.now ?? 1000;
  const applied: ResolvedThemeTokens[] = [];
  const remoteCalls: Array<ThemeConfigRecord | null> = [];
  const events: string[] = [];
  let remoteImpl: (
    config: ThemeConfigRecord | null,
  ) => Promise<{ success: boolean; error?: string }> = async () => ({ success: true });

  const adapters: ThemeStorageAdapters = {
    storage: {
      getItem: () => rawStorage,
      setItem: (_k, val) => {
        rawStorage = val;
      },
      removeItem: () => {
        rawStorage = null;
      },
    },
    readCookie: () => cookie,
    writeCookie: (val) => {
      cookie = val;
    },
    deleteCookie: () => {
      cookie = null;
      deletedCookieCount += 1;
    },
    applyTokens: (tokens) => {
      applied.push(tokens);
    },
    isOnline: () => online,
    now: () => nowMs,
    persistRemote: async (cfg) => {
      remoteCalls.push(cfg);
      return remoteImpl(cfg);
    },
    emitUpdated: () => {
      events.push('voney:theme-updated');
    },
  };

  return {
    adapters,
    getRawStorage: () => rawStorage,
    setRawStorage: (val) => {
      rawStorage = val;
    },
    getCookie: () => cookie,
    getDeletedCookieCount: () => deletedCookieCount,
    getApplied: () => applied,
    getRemoteCalls: () => remoteCalls,
    getDispatchedEvents: () => events,
    setOnline: (v) => {
      online = v;
    },
    setNow: (ms) => {
      nowMs = ms;
    },
    setRemoteImpl: (fn) => {
      remoteImpl = fn;
    },
  };
}

const OCEAN: ThemeConfigRecord = { mode: 'preset', presetId: 'ocean', updatedAt: 200 };
const INDIGO: ThemeConfigRecord = { mode: 'preset', presetId: 'indigo', updatedAt: 500 };

describe('theme-storage DI reconciliation & sync', () => {
  it('fresh device adopts remoteTheme (null -> default emerald) with dirty: false', async () => {
    const h = createHarness();
    await reconcileThemeOnBoot({ userId: 'user-a', remoteTheme: null }, h.adapters);

    const stored = readStoredTheme(h.adapters.storage);
    assert.deepEqual(stored, {
      config: null,
      updatedAt: 0,
      dirty: false,
      ownerUserId: 'user-a',
    });
    assert.equal(h.getCookie(), null);
    assert.equal(h.getDeletedCookieCount(), 1);
    assert.equal(h.getApplied().at(-1)?.primary, '#00BC7D');
    assert.equal(h.getRemoteCalls().length, 0);
  });

  it('clean local cache adopts remote theme change including remote reset to null', async () => {
    const h = createHarness();
    await reconcileThemeOnBoot({ userId: 'user-a', remoteTheme: OCEAN }, h.adapters);
    assert.equal(h.getApplied().at(-1)?.primary, '#0284C7');
    assert.ok(h.getCookie());

    await reconcileThemeOnBoot({ userId: 'user-a', remoteTheme: null }, h.adapters);
    const stored = readStoredTheme(h.adapters.storage);
    assert.equal(stored?.config, null);
    assert.equal(stored?.dirty, false);
    assert.equal(h.getCookie(), null);
    assert.equal(h.getApplied().at(-1)?.primary, '#00BC7D');
  });

  it('retries dirty same-user entry when online and flips dirty false on match', async () => {
    const dirtyEnv: StoredThemeEnvelope = {
      config: OCEAN,
      updatedAt: 200,
      dirty: true,
      ownerUserId: 'user-a',
    };
    const h = createHarness({ storage: JSON.stringify(dirtyEnv), online: true });

    await reconcileThemeOnBoot({ userId: 'user-a', remoteTheme: null }, h.adapters);

    assert.deepEqual(h.getRemoteCalls(), [OCEAN]);
    const stored = readStoredTheme(h.adapters.storage);
    assert.equal(stored?.dirty, false);
    assert.deepEqual(stored?.config, OCEAN);
    assert.equal(h.getApplied().at(-1)?.primary, '#0284C7');
  });

  it('prevents older rapid-tap response from clearing dirty flag of newer edit', async () => {
    const h = createHarness({ now: 1000, online: true });
    let resolveFirst!: (v: { success: boolean }) => void;
    let callIdx = 0;

    h.setRemoteImpl((cfg) => {
      callIdx += 1;
      if (callIdx === 1) {
        return new Promise((res) => {
          resolveFirst = res;
        });
      }
      assert.equal(cfg?.mode, 'preset');
      return new Promise(() => {
        // intentionally pending so we inspect state after first resolves
      });
    });

    const first = persistThemeWithSync(
      { mode: 'preset', presetId: 'ocean', updatedAt: 1000 },
      'user-a',
      h.adapters,
    );
    h.setNow(1001);
    void persistThemeWithSync(
      { mode: 'preset', presetId: 'indigo', updatedAt: 1001 },
      'user-a',
      h.adapters,
    );

    resolveFirst({ success: true });
    await first;

    const stored = readStoredTheme(h.adapters.storage);
    assert.equal(stored?.dirty, true);
    assert.equal(stored?.updatedAt, 1001);
    assert.equal(stored?.config?.mode, 'preset');
    if (stored?.config?.mode === 'preset') {
      assert.equal(stored.config.presetId, 'indigo');
    }
  });

  it('isolates ownerUserId mismatch so User A dirty theme never pushes to User B', async () => {
    const userADirty: StoredThemeEnvelope = {
      config: INDIGO,
      updatedAt: 500,
      dirty: true,
      ownerUserId: 'user-a',
    };
    const h = createHarness({ storage: JSON.stringify(userADirty), online: true });

    await reconcileThemeOnBoot({ userId: 'user-b', remoteTheme: null }, h.adapters);

    assert.equal(h.getRemoteCalls().length, 0);
    assert.deepEqual(readStoredTheme(h.adapters.storage), {
      config: null,
      updatedAt: 0,
      dirty: false,
      ownerUserId: 'user-b',
    });
    assert.equal(h.getApplied().at(-1)?.primary, '#00BC7D');
    assert.equal(h.getCookie(), null);
  });

  it('persists offline edits and remote failures as dirty and syncs on reconnect', async () => {
    const h = createHarness({ now: 2000, online: false });
    const offlineResult = await persistThemeWithSync(OCEAN, 'user-a', h.adapters);

    assert.equal(offlineResult.synced, false);
    assert.equal(h.getRemoteCalls().length, 0);
    assert.equal(readStoredTheme(h.adapters.storage)?.dirty, true);
    assert.equal(h.getApplied().at(-1)?.primary, '#0284C7');
    assert.ok(h.getCookie());

    h.setOnline(true);
    h.setRemoteImpl(async () => ({ success: false, error: '500' }));
    const failSync = await syncPendingTheme('user-a', h.adapters);
    assert.equal(failSync.synced, false);
    assert.equal(readStoredTheme(h.adapters.storage)?.dirty, true);

    h.setRemoteImpl(async () => ({ success: true }));
    const okSync = await syncPendingTheme('user-a', h.adapters);
    assert.equal(okSync.synced, true);
    assert.equal(readStoredTheme(h.adapters.storage)?.dirty, false);
  });

  it('handles reset to null by deleting cookie and sending null remotely', async () => {
    const h = createHarness({ now: 3000, online: true });
    await persistThemeWithSync(OCEAN, 'user-a', h.adapters);
    assert.ok(h.getCookie());

    const resetResult = await persistThemeWithSync(null, 'user-a', h.adapters);
    assert.equal(resetResult.synced, true);
    assert.equal(h.getCookie(), null);
    assert.equal(h.getRemoteCalls().at(-1), null);
    assert.equal(readStoredTheme(h.adapters.storage)?.config, null);
    assert.equal(readStoredTheme(h.adapters.storage)?.dirty, false);
    assert.equal(h.getApplied().at(-1)?.primary, '#00BC7D');
  });

  it('recovers cleanly from corrupt localStorage JSON without throwing', async () => {
    const h = createHarness({ storage: '{corrupt-json', online: true });
    assert.equal(readStoredTheme(h.adapters.storage), null);

    await reconcileThemeOnBoot({ userId: 'user-a', remoteTheme: OCEAN }, h.adapters);
    const stored = readStoredTheme(h.adapters.storage);
    assert.deepEqual(stored?.config, OCEAN);
    assert.equal(stored?.dirty, false);
  });
});
