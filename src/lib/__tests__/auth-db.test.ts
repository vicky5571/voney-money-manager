import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildAuthClaimsPayload,
  executeWithAuthDb,
} from "@/lib/db/auth-db";
import { createPostgresClientOptions } from "@/lib/db/pool-options";

describe("createPostgresClientOptions", () => {
  it("disables prepared statements and bounds pool settings for Supavisor port 6543", () => {
    const opts = createPostgresClientOptions();
    assert.equal(opts.prepare, false);
    assert.equal(opts.max, 3);
    assert.equal(opts.idle_timeout, 20);
    assert.equal(opts.connect_timeout, 15);
  });
});

describe("executeWithAuthDb", () => {
  it("rejects empty or non-UUID userId before starting a transaction", async () => {
    let txStarted = false;
    const runner = {
      async transaction<T>(
        cb: (tx: { execute: (q: unknown) => Promise<unknown> }) => Promise<T>,
      ): Promise<T> {
        txStarted = true;
        return cb({ execute: async () => [] });
      },
    };

    await assert.rejects(
      () => executeWithAuthDb(runner, "", async () => "ok"),
      /Not authenticated/,
    );
    await assert.rejects(
      () => executeWithAuthDb(runner, "not-a-uuid", async () => "ok"),
      /Not authenticated/,
    );
    assert.equal(txStarted, false);
  });

  it("sets transaction-local role and JWT claims before running callback", async () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const events: string[] = [];

    const runner = {
      async transaction<T>(
        cb: (tx: { execute: (q: unknown) => Promise<unknown> }) => Promise<T>,
      ): Promise<T> {
        events.push("begin");
        const result = await cb({
          execute: async () => {
            events.push("set_rls_context");
            return [];
          },
        });
        events.push("commit");
        return result;
      },
    };

    const output = await executeWithAuthDb(runner, userId, async () => {
      events.push("callback");
      return 42;
    });

    assert.equal(output, 42);
    assert.deepEqual(events, ["begin", "set_rls_context", "callback", "commit"]);
    assert.equal(
      buildAuthClaimsPayload(userId),
      JSON.stringify({ sub: userId, role: "authenticated" }),
    );
  });

  it("propagates callback errors without swallowing them", async () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const runner = {
      async transaction<T>(
        cb: (tx: { execute: (q: unknown) => Promise<unknown> }) => Promise<T>,
      ): Promise<T> {
        return cb({ execute: async () => [] });
      },
    };

    await assert.rejects(
      () =>
        executeWithAuthDb(runner, userId, async () => {
          throw new Error("DB constraint failed");
        }),
      /DB constraint failed/,
    );
  });
});
