# Offline Sync & Optimistic Store Testability Design Specification

- **Date:** 2026-12-18
- **Status:** Implemented Locally (Non-prod `test:rls` pending staging DB)
- **ADR:** [ADR-0003](../../adr/0003-offline-sync-store-testability.md)
- **Related Plan:** [2026-12-18-offline-sync-store-testability.md](../plans/2026-12-18-offline-sync-store-testability.md)
- **Related Handover:** [2026-12-18-offline-sync-store-testability.md](../../handovers/2026-12-18-offline-sync-store-testability.md)

---

## 1. Executive Summary & Goal

This specification defines the **zero-dependency refactoring, targeted bug fixes, and test-harness architecture** for `P1-3` from [audit-remaining-issues.md](../../audit-remaining-issues.md), implementing **Option B** from [ADR-0003](../../adr/0003-offline-sync-store-testability.md).

**Goals:**
1. Split `src/lib/offline-sync.ts` (`508 LOC`) and `src/lib/store/use-app-store.ts` (`463 LOC`) into `<= 250 LOC` modules with explicit dependency injection (`storage`, `isOnline`, `dispatchEvent`, `now`, action callbacks, store hooks), keeping all existing public exports backwards-compatible.
2. Fix the verified production defects in both modules: retry-burn loop, silent corrupt-queue overwrite, inconsistent transfer fallback ID, `dashboardTotalBalance === null` coercion, double-settle balance adjustment, and rehydrate/delete cache asymmetry.
3. Add deterministic `<500ms` `node:test` suites (`offline-sync-storage.test.ts`, `offline-sync-runner.test.ts`, `app-store.test.ts`), migrate `auth-validation.test.ts` (`17` cases) and `financial-health.test.ts` (`5` cases) to `node:test` (pinning `referenceDate`), and split `rls.test.ts` execution into safe `test:rls:anon` vs. opt-in `test:rls`.
4. Keep zero new npm dependencies (`tsx --test` only), register new modules in `scripts/drift-check.ts`, and correct the inaccurate retry wording in `docs/architecture-system-invariants.md:122`.

---

## 2. UX Flow (User-Visible Behavior)

- **Online/Offline Entry (`add/page.tsx`):** Unchanged API and immediate optimistic UI update. When offline, entries persist in `localStorage` and remain visible after reload.
- **Reconnect / Background Sync (`pwa-provider.tsx`, `dashboard-client.tsx`):**
  - If item #1 fails transiently while item #2 succeeds, item #1 retains `retry_count = 1` instead of immediately looping to `MAX_RETRY_COUNT = 3` and getting quarantined as a dead letter.
  - Items newly enqueued *while* a sync pass is in flight are processed in a follow-up loop iteration within the same mutex lock, without re-attempting items that already failed in that pass.
- **Corrupt `localStorage` Queue:** Users are never hard-blocked from recording a new offline transaction; raw corrupt payloads are preserved in `${key}_corrupt_backup` (if unoccupied) and a `voney:offline-queue-corrupted` event is dispatched.
- **Balance & Settle Display:**
  - Adding or settling a transaction before dashboard hydration no longer flashes a bogus single-transaction `dashboardTotalBalance` (stays `null` until hydrated).
  - Calling settle twice on an already settled row leaves `dashboardTotalBalance` unchanged.
  - Quarantining or deleting a transaction that was only rehydrated from `localStorage` removes it from `txCache` without subtracting phantom money from `summaryCache` or `dashboardTotalBalance`.

---

## 3. SSOT Schema / Type Changes

