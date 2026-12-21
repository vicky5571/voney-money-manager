# Split `src/app/actions/transactions.ts` Design Specification

- **Date:** 2026-12-22
- **Status:** Implemented Locally
- **Audit:** [audit-transactions-actions.md](../../audit-transactions-actions.md)
- **Related Plan:** [2026-12-22-split-transactions-actions.md](../plans/2026-12-22-split-transactions-actions.md)
- **Related Handover:** [2026-12-22-split-transactions-actions.md](../../handovers/2026-12-22-split-transactions-actions.md)

---

## 1. Executive Summary & Goal

First Strangler Pattern split for `P2-3` ([audit-remaining-issues.md](../../audit-remaining-issues.md)): decompose `src/app/actions/transactions.ts` (`416 LOC`, tracked legacy god-file warning in `scripts/drift-check.ts`) into three focused, `<= 250 LOC` modules with **zero behavioral changes**, **zero UI/caller import changes**, and direct unit tests for the extracted pure helpers.

**No ADR required:** Follows the established `ADR-0002` / `src/lib/transactions/` extraction pattern (`ledger-rpcs.ts`, `balance-math.ts`, `tx-writes.ts`).

---

## 2. UX Flow

- **No user-facing changes.** All 12 exported Server Action functions and `export type { FinancialHealthResult }` keep identical signatures, validation rules, error messages, return shapes, and `revalidatePath` calls.

---

## 3. SSOT Schema / Type Changes

- **`src/lib/db/schema.ts` & `src/lib/validations/`:** **No changes.**

---

## 4. SQL Migration / RLS / RPC Contracts

- **Database migrations:** **None.** All PostgREST queries continue scoping to `.eq("user_id", userId).is("deleted_at", null)`; all Drizzle writes/analytics continue running via `withAuthDb`.

---

## 5. Pure Logic & Module Signatures (`src/lib/transactions/`)

### 5.1 `src/lib/transactions/query-helpers.ts` (`<= 60 LOC`)
- `export function normalizeAccountLabel<T>(row: T): T`
- `export function toDeterministicUuid(input: string): string`
- `export function sanitizeSearch(raw?: string): string | null`

### 5.2 `src/lib/transactions/transaction-reads.ts` (`<= 170 LOC`)
```ts
type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;
```
- `export async function getTransactionsInClient(supabase: SupabaseServerClient, userId: string, params: { page?: number; limit?: number; type?: "income" | "expense"; search?: string; month?: number; year?: number })`
- `export async function getTransactionCountsInClient(supabase: SupabaseServerClient, userId: string, search?: string, month?: number, year?: number)`
- `export async function getTransactionsForExportInClient(supabase: SupabaseServerClient, userId: string, params: { month?: number; year?: number; type?: "income" | "expense"; search?: string })`
- `export async function getTransactionByIdInClient(supabase: SupabaseServerClient, userId: string, id: string)`

### 5.3 `src/app/actions/transactions.ts` (`<= 210 LOC`, thin `"use server"` coordinator)
- Local `requireAuth()` returning `{ supabase, user }` (identical `createClient()` → `getUser()` → `if (!user) throw new Error("Not authenticated")` semantics).
- Retains all 12 exported Server Actions + `export type { FinancialHealthResult }` unchanged, delegating reads to `transaction-reads.ts` and `toDeterministicUuid` to `query-helpers.ts`.

---

## 6. Failure & Recovery Modes

- **Strict behavior preservation:** Errors from Supabase/Drizzle/Zod/RPCs propagate identically to before.
- **Unchanged contract test:** `src/lib/__tests__/capacitor-offline-contract.test.ts` inspects `export async function getTransactions(` .. `export async function getMonthSummary(` in `src/app/actions/transactions.ts` for absence of `PGRST204`/`42703`/`fallbackQuery` and presence of `if (error) throw error;`.
  - **CRITICAL TRAP:** That contract test (`capacitor-offline-contract.test.ts:31-41`) asserts `/if\s*\(\s*error\s*\)\s*throw\s+error\s*;/` *inside* `getTransactions` in `src/app/actions/transactions.ts`! So when `getTransactions` delegates to `getTransactionsInClient`, `capacitor-offline-contract.test.ts` must either be updated to inspect `src/lib/transactions/transaction-reads.ts` (preferred — checks the actual query block!) rather than falsely passing/failing on the thin wrapper!
- **Deferred finding:** `getTransactionCountsInClient` keeps its existing unchecked `Promise.all` `{ error }` behavior (documented in `docs/audit-transactions-actions.md`).

---

## 7. Acceptance Criteria & Non-Goals

**Acceptance Criteria:**
1. `src/lib/transactions/query-helpers.ts` (`<= 60 LOC`), `src/lib/transactions/transaction-reads.ts` (`<= 170 LOC`), and `src/app/actions/transactions.ts` (`<= 210 LOC`) all pass `scripts/drift-check.ts` with `hardFail: true`.
2. Zero caller import changes across `src/app/` and `src/components/`.
3. `src/lib/__tests__/query-helpers.test.ts` unit-tests `normalizeAccountLabel`, `toDeterministicUuid`, and `sanitizeSearch` (`tsx --test`).
4. `src/lib/__tests__/capacitor-offline-contract.test.ts` inspects `src/lib/transactions/transaction-reads.ts` so the `if (error) throw error;` assertion still guards the actual query.
5. `npm run drift:check`, `npm test`, `npm run lint`, `npm run build:check`, and `npm run build` all pass with zero warnings on `src/app/actions/transactions.ts`.

**Non-Goals:**
- Refactoring `accounts-client.tsx` or `dashboard-client.tsx` (separate subsequent rounds).
- Changing `getTransactionCounts` error handling (deferred).
- Database migrations, Zod schema changes, or UI component edits.

---

## 8. Verification Checklist

- [x] `npm run drift:check` -> `✅ No drift detected` and `transactions.ts` promoted from `⚠️` to `✅` (`hardFail: true`, `220 LOC`)
- [x] `npm test` -> `0` failures (`query-helpers.test.ts` + updated `capacitor-offline-contract.test.ts` pass; `3` env-gated skips in `rls.test.ts`)
- [x] `npm run lint` -> `0` errors
- [x] `npm run build:check` -> `0` errors
- [x] `npm run build` -> `exit 0`

