import { afterAll, beforeEach, expect, test } from 'bun:test';
import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import type { MilesResponse } from '../../shared/types';

const dataDir = mkdtempSync(path.join(tmpdir(), 'kopi-miles-test-'));
process.env.DATA_DIR = dataDir;
const { db } = await import('../db');
const { milesRoutes } = await import('./routes');
const { overviewRoutes } = await import('../overview/routes');

const app = new Hono().route('/api/miles', milesRoutes).route('/api', overviewRoutes);
const now = new Date().toISOString();
db.query('INSERT INTO users VALUES (?, ?, ?, ?)').run('user', 'tester', '', now);
db.query('INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
  'session',
  crypto.createHash('sha256').update('test-token').digest('hex'),
  'user',
  '',
  '',
  now,
  '2099-01-01',
  now,
);

const headers = { cookie: 'lp_session=test-token', 'content-type': 'application/json' };
const req = (pathname: string, method = 'GET', body?: object) =>
  app.request(pathname, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });

beforeEach(() => {
  db.exec("DELETE FROM miles_entries; DELETE FROM miles_pools; DELETE FROM settings WHERE key = 'experimental_features';");
});

afterAll(() => {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

test('miles routes require session authentication', async () => {
  expect((await app.request('/api/miles')).status).toBe(401);
  expect((await app.request('/api/miles/pools', { method: 'POST' })).status).toBe(401);
});

test('experimental milesTracker flag defaults to false and persists via /api/settings', async () => {
  const initial = (await (await req('/api/settings')).json()) as { experimental: { milesTracker: boolean } };
  expect(initial.experimental.milesTracker).toBe(false);

  const enabled = (await (await req('/api/settings', 'PATCH', { experimental: { milesTracker: true } })).json()) as {
    experimental: { milesTracker: boolean };
  };
  expect(enabled.experimental.milesTracker).toBe(true);

  const reread = (await (await req('/api/settings')).json()) as { experimental: { milesTracker: boolean } };
  expect(reread.experimental.milesTracker).toBe(true);
});

test('supports pool creation, balance check-ins, transfers, redemptions, and entry reversal', async () => {
  const kfRes = await req('/api/miles/pools', 'POST', {
    name: 'KrisFlyer',
    preset: 'krisflyer',
    kind: 'airline',
    unit_label: 'miles',
    ratio_points: 1,
    ratio_miles: 1,
    balance: 20000,
  });
  expect(kfRes.status).toBe(201);
  const kfCreated = (await kfRes.json()) as MilesResponse & { id: string };
  expect(kfCreated.summary.totalEquivalentMiles).toBe(20000);
  expect(kfCreated.entries).toHaveLength(1);
  expect(kfCreated.entries[0].kind).toBe('opening');

  const dbsRes = await req('/api/miles/pools', 'POST', {
    name: 'DBS Points',
    preset: 'dbs_points',
    kind: 'bank_points',
    unit_label: 'pts',
    ratio_points: 1,
    ratio_miles: 2,
    transfer_block_points: 5000,
    transfer_fee_sgd: 27.25,
    balance: 6000,
  });
  expect(dbsRes.status).toBe(201);
  const dbsCreated = (await dbsRes.json()) as MilesResponse & { id: string };
  expect(dbsCreated.summary.totalEquivalentMiles).toBe(32000);
  expect(dbsCreated.summary.usableMilesNow).toBe(30000);

  // Check-in updates balance and logs delta
  const checkinRes = await req(`/api/miles/pools/${dbsCreated.id}/checkin`, 'POST', {
    balance: 8500,
    date: '2026-06-15',
    note: 'Statement check',
  });
  expect(checkinRes.status).toBe(200);
  const afterCheckin = (await checkinRes.json()) as MilesResponse & { deltaPoints: number };
  expect(afterCheckin.deltaPoints).toBe(2500);
  expect(afterCheckin.pools.find((p) => p.id === dbsCreated.id)?.balance).toBe(8500);

  // Transfer 5,000 DBS pts -> 10,000 KrisFlyer miles
  const transferRes = await req('/api/miles/transfer', 'POST', {
    fromPoolId: dbsCreated.id,
    toPoolId: kfCreated.id,
    points: 5000,
    date: '2026-06-16',
    fee_sgd: 27.25,
    note: 'Block transfer',
  });
  expect(transferRes.status).toBe(200);
  const afterTransfer = (await transferRes.json()) as MilesResponse & { milesReceived: number };
  expect(afterTransfer.milesReceived).toBe(10000);
  expect(afterTransfer.pools.find((p) => p.id === dbsCreated.id)?.balance).toBe(3500);
  expect(afterTransfer.pools.find((p) => p.id === kfCreated.id)?.balance).toBe(30000);

  // Cannot redeem more than balance
  const overRedeem = await req(`/api/miles/pools/${kfCreated.id}/redeem`, 'POST', { points: 50000 });
  expect(overRedeem.status).toBe(400);

  // Redeem 15,000 miles
  const redeemRes = await req(`/api/miles/pools/${kfCreated.id}/redeem`, 'POST', {
    points: 15000,
    date: '2026-06-17',
    fee_sgd: 45.5,
    note: 'SIN–BKK Saver',
  });
  expect(redeemRes.status).toBe(200);
  const afterRedeem = (await redeemRes.json()) as MilesResponse;
  expect(afterRedeem.pools.find((p) => p.id === kfCreated.id)?.balance).toBe(15000);

  // Removing a transfer entry reverses BOTH legs atomically
  const transferEntry = afterRedeem.entries.find((e) => e.kind === 'transfer_out')!;
  const undoRes = await req(`/api/miles/entries/${transferEntry.id}`, 'DELETE');
  expect(undoRes.status).toBe(200);
  const afterUndo = (await undoRes.json()) as MilesResponse;
  expect(afterUndo.pools.find((p) => p.id === dbsCreated.id)?.balance).toBe(8500);
  expect(afterUndo.pools.find((p) => p.id === kfCreated.id)?.balance).toBe(5000);
  expect(afterUndo.entries.some((e) => e.transfer_group_id === transferEntry.transfer_group_id)).toBe(false);

  // Preset pools get default expiry rules and support updating / clearing next expiry date
  const kfPool = afterUndo.pools.find((p) => p.id === kfCreated.id)!;
  expect(kfPool.expiry_rule).toBe('3 years from end of month earned');

  const patchExpiry = await req(`/api/miles/pools/${kfCreated.id}`, 'PATCH', {
    expiry_rule: '3 years · monthly rolling',
    next_expiry_date: '2027-03-31',
    next_expiry_points: 4500,
  });
  expect(patchExpiry.status).toBe(200);
  const patched = ((await patchExpiry.json()) as MilesResponse).pools.find((p) => p.id === kfCreated.id)!;
  expect(patched.expiry_rule).toBe('3 years · monthly rolling');
  expect(patched.next_expiry_date).toBe('2027-03-31');
  expect(patched.next_expiry_points).toBe(4500);

  const clearExpiry = await req(`/api/miles/pools/${kfCreated.id}`, 'PATCH', { next_expiry_date: null });
  expect(clearExpiry.status).toBe(200);
  const cleared = ((await clearExpiry.json()) as MilesResponse).pools.find((p) => p.id === kfCreated.id)!;
  expect(cleared.next_expiry_date).toBeNull();
  expect(cleared.next_expiry_points).toBeNull();
});
