import type { RecentTransaction } from '@shared/types';
import { apiFetch } from './api';

export function canDeleteTransaction(transaction: RecentTransaction): boolean {
  return !transaction.reconciled && !transaction.is_parent && !transaction.is_child &&
    !transaction.subtransactions?.length && !transaction.isTransfer && !transaction.transfer_id;
}

export async function deleteTransaction(transaction: RecentTransaction, init?: RequestInit): Promise<void> {
  const query = new URLSearchParams({ accountId: transaction.account, date: transaction.date });
  await apiFetch(`/api/transactions/${encodeURIComponent(transaction.id)}?${query}`, { ...init, method: 'DELETE' });
}
