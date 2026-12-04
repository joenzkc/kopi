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

// --- RSU transfer to broker ---
const seedGrant = () => {
  db.exec('DELETE FROM rsu_tranches; DELETE FROM rsu_grants;');
  db.query('INSERT INTO rsu_grants (id, symbol, name, provider_id, grant_name, grant_date, grant_price, currency, tax_withhold_pct, include_in_total, actual_account_id, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, NULL, ?, ?)')
    .run('grant', 'AAPL', 'Apple', 'AAPL', 'Sample grant', '2020-01-01', 0, 'USD', 0, now, now);
  const tr = db.query('INSERT INTO rsu_tranches (id, grant_id, vest_date, units, status, vested_price, withheld_units, notes) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)');
  tr.run('t-vested', 'grant', '2020-06-15', 10, 'scheduled', 200, 2);
  tr.run('t-vested-2', 'grant', '2020-07-15', 5, 'vested', null, 0);
  tr.run('t-sold', 'grant', '2020-08-15', 4, 'sold', null, 0);
  tr.run('t-future', 'grant', '2099-01-15', 8, 'scheduled', null, 0);
};
const transfer = (data: object) => app.request('/api/portfolio/rsus/grant/transfer', { method: 'POST', headers, body: JSON.stringify(data) });
const trancheStatus = (id: string) => db.query<{ status: string; withheld_units: number; vested_price: number | null }, [string]>('SELECT status, withheld_units, vested_price FROM rsu_tranches WHERE id = ?').get(id)!;

test('transfer requires authentication and rejects unvested, sold, missing and invalid input without writing', async () => {
  seedGrant();
  expect((await app.request('/api/portfolio/rsus/grant/transfer', { method: 'POST' })).status).toBe(401);
  expect((await transfer({ tranche_ids: ['t-future'], actual_account_id: 'broker', cost_per_share: 1 })).status).toBe(400);
  expect((await transfer({ tranche_ids: ['t-sold'], actual_account_id: 'broker', cost_per_share: 1 })).status).toBe(409);
  expect((await transfer({ tranche_ids: ['nope'], actual_account_id: 'broker', cost_per_share: 1 })).status).toBe(404);
  expect((await transfer({ tranche_ids: ['t-vested'], actual_account_id: 'broker', cost_per_share: -1 })).status).toBe(400);
  expect((await app.request('/api/portfolio/rsus/missing/transfer', { method: 'POST', headers, body: JSON.stringify({ cost_per_share: 1 }) })).status).toBe(404);
  expect(trancheStatus('t-vested').status).toBe('scheduled');
  expect(db.query<{ c: number }, []>('SELECT COUNT(*) AS c FROM holdings').get()!.c).toBe(1);
});

test('transfer merges net shares into a matching broker holding and marks the vest transferred', async () => {
  seedGrant();
  const response = await transfer({ tranche_ids: ['t-vested'], actual_account_id: 'broker', holding_id: 'holding', cost_per_share: 200 });
  expect(response.status).toBe(200);
  const result = await response.json() as { transferredUnits: number; quantity: number; averageCost: number; addedToExisting: boolean };
  expect(result.transferredUnits).toBe(8); // 10 gross - 2 withheld
  expect(result.addedToExisting).toBe(true);
  expect(result.quantity).toBe(18);
  expect(result.averageCost).toBeCloseTo((10 * 100 + 8 * 200) / 18, 10);
  expect(read().quantity).toBe(18);
  expect(trancheStatus('t-vested').status).toBe('transferred');
  expect(trancheStatus('t-vested').withheld_units).toBe(2);
  // A second attempt on the same vest cannot double-count shares.
  expect((await transfer({ tranche_ids: ['t-vested'], actual_account_id: 'broker', cost_per_share: 200 })).status).toBe(409);
  expect(read().quantity).toBe(18);
});

test('transfer without tranche ids moves every vested tranche and creates a new holding for a different account', async () => {
  seedGrant();
  const response = await transfer({ actual_account_id: 'other-broker', cost_per_share: 150 });
  expect(response.status).toBe(200);
  const result = await response.json() as { holdingId: string; transferredUnits: number; transferredCount: number; addedToExisting: boolean };
  expect(result.addedToExisting).toBe(false);
  expect(result.transferredCount).toBe(2);
  expect(result.transferredUnits).toBe(13); // (10 - 2 withheld) + 5
  const created = db.query<HoldingRecord, [string]>('SELECT * FROM holdings WHERE id = ?').get(result.holdingId)!;
  expect(created.asset_type).toBe('stock');
  expect(created.actual_account_id).toBe('other-broker');
  expect(created.quantity).toBe(13);
  expect(created.avg_cost).toBe(150);
  expect(read().quantity).toBe(10); // the original broker holding is untouched
  expect(trancheStatus('t-vested-2').status).toBe('transferred');
  expect(trancheStatus('t-sold').status).toBe('sold');
  expect(trancheStatus('t-future').status).toBe('scheduled');
  expect((await transfer({ actual_account_id: 'other-broker', cost_per_share: 150 })).status).toBe(409); // nothing left to transfer
});
