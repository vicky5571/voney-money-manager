# P2-4: `README.md` Stack, Database & Structure Sync — Design Spec

**Date:** 2026-12-22  
**Status:** Ready for Implementation  
**Audit Ref:** `P2-4` in `docs/audit-remaining-issues.md`  
**Related ADRs:** `ADR-0002` (Hybrid Drizzle + `@supabase/ssr`), `ADR-0003` (Offline-Sync/Store Testability & `node:test`), `ADR-0004` (Soft-Delete & Archive-Only Accounts)

---

## 1. Executive Summary & Goal

Bring `README.md` into factual alignment with the current repository (`HEAD` `86fb5a6`+) so contributors and automated tools do not follow broken or dangerous instructions.

Key defects corrected in `README.md`:
- Dangerous command `npm run db:push` (line 190) -> replaced with `npm run db:migrate` plus explicit warning against `drizzle-kit push`.
- Obsolete test command `npx tsx src/lib/__tests__/financial-health.test.ts` (line 182) -> replaced with `npm test`, `npm run test:smoke`, `npm run test:rls:anon`, `npm run test:rls` (non-prod only), `npm run drift:check`, `npm run lint`, and `npm run build:check`.
- Incomplete `DATABASE_URL` port guidance (line 107) -> distinguishes direct `:5432` (migrations, matching `.env.example`) from Supavisor transaction pooler `:6543` (mandatory for Vercel/serverless runtime with `prepare: false`).
- Incompatible Node prerequisite (line 82) -> `Node.js 20.6+` (required by `--env-file=.env.local` in `package.json`).
- Stale stack references -> Next.js `16.3.1` (lines 5, 67, 204), React `19.2.8`, `src/proxy.ts`, `motion` (`^13.1.1`) replacing GSAP (line 75), Zustand v5, Zod v4, `Asia/Jakarta` calendar helpers, hybrid Drizzle (`withAuthDb`) + `@supabase/ssr` / hardened SQL RPCs (`0001`–`0013`).
- Incomplete feature/artifact facts -> adds `recurring_bills` to Soft Deletes (line 54), documents `capacitor-web/offline.html` (`server.errorPath`), notes `android-app/capacitor-debug.apk` (`Aug 23`) predates `f5d223f`, notes the Demo Account option on `/login` without repeating credentials, and replaces the unbacked `MIT License` claim with factual `"private": true` / no `LICENSE` file status.
- Stale project tree (lines 198–232) -> reflects actual directories and routes.

## 2. UX Flow (if user-facing)

Documentation-only change; no runtime UI or API flows change. Readers onboarding to the repo follow a safe path:
1. Verify Node `20.6+` prerequisite and copy `.env.example` to `.env.local`.
2. Understand `:5432` (migrations) vs `:6543` (serverless runtime via Supavisor).
3. Run `npm run db:migrate` (never `npm run db:push`).
4. Verify with `npm run drift:check`, `npm test`, `npm run lint`, and `npm run build:check`.
5. Rebuild Android APK (`npx cap sync android` + `./gradlew assembleDebug`) when bundling updated `capacitor-web/offline.html`.

## 3. SSOT Schema / Type Changes

None. `src/lib/db/schema.ts` and `src/lib/validations/` are untouched.

## 4. SQL Migration / RLS / RPC Contracts

None. `supabase/migrations/` (`0001`–`0013`) are untouched. `README.md` accurately documents the existing contracts (`npm run db:migrate`, `ADR-0002` hybrid split, `ADR-0004` soft-delete tables, non-prod gating on `npm run test:rls`).

## 5. Pure Logic Function Signatures

None. No `src/` code is added or modified.

## 6. State Machine / Failure & Recovery Modes

Not applicable (static documentation). Risks mitigated by this update:
- **Contributor runs `npm run db:push` against Supabase:** Mitigated by removing the recommendation and adding an explicit warning citing RLS/trigger/RPC conflicts.
- **Operator deploys Vercel with `:5432`:** Mitigated by documenting `:6543` Supavisor transaction pooler requirement (`prepare: false`) separately from migration setup.
- **User downloads stale APK expecting `offline.html`:** Mitigated by flagging `android-app/capacitor-debug.apk` (`Aug 23`) as predating `f5d223f` until rebuilt via `npx cap sync android` + `./gradlew assembleDebug`.
- **Developer runs tests on Node 18 or invokes obsolete `npx tsx ...financial-health.test.ts`:** Mitigated by listing `Node.js 20.6+` and `npm test`.

## 7. Acceptance Criteria & Non-Goals

### Acceptance Criteria
- [ ] `README.md` contains zero references to `Next.js 15`, `Next.js-15`, `GSAP`, or recommending `npm run db:push` (only an explicit "do not run `npm run db:push`" warning).
- [ ] `README.md` accurately reflects `package.json` versions (`Next.js 16.3.1`, `React 19.2.8`, `motion`, `Zustand v5`, `Zod v4`, `Capacitor 8`, `Drizzle ORM`, `Tailwind CSS v4`, `Recharts`, `TypeScript 5`).
- [ ] `README.md` lists `Node.js 20.6+`, explains `:5432` (migrations) vs `:6543` (Vercel/serverless runtime with `prepare: false`), and documents `npm run db:migrate`.
- [ ] `README.md` documents current verification commands (`npm test`, `npm run test:smoke`, `npm run test:rls:anon`, non-prod `npm run test:rls`, `npm run drift:check`, `npm run lint`, `npm run build:check`).
- [ ] `README.md` includes `recurring_bills` in Soft Deletes, `capacitor-web/offline.html` (`server.errorPath`), stale APK rebuild note, `/login` Demo Account mention without password literals, and factual License status (`"private": true`, no `LICENSE` file in repo root).
- [ ] `README.md` Project Structure tree matches actual repo layout (`capacitor-web/offline.html`, `scripts/`, `docs/`, `src/proxy.ts`, `src/lib/{accounts,db,offline-sync,store,transactions,validations}/`, `forgot-password`, `reset-password`, `profile`).
- [ ] `docs/audit-remaining-issues.md` marks `P2-4` resolved (and removes the stale `P1-2` "apply `0013`" sentence); `docs/SESSION_STATE.md` and `CHANGELOG.md` are updated.
- [ ] Every internal relative file path referenced in `README.md` exists on disk.

### Non-Goals
- No edits to `package.json` (retaining `"db:push"` script untouched per Option A).
- No edits to `.env.example` (remains a `:5432` migration example).
- No creation of a `LICENSE` file.
- No Android APK rebuild or Capacitor sync execution.
- No changes to any `src/`, `scripts/`, `supabase/`, or `capacitor*` files.

## 8. Verification Checklist

- [ ] `grep -nE "Next\.js[- ]15|GSAP|greensock" README.md` returns no matches.
- [ ] `grep -n "db:push" README.md` returns only the explicit do-not-run warning.
- [ ] `grep -n "password123\|voney\.demo" README.md` returns no matches.
- [ ] `npm run drift:check` passes (0 violations, `All 7 *-design.md spec(s) have matching plan files` once the plan is created).
- [ ] `git diff --stat` confirms only documentation files changed (`README.md`, spec/plan/handover, `docs/audit-remaining-issues.md`, `docs/SESSION_STATE.md`, `CHANGELOG.md`).