- **`src/lib/db/schema.ts` & `src/lib/validations/`:** **No changes.**
- **Client-side module types:**
  - `src/lib/offline-sync/types.ts`: Owns `OfflineTransactionItem`, `OfflineTransferItem`, `DeadLetterItem`, `MAX_QUEUE_SIZE = 50`, `MAX_NOTE_LEN = 200`, `MAX_RETRY_COUNT = 3`, storage keys (`TX_QUEUE_KEY`, `TRANSFER_QUEUE_KEY`, `DEAD_LETTER_QUEUE_KEY`, plus `backupKey(key)` = `${key}_corrupt_backup`), `isValidUuid`, `isValidOfflineTx`, `isValidOfflineTransfer`, `OfflineStorage`, `SyncResult`, `SyncStoreHooks`, and `SyncRunnerDeps`.
  - `src/lib/store/store-types.ts`: Owns `CachedTransaction` (adds optional `affectsCache?: boolean`), `CachedMonthSummary`, `CachedCounts`, `RehydratedOfflineTx`, `RehydratedOfflineTransfer`, and `AppStoreState`.

---

## 4. SQL Migration / RLS / RPC Contracts

- **Database migrations:** **None.** `0001`–`0012` remain unchanged.
- **`src/lib/__tests__/rls.test.ts` execution contract:**
  - **Test 1 (`blocks unauthenticated anon reads on transactions and RPC execution`):** Runs when `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are set (no `service_role` required).
  - **Test 2 (`prevents User A from incrementing User B account balance via RPC`):** Skips unless `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, **and** `SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS === '1'` are set.
  - **Test 3 (`enforces Supabase RLS inside Drizzle withAuthDb transactions`):** Skips unless all Test 2 env vars **and** `DATABASE_URL` are set.
- **`package.json` scripts (added):**
  - `test:rls:anon`: `tsx --env-file=.env.local --test --test-name-pattern="blocks unauthenticated anon" src/lib/__tests__/rls.test.ts`
  - `test:rls`: `tsx --env-file=.env.local --test src/lib/__tests__/rls.test.ts`
  - Existing `test`, `test:fast`, and `test:smoke` stay offline/deterministic with zero env flags.

---

## 5. Pure Logic Function Signatures (`src/lib/`)

### 5.1 `src/lib/offline-sync/types.ts` (<= 130 LOC)

```ts
export interface OfflineStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type OfflineEventDispatcher = (name: string, detail?: Record<string, unknown>) => void;

export interface QueueStorageDeps {
  getStorage: () => OfflineStorage | null;
  dispatchEvent: OfflineEventDispatcher;
  nowIso: () => string;
  generateId: () => string;
}

export interface SyncStoreHooks {
  markTransactionSynced(tempId: string, realId?: string): void;
  revertTransaction(tempId: string, monthKey: string): void;
  revertTransfer(tempId: string, monthKey: string): void;
}

export interface SyncResult {
  syncedCount: number;
  errors: string[];
}

export interface QueueStorage {
  getOfflineTxQueue(): OfflineTransactionItem[];
  getOfflineTransferQueue(): OfflineTransferItem[];
  getOfflineQueueCount(): number;
  invalidateCache(): void;
  saveOfflineTransaction(
    item: Omit<OfflineTransactionItem, 'id' | 'created_at_local'> & { id?: string }
  ): OfflineTransactionItem;
  saveOfflineTransfer(
    item: Omit<OfflineTransferItem, 'id' | 'created_at_local'> & { id?: string }
  ): OfflineTransferItem;
  removeOfflineTx(id: string): void;
  removeOfflineTransfer(id: string): void;
  updateOfflineTxRetry(id: string, retryCount: number, errorMsg: string): void;
  updateOfflineTransferRetry(id: string, retryCount: number, errorMsg: string): void;
  getDeadLetterQueue(): DeadLetterItem[];
  getDeadLetterCount(): number;
  saveToDeadLetterQueue(deadItem: DeadLetterItem): void;
  dismissDeadLetterItem(id: string): void;
  clearDeadLetterQueue(): void;
}

export interface SyncRunnerDeps {
  storage: QueueStorage;
  isOnline: () => boolean;
  dispatchEvent: OfflineEventDispatcher;
  nowIso: () => string;
  createTransaction: (input: {
    id?: string;
    type: 'income' | 'expense';
    amount: number;
    category_id: string;
    account_id: string;
    transaction_date: string;
    note?: string;
    is_settled?: boolean;
  }) => Promise<{ id?: string } | undefined>;
  createTransfer: (input: {
    id: string;
    from_account_id: string;
    to_account_id: string;
    amount: number;
    transaction_date: string;
    note?: string;
  }) => Promise<unknown>;
  store: SyncStoreHooks;
  onBackgroundError?: (err: unknown) => void;
}
```

