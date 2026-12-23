import { config } from '../config';
import { getSetting, setSetting } from '../db';
import type {
  ActualAccount,
  ActualBudget,
  ActualCategory,
  ActualCategoryGroup,
  ActualPayee,
  ActualSchedule,
  ActualTransaction,
  RecurConfig,
} from '../../shared/types';

class ActualApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
    this.name = 'ActualApiError';
  }
}

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const metaCache = new Map<string, CacheEntry<unknown>>();
const inflight = new Map<string, Promise<unknown>>();
let cacheGeneration = 0;
const META_TTL_MS = 15_000;

function getCached<T>(key: string): T | null {
  const entry = metaCache.get(key);
  if (entry && entry.expiresAt > Date.now()) {
    return entry.data as T;
  }
  return null;
}

function setCached<T>(key: string, data: T, ttl = META_TTL_MS): T {
  metaCache.set(key, { data, expiresAt: Date.now() + ttl });
  return data;
}

/** Deduplicates concurrent reads for the same key and caches the result for `ttl` ms (unless invalidated mid-flight). */
function cachedFetch<T>(key: string, ttl: number, loader: () => Promise<T>): Promise<T> {
  const cached = getCached<T>(key);
  if (cached !== null) return Promise.resolve(cached);
  const running = inflight.get(key);
  if (running) return running as Promise<T>;
  const gen = cacheGeneration;
  const task = loader()
    .then((data) => {
      if (ttl > 0 && cacheGeneration === gen) setCached(key, data, ttl);
      return data;
    })
    .finally(() => {
      if (inflight.get(key) === task) inflight.delete(key);
    });
  inflight.set(key, task);
  return task;
}

/** Deduplicates concurrent reads without caching across sequential requests. */
function dedupeInflight<T>(key: string, loader: () => Promise<T>): Promise<T> {
  const running = inflight.get(key);
  if (running) return running as Promise<T>;
  const task = loader().finally(() => {
    if (inflight.get(key) === task) inflight.delete(key);
  });
  inflight.set(key, task);
  return task;
}

export function invalidateActualCache(): void {
  cacheGeneration += 1;
  metaCache.clear();
  inflight.clear();
}

/** Clears budget-scoped cached data after writes while keeping the budget list cached. */
function invalidateBudgetCache(): void {
  cacheGeneration += 1;
  for (const key of metaCache.keys()) {
    if (key !== 'budgets') metaCache.delete(key);
  }
  for (const key of inflight.keys()) {
    if (key !== 'budgets') inflight.delete(key);
  }
}

const READ_RETRY_DELAY_MS = 1200;

/**
 * actual-http-api's session with the Actual server expires periodically; the first requests after that
 * fail with a 500 ("token-expired") while it signs in again. Reads are retried once after a short pause
 * to ride that out. Writes are never retried, so a blip can't create duplicate transactions.
 */
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method || 'GET').toUpperCase();
  try {
    return await requestOnce<T>(path, init);
  } catch (err) {
    const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    const retryable = method === 'GET' && !isTimeout && (!(err instanceof ActualApiError) || err.status >= 500);
    if (!retryable) throw err;
    console.warn(`Actual API read failed, retrying once: ${err instanceof Error ? err.message.slice(0, 160) : String(err)}`);
    await new Promise((resolve) => setTimeout(resolve, READ_RETRY_DELAY_MS));
    return requestOnce<T>(path, init);
  }
}

