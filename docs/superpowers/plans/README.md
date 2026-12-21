# Implementation Plans Directory

Implementation plans for all multi-step tasks and features in `voney-money-manager`.

## Naming Convention

```text
YYYY-MM-DD-<feature-slug>.md
```

## Required Plan Structure

1. **Header**: Goal, Architecture overview, Tech Stack, Spec Reference (`../specs/YYYY-MM-DD-<slug>-design.md`).
2. **Global Constraints**: Strict TypeScript, SSOT (`schema.ts` / `validations/`), Jakarta timezone, cents precision, SQL RLS/RPC rules, test/build verification.
3. **File Manifest / Diff**: `Create:`, `Modify:`, `Test:` per task.
4. **Granular Tasks with `- [ ]` Checkboxes**:
   - Step 1: Write failing test (RED)
   - Step 2: Run test to verify failure
   - Step 3: Minimal passing implementation (GREEN)
   - Step 4: Verify passing test + lint/typecheck

## Pairing Rule

Every `YYYY-MM-DD-<slug>-design.md` spec MUST have a matching plan file (`YYYY-MM-DD-<slug>.md`, `YYYY-MM-DD-<slug>-plan.md`, or `YYYY-MM-DD-<slug>-architecture.md`). `npm run drift:check` enforces this pairing.

## Index

| Date | Plan | Status |
| :--- | :--- | :--- |
| 2026-12-18 | [2026-12-18-harden-increment-account-balance.md](./2026-12-18-harden-increment-account-balance.md) | Done Locally (Migration pending deploy) |
| 2026-12-18 | [2026-12-18-handover-backlog-hardening.md](./2026-12-18-handover-backlog-hardening.md) | Done Locally (Migration pending deploy) |
| 2026-12-18 | [2026-12-18-hybrid-drizzle-architecture.md](./2026-12-18-hybrid-drizzle-architecture.md) | Done Locally (Vercel `DATABASE_URL` `:6543` + remote deploy pending) |
| 2026-12-18 | [2026-12-18-offline-sync-store-testability.md](./2026-12-18-offline-sync-store-testability.md) | Done Locally (Non-prod `test:rls` pending staging DB) |
| 2026-12-19 | [2026-12-19-soft-delete-archive-accounts.md](./2026-12-19-soft-delete-archive-accounts.md) | Done (`0013` applied `2026-12-19T12:23:40.740Z`) |
| 2026-12-20 | [2026-12-20-server-action-validation-errors.md](./2026-12-20-server-action-validation-errors.md) | Done Locally |
| 2026-12-22 | [2026-12-22-p2-2-fallback-cleanup-capacitor-offline.md](./2026-12-22-p2-2-fallback-cleanup-capacitor-offline.md) | Done Locally |
| 2026-12-22 | [2026-12-22-split-transactions-actions.md](./2026-12-22-split-transactions-actions.md) | Done Locally |
| 2026-12-22 | [2026-12-22-p2-4-readme-sync.md](./2026-12-22-p2-4-readme-sync.md) | Done Locally |
| 2026-12-22 | [2026-12-22-create-transfer-idempotency-guard.md](./2026-12-22-create-transfer-idempotency-guard.md) | Done Locally (`0014` pending remote `db:migrate`) |
