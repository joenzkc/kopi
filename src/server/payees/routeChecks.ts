import { afterAll, beforeEach, expect, spyOn, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import type { ActualPayee, ActualTransaction, PayeeHistoryPreview } from '../../shared/types';

const dataDir = mkdtempSync(path.join(tmpdir(), 'kopi-payee-test-'));
process.env.DATA_DIR = dataDir;
process.env.ACTUAL_API_URL = 'http://actual.test/v1';
process.env.ACTUAL_BUDGET_SYNC_ID = 'budget/id';
const { db } = await import('../db');
const actual = await import('../actual/client');
const { payeeRoutes } = await import('./routes');
const app = new Hono().route('/api/payees', payeeRoutes);
app.onError((err, c) => c.json({ error: err.message }, 500));
const headers = { cookie: 'lp_session=test-token', 'content-type': 'application/json' };
const now = new Date().toISOString();
db.query('INSERT INTO users VALUES (?, ?, ?, ?)').run('user', 'tester', '', now);
db.query('INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
  'session', createHash('sha256').update('test-token').digest('hex'), 'user', '', '', now, '2099-01-01', now,
);

const baseTx: ActualTransaction = { id: 'tx/id', account: 'account', date: '2026-11-28', amount: -480, imported_payee: 'CCK678', payee: 'source', category: 'food', notes: 'Lunch', cleared: true };
let transactions: ActualTransaction[];
let payees: ActualPayee[];
let writes: Array<{ path: string; body: any }>;
let failingId: string | null;
const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(Object.assign(async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = new URL(String(input));
  if (init?.method && init.method !== 'GET') {
    const body = JSON.parse(String(init.body));
    writes.push({ path: url.pathname, body });
    if (url.pathname.includes('/transactions/')) {
      const id = decodeURIComponent(url.pathname.split('/').at(-1)!);
      if (id === failingId) return Response.json({ error: 'Unavailable' }, { status: 503 });
      Object.assign(transactions.find((tx) => tx.id === id)!, body.transaction);
    } else if (url.pathname.endsWith('/payees')) {
      payees.push({ id: 'created', name: body.payee.name });
      return Response.json({ data: 'created' });
    }
    return Response.json({ data: 'rule-id' });
  }
  if (url.pathname.endsWith('/transactions')) {
    if (!url.searchParams.get('since_date')) return Response.json({ error: 'since_date query parameter is required' }, { status: 400 });
    const account = decodeURIComponent(url.pathname.split('/').at(-2)!);
    return Response.json({ data: transactions.filter((tx) => tx.account === account) });
  }
  if (url.pathname.endsWith('/payees')) return Response.json({ data: payees });
  if (url.pathname.endsWith('/rules')) return Response.json({ data: [] });
  if (url.pathname.endsWith('/accounts')) return Response.json({ data: [{ id: 'account', name: 'DBS' }, { id: 'closed', name: 'Old account', closed: true }] });
  if (url.pathname.endsWith('/budgets')) return Response.json({ data: [{ groupId: 'budget/id', name: 'Test' }] });
  throw new Error(`Unexpected Actual request: ${url}`);
}, { preconnect: globalThis.fetch.preconnect }));

