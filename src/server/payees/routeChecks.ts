import { afterAll, beforeEach, expect, spyOn, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import type { ActualPayee, ActualTransaction, PayeeHistoryPreview } from '../../shared/types';
import type { ActualRule } from '../actual/client';

const dataDir = mkdtempSync(path.join(tmpdir(), 'kopi-payee-test-'));
process.env.DATA_DIR = dataDir;
process.env.ACTUAL_API_URL = 'http://actual.test/v1';
process.env.ACTUAL_BUDGET_SYNC_ID = 'budget/id';
const { db } = await import('../db');
const actual = await import('../actual/client');
const { rememberPayeeCategory, withCategoryDefaults } = await import('../actual/categoryRules');
const { payeeRoutes } = await import('./routes');
const { overviewRoutes } = await import('../overview/routes');
const { inboxRoutes } = await import('../ingest/routes');
const { parseEmailTransaction } = await import('../ingest/parser');
const app = new Hono().route('/api/payees', payeeRoutes).route('/api', overviewRoutes).route('/api/inbox', inboxRoutes);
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
let rules: ActualRule[];
const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(Object.assign(async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = new URL(String(input));
  if (init?.method && init.method !== 'GET') {
    const body = JSON.parse(String(init.body));
    writes.push({ path: url.pathname, body });
    if (url.pathname.endsWith('/rules')) {
      rules.push({ id: 'rule-id', ...body.rule });
    } else if (url.pathname.includes('/rules/')) {
      rules[rules.findIndex((rule) => rule.id === body.rule.id)] = body.rule;
    } else if (url.pathname.endsWith('/transactions/import')) {
      return Response.json({ data: { added: ['imported-id'], updated: [] } });
    } else if (url.pathname.includes('/transactions/')) {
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
  if (url.pathname.endsWith('/rules')) return Response.json({ data: rules });
  if (url.pathname.endsWith('/categories')) return Response.json({ data: [{ id: 'food', name: 'Food' }, { id: 'coffee', name: 'Coffee' }, { id: 'hidden', name: 'Hidden', hidden: true }] });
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
  rules = [];
  db.exec('DELETE FROM email_alert_receipts; DELETE FROM email_bill_matches; DELETE FROM email_events;');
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

test('remembering a category reuses the payee rule and updates it instead of creating duplicates', async () => {
  await rememberPayeeCategory('Kopi', 'food');
  expect(rules).toHaveLength(1);
  expect(rules[0]).toMatchObject({ stage: 'post', conditions: [{ field: 'payee', op: 'is', value: 'kopi', type: 'id' }], actions: [{ field: 'category', op: 'set', value: 'food', type: 'id' }] });
  const writeCount = writes.length;
  await rememberPayeeCategory('Kopi', 'food');
  expect(writes).toHaveLength(writeCount);
  await rememberPayeeCategory('Kopi', 'coffee');
  expect(rules).toHaveLength(1);
  expect(rules[0].actions[0].value).toBe('coffee');
  expect((await withCategoryDefaults(payees)).find((p) => p.id === 'kopi')?.category).toBe('coffee');
  expect((await withCategoryDefaults(payees)).find((p) => p.id === 'kopi')?.defaultCategoryId).toBe('coffee');
  expect(writes.some((write) => write.path.includes('/transactions'))).toBe(false);
});

test('category links validate the category and refuse transfers before writing', async () => {
  for (const [name, category] of [['Kopi', 'missing'], ['Kopi', 'hidden'], ['Transfer', 'food']]) {
    await expect(rememberPayeeCategory(name, category)).rejects.toThrow();
  }
  expect(writes).toEqual([]);
});

test('manual transactions remember categories only when explicitly selected', async () => {
  const body = { accountId: 'account', date: '2026-11-28', amount: -4.8, payee: 'Kopi', categoryId: 'food' };
  const send = (extra: object) => app.request('/api/transactions', { method: 'POST', headers, body: JSON.stringify({ ...body, ...extra }) });
  const ordinary = await send({});
  expect(ordinary.status).toBe(201);
  expect(await ordinary.json()).toMatchObject({ categoryLinkSaved: false });
  expect(rules).toEqual([]);
  const remembered = await send({ rememberCategory: true });
  expect(remembered.status).toBe(201);
  expect(await remembered.json()).toMatchObject({ categoryLinkSaved: true });
  expect(rules).toHaveLength(1);
  expect(writes.at(-1)?.body.transaction.category).toBe('food');
  expect((await send({ rememberCategory: true, categoryId: null })).status).toBe(400);
  expect((await send({ rememberCategory: true, transferAccountId: 'closed' })).status).toBe(400);
});

test('email approval saves the category link for the chosen payee and imported category', async () => {
  db.query(`INSERT INTO email_events
    (id, source, message_id, received_at, status, parsed_json, created_at)
    VALUES ('category-email', 'bank', 'category-message', ?, 'pending_review', NULL, ?)`).run(now, now);
  const response = await app.request('/api/inbox/category-email/approve', {
    method: 'POST', headers,
    body: JSON.stringify({ accountId: 'account', date: '2026-11-28', amount: -4.8, payee: 'Kopi', categoryId: 'coffee', rememberCategory: true, remember: false }),
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ categoryLinkSaved: true });
  expect(rules).toHaveLength(1);
  expect(rules[0].actions[0].value).toBe('coffee');
  expect(writes.at(-1)?.body.transactions[0]).toMatchObject({ payee_name: 'Kopi', category: 'coffee' });
});

test('future email review resolves the saved category after identifying the payee', async () => {
  await rememberPayeeCategory('Kopi', 'coffee');
  const { parsed } = await parseEmailTransaction({ sender: 'alerts@bank.test', subject: 'Card transaction', text: 'Merchant: Kopi\nAmount: SGD 4.80\nDate: 2026-11-30', receivedAt: now });
  expect(parsed.payee).toBe('Kopi');
  expect(parsed.categoryId).toBe('coffee');
  expect(parsed.categoryFromPayee).toBe(true);
});

test('learned category suggestions are distinct from saved category defaults', async () => {
  payees[1].category = 'food';
  expect((await withCategoryDefaults(payees)).find((p) => p.id === 'kopi')).toMatchObject({ category: 'food', defaultCategoryId: null });
});
