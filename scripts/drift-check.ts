#!/usr/bin/env tsx
/**
 * drift-check.ts — Architectural invariant verifier for voney-money-manager
 *
 * Checks:
 *  1. Security, RLS, runtime DB & Jakarta timezone invariants
 *  2. SSOT — no duplicate canonical domain entity interfaces outside src/lib/db/schema.ts
 *  3. Coordinator & helper file LOC limits (<= 250 LOC; tracked legacy god-files warn-only)
 *  4. Spec-plan pairing (every *-design.md spec has a matching plan file)
 *  5. Required governance & documentation artifacts exist
 *
 * Exit 0 -> clean. Exit 1 -> drift detected.
 */

import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname ?? process.cwd(), "..");

let failures = 0;

function fail(message: string): void {
  console.error(`  ❌ ${message}`);
  failures++;
}

function pass(message: string): void {
  console.log(`  ✅ ${message}`);
}

function warn(message: string): void {
  console.log(`  ⚠️  ${message}`);
}

function section(title: string): void {
  console.log(`\n── ${title}`);
}

function exists(relPath: string): boolean {
  return fs.existsSync(path.join(ROOT, relPath));
}

function countLines(relPath: string): number {
  const abs = path.join(ROOT, relPath);
  if (!fs.existsSync(abs)) return 0;
  return fs.readFileSync(abs, "utf8").split("\n").length;
}

function walkFiles(
  relDir: string,
  extensions: string[],
  excludeDirNames: string[] = [],
): string[] {
  const absDir = path.join(ROOT, relDir);
  if (!fs.existsSync(absDir)) return [];

  const results: string[] = [];
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (excludeDirNames.includes(entry.name)) continue;
      results.push(
        ...walkFiles(path.join(relDir, entry.name), extensions, excludeDirNames),
      );
    } else if (extensions.some((ext) => entry.name.endsWith(ext))) {
      results.push(path.join(relDir, entry.name));
    }
  }
  return results.sort();
}

function findPatternMatches(
  files: string[],
  regex: RegExp,
  stripSqlComments = false,
): Array<{ file: string; line: number; text: string }> {
  const matches: Array<{ file: string; line: number; text: string }> = [];
  for (const file of files) {
    const raw = fs.readFileSync(path.join(ROOT, file), "utf8");
    const content = stripSqlComments
      ? raw.replace(/--.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "")
      : raw;
    const lines = content.split("\n");
    lines.forEach((text, idx) => {
      if (regex.test(text)) {
        matches.push({ file, line: idx + 1, text: text.trim() });
      }
    });
  }
  return matches;
}

// ---------------------------------------------------------------------------
// Check 1: Security, RLS, runtime DB & Jakarta timezone invariants
// ---------------------------------------------------------------------------

section("Check 1: Security, RLS, runtime DB & Jakarta timezone invariants");

const srcRuntimeFiles = walkFiles("src", [".ts", ".tsx"], ["__tests__"]);
const srcUiAndAppFiles = [
  ...walkFiles("src/app", [".ts", ".tsx"], ["__tests__"]),
  ...walkFiles("src/components", [".ts", ".tsx"], ["__tests__"]),
];
const hardenedMigrationFiles = walkFiles("supabase/migrations", [".sql"]).filter(
  (file) => {
    const base = path.basename(file);
    const num = parseInt(base.split("_")[0] ?? "0", 10);
    return Number.isFinite(num) && num >= 11;
  },
);

const pUserIdInSql = findPatternMatches(hardenedMigrationFiles, /\bp_user_id\b/, true);
const pUserIdInSrc = findPatternMatches(srcRuntimeFiles, /\bp_user_id\b/);
if (pUserIdInSql.length > 0 || pUserIdInSrc.length > 0) {
  const detail = [...pUserIdInSql, ...pUserIdInSrc]
    .map((m) => `${m.file}:${m.line}: ${m.text}`)
    .join("\n");
  fail(`Found forbidden caller-supplied "p_user_id" in RPC contract:\n${detail}`);
} else {
  pass("No caller-supplied p_user_id in hardened migrations (>=0011) or src/");
}

const rawHtmlMatches = findPatternMatches(srcRuntimeFiles, /\bdangerouslySetInnerHTML\b/);
if (rawHtmlMatches.length > 0) {
  fail(
    `Found forbidden dangerouslySetInnerHTML:\n${rawHtmlMatches
      .map((m) => `${m.file}:${m.line}`)
      .join("\n")}`,
  );
} else {
  pass("No dangerouslySetInnerHTML in src/");
}