### 5.2 `src/lib/offline-sync/queue-storage.ts` (<= 220 LOC)

`export function createQueueStorage(deps: QueueStorageDeps)` returns:
- `getOfflineTxQueue(): OfflineTransactionItem[]`
- `getOfflineTransferQueue(): OfflineTransferItem[]`
- `getOfflineQueueCount(): number` (with cached count invalidated on local writes or `invalidateCache()`)
- `invalidateCache(): void`
- `saveOfflineTransaction(item: Omit<OfflineTransactionItem, 'id' | 'created_at_local'> & { id?: string }): OfflineTransactionItem`
- `saveOfflineTransfer(item: Omit<OfflineTransferItem, 'id' | 'created_at_local'> & { id?: string }): OfflineTransferItem` (fallback ID: ``offline_tr_${deps.generateId()}``)
- `removeOfflineTx(id: string): void`
- `removeOfflineTransfer(id: string): void` (strips `_(out|in)$` suffix, matching existing contract)
- `updateOfflineTxRetry(id: string, retryCount: number, errorMsg: string): void`
- `updateOfflineTransferRetry(id: string, retryCount: number, errorMsg: string): void`
- `getDeadLetterQueue(): DeadLetterItem[]`
- `getDeadLetterCount(): number`
- `saveToDeadLetterQueue(deadItem: DeadLetterItem): void`
- `dismissDeadLetterItem(id: string): void`
- `clearDeadLetterQueue(): void`

**Corrupt-payload guard (`readQueueWithBackup`):**
- If `storage.getItem(key)` throws, return `[]` without writing a backup.
- If `raw === null` or `raw === ''`, return `[]`.
- If `JSON.parse(raw)` throws, or `!Array.isArray(parsed)`, or `parsed.filter(validator).length < parsed.length`:
  - Write `raw` to `${key}_corrupt_backup` only if `storage.getItem(`${key}_corrupt_backup`) === null`.
  - Dispatch `'voney:offline-queue-corrupted'` with `{ key, backupKey }`.
- Return valid items capped via `.slice(0, MAX_QUEUE_SIZE)`.

### 5.3 `src/lib/offline-sync/sync-runner.ts` (<= 190 LOC)

- `export function isPermanentError(message: string): boolean` (unchanged keyword list).
- `export function createSyncRunner(deps: SyncRunnerDeps)` returns:
  - `syncOfflineQueue(): Promise<SyncResult>`
  - `triggerBackgroundSync(): void`
  - `isSyncing(): boolean`

### 5.4 `src/lib/offline-sync.ts` (<= 110 LOC — Backwards-Compatible Facade)

Instantiates `browserStorage` and `browserSyncRunner` lazily referencing `window`, `localStorage`, `navigator.onLine`, `window.dispatchEvent`, `createTransaction`, `createTransfer`, `useAppStore.getState()`, `generateUuid`, and `new Date().toISOString()`. Re-exports every existing symbol (`OfflineTransactionItem`, `OfflineTransferItem`, `DeadLetterItem`, `MAX_RETRY_COUNT`, `isPermanentError`, queue CRUD, dead-letter CRUD, `rehydrateOfflineQueueIntoStore`, `syncOfflineQueue`, `triggerBackgroundSync`) with identical signatures.

### 5.5 `src/lib/store/optimistic-reducers.ts` (<= 220 LOC), `src/lib/store/rehydrate-reducer.ts` (<= 110 LOC) & `src/lib/store/use-app-store.ts` (<= 90 LOC)

