import { afterAll, beforeEach, expect, spyOn, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import type { ActualSchedule, ActualTransaction, EnrichedSchedule, OverviewResponse } from '../../shared/types';

interface ScheduleResponse {
  schedules: EnrichedSchedule[];
  summary: { dueSoonCount: number; activeCount: number; monthlyOutflowCents: number };
}

const dataDir = mkdtempSync(path.join(tmpdir(), 'kopi-schedule-test-'));
process.env.DATA_DIR = dataDir;
process.env.ACTUAL_API_URL = 'http://actual.test/v1';
process.env.ACTUAL_BUDGET_SYNC_ID = 'budget/id';
const { db } = await import('../db');
const actual = await import('../actual/client');
const { localISODate } = await import('../dates');
const { matchPaidScheduleTransactions } = await import('./payments');
const { scheduleImportId } = await import('./occurrence');
const { advanceScheduleDate } = await import('./recurrence');
const { scheduleRoutes } = await import('./routes');
const { overviewRoutes } = await import('../overview/routes');
const app = new Hono().route('/api/schedules', scheduleRoutes).route('/api', overviewRoutes);
app.onError((err, c) => c.json({ error: err.message }, 500));
const headers = { cookie: 'lp_session=test-token' };
const now = new Date().toISOString();
const today = localISODate();
db.query('INSERT INTO users VALUES (?, ?, ?, ?)').run('user', 'tester', '', now);
db.query('INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
  'session', createHash('sha256').update('test-token').digest('hex'), 'user', '', '', now, '2099-01-01', now,
);

const bill: ActualSchedule = {
  id: 'mom', name: 'Transfer to Mom', account: 'dbs', payee: 'mom-payee', amount: -140000,
  next_date: today, posts_transaction: true,
  date: { frequency: 'monthly', start: today, endMode: 'never' },
};
const payment: ActualTransaction = { id: 'payment', account: 'dbs', date: today, amount: -140000, payee: 'mom-payee' };
let schedules: ActualSchedule[];
let transactions: ActualTransaction[];
let writes: object[];
const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(Object.assign(async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = new URL(String(input));
  if (init?.method && init.method !== 'GET') {
    const body = JSON.parse(String(init.body));
    writes.push(body);
    if (init.method === 'PATCH' && url.pathname.includes('/schedules/')) {
      const id = decodeURIComponent(url.pathname.split('/').at(-1)!);
      const sched = schedules.find((s) => s.id === id);
      if (sched && body.schedule?.date) {
        sched.date = body.schedule.date;
        sched.next_date = typeof body.schedule.date === 'string' ? body.schedule.date : body.schedule.date.start;
      }
      return Response.json({ data: sched ?? { id } });
    }
    return Response.json({ data: 'new-transaction' });
  }
  if (url.pathname.endsWith('/budgets')) return Response.json({ data: [{ groupId: 'budget/id', name: 'Test' }] });
  if (url.pathname.endsWith('/schedules')) return Response.json({ data: schedules });
  if (url.pathname.endsWith('/accounts')) return Response.json({ data: [{ id: 'dbs', name: 'DBS Multiplier', closed: false, offbudget: false }] });
  if (url.pathname.endsWith('/accountgroups')) return Response.json({ data: [] });
  if (url.pathname.endsWith('/categories')) return Response.json({ data: [] });
  if (url.pathname.endsWith('/payees')) return Response.json({ data: [{ id: 'mom-payee', name: 'Mom' }] });
  if (url.pathname.endsWith('/transactions')) {
    const account = decodeURIComponent(url.pathname.split('/').at(-2)!);
    const since = url.searchParams.get('since_date')!;
    const until = url.searchParams.get('until_date')!;
    expect(since).toBeTruthy();
    expect(until).toBeTruthy();
    return Response.json({ data: transactions.filter((tx) => tx.account === account && tx.date >= since && tx.date <= until) });
  }
  throw new Error(`Unexpected request: ${url}`);
}, { preconnect: globalThis.fetch.preconnect }));

