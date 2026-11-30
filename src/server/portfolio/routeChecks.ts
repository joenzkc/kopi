import { afterAll, beforeEach, expect, spyOn, test } from 'bun:test';
import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import type { HoldingPurchaseInput, HoldingRecord } from '../../shared/types';

const dataDir = mkdtempSync(path.join(tmpdir(), 'kopi-portfolio-test-'));
process.env.DATA_DIR = dataDir;
const { db } = await import('../db');
const { portfolioRoutes } = await import('./routes');
const { getPriceHistory } = await import('./history');
const app = new Hono().route('/api/portfolio', portfolioRoutes);
const now = new Date().toISOString();
db.query('INSERT INTO users VALUES (?, ?, ?, ?)').run('user', 'tester', '', now);
db.query('INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run('session', crypto.createHash('sha256').update('test-token').digest('hex'), 'user', '', '', now, '2099-01-01', now);
const headers = { cookie: 'lp_session=test-token', 'content-type': 'application/json' };
const base = { symbol: 'AAPL', name: 'Apple', asset_type: 'stock', provider_id: 'AAPL', actual_account_id: 'broker', currency: 'USD', quantity: 5, price: 150, fees: 10, holding_id: 'holding', previous_quantity: 10, previous_average_cost: 100 } as const;
const purchase = (changes: Partial<HoldingPurchaseInput> = {}) => ({ request_id: crypto.randomUUID(), ...base, ...changes });
const post = (data: object) => app.request('/api/portfolio/holdings/purchase', { method: 'POST', headers, body: JSON.stringify(data) });
const read = () => db.query<HoldingRecord, []>('SELECT * FROM holdings WHERE id = \'holding\'').get()!;

beforeEach(() => {
  db.exec('DELETE FROM portfolio_purchase_receipts; DELETE FROM holdings;');
  db.query('INSERT INTO holdings VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run('holding', 'AAPL', 'Original Apple name', 'stock', 'AAPL', 10, 100, 'USD', 'broker', 'Keep these notes', now);
});
afterAll(() => { db.close(); rmSync(dataDir, { recursive: true, force: true }); });

test('purchase requires authentication and validates input without writing', async () => {
  expect((await app.request('/api/portfolio/holdings/purchase', { method: 'POST' })).status).toBe(401);
  for (const data of [purchase({ quantity: 0 }), purchase({ price: -1 }), purchase({ fees: -1 }), { ...purchase(), asset_type: 'cash' }]) expect((await post(data)).status).toBe(400);
  expect(read().quantity).toBe(10);
});

test('atomically adds a purchase with fees and preserves the holding identity and notes', async () => {
  const response = await post(purchase());
  expect(response.status).toBe(200);
  const result = await response.json() as { quantity: number; averageCost: number };
  expect(result.quantity).toBe(15);
  expect(result.averageCost).toBeCloseTo(1760 / 15, 10);
  expect(read().avg_cost).toBeCloseTo(1760 / 15, 10);
  expect(read().name).toBe('Original Apple name');
  expect(read().notes).toBe('Keep these notes');
});

test('retries are idempotent and different bodies cannot reuse a receipt', async () => {
  const input = purchase();
  const first = await (await post(input)).json();
  const second = await post(input);
  expect(second.status).toBe(200);
  expect(await second.json()).toEqual(first);
  expect(read().quantity).toBe(15);
  expect((await post({ ...input, quantity: 6 })).status).toBe(409);
  expect((await post(purchase())).status).toBe(409);
  expect(read().quantity).toBe(15);
});

test('existing matches require review and cannot merge across accounts, currencies or providers', async () => {
  expect((await post(purchase({ holding_id: undefined }))).status).toBe(409);
  expect((await post(purchase({ currency: 'SGD' }))).status).toBe(409);
  expect((await post(purchase({ provider_id: 'MSFT' }))).status).toBe(409);
  const response = await post(purchase({ holding_id: undefined, actual_account_id: 'different-broker' }));
  expect(response.status).toBe(200);
  expect(read().quantity).toBe(10);
  const added = await response.json() as { holdingId: string; averageCost: number; addedToExisting: boolean };
  expect(added.addedToExisting).toBe(false);
  expect(added.averageCost).toBe(152);
  expect(added.holdingId).not.toBe('holding');
});

test('missing prior cost is explicit; supplied opening cost is used and nonfinite totals roll back', async () => {
  db.exec("UPDATE holdings SET avg_cost = 0 WHERE id = 'holding'");
  expect((await post(purchase({ previous_average_cost: 0 }))).status).toBe(400);
  expect((await post(purchase({ previous_average_cost: 0, opening_average_cost: 90 }))).status).toBe(200);
  expect(read().avg_cost).toBeCloseTo(1660 / 15, 10);
  const input = purchase({ previous_quantity: 15, previous_average_cost: read().avg_cost, quantity: 1e308, price: 1e308 });
  expect((await post(input)).status).toBe(400);
  expect(read().quantity).toBe(15);
});

test('history validates access, provider data, cache and pence normalization', async () => {
  expect((await app.request('/api/portfolio/holdings/holding/history')).status).toBe(401);
  expect((await app.request('/api/portfolio/holdings/holding/history?range=invalid', { headers })).status).toBe(400);
  const fetchMock = spyOn(globalThis, 'fetch').mockImplementation(Object.assign(async () => Response.json({ chart: { result: [{ meta: { currency: 'GBp' }, timestamp: [1, 2, 3, 3, 4], indicators: { quote: [{ close: [100, null, 120, 121, 130] }] } }] } }), { preconnect: globalThis.fetch.preconnect }));
  try {
    const holding = { ...read(), provider_id: 'PENCE.TEST' };
    const data = await getPriceHistory(holding, '1M');
    expect(data.currency).toBe('GBP');
    expect(data.points).toEqual([{ time: 1000, price: 1 }, { time: 3000, price: 1.2 }, { time: 4000, price: 1.3 }]);
    await getPriceHistory(holding, '1M');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockImplementation(Object.assign(async () => Response.json({ prices: [[1000, 1], [2000, 2]] }), { preconnect: globalThis.fetch.preconnect }));
    const coin = await getPriceHistory({ ...holding, asset_type: 'crypto', provider_id: 'test-coin' }, '1W');
    expect(coin.source).toBe('CoinGecko');
    expect(coin.currency).toBe('USD');
    const clock = spyOn(Date, 'now').mockReturnValue(Date.now() + 3600000);
    fetchMock.mockImplementation(Object.assign(async () => new Response('', { status: 503 }), { preconnect: globalThis.fetch.preconnect }));
    try {
      const stale = await getPriceHistory(holding, '1M');
      expect(stale.stale).toBe(true);
      expect(stale.points).toEqual(data.points);
    } finally { clock.mockRestore(); }
    const response = await app.request('/api/portfolio/holdings/holding/history?range=1D', { headers });
    expect(response.status).toBe(502); // an unavailable provider leaves a recoverable chart error
  } finally { fetchMock.mockRestore(); }
});
