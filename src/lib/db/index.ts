import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";
import { createPostgresClientOptions } from "./pool-options";

const globalForDb = globalThis as unknown as {
  voneyPgClient?: ReturnType<typeof postgres>;
  voneyDrizzleDb?: PostgresJsDatabase<typeof schema>;
};

function createPgClient() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL environment variable is not set");
  }
  return postgres(connectionString, createPostgresClientOptions());
}

/**
 * Lazily returns the Supavisor-safe Drizzle client so module imports in unit tests
 * and build-time route collection do not crash when `DATABASE_URL` is absent.
 */
export function getDb(): PostgresJsDatabase<typeof schema> {
  if (globalForDb.voneyDrizzleDb) {
    return globalForDb.voneyDrizzleDb;
  }
  const client = globalForDb.voneyPgClient ?? createPgClient();
  const instance = drizzle(client, { schema });
  if (process.env.NODE_ENV !== "production") {
    globalForDb.voneyPgClient = client;
  }
  globalForDb.voneyDrizzleDb = instance;
  return instance;
}

/**
 * Drizzle ORM database instance configured with full schema and Supavisor-safe pooling.
 * Server Actions must use `withAuthDb` from `@/lib/db/auth-db` instead of calling `db` directly.
 */
export const db: PostgresJsDatabase<typeof schema> = new Proxy(
  {} as PostgresJsDatabase<typeof schema>,
  {
    get(_target, prop) {
      const instance = getDb();
      const value = Reflect.get(instance, prop, instance);
      return typeof value === "function" ? value.bind(instance) : value;
    },
  },
);

export * from "./schema";
