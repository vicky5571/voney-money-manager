# Handover: Offline Sync & Optimistic Store Testability (`ADR-0003`)

- **Date:** 2026-12-18
- **Status:** Done Locally (Non-prod `test:rls` pending staging DB)
- **ADR:** [ADR-0003](../adr/0003-offline-sync-store-testability.md)
- **Spec:** [2026-12-18-offline-sync-store-testability-design.md](../superpowers/specs/2026-12-18-offline-sync-store-testability-design.md)
- **Plan:** [2026-12-18-offline-sync-store-testability.md](../superpowers/plans/2026-12-18-offline-sync-store-testability.md)
- **Audit Item:** [audit-remaining-issues.md](../audit-remaining-issues.md) (`P1-3`)

---

## 1. Exact File Inventory & Purpose

### Create
- `src/lib/offline-sync/types.ts` — Shared queue/dead-letter interfaces, storage/sync DI contracts, constants, UUID & item validators (`<= 250 LOC`).
- `src/lib/offline-sync/queue-storage.ts` — Injectable queue CRUD, dead-letter CRUD, count cache, and non-destructive corrupt-JSON backup (`<= 250 LOC`).
- `src/lib/offline-sync/sync-runner.ts` — `isPermanentError` and mutex-guarded single-pass sync orchestrator with `attemptedIds` tracking (`<= 250 LOC`).
- `src/lib/store/store-types.ts` — Store cache interfaces (adds `affectsCache?: boolean` to `CachedTransaction`) (`<= 250 LOC`).
- `src/lib/store/optimistic-reducers.ts` — Pure add/transfer/sync/settle/delete reducers preserving `null` balance and guarding double-settle (`<= 250 LOC`).
- `src/lib/store/rehydrate-reducer.ts` — Pure `applyRehydrateOfflineQueue` setting `affectsCache: false` (`<= 250 LOC`).
- `src/lib/__tests__/offline-sync-storage.test.ts` — Unit tests for validation, fallback transfer UUID, corrupt-JSON backup, dead-letter cap.
- `src/lib/__tests__/offline-sync-runner.test.ts` — Unit tests for retry-burn regression, mid-pass enqueue, mutex, permanent quarantine, offline drop.
- `src/lib/__tests__/app-store.test.ts` — Unit tests for `null` balance, double-settle guard, rehydrate/delete asymmetry, transfer lifecycle.

### Modify
- `src/lib/offline-sync.ts` — Replace 508-line monolith with thin backwards-compatible browser facade (`<= 250 LOC`).
- `src/lib/store/use-app-store.ts` — Replace 463-line monolith with thin Zustand wrapper delegating to pure reducers (`<= 250 LOC`).
- `src/lib/__tests__/auth-validation.test.ts` — Switch custom `test()` wrapper to `node:test`.
- `src/lib/__tests__/financial-health.test.ts` — Switch custom `test()` wrapper to `node:test` and pin `referenceDate`.
- `src/lib/__tests__/rls.test.ts` — Require `SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS === '1'` for Tests 2 & 3.
- `package.json` — Add `test:rls:anon` and `test:rls` scripts.
- `scripts/drift-check.ts` — Register all 8 new/slimmed modules in `COORDINATOR_FILES` with `hardFail: true`.
- `docs/architecture-system-invariants.md` — Fix retry wording (`line 122`) and move `offline-sync.ts`/`use-app-store.ts` out of the god-file list.

---

## 2. Exact Current Code Snippets (Defects Being Replaced)

### `src/lib/offline-sync.ts:103-113` (silent corrupt JSON wipe)
```ts
export function getOfflineTxQueue(): OfflineTransactionItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(TX_QUEUE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidOfflineTx).slice(0, MAX_QUEUE_SIZE);
  } catch {
    return [];
  }
}
```

### `src/lib/offline-sync.ts:198-203` (non-UUID transfer fallback)
```ts
  const newItem: OfflineTransferItem = {
    ...item,
    note: item.note?.slice(0, MAX_NOTE_LEN),
    id: item.id || `offline_tr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    created_at_local: new Date().toISOString(),
  };
