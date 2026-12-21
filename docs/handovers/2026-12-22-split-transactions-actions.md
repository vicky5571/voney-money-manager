# Handover: Split `src/app/actions/transactions.ts` (`P2-3`, Round 1)

- **Date:** 2026-12-22
- **Status:** Implemented Locally
- **Audit:** [audit-transactions-actions.md](../audit-transactions-actions.md)
- **Spec:** [2026-12-22-split-transactions-actions-design.md](../superpowers/specs/2026-12-22-split-transactions-actions-design.md)
- **Plan:** [2026-12-22-split-transactions-actions.md](../superpowers/plans/2026-12-22-split-transactions-actions.md)

---

## 1. Exact File Inventory & Purpose

### Create
- `src/lib/transactions/query-helpers.ts` — Pure helpers (`normalizeAccountLabel`, `toDeterministicUuid`, `sanitizeSearch`, `<= 60 LOC`).
- `src/lib/transactions/transaction-reads.ts` — PostgREST read query helpers taking `(supabase, userId, ...)` (`<= 170 LOC`).
- `src/lib/__tests__/query-helpers.test.ts` — Fast `node:test` unit suite for `query-helpers.ts`.

### Modify
- `src/app/actions/transactions.ts` — Slim `"use server"` coordinator (`416` -> `~190 LOC`) using local `requireAuth()`; preserves all 12 exported actions + `FinancialHealthResult` type unchanged.
- `src/lib/__tests__/capacitor-offline-contract.test.ts` — Point the `getTransactions` fallback-removal assertion at `src/lib/transactions/transaction-reads.ts` (`getTransactionsInClient`).
- `scripts/drift-check.ts` — Add `query-helpers.ts`, `transaction-reads.ts`, and promote `src/app/actions/transactions.ts` from `hardFail: false` to `hardFail: true`.
- `docs/architecture-system-invariants.md`, `docs/SESSION_STATE.md`, `CHANGELOG.md` — Sync `transactions.ts` extraction status.

---

## 2. Exact Current Code Snippets (Verbatim)

### `src/app/actions/transactions.ts:26-63` (moving to `query-helpers.ts`)
```ts
function normalizeAccountLabel<T>(row: T): T {
  const rec = row as {
    accounts?:
      | { name?: string; deleted_at?: string | null }
      | Array<{ name?: string; deleted_at?: string | null }>
      | null;
  };
  const acc = rec.accounts;
  if (!acc) return row;
  const format = (a: { name?: string; deleted_at?: string | null }) =>
    a.name ? { ...a, name: formatAccountDisplayName(a.name, a.deleted_at) } : a;
  return {
    ...row,
    accounts: Array.isArray(acc) ? acc.map(format) : format(acc),
  };
}

export type { FinancialHealthResult };

/** Generate deterministic RFC-compliant UUID from string seed (e.g. for offline transfer idempotency) */
function toDeterministicUuid(input: string): string {
  const hash = createHash("sha256").update(input).digest("hex");
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    "4" + hash.slice(13, 16),
    ((parseInt(hash.slice(16, 18), 16) & 0x3f) | 0x80).toString(16) + hash.slice(18, 20),
    hash.slice(20, 32),
  ].join("-");
}

/** Sanitize user search for PostgREST ilike: escape % _ \ and limit length to prevent DoS */
function sanitizeSearch(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().slice(0, 50);
  if (!trimmed) return null;
  return trimmed.replace(/[%_\\]/g, "\\$&");
}
```

### `src/lib/__tests__/capacitor-offline-contract.test.ts:9` & `31-41`
```ts
const TRANSACTIONS_ACTION_PATH = path.resolve(ROOT, 'src/app/actions/transactions.ts');
```
```ts
  it('removes legacy is_settled/scope column fallback from getTransactions while keeping error throw', () => {
    const src = fs.readFileSync(TRANSACTIONS_ACTION_PATH, 'utf-8');
    const start = src.indexOf('export async function getTransactions(');
    const end = src.indexOf('export async function getMonthSummary(');
    const fnBlock = src.slice(start, end);

    assert.equal(fnBlock.includes('PGRST204'), false);
    assert.equal(fnBlock.includes('42703'), false);
    assert.equal(fnBlock.includes('fallbackQuery'), false);
    assert.match(fnBlock, /if\s*\(\s*error\s*\)\s*throw\s+error\s*;/);
  });
```

### `scripts/drift-check.ts:212-238` (relevant entries)
```ts
  { file: "src/lib/transactions/tx-writes.ts", hardFail: true },
```
```ts
  // Tracked legacy god-files slated for Strangler Pattern extraction
  { file: "src/components/dashboard-client.tsx", hardFail: false },
  { file: "src/app/actions/transactions.ts", hardFail: false },
  { file: "src/components/accounts-client.tsx", hardFail: false },
```

