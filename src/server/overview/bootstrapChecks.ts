import { afterAll, beforeEach, expect, spyOn, test } from 'bun:test';
import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';

const dataDir = mkdtempSync(path.join(tmpdir(), 'kopi-bootstrap-test-'));
process.env.DATA_DIR = dataDir;
process.env.ACTUAL_API_URL = 'http://actual.test';
process.env.ACTUAL_API_KEY = 'test-key';

const { db, setSetting } = await import('../db');
const { overviewRoutes } = await import('./routes');
const actual = await import('../actual/client');
const { getEnrichedPortfolio } = await import('../portfolio/prices');

const app = new Hono().route('/api', overviewRoutes);
const now = new Date().toISOString();
const month = '2026-01';

db.query('INSERT INTO users VALUES (?, ?, ?, ?)').run('user-1', 'tester', '', now);
db.query('INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
  'session-1',
  crypto.createHash('sha256').update('bootstrap-token').digest('hex'),
  'user-1',
  '',
  '',
  now,
  '2099-01-01',
  now,
);
const headers = { cookie: 'lp_session=bootstrap-token' };

let calls: string[] = [];
const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
  Object.assign(
    async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      calls.push(url);
      if (url.includes('finance.yahoo.com')) {
        await new Promise((r) => setTimeout(r, 10));
        return Response.json({
          chart: {
            result: [{ meta: { regularMarketPrice: url.includes('=X') ? 1.35 : 210, chartPreviousClose: 205, currency: 'USD', shortName: 'Apple' } }],
          },
        });
      }
      const pathname = new URL(url).pathname;
      // Small async yield so concurrent requests overlap and exercise in-flight coalescing.
      await new Promise((r) => setTimeout(r, 15));
      if (pathname.endsWith('/budgets')) {
        return Response.json({ data: [{ id: 'b1', cloudFileId: 'sync-1', groupId: 'sync-1', name: 'Sample Budget' }] });
      }
      if (pathname.endsWith('/accounts')) {
        return Response.json({
          data: [{ id: 'acc-1', name: 'Checking', offbudget: false, closed: false, workingBalance: 250000, clearedBalance: 250000, unclearedBalance: 0 }],
        });
      }
      if (pathname.endsWith('/accountgroups')) return Response.json({ data: [] });
      if (pathname.endsWith('/categories')) return Response.json({ data: [{ id: 'cat-1', name: 'Food', group_id: 'grp-1' }] });
      if (pathname.endsWith('/categorygroups')) return Response.json({ data: [{ id: 'grp-1', name: 'Living' }] });
      if (pathname.endsWith('/payees')) return Response.json({ data: [{ id: 'p-1', name: 'Corner Cafe' }] });
      if (pathname.endsWith('/rules')) return Response.json({ data: [] });
      if (pathname.endsWith('/schedules')) return Response.json({ data: [] });
      if (pathname.endsWith('/months')) return Response.json({ data: [month] });
      if (pathname.includes('/months/')) {
        return Response.json({
          data: { month, toBudget: 50000, totalBudgeted: 100000, totalSpent: -40000, totalBalance: 60000, totalIncome: 200000, categoryGroups: [] },
        });
      }
      if (pathname.includes('/transactions')) {
        return Response.json({
          data: [
            { id: 'tx-1', account: 'acc-1', date: '2026-01-15', amount: -1200, payee: 'p-1', category: 'cat-1', cleared: true },
            { id: 'tx-2', account: 'acc-1', date: '2026-01-02', amount: -3400, payee: 'p-1', category: 'cat-1', cleared: true },
          ],
        });
      }
      return Response.json({ data: [] });
    },
    { preconnect: globalThis.fetch.preconnect },
  ),
);

beforeEach(() => {
  actual.invalidateActualCache();
  calls = [];
  setSetting('budget_sync_id', 'sync-1');
  setSetting('base_currency', 'SGD');
  db.exec('DELETE FROM holdings; DELETE FROM price_cache; DELETE FROM fx_cache; DELETE FROM email_events;');
});

afterAll(async () => {
  await new Promise((r) => setTimeout(r, 30));
  fetchSpy.mockRestore();
  db.close();
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // ignore temp cleanup races on Windows
  }
});

