import { afterAll, beforeEach, expect, spyOn, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import type { ActualAccount, ActualCategory, ActualPayee, ActualTransaction } from '../shared/types';
import { formatSubtransactionLabel, formatTransactionCategory } from '../shared/splits';

const dataDir = mkdtempSync(path.join(tmpdir(), 'kopi-splits-test-'));
process.env.DATA_DIR = dataDir;
process.env.ACTUAL_API_URL = 'http://actual.test/v1';
process.env.ACTUAL_BUDGET_SYNC_ID = 'budget-1';

const { db } = await import('./db');
const actual = await import('./actual/client');
const { overviewRoutes } = await import('./overview/routes');
const { inboxRoutes } = await import('./ingest/routes');

const app = new Hono().route('/api/inbox', inboxRoutes).route('/api', overviewRoutes);
app.onError((err, c) => c.json({ error: err.message }, 500));

const headers = { cookie: 'lp_session=split-token', 'content-type': 'application/json' };
const now = new Date().toISOString();
db.query('INSERT INTO users VALUES (?, ?, ?, ?)').run('user-1', 'tester', '', now);
db.query('INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
  'session-1',
  createHash('sha256').update('split-token').digest('hex'),
  'user-1',
  '',
  '',
  now,
  '2099-01-01',
  now,
);

const accounts: ActualAccount[] = [
  { id: 'acct-card', name: 'Sample Card', offbudget: false, closed: false },
  { id: 'acct-off', name: 'Sample Brokerage', offbudget: true, closed: false },
];
const categories: ActualCategory[] = [
  { id: 'cat-food', name: 'Groceries', group_id: 'grp-1' },
  { id: 'cat-home', name: 'Household', group_id: 'grp-1' },
  { id: 'cat-fun', name: 'Hobbies', group_id: 'grp-1' },
];
let payees: ActualPayee[];
let transactions: ActualTransaction[];
let recordedRequests: Array<{ method: string; path: string; body: unknown }>;

const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
  Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const url = new URL(String(input));
      const method = (init?.method || 'GET').toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      recordedRequests.push({ method, path: url.pathname, body });

      if (method === 'GET' && url.pathname.endsWith('/budgets')) {
        return Response.json({ data: [{ groupId: 'budget-1', name: 'Sample Budget' }] });
      }
      if (method === 'GET' && url.pathname.endsWith('/accounts')) {
        return Response.json({ data: accounts });
      }
      if (method === 'GET' && url.pathname.endsWith('/categories')) {
        return Response.json({ data: categories });
      }
      if (method === 'GET' && url.pathname.endsWith('/schedules')) {
        return Response.json({ data: [] });
      }
      if (method === 'GET' && url.pathname.endsWith('/payees')) {
        return Response.json({ data: payees });
      }
      if (method === 'POST' && url.pathname.endsWith('/payees')) {
        const name = (body as { payee: { name: string } }).payee.name;
        const created: ActualPayee = { id: `payee-${payees.length + 1}`, name };
        payees.push(created);
        return Response.json({ data: created.id });
      }
      if (method === 'GET' && url.pathname.endsWith('/transactions')) {
        return Response.json({ data: transactions });
      }
      if (method === 'POST' && url.pathname.endsWith('/transactions')) {
        return Response.json({ message: 'ok' });
      }
      if (method === 'POST' && url.pathname.endsWith('/transactions/import')) {
        return Response.json({ data: { added: ['imported-parent-1', 'imported-child-1', 'imported-child-2'], updated: [] } });
      }
      if (method === 'PATCH' && url.pathname.includes('/transactions/')) {
        return Response.json({ message: 'Transaction updated' });
      }
      if (method === 'DELETE' && url.pathname.includes('/transactions/')) {
        return Response.json({ message: 'Transaction deleted' });
      }
      throw new Error(`Unexpected Actual request: ${method} ${url.pathname}`);
    },
    { preconnect: globalThis.fetch.preconnect },
  ),
);

beforeEach(() => {
  db.exec('DELETE FROM email_alert_receipts; DELETE FROM email_bill_matches; DELETE FROM email_events;');
  actual.invalidateActualCache();
  payees = [
    { id: 'payee-market', name: 'Corner Market' },
    { id: 'payee-bakery', name: 'North Bakery' },
  ];
  transactions = [];
  recordedRequests = [];
});