const directDbInUiOrActions = findPatternMatches(
  srcUiAndAppFiles,
  /\bDATABASE_URL\b|from\s+["']postgres["']|from\s+["']@\/lib\/db(?:\/index)?["']/,
);
if (directDbInUiOrActions.length > 0) {
  fail(
    `Found direct DATABASE_URL, postgres, or raw @/lib/db import in src/app or src/components:\n${directDbInUiOrActions
      .map((m) => `${m.file}:${m.line}: ${m.text}`)
      .join("\n")}`,
  );
} else {
  pass("No direct DATABASE_URL, postgres, or raw @/lib/db imports in src/app or src/components");
}

const utcDateSplitMatches = findPatternMatches(
  srcRuntimeFiles,
  /new\s+Date\(\)\.toISOString\(\)\.split\(["']T["']\)\[0\]/,
);
if (utcDateSplitMatches.length > 0) {
  fail(
    `Found server-UTC date drift pattern new Date().toISOString().split("T")[0]:\n${utcDateSplitMatches
      .map((m) => `${m.file}:${m.line}: ${m.text}`)
      .join("\n")}`,
  );
} else {
  pass('No new Date().toISOString().split("T")[0] UTC drift in src/');
}

// ---------------------------------------------------------------------------
// Check 2: SSOT — canonical domain entity interfaces outside src/lib/db/schema.ts
// ---------------------------------------------------------------------------

section("Check 2: SSOT — no duplicate canonical domain entity interfaces");

const CANONICAL_ENTITIES = [
  "User",
  "Account",
  "Category",
  "Transaction",
  "Budget",
  "RecurringBill",
];
const nonSchemaSrcFiles = srcRuntimeFiles.filter(
  (file) => file !== path.join("src", "lib", "db", "schema.ts"),
);

let ssotViolations = 0;
for (const entity of CANONICAL_ENTITIES) {
  const hits = findPatternMatches(
    nonSchemaSrcFiles,
    new RegExp(`\\binterface\\s+${entity}\\s*\\{`),
  );
  for (const hit of hits) {
    fail(
      `Canonical interface "${entity}" redeclared outside src/lib/db/schema.ts: ${hit.file}:${hit.line}`,
    );
    ssotViolations++;
  }
}
if (ssotViolations === 0) {
  pass("No canonical domain entity interfaces redeclared outside src/lib/db/schema.ts");
}

// ---------------------------------------------------------------------------
// Check 3: Coordinator & extracted helper file size (<= 250 LOC)
// ---------------------------------------------------------------------------

section("Check 3: Coordinator & extracted helper size (<= 250 LOC)");

const COORDINATOR_FILES = [
  { file: "src/app/layout.tsx", hardFail: true },
  { file: "src/proxy.ts", hardFail: true },
  { file: "src/app/(main)/page.tsx", hardFail: true },
  { file: "src/app/actions/recurring.ts", hardFail: true },
  { file: "src/app/actions/dashboard.ts", hardFail: true },
  { file: "src/app/actions/budgets.ts", hardFail: true },
  { file: "src/app/actions/accounts.ts", hardFail: true },
  { file: "src/lib/accounts/adjust-balance.ts", hardFail: true },
  { file: "src/lib/accounts/adjust-balance-tx.ts", hardFail: true },
  { file: "src/lib/accounts/account-label.ts", hardFail: true },
  { file: "src/lib/accounts/delete-account-tx.ts", hardFail: true },
  { file: "src/lib/transactions/ledger-rpcs.ts", hardFail: true },
  { file: "src/lib/transactions/balance-math.ts", hardFail: true },
  { file: "src/lib/transactions/tx-writes.ts", hardFail: true },
  { file: "src/lib/transactions/query-helpers.ts", hardFail: true },
  { file: "src/lib/transactions/transaction-reads.ts", hardFail: true },
  { file: "src/app/actions/transactions.ts", hardFail: true },
  { file: "src/lib/db/pool-options.ts", hardFail: true },
  { file: "src/lib/db/auth-db.ts", hardFail: true },
  { file: "src/lib/db/predicates.ts", hardFail: true },
  { file: "src/lib/db/monthly-summary.ts", hardFail: true },
  { file: "src/lib/db/budget-mappers.ts", hardFail: true },
  { file: "src/lib/db/dashboard-formatters.ts", hardFail: true },
  { file: "src/lib/db/dashboard-queries.ts", hardFail: true },
  { file: "src/lib/db/dashboard-analytics.ts", hardFail: true },
  { file: "src/lib/db/health-analytics.ts", hardFail: true },
  { file: "src/lib/db/budget-analytics.ts", hardFail: true },
  { file: "src/lib/auth/redirect.ts", hardFail: true },
  { file: "src/lib/hooks/use-offline-queue-count.ts", hardFail: true },
  { file: "src/lib/offline-sync/types.ts", hardFail: true },
  { file: "src/lib/offline-sync/queue-storage.ts", hardFail: true },
  { file: "src/lib/offline-sync/sync-runner.ts", hardFail: true },
  { file: "src/lib/offline-sync.ts", hardFail: true },
  { file: "src/lib/store/store-types.ts", hardFail: true },
  { file: "src/lib/store/optimistic-reducers.ts", hardFail: true },
  { file: "src/lib/store/rehydrate-reducer.ts", hardFail: true },
  { file: "src/lib/store/use-app-store.ts", hardFail: true },
  { file: "src/lib/validations/theme.ts", hardFail: true },
  { file: "src/lib/theme/presets.ts", hardFail: true },
  { file: "src/lib/theme/color-math.ts", hardFail: true },
  { file: "src/lib/theme/theme-storage.ts", hardFail: true },
  { file: "src/lib/theme/theme-browser.ts", hardFail: true },
  { file: "src/lib/theme/server-theme.ts", hardFail: true },
  { file: "src/app/actions/theme.ts", hardFail: true },
  { file: "src/lib/hooks/use-theme.ts", hardFail: true },
  { file: "src/components/theme-sync-bridge.tsx", hardFail: true },
  { file: "src/components/theme-preview-card.tsx", hardFail: true },
  { file: "src/components/theme-custom-controls.tsx", hardFail: true },
  { file: "src/components/theme-editor-sheet.tsx", hardFail: true },
  // Tracked legacy god-files slated for Strangler Pattern extraction
  { file: "src/components/dashboard-client.tsx", hardFail: false },
  { file: "src/components/accounts-client.tsx", hardFail: false },
];

for (const { file, hardFail } of COORDINATOR_FILES) {
  if (!exists(file)) {
    pass(`${file} — not found (skipped)`);
    continue;
  }
  const loc = countLines(file);
  if (loc > 250) {
    if (hardFail) {
      fail(`${file} is ${loc} LOC (limit: 250) — apply Strangler Pattern`);
    } else {
      warn(`${file} is ${loc} LOC (limit: 250) — tracked legacy god-file`);
    }
  } else {
    pass(`${file} — ${loc} LOC (OK)`);
  }
}

// ---------------------------------------------------------------------------
// Check 4: Spec-plan pairing
// ---------------------------------------------------------------------------

section("Check 4: Spec-plan pairing");

const SPECS_DIR = path.join(ROOT, "docs/superpowers/specs");
const PLANS_DIR = path.join(ROOT, "docs/superpowers/plans");

if (!fs.existsSync(SPECS_DIR) || !fs.existsSync(PLANS_DIR)) {
  fail("docs/superpowers/specs/ or docs/superpowers/plans/ directory missing");
} else {
  const specFiles = fs
    .readdirSync(SPECS_DIR)
    .filter((f) => f.endsWith("-design.md"));
  const planFiles = fs.readdirSync(PLANS_DIR).filter((f) => f.endsWith(".md"));

  let pairingOk = true;
  for (const spec of specFiles) {
    const base = spec.replace(/-design\.md$/, "");
    const candidates = [`${base}.md`, `${base}-plan.md`, `${base}-architecture.md`];
    const matched = candidates.some((c) => planFiles.includes(c));
    if (!matched) {
      fail(`Spec "${spec}" has no matching plan (expected: ${candidates.join(" or ")})`);
      pairingOk = false;
    }
  }
  if (pairingOk) {
    pass(`All ${specFiles.length} *-design.md spec(s) have matching plan files`);
  }
}

// ---------------------------------------------------------------------------
// Check 5: Required documentation artifacts exist
// ---------------------------------------------------------------------------

section("Check 5: Required documentation artifacts");

const REQUIRED_FILES = [
  "AGENTS.md",
  "GEMINI.md",
  "docs/SESSION_STATE.md",
  "docs/business-context.md",
  "docs/architecture-system-invariants.md",
  "docs/adr/README.md",
  "docs/superpowers/specs/README.md",
  "docs/superpowers/plans/README.md",
  "CHANGELOG.md",
];

for (const file of REQUIRED_FILES) {
  if (exists(file)) {
    pass(`${file} — exists`);
  } else {
    fail(`${file} — MISSING`);
  }
}

// ---------------------------------------------------------------------------
// Result
// ---------------------------------------------------------------------------

console.log("\n" + "─".repeat(60));
if (failures === 0) {
  console.log("✅ No drift detected. All invariants pass.");
  process.exit(0);
} else {
  console.error(`\n❌ Drift detected — ${failures} violation(s). Fix before proceeding.`);
  process.exit(1);
}