const criteria = { raw: 'CCK678', targetPayeeId: 'kopi', match: 'exact' };
function post(path: string, body: object = criteria) {
  return app.request(`/api/payees/link${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
}
async function preview(body: object = criteria) {
  const response = await post('/preview', body);
  expect(response.status).toBe(200);
  return await response.json() as PayeeHistoryPreview;
}
beforeEach(() => {
  actual.invalidateActualCache();
  fetchSpy.mockClear();
  transactions = [{ ...baseTx }];
  payees = [{ id: 'source', name: 'CCK678' }, { id: 'kopi', name: 'Kopi' }, { id: 'transfer', name: 'Transfer', transfer_acct: 'other' }];
  writes = [];
  failingId = null;
});
afterAll(() => {
  fetchSpy.mockRestore();
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

test('preview and save require a session', async () => {
  for (const suffix of ['', '/preview']) expect((await app.request(`/api/payees/link${suffix}`, { method: 'POST' })).status).toBe(401);
  expect(fetchSpy).not.toHaveBeenCalled();
});

test('validates matching text and target payee before writing', async () => {
  for (const body of [{ ...criteria, match: 'contains' }, { ...criteria, match: 'contains', containsText: 'x' }, { ...criteria, targetPayeeId: 'transfer' }, { ...criteria, targetPayeeId: 'missing' }, { ...criteria, mergePayeeId: 'source' }]) {
    expect((await post('', body)).status).toBe(400);
    expect((await post('/preview', body)).status).toBe(400);
  }
  expect(writes).toEqual([]);
});

test('preview reads all account history and matches imported text, not the displayed payee', async () => {
  transactions.push(
    { ...baseTx, id: 'old', account: 'closed', date: '2020-01-01', imported_payee: ' cck678 ' },
    { ...baseTx, id: 'branch', imported_payee: 'CCK678 LOT ONE' },
    { ...baseTx, id: 'manual', imported_payee: null, payee_name: 'CCK678' },
    { ...baseTx, id: 'already-target', payee: 'kopi' },
    { ...baseTx, id: 'unrelated-same-payee', imported_payee: 'OTHER SHOP' },
  );
  const result = await preview();
  expect(result.transactions.map((tx) => tx.id)).toEqual(['tx/id', 'old']);
  expect(result.transactions[1].accountName).toBe('Old account');
  expect((await preview({ ...criteria, match: 'contains', containsText: 'cck' })).transactions).toHaveLength(3);
  expect(writes).toEqual([]);
});

test('excludes transfers and every split shape, but allows a payee-only edit on reconciled history', async () => {
  transactions.push(
    { ...baseTx, id: 'transfer-id', transfer_id: 'other' },
    { ...baseTx, id: 'transfer-payee', payee: 'transfer' },
    { ...baseTx, id: 'parent', is_parent: true },
    { ...baseTx, id: 'child', is_child: true },
    { ...baseTx, id: 'nested', subtransactions: [{ ...baseTx, id: 'sub' }] },
    { ...baseTx, id: 'reconciled', reconciled: true },
  );
  const result = await preview();
  expect(result.excludedCount).toBe(5);
  expect(result.transactions.map((tx) => tx.id).sort()).toEqual(['reconciled', 'tx/id']);
});

test('future-only save creates the rule without reading or updating history', async () => {
  const response = await post('');
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ updatedCount: 0 });
  expect(writes).toHaveLength(1);
  expect(writes[0].body.rule.conditions).toEqual([{ field: 'imported_payee', op: 'oneOf', value: ['CCK678'], type: 'string' }]);
  expect(fetchSpy.mock.calls.some(([url]) => String(url).includes('/transactions'))).toBe(false);
});

test('saving history updates only the reviewed matches and only their payee field', async () => {
  transactions.push({ ...baseTx, id: 'branch', imported_payee: 'CCK678 LOT ONE' });
  const before = structuredClone(transactions);
  const { token } = await preview();
  const response = await post('', { ...criteria, historyToken: token });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ updatedCount: 1 });
  expect(writes.filter((w) => w.path.includes('/transactions/')).map((w) => w.body)).toEqual([{ transaction: { payee: 'kopi' } }]);
  expect(transactions).toEqual([{ ...before[0], payee: 'kopi' }, before[1]]);
  expect(writes.some((w) => w.path.includes('/merge'))).toBe(false);
});

test('new payee preview is read-only and its token remains valid when saving creates the payee', async () => {
  const body = { raw: 'CCK678', match: 'exact', targetName: 'New coffee shop' };
  const { token } = await preview(body);
  expect(writes).toEqual([]);
  const response = await post('', { ...body, historyToken: token });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ updatedCount: 1 });
  expect(transactions[0].payee).toBe('created');
});

test('changed, newly matching or removed history is rejected before any writes', async () => {
  for (const change of ['edit', 'arrival', 'removal', 'target', 'criteria']) {
    transactions = [{ ...baseTx }];
    const { token } = await preview();
    if (change === 'edit') transactions[0].notes = 'Edited elsewhere';
    if (change === 'arrival') transactions.push({ ...baseTx, id: 'new' });
    if (change === 'removal') transactions = [];
    const response = await post('', { ...criteria, ...(change === 'target' ? { targetPayeeId: 'source' } : {}), ...(change === 'criteria' ? { match: 'contains', containsText: 'CCK' } : {}), historyToken: token });
    expect(response.status).toBe(409);
    expect(writes).toEqual([]);
  }
});

test('partial update failure reports progress and a new preview excludes completed updates', async () => {
  transactions.push({ ...baseTx, id: 'z-fail' });
  failingId = 'z-fail';
  const { token } = await preview();
  const response = await post('', { ...criteria, historyToken: token });
  expect(response.status).toBe(502);
  expect(await response.json()).toMatchObject({ error: expect.stringContaining('only 1 previous transaction was confirmed updated') });
  expect((await preview()).transactions.map((tx) => tx.id)).toEqual(['z-fail']);
});