afterAll(() => {
  fetchSpy.mockRestore();
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

test('POST /api/transactions creates a split transaction and resolves per-item payees', async () => {
  const res = await app.request('/api/transactions', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      accountId: 'acct-card',
      amount: -45,
      payee: 'Corner Market',
      date: '2026-01-15',
      notes: 'Weekly order',
      cleared: true,
      subtransactions: [
        { amount: -3000, category: 'cat-food', payeeName: 'North Bakery', notes: 'Sourdough' },
        { amount: -1500, category: 'cat-home', payeeName: 'Fresh Soap Co', notes: 'Dish soap' },
      ],
    }),
  });

  expect(res.status).toBe(201);
  const post = recordedRequests.find((r) => r.method === 'POST' && r.path.endsWith('/transactions'));
  expect(post).toBeDefined();
  const tx = (post!.body as { transaction: Record<string, unknown> }).transaction;
  expect(tx.amount).toBe(-4500);
  expect(tx.category).toBeUndefined();
  expect(tx.subtransactions).toEqual([
    { amount: -3000, category: 'cat-food', payee: 'payee-bakery', notes: 'Sourdough', sort_order: -1 },
    { amount: -1500, category: 'cat-home', payee: 'payee-3', notes: 'Dish soap', sort_order: -2 },
  ]);
});

test('POST /api/transactions rejects split totals that do not match the parent amount', async () => {
  const res = await app.request('/api/transactions', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      accountId: 'acct-card',
      amount: -45,
      payee: 'Corner Market',
      date: '2026-01-15',
      subtransactions: [
        { amount: -3000, category: 'cat-food' },
        { amount: -1000, category: 'cat-home' },
      ],
    }),
  });

  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: 'Split items must add up to the total (off by 5.00).' });
});

test('PATCH /api/transactions/:id splits a regular transaction and edits existing splits preserving IDs', async () => {
  transactions = [
    {
      id: 'tx-1',
      account: 'acct-card',
      date: '2026-01-15',
      amount: -4500,
      payee: 'payee-market',
      category: 'cat-food',
      cleared: true,
    },
  ];

  const splitRes = await app.request('/api/transactions/tx-1', {
    method: 'PATCH',
    headers,
    body: JSON.stringify({
      accountId: 'acct-card',
      originalDate: '2026-01-15',
      changes: {
        subtransactions: [
          { amount: -2500, category: 'cat-food', notes: 'Produce' },
          { amount: -2000, category: 'cat-home', payeeName: 'North Bakery', notes: 'Towels' },
        ],
      },
    }),
  });

  expect(splitRes.status).toBe(200);
  const patch1 = recordedRequests.find((r) => r.method === 'PATCH');
  expect((patch1!.body as { transaction: Record<string, unknown> }).transaction).toEqual({
    category: null,
    payee: 'payee-market',
    subtransactions: [
      { amount: -2500, category: 'cat-food', payee: 'payee-market', notes: 'Produce', sort_order: -1 },
      { amount: -2000, category: 'cat-home', payee: 'payee-bakery', notes: 'Towels', sort_order: -2 },
    ],
  });

  // Now edit an existing split: keep sub-1 ID, add a new sub without ID
  recordedRequests = [];
  transactions = [
    {
      id: 'tx-1',
      account: 'acct-card',
      date: '2026-01-15',
      amount: -4500,
      payee: 'payee-market',
      is_parent: true,
      subtransactions: [
        { id: 'sub-1', account: 'acct-card', date: '2026-01-15', amount: -2500, category: 'cat-food', is_child: true },
        { id: 'sub-2', account: 'acct-card', date: '2026-01-15', amount: -2000, category: 'cat-home', is_child: true },
      ],
    },
  ];

  const editRes = await app.request('/api/transactions/tx-1', {
    method: 'PATCH',
    headers,
    body: JSON.stringify({
      accountId: 'acct-card',
      originalDate: '2026-01-15',
      changes: {
        amount: -5000,
        subtransactions: [
          { id: 'sub-1', amount: -3000, category: 'cat-food', notes: 'Updated produce' },
          { id: 'bogus-id', amount: -2000, category: 'cat-fun', notes: 'New item' },
        ],
      },
    }),
  });

  expect(editRes.status).toBe(200);
  const patch2 = recordedRequests.find((r) => r.method === 'PATCH');
  expect((patch2!.body as { transaction: Record<string, unknown> }).transaction).toEqual({
    amount: -5000,
    category: null,
    payee: 'payee-market',
    subtransactions: [
      { id: 'sub-1', amount: -3000, category: 'cat-food', payee: 'payee-market', notes: 'Updated produce', sort_order: -1 },
      { amount: -2000, category: 'cat-fun', payee: 'payee-market', notes: 'New item', sort_order: -2 },
    ],
  });
});

test('PATCH /api/transactions/:id collapses a split back to a single transaction when subtransactions is null', async () => {
  transactions = [
    {
      id: 'tx-split',
      account: 'acct-card',
      date: '2026-01-15',
      amount: -4500,
      payee: 'payee-market',
      is_parent: true,
      subtransactions: [
        { id: 'sub-1', account: 'acct-card', date: '2026-01-15', amount: -2500, category: 'cat-food', is_child: true },
        { id: 'sub-2', account: 'acct-card', date: '2026-01-15', amount: -2000, category: 'cat-home', is_child: true },
      ],
    },
  ];

  const res = await app.request('/api/transactions/tx-split', {
    method: 'PATCH',
    headers,
    body: JSON.stringify({
      accountId: 'acct-card',
      originalDate: '2026-01-15',
      changes: {
        category: 'cat-food',
        subtransactions: null,
      },
    }),
  });

  expect(res.status).toBe(200);
  const deletes = recordedRequests.filter((r) => r.method === 'DELETE').map((r) => r.path);
  expect(deletes).toEqual([
    '/v1/budgets/budget-1/transactions/sub-1',
    '/v1/budgets/budget-1/transactions/sub-2',
  ]);
  const patch = recordedRequests.find((r) => r.method === 'PATCH');
  expect((patch!.body as { transaction: Record<string, unknown> }).transaction).toEqual({ category: 'cat-food' });
});

