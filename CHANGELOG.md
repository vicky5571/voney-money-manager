# CHANGELOG — voney-money-manager

Format: `[YYYY-MM-DD] <type>(<scope>): <description>` with Spec/Plan/Refs/Verification references.

---

## [2026-12-22]

- `feat(theme)`: implement user-customizable brand color theme with local-first cache and `0015` DB sync (`ADR-0006`, Option C)
  - Created `supabase/migrations/0015_user_theme_config.sql` (nullable `public.users.theme_config JSONB DEFAULT NULL` + `users_theme_config_object_check` `<= 512` bytes), `src/lib/validations/theme.ts` (`75 LOC`), and updated `src/lib/db/schema.ts` (`users.themeConfig`).
  - Added `src/lib/theme/presets.ts` (`180 LOC`, 6 presets defaulting to exact Voney Emerald hexes), `src/lib/theme/color-math.ts` (`161 LOC`, WCAG luminance/contrast, `resolveOnPrimary`, `resolveThemeTokens`, `tokensToCssVars`), and `:root` / `@theme inline` `--brand-*` tokens + native `<dialog>` scroll containment in `src/app/globals.css`.
  - Split pure DI storage/reconciliation (`src/lib/theme/theme-storage.ts`, `214 LOC`) and browser DOM/cookie adapters (`src/lib/theme/theme-browser.ts`, `111 LOC`); added `src/lib/theme/server-theme.ts` (`46 LOC`), `src/app/actions/theme.ts` (`51 LOC` on `@supabase/ssr`), `src/lib/hooks/use-theme.ts` (`81 LOC`, `useSyncExternalStore`), and `src/components/theme-sync-bridge.tsx` (`35 LOC`). Wired `src/app/layout.tsx` (`77 LOC`, cookie SSR CSS vars + dynamic `generateViewport()`) and `src/app/(main)/layout.tsx`.
  - Extracted `src/components/theme-preview-card.tsx` (`57 LOC`), `src/components/theme-custom-controls.tsx` (`125 LOC`), and `src/components/theme-editor-sheet.tsx` (`250 LOC`, native `<dialog closedby="any">` + Safari pointer fallback), wired `profile-client.tsx`, hero cards, `bottom-nav.tsx`, SVG charts/gauge, `dashboard-client.tsx` (avatar only), `pwa-provider.tsx` (banner icon & install button), and auth pages while keeping semantic finance colors and Demo Account checkmarks fixed.
  - Registered all 12 new runtime modules as `hardFail: true` in `scripts/drift-check.ts` and added 21 unit/contract tests (`theme-migration-contract`, `theme-validation`, `theme-color-math`, `theme-storage`). Remote `npm run db:migrate` (`0014` & `0015`) pending explicit user approval.
  - ADR/Spec/Plan/Handover: `docs/adr/0006-user-color-theme-persistence.md` | `docs/superpowers/specs/2026-12-22-user-color-theme-design.md` | `docs/superpowers/plans/2026-12-22-user-color-theme.md` | `docs/handovers/2026-12-22-user-color-theme.md`
  - Verification: `npm run drift:check` (`0` violations, `All 9 *-design.md spec(s) have matching plan files`, `2` legacy warnings), `npm test` (`134` passed, `0` failed, `3` env-gated skipped in `rls.test.ts`), `npm run lint` (`0` errors), `npm run build:check` (`0` errors), `npm run build` (passed).

