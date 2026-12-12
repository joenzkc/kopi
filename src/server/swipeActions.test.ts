import { afterAll, beforeEach, expect, spyOn, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import type { ActualTransaction, EmailEventRecord, ParsedEmailTx } from '../shared/types';

const dataDir = mkdtempSync(path.join(tmpdir(), 'kopi-swipe-test-'));
process.env.DATA_DIR = dataDir;
process.env.ACTUAL_API_URL = 'http://actual.test/v1';
process.env.ACTUAL_BUDGET_SYNC_ID = 'budget/id';
const { db } = await import('./db');
const actual = await import('./actual/client');
const { overviewRoutes } = await import('./overview/routes');
const { inboxRoutes } = await import('./ingest/routes');
const { claimBankAlert, lockEmail } = await import('./ingest/billMatches');
const app = new Hono().route('/api/inbox', inboxRoutes).route('/api', overviewRoutes);
app.onError((err, c) => c.json({ error: err.message }, 500));
const headers = { cookie: 'lp_session=test-token' };
const now = new Date().toISOString();
db.query('INSERT INTO users VALUES (?, ?, ?, ?)').run('user', 'tester', '', now);
db.query('INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
  'session', createHash('sha256').update('test-token').digest('hex'), 'user', '', '', now, '2099-01-01', now,
);

const baseTx: ActualTransaction = { id: 'tx/id', account: 'account', date: '2026-11-29', amount: -100, payee: 'payee' };
let transactions: ActualTransaction[];
let counterpartTransactions: ActualTransaction[];
let transferPayee: boolean;
let deleteFails: boolean;
const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(Object.assign(async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = new URL(String(input));
  if (init?.method === 'DELETE') {
    return deleteFails ? Response.json({ error: 'Unavailable' }, { status: 503 }) : Response.json({ message: 'Transaction deleted' });
  }
  if (url.pathname.endsWith('/accounts/other-account/transactions')) return Response.json({ data: counterpartTransactions });
  if (url.pathname.endsWith('/transactions')) return Response.json({ data: transactions });
  if (url.pathname.endsWith('/payees')) return Response.json({ data: [{ id: 'payee', name: 'Shop', transfer_acct: transferPayee ? 'other-account' : null }] });
  if (url.pathname.endsWith('/accounts')) return Response.json({ data: [] });
  if (url.pathname.endsWith('/budgets')) return Response.json({ data: [{ groupId: 'budget/id', name: 'Test' }] });
  throw new Error(`Unexpected Actual request: ${url}`);
}, { preconnect: globalThis.fetch.preconnect }));

function email(id: string, status = 'dismissed', parsed: object | null = { payee: 'Shop' }, error: string | null = null, txId: string | null = null) {
  db.query(`INSERT INTO email_events
    (id, source, message_id, received_at, status, parsed_json, error, actual_tx_id, created_at, processed_at)
    VALUES (?, 'bank', ?, ?, ?, ?, ?, ?, ?, '2020-01-01')`)
    .run(id, id, now, status, parsed ? JSON.stringify(parsed) : null, error, txId, now);
}

function remove(query = 'accountId=account&date=2026-11-29') {
  return app.request(`/api/transactions/tx%2Fid?${query}`, { method: 'DELETE', headers });
}

beforeEach(() => {
  db.exec('DELETE FROM email_alert_receipts; DELETE FROM email_bill_matches; DELETE FROM email_events;');
  actual.invalidateActualCache();
  fetchSpy.mockClear();
  transactions = [{ ...baseTx }];
  counterpartTransactions = [];
  transferPayee = false;
  deleteFails = false;
});

afterAll(() => {
  fetchSpy.mockRestore();
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

test('both actions require a session', async () => {
  expect((await app.request('/api/transactions/tx', { method: 'DELETE' })).status).toBe(401);
  expect((await app.request('/api/inbox/email/restore', { method: 'POST' })).status).toBe(401);
  expect(fetchSpy).not.toHaveBeenCalled();
});

test('delete validates account and calendar date before contacting Actual', async () => {
  for (const query of ['date=2026-11-29', 'accountId=account&date=2026-02-30', 'accountId=&date=2026-11-29']) {
    expect((await remove(query)).status).toBe(400);
  }
  expect(fetchSpy).not.toHaveBeenCalled();
});

test('delete refuses a missing, moved or redated transaction', async () => {
  for (const txs of [[], [{ ...baseTx, account: 'other' }], [{ ...baseTx, date: '2026-11-28' }]]) {
    transactions = txs;
    const response = await remove();
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'This transaction changed or was removed. Refresh Activity and try again.' });
  }
});

