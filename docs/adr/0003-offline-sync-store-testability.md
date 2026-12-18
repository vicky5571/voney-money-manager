# ADR-0003: Zero-Dependency DI Seams, Offline/Store Bug Fixes & Gated RLS Test Execution

- **Date:** 2026-12-18
- **Status:** Accepted (Option B) — Implemented Locally (Non-prod 2-user `test:rls` pending staging DB)
- **Related Audit:** [audit-remaining-issues.md](../audit-remaining-issues.md) (`P1-3`)
- **Related Spec:** [2026-12-18-offline-sync-store-testability-design.md](../superpowers/specs/2026-12-18-offline-sync-store-testability-design.md)
- **Related Plan:** [2026-12-18-offline-sync-store-testability.md](../superpowers/plans/2026-12-18-offline-sync-store-testability.md)
- **Related Handover:** [2026-12-18-offline-sync-store-testability.md](../handovers/2026-12-18-offline-sync-store-testability.md)

---

## 1. Context & Operational Problem

Voney is a private personal/family expense tracker deployed as a Next.js 16 PWA on Vercel plus a Capacitor 8 Android wrapper, relying on lean zero-cost infrastructure (`Supabase` + `Vercel`, `docs/business-context.md`) and the native `tsx --test` runner (`package.json`).

Following `ADR-0001` (`0011`/`0012` RPC hardening) and `ADR-0002` (Hybrid Drizzle `withAuthDb`), `docs/audit-remaining-issues.md` (`P1-3`) flagged three distinct testability gaps—and inspecting the source uncovered concrete defects currently sitting inside the untested client modules:

1. **Untested & tightly coupled offline queue (`src/lib/offline-sync.ts`, `508 LOC`):**
   - Directly imports Server Actions (`createTransaction`, `createTransfer`) and `useAppStore`, reads browser globals (`window`, `localStorage`, `navigator.onLine`, `CustomEvent`), and holds module-level singletons (`activeSyncPromise`, `cachedOfflineCount`, `offlineListenersAttached`), blocking pure Node.js `tsx --test` runs.
   - **Retry-burn loop (`lines 495–497`):** Re-triggers `triggerBackgroundSync()` immediately whenever `syncedCount > 0 && getOfflineQueueCount() > 0`, exhausting `MAX_RETRY_COUNT = 3` on a transiently failing item in milliseconds when another item in the same pass succeeds (contradicting `docs/architecture-system-invariants.md:122`, which claims exponential backoff).
   - **Silent queue wipe (`lines 103–125`):** `getOfflineTxQueue()` and `getOfflineTransferQueue()` catch corrupt JSON and return `[]`, allowing the next save to overwrite the raw `localStorage` entry silently.
   - **Inconsistent transfer fallback ID (`line 201`):** `saveOfflineTransfer()` falls back to `offline_tr_${Date.now()}_${Math.random()...}` instead of `offline_tr_${generateUuid()}` used by `src/app/(main)/add/page.tsx:157-160`.
2. **Untested optimistic store (`src/lib/store/use-app-store.ts`, `463 LOC`):**
   - `optimisticAddTransaction()` (`lines 154–157`) and `optimisticSettleTransaction()` (`lines 288–294`) coerce uninitialized `dashboardTotalBalance === null` to `0` (unlike `optimisticDeleteTransaction()` at `line 313`, which preserves `null`).
   - `optimisticSettleTransaction()` (`lines 269–295`) does not check whether the transaction is already settled (`is_settled === true`) before adjusting `dashboardTotalBalance` (double-settle bug).
   - `rehydrateOfflineQueue()` (`lines 355–462`) inserts pending items into `txCache` without updating `summaryCache` or `dashboardTotalBalance`, while quarantine/delete later subtracts them via `optimisticDeleteTransaction()`.
