import { createHash } from 'node:crypto';
import type { ActualPayee, ActualTransaction, PayeeHistoryPreview } from '../../shared/types';
import * as actual from '../actual/client';

export interface PayeeMatch {
  raw: string;
  match: 'exact' | 'contains';
  containsText?: string;
}

/** Use the same imported description as the future-import rule, never the current display payee. */
export function matchingHistory(transactions: ActualTransaction[], payees: ActualPayee[], targetId: string | undefined, criteria: PayeeMatch) {
  const text = (criteria.match === 'contains' ? criteria.containsText || '' : criteria.raw).trim().toLowerCase();
  const transfers = new Set(payees.filter((p) => p.transfer_acct).map((p) => p.id));
  const matches: ActualTransaction[] = [];
  let excludedCount = 0;
  const seen = new Set<string>();
  for (const tx of transactions) {
    if (seen.has(tx.id)) continue;
    seen.add(tx.id);
    const description = (tx.imported_payee || '').trim().toLowerCase();
    if (!text || !description || (criteria.match === 'exact' ? description !== text : !description.includes(text))) continue;
    if (targetId && tx.payee === targetId) continue;
    if (tx.transfer_id || (tx.payee && transfers.has(tx.payee)) || tx.is_parent || tx.is_child || tx.subtransactions?.length) {
      excludedCount++;
      continue;
    }
    matches.push(tx);
  }
  return { matches: matches.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id)), excludedCount };
}

export async function previewPayeeHistory(criteria: PayeeMatch, targetId?: string): Promise<PayeeHistoryPreview> {
  const [accounts, payees] = await Promise.all([actual.getAccounts(false), actual.getPayees()]);
  const transactions: ActualTransaction[] = [];
  // Include closed accounts and all dates (Actual requires since_date), with bounded concurrency.
  // A failed account read fails the whole preview.
  for (let start = 0; start < accounts.length; start += 4) {
    const batch = await Promise.all(accounts.slice(start, start + 4).map((account) => actual.getAccountTransactions(account.id, '0001-01-01')));
    for (const rows of batch) transactions.push(...rows);
  }
  const { matches, excludedCount } = matchingHistory(transactions, payees, targetId, criteria);
  const token = createHash('sha256').update(JSON.stringify({
    criteria, targetId: targetId || null,
    // Detect edits as well as arrivals/removals before applying the reviewed scope.
    matches: matches.map((tx) => [tx.id, tx.account, tx.date, tx.amount, tx.payee, tx.imported_payee, tx.category, tx.notes, tx.cleared, tx.reconciled]),
  })).digest('hex');
  const accountNames = new Map(accounts.map((account) => [account.id, account.name]));
  return {
    token, excludedCount,
    transactions: matches.map((tx) => ({
      id: tx.id, date: tx.date, description: tx.imported_payee!,
      accountName: accountNames.get(tx.account) || 'Account', amount: tx.amount,
    })),
  };
}
