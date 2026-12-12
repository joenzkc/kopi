import type { RecentTransaction } from '@shared/types';
import { hasReconciledSubtransaction, hasTransferSubtransaction } from '@shared/splits';
import { apiFetch } from './api';

export function canDeleteTransaction(transaction: RecentTransaction): boolean {
  if (transaction.reconciled || transaction.is_child) return false;
  if (hasReconciledSubtransaction(transaction) || hasTransferSubtransaction(transaction)) {
    return false;
  }
  return true;
}

export async function deleteTransaction(transaction: RecentTransaction, init?: RequestInit): Promise<void> {
  const query = new URLSearchParams({ accountId: transaction.account, date: transaction.date });
  await apiFetch(`/api/transactions/${encodeURIComponent(transaction.id)}?${query}`, { ...init, method: 'DELETE' });
}