3. **Live RLS test gating & non-standard test wrappers:**
   - All 3 tests in `src/lib/__tests__/rls.test.ts` skip under `npm test` (no `--env-file`, no `SUPABASE_SERVICE_ROLE_KEY`). Test 1 (`anon` read + RPC blocks, `lines 21–61`) needs no `service_role`, while Tests 2 and 3 (`lines 63–278`) create/delete real Auth users and must **never** accidentally run against production.
   - `src/lib/__tests__/auth-validation.test.ts` (`17` cases) and `src/lib/__tests__/financial-health.test.ts` (`5` cases) wrap assertions in custom `test()` stdout helpers instead of `node:test`, collapsing `22` cases into `2` opaque entries; `financial-health.test.ts:10-11` also uses server-local `new Date()` across UTC/Jakarta month boundaries.

---

## 2. Options Considered & Trade-Off Matrix

### Option A — Test-Only Harness with `vitest` / `jsdom` (No Production Edits)
- Introduce `vitest` and/or `jsdom` (or heavy module mocks) to test `offline-sync.ts` and `use-app-store.ts` unchanged; migrate the two wrapper files; document `rls.test.ts`.
- *Pros:* Zero behavioral changes to runtime code.
- *Cons:* Adds heavy dev dependencies contrary to `tsx --test` lean conventions; leaves confirmed silent-loss, retry-burn, `null`-balance, and double-settle bugs in production (forcing tests to lock in buggy behavior); leaves both `>450 LOC` files monolithic.

### Option B — Zero-Dependency DI Extraction + Targeted Bug Fixes + Gated RLS Scripts (Chosen)
- Stay on `tsx --test` (zero new dependencies). Extract pure `<= 250 LOC` helper modules with explicit dependency injection (`storage`, `isOnline`, `dispatchEvent`, `now`, and Server Action callbacks—matching `src/lib/transactions/ledger-rpcs.ts` and `tx-writes.ts`), keeping public exports in `src/lib/offline-sync.ts` and `src/lib/store/use-app-store.ts` backwards-compatible for all UI callers.
- Fix only the verified `offline-sync.ts` and `use-app-store.ts` correctness bugs surfaced above, migrate `auth-validation.test.ts` + `financial-health.test.ts` to `node:test` (pinning `referenceDate`), and split `package.json` scripts to separate safe `anon`-only checks (`test:rls:anon`) from opt-in non-production 2-user RLS tests (`test:rls`).
- *Pros:* Zero new dependencies, eliminates real data-loss and balance-corruption bugs, decomposes both god files toward `<= 250 LOC` under the Strangler Pattern, prevents accidental production user creation in `rls.test.ts`, and executes offline/store unit tests in `<500ms`.
- *Cons:* Modifies production client modules (`offline-sync.ts`, `use-app-store.ts`) alongside tests, requiring strict caller-compatibility verification; live 2-user RLS execution still depends on provisioning a dedicated staging/test Supabase instance or local Supabase CLI.

### Option C — Option B + Client-Side Cents Refactor (`P2-1`) + Full `rls.test.ts` Table Coverage
- Include everything in Option B plus rewriting `use-app-store.ts` arithmetic to `toCents`/`fromCents` and expanding `rls.test.ts` across `transactions`, `budgets`, `recurring_bills`, `DELETE`, and positive own-row `withAuthDb` reads.
- *Pros:* Resolves `P2-1` and broadens live DB coverage simultaneously.
- *Cons:* Expands blast radius into unrelated audit scope (`P2-1`) and adds more live-DB test/cleanup surface before a staging Supabase target is confirmed.

| Dimension | Option A (`jsdom`/`vitest`) | Option B (DI + Bug Fixes — Chosen) | Option C (Option B + `P2-1` + Full RLS) |
| :--- | :--- | :--- | :--- |
| **Operational Continuity / Rollback** | High (no runtime edits) | High (backwards-compatible exports; easy revert) | Moderate (wider arithmetic + DB test churn) |
| **Engineering Complexity & Risk** | Low–Moderate (mock fragility) | Moderate (clean DI seams, scoped bug fixes) | High (multi-concern bundle) |
| **Data Integrity & Reliability** | Low (leaves known bugs intact) | High (fixes retry-burn, corrupt-wipe, double-settle, `null` balance, rehydrate drift) | High (adds cents precision & wider live RLS) |
| **Dependency & Speed Footprint** | Adds `vitest`/`jsdom` bloat | Zero new deps; `<500ms` `tsx --test` | Zero new deps; slower live RLS suite |