```

### `src/lib/offline-sync.ts:492-499` (immediate retry-burn loop)
```ts
  const result = await activeSyncPromise;

  // If new items were queued while sync was in flight, trigger a follow-up background sync
  if (typeof window !== 'undefined' && navigator.onLine && getOfflineQueueCount() > 0 && result.syncedCount > 0) {
    triggerBackgroundSync();
  }

  return result;
```

### `src/lib/store/use-app-store.ts:153-157` (`null` coerced to `0`)
```ts
      // Update dashboard cache if settled
      const currentBalance = state.dashboardTotalBalance ?? 0;
      const newBalance = isSettled
        ? (tx.type === 'income' ? currentBalance + tx.amount : currentBalance - tx.amount)
        : currentBalance;
```

### `src/lib/store/use-app-store.ts:269-295` (`null` coercion + double-settle bug)
```ts
  optimisticSettleTransaction: (id, amount, type) =>
    set((state) => {
      const newTxCache: Record<string, CachedTransaction[]> = {};
      let changed = false;

      for (const [key, list] of Object.entries(state.txCache)) {
        const updated = list.map((t) => {
          if (t.id === id) {
            changed = true;
            return {
              ...t,
              is_settled: true,
            };
          }
          return t;
        });
        newTxCache[key] = updated;
      }

      const currentBalance = state.dashboardTotalBalance ?? 0;
      const newBalance = type === 'income' ? currentBalance + amount : currentBalance - amount;

      return {
        txCache: changed ? newTxCache : state.txCache,
        dashboardTotalBalance: changed ? newBalance : state.dashboardTotalBalance,
      };
    }),
```

### `src/lib/store/use-app-store.ts:363-379` (missing `affectsCache: false`)
```ts
      for (const item of txQueue) {
        const monthKey = getMonthKeyFromDateString(item.transaction_date);
        const currentList = newTxCache[monthKey] || [];
        const exists = currentList.some((t) => t.id === item.id);
        if (!exists) {
          hasChanges = true;
          const isSettled = item.is_settled ?? true;
          const rehydratedTx: CachedTransaction = {
            id: item.id,
            type: item.type,
            amount: item.amount,
            note: item.note || null,
            transaction_date: item.transaction_date,
            created_at: item.created_at_local || new Date().toISOString(),
            isPending: true,
            is_settled: isSettled,
```

### `src/lib/__tests__/auth-validation.test.ts:10-18` & `185`
```ts
function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`✓ ${name}`);
  } catch (e) {
    console.error(`✗ ${name}`, e);
    process.exitCode = 1;
  }
}
```
```ts
console.log("Auth validation tests completed successfully!");
```

### `src/lib/__tests__/financial-health.test.ts:5-14` & `43`
```ts
function test(name: string, fn: () => void) {
  try { fn(); console.log(`✓ ${name}`); } catch (e) { console.error(`✗ ${name}`, e); process.exitCode = 1; }
}