async function requestOnce<T>(path: string, init?: RequestInit): Promise<T> {
  const base = config.actualApiUrl.endsWith('/v1') ? config.actualApiUrl : `${config.actualApiUrl}/v1`;
  const url = `${base}${path}`;
  const headers = new Headers(init?.headers);
  if (config.actualApiKey) {
    headers.set('x-api-key', config.actualApiKey);
  }
  if (init?.body && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }

  const res = await fetch(url, {
    ...init,
    headers,
    signal: AbortSignal.timeout(20_000),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new ActualApiError(`Actual API ${res.status} (${path}): ${text.slice(0, 300)}`, res.status);
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  return (await res.text()) as unknown as T;
}

export async function getBudgets(): Promise<ActualBudget[]> {
  return cachedFetch('budgets', 60_000, async () => {
    const res = await request<{ data: ActualBudget[] }>('/budgets');
    // Deduplicate by groupId (actual-http-api returns local + remote entries)
    const seen = new Map<string, ActualBudget>();
    for (const b of res.data || []) {
      const key = b.groupId || b.cloudFileId || b.name;
      const existing = seen.get(key);
      if (!existing || (b.id && !existing.id)) {
        seen.set(key, b);
      }
    }
    return Array.from(seen.values());
  });
}

/** Fast syncId lookup that skips /v1/budgets when budget_sync_id is already configured in SQLite or env. */
async function resolveSyncIdOnly(): Promise<string> {
  const configured = getSetting('budget_sync_id') || config.actualBudgetSyncId;
  if (configured) return configured;
  return (await resolveBudgetSyncId()).syncId;
}

export async function resolveBudgetSyncId(): Promise<{ syncId: string; budgetName: string | null }> {
  const configured = getSetting('budget_sync_id') || config.actualBudgetSyncId;
  const budgets = await getBudgets();
  if (configured) {
    const match = budgets.find((b) => b.groupId === configured || b.cloudFileId === configured || b.id === configured);
    return { syncId: configured, budgetName: match?.name ?? null };
  }
  const first = budgets.find((b) => b.groupId) || budgets[0];
  if (!first || !first.groupId) {
    throw new ActualApiError('No Actual budgets found on actual-http-api', 404);
  }
  setSetting('budget_sync_id', first.groupId);
  return { syncId: first.groupId, budgetName: first.name };
}

export async function getAccounts(includeBalances = true): Promise<ActualAccount[]> {
  const syncId = await resolveSyncIdOnly();
  const fullKey = `accounts:${syncId}:true`;
  if (!includeBalances) {
    // Reuse accounts-with-balances when cached or already in-flight (it's a strict superset).
    const fullCached = getCached<ActualAccount[]>(fullKey);
    if (fullCached) return fullCached;
    const fullInflight = inflight.get(fullKey);
    if (fullInflight) return fullInflight as Promise<ActualAccount[]>;
  }
  const key = `accounts:${syncId}:${includeBalances}`;
  return cachedFetch(key, 10_000, async () => {
    const qs = includeBalances ? '?include_balances=true' : '';
    const res = await request<{ data: ActualAccount[] }>(`/budgets/${encodeURIComponent(syncId)}/accounts${qs}`);
    return res.data || [];
  });
}

export async function getAccountBalance(accountId: string): Promise<number> {
  const syncId = await resolveSyncIdOnly();
  const res = await request<{ data: number }>(
    `/budgets/${encodeURIComponent(syncId)}/accounts/${encodeURIComponent(accountId)}/balance`,
  );
  return Number(res.data ?? 0);
}

export async function getPayees(): Promise<ActualPayee[]> {
  const syncId = await resolveSyncIdOnly();
  const key = `payees:${syncId}`;
  return cachedFetch(key, 30_000, async () => {
    const res = await request<{ data: ActualPayee[] }>(`/budgets/${encodeURIComponent(syncId)}/payees`);
    return res.data || [];
  });
}

export async function ensurePayeeByName(name: string): Promise<string> {
  const trimmed = name.trim();
  const payees = await getPayees();
  const existing = payees.find((p) => p.name.toLowerCase() === trimmed.toLowerCase() && !p.transfer_acct);
  if (existing) return existing.id;

  const syncId = await resolveSyncIdOnly();
  const created = await request<{ data?: string; id?: string }>(
    `/budgets/${encodeURIComponent(syncId)}/payees`,
    {
      method: 'POST',
      body: JSON.stringify({ payee: { name: trimmed } }),
    },
  );
  invalidateBudgetCache();
  if (typeof created.data === 'string') return created.data;
  if (typeof created.id === 'string') return created.id;
  // Re-fetch to locate the newly created payee UUID
  const refreshed = await getPayees();
  const found = refreshed.find((p) => p.name.toLowerCase() === trimmed.toLowerCase());
  if (!found) throw new ActualApiError(`Created payee "${trimmed}" but could not resolve ID`, 500);
  return found.id;
}

export async function getCategories(): Promise<ActualCategory[]> {
  const syncId = await resolveSyncIdOnly();
  const key = `categories:${syncId}`;
  return cachedFetch(key, 30_000, async () => {
    const res = await request<{ data: ActualCategory[] }>(`/budgets/${encodeURIComponent(syncId)}/categories`);
    return res.data || [];
  });
}

export async function getCategoryGroups(): Promise<ActualCategoryGroup[]> {
  const syncId = await resolveSyncIdOnly();
  const key = `categorygroups:${syncId}`;
  return cachedFetch(key, 30_000, async () => {
    const res = await request<{ data: ActualCategoryGroup[] }>(`/budgets/${encodeURIComponent(syncId)}/categorygroups`);
    return res.data || [];
  });
}

/** Creates a category in a group; returns the new id when actual-http-api reports it. */
export async function createCategory(input: { name: string; groupId: string; isIncome?: boolean }): Promise<string | null> {
  const { syncId } = await resolveBudgetSyncId();
  const res = await request<{ data?: string }>(`/budgets/${encodeURIComponent(syncId)}/categories`, {
    method: 'POST',
    body: JSON.stringify({
      category: { name: input.name, group_id: input.groupId, is_income: Boolean(input.isIncome) },
    }),
  });
  invalidateBudgetCache();
  return typeof res?.data === 'string' ? res.data : null;
}

export async function updateCategory(categoryId: string, fields: { name?: string; group_id?: string; hidden?: boolean }): Promise<void> {
  const { syncId } = await resolveBudgetSyncId();
  await request(`/budgets/${encodeURIComponent(syncId)}/categories/${encodeURIComponent(categoryId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ category: fields }),
  });
  invalidateBudgetCache();
}

/** Creates a category group; returns the new id when actual-http-api reports it. */
export async function createCategoryGroup(input: { name: string; isIncome?: boolean }): Promise<string | null> {
  const { syncId } = await resolveBudgetSyncId();
  const res = await request<{ data?: string }>(`/budgets/${encodeURIComponent(syncId)}/categorygroups`, {
    method: 'POST',
    body: JSON.stringify({ category_group: { name: input.name, is_income: Boolean(input.isIncome) } }),
  });
  invalidateBudgetCache();
  return typeof res?.data === 'string' ? res.data : null;
}

export async function updateCategoryGroup(groupId: string, fields: { name?: string; hidden?: boolean }): Promise<void> {
  const { syncId } = await resolveBudgetSyncId();
  await request(`/budgets/${encodeURIComponent(syncId)}/categorygroups/${encodeURIComponent(groupId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ category_group: fields }),
  });
  invalidateBudgetCache();
}

interface InflightTxEntry {
  syncId: string;
  accountId: string;
  since?: string;
  until?: string;
  promise: Promise<ActualTransaction[]>;
}
const inflightTxRanges: InflightTxEntry[] = [];

export async function getAccountTransactions(
  accountId: string,
  sinceDate?: string,
  untilDate?: string,
): Promise<ActualTransaction[]> {
  const syncId = await resolveSyncIdOnly();
  // Reuse an already in-flight request for the same account if its date window covers the requested range.
  if (sinceDate && untilDate) {
    const cover = inflightTxRanges.find(
      (e) =>
        e.syncId === syncId &&
        e.accountId === accountId &&
        e.since !== undefined &&
        e.until !== undefined &&
        e.since <= sinceDate &&
        e.until >= untilDate,
    );
    if (cover) {
      const txs = await cover.promise;
      return txs.filter((t) => t.date >= sinceDate && t.date <= untilDate);
    }
  }

  const params = new URLSearchParams();
  if (sinceDate) params.set('since_date', sinceDate);
  if (untilDate) params.set('until_date', untilDate);
  const qs = params.toString() ? `?${params.toString()}` : '';
  const key = `tx:${syncId}:${accountId}:${qs}`;
  return dedupeInflight(key, () => {
    const promise = request<{ data: ActualTransaction[] }>(
      `/budgets/${encodeURIComponent(syncId)}/accounts/${encodeURIComponent(accountId)}/transactions${qs}`,
    ).then((res) => res.data || []);
    const entry: InflightTxEntry = { syncId, accountId, since: sinceDate, until: untilDate, promise };
    inflightTxRanges.push(entry);
    return promise.finally(() => {
      const idx = inflightTxRanges.indexOf(entry);
      if (idx !== -1) inflightTxRanges.splice(idx, 1);
    });
  });
}

export interface ActualSubtransactionWrite {
  id?: string;
  amount: number;
  payee?: string | null;
  category?: string | null;
  notes?: string | null;
  sort_order?: number;
}

export async function addTransaction(
  accountId: string,
  tx: {
    date: string;
    amount: number;
    payee_name?: string;
    payee?: string;
    category?: string;
    notes?: string;
    cleared?: boolean;
    imported_id?: string;
    schedule?: string;
    subtransactions?: ActualSubtransactionWrite[];
  },
  opts: { runTransfers?: boolean } = {},
): Promise<void> {
  const { syncId } = await resolveBudgetSyncId();
  await request(`/budgets/${encodeURIComponent(syncId)}/accounts/${encodeURIComponent(accountId)}/transactions`, {
    method: 'POST',
    body: JSON.stringify({
      learnCategories: false,
      runTransfers: Boolean(opts.runTransfers),
      transaction: {
        account: accountId,
        ...tx,
      },
    }),
  });
  invalidateBudgetCache();
}

export async function updateTransaction(
  id: string,
  transaction: Partial<Pick<ActualTransaction, 'amount' | 'date' | 'payee' | 'category' | 'notes' | 'cleared'>> & {
    subtransactions?: ActualSubtransactionWrite[];
  },
): Promise<void> {
  const { syncId } = await resolveBudgetSyncId();
  await request(`/budgets/${encodeURIComponent(syncId)}/transactions/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ transaction }),
  });
  invalidateBudgetCache();
}

export async function deleteTransaction(id: string): Promise<void> {
  const { syncId } = await resolveBudgetSyncId();
  await request(`/budgets/${encodeURIComponent(syncId)}/transactions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  invalidateBudgetCache();
}

export async function importTransactions(
  accountId: string,
  transactions: Array<{
    date: string;
    amount: number;
    payee_name?: string;
    imported_payee?: string;
    category?: string;
    notes?: string;
    cleared?: boolean;
    imported_id?: string;
    subtransactions?: ActualSubtransactionWrite[];
  }>,
): Promise<{ added: string[]; updated: string[] }> {
  const { syncId } = await resolveBudgetSyncId();
  const res = await request<{ data: { added: string[]; updated: string[] } }>(
    `/budgets/${encodeURIComponent(syncId)}/accounts/${encodeURIComponent(accountId)}/transactions/import`,
    {
      method: 'POST',
      body: JSON.stringify({
        transactions: transactions.map((t) => ({ account: accountId, ...t })),
        defaultCleared: true,
        payeeNameNormalization: 'original',
      }),
    },
  );
  invalidateBudgetCache();
  return res.data || { added: [], updated: [] };
}

export async function getSchedules(): Promise<ActualSchedule[]> {
  const syncId = await resolveSyncIdOnly();
  return dedupeInflight(`schedules:${syncId}`, async () => {
    const res = await request<{ data: ActualSchedule[] }>(`/budgets/${encodeURIComponent(syncId)}/schedules`);
    return res.data || [];
  });
}

export async function createSchedule(schedule: {
  name?: string;
  posts_transaction?: boolean;
  payee?: string | null;
  account?: string | null;
  amount?: number;
  amountOp?: 'is' | 'isapprox' | 'isbetween';
  date: string | RecurConfig;
}): Promise<string> {
  const { syncId } = await resolveBudgetSyncId();
  const res = await request<{ data: string }>(`/budgets/${encodeURIComponent(syncId)}/schedules`, {
    method: 'POST',
    body: JSON.stringify({ schedule }),
  });
  invalidateBudgetCache();
  return res.data;
}

export async function updateSchedule(
  scheduleId: string,
  schedule: Partial<{
    name: string;
    posts_transaction: boolean;
    payee: string | null;
    account: string | null;
    amount: number;
    amountOp: 'is' | 'isapprox' | 'isbetween';
    date: string | RecurConfig;
  }>,
  resetNextDate = true,
): Promise<ActualSchedule> {
  const { syncId } = await resolveBudgetSyncId();
  const res = await request<{ data: ActualSchedule }>(
    `/budgets/${encodeURIComponent(syncId)}/schedules/${encodeURIComponent(scheduleId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ schedule, resetNextDate }),
    },
  );
  invalidateBudgetCache();
  return res.data;
}

export async function deleteSchedule(scheduleId: string): Promise<void> {
  const { syncId } = await resolveBudgetSyncId();
  await request(`/budgets/${encodeURIComponent(syncId)}/schedules/${encodeURIComponent(scheduleId)}`, {
    method: 'DELETE',
  });
  invalidateBudgetCache();
}

// --- Monthly envelope budget ---

export interface RawBudgetCategory {
  id: string;
  name: string;
  is_income?: boolean;
  hidden?: boolean;
  group_id?: string;
  budgeted?: number;
  spent?: number;
  balance?: number;
  received?: number;
  carryover?: boolean;
}

export interface RawBudgetMonth {
  month: string;
  toBudget?: number;
  totalBudgeted?: number;
  totalSpent?: number;
  totalBalance?: number;
  totalIncome?: number;
  categoryGroups?: Array<{
    id: string;
    name: string;
    is_income?: boolean;
    hidden?: boolean;
    budgeted?: number;
    spent?: number;
    balance?: number;
    received?: number;
    categories?: RawBudgetCategory[];
  }>;
}

export async function getBudgetMonths(): Promise<string[]> {
  const syncId = await resolveSyncIdOnly();
  const key = `months:${syncId}`;
  return cachedFetch(key, 60_000, async () => {
    const res = await request<{ data: string[] }>(`/budgets/${encodeURIComponent(syncId)}/months`);
    return res.data || [];
  });
}

export async function getBudgetMonth(month: string): Promise<RawBudgetMonth> {
  const syncId = await resolveSyncIdOnly();
  return dedupeInflight(`budgetMonth:${syncId}:${month}`, async () => {
    const res = await request<{ data: RawBudgetMonth }>(
      `/budgets/${encodeURIComponent(syncId)}/months/${encodeURIComponent(month)}`,
    );
    return res.data;
  });
}

/** Sets a category's budgeted amount (cents) and/or overspending rollover for a month. */
export async function setCategoryBudget(
  month: string,
  categoryId: string,
  fields: { budgeted?: number; carryover?: boolean },
): Promise<void> {
  const { syncId } = await resolveBudgetSyncId();
  await request(
    `/budgets/${encodeURIComponent(syncId)}/months/${encodeURIComponent(month)}/categories/${encodeURIComponent(categoryId)}`,
    { method: 'PATCH', body: JSON.stringify({ category: fields }) },
  );
  invalidateBudgetCache();
}

// --- Account management ---

export async function createAccount(input: { name: string; offbudget: boolean; initialBalance: number }): Promise<string | null> {
  const { syncId } = await resolveBudgetSyncId();
  const res = await request<{ data?: string }>(`/budgets/${encodeURIComponent(syncId)}/accounts`, {
    method: 'POST',
    body: JSON.stringify({
      account: { name: input.name, offbudget: input.offbudget, initialBalance: input.initialBalance },
    }),
  });
  invalidateBudgetCache();
  return typeof res?.data === 'string' ? res.data : null;
}

export async function updateAccount(
  accountId: string,
  fields: { name: string; offbudget: boolean; account_group_id?: string | null },
): Promise<void> {
  const { syncId } = await resolveBudgetSyncId();
  await request(`/budgets/${encodeURIComponent(syncId)}/accounts/${encodeURIComponent(accountId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ account: fields }),
  });
  invalidateBudgetCache();
}

export async function closeAccount(
  accountId: string,
  transfer?: { transferAccountId?: string; transferCategoryId?: string },
): Promise<void> {
  const { syncId } = await resolveBudgetSyncId();
  await request(`/budgets/${encodeURIComponent(syncId)}/accounts/${encodeURIComponent(accountId)}/close`, {
    method: 'PUT',
    body: JSON.stringify(transfer && transfer.transferAccountId ? { transfer } : {}),
  });
  invalidateBudgetCache();
}

export async function reopenAccount(accountId: string): Promise<void> {
  const { syncId } = await resolveBudgetSyncId();
  await request(`/budgets/${encodeURIComponent(syncId)}/accounts/${encodeURIComponent(accountId)}/reopen`, {
    method: 'PUT',
  });
  invalidateBudgetCache();
}

// --- Account groups (Actual's own sidebar groups, e.g. Banks / Credit Cards) ---

export interface AccountGroup {
  id: string;
  name: string;
}

export async function getAccountGroups(): Promise<AccountGroup[]> {
  const syncId = await resolveSyncIdOnly();
  const key = `accountgroups:${syncId}`;
  return cachedFetch(key, 10_000, async () => {
    const res = await request<{ data: AccountGroup[] }>(`/budgets/${encodeURIComponent(syncId)}/accountgroups`);
    return res.data || [];
  });
}

export async function createAccountGroup(name: string): Promise<string | null> {
  const { syncId } = await resolveBudgetSyncId();
  const res = await request<{ data?: string }>(`/budgets/${encodeURIComponent(syncId)}/accountgroups`, {
    method: 'POST',
    body: JSON.stringify({ account_group: { name } }),
  });
  invalidateBudgetCache();
  return typeof res?.data === 'string' ? res.data : null;
}

export async function renameAccountGroup(groupId: string, name: string): Promise<void> {
  const { syncId } = await resolveBudgetSyncId();
  await request(`/budgets/${encodeURIComponent(syncId)}/accountgroups/${encodeURIComponent(groupId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ account_group: { name } }),
  });
  invalidateBudgetCache();
}

/** Deletes the group; Actual keeps its accounts and makes them ungrouped. */
export async function deleteAccountGroup(groupId: string): Promise<void> {
  const { syncId } = await resolveBudgetSyncId();
  await request(`/budgets/${encodeURIComponent(syncId)}/accountgroups/${encodeURIComponent(groupId)}`, {
    method: 'DELETE',
  });
  invalidateBudgetCache();
}

// --- Rules & payee merging ---

export interface ActualRuleCondition {
  field: string;
  op: string;
  value: unknown;
  type?: string;
}

export interface ActualRule {
  id: string;
  stage: string | null;
  conditionsOp: 'and' | 'or';
  conditions: ActualRuleCondition[];
  actions: ActualRuleCondition[];
}

export async function getRules(): Promise<ActualRule[]> {
  const syncId = await resolveSyncIdOnly();
  const key = `rules:${syncId}`;
  return cachedFetch(key, 30_000, async () => {
    const res = await request<{ data: ActualRule[] }>(`/budgets/${encodeURIComponent(syncId)}/rules`);
    return res.data || [];
  });
}

export async function createRule(rule: Omit<ActualRule, 'id'>): Promise<string | null> {
  const { syncId } = await resolveBudgetSyncId();
  const res = await request<{ data?: { id?: string } | string }>(`/budgets/${encodeURIComponent(syncId)}/rules`, {
    method: 'POST',
    body: JSON.stringify({ rule }),
  });
  invalidateBudgetCache();
  const d = res?.data;
  return typeof d === 'string' ? d : d?.id ?? null;
}

export async function updateRule(rule: ActualRule): Promise<void> {
  const { syncId } = await resolveBudgetSyncId();
  await request(`/budgets/${encodeURIComponent(syncId)}/rules/${encodeURIComponent(rule.id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ rule }),
  });
  invalidateBudgetCache();
}

export async function mergePayees(targetId: string, mergeIds: string[]): Promise<void> {
  const { syncId } = await resolveBudgetSyncId();
  await request(`/budgets/${encodeURIComponent(syncId)}/payees/merge`, {
    method: 'POST',
    body: JSON.stringify({ targetId, mergeIds }),
  });
  invalidateBudgetCache();
}