- `fix(db)`: add `0014` subtransaction idempotency guard for `create_transfer` (`P3-1`, `ADR-0005`, Option C)
  - Created `supabase/migrations/0014_create_transfer_idempotency_guard.sql` (leaving immutable `0012_transactional_ledger_rpcs.sql` untouched) preserving the exact 7-parameter signature, `SECURITY DEFINER`, `SET search_path = ''`, `auth.uid()`, `'NaN'::numeric` guard, schema-qualified names, and `REVOKE ALL` / `GRANT EXECUTE TO authenticated`.
  - Preserved pre-lock `EXISTS` (safe after wallet archiving / soft delete) and wrapped `FOR UPDATE` locking, post-lock `EXISTS` re-check, `Transfer` category lookup/insert, both `UPDATE public.accounts`, and `INSERT INTO public.transactions` inside one `BEGIN ... EXCEPTION WHEN unique_violation` block returning `already_exists: true` only when `p_out_tx_id` is owned by `v_user_id` (`RAISE;` otherwise).
  - Added `src/lib/__tests__/create-transfer-migration.test.ts` (`2` positional contract tests); zero TypeScript runtime files modified. Remote `npm run db:migrate` pending explicit user approval + non-prod 2-connection smoke test.
  - ADR/Spec/Plan/Handover: `docs/adr/0005-create-transfer-idempotency-guard.md` | `docs/superpowers/specs/2026-12-22-create-transfer-idempotency-guard-design.md` | `docs/superpowers/plans/2026-12-22-create-transfer-idempotency-guard.md` | `docs/handovers/2026-12-22-create-transfer-idempotency-guard.md`
  - Verification: `npm run drift:check` (`0` violations, `All 8 *-design.md spec(s) have matching plan files`, `2` legacy warnings), `npm test` (`113` passed, `0` failed, `3` env-gated skipped in `rls.test.ts`), `npm run lint` (`0` errors), `npm run build:check` (`0` errors).

- `docs(readme)`: align `README.md` with current stack, hybrid DB, migrations, tests, and repo layout (`P2-4`, Option A)
  - Updated badges, Tech Stack (`Next.js 16.3.1`, `React 19.2.8`, `src/proxy.ts`, `motion`, Zustand v5, Zod v4, `Asia/Jakarta` + cents helpers, hybrid Drizzle `withAuthDb` + `@supabase/ssr`/SQL RPCs `0001`–`0013`), and Soft Deletes (`recurring_bills`).
  - Documented `Node.js 20.6+`, `:5432` (migrations) vs `:6543` (Vercel/serverless runtime), `npm run db:migrate` (explicit warning against `npm run db:push`), current `npm test` / `drift:check` / `test:rls*` commands, `capacitor-web/offline.html` + stale APK rebuild notice, `/login` Demo Account note (no password literals), live repo tree, and factual `"private": true` / no `LICENSE` status.
  - Cleared stale `P1-2` "apply `0013`" note in `docs/audit-remaining-issues.md` and left `package.json` and `.env.example` untouched.
  - Spec/Plan/Handover: `docs/superpowers/specs/2026-12-22-p2-4-readme-sync-design.md` | `docs/superpowers/plans/2026-12-22-p2-4-readme-sync.md` | `docs/handovers/2026-12-22-p2-4-readme-sync.md`
  - Verification: stale `grep` (`0` hits), `db:push` (`warning line 209 only`), referenced paths exist (`OK`), `npm run drift:check` (`0` violations, `All 7 *-design.md spec(s) have matching plan files`, `2` legacy warnings).

- `fix(store)`: use integer-cents arithmetic in optimistic reducers (`P2-1`, Option A)
  - Added file-local `shiftMoney` helper using `toCents()` in `src/lib/store/optimistic-reducers.ts` (`243` -> `234 LOC`, `hardFail: true`) across `applyAddTransaction`, `applySettleTransaction`, and `applyDeleteTransaction` to eliminate IEEE-754 float drift on decimal inputs.
  - Added float-drift regression test in `src/lib/__tests__/app-store.test.ts` (`0.1 + 0.2 === 0.3`, settle, and delete).
  - Verification: `npm run drift:check` (`0` violations, `2` legacy warnings), `npm test` (`111` passed, `0` failed, `3` env-gated skipped in `rls.test.ts`), `npm run lint` (`0` errors), `npm run build:check` (`0` errors).

