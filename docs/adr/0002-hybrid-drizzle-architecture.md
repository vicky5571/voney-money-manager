# ADR-0002: Hybrid Drizzle ORM Architecture (`withAuthDb`)

- **Date:** 2026-12-18
- **Status:** Accepted & Implemented Locally (Vercel `DATABASE_URL` `:6543` + remote `db:migrate` pending deploy)
- **Related Spec:** [2026-12-18-hybrid-drizzle-design.md](../superpowers/specs/2026-12-18-hybrid-drizzle-design.md)
- **Related Plan:** [2026-12-18-hybrid-drizzle-architecture.md](../superpowers/plans/2026-12-18-hybrid-drizzle-architecture.md)
- **Related Handover:** [2026-12-18-hybrid-drizzle-architecture.md](../handovers/2026-12-18-hybrid-drizzle-architecture.md)

---

## 1. Context & Problem

From the initial commit (`b9c9e09`), Voney scaffolded Drizzle ORM (`src/lib/db/index.ts`, `src/lib/db/schema.ts`, `drizzle.config.ts`) while writing all Server Actions against `@supabase/ssr` PostgREST (`supabase.from(...)`) and executing SQL migrations via `scripts/migrate.ts`. That left two concrete problems:

1. **Remaining non-atomic writes & raw-row JS aggregations:** While `b7410dc` (`0011`/`0012`) moved `increment_account_balance`, `create_transfer`, `pay_recurring_bill`, and `update_transaction` into atomic PostgreSQL RPCs, four mutations (`createTransaction`, `settleTransaction`, `deleteTransaction`, `adjustAccountBalance`) still execute two separate PostgREST/RPC calls, and `getDashboardData` / `getBudgets` / `getMonthSummary` fetch raw monthly rows and sum amounts in Node.js with duplicated `isTransfer`/`getCatScope` logic.
2. **Unsafe unused Drizzle client:** `src/lib/db/index.ts` calls `postgres(process.env.DATABASE_URL!)` with default `prepare: true` (which fails on Supabase Supavisor transaction pooling, `port 6543`) and connects as the `postgres` owner role (`BYPASSRLS`), bypassing Supabase Row-Level Security if queried directly.

---

## 2. Options Considered & Trade-Off Matrix

### Option 1 — Pure `@supabase/ssr` + SQL RPCs (Drop Drizzle Runtime)
- Keep all queries on `@supabase/ssr` PostgREST + generated `Database` types, move remaining multi-step writes into new SQL RPCs, and delete `src/lib/db/index.ts` + `drizzle-orm` runtime code.
- *Pros:* Zero Postgres TCP/TLS cold starts on Vercel, no `DATABASE_URL` needed in Vercel runtime, fastest 1-RTT writes via SQL RPCs, parallel HTTP reads in `Promise.all`.
- *Cons:* User explicitly wants Drizzle ORM for TypeScript transactional mutations and typed SQL analytics; pushes more logic into PL/pgSQL.

### Option 2 — Hybrid Drizzle (`withAuthDb` RLS Wrapper) + `@supabase/ssr` Auth & `0011`/`0012` RPCs (Chosen — Scope 3)
- Configure `src/lib/db/index.ts` for Supavisor `:6543` (`prepare: false`, `max: 3`, HMR singleton) and enforce RLS inside `withAuthDb(userId, tx => ...)` using transaction-local `set_config('role', 'authenticated', true)` + JWT claims.
- Use Drizzle `withAuthDb` for the 4 remaining 2-step mutations (`createTransaction`, `settleTransaction`, `deleteTransaction`, `adjustAccountBalance`) and heavy analytical reads (`getDashboardData`, `getMonthSummary`, `getMonthFinancialHealth`, `getBudgets`, `getBudgetDetail`). Keep Auth, simple CRUD, and `0011`/`0012` RPCs on `@supabase/ssr`.
- *Pros:* Eliminates remaining partial-write windows via TypeScript `db.transaction()`, consolidates personal/business monthly SQL aggregations (`SUM`/`GROUP BY`) with `toCents`/`fromCents`, preserves RLS via `withAuthDb`, and avoids discarding `0011`/`0012` RPCs or rewriting simple CRUD.
- *Cons:* Requires `DATABASE_URL` (`:6543`) in Vercel runtime env, incurs Postgres TCP/TLS cold starts + `prepare: false` on Drizzle paths, and serializes queries inside `withAuthDb` on a single transaction socket.