---

## 3. Decision & Architectural Invariants

**Chosen:** **Option B** (zero-dependency DI extraction + targeted bug fixes + gated RLS scripts).

This establishes the following invariants:

1. **Zero new test frameworks:** All unit and contract tests continue running under Node's native test runner via `tsx --test`. Browser-facing core logic in `src/lib/` must accept injectable adapters (`storage`, `isOnline`, `dispatchEvent`, `now`, action callbacks) rather than requiring `jsdom` or `vitest`.
2. **Module granularity (`<= 250 LOC`) & stable facades:** Extracted offline-sync and store helper modules must each stay `<= 250 LOC` and be registered in `scripts/drift-check.ts`. Existing public exports in `src/lib/offline-sync.ts` and `src/lib/store/use-app-store.ts` remain backwards-compatible for UI callers (`add/page.tsx`, `transactions/page.tsx`, `dashboard-client.tsx`, `pwa-provider.tsx`, `transaction-detail-sheet.tsx`, `use-offline-queue-count.ts`).
3. **Offline queue safety rules:**
   - Never immediately re-run `syncOfflineQueue()` for items that already failed in the just-completed pass (only re-run if *new* items were enqueued while the pass was in flight).
   - Never silently discard unparseable JSON queue payloads on read/write.
   - Generate fallback transfer IDs using `offline_tr_${generateUuid()}` matching `add/page.tsx:159` and `createTransfer`'s `toDeterministicUuid` contract.
4. **Optimistic store cache invariants:**
   - Preserve `dashboardTotalBalance === null` when uninitialized (never coerce `null` to `0`).
   - Guard `optimisticSettleTransaction()` against double-settling already settled rows (`is_settled === true`).
   - Track whether an item contributed to `summaryCache`/`dashboardTotalBalance` (or reconcile consistently between `rehydrateOfflineQueue()` and `optimisticDeleteTransaction()`) so quarantining/deleting a rehydrated pending item cannot double-subtract totals.
5. **Safe RLS script separation:**
   - Keep `npm test` / `npm run test:fast` strictly offline/deterministic.
   - Expose safe `anon`-only verification separately (`test:rls:anon`, no `service_role` needed).
   - Require an explicit non-production opt-in guard for destructive 2-user mutation tests (`test:rls`, requiring `SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS=1` alongside `SUPABASE_SERVICE_ROLE_KEY`).
6. **Deterministic `node:test` suites:** All files in `src/lib/__tests__/` must use `node:test` (no custom stdout `test()` wrappers) and avoid server-local `new Date()` assertions across timezone boundaries.

---

## 4. Consequences & Accepted Technical Debt

- **Accepted Technical Debt (Explicitly Out of Scope):**
  - Client-side optimistic floating-point arithmetic (`P2-1` in `docs/audit-remaining-issues.md`) stays deferred to its own scoped fix.
  - Expanding `rls.test.ts` beyond `accounts` / `create_transfer` / `pay_recurring_bill` / `update_transaction` to `transactions`, `budgets`, `recurring_bills`, `DELETE`, and positive own-row `withAuthDb` reads stays deferred until a non-production Supabase target is active.
  - `offline-sync` unit tests mock Server Actions, so Next.js Server Action serialization/network timeout behavior still relies on manual PWA/APK smoke checks or live staging testing.
- **Documentation Sync:** `docs/architecture-system-invariants.md:122` must be corrected during implementation to describe the actual retry behavior (do not leave a misleading "exponential backoff" claim unless backoff is actually implemented).
- **Operational Prerequisite:** Running `test:rls` (2-user cross-tenant RPC + `withAuthDb`) requires a dedicated staging/test Supabase project or local Supabase CLI stack—never point `SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS=1` at production.