- `refactor(transactions)`: split `src/app/actions/transactions.ts` into `query-helpers.ts`, `transaction-reads.ts`, and slim coordinator (`P2-3`, Round 1)
  - Created `src/lib/transactions/query-helpers.ts` (`40 LOC`: `normalizeAccountLabel`, `toDeterministicUuid`, `sanitizeSearch`) and `src/lib/transactions/transaction-reads.ts` (`145 LOC`: `getTransactionsInClient`, `getTransactionCountsInClient`, `getTransactionsForExportInClient`, `getTransactionByIdInClient`).
  - Slimmed `src/app/actions/transactions.ts` (`417` -> `220 LOC`) with file-local `requireAuth()`, preserving all 12 exported Server Actions and `FinancialHealthResult` re-export unchanged (zero caller edits outside contract test).
  - Added `src/lib/__tests__/query-helpers.test.ts` (`3` tests) and repointed `src/lib/__tests__/capacitor-offline-contract.test.ts` to inspect `getTransactionsInClient` in `transaction-reads.ts`.
  - Registered `query-helpers.ts`, `transaction-reads.ts`, and `src/app/actions/transactions.ts` as `hardFail: true` in `scripts/drift-check.ts` (only `2` legacy warnings remain: `dashboard-client.tsx`, `accounts-client.tsx`).
  - Audit/Spec/Plan/Handover: `docs/audit-transactions-actions.md` | `docs/superpowers/specs/2026-12-22-split-transactions-actions-design.md` | `docs/superpowers/plans/2026-12-22-split-transactions-actions.md` | `docs/handovers/2026-12-22-split-transactions-actions.md`
  - Verification: `npm run drift:check` (`0` violations, `2` legacy warnings), `npm test` (`110` passed, `0` failed, `3` env-gated skipped in `rls.test.ts`), `npm run lint` (`0` errors), `npm run build:check` (`0` errors), `npm run build` (passed).

- `fix(capacitor,transactions)`: remove legacy `getTransactions` column fallback and add tracked Capacitor `errorPath` offline screen (`P2-2`)
  - Created tracked, self-contained `capacitor-web/offline.html` (`114 LOC`, zero external assets, emerald-500 theme + dark mode, `"Unable to connect"` copy covering offline and HTTP errors, `Try Again` calling `window.location.replace('https://voney-money-manager.vercel.app/')` + `online` listener).
  - Updated `capacitor.config.ts` to `webDir: 'capacitor-web'` and `server.errorPath: 'offline.html'`, keeping `server.url` and `cleartext: false`, and replaced the misleading `next export` comment.
  - Deleted obsolete `is_settled` / `scope` fallback (`PGRST204` / `42703` / `fallbackQuery`) in `src/app/actions/transactions.ts` (`getTransactions`, `const` destructuring, retaining `if (error) throw error;`).
  - Intentionally kept public Demo Account card (`src/app/(auth)/login/page.tsx`, `scripts/seed-demo.ts`, `scripts/copy-demo-account.ts`) per decision `1 = C`. Android APK picks up `offline.html` + `errorPath` on next `npx cap sync android` + APK rebuild.
  - Added `src/lib/__tests__/capacitor-offline-contract.test.ts` (`3` tests).
  - Spec/Plan/Handover: `docs/superpowers/specs/2026-12-22-p2-2-fallback-cleanup-capacitor-offline-design.md` | `docs/superpowers/plans/2026-12-22-p2-2-fallback-cleanup-capacitor-offline.md` | `docs/handovers/2026-12-22-p2-2-fallback-cleanup-capacitor-offline.md`
  - Verification: `git check-ignore -v capacitor-web/offline.html` (exit `1`, not ignored), `npm run drift:check` (`0` violations), `npm test` (`107` passed, `0` failed, `3` env-gated skipped in `rls.test.ts`), `npm run lint` (`0` errors), `npm run build:check` (`0` errors), `npm run build` (passed).

## [2026-12-20]

