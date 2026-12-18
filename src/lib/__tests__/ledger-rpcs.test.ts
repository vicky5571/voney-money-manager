import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createTransferAtomic,
  payRecurringBillAtomic,
  updateTransactionAtomic,
} from '@/lib/transactions/ledger-rpcs';
import type { RpcCapableClient } from '@/lib/accounts/adjust-balance';

describe('transactional ledger RPC helpers', () => {
  describe('createTransferAtomic', () => {
    it('calls create_transfer with normalized cents amount and optional idempotency UUIDs', async () => {
      const calls: Array<{ fn: string; params: Record<string, unknown> }> = [];
      const supabase: RpcCapableClient = {
        async rpc(fn, params) {
          calls.push({ fn, params });
          return {
            data: {
              already_exists: false,
              out_tx_id: 'out-1',
              in_tx_id: 'in-1',
            },
            error: null,
          };
        },
      };

      const res = await createTransferAtomic(supabase, {
        fromAccountId: 'acc-1',
        toAccountId: 'acc-2',
        amount: 100.1 + 200.2,
        transactionDate: '2026-12-18',
        note: '  Rent split  ',
        outTxId: 'out-1',
        inTxId: 'in-1',
      });

      assert.deepEqual(res, {
        alreadyExists: false,
        outTxId: 'out-1',
        inTxId: 'in-1',
      });
      assert.equal(calls.length, 1);
      assert.equal(calls[0].fn, 'create_transfer');
      assert.deepEqual(calls[0].params, {
        p_from_account_id: 'acc-1',
        p_to_account_id: 'acc-2',
        p_amount: 300.3,
        p_transaction_date: '2026-12-18',
        p_note: 'Rent split',
        p_out_tx_id: 'out-1',
        p_in_tx_id: 'in-1',
      });
      assert.equal('p_user_id' in calls[0].params, false);
    });

    it('rejects same accounts, non-positive/non-finite amounts, or invalid date before calling rpc', async () => {
      let called = false;
      const supabase: RpcCapableClient = {
        async rpc() {
          called = true;
          return { data: null, error: null };
        },
      };

      await assert.rejects(
        () =>
          createTransferAtomic(supabase, {
            fromAccountId: 'acc-1',
            toAccountId: 'acc-1',
            amount: 100,
            transactionDate: '2026-12-18',
          }),
        /must be different/,
      );
      await assert.rejects(
        () =>
          createTransferAtomic(supabase, {
            fromAccountId: 'acc-1',
            toAccountId: 'acc-2',
            amount: 0,
            transactionDate: '2026-12-18',
          }),
        /greater than 0/,
      );
      await assert.rejects(
        () =>
          createTransferAtomic(supabase, {
            fromAccountId: 'acc-1',
            toAccountId: 'acc-2',
            amount: Number.NaN,
            transactionDate: '2026-12-18',
          }),
        /greater than 0/,
      );
      await assert.rejects(
        () =>
          createTransferAtomic(supabase, {
            fromAccountId: 'acc-1',
            toAccountId: 'acc-2',
            amount: 100,
            transactionDate: 'invalid',
          }),
        /Invalid transaction date/,
      );
      assert.equal(called, false);
    });

    it('propagates RPC errors explicitly', async () => {
      const supabase: RpcCapableClient = {
        async rpc() {
          return { data: null, error: { message: 'Account not found or access denied' } };
        },
      };

      await assert.rejects(
        () =>
          createTransferAtomic(supabase, {
            fromAccountId: 'acc-1',
            toAccountId: 'acc-2',
            amount: 100,
            transactionDate: '2026-12-18',
          }),
        /Account not found or access denied/,
      );
    });
  });

  describe('payRecurringBillAtomic', () => {
    it('calls pay_recurring_bill without p_user_id and returns parsed result', async () => {
      const calls: Array<{ fn: string; params: Record<string, unknown> }> = [];
      const supabase: RpcCapableClient = {
        async rpc(fn, params) {
          calls.push({ fn, params });
          return {
            data: {
              transaction_id: 'tx-99',
              new_balance: '450000.00',
              last_paid_date: '2026-12-18',
              next_due_date: '2027-01-18',
            },
            error: null,
          };
        },
      };

      const res = await payRecurringBillAtomic(supabase, 'bill-1', '2026-12-18');

      assert.deepEqual(res, {
        transactionId: 'tx-99',
        newBalance: 450000,
        lastPaidDate: '2026-12-18',
        nextDueDate: '2027-01-18',
      });
      assert.equal(calls[0].fn, 'pay_recurring_bill');
      assert.deepEqual(calls[0].params, {
        p_bill_id: 'bill-1',
        p_paid_date: '2026-12-18',
      });
      assert.equal('p_user_id' in calls[0].params, false);
    });

    it('rejects empty billId or invalid paidDate before calling rpc and propagates rpc errors', async () => {
      const supabase: RpcCapableClient = {
        async rpc() {
          return { data: null, error: { message: 'Recurring bill not found' } };
        },
      };

      await assert.rejects(() => payRecurringBillAtomic(supabase, ''), /Invalid bill ID/);
      await assert.rejects(
        () => payRecurringBillAtomic(supabase, 'bill-1', '18-12-2026'),
        /Invalid paid date/,
      );
      await assert.rejects(
        () => payRecurringBillAtomic(supabase, 'bill-1'),
        /Recurring bill not found/,
      );
    });
  });

  describe('updateTransactionAtomic', () => {
    it('calls update_transaction with normalized amount and optional settled flag', async () => {
      const calls: Array<{ fn: string; params: Record<string, unknown> }> = [];
      const supabase: RpcCapableClient = {
        async rpc(fn, params) {
          calls.push({ fn, params });
          return {
            data: { transaction_id: 'tx-1', is_settled: true },
            error: null,
          };
        },
      };

      const res = await updateTransactionAtomic(supabase, {
        transactionId: 'tx-1',
        type: 'expense',
        amount: 100.1 + 200.2,
        categoryId: 'cat-1',
        accountId: 'acc-1',
        transactionDate: '2026-12-18',
        note: 'Dinner',
      });

      assert.deepEqual(res, { transactionId: 'tx-1', isSettled: true });
      assert.equal(calls[0].fn, 'update_transaction');
      assert.deepEqual(calls[0].params, {
        p_transaction_id: 'tx-1',
        p_type: 'expense',
        p_amount: 300.3,
        p_category_id: 'cat-1',
        p_account_id: 'acc-1',
        p_transaction_date: '2026-12-18',
        p_note: 'Dinner',
        p_is_settled: null,
      });
      assert.equal('p_user_id' in calls[0].params, false);
    });

    it('rejects invalid inputs before rpc and throws on rpc errors', async () => {
      const supabase: RpcCapableClient = {
        async rpc() {
          return { data: null, error: { message: 'Transaction not found' } };
        },
      };

      await assert.rejects(
        () =>
          updateTransactionAtomic(supabase, {
            transactionId: '',
            type: 'expense',
            amount: 50,
            categoryId: 'cat-1',
            accountId: 'acc-1',
            transactionDate: '2026-12-18',
          }),
        /Invalid transaction ID/,
      );
      await assert.rejects(
        () =>
          updateTransactionAtomic(supabase, {
            transactionId: 'tx-1',
            type: 'expense',
            amount: -10,
            categoryId: 'cat-1',
            accountId: 'acc-1',
            transactionDate: '2026-12-18',
          }),
        /greater than 0/,
      );
      await assert.rejects(
        () =>
          updateTransactionAtomic(supabase, {
            transactionId: 'tx-1',
            type: 'expense',
            amount: 50,
            categoryId: 'cat-1',
            accountId: 'acc-1',
            transactionDate: '2026-12-18',
          }),
        /Transaction not found/,
      );
    });
  });
});
