import { SESSION_ENDED, clearLaunchCache, rememberResponse, rememberSignedIn } from './launchCache';
import { categoryTransactionCache, changesCategoryTransactions } from './categoryTransactionCache';
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const budgetBefore = categoryTransactionCache.getBudgetId();
  let switchingBudget = false;
  if (path === '/api/settings' && init?.method?.toUpperCase() === 'PATCH' && typeof init.body === 'string') {
    try { switchingBudget = 'budgetSyncId' in JSON.parse(init.body); } catch { /* Server validates the body. */ }
  }
  if (switchingBudget) clearLaunchCache();
  const cacheRevision = categoryTransactionCache.getRevision();
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers, credentials: 'include' });
  } catch (error) {
    if (switchingBudget && cacheRevision === categoryTransactionCache.getRevision()) categoryTransactionCache.activateBudget(budgetBefore);
    throw error;
  }

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    if (switchingBudget && cacheRevision === categoryTransactionCache.getRevision()) categoryTransactionCache.activateBudget(budgetBefore);
    const msg =
      typeof data === 'object' && data && 'error' in data
        ? String((data as { error: string }).error)
        : `Request failed (${res.status})`;
    // The session ended (expired or signed out elsewhere). Auth routes answer 401 for a wrong password too, so
    // only other routes count. App listens for the event and shows sign-in; saved data is wiped now.
    if (res.status === 401 && !path.startsWith('/api/auth/')) {
      rememberSignedIn(false);
      window.dispatchEvent(new Event(SESSION_ENDED));
    }
    throw new ApiError(msg, res.status);
  }

  const responseCurrent = cacheRevision === categoryTransactionCache.getRevision();
  if (changesCategoryTransactions(path, init?.method)) categoryTransactionCache.invalidate();
  if (path === '/api/actual/meta' && data && typeof data === 'object' && 'activeBudgetSyncId' in data
    && typeof data.activeBudgetSyncId === 'string' && responseCurrent) {
    categoryTransactionCache.activateBudget(data.activeBudgetSyncId);
  }
  if (responseCurrent) rememberResponse(path, init?.method, data);
  return data as T;
}

export function formatMoney(amount: number, currency = 'SGD', compact = false): string {
  const safe = Object.is(amount, -0) || (compact && Math.abs(amount) < 0.5) ? 0 : amount;
  const compactWhole = compact && Math.abs(safe) < 1000;
  try {
    return new Intl.NumberFormat('en-SG', {
      style: 'currency',
      currency: currency.toUpperCase(),
      notation: compact ? 'compact' : 'standard',
      minimumFractionDigits: compact ? (compactWhole ? 0 : 1) : 2,
      maximumFractionDigits: compact ? (compactWhole ? 0 : 2) : 2,
    }).format(safe);
  } catch {
    return `${currency.toUpperCase()} ${safe.toFixed(compactWhole ? 0 : 2)}`;
  }
}

export function formatSignedMoney(amount: number, currency = 'SGD'): string {
  const prefix = amount > 0 ? '+' : '';
  return `${prefix}${formatMoney(amount, currency)}`;
}

export function formatPct(pct: number | null | undefined): string {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return '—';
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(2)}%`;
}

export function formatPrice(price: number, currency = 'USD'): string {
  const digits = price >= 100 ? 2 : price >= 1 ? 3 : 5;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency.toUpperCase(),
      minimumFractionDigits: 2,
      maximumFractionDigits: digits,
    }).format(price);
  } catch {
    return `${currency} ${price.toFixed(digits)}`;
  }
}

export function formatDueBadge(days: number | null): { text: string; tone: 'rose' | 'amber' | 'zinc' } {
  if (days === null) return { text: 'No date', tone: 'zinc' };
  if (days < 0) return { text: `${Math.abs(days)}d overdue`, tone: 'rose' };
  if (days === 0) return { text: 'Due today', tone: 'amber' };
  if (days === 1) return { text: 'Tomorrow', tone: 'amber' };
  if (days <= 7) return { text: `In ${days}d`, tone: 'amber' };
  return { text: `In ${days}d`, tone: 'zinc' };
}