Pure functions returning `Partial<AppStoreState>` or `AppStoreState`:
- `optimistic-reducers.ts`: `applyAddTransaction`, `applyAddTransfer`, `applyMarkTransactionSynced`, `applySettleTransaction`, `applyDeleteTransaction`, `applyDeleteTransfer`
- `rehydrate-reducer.ts`: `applyRehydrateOfflineQueue(state, txQueue, trQueue?, options?: { nowIso?: string })`

`use-app-store.ts` remains a thin Zustand `create<AppStoreState>` store delegating to these reducers, preserving every action name and signature.

---

## 6. State Machine, Failure & Recovery Modes

### 6.1 Offline Sync Queue Loop (`sync-runner.ts`)

| State / Event | Guard Condition | Transition / Side Effect |
| :--- | :--- | :--- |
| Server/SSR call | `!deps.getStorage()` (facade) | Returns `{ syncedCount: 0, errors: [] }`; no storage/network touch. |
| Offline call | `!deps.isOnline()` | Returns `{ syncedCount: 0, errors: ['Device is offline'] }`; does not mutate queue or retries. |
| Concurrent call | `activeSyncPromise !== null` | Returns the in-flight `activeSyncPromise` (mutex lock; no duplicate Server Action calls). |
| Queue item pending | `isOnline()` and `!attemptedIds.has(item.id)` | Add `item.id` to `attemptedIds` (`tx` or `transfer`), invoke Server Action. |
| Action succeeds | Promise resolves | Call `store.markTransactionSynced(id, realId?)`, remove from queue immediately, increment `syncedCount`. |
| Connection lost mid-pass | `!deps.isOnline()` in `catch` | Push `'Network connection lost during sync'`, abort current loop without incrementing `retry_count` or quarantining. |
| Permanent failure or max retries | `isPermanentError(msg) \|\| (retry_count ?? 0) + 1 >= MAX_RETRY_COUNT` | Remove from active queue, prepend to dead-letter queue (max `50`), call `store.revertTransaction` / `store.revertTransfer`, push quarantine error message. |
| Transient failure (`< MAX_RETRY_COUNT`) | `isOnline()`, non-permanent error, `nextRetryCount < MAX_RETRY_COUNT` | Persist incremented `retry_count` + `last_error` in queue, push error message, **do not re-attempt in the same `syncOfflineQueue()` call**. |
| New item enqueued mid-pass | Queue still contains ID not in `attemptedIds` while `isOnline()` | Loop inside the same `activeSyncPromise` picks up **only** unattempted IDs; already-failed items wait for the next sync trigger. |
| Pass completion | No unattempted items left (or went offline) | Dispatch `'voney:offline-synced'` once with `{ syncedCount, hasErrors, errors }`; clear `activeSyncPromise` in `finally`. |
| Empty queues at entry | Both queues empty | Return `{ syncedCount: 0, errors: [] }` without dispatching `'voney:offline-synced'`. |

### 6.2 Optimistic Store State Invariants (`optimistic-reducers.ts`)

| Action | Invariant / Edge Case |
| :--- | :--- |
| `applyAddTransaction` | Sets `affectsCache: true`. If `state.dashboardTotalBalance === null`, keep `null` (do not coerce to `0`). If `is_settled === false`, leave `dashboardTotalBalance` unchanged. Updates `dashboardIncome`/`dashboardExpense` only when `key === currentMonthKey` and existing value is non-`null`. |
| `applySettleTransaction` | Only mutates `dashboardTotalBalance` when the matching item is found in `txCache`, `(t.is_settled ?? true) === false`, **and** `state.dashboardTotalBalance !== null`. Calling twice on the same ID is a no-op on balance. |
| `applyRehydrateOfflineQueue` | Adds missing items with `isPending: true` and `affectsCache: false`; leaves existing IDs untouched (preserving `affectsCache: true` if added optimistically in the current session); never mutates `summaryCache` or `dashboardTotalBalance`. |
| `applyDeleteTransaction` | Removes item from `txCache[monthKey]`. If `tx.affectsCache === false`, leaves `summaryCache`, `dashboardTotalBalance`, `dashboardIncome`, and `dashboardExpense` untouched. Otherwise adjusts totals while preserving `null` values and clamping monthly income/expense at `>= 0`. |

