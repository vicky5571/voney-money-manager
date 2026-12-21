# Specs Directory

Design specifications for features and architecture changes in `voney-money-manager`.

## Naming Convention

```text
YYYY-MM-DD-<feature-slug>-design.md
```

*(Note: Architecture Decision Records belong in `docs/adr/NNNN-<slug>.md`, not here.)*

## Required Sections (per spec)

1. Executive Summary & Goal
2. UX Flow (if user-facing)
3. SSOT Schema / Type Changes (`src/lib/db/schema.ts`, `src/lib/validations/`)
4. SQL Migration / RLS / RPC Contracts (`supabase/migrations/`)
5. Pure Logic Function Signatures (`src/lib/`)
6. State Machine / Failure & Recovery Modes
7. Acceptance Criteria & Non-Goals
8. Verification Checklist

## Index

| Date | Spec | Status |
| :--- | :--- | :--- |
| 2026-12-18 | [2026-12-18-harden-increment-account-balance-adr.md](./2026-12-18-harden-increment-account-balance-adr.md) *(legacy path for ADR-0001)* | Implemented Locally (DB migration pending deploy) |
| 2026-12-18 | [2026-12-18-hybrid-drizzle-design.md](./2026-12-18-hybrid-drizzle-design.md) | Implemented Locally (Vercel `DATABASE_URL` `:6543` pending deploy) |
| 2026-12-18 | [2026-12-18-offline-sync-store-testability-design.md](./2026-12-18-offline-sync-store-testability-design.md) | Implemented Locally (Non-prod `test:rls` pending staging DB) |
| 2026-12-19 | [2026-12-19-soft-delete-archive-accounts-design.md](./2026-12-19-soft-delete-archive-accounts-design.md) | Implemented (`0013` applied `2026-12-19T12:23:40.740Z`) |
| 2026-12-20 | [2026-12-20-server-action-validation-errors-design.md](./2026-12-20-server-action-validation-errors-design.md) | Implemented Locally |
| 2026-12-22 | [2026-12-22-p2-2-fallback-cleanup-capacitor-offline-design.md](./2026-12-22-p2-2-fallback-cleanup-capacitor-offline-design.md) | Implemented Locally |
| 2026-12-22 | [2026-12-22-split-transactions-actions-design.md](./2026-12-22-split-transactions-actions-design.md) | Implemented Locally |
| 2026-12-22 | [2026-12-22-p2-4-readme-sync-design.md](./2026-12-22-p2-4-readme-sync-design.md) | Implemented Locally |
| 2026-12-22 | [2026-12-22-create-transfer-idempotency-guard-design.md](./2026-12-22-create-transfer-idempotency-guard-design.md) | Implemented Locally (`0014` pending remote `db:migrate`) |
