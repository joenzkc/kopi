import type { ActualTransaction, EnrichedSubtransaction, RecentTransaction } from './types';

export function isSplitTransaction(
  tx: Pick<ActualTransaction, 'is_parent' | 'subtransactions'> | null | undefined,
): boolean {
  return Boolean(tx && (tx.is_parent || (tx.subtransactions && tx.subtransactions.length > 0)));
}

export function hasTransferSubtransaction(
  tx: Pick<RecentTransaction, 'subtransactions'> | null | undefined,
): boolean {
  return Boolean(tx?.subtransactions?.some((sub) => sub.isTransfer || Boolean(sub.transfer_id)));
}

export function hasReconciledSubtransaction(
  tx: Pick<ActualTransaction, 'subtransactions'> | null | undefined,
): boolean {
  return Boolean(tx?.subtransactions?.some((sub) => Boolean(sub.reconciled)));
}

/** Concise category/split summary for compact transaction rows across Account, Activity, and Home. */
export function formatTransactionCategory(
  tx: Pick<RecentTransaction, 'isTransfer' | 'categoryName' | 'is_parent' | 'subtransactions'>,
): string | null {
  if (tx.isTransfer) return null;
  const subs = tx.subtransactions;
  if (tx.is_parent || (subs && subs.length > 0)) {
    if (!subs || subs.length === 0) return 'Split';
    const categories = Array.from(
      new Set(subs.map((sub) => sub.categoryName?.trim()).filter((name): name is string => Boolean(name))),
    );
    const hasUncategorized = subs.some((sub) => !sub.categoryName);
    const countLabel = `${subs.length} ${subs.length === 1 ? 'item' : 'items'}`;
    if (categories.length === 1 && !hasUncategorized) {
      return `${categories[0]} · ${countLabel}`;
    }
    if (categories.length === 2 && !hasUncategorized) {
      return `${categories[0]}, ${categories[1]} · ${countLabel}`;
    }
    return `Split · ${countLabel}`;
  }
  return tx.categoryName || 'Uncategorized';
}

/** Label for a single split subtransaction line (prefers distinct item payee, then note, then category). */
export function formatSubtransactionLabel(
  sub: Pick<EnrichedSubtransaction, 'payeeName' | 'notes' | 'categoryName'>,
  parentPayeeName?: string | null,
): { primary: string; secondary: string | null } {
  const parentNorm = parentPayeeName?.trim().toLowerCase() || '';
  const subPayee = sub.payeeName?.trim() || '';
  const distinctPayee = subPayee && subPayee.toLowerCase() !== parentNorm ? subPayee : '';
  const note = sub.notes?.trim() || '';
  const cat = sub.categoryName?.trim() || 'Uncategorized';

  if (distinctPayee) {
    return {
      primary: distinctPayee,
      secondary: [cat, note || null].filter(Boolean).join(' · '),
    };
  }
  if (note) {
    return {
      primary: note,
      secondary: cat,
    };
  }
  return {
    primary: cat,
    secondary: null,
  };
}
