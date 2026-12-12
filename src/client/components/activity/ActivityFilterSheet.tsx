import { useMemo } from 'react';
import type { ActualAccount, ActualCategory, ActualCategoryGroup, RecentTransaction } from '@shared/types';
import { Sheet } from '../Sheet';
import { Button } from '@client/components/ui/button';
import { Label } from '@client/components/ui/label';
import { Segmented } from '@client/components/ui/segmented';
import { Select, type SelectGroup, type SelectOption } from '@client/components/ui/select';

export type ActivityKind = 'all' | 'out' | 'in' | 'transfers';

/** `null` = any; `''` (category only) = uncategorized. */
export interface ActivityFilters {
  kind: ActivityKind;
  categoryId: string | null;
  accountId: string | null;
}

export const NO_FILTERS: ActivityFilters = { kind: 'all', categoryId: null, accountId: null };

export const KIND_LABELS: Record<ActivityKind, string> = { all: 'All', out: 'Money out', in: 'Money in', transfers: 'Transfers' };

export const ANY_FILTER = '__any';

export function activeFilterCount(f: ActivityFilters): number {
  return (f.kind !== 'all' ? 1 : 0) + (f.categoryId !== null ? 1 : 0) + (f.accountId !== null ? 1 : 0);
}

export function useActivityFilterOptions({
  transactions,
  categories,
  categoryGroups = [],
  accounts,
}: {
  transactions: RecentTransaction[];
  categories: ActualCategory[];
  categoryGroups?: ActualCategoryGroup[];
  accounts: ActualAccount[];
}) {
  // Only offer categories/accounts that appear in the loaded activity, with how often they appear.
  const { categoryCounts, accountCounts, uncategorized } = useMemo(() => {
    const cats = new Map<string, number>();
    const accts = new Map<string, number>();
    let none = 0;
    for (const t of transactions) {
      if (t.subtransactions?.length) {
        const subCats = new Set<string>();
        let subUncat = false;
        for (const sub of t.subtransactions) {
          if (sub.category) subCats.add(sub.category);
          else if (!sub.isTransfer) subUncat = true;
        }
        for (const id of subCats) cats.set(id, (cats.get(id) || 0) + 1);
        if (subUncat) none++;
      } else if (t.category) {
        cats.set(t.category, (cats.get(t.category) || 0) + 1);
      } else if (!t.isTransfer) {
        none++;
      }
      accts.set(t.account, (accts.get(t.account) || 0) + 1);
    }
    return { categoryCounts: cats, accountCounts: accts, uncategorized: none };
  }, [transactions]);

  const categoryOptions = useMemo(() => {
    const byId = new Map(categories.map((c) => [c.id, c]));
    const groups: SelectGroup[] = [{ key: '__any__', label: 'Any', options: [{ value: ANY_FILTER, label: 'All categories' }] }];
    const seen = new Set<string>();
    for (const g of categoryGroups) {
      const opts: SelectOption[] = categories
        .filter((c) => c.group_id === g.id && categoryCounts.has(c.id))
        .map((c) => {
          seen.add(c.id);
          return { value: c.id, label: c.name, hint: categoryCounts.get(c.id) };
        });
      if (opts.length) groups.push({ key: g.id, label: g.name, options: opts });
    }
    const rest: SelectOption[] = [...categoryCounts.keys()]
      .filter((id) => !seen.has(id))
      .map((id) => ({ value: id, label: byId.get(id)?.name || 'Unknown category', hint: categoryCounts.get(id) }));
    if (uncategorized) rest.push({ value: '', label: 'Uncategorized', hint: uncategorized });
    if (rest.length) groups.push({ key: '__other__', label: 'Other', options: rest });
    return groups;
  }, [categories, categoryGroups, categoryCounts, uncategorized]);

  const accountOptions = useMemo<SelectOption[]>(() => {
    const names = new Map(accounts.map((a) => [a.id, a.name]));
    const used = [...accountCounts.entries()]
      .map(([id, n]) => ({ value: id, label: names.get(id) || 'Unknown account', hint: n }))
      .sort((a, b) => b.hint - a.hint);
    return [{ value: ANY_FILTER, label: 'All accounts' }, ...used];
  }, [accounts, accountCounts]);

  return { categoryOptions, accountOptions };
}

export function matchesFilters(t: RecentTransaction, f: ActivityFilters): boolean {
  if (f.kind === 'out' && (t.amount >= 0 || t.isTransfer)) return false;
  if (f.kind === 'in' && (t.amount <= 0 || t.isTransfer)) return false;
  if (f.kind === 'transfers' && !t.isTransfer) return false;
  if (f.categoryId !== null) {
    if (t.subtransactions?.length) {
      if (f.categoryId === '') {
        if (!t.subtransactions.some((sub) => !sub.category && !sub.isTransfer)) return false;
      } else if (!t.subtransactions.some((sub) => sub.category === f.categoryId)) {
        return false;
      }
    } else if (f.categoryId === '') {
      if (t.category || t.isTransfer) return false;
    } else if (t.category !== f.categoryId) {
      return false;
    }
  }
  if (f.accountId !== null && t.account !== f.accountId) return false;
  return true;
}

export function ActivityFilterSheet({
  open,
  onClose,
  filters,
  onChange,
  transactions,
  categories,
  categoryGroups = [],
  accounts,
  resultCount,
}: {
  open: boolean;
  onClose: () => void;
  filters: ActivityFilters;
  onChange: (next: ActivityFilters) => void;
  transactions: RecentTransaction[];
  categories: ActualCategory[];
  categoryGroups?: ActualCategoryGroup[];
  accounts: ActualAccount[];
  resultCount: number;
}) {
  const { categoryOptions, accountOptions } = useActivityFilterOptions({
    transactions,
    categories,
    categoryGroups,
    accounts,
  });

  const kindOptions: Array<{ value: ActivityKind; label: string }> = [
    { value: 'all', label: 'All' },
    { value: 'out', label: 'Out' },
    { value: 'in', label: 'In' },
    { value: 'transfers', label: 'Transfers' },
  ];
  const active = activeFilterCount(filters);

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Filter activity"
      subtitle="Last 60 days"
      footer={
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={active === 0}
            onClick={() => onChange(NO_FILTERS)}
            className="h-12 flex-1 rounded-2xl text-body"
          >
            Clear all
          </Button>
          <Button type="button" variant="default" onClick={onClose} className="h-12 flex-[2] rounded-2xl text-body tabular-nums">
            Show {resultCount} {resultCount === 1 ? 'transaction' : 'transactions'}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-1.5">
          <span className="text-label" style={{ color: 'var(--text-muted)' }}>
            Type
          </span>
          <Segmented
            ariaLabel="Type"
            value={filters.kind}
            onChange={(kind) => onChange({ ...filters, kind })}
            options={kindOptions}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="activity-filter-category" className="text-label" style={{ color: 'var(--text-muted)' }}>
            Category
          </Label>
          <Select
            id="activity-filter-category"
            value={filters.categoryId ?? ANY_FILTER}
            options={categoryOptions}
            onValueChange={(v) => onChange({ ...filters, categoryId: v === ANY_FILTER ? null : v })}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="activity-filter-account" className="text-label" style={{ color: 'var(--text-muted)' }}>
            Account
          </Label>
          <Select
            id="activity-filter-account"
            value={filters.accountId ?? ANY_FILTER}
            options={accountOptions}
            onValueChange={(v) => onChange({ ...filters, accountId: v === ANY_FILTER ? null : v })}
          />
        </div>
      </div>
    </Sheet>
  );
}