- `fix(validation,actions)`: centralize Zod v4 Server Action validation and surface discarded `{ error }` returns (`P1-1`)
  - Created `src/lib/validations/category.ts` (`categorySchema`, `categoryIdSchema`, `reorderCategoriesSchema`, `CategoryInput`) and extended `account.ts` (trimmed `name`, optional `balance`, `updateAccountSchema` omitting `balance`, `reorderAccountsSchema`, `adjustBalanceSchema`), `transaction.ts` (`YYYY-MM-DD` `transaction_date`, `createTransferSchema` accepting `offline_tr_<uuid>`), and `auth.ts` (`updateProfileSchema`).
  - Rewired `src/app/actions/categories.ts` (all 4 mutations validated via Zod, `deleteCategory` lookup error check, `reorderCategories` `Promise.all` error check, replaced dead `revalidatePath('/categories')` with `'/'` and `'/transactions'`), `transactions.ts` (`createTransfer`), `accounts.ts` (`createAccount`, `adjustAccountBalance`, `reorderAccounts` error check), and `auth.ts` (`updateUserProfile` + `auth.updateUser` `{ error }` check).
  - Added `src/lib/__tests__/p1-validations.test.ts` (`5` tests).
  - Spec/Plan/Handover: `docs/superpowers/specs/2026-12-20-server-action-validation-errors-design.md` | `docs/superpowers/plans/2026-12-20-server-action-validation-errors.md` | `docs/handovers/2026-12-20-server-action-validation-errors.md`
  - Verification: `grep -rn "revalidatePath('/categories')" src/` (`clean`), `npm run drift:check` (`0` violations), `npm test` (`104` passed, `0` failed, `3` env-gated skipped in `rls.test.ts`), `npm run lint` (`0` errors), `npm run build:check` (`0` errors), `npm run build` (passed).

## [2026-12-19]

- `feat(accounts,budgets,recurring)`: standardize `deleted_at` soft-deletes and archive-only account deletion (`ADR-0004`, Option B)
  - Added `supabase/migrations/0013_archived_account_ledger_support.sql` replacing `public.update_transaction` (identical signature, zero `p_user_id`, full `ADR-0001` hardening) to permit keeping or reversing `v_old_tx.account_id` when archived while rejecting reassignment into a different archived account.
  - Added `src/lib/accounts/account-label.ts` (`8 LOC`) and `src/lib/accounts/delete-account-tx.ts` (`71 LOC`), and relaxed `isNull(accounts.deletedAt)` strictly on balance updates in `settleTransactionInTx` and `deleteTransactionInTx` (`createTransactionInTx` unchanged).
  - Rewired `deleteAccount` to `withAuthDb` + `deleteAccountInTx` (locking active accounts `FOR UPDATE`, guarding last active account, soft-deleting active `recurring_bills`, preserving `transactions`, revalidating `/recurring`), converted `deleteBudget` and `deleteRecurringBill` to soft-delete, added `.is("deleted_at", null)` to `updateAccount`, `reorderAccounts`, `updateBudget`, `assertAccountOwnership`, `getRecurringBills`, and `updateRecurringBill`, and made `getRecurringBills` throw on DB error.
  - Applied `formatAccountDisplayName` across `getTransactions`, `getTransactionsForExport`, `dashboard-queries.ts`/`dashboard-formatters.ts` (`recentTxRows`/`mapRecentTransactions`), and `budget-analytics.ts`; preserved archived `<option>` in `src/app/(main)/transactions/[id]/edit/page.tsx`; updated archive warning copy + non-zero balance notice in `src/components/accounts-client.tsx`; registered both new helpers in `scripts/drift-check.ts` (`hardFail: true`).
  - Added `archived-account-migration.test.ts` (`3`), `account-label.test.ts` (`2`), `delete-account-tx.test.ts` (`3`), and `tx-writes-archived.test.ts` (`1`).
  - Spec/ADR/Plan: `docs/adr/0004-soft-delete-archive-accounts.md` | `docs/superpowers/specs/2026-12-19-soft-delete-archive-accounts-design.md` | `docs/superpowers/plans/2026-12-19-soft-delete-archive-accounts.md` | `docs/handovers/2026-12-19-soft-delete-archive-accounts.md`
  - Verification: `npm run drift:check` (`0` violations), `npm test` (`99` passed, `0` failed, `3` env-gated skipped in `rls.test.ts`), `npm run lint` (`0` errors), `npm run build:check` (`0` errors), `npm run build` (passed).