beforeEach(() => {
  actual.invalidateActualCache();
  fetchSpy.mockClear();
  schedules = [{ ...bill }];
  transactions = [];
  writes = [];
});
afterAll(() => {
  fetchSpy.mockRestore();
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

test('Home omits the three paid occurrences from the screenshot, keeping the next unpaid bill', async () => {
  schedules = [
    bill,
    { ...bill, id: 'ibkr', name: 'Transfer to IBKR', payee: 'ibkr-payee', amount: -100000 },
    { ...bill, id: 'wwmc', name: 'Pay DBS WWMC', payee: 'wwmc-payee', amount: -109690 },
    { ...bill, id: 'phone', name: 'Phone bill', next_date: localISODate(7), amount: -1010 },
  ];
  transactions = schedules.slice(0, 3).map((s) => ({
    ...payment, id: s.id, payee: s.payee, amount: s.amount as number, schedule: s.id,
    transfer_id: s.id === 'mom' ? null : `counterpart-${s.id}`, cleared: false,
  }));
  const response = await app.request('/api/overview', { headers });
  expect(response.status).toBe(200);
  const overview = await response.json() as OverviewResponse;
  expect(overview.actualConnected).toBe(true);
  expect(overview.upcomingSchedules.map((s) => s.id)).toEqual(['phone']);
  expect(writes).toEqual([]);
});

test('Bills reports paid independently of completed and preserves recurring cashflow', async () => {
  transactions = [{ ...payment, schedule: bill.id }];
  const response = await app.request('/api/schedules', { headers });
  const body = await response.json() as ScheduleResponse;
  expect(response.status).toBe(200);
  expect(body.schedules[0]).toMatchObject({ status: 'paid', next_date: today, monthlyEquivalentCents: -140000 });
  expect(body.schedules[0].completed).toBeUndefined();
  expect(body.summary).toMatchObject({ dueSoonCount: 0, activeCount: 1, monthlyOutflowCents: 140000 });
});

test('an unlinked manual transfer with exact account, payee, date and amount pays the occurrence', () => {
  expect(matchPaidScheduleTransactions([bill], [{ ...payment, transfer_id: 'counterpart' }], today).has(bill.id)).toBe(true);
});

test('unrelated amounts, directions, accounts, payees, dates and future transactions do not pay a bill', () => {
  for (const fields of [
    { amount: -140001 }, { amount: 140000 }, { account: 'other' }, { payee: 'other' },
    { date: localISODate(-1) }, { date: localISODate(1), schedule: bill.id }, { schedule: 'other' },
    { is_child: true }, { is_parent: true },
  ]) {
    expect(matchPaidScheduleTransactions([bill], [{ ...payment, ...fields }], today).size).toBe(0);
  }
  expect(matchPaidScheduleTransactions([{ ...bill, payee: null }], [payment], today).size).toBe(0);
  expect(matchPaidScheduleTransactions([{ ...bill, amountOp: 'isapprox' }], [payment], today).size).toBe(0);
});

test('an ambiguous manual payment never clears two identical bills', () => {
  const same = { ...bill, id: 'same' };
  expect(matchPaidScheduleTransactions([bill, same], [payment], today).size).toBe(0);
  // A transaction explicitly assigned to one bill is not reused for the other.
  expect([...matchPaidScheduleTransactions([bill, same], [{ ...payment, schedule: bill.id }], today).keys()]).toEqual([bill.id]);
});

test('linked posts, Kopi import IDs and legacy notes all count as paid', () => {
  for (const fields of [
    { schedule: bill.id, amount: -140001 },
    { imported_id: scheduleImportId(bill.id, today) },
    { notes: `Posted from schedule: ${bill.name}` },
    { schedule: bill.id, is_parent: true },
  ]) {
    expect(matchPaidScheduleTransactions([bill], [{ ...payment, ...fields }], today).has(bill.id)).toBe(true);
  }
});

test('a late linked payment clears an overdue occurrence, while a prior occurrence cannot clear the next one', () => {
  expect(matchPaidScheduleTransactions([{ ...bill, next_date: localISODate(-3) }], [{ ...payment, schedule: bill.id }], today).has(bill.id)).toBe(true);
  expect(matchPaidScheduleTransactions([{ ...bill, next_date: localISODate(1) }], [{ ...payment, schedule: bill.id }], localISODate(1)).size).toBe(0);
});

test('deleting the payment makes the occurrence due again without stale paid state', async () => {
  transactions = [payment];
  const paid = await (await app.request('/api/schedules', { headers })).json() as ScheduleResponse;
  expect(paid.schedules[0].status).toBe('paid');
  transactions = [];
  const unpaid = await (await app.request('/api/schedules', { headers })).json() as ScheduleResponse;
  expect(unpaid.schedules[0].status).toBe('due_soon');
});

test('payment reads are grouped by account and skipped for future or completed bills', async () => {
  schedules = [bill, { ...bill, id: 'other', next_date: localISODate(-2) }];
  await app.request('/api/schedules', { headers });
  const reads = fetchSpy.mock.calls.filter(([url]) => String(url).includes('/transactions'));
  expect(reads).toHaveLength(1);
  expect(new URL(String(reads[0][0])).searchParams.get('since_date')).toBe(localISODate(-2));
  fetchSpy.mockClear();
  schedules = [{ ...bill, completed: true }, { ...bill, id: 'future', next_date: localISODate(1) }];
  await app.request('/api/schedules', { headers });
  expect(fetchSpy.mock.calls.some(([url]) => String(url).includes('/transactions'))).toBe(false);
});

test('Post now returns already paid for both linked and manual payments without writing', async () => {
  for (const fields of [{ schedule: bill.id }, {}, { imported_id: scheduleImportId(bill.id, today) }]) {
    transactions = [{ ...payment, ...fields }];
    const response = await app.request('/api/schedules/mom/post-now', { method: 'POST', headers });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ alreadyPosted: true });
  }
  expect(writes).toEqual([]);
});