test('POST /api/inbox/:id/approve imports a split transaction and links parent tx id', async () => {
  db.query(`INSERT INTO email_events
    (id, source, message_id, received_at, status, parsed_json, created_at, processed_at)
    VALUES (?, 'webhook', 'msg-1', ?, 'pending_review', ?, ?, ?)`).run(
    'ev-1',
    now,
    JSON.stringify({ amount: -45, currency: 'SGD', amountBase: -45, payee: 'Corner Market', rawPayee: 'CORNER MARKET', date: '2026-01-15', accountId: 'acct-card', categoryId: null, notes: '', confidence: 0.99, matchedRuleName: null, direction: 'expense' }),
    now,
    now,
  );

  const res = await app.request('/api/inbox/ev-1/approve', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      accountId: 'acct-card',
      amount: -45,
      payee: 'Corner Market',
      date: '2026-01-15',
      subtransactions: [
        { amount: -3000, category: 'cat-food', notes: 'Fruit' },
        { amount: -1500, category: 'cat-home', payeeName: 'North Bakery', notes: 'Paper' },
      ],
    }),
  });

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, actualTxId: 'imported-parent-1', categoryLinkSaved: false });
  const importReq = recordedRequests.find((r) => r.method === 'POST' && r.path.endsWith('/transactions/import'));
  const tx = (importReq!.body as { transactions: Array<Record<string, unknown>> }).transactions[0]!;
  expect(tx.category).toBeUndefined();
  expect(tx.subtransactions).toEqual([
    { amount: -3000, category: 'cat-food', notes: 'Fruit', sort_order: -1 },
    { amount: -1500, category: 'cat-home', payee: 'payee-bakery', notes: 'Paper', sort_order: -2 },
  ]);
});

test('account transactions enrich subtransaction payee and category names', async () => {
  transactions = [
    {
      id: 'tx-parent',
      account: 'acct-card',
      date: '2026-01-15',
      amount: -4500,
      payee: 'payee-market',
      is_parent: true,
      subtransactions: [
        { id: 'sub-1', account: 'acct-card', date: '2026-01-15', amount: -3000, payee: 'payee-bakery', category: 'cat-food', notes: 'Bread', is_child: true },
        { id: 'sub-2', account: 'acct-card', date: '2026-01-15', amount: -1500, payee: 'payee-market', category: 'cat-home', notes: 'Soap', is_child: true },
      ],
    },
  ];

  const res = await app.request('/api/accounts/acct-card/transactions?since=2026-01-01', { headers });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { transactions: Array<{ subtransactions?: Array<{ payeeName?: string; categoryName?: string }> }> };
  expect(body.transactions[0]?.subtransactions?.[0]?.payeeName).toBe('North Bakery');
  expect(body.transactions[0]?.subtransactions?.[0]?.categoryName).toBe('Groceries');
  expect(body.transactions[0]?.subtransactions?.[1]?.categoryName).toBe('Household');
});

test('split display formatting helpers summarize categories and subtransaction labels cleanly', () => {
  expect(
    formatTransactionCategory({
      isTransfer: false,
      categoryName: null,
      is_parent: true,
      subtransactions: [
        { id: '1', account: 'a', date: '2026-01-15', amount: -1000, categoryName: 'Hobbies' },
        { id: '2', account: 'a', date: '2026-01-15', amount: -500, categoryName: 'Hobbies' },
      ],
    }),
  ).toBe('Hobbies · 2 items');

  expect(
    formatTransactionCategory({
      isTransfer: false,
      categoryName: null,
      is_parent: true,
      subtransactions: [
        { id: '1', account: 'a', date: '2026-01-15', amount: -1000, categoryName: 'Groceries' },
        { id: '2', account: 'a', date: '2026-01-15', amount: -500, categoryName: 'Household' },
      ],
    }),
  ).toBe('Groceries, Household · 2 items');

  expect(
    formatSubtransactionLabel({ payeeName: 'North Bakery', categoryName: 'Groceries', notes: 'Sourdough' }, 'Corner Market'),
  ).toEqual({ primary: 'North Bakery', secondary: 'Groceries · Sourdough' });

  expect(
    formatSubtransactionLabel({ payeeName: 'Corner Market', categoryName: 'Groceries', notes: 'Sourdough' }, 'Corner Market'),
  ).toEqual({ primary: 'Sourdough', secondary: 'Groceries' });
});