### Option 3 — Full Drizzle Migration Across All Server Actions
- Rewrite all ~2,271 lines of Server Actions onto Drizzle and replace `0011`/`0012` RPCs with `db.transaction()`.
- *Pros:* Single runtime query API everywhere.
- *Cons:* High regression risk across untested CRUD actions, replaces 1-RTT `0012` RPCs (`create_transfer`, `pay_recurring_bill`, `update_transaction`) with slower multi-RTT WAN `db.transaction()` calls holding `FOR UPDATE` locks longer, and still requires `scripts/migrate.ts` for RLS/triggers.

| Dimension | Option 1 (`@supabase/ssr` Only) | Option 2 (Hybrid Drizzle — Chosen) | Option 3 (Full Drizzle) |
| :--- | :--- | :--- | :--- |
| **Operational Continuity / Rollback** | High (no new runtime env vars) | Moderate (`DATABASE_URL` required in Vercel; `0011`/`0012` intact) | Low (rewrites working RPCs + CRUD) |
| **Complexity & Migration Risk** | Low | Moderate (scoped to 4 writes + analytics reads) | High (~2,271 LOC rewrite) |
| **Data Integrity & RLS** | Enforced by PostgREST JWT + RPCs | Enforced by `withAuthDb` (`set_config`) + `0011`/`0012` RPCs | Must enforce `withAuthDb` across every query |
| **Serverless Latency (`:6543`)** | Best cold starts & 1-RTT RPC writes | Good (`0012` stays 1-RTT; reads use compact SQL aggregates) | Worse on multi-RTT writes & cold starts |

---

## 3. Decision & Architectural Invariants

**Chosen:** **Option 2 (Hybrid Drizzle, Scope 3)**.

This establishes the following architectural invariants:

1. **No raw `db` in Server Actions or UI:** Every runtime Drizzle query/transaction must execute through `withAuthDb(userId, tx => ...)` (`src/lib/db/auth-db.ts`), which validates `userId` UUID format and applies transaction-local `set_config('role', 'authenticated', true)`, `request.jwt.claim.sub`, and `request.jwt.claims`.
2. **Supavisor `:6543` safe pool options:** `src/lib/db/index.ts` must configure `{ prepare: false, max: 3, idle_timeout: 20, connect_timeout: 15 }` and cache the `postgres` client on `globalThis` outside production.
3. **`supabase/migrations/*.sql` stays authoritative:** Never run `drizzle-kit push` (`npm run db:push`); keep `src/lib/db/schema.ts` synchronized manually with SQL migrations.
4. **Module granularity (`<= 250 LOC`):** New Drizzle helper modules (`pool-options.ts`, `auth-db.ts`, `predicates.ts`, `monthly-summary.ts`, `balance-math.ts`, `tx-writes.ts`, `adjust-balance-tx.ts`, `budget-mappers.ts`, `dashboard-analytics.ts`, `budget-analytics.ts`) must each stay `<= 250 LOC`.
5. **Decimal & idempotency safety:** Convert Drizzle `decimal(12,2)` strings via `toCents`/`fromCents`/`sumAmounts` (`@/lib/utils`), and handle duplicate client transaction `id` values via `.onConflictDoNothing({ target: transactions.id })` + ownership check (never catch unique violations mid-transaction without a savepoint, which would leave Postgres in aborted state `25P02`).

---

## 4. Consequences & Rollout Constraints

- **Vercel Environment Prerequisite:** Add `DATABASE_URL` (Supavisor `:6543`) to Vercel runtime environment variables before deploying any Drizzle-backed Server Action.
- **Coordinated Migration Prerequisite:** Pending migrations `0011` and `0012` from `b7410dc` still require `npm run db:migrate` alongside deploying the app to production.
- **Accepted Technical Debt:** Simple CRUD (`categories.ts`, `recurring.ts` CRUD, `accounts.ts` CRUD, `budgets.ts` CUD, `transactions.ts` paginated queries) remains on `@supabase/ssr`, and the existing `isTransferRecord` JS helper remains only for client/Zustand optimistic paths while SQL uses `notTransferSql` (`src/lib/db/predicates.ts`).