## [2026-12-18]

- `refactor(offline,store,test)`: extract DI seams, fix offline/store bugs, migrate legacy tests, and gate destructive RLS tests (`ADR-0003`, Option B)
  - Decomposed `src/lib/offline-sync.ts` (`508` -> `108 LOC`) into `src/lib/offline-sync/{types,queue-storage,sync-runner}.ts` (`<= 250 LOC`); fixed retry-burn loop via per-pass `attemptedTxIds`/`attemptedTrIds`, preserved corrupt JSON in `${key}_corrupt_backup`, switched fallback transfer IDs to `offline_tr_${generateUuid()}`, and checked `activeSyncPromise` before `isOnline()` in `syncOfflineQueue()`.
  - Decomposed `src/lib/store/use-app-store.ts` (`463` -> `63 LOC`) into `src/lib/store/{store-types,optimistic-reducers,rehydrate-reducer}.ts` (`<= 250 LOC`); preserved `dashboardTotalBalance === null`, guarded `optimisticSettleTransaction` against double-settle, marked rehydrated items `affectsCache: false`, and shared `buildTransferCachePair`.
  - Added deterministic `tsx --test` suites (`offline-sync-storage.test.ts` `6`, `offline-sync-runner.test.ts` `6`, `app-store.test.ts` `6`), migrated `auth-validation.test.ts` (`17`) and `financial-health.test.ts` (`5`, pinned `referenceDate`) to `node:test`, gated `rls.test.ts` Tests 2 & 3 behind `SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS === '1'`, and added `test:rls:anon` & `test:rls` scripts in `package.json`.
  - Registered all 8 new/slimmed modules in `scripts/drift-check.ts` (`hardFail: true`) and updated `docs/architecture-system-invariants.md` (god-file list + accurate non-backoff retry wording).
  - Spec/ADR/Plan: `docs/adr/0003-offline-sync-store-testability.md` | `docs/superpowers/specs/2026-12-18-offline-sync-store-testability-design.md` | `docs/superpowers/plans/2026-12-18-offline-sync-store-testability.md` | `docs/handovers/2026-12-18-offline-sync-store-testability.md`
  - Verification: `npm run drift:check` (`0` violations), `npm test` (`90` passed, `0` failed, `3` env-gated skipped in `rls.test.ts`), `npm run test:rls:anon` (`1` passed live), `npm run lint` (`0` errors), `npm run build:check` (`0` errors), `npm run build` (passed).

- `feat(db,actions)`: implement Hybrid Drizzle ORM architecture (`ADR-0002`, Option 2 / Scope 3)
  - Configured Supavisor-safe pooling in `src/lib/db/pool-options.ts` and `src/lib/db/index.ts` (`prepare: false`, `max: 3`, `idle_timeout: 20`, `connect_timeout: 15`, lazy `getDb()` + non-prod HMR singleton) and added `src/lib/db/auth-db.ts` (`withAuthDb` setting transaction-local `authenticated` role + JWT claims for native RLS).
  - Extracted shared transfer/category/active-tx predicates (`src/lib/db/predicates.ts`) and unified monthly cashflow aggregator (`src/lib/db/monthly-summary.ts`).
  - Migrated `createTransaction`, `settleTransaction`, `deleteTransaction` (`src/app/actions/transactions.ts`) and `adjustAccountBalance` (`src/app/actions/accounts.ts`) to atomic single-transaction Drizzle writes via `src/lib/transactions/{balance-math,tx-writes}.ts` and `src/lib/accounts/adjust-balance-tx.ts`, adding `.is("deleted_at", null)` guards on `getAccounts()` and `deleteAccount()`.
  - Migrated `getDashboardData` (`src/app/actions/dashboard.ts`), `getMonthSummary` & `getMonthFinancialHealth` (`src/app/actions/transactions.ts`), and `getBudgets` & `getBudgetDetail` (`src/app/actions/budgets.ts`) to typed SQL aggregations via `src/lib/db/{budget-mappers,dashboard-formatters,dashboard-queries,dashboard-analytics,health-analytics,budget-analytics}.ts` (all `<= 250 LOC`).
  - Added `withAuthDb` cross-tenant RLS test (`src/lib/__tests__/rls.test.ts`), enforced `@/lib/db` import ban in `src/app`/`src/components` + LOC limits in `scripts/drift-check.ts`, and updated `AGENTS.md`, `docs/architecture-system-invariants.md`, and `docs/SESSION_STATE.md`.
  - Spec/ADR/Plan: `docs/adr/0002-hybrid-drizzle-architecture.md` | `docs/superpowers/specs/2026-12-18-hybrid-drizzle-design.md` | `docs/superpowers/plans/2026-12-18-hybrid-drizzle-architecture.md` | `docs/handovers/2026-12-18-hybrid-drizzle-architecture.md`
  - Verification: `npm run drift:check` (`0` violations), `npm run test:smoke` (`11` passed), `npm test` (`52` passed, `0` failed, `3` env-gated skipped in `rls.test.ts`), `npm run lint` (`0` errors), `npm run build:check` (`0` errors), `npm run build` (passed).

