# Architecture Decision Records (ADRs) — Voney

Sequential record of non-obvious architectural, security, and data-model decisions.

## Naming Convention

```text
NNNN-<kebab-case-slug>.md
```

Example: `0001-harden-increment-account-balance.md`

## Required ADR Structure

1. **Metadata**: Date, Status (`Proposed` / `Accepted` / `Superseded`), Related Spec / Plan.
2. **Context & Business/Operational Problem**: Technical constraint and real-world failure mode or operational cost.
3. **Options Considered (Minimum 2–3)**: Viable options with pros, cons, and trade-off evaluation (continuity, complexity, data integrity).
4. **Decision & Explicit Consequences**: Chosen option, resulting architectural invariants, accepted technical debt, and rollout/deployment constraints.

## Index

| ADR | Date | Title | Status |
| :--- | :--- | :--- | :--- |
| [0001](./0001-harden-increment-account-balance.md) | 2026-12-18 | Harden `increment_account_balance` RPC & Remove Non-Atomic Fallback | Accepted & Implemented Locally (Migration `0011` pending remote deploy) |
| [0002](./0002-hybrid-drizzle-architecture.md) | 2026-12-18 | Hybrid Drizzle ORM Architecture (`withAuthDb`) | Accepted & Implemented Locally (Vercel `DATABASE_URL` `:6543` + remote `db:migrate` pending deploy) |
| [0003](./0003-offline-sync-store-testability.md) | 2026-12-18 | Zero-Dependency DI Seams, Offline/Store Bug Fixes & Gated RLS Test Execution | Accepted & Implemented Locally (Non-prod 2-user `test:rls` pending staging DB) |
| [0004](./0004-soft-delete-archive-accounts.md) | 2026-12-19 | Consistent Soft-Delete (`deleted_at`) & Archive-Only Account Deletion | Accepted & Implemented Locally (Migration `0013` pending remote deploy) |
| [0005](./0005-create-transfer-idempotency-guard.md) | 2026-12-22 | `create_transfer` Subtransaction Idempotency Guard (`0014`) | Accepted & Implemented Locally (Migration `0014` pending remote `db:migrate`) |
| [0006](./0006-user-color-theme-persistence.md) | 2026-12-22 | User-Customizable Brand Color Theme with Local-First Cache & DB Sync (`0015`) | Accepted (Planned — Ready for Implementation; `0015` not yet coded) |