### 6.3 Corrupt Storage & Quota Errors
- `storage.setItem` throwing (e.g., quota exceeded) propagates in `saveOfflineTransaction` / `saveOfflineTransfer` so UI can surface failure; in `remove*`, `update*Retry`, and dead-letter helpers it logs via `console.error` without crashing sync.
- `storage.getItem` returning corrupt JSON/non-array/partially invalid entries triggers non-destructive backup to `${key}_corrupt_backup` (only when backup slot is empty) and dispatches `'voney:offline-queue-corrupted'`.

---

## 7. Acceptance Criteria & Non-Goals

**Acceptance Criteria:**
1. Every new or refactored module under `src/lib/offline-sync/`, `src/lib/offline-sync.ts`, `src/lib/store/`, and `src/lib/store/use-app-store.ts` is `<= 250 LOC` and registered in `scripts/drift-check.ts`.
2. Zero new entries in `package.json` `dependencies` or `devDependencies`.
3. Zero edits required in UI callers (`add/page.tsx`, `transactions/page.tsx`, `dashboard-client.tsx`, `pwa-provider.tsx`, `transaction-detail-sheet.tsx`, `use-offline-queue-count.ts`).
4. `offline-sync-storage.test.ts` proves: validation bounds, `MAX_QUEUE_SIZE = 50`, `offline_tr_<uuid>` fallback ID, `_(out|in)$` removal, corrupt-JSON backup preservation without overwrite, dead-letter cap (`50`) + dismiss/clear, and queue-count cache invalidation.
5. `offline-sync-runner.test.ts` proves: offline guard, empty-queue guard, mutex dedupe, permanent-error immediate quarantine + revert, transient failure NOT retried inside same pass when another item succeeds (retry-burn regression test), mid-pass newly enqueued item synced without retrying failed item, mid-pass offline drop preserving retry count, and single `'voney:offline-synced'` event.
6. `app-store.test.ts` proves: `dashboardTotalBalance === null` preserved on add/settle/delete, double-settle no-op on balance, unsettled add leaves balance unchanged, `rehydrateOfflineQueue` sets `affectsCache: false` and subsequent delete does not subtract totals, optimistic add (`affectsCache: true`) followed by delete adjusts totals properly, and cross-month add leaves current-month dashboard income/expense untouched.
7. `auth-validation.test.ts` (`17` cases) and `financial-health.test.ts` (`5` cases, pinned `referenceDate`) execute as individual `node:test` cases.
8. `rls.test.ts` Tests 2 & 3 skip unless `SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS === '1'`; `test:rls:anon` runs Test 1 independently without `service_role`.
9. `docs/architecture-system-invariants.md:122` reflects actual retry behavior (no misleading "exponential backoff" claim).

**Non-Goals (Explicitly Excluded):**
- Client-side `toCents`/`fromCents` arithmetic migration in `use-app-store.ts` (`P2-1`).
- Timed exponential backoff / `setTimeout` retry scheduler.
- Expanding `rls.test.ts` to additional tables (`transactions`, `budgets`, `recurring_bills`, `DELETE`, positive own-row `withAuthDb` reads).
- Database migrations, Server Action edits, or UI component changes.
- Installing `vitest`, `jsdom`, or `happy-dom`.

---

## 8. Verification Checklist

- [x] `npm run drift:check` -> `✅ No drift detected. All invariants pass.` (all new modules `<= 250 LOC`)
- [x] `npm test` -> `0` failures, `auth-validation` (`17`) + `financial-health` (`5`) + new offline/store tests reported individually; `rls.test.ts` (`3`) skipped without env flags
- [x] `npm run test:rls:anon` (when network + `.env.local` available) -> Test 1 passes without `service_role`
- [x] `npm run lint` -> `0` errors
- [x] `npm run build:check` -> `0` errors
- [x] `npm run build` -> `exit 0` (confirms client/server bundling across untouched UI callers)