test('delete refuses reconciled transactions, split children, and reconciled or transfer splits', async () => {
  const cases: Array<[Partial<ActualTransaction>, string]> = [
    [{ reconciled: true }, 'Delete reconciled transactions in Actual.'],
    [{ is_child: true }, 'Edit split items on the parent transaction instead.'],
    [{ is_parent: true, subtransactions: [{ ...baseTx, id: 'child', reconciled: true }] }, 'Delete reconciled split transactions in Actual.'],
    [{ is_parent: true, subtransactions: [{ ...baseTx, id: 'child', transfer_id: 'other-tx' }] }, 'Delete split transfers in Actual.'],
  ];
  for (const [fields, error] of cases) {
    transactions = [{ ...baseTx, ...fields }];
    const response = await remove();
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error });
  }
  transactions = [{ ...baseTx, id: 'parent', subtransactions: [{ ...baseTx }] }];
  expect((await remove()).status).toBe(400);
  expect(fetchSpy.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);
});

test('delete allows non-reconciled non-transfer split parents', async () => {
  transactions = [
    {
      ...baseTx,
      is_parent: true,
      subtransactions: [
        { ...baseTx, id: 'child-1', is_child: true, amount: -60 },
        { ...baseTx, id: 'child-2', is_child: true, amount: -40 },
      ],
    },
  ];
  const response = await remove();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  expect(fetchSpy.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toHaveLength(1);
});

test('delete allows transfers and cleans up email links on both legs', async () => {
  transferPayee = true;
  transactions = [{ ...baseTx, transfer_id: 'counterpart-id', imported_id: 'email:primary' }];
  counterpartTransactions = [{ ...baseTx, id: 'counterpart-id', account: 'other-account', amount: 100, transfer_id: baseTx.id, imported_id: 'email:other' }];
  email('primary-ev', 'imported', {}, null, 'email:primary');
  email('other-ev', 'imported', {}, null, 'counterpart-id');

  const response = await remove();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  expect(fetchSpy.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toHaveLength(1);
  const rows = db.query<{ id: string; status: string; actual_tx_id: string | null }, []>(
    'SELECT id, status, actual_tx_id FROM email_events ORDER BY id',
  ).all();
  expect(rows).toEqual([
    { id: 'other-ev', status: 'dismissed', actual_tx_id: null },
    { id: 'primary-ev', status: 'dismissed', actual_tx_id: null },
  ]);
});

test('delete refuses transfers whose counterpart is reconciled or split', async () => {
  transferPayee = true;
  transactions = [{ ...baseTx, transfer_id: 'counterpart-id' }];

  counterpartTransactions = [{ ...baseTx, id: 'counterpart-id', account: 'other-account', reconciled: true }];
  const reconciledRes = await remove();
  expect(reconciledRes.status).toBe(400);
  expect(await reconciledRes.json()).toEqual({ error: 'Delete transfers with a reconciled counterpart in Actual.' });

  counterpartTransactions = [{ ...baseTx, id: 'counterpart-id', account: 'other-account', is_child: true }];
  const splitRes = await remove();
  expect(splitRes.status).toBe(400);
  expect(await splitRes.json()).toEqual({ error: 'Delete split transfers in Actual.' });

  expect(fetchSpy.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);
});

test('delete uses the encoded upstream DELETE route and invalidates account metadata', async () => {
  await actual.getAccounts(false);
  await actual.getAccounts(false);
  expect(fetchSpy.mock.calls.filter(([url]) => String(url).endsWith('/accounts'))).toHaveLength(1);
  const response = await remove();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  const [url, init] = fetchSpy.mock.calls.find(([, init]) => init?.method === 'DELETE')!;
  expect(String(url)).toBe('http://actual.test/v1/budgets/budget%2Fid/transactions/tx%2Fid');
  expect(init?.body).toBeUndefined();
  await actual.getAccounts(false);
  expect(fetchSpy.mock.calls.filter(([url]) => String(url).endsWith('/accounts'))).toHaveLength(2);
});

test('deleting email imports clears bill claims, repeat suppression and fallback import links', async () => {
  const parsed = { accountId: 'account', accountRef: { fingerprint: 'card', kind: 'card' }, amount: -1, currency: 'SGD', transactionReference: 'ref' } as ParsedEmailTx;
  email('original', 'imported', parsed, null, baseTx.id);
  email('repeat', 'imported', { ...parsed, billReview: { budgetId: 'budget/id', outcome: 'repeat' } }, null, baseTx.id);
  email('fallback', 'imported', parsed, null, 'email:import-id');
  transactions[0].imported_id = 'email:import-id';
  expect(claimBankAlert('budget/id', 'original', 'bank', parsed)).toBeNull();
  db.query('INSERT INTO email_bill_matches VALUES (?, ?, ?)').run('budget/id', baseTx.id, 'original');
  expect((await remove()).status).toBe(200);
  const rows = db.query<{ status: string; actual_tx_id: string | null; parsed_json: string }, []>('SELECT status, actual_tx_id, parsed_json FROM email_events').all();
  expect(rows).toHaveLength(3);
  for (const row of rows) {
    expect(row.status).toBe('dismissed');
    expect(row.actual_tx_id).toBeNull();
    expect(JSON.parse(row.parsed_json).billReview).toBeUndefined();
  }
  expect(db.query('SELECT * FROM email_bill_matches').all()).toHaveLength(0);
  email('later', 'pending_review', parsed);
  expect(claimBankAlert('budget/id', 'later', 'bank', parsed)).toBeNull();
});

test('upstream delete failure keeps the email history and claims intact', async () => {
  email('original', 'imported', {}, null, baseTx.id);
  db.query('INSERT INTO email_alert_receipts VALUES (?, ?, ?)').run('budget/id', 'key', 'original');
  deleteFails = true;
  expect((await remove()).status).toBe(500);
  expect(db.query<{ status: string }, []>('SELECT status FROM email_events').get()?.status).toBe('imported');
  expect(db.query('SELECT * FROM email_alert_receipts').all()).toHaveLength(1);
});

test('email locks protect restore and delete from concurrent email processing', async () => {
  email('locked', 'dismissed', {}, null, baseTx.id);
  const release = lockEmail('locked')!;
  try {
    expect((await app.request('/api/inbox/locked/restore', { method: 'POST', headers })).status).toBe(409);
    expect((await remove()).status).toBe(409);
    expect(fetchSpy.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);
  } finally { release(); }
});

test('restore distinguishes missing and no-longer-skipped emails', async () => {
  expect((await app.request('/api/inbox/missing/restore', { method: 'POST', headers })).status).toBe(404);
  email('active', 'pending_review');
  const response = await app.request('/api/inbox/active/restore', { method: 'POST', headers });
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'This email is no longer skipped.' });
});

test('dismiss/restore recovers review and failure states, counts and retry timestamps', async () => {
  email('review', 'pending_review', { billReview: { waitingForBill: true } });
  email('failed', 'failed', {}, 'Could not parse');
  email('unparsed', 'failed', null);
  for (const id of ['review', 'failed', 'unparsed']) {
    expect((await app.request(`/api/inbox/${id}/dismiss`, { method: 'POST', headers })).status).toBe(200);
    const response = await app.request(`/api/inbox/${id}/restore`, { method: 'POST', headers });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  }
  const inbox = await (await app.request('/api/inbox', { headers })).json() as { pendingCount: number; events: EmailEventRecord[] };
  expect(inbox.pendingCount).toBe(3);
  expect(inbox.events.find((ev) => ev.id === 'review')?.status).toBe('pending_review');
  expect(inbox.events.filter((ev) => ev.status === 'failed')).toHaveLength(2);
  expect(inbox.events.every((ev) => ev.processed_at && Date.parse(ev.processed_at) >= Date.parse(now))).toBe(true);
  const summary = await (await app.request('/api/inbox/summary', { headers })).json() as { pending: number };
  expect(summary.pending).toBe(3);
});