test('an unpaid bill can still be posted, and a completed bill cannot', async () => {
  const response = await app.request('/api/schedules/mom/post-now', { method: 'POST', headers });
  expect(response.status).toBe(200);
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ transaction: { date: today, schedule: bill.id, amount: -140000, imported_id: scheduleImportId(bill.id, today) } });
  schedules = [{ ...bill, completed: true }];
  expect((await app.request('/api/schedules/mom/post-now', { method: 'POST', headers })).status).toBe(409);
  expect(writes).toHaveLength(1);
});

test('posting a future recurring bill early posts for today and advances the schedule to the next cycle', async () => {
  const dueDate = localISODate(5);
  schedules = [{
    ...bill,
    id: 'rent',
    name: 'Rent',
    next_date: dueDate,
    date: { frequency: 'weekly', interval: 1, start: dueDate, endMode: 'never' },
  }];
  const expectedNext = localISODate(12);
  const response = await app.request('/api/schedules/rent/post-now', { method: 'POST', headers });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    ok: true,
    early: true,
    postedDate: today,
    occurrenceDate: dueDate,
    nextDate: expectedNext,
  });
  expect(writes).toHaveLength(2);
  expect(writes[0]).toMatchObject({
    transaction: {
      date: today,
      amount: -140000,
      schedule: 'rent',
      imported_id: scheduleImportId('rent', dueDate),
    },
  });
  expect(writes[1]).toMatchObject({
    resetNextDate: true,
    schedule: {
      date: { frequency: 'weekly', interval: 1, start: expectedNext, endMode: 'never' },
    },
  });
});

test('posting a future one-time bill early posts for today and moves its schedule date to today', async () => {
  const dueDate = localISODate(4);
  schedules = [{
    ...bill,
    id: 'once-bill',
    name: 'Annual fee',
    next_date: dueDate,
    date: dueDate,
  }];
  const response = await app.request('/api/schedules/once-bill/post-now', { method: 'POST', headers });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    ok: true,
    early: true,
    postedDate: today,
    occurrenceDate: dueDate,
    nextDate: null,
  });
  expect(writes).toHaveLength(2);
  expect(writes[0]).toMatchObject({
    transaction: { date: today, schedule: 'once-bill', imported_id: scheduleImportId('once-bill', dueDate) },
  });
  expect(writes[1]).toMatchObject({
    resetNextDate: true,
    schedule: { date: today },
  });
});

