import { expect, test } from 'bun:test';
import type { RecentTransaction } from '@shared/types';
import { CategoryTransactionCache, SupersededCategoryRequest, changesCategoryTransactions } from './categoryTransactionCache';

const key = { budgetId: 'budget-a', month: '2026-11', categoryId: 'food' };
const rows = (id: string): RecentTransaction[] => [{ id, account: 'bank', date: '2026-11-20', amount: -100, accountName: 'Bank', payeeName: id, categoryName: 'Food', isTransfer: false }];

test('reopening can read the snapshot while one shared request refreshes it', async () => {
  const cache = new CategoryTransactionCache();
  cache.activateBudget(key.budgetId);
  await cache.load(key, async () => rows('old'));
  let finish!: (value: RecentTransaction[]) => void;
  let calls = 0;
  const pending = cache.load(key, () => { calls++; return new Promise((resolve) => { finish = resolve; }); });
  expect(cache.load(key, async () => rows('duplicate'))).toBe(pending);
  await Promise.resolve();
  expect(calls).toBe(1);
  expect(cache.peek(key)?.[0].id).toBe('old');
  finish(rows('new'));
  await pending;
  expect(cache.peek(key)?.[0].id).toBe('new');
});

test('budget, month and category isolate snapshots; empty lists are cached too', async () => {
  const cache = new CategoryTransactionCache();
  cache.activateBudget(key.budgetId);
  await cache.load(key, async () => rows('food-nov'));
  const december = { ...key, month: '2026-12' };
  const transport = { ...key, categoryId: 'transport' };
  await cache.load(december, async () => []);
  await cache.load(transport, async () => rows('transport'));
  expect(cache.peek(key)?.[0].id).toBe('food-nov');
  expect(cache.peek(december)).toEqual([]);
  expect(cache.peek(transport)?.[0].id).toBe('transport');
  const otherBudget = { ...key, budgetId: 'budget-b' };
  expect(cache.peek(otherBudget)).toBeNull();
  await expect(cache.load(otherBudget, async () => rows('wrong-budget'))).rejects.toBeInstanceOf(SupersededCategoryRequest);
  cache.activateBudget('budget-b');
  expect(cache.peek(key)).toBeNull();
});

test('invalidation rejects a late response without overwriting a newer request', async () => {
  const cache = new CategoryTransactionCache();
  cache.activateBudget(key.budgetId);
  let finish!: (value: RecentTransaction[]) => void;
  const pending = cache.load(key, () => new Promise((resolve) => { finish = resolve; }));
  await Promise.resolve();
  cache.invalidate();
  await cache.load(key, async () => rows('after-edit'));
  finish(rows('before-edit'));
  await expect(pending).rejects.toBeInstanceOf(SupersededCategoryRequest);
  expect(cache.peek(key)?.[0].id).toBe('after-edit');
  cache.suspend();
  expect(cache.peek(key)).toBeNull();
  await expect(cache.load(key, async () => rows('signed-out'))).rejects.toBeInstanceOf(SupersededCategoryRequest);
});

test('failed refresh preserves the snapshot; snapshots expire and memory is bounded', async () => {
  let now = 0;
  const cache = new CategoryTransactionCache(() => now, 100, 2);
  cache.activateBudget(key.budgetId);
  const second = { ...key, categoryId: 'second' };
  await cache.load(key, async () => rows('food'));
  await cache.load(second, async () => rows('second'));
  await expect(cache.load(key, async () => { throw new Error('Offline'); })).rejects.toThrow('Offline');
  expect(cache.peek(key)?.[0].id).toBe('food');
  await cache.load({ ...key, categoryId: 'third' }, async () => []);
  expect(cache.peek(second)).toBeNull();
  now = 100;
  expect(cache.peek(key)).toBeNull();
});

test('transaction edits, imports and budget changes invalidate; reads and unrelated settings do not', () => {
  for (const path of ['/api/transactions/id?accountId=bank', '/api/inbox/id/approve', '/api/budget/2026-11/move', '/api/payees/link', '/api/accounts/id', '/api/schedules/id/post-now', '/api/v1/transactions/ingest', '/api/portfolio/sync-actual']) {
    expect(changesCategoryTransactions(path, 'PATCH')).toBe(true);
    expect(changesCategoryTransactions(path, 'GET')).toBe(false);
  }
  expect(changesCategoryTransactions('/api/settings', 'PATCH')).toBe(false);
  expect(changesCategoryTransactions('/api/auth/logout', 'POST')).toBe(false);
  expect(changesCategoryTransactions('/api/transactions')).toBe(false);
});
