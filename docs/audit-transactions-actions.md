# Diagnostic Audit: `src/app/actions/transactions.ts`

- **Date:** 2026-12-22
- **Baseline Commit:** `f5d223f` (branch `vicky`)
- **Current Size:** `416` lines (`417` in `scripts/drift-check.ts`, tracked legacy god-file warning)
- **Status:** Pre-Refactor Audit (Zero Code Modified)

---

## 1. Line Map & Mixed Responsibilities (`416 LOC`)

| Line Range | Symbols | Responsibility | Target Module |
| :--- | :--- | :--- | :--- |
| `26–41` | `normalizeAccountLabel` | Formats joined `accounts.name` via `formatAccountDisplayName` | `src/lib/transactions/query-helpers.ts` |
| `46–55` | `toDeterministicUuid` | SHA-256 deterministic UUID v4-shaped generator for offline transfers | `src/lib/transactions/query-helpers.ts` |
| `58–63` | `sanitizeSearch` | Trims, caps at 50 chars, escapes `%`, `_`, `\` for PostgREST `ilike` | `src/lib/transactions/query-helpers.ts` |
| `65–120` | `getTransactions` | Paginated PostgREST read + filters + `normalizeAccountLabel` | `src/lib/transactions/transaction-reads.ts` |
| `152–188` | `getTransactionCounts` | Parallel `income`/`expense` PostgREST head-count queries | `src/lib/transactions/transaction-reads.ts` |
| `208–252` | `getTransactionsForExport` | Unpaginated PostgREST export read + `normalizeAccountLabel` | `src/lib/transactions/transaction-reads.ts` |
| `343–360` | `getTransactionById` | Single-row PostgREST read with `accounts ( id, name, deleted_at )` | `src/lib/transactions/transaction-reads.ts` |
| `122–150`, `190–206`, `254–341`, `362–416` | `getMonthSummary`, `getMonthFinancialHealth`, `getMonthOverview`, `createTransaction`, `settleTransaction`, `updateTransaction`, `deleteTransaction`, `createTransfer` | `"use server"` coordinator boundary (auth, Zod validation, `withAuthDb`/RPC dispatch, `revalidatePath`) | `src/app/actions/transactions.ts` (slimmed via local `requireAuth()`) |

---

## 2. Repeated Boilerplate & Findings

1. **Auth boilerplate repeated `11` times (~`55 LOC`):** Every action except `getMonthOverview` duplicates the identical `createClient()` → `supabase.auth.getUser()` → `if (!user) throw new Error("Not authenticated")` block. Extracting a file-local `requireAuth()` keeps behavior identical while cutting boilerplate.
2. **Untested pure helpers:** `normalizeAccountLabel`, `toDeterministicUuid`, and `sanitizeSearch` live privately inside a `"use server"` file, so they cannot be imported or unit-tested directly under `tsx --test`.
3. **Separate non-blocking finding (deferred — do NOT alter in this refactor):** `getTransactionCounts` (`lines 178–181`) discards `{ error }` on its two `Promise.all` count queries. Keeping this refactor strictly behavior-preserving avoids silent behavior changes; track it separately if desired.
4. **Target post-refactor sizes (all `<= 250 LOC`):**
   - `src/lib/transactions/query-helpers.ts`: `~40 LOC`
   - `src/lib/transactions/transaction-reads.ts`: `~140 LOC`
   - `src/app/actions/transactions.ts`: `~175 LOC` (promoted from `hardFail: false` warning to `hardFail: true` in `scripts/drift-check.ts`).

