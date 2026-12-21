# P2-4: `README.md` Stack, Database & Structure Sync — Implementation Plan

**Goal:** Align `README.md` with the current stack, `ADR-0002`–`ADR-0004` contracts, safe migration/test commands, Android APK status, repository tree, and factual license status, then sync tracking docs.  
**Architecture:** Documentation-only change (zero `src/`, `supabase/`, `scripts/`, `package.json`, `.env.example`, or `capacitor*` edits).  
**Tech Stack:** Markdown, verified against `package.json`, `AGENTS.md`, `docs/adr/`, and live directory layout.  
**Spec Reference:** [2026-12-22-p2-4-readme-sync-design.md](../specs/2026-12-22-p2-4-readme-sync-design.md)  
**Handover Reference:** [2026-12-22-p2-4-readme-sync.md](../../handovers/2026-12-22-p2-4-readme-sync.md)

---

## Global Constraints

- Docs-only change: do **not** modify `src/`, `scripts/`, `supabase/`, `capacitor.config.ts`, `capacitor-web/`, `package.json`, `.env.example`, or `android-app/`.
- Every version, script name, and file path in `README.md` must match live repository files (`package.json`, `supabase/migrations/`, `src/`).
- Never include demo account password literals (`password123`) or secret values in `README.md`.
- Maintain strict spec-plan pairing (`npm run drift:check`).
- Follow commit convention in `AGENTS.md` with `Spec:` and `Plan:` trailers.

## File Manifest

- **Modify:** `README.md` (rewrite stale badges, features, tech stack, prerequisites, env port guidance, migration/testing commands, APK notice, project tree, license status)
- **Modify:** `docs/audit-remaining-issues.md` (mark `P2-4` resolved locally; clear stale `P1-2` "apply `0013`" note)
- **Modify:** `docs/SESSION_STATE.md` (record `P2-4` completion in recent items & status)
- **Modify:** `CHANGELOG.md` (add `[2026-12-22]` `docs(readme)` entry)
- **Modify:** `docs/superpowers/specs/README.md` and `docs/superpowers/plans/README.md` (mark `P2-4` done upon implementation)

---

## Task 1 — Rewrite `README.md` to match current repository

- [ ] **Step 1 (RED baseline check):** Run the stale-reference checks against current `README.md` to confirm expected hits before editing:
  ```bash
  grep -nE "Next\.js[- ]15|GSAP|greensock|db:push|financial-health\.test\.ts|Node\.js 18|MIT License" README.md
  ```
- [ ] **Step 2 (Apply edits):** Update all 7 sections in `README.md` using the exact replacement snippets in `docs/handovers/2026-12-22-p2-4-readme-sync.md`:
  - Top badges (`Next.js 16.3.1`, `React 19`, `Drizzle ORM`, `Tailwind CSS v4`, `Capacitor v8`, `Supabase`, `PWA Ready`) and concise demo note (no credentials).
  - Features: add `recurring_bills` to Soft Deletes and mention `capacitor-web/offline.html` (`server.errorPath`) under Android/Capacitor & Offline section.
  - Tech Stack: replace `Next.js 15` -> `Next.js 16.3.1` (+ `React 19.2.8` & `src/proxy.ts`), `GSAP` -> `motion (^13.1.1)`, add `Zustand v5`, `Zod v4`, `Asia/Jakarta` timezone helpers, and hybrid Drizzle (`withAuthDb`) + `@supabase/ssr` / hardened SQL RPCs (`0001`–`0013`).
  - Getting Started: change prerequisite to `Node.js 20.6+` (for `--env-file=.env.local`), explain `:5432` (migrations, `.env.example`) vs Supavisor transaction pooler `:6543` (mandatory on Vercel/serverless with `prepare: false`), keep `npm run db:migrate`, and add a short `/login` Demo Account note without password literals.
  - Android/Capacitor section: explain `capacitor-web/offline.html` + `server.errorPath` and mark `android-app/capacitor-debug.apk` (`Aug 23`) as predating `f5d223f` until rebuilt via `npx cap sync android` + `./gradlew assembleDebug`.
  - Testing & Database section: replace `npx tsx src/lib/__tests__/financial-health.test.ts` with `npm test`, `npm run test:smoke`, `npm run test:rls:anon`, non-prod `npm run test:rls`, `npm run drift:check`, `npm run lint`, `npm run build:check`; replace `npm run db:push` recommendation with `npm run db:migrate` plus explicit warning **not** to run `npm run db:push`.
  - Project Structure tree & License line: reflect live paths (`capacitor-web/offline.html`, `scripts/`, `docs/`, `src/proxy.ts`, `src/app/(auth)/{forgot-password,login,reset-password,signup}/`, `src/app/(main)/{accounts,add,budgets,profile,recurring,transactions}/`, `src/lib/{accounts,db,offline-sync,store,transactions,validations}/`) and replace the unbacked `MIT License` claim with factual `"private": true` / no `LICENSE` file status.
- [ ] **Step 3 (GREEN verification):**
  ```bash
  grep -nE "Next\.js[- ]15|GSAP|greensock|financial-health\.test\.ts|Node\.js 18|MIT License|password123|voney\.demo" README.md
  grep -n "db:push" README.md
  ```
  Expected: first command exits `1` (no matches); second command matches **only** the explicit do-not-run warning.

## Task 2 — Sync tracking docs & run verification gates

- [ ] **Step 1:** Update `docs/audit-remaining-issues.md` (mark `P2-4` resolved locally; remove stale `Remaining: Apply ... 0013` line under `P1-2` since `0013` was applied `2026-12-19T12:23:40.740Z`).
- [ ] **Step 2:** Update `docs/SESSION_STATE.md` (add `P2-4` to `Completed Recently` and remove `README.md` drift from pending items), `CHANGELOG.md` (add `[2026-12-22]` `docs(readme)` entry), and set `P2-4` spec/plan index statuses to `Implemented Locally` / `Done Locally`.
- [ ] **Step 3:** Verify all relative file links in `README.md` exist on disk, run `npm run drift:check`, and confirm scope via `git diff --stat`:
  ```bash
  npm run drift:check && git diff --stat
  ```
  Expected: `drift:check` exits `0` (`✅ No drift detected`, `All 7 *-design.md spec(s) have matching plan files`); `git diff --stat` lists only documentation files.
