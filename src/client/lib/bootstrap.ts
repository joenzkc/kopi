import type { BootstrapResponse } from '@shared/types';
import { apiFetch } from './api';
import { categoryTransactionCache } from './categoryTransactionCache';
import { rememberResponse, rememberSignedIn } from './launchCache';
import { currentMonthKey } from './recent';

interface PrefetchedBootstrap {
  url: string;
  promise: Promise<BootstrapResponse | null>;
}

declare global {
  interface Window {
    __kopiBootstrap?: PrefetchedBootstrap;
  }
}

export function bootstrapUrl(includeHome: boolean, month = currentMonthKey()): string {
  return `/api/bootstrap?month=${encodeURIComponent(month)}${includeHome ? '&include=home' : ''}`;
}

/**
 * Fetches startup auth, settings, metadata, and (when opening on Home) Home's overview/budget/miles
 * in a single round-trip. Reuses the early prefetch kicked off in index.html when its URL matches.
 */
export async function fetchBootstrap(includeHome: boolean): Promise<BootstrapResponse> {
  const url = bootstrapUrl(includeHome);
  let prefetched: PrefetchedBootstrap | undefined;
  if (typeof window !== 'undefined' && window.__kopiBootstrap) {
    prefetched = window.__kopiBootstrap;
    delete window.__kopiBootstrap;
  }

  let data: BootstrapResponse | null = null;
  if (prefetched && prefetched.url === url) {
    data = await prefetched.promise;
  }
  if (!data) {
    data = await apiFetch<BootstrapResponse>(url);
  }

  rememberSignedIn(data.auth.authenticated);
  if (data.auth.authenticated) {
    const budgetSyncId = data.meta?.activeBudgetSyncId ?? data.overview?.budgetSyncId;
    if (budgetSyncId) {
      categoryTransactionCache.activateBudget(budgetSyncId);
    }
    if (data.meta) rememberResponse('/api/actual/meta', 'GET', data.meta);
    if (data.settings) rememberResponse('/api/settings', 'GET', data.settings);
    if (typeof data.pendingCount === 'number') {
      rememberResponse('/api/inbox?status=pending_review', 'GET', { pendingCount: data.pendingCount });
    }
    if (data.overview) rememberResponse('/api/overview', 'GET', data.overview);
    const budgetMonth = data.budgetMonth || data.budget?.month;
    if (data.budget && budgetMonth) {
      rememberResponse(`/api/budget?month=${budgetMonth}`, 'GET', data.budget);
    }
    if (data.miles) rememberResponse('/api/miles', 'GET', data.miles);
  }

  return data;
}