test('early Kopi post still marks a future occurrence paid if the schedule was not advanced', async () => {
  const dueDate = localISODate(6);
  const customBill: ActualSchedule = {
    ...bill,
    id: 'custom-pattern',
    next_date: dueDate,
    date: { frequency: 'monthly', interval: 1, start: dueDate, endMode: 'never', patterns: [{ type: 'day', value: 15 }] },
  };
  schedules = [customBill];
  const postRes = await app.request('/api/schedules/custom-pattern/post-now', { method: 'POST', headers });
  expect(postRes.status).toBe(200);
  // Only the transaction write occurs; custom patterns are not overwritten.
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({
    transaction: { date: today, schedule: 'custom-pattern', imported_id: scheduleImportId('custom-pattern', dueDate) },
  });

  // With the early transaction in Actual, GET /api/schedules marks the future occurrence as paid.
  transactions = [{
    ...payment,
    id: 'early-tx',
    date: today,
    schedule: 'custom-pattern',
    imported_id: scheduleImportId('custom-pattern', dueDate),
  }];
  const listRes = await (await app.request('/api/schedules', { headers })).json() as ScheduleResponse;
  expect(listRes.schedules[0].status).toBe('paid');

  // Re-posting the same occurrence returns alreadyPosted without creating a duplicate.
  const repeatRes = await app.request('/api/schedules/custom-pattern/post-now', { method: 'POST', headers });
  expect(repeatRes.status).toBe(200);
  expect(await repeatRes.json()).toMatchObject({ alreadyPosted: true });
  expect(writes).toHaveLength(1);
});

test('advanceScheduleDate handles monthly, skipWeekend, endOccurrences, on_date, and anchor clamping', () => {
  // Standard monthly
  expect(advanceScheduleDate(
    { frequency: 'monthly', interval: 1, start: '2026-01-28', endMode: 'never' },
    '2026-12-28',
    '2026-12-23',
  )).toEqual({
    nextDateConfig: { frequency: 'monthly', interval: 1, start: '2027-01-28', endMode: 'never' },
    advancedTo: '2027-01-28',
  });

  // Skip weekend preserves unshifted anchor day (2026-02-01 is Sunday -> shifted to 2026-01-30 Friday; next is 2026-03-01 Sunday -> 2026-02-27 Friday)
  expect(advanceScheduleDate(
    { frequency: 'monthly', interval: 1, start: '2026-01-01', endMode: 'never', skipWeekend: true, weekendSolveMode: 'before' },
    '2026-01-30',
    '2026-01-25',
  )).toEqual({
    nextDateConfig: { frequency: 'monthly', interval: 1, start: '2026-03-01', endMode: 'never', skipWeekend: true, weekendSolveMode: 'before' },
    advancedTo: '2026-02-27',
  });

  // after_n_occurrences decrements remaining count and finishes on the final occurrence
  expect(advanceScheduleDate(
    { frequency: 'monthly', interval: 1, start: '2026-01-15', endMode: 'after_n_occurrences', endOccurrences: 3 },
    '2026-02-15',
    '2026-02-10',
  )).toEqual({
    nextDateConfig: { frequency: 'monthly', interval: 1, start: '2026-03-15', endMode: 'after_n_occurrences', endOccurrences: 1 },
    advancedTo: '2026-03-15',
  });
  expect(advanceScheduleDate(
    { frequency: 'monthly', interval: 1, start: '2026-01-15', endMode: 'after_n_occurrences', endOccurrences: 2 },
    '2026-02-15',
    '2026-02-10',
  )).toEqual({
    nextDateConfig: '2026-02-10',
    advancedTo: null,
  });

  // on_date finishes when no occurrence remains after occurrenceDate
  expect(advanceScheduleDate(
    { frequency: 'monthly', interval: 1, start: '2026-01-15', endMode: 'on_date', endDate: '2026-02-20' },
    '2026-02-15',
    '2026-02-10',
  )).toEqual({
    nextDateConfig: '2026-02-10',
    advancedTo: null,
  });

  // Monthly 31st landing on Feb 28 returns null rather than drifting anchor day to 28
  expect(advanceScheduleDate(
    { frequency: 'monthly', interval: 1, start: '2026-01-31', endMode: 'never' },
    '2026-01-31',
    '2026-01-25',
  )).toBeNull();
});

test('account transactions endpoint includes future-dated transactions', async () => {
  const futureDate = localISODate(5);
  transactions = [
    { ...payment, id: 'past-tx', date: today, amount: -5000 },
    { ...payment, id: 'future-tx', date: futureDate, amount: -12000 },
  ];
  const response = await app.request(`/api/accounts/dbs/transactions?since=${localISODate(-30)}`, { headers });
  expect(response.status).toBe(200);
  const body = await response.json() as { transactions: Array<{ id: string; date: string }> };
  expect(body.transactions.map((t) => t.id)).toEqual(['future-tx', 'past-tx']);
});