- `chore(workflow)`: adapt `vrello-up` agentic governance, drift prevention, and session continuity stack for Voney (`125b585`)
  - Updated `AGENTS.md` (and linked `GEMINI.md -> AGENTS.md`) with mandatory session-start protocol, planning-only mode, planning checkpoints (`Draft -> Show -> Ask -> Wait -> Proceed`), architectural/business reasoning gates, and Voney's Supabase SSR/RLS stack invariants.
  - Added `docs/SESSION_STATE.md`, `docs/business-context.md`, `docs/adr/README.md`, `docs/adr/0001-harden-increment-account-balance.md`, updated `docs/superpowers/specs/README.md` & `docs/superpowers/plans/README.md`, and created `CHANGELOG.md`.
  - Added `scripts/drift-check.ts` and `package.json` scripts (`drift:check`, `build:check`, `typecheck`, `test:smoke`).

- `fix(security)`: harden balance/ledger RPCs, auth redirects, service worker caching, React hooks, and Jakarta dates (`b7410dc`)
  - Created `supabase/migrations/0011_harden_increment_account_balance.sql` (2-arg `auth.uid()` RPC, `'NaN'::numeric` guard, `deleted_at IS NULL`, `PUBLIC`/`anon`/`service_role` revoked) and extracted `src/lib/accounts/adjust-balance.ts`.
  - Created `supabase/migrations/0012_transactional_ledger_rpcs.sql` (`create_transfer`, `pay_recurring_bill`, `update_transaction` atomic RPCs) and `src/lib/transactions/ledger-rpcs.ts`, updating `src/app/actions/transactions.ts` and `src/app/actions/recurring.ts`.
  - Fixed all 5 `react-hooks/set-state-in-effect` ESLint errors via `src/lib/hooks/use-offline-queue-count.ts`, `useSyncExternalStore`, and `<Suspense>`-wrapped `useSearchParams`.
  - Added `sanitizeRedirectPath` in `src/lib/auth/redirect.ts` (wired into `src/app/auth/callback/route.ts`) and restricted `public/sw.js` (`voney-static-v2`) to same-origin static assets with `CLEAR_USER_CACHES` purge on sign-out.
  - Centralized `Asia/Jakarta` calendar helpers in `src/lib/utils.ts` and replaced server-UTC date calculations across actions, store, pages, and components.
  - Spec/ADR: `docs/adr/0001-harden-increment-account-balance.md` (`docs/superpowers/specs/2026-12-18-harden-increment-account-balance-adr.md`) | Plans: `docs/superpowers/plans/2026-12-18-harden-increment-account-balance.md`, `docs/superpowers/plans/2026-12-18-handover-backlog-hardening.md`
  - Verification: `npm test` (`38` passed, `0` failed, `2` env-gated skipped in `rls.test.ts`), `npx tsc --noEmit` (`0` errors), `npm run lint` (`0` errors, `0` warnings), `npm run build` (passed).
