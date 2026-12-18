/**
 * RLS & RPC isolation smoke tests — run against local or staging Supabase.
 * Requires NEXT_PUBLIC_SUPABASE_URL + NEXT_PUBLIC_SUPABASE_ANON_KEY
 * (plus SUPABASE_SERVICE_ROLE_KEY and SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS=1
 * for automated non-prod 2-user isolation checks).
 *
 * Run safe anon check: npm run test:rls:anon
 * Run full suite (non-prod only): npm run test:rls
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { eq } from 'drizzle-orm';
import { withAuthDb } from '@/lib/db/auth-db';
import { accounts } from '@/lib/db/schema';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const databaseUrl = process.env.DATABASE_URL;
const allowDestructive = process.env.SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS === '1';

describe('Supabase RLS & increment_account_balance RPC isolation', () => {
  it(
    'blocks unauthenticated anon reads on transactions and RPC execution',
    { skip: !url || !anon ? 'missing NEXT_PUBLIC_SUPABASE_URL / ANON_KEY' : false },
    async () => {
      const anonClient = createClient(url!, anon!);

      const { data, error } = await anonClient.from('transactions').select('id').limit(1);
      if (!error) {
        assert.equal(data?.length ?? 0, 0);
      }

      const rpcRes = await anonClient.rpc('increment_account_balance', {
        p_account_id: '00000000-0000-0000-0000-000000000000',
        p_amount: 100,
      });
      assert.ok(rpcRes.error, 'anon must not execute increment_account_balance');

      const [transferRes, billRes, updateTxRes] = await Promise.all([
        anonClient.rpc('create_transfer', {
          p_from_account_id: '00000000-0000-0000-0000-000000000001',
          p_to_account_id: '00000000-0000-0000-0000-000000000002',
          p_amount: 100,
          p_transaction_date: '2026-12-18',
        }),
        anonClient.rpc('pay_recurring_bill', {
          p_bill_id: '00000000-0000-0000-0000-000000000001',
        }),
        anonClient.rpc('update_transaction', {
          p_transaction_id: '00000000-0000-0000-0000-000000000001',
          p_type: 'expense',
          p_amount: 100,
          p_category_id: '00000000-0000-0000-0000-000000000002',
          p_account_id: '00000000-0000-0000-0000-000000000003',
          p_transaction_date: '2026-12-18',
        }),
      ]);
      assert.ok(transferRes.error, 'anon must not execute create_transfer');
      assert.ok(billRes.error, 'anon must not execute pay_recurring_bill');
      assert.ok(updateTxRes.error, 'anon must not execute update_transaction');
    },
  );

  it(
    'prevents User A from incrementing User B account balance via RPC',
    {
      skip:
        !url || !anon || !serviceRoleKey || !allowDestructive
          ? 'set SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS=1 with non-prod SUPABASE_SERVICE_ROLE_KEY'
          : false,
    },
    async () => {
      const admin = createClient(url!, serviceRoleKey!, {
        auth: { autoRefreshToken: false, persistSession: false },
      });

      const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const emailA = `rls-a-${suffix}@example.com`;
      const emailB = `rls-b-${suffix}@example.com`;
      const password = 'TestPassword123!';

      let userAId: string | undefined;
      let userBId: string | undefined;

      try {
        const [{ data: userARes, error: errA }, { data: userBRes, error: errB }] =
          await Promise.all([
            admin.auth.admin.createUser({ email: emailA, password, email_confirm: true }),
            admin.auth.admin.createUser({ email: emailB, password, email_confirm: true }),
          ]);
        assert.ifError(errA);
        assert.ifError(errB);
        userAId = userARes.user?.id;
        userBId = userBRes.user?.id;
        assert.ok(userAId && userBId);

        const clientA = createClient(url!, anon!, {
          auth: { autoRefreshToken: false, persistSession: false },
        });
        const clientB = createClient(url!, anon!, {
          auth: { autoRefreshToken: false, persistSession: false },
        });

        const [{ error: signInAErr }, { error: signInBErr }] = await Promise.all([
          clientA.auth.signInWithPassword({ email: emailA, password }),
          clientB.auth.signInWithPassword({ email: emailB, password }),
        ]);
        assert.ifError(signInAErr);
        assert.ifError(signInBErr);

        const { data: accA, error: accAErr } = await clientA
          .from('accounts')
          .select('id, balance')
          .limit(1)
          .single();
        const { data: accB, error: accBErr } = await clientB
          .from('accounts')
          .select('id, balance')
          .limit(1)
          .single();
        assert.ifError(accAErr);
        assert.ifError(accBErr);

        // User A must be blocked from mutating User B's account
        const crossTenantRpc = await clientA.rpc('increment_account_balance', {
          p_account_id: accB.id,
          p_amount: 50000,
        });
        assert.ok(crossTenantRpc.error, 'cross-tenant increment_account_balance must fail');

        const { data: accBAfter } = await clientB
          .from('accounts')
          .select('balance')
          .eq('id', accB.id)
          .single();
        assert.equal(Number(accBAfter?.balance), Number(accB.balance));

        // Legacy 3-arg overload must no longer exist
        const legacyRpc = await clientA.rpc('increment_account_balance', {
          p_account_id: accB.id,
          p_amount: 50000,
          p_user_id: userBId,
        });
        assert.ok(legacyRpc.error, 'legacy 3-arg overload must be dropped');

        // User A can still mutate User A's own account
        const ownRpc = await clientA.rpc('increment_account_balance', {
          p_account_id: accA.id,
          p_amount: 1000,
        });
        assert.ifError(ownRpc.error);
        assert.equal(Number(ownRpc.data), Number(accA.balance) + 1000);

        // User A must be blocked from cross-tenant create_transfer into User B's account
        const crossTenantTransfer = await clientA.rpc('create_transfer', {
          p_from_account_id: accA.id,
          p_to_account_id: accB.id,
          p_amount: 500,
          p_transaction_date: '2026-12-18',
        });
        assert.ok(crossTenantTransfer.error, 'cross-tenant create_transfer must fail');

        // Create category + transaction + recurring bill for User B, verify User A cannot mutate them
        const { data: catB, error: catBErr } = await clientB
          .from('categories')
          .select('id')
          .limit(1)
          .single();
        assert.ifError(catBErr);

        const [{ data: txB, error: txBErr }, { data: billB, error: billBErr }] =
          await Promise.all([
            clientB
              .from('transactions')
              .insert({
                user_id: userBId,
                account_id: accB.id,
                category_id: catB.id,
                type: 'expense',
                amount: 2500,
                transaction_date: '2026-12-18',
                is_settled: true,
              })
              .select('id')
              .single(),
            clientB
              .from('recurring_bills')
              .insert({
                user_id: userBId,
                account_id: accB.id,
                category_id: catB.id,
                name: 'RLS Test Bill',
                amount: 1000,
                frequency: 'monthly',
                due_day: 18,
                next_due_date: '2026-12-18',
              })
              .select('id')
              .single(),
          ]);
        assert.ifError(txBErr);
        assert.ifError(billBErr);

        const crossTenantPayBill = await clientA.rpc('pay_recurring_bill', {
          p_bill_id: billB.id,
        });
        assert.ok(crossTenantPayBill.error, 'cross-tenant pay_recurring_bill must fail');

        const crossTenantUpdateTx = await clientA.rpc('update_transaction', {
          p_transaction_id: txB.id,
          p_type: 'expense',
          p_amount: 99999,
          p_category_id: catB.id,
          p_account_id: accB.id,
          p_transaction_date: '2026-12-18',
        });
        assert.ok(crossTenantUpdateTx.error, 'cross-tenant update_transaction must fail');
      } finally {
        if (userAId) await admin.auth.admin.deleteUser(userAId);
        if (userBId) await admin.auth.admin.deleteUser(userBId);
      }
    },
  );

  it(
    'enforces Supabase RLS inside Drizzle withAuthDb transactions',
    {
      skip:
        !url || !anon || !serviceRoleKey || !databaseUrl || !allowDestructive
          ? 'set SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS=1 with non-prod Supabase env vars and DATABASE_URL'
          : false,
    },
    async () => {
      const admin = createClient(url!, serviceRoleKey!, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const emailA = `drizzle-rls-a-${suffix}@example.com`;
      const emailB = `drizzle-rls-b-${suffix}@example.com`;
      const password = 'TestPassword123!';
      let userAId: string | undefined;
      let userBId: string | undefined;

      try {
        const [{ data: uA }, { data: uB }] = await Promise.all([
          admin.auth.admin.createUser({ email: emailA, password, email_confirm: true }),
          admin.auth.admin.createUser({ email: emailB, password, email_confirm: true }),
        ]);
        userAId = uA.user?.id;
        userBId = uB.user?.id;
        assert.ok(userAId && userBId);

        const { data: accB } = await admin
          .from('accounts')
          .select('id')
          .eq('user_id', userBId)
          .limit(1)
          .single();
        assert.ok(accB);

        const leakedRows = await withAuthDb(userAId, (tx) =>
          tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, accB.id)),
        );
        assert.equal(leakedRows.length, 0);

        const updatedRows = await withAuthDb(userAId, (tx) =>
          tx
            .update(accounts)
            .set({ name: 'Hijacked' })
            .where(eq(accounts.id, accB.id))
            .returning({ id: accounts.id }),
        );
        assert.equal(updatedRows.length, 0);
      } finally {
        if (userAId) await admin.auth.admin.deleteUser(userAId);
        if (userBId) await admin.auth.admin.deleteUser(userBId);
      }
    },
  );
});
