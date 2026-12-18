# CHANGELOG — voney-money-manager

Format: `[YYYY-MM-DD] <type>(<scope>): <description>` with Spec/Plan/Refs/Verification references.

---

## [2026-12-18]

- `chore(workflow)`: adapt `vrello-up` agentic governance, drift prevention, and session continuity stack for Voney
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
