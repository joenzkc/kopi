import * as actual from './client';
import type { ActualSubtransactionWrite } from './client';
import type { SplitItemInput } from '../../shared/types';

export class SplitValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SplitValidationError';
  }
}

/**
 * Validates split items against the parent amount and account/category rules,
 * resolves any per-item payee names to Actual payee UUIDs (since Actual's
 * normalizeTransactions/updateTransaction only resolves payee_name on the parent),
 * and produces the payload expected by actual-http-api.
 */
export async function prepareSubtransactions(options: {
  accountId: string;
  totalAmountCents: number;
  items: SplitItemInput[];
  /** Pass when updating an existing transaction so child payees inherit or reset cleanly. */
  defaultPayeeId?: string | null;
  /** Existing child IDs on the parent transaction, so only real IDs are preserved on PATCH. */
  existingChildIds?: Set<string>;
  /** Include explicit `payee: defaultPayeeId` when item has no custom payee (needed on PATCH). */
  includeDefaultPayee?: boolean;
}): Promise<ActualSubtransactionWrite[]> {
  const { accountId, totalAmountCents, items, defaultPayeeId, existingChildIds, includeDefaultPayee } = options;
  if (items.length < 2) {
    throw new SplitValidationError('A split transaction needs at least 2 items.');
  }

  const sum = items.reduce((acc, item) => acc + item.amount, 0);
  if (sum !== totalAmountCents) {
    const diff = (totalAmountCents - sum) / 100;
    const formatted = Math.abs(diff).toFixed(2);
    throw new SplitValidationError(`Split items must add up to the total (off by ${formatted}).`);
  }

  const hasCategory = items.some((item) => Boolean(item.category));
  if (hasCategory) {
    const [accounts, categories] = await Promise.all([
      actual.getAccounts(false),
      actual.getCategories(),
    ]);
    const account = accounts.find((a) => a.id === accountId);
    if (account?.offbudget) {
      throw new SplitValidationError('Off-budget accounts cannot use budget categories on split items.');
    }
    const validCategories = new Set(categories.map((cat) => cat.id));
    for (const item of items) {
      if (item.category && !validCategories.has(item.category)) {
        throw new SplitValidationError('One of the split categories no longer exists. Pick another category.');
      }
    }
  }

  // Deduplicate payee name resolutions across split lines so we don't call ensurePayeeByName repeatedly.
  const payeeIdCache = new Map<string, string>();
  const resolveItemPayee = async (name: string): Promise<string> => {
    const key = name.trim().toLowerCase();
    const cached = payeeIdCache.get(key);
    if (cached) return cached;
    const id = await actual.ensurePayeeByName(name.trim());
    payeeIdCache.set(key, id);
    return id;
  };

  const out: ActualSubtransactionWrite[] = [];
  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx]!;
    const trimmedPayee = item.payeeName?.trim() || '';
    const trimmedNotes = item.notes?.trim() || '';

    const entry: ActualSubtransactionWrite = {
      amount: item.amount,
      category: item.category ?? null,
      notes: trimmedNotes ? trimmedNotes : null,
      sort_order: -(idx + 1),
    };

    if (item.id && existingChildIds?.has(item.id)) {
      entry.id = item.id;
    }

    if (trimmedPayee) {
      entry.payee = await resolveItemPayee(trimmedPayee);
    } else if (includeDefaultPayee) {
      entry.payee = defaultPayeeId ?? null;
    }

    out.push(entry);
  }

  return out;
}
