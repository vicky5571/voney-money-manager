import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  adjustAccountBalanceAtomic,
  type RpcCapableClient,
} from '@/lib/accounts/adjust-balance';

describe('adjustAccountBalanceAtomic', () => {
  it('calls increment_account_balance with strictly 2 arguments (no p_user_id) and returns numeric balance', async () => {
    const calls: Array<{ fn: string; params: Record<string, unknown> }> = [];

    const supabase: RpcCapableClient = {
      async rpc(fn, params) {
        calls.push({ fn, params });
        return { data: '150000.00', error: null };
      },
    };

    const result = await adjustAccountBalanceAtomic(supabase, 'acc-123', 50000);

    assert.equal(result, 150000);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].fn, 'increment_account_balance');
    assert.deepEqual(calls[0].params, {
      p_account_id: 'acc-123',
      p_amount: 50000,
    });
    assert.equal('p_user_id' in calls[0].params, false);
  });

  it('normalizes IEEE-754 float deltas via cents before sending p_amount', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const supabase: RpcCapableClient = {
      async rpc(_fn, params) {
        calls.push(params);
        return { data: 300.3, error: null };
      },
    };

    const result = await adjustAccountBalanceAtomic(supabase, 'acc-123', 100.1 + 200.2);

    assert.equal(result, 300.3);
    assert.equal(calls[0].p_amount, 300.3);
  });

  it('rejects empty accountId or non-finite delta before invoking rpc', async () => {
    let rpcCalled = false;
    const supabase: RpcCapableClient = {
      async rpc() {
        rpcCalled = true;
        return { data: 0, error: null };
      },
    };

    await assert.rejects(
      () => adjustAccountBalanceAtomic(supabase, '', 100),
      /Invalid account ID/,
    );
    await assert.rejects(
      () => adjustAccountBalanceAtomic(supabase, 'acc-123', Number.NaN),
      /Invalid balance adjustment amount/,
    );
    await assert.rejects(
      () => adjustAccountBalanceAtomic(supabase, 'acc-123', Number.POSITIVE_INFINITY),
      /Invalid balance adjustment amount/,
    );
    assert.equal(rpcCalled, false);
  });

  it('throws explicitly when rpc returns an error instead of falling back', async () => {
    const supabase: RpcCapableClient = {
      async rpc() {
        return {
          data: null,
          error: { message: 'Account not found or access denied' },
        };
      },
    };

    await assert.rejects(
      () => adjustAccountBalanceAtomic(supabase, 'acc-123', -5000),
      /Account not found or access denied/,
    );
  });

  it('propagates thrown exceptions from rpc instead of swallowing them', async () => {
    const supabase: RpcCapableClient = {
      async rpc() {
        throw new Error('Network timeout');
      },
    };

    await assert.rejects(
      () => adjustAccountBalanceAtomic(supabase, 'acc-123', 1000),
      /Network timeout/,
    );
  });

  it('throws when rpc returns null or non-numeric data without error', async () => {
    const nullClient: RpcCapableClient = {
      async rpc() {
        return { data: null, error: null };
      },
    };
    const nanClient: RpcCapableClient = {
      async rpc() {
        return { data: 'not-a-number', error: null };
      },
    };

    await assert.rejects(
      () => adjustAccountBalanceAtomic(nullClient, 'acc-123', 1000),
      /Account not found or access denied/,
    );
    await assert.rejects(
      () => adjustAccountBalanceAtomic(nanClient, 'acc-123', 1000),
      /Invalid account balance returned by RPC/,
    );
  });
});