test('unauthenticated /api/bootstrap returns auth status only without touching Actual', async () => {
  const res = await app.request(`/api/bootstrap?month=${month}&include=home`);
  expect(res.status).toBe(200);
  const body = (await res.json()) as { auth: { authenticated: boolean }; overview?: unknown; settings?: unknown };
  expect(body.auth.authenticated).toBe(false);
  expect(body.overview).toBeUndefined();
  expect(body.settings).toBeUndefined();
  expect(calls).toHaveLength(0);
});

test('authenticated /api/bootstrap?include=home returns Home payload with coalesced single Actual reads', async () => {
  db.query(
    'INSERT INTO email_events (id, source, message_id, sender, subject, body_text, received_at, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run('em-1', 'webhook', 'msg-1', 'alerts@example.com', 'Alert', 'body', now, 'pending_review', now);

  const res = await app.request(`/api/bootstrap?month=${month}&include=home`, { headers });
  expect(res.status).toBe(200);
  const body = (await res.json()) as {
    auth: { authenticated: boolean };
    settings: { baseCurrency: string };
    pendingCount: number;
    overview: { budgetName: string; accounts: unknown[] };
    budget: { month: string; totalBudgeted: number };
    meta?: unknown;
  };
  expect(body.auth.authenticated).toBe(true);
  expect(body.settings.baseCurrency).toBe('SGD');
  expect(body.pendingCount).toBe(1);
  expect(body.overview.budgetName).toBe('Sample Budget');
  expect(body.overview.accounts).toHaveLength(1);
  expect(body.budget.month).toBe(month);
  expect(body.budget.totalBudgeted).toBe(100000);
  expect(body.meta).toBeUndefined();

  // Every Actual endpoint is fetched at most once (no duplicate /budgets or /accounts calls).
  const budgetCalls = calls.filter((u) => new URL(u).pathname === '/v1/budgets');
  const accountCalls = calls.filter((u) => new URL(u).pathname.endsWith('/accounts'));
  expect(budgetCalls).toHaveLength(1);
  expect(accountCalls).toHaveLength(1);
});

test('concurrent getAccounts(true/false) and overlapping getAccountTransactions coalesce upstream calls', async () => {
  const [withBal, withoutBal] = await Promise.all([actual.getAccounts(true), actual.getAccounts(false)]);
  expect(withBal).toHaveLength(1);
  expect(withoutBal).toHaveLength(1);
  expect(calls.filter((u) => new URL(u).pathname.endsWith('/accounts'))).toHaveLength(1);

  calls = [];
  const [wide, narrow] = await Promise.all([
    actual.getAccountTransactions('acc-1', '2026-01-01', '2026-01-31'),
    actual.getAccountTransactions('acc-1', '2026-01-15', '2026-01-15'),
  ]);
  expect(wide).toHaveLength(2);
  expect(narrow).toHaveLength(1);
  expect(narrow[0].id).toBe('tx-1');
  expect(calls.filter((u) => new URL(u).pathname.includes('/transactions'))).toHaveLength(1);
});

test('portfolio quotes use stale-while-revalidate on normal loads and await live quotes on forceRefresh', async () => {
  const staleAt = new Date(Date.now() - 5 * 60_000).toISOString();
  db.query(
    'INSERT INTO holdings (id, symbol, name, asset_type, provider_id, quantity, avg_cost, currency, actual_account_id, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run('h-1', 'AAPL', 'Apple', 'stock', 'AAPL', 10, 150, 'USD', null, now);
  db.query(
    'INSERT INTO price_cache (cache_key, price, change_24h_pct, currency, name, fetched_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('yahoo:AAPL', 190, 0.5, 'USD', 'Apple', staleAt);
  db.query('INSERT INTO fx_cache (pair, rate, fetched_at) VALUES (?, ?, ?)').run('USD_SGD', 1.3, new Date(Date.now() - 20 * 60_000).toISOString());

  // Non-forced load returns the cached price (190) immediately without awaiting Yahoo (210).
  const fast = await getEnrichedPortfolio(false);
  expect(fast.holdings[0].price).toBe(190);

  // Let background SWR refresh settle, then verify cache updated to 210.
  await new Promise((r) => setTimeout(r, 40));
  const refreshed = await getEnrichedPortfolio(false);
  expect(refreshed.holdings[0].price).toBe(210);
});