test('excellent score when savings 30% + under budget + runway 60d + no overdue', () => {
  const now = new Date();
  const r = calculateFinancialHealth({ income: 10000, expense: 7000, totalBalance: 30000, totalBudget: 8000, totalBudgetSpent: 5000, hasOverdueBills: false, month: now.getMonth() + 1, year: now.getFullYear() });
  assert.ok(r.score >= 70);
  assert.equal(r.isPastMonth, false);
});
```
```ts
console.log('FinancialHealth tests done');
```

### `src/lib/__tests__/rls.test.ts:15-18`, `63-70`, `224-231`
```ts
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const databaseUrl = process.env.DATABASE_URL;
```
```ts
  it(
    'prevents User A from incrementing User B account balance via RPC',
    {
      skip:
        !url || !anon || !serviceRoleKey
          ? 'requires NEXT_PUBLIC_SUPABASE_URL, ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY'
          : false,
    },
```
```ts
  it(
    'enforces Supabase RLS inside Drizzle withAuthDb transactions',
    {
      skip:
        !url || !anon || !serviceRoleKey || !databaseUrl
          ? 'requires Supabase env vars and DATABASE_URL'
          : false,
    },
```

### `package.json:13-15`
```json
    "test": "tsx --test",
    "test:fast": "tsx --test",
    "test:smoke": "tsx --test src/lib/__tests__/utils.test.ts",
```

### `scripts/drift-check.ts:225-231`
```ts
  { file: "src/lib/auth/redirect.ts", hardFail: true },
  { file: "src/lib/hooks/use-offline-queue-count.ts", hardFail: true },
  // Tracked legacy god-files slated for Strangler Pattern extraction
  { file: "src/components/dashboard-client.tsx", hardFail: false },
  { file: "src/app/actions/transactions.ts", hardFail: false },
  { file: "src/components/accounts-client.tsx", hardFail: false },
];
```

### `docs/architecture-system-invariants.md:83-85`, `122`
```markdown
   - `src/lib/offline-sync.ts` (508 lines)
   - `src/components/budgets-client.tsx` (508 lines)
   - `src/lib/store/use-app-store.ts` (463 lines)
```
```text
                              ├── Retry with exponential backoff (Max 3 attempts)
```

---

## 3. Exact Change Instructions (Delete / Add Summary)

Full copy-ready code for every new/modified file lives in [2026-12-18-offline-sync-store-testability.md](../superpowers/plans/2026-12-18-offline-sync-store-testability.md) (`Tasks 1–5`). Summary of deletions and additions:

1. **Delete from `src/lib/offline-sync.ts`:** All inline validators, direct `localStorage` queue/dead-letter logic, recursive `triggerBackgroundSync()` call (`lines 495–497`), and `Date.now() + Math.random()` ID fallback (`line 201`). **Add:** Thin browser facade delegating to `createQueueStorage` and `createSyncRunner` and re-exporting all original symbols verbatim.
2. **Delete from `src/lib/store/use-app-store.ts`:** Inline reducer logic (`lines 131–463`), `dashboardTotalBalance ?? 0` coercions (`lines 154, 288`), and unguarded settle math. **Add:** Thin Zustand wrapper delegating to `optimistic-reducers.ts` and `rehydrate-reducer.ts`, re-exporting all original types verbatim.
3. **Delete from `auth-validation.test.ts` & `financial-health.test.ts`:** Custom `function test(...)` wrappers, trailing `console.log(...)`, and server-local `new Date()` in `financial-health.test.ts:10-11`. **Add:** `import { test } from 'node:test';` and fixed `referenceDate = new Date('2026-12-15T05:00:00.000Z')` with `month: 12, year: 2026`.
4. **Add to `rls.test.ts`:** `const allowDestructive = process.env.SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS === '1';` and include `!allowDestructive` in Tests 2 and 3 `skip` expressions. **Add to `package.json`:** `test:rls:anon` and `test:rls` scripts right after `test:smoke`.
5. **Add to `scripts/drift-check.ts`:** The 8 `hardFail: true` entries under `COORDINATOR_FILES` (`types.ts`, `queue-storage.ts`, `sync-runner.ts`, `offline-sync.ts`, `store-types.ts`, `optimistic-reducers.ts`, `rehydrate-reducer.ts`, `use-app-store.ts`).
6. **Replace in `docs/architecture-system-invariants.md`:** Update line `122` to `├── Retain for next sync pass on transient error (Max 3 attempts; no immediate retry loop)` and move `offline-sync.ts` and `use-app-store.ts` from the god-file list into the extracted `<= 250 LOC` list.

---

## 4. Explicit "Do Not Touch" List

| Path | Reason |
| :--- | :--- |
| `src/app/(main)/add/page.tsx` | Existing `offline_tr_${generateUuid()}` convention and store/queue calls stay unchanged. |
| `src/app/(main)/transactions/page.tsx` | Consumes unchanged exports from `offline-sync.ts` and `use-app-store.ts`. |
| `src/components/dashboard-client.tsx` | Legacy god file; consumes unchanged exports. |
| `src/components/pwa-provider.tsx` | Consumes unchanged exports (`rehydrateOfflineQueueIntoStore`, etc.). |
| `src/components/transaction-detail-sheet.tsx` | Consumes unchanged exports (`removeOfflineTx`, `removeOfflineTransfer`). |
| `src/lib/hooks/use-offline-queue-count.ts` | Subscribes to `voney:offline-synced` and `getOfflineQueueCount()`; unchanged. |
| `src/app/actions/transactions.ts` | `createTransfer` expects `offline_tr_<uuid>` mapped via `toDeterministicUuid`; Server Actions out of scope. |
| `src/lib/db/schema.ts`, `src/lib/validations/`, `supabase/migrations/` | No schema, validation, or SQL migration changes in `ADR-0003`. |
| `package.json` `dependencies` / `devDependencies` | Zero new dependencies allowed (`no vitest/jsdom/happy-dom`). |
| `use-app-store.ts` float math (`+`/`-`) | `P2-1` cents migration is explicitly deferred. |
| `.env.local` (production keys) | **Never** set `SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS=1` against a production Supabase project. |

---

## 5. Numbered Execution Order

1. **Task 1 (`offline-sync` types + storage):** Write `offline-sync-storage.test.ts` (RED) → create `src/lib/offline-sync/types.ts` + `src/lib/offline-sync/queue-storage.ts` → verify test passes (GREEN).
2. **Task 2 (`offline-sync` runner + facade):** Write `offline-sync-runner.test.ts` (RED) → create `src/lib/offline-sync/sync-runner.ts` + replace `src/lib/offline-sync.ts` with facade → verify both offline-sync suites pass (GREEN).
3. **Task 3 (`use-app-store` pure reducers + wrapper):** Write `app-store.test.ts` (RED) → create `store-types.ts` + `optimistic-reducers.ts` + `rehydrate-reducer.ts` + slim `use-app-store.ts` → verify `app-store.test.ts` passes and `wc -l src/lib/store/*.ts` confirms all `<= 250 LOC` (GREEN).
4. **Task 4 (Legacy tests + RLS gate):** Migrate `auth-validation.test.ts` & `financial-health.test.ts` to `node:test`, gate `rls.test.ts` Tests 2 & 3, add `test:rls:anon` & `test:rls` scripts in `package.json` → verify `22` passed + `3` skipped.
5. **Task 5 (Drift + docs + gates):** Update `scripts/drift-check.ts` and `docs/architecture-system-invariants.md`, run `npm run drift:check && npm test && npm run lint && npm run build:check && npm run build`, update `docs/SESSION_STATE.md`, `docs/audit-remaining-issues.md`, and `CHANGELOG.md`, then commit with `Spec:`, `Plan:`, and `Refs: ADR-0003` trailers.

---

## 6. Acceptance Criteria Checklist

- [x] All 8 new/refactored runtime modules under `src/lib/offline-sync*` and `src/lib/store/*` are `<= 250 LOC` and pass `scripts/drift-check.ts` (`hardFail: true`).
- [x] Zero new packages added to `dependencies` or `devDependencies`.
- [x] Zero edits in any file on the "Do Not Touch" list.
- [x] Retry-burn loop regression test passes (`attempts.get(flaky.id) === 1`, `retry_count === 1`).
- [x] Mid-pass newly enqueued item syncs without re-attempting the transiently failed item.
- [x] Corrupt queue JSON is preserved once in `${key}_corrupt_backup` and emits `voney:offline-queue-corrupted`.
- [x] `dashboardTotalBalance === null` stays `null` on add/settle/delete; double-settle does not alter balance; deleting a rehydrated item (`affectsCache: false`) does not subtract totals.
- [x] `auth-validation.test.ts` (`17`) and `financial-health.test.ts` (`5`, pinned `referenceDate`) report as individual `node:test` cases.
- [x] `rls.test.ts` Tests 2 & 3 skip without `SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS=1`; `npm run test:rls:anon` runs Test 1 independently.
- [x] `npm run drift:check`, `npm test` (`0` fail), `npm run lint` (`0` errors), `npm run build:check` (`0` errors), and `npm run build` (`exit 0`) all pass.
- [x] `docs/architecture-system-invariants.md:122` no longer claims exponential backoff.