---

## 3. Exact Change Instructions (Delete / Add Summary)

Full copy-ready code lives in [2026-12-22-split-transactions-actions.md](../superpowers/plans/2026-12-22-split-transactions-actions.md) (`Tasks 1–3`). Summary:

1. **Create `src/lib/transactions/query-helpers.ts`:** Move `normalizeAccountLabel`, `toDeterministicUuid`, and `sanitizeSearch` out of `transactions.ts` (keep `export type { FinancialHealthResult }` in `transactions.ts`).
2. **Create `src/lib/transactions/transaction-reads.ts`:** Move PostgREST query bodies for `getTransactions`, `getTransactionCounts`, `getTransactionsForExport`, and `getTransactionById` into `getTransactionsInClient`, `getTransactionCountsInClient`, `getTransactionsForExportInClient`, and `getTransactionByIdInClient`. Preserve exact query filters, `.is('deleted_at', null)`, and `getTransactionCounts` behavior.
3. **Replace `src/app/actions/transactions.ts` internals:** Introduce local `requireAuth()`, delegate the 4 reads to `transaction-reads.ts`, import `toDeterministicUuid` from `query-helpers.ts`, keep all 12 exported functions + `FinancialHealthResult` identical.
4. **Update `src/lib/__tests__/capacitor-offline-contract.test.ts`:** Slice `getTransactionsInClient`..`getTransactionCountsInClient` in `src/lib/transactions/transaction-reads.ts`.
5. **Update `scripts/drift-check.ts`:** Register `query-helpers.ts`, `transaction-reads.ts`, and `src/app/actions/transactions.ts` as `hardFail: true`; delete the legacy `hardFail: false` entry for `transactions.ts`.

---

## 4. Explicit "Do Not Touch" List

| Path | Reason |
| :--- | :--- |
| `src/components/dashboard-client.tsx`, `src/components/accounts-client.tsx` | Separate subsequent `P2-3` rounds (`1 = transactions.ts only`). |
| `src/app/(main)/**`, `src/components/**`, `src/lib/offline-sync.ts` | Zero caller import changes needed. |
| `src/lib/transactions/tx-writes.ts`, `ledger-rpcs.ts`, `balance-math.ts` | Already extracted and `<= 250 LOC`. |
| `getTransactionCounts` error handling | Strictly behavior-preserving refactor; deferred finding noted in `docs/audit-transactions-actions.md`. |
| `src/lib/store/optimistic-reducers.ts`, `README.md`, `supabase/migrations/` | Out of scope (`P2-1`, `P2-4`, `P3-1`). |
| `package.json` | Zero new dependencies allowed. |

---

## 5. Numbered Execution Order

1. **Task 1 (`query-helpers.ts` + unit tests):** Write `src/lib/__tests__/query-helpers.test.ts` (RED) → create `src/lib/transactions/query-helpers.ts` → verify pass (GREEN).
2. **Task 2 (`transaction-reads.ts` + slim `transactions.ts` + contract test):** Create `transaction-reads.ts`, slim `transactions.ts`, update `capacitor-offline-contract.test.ts` → run `query-helpers.test.ts` + `capacitor-offline-contract.test.ts`.
3. **Task 3 (Drift promotion + gates + docs):** Update `scripts/drift-check.ts`, run `npm run drift:check && npm test && npm run lint && npm run build:check && npm run build`, sync `architecture-system-invariants.md`, `SESSION_STATE.md`, `CHANGELOG.md`, and commit with `Spec:` and `Plan:` trailers.

---

## 6. Acceptance Criteria Checklist

- [x] `query-helpers.ts`, `transaction-reads.ts`, and `src/app/actions/transactions.ts` are all `<= 250 LOC` and registered `hardFail: true` in `scripts/drift-check.ts`.
- [x] `npm run drift:check` shows only `2` legacy warnings (`dashboard-client.tsx`, `accounts-client.tsx`).
- [x] Zero caller edits outside `capacitor-offline-contract.test.ts`.
- [x] `capacitor-offline-contract.test.ts` checks `transaction-reads.ts` (`getTransactionsInClient`) and passes.
- [x] `query-helpers.test.ts` passes (`3` tests, `0` failures).
- [x] `npm test` (`0` failures; `3` env-gated skips in `rls.test.ts`), `npm run lint` (`0` errors), `npm run build:check` (`0` errors), and `npm run build` (`exit 0`) all pass.

