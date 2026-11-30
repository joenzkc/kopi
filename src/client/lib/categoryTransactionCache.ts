import type { RecentTransaction } from '@shared/types';

export interface CategoryTransactionKey {
  budgetId: string;
  month: string;
  categoryId: string;
}

export class SupersededCategoryRequest extends Error {}

/** Session-only snapshots. Every opening revalidates; old responses cannot undo invalidation. */
export class CategoryTransactionCache {
  private budgetId: string | null = null;
  private revision = 0;
  private entries = new Map<string, { at: number; rows: RecentTransaction[] }>();
  private pending = new Map<string, Promise<RecentTransaction[]>>();
  private listeners = new Set<() => void>();

  constructor(private now = Date.now, private maxAge = 5 * 60_000, private limit = 16) {}

  getRevision = () => this.revision;
  getBudgetId = () => this.budgetId;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  activateBudget(budgetId: string | null) {
    if (this.budgetId === budgetId) return;
    this.budgetId = budgetId;
    this.invalidate();
  }

  suspend() {
    this.budgetId = null;
    this.invalidate();
  }

  invalidate() {
    this.revision++;
    this.entries.clear();
    this.pending.clear();
    for (const listener of this.listeners) listener();
  }

  private identity(key: CategoryTransactionKey) {
    return JSON.stringify([key.budgetId, key.month, key.categoryId]);
  }

  peek(key: CategoryTransactionKey): RecentTransaction[] | null {
    if (!key.budgetId || key.budgetId !== this.budgetId) return null;
    const id = this.identity(key);
    const entry = this.entries.get(id);
    if (!entry) return null;
    if (this.now() - entry.at >= this.maxAge) {
      this.entries.delete(id);
      return null;
    }
    this.entries.delete(id);
    this.entries.set(id, entry);
    return entry.rows;
  }

  load(key: CategoryTransactionKey, fetchRows: () => Promise<RecentTransaction[]>): Promise<RecentTransaction[]> {
    if (!key.budgetId || key.budgetId !== this.budgetId) return Promise.reject(new SupersededCategoryRequest());
    const id = this.identity(key);
    const existing = this.pending.get(id);
    if (existing) return existing;
    const revision = this.revision;
    const request = Promise.resolve().then(fetchRows).then((rows) => {
      if (revision !== this.revision) throw new SupersededCategoryRequest();
      this.entries.delete(id);
      this.entries.set(id, { at: this.now(), rows });
      while (this.entries.size > this.limit) this.entries.delete(this.entries.keys().next().value!);
      return rows;
    }).finally(() => {
      if (this.pending.get(id) === request) this.pending.delete(id);
    });
    this.pending.set(id, request);
    return request;
  }
}

export const categoryTransactionCache = new CategoryTransactionCache();

/** Writes that can change transaction rows, their display names, or the selected budget. */
export function changesCategoryTransactions(path: string, method?: string): boolean {
  if (!method || ['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())) return false;
  return /^\/api\/(budget|transactions|accounts|payees|inbox|schedules|v1)(\/|\?|$)/.test(path)
    || path === '/api/portfolio/sync-actual';
}
