/** Returns Supabase Supavisor (:6543) transaction-pooler safe options for `postgres`. */
export function createPostgresClientOptions() {
  return {
    prepare: false as const,
    max: 3,
    idle_timeout: 20,
    connect_timeout: 15,
  };
}
