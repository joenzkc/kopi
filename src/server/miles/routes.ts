import crypto from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../db';
import { requireSession } from '../auth/service';
import { localISODate } from '../dates';
import { enrichMilesPool, fromEquivalentMiles, getMilesPreset, summarizeMiles, toEquivalentMiles } from '../../shared/miles';
import type { EnrichedMilesEntry, MilesEntryRecord, MilesPoolRecord, MilesResponse } from '../../shared/types';

export const milesRoutes = new Hono();

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_POINTS = 1_000_000_000;

const presetSchema = z.enum(['krisflyer', 'citi_rewards', 'dbs_points', 'uob_unidollar', 'custom']);
const kindSchema = z.enum(['airline', 'bank_points']);

const createPoolSchema = z.object({
  name: z.string().trim().min(1, 'Enter a pool name').max(80, 'Keep the name under 80 characters'),
  preset: presetSchema.default('custom'),
  kind: kindSchema,
  unit_label: z.string().trim().min(1, 'Enter a unit label').max(16, 'Keep the unit under 16 characters'),
  ratio_points: z.number().finite().positive('Points ratio must be greater than zero').max(1_000_000),
  ratio_miles: z.number().finite().positive('Miles ratio must be greater than zero').max(1_000_000),
  transfer_block_points: z.number().finite().min(0, 'Transfer block cannot be negative').max(10_000_000).default(0),
  transfer_fee_sgd: z.number().finite().min(0, 'Transfer fee cannot be negative').max(10_000).default(0),
  cards_note: z.string().trim().max(120, 'Keep the card note under 120 characters').default(''),
  expiry_rule: z.string().trim().max(120, 'Keep the expiry rule under 120 characters').optional(),
  next_expiry_date: z.string().regex(DATE_RE, 'Use YYYY-MM-DD').nullable().optional(),
  next_expiry_points: z.number().finite().positive('Expiring amount must be greater than zero').max(MAX_POINTS).nullable().optional(),
  balance: z.number().finite().min(0, 'Balance cannot be negative').max(MAX_POINTS).default(0),
});

const updatePoolSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter a pool name').max(80, 'Keep the name under 80 characters').optional(),
    unit_label: z.string().trim().min(1, 'Enter a unit label').max(16, 'Keep the unit under 16 characters').optional(),
    ratio_points: z.number().finite().positive('Points ratio must be greater than zero').max(1_000_000).optional(),
    ratio_miles: z.number().finite().positive('Miles ratio must be greater than zero').max(1_000_000).optional(),
    transfer_block_points: z.number().finite().min(0, 'Transfer block cannot be negative').max(10_000_000).optional(),
    transfer_fee_sgd: z.number().finite().min(0, 'Transfer fee cannot be negative').max(10_000).optional(),
    cards_note: z.string().trim().max(120, 'Keep the card note under 120 characters').optional(),
    expiry_rule: z.string().trim().max(120, 'Keep the expiry rule under 120 characters').optional(),
    next_expiry_date: z.string().regex(DATE_RE, 'Use YYYY-MM-DD').nullable().optional(),
    next_expiry_points: z.number().finite().positive('Expiring amount must be greater than zero').max(MAX_POINTS).nullable().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, { message: 'Change at least one field' });

const checkinSchema = z.object({
  balance: z.number().finite().min(0, 'Balance cannot be negative').max(MAX_POINTS),
  date: z.string().regex(DATE_RE, 'Use YYYY-MM-DD').optional(),
  note: z.string().trim().max(200, 'Keep the note under 200 characters').optional(),
});

const redeemSchema = z.object({
  points: z.number().finite().positive('Enter an amount greater than zero').max(MAX_POINTS),
  date: z.string().regex(DATE_RE, 'Use YYYY-MM-DD').optional(),
  fee_sgd: z.number().finite().min(0, 'Fee cannot be negative').max(100_000).nullable().optional(),
  note: z.string().trim().max(200, 'Keep the note under 200 characters').optional(),
});

const transferSchema = z
  .object({
    fromPoolId: z.string().min(1, 'Choose a source pool'),
    toPoolId: z.string().min(1, 'Choose a destination pool'),
    points: z.number().finite().positive('Enter points to convert').max(MAX_POINTS),
    milesReceived: z.number().finite().positive('Converted miles must be greater than zero').max(MAX_POINTS).optional(),
    date: z.string().regex(DATE_RE, 'Use YYYY-MM-DD').optional(),
    fee_sgd: z.number().finite().min(0, 'Fee cannot be negative').max(100_000).nullable().optional(),
    note: z.string().trim().max(200, 'Keep the note under 200 characters').optional(),
  })
  .refine((d) => d.fromPoolId !== d.toPoolId, { message: 'Choose two different pools' });

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function readMilesState(): MilesResponse {
  const today = localISODate();
  const poolRows = db
    .query<MilesPoolRecord, []>(
      `SELECT * FROM miles_pools
       ORDER BY CASE WHEN kind = 'airline' THEN 0 ELSE 1 END ASC, sort_order ASC, created_at ASC`,
    )
    .all();

  const pools = poolRows.map((p) => enrichMilesPool(p, today));
  const poolMap = new Map(pools.map((p) => [p.id, p]));

  const entryRows = db
    .query<MilesEntryRecord, []>(
      `SELECT * FROM miles_entries
       ORDER BY entry_date DESC, created_at DESC
       LIMIT 100`,
    )
    .all();

  const entries: EnrichedMilesEntry[] = entryRows.map((entry) => {
    const pool = poolMap.get(entry.pool_id);
    return {
      ...entry,
      poolName: pool?.name ?? 'Pool',
      poolUnitLabel: pool?.unit_label ?? 'pts',
      poolKind: pool?.kind ?? 'bank_points',
    };
  });

  return {
    pools,
    summary: summarizeMiles(pools),
    entries,
  };
}

milesRoutes.get('/', requireSession, (c) => {
  return c.json(readMilesState());
});

milesRoutes.post('/pools', requireSession, async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = createPoolSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || 'Invalid pool details' }, 400);
  }
  const d = parsed.data;
  const now = new Date().toISOString();
  const today = localISODate();
  const id = crypto.randomUUID();
  const balance = round2(d.balance);
  const blockPoints = d.kind === 'airline' ? 0 : round2(d.transfer_block_points);
  const feeSgd = d.kind === 'airline' ? 0 : round2(d.transfer_fee_sgd);
  const expiryRule = d.expiry_rule !== undefined ? d.expiry_rule : getMilesPreset(d.preset)?.expiryRule ?? '';
  const nextExpiryDate = d.next_expiry_date ?? null;
  const nextExpiryPoints = nextExpiryDate && d.next_expiry_points != null ? round2(d.next_expiry_points) : null;

  const nextOrder =
    (db.query<{ m: number | null }, []>('SELECT MAX(sort_order) AS m FROM miles_pools').get()?.m ?? -1) + 1;

  db.transaction(() => {
    db.query(
      `INSERT INTO miles_pools (
         id, name, preset, kind, unit_label, ratio_points, ratio_miles,
         transfer_block_points, transfer_fee_sgd, cards_note, expiry_rule,
         next_expiry_date, next_expiry_points, balance,
         sort_order, last_checked_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      d.name,
      d.preset,
      d.kind,
      d.unit_label,
      d.ratio_points,
      d.ratio_miles,
      blockPoints,
      feeSgd,
      d.cards_note,
      expiryRule,
      nextExpiryDate,
      nextExpiryPoints,
      balance,
      nextOrder,
      balance > 0 ? today : null,
      now,
      now,
    );

    if (balance > 0) {
      const equiv = toEquivalentMiles(balance, d.ratio_points, d.ratio_miles);
      db.query(
        `INSERT INTO miles_entries (
           id, pool_id, kind, delta_points, balance_after, equivalent_miles,
           entry_date, note, fee_sgd, transfer_group_id, counterparty_pool_name, created_at
         ) VALUES (?, ?, 'opening', ?, ?, ?, ?, ?, NULL, NULL, NULL, ?)`,
      ).run(crypto.randomUUID(), id, balance, balance, equiv, today, 'Starting balance', now);
    }
  })();

  return c.json({ ok: true, id, ...readMilesState() }, 201);
});

milesRoutes.patch('/pools/:id', requireSession, async (c) => {
  const id = c.req.param('id');
  const existing = db.query<MilesPoolRecord, [string]>('SELECT * FROM miles_pools WHERE id = ?').get(id);
  if (!existing) return c.json({ error: 'Pool not found' }, 404);

  const body = await c.req.json().catch(() => null);
  const parsed = updatePoolSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || 'Invalid pool update' }, 400);
  }
  const d = parsed.data;
  const now = new Date().toISOString();

  const nextExpiryDate = d.next_expiry_date !== undefined ? d.next_expiry_date : existing.next_expiry_date;
  const nextExpiryPoints = !nextExpiryDate
    ? null
    : d.next_expiry_points !== undefined
      ? (d.next_expiry_points != null ? round2(d.next_expiry_points) : null)
      : existing.next_expiry_points;

  db.query(
    `UPDATE miles_pools SET
       name = ?,
       unit_label = ?,
       ratio_points = ?,
       ratio_miles = ?,
       transfer_block_points = ?,
       transfer_fee_sgd = ?,
       cards_note = ?,
       expiry_rule = ?,
       next_expiry_date = ?,
       next_expiry_points = ?,
       updated_at = ?
     WHERE id = ?`,
  ).run(
    d.name ?? existing.name,
    d.unit_label ?? existing.unit_label,
    d.ratio_points ?? existing.ratio_points,
    d.ratio_miles ?? existing.ratio_miles,
    existing.kind === 'airline' ? 0 : round2(d.transfer_block_points ?? existing.transfer_block_points),
    existing.kind === 'airline' ? 0 : round2(d.transfer_fee_sgd ?? existing.transfer_fee_sgd),
    d.cards_note ?? existing.cards_note,
    d.expiry_rule ?? existing.expiry_rule,
    nextExpiryDate,
    nextExpiryPoints,
    now,
    id,
  );

  return c.json({ ok: true, ...readMilesState() });
});

milesRoutes.delete('/pools/:id', requireSession, (c) => {
  const id = c.req.param('id');
  const res = db.query('DELETE FROM miles_pools WHERE id = ?').run(id);
  if (res.changes === 0) return c.json({ error: 'Pool not found' }, 404);
  return c.json({ ok: true, ...readMilesState() });
});

milesRoutes.post('/pools/:id/checkin', requireSession, async (c) => {
  const id = c.req.param('id');
  const pool = db.query<MilesPoolRecord, [string]>('SELECT * FROM miles_pools WHERE id = ?').get(id);
  if (!pool) return c.json({ error: 'Pool not found' }, 404);

  const body = await c.req.json().catch(() => null);
  const parsed = checkinSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || 'Invalid balance check-in' }, 400);
  }

  const nextBalance = round2(parsed.data.balance);
  const deltaPoints = round2(nextBalance - pool.balance);
  const entryDate = parsed.data.date || localISODate();
  const note = parsed.data.note || '';
  const now = new Date().toISOString();
  const deltaEquiv =
    toEquivalentMiles(nextBalance, pool.ratio_points, pool.ratio_miles) -
    toEquivalentMiles(pool.balance, pool.ratio_points, pool.ratio_miles);

  db.transaction(() => {
    db.query('UPDATE miles_pools SET balance = ?, last_checked_at = ?, updated_at = ? WHERE id = ?').run(
      nextBalance,
      entryDate,
      now,
      id,
    );
    db.query(
      `INSERT INTO miles_entries (
         id, pool_id, kind, delta_points, balance_after, equivalent_miles,
         entry_date, note, fee_sgd, transfer_group_id, counterparty_pool_name, created_at
       ) VALUES (?, ?, 'checkin', ?, ?, ?, ?, ?, NULL, NULL, NULL, ?)`,
    ).run(crypto.randomUUID(), id, deltaPoints, nextBalance, deltaEquiv, entryDate, note, now);
  })();

  return c.json({ ok: true, deltaPoints, ...readMilesState() });
});

milesRoutes.post('/pools/:id/redeem', requireSession, async (c) => {
  const id = c.req.param('id');
  const pool = db.query<MilesPoolRecord, [string]>('SELECT * FROM miles_pools WHERE id = ?').get(id);
  if (!pool) return c.json({ error: 'Pool not found' }, 404);

  const body = await c.req.json().catch(() => null);
  const parsed = redeemSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || 'Invalid redemption' }, 400);
  }

  const points = round2(parsed.data.points);
  if (points > pool.balance + 1e-9) {
    return c.json({ error: `Cannot redeem more than the current balance (${pool.balance} ${pool.unit_label})` }, 400);
  }

  const nextBalance = Math.max(0, round2(pool.balance - points));
  const entryDate = parsed.data.date || localISODate();
  const note = parsed.data.note || '';
  const feeSgd = parsed.data.fee_sgd != null ? round2(parsed.data.fee_sgd) : null;
  const now = new Date().toISOString();
  const equivMiles = -toEquivalentMiles(points, pool.ratio_points, pool.ratio_miles);

  db.transaction(() => {
    db.query('UPDATE miles_pools SET balance = ?, updated_at = ? WHERE id = ?').run(nextBalance, now, id);
    db.query(
      `INSERT INTO miles_entries (
         id, pool_id, kind, delta_points, balance_after, equivalent_miles,
         entry_date, note, fee_sgd, transfer_group_id, counterparty_pool_name, created_at
       ) VALUES (?, ?, 'redeem', ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`,
    ).run(crypto.randomUUID(), id, -points, nextBalance, equivMiles, entryDate, note, feeSgd, now);
  })();

  return c.json({ ok: true, ...readMilesState() });
});

milesRoutes.post('/transfer', requireSession, async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = transferSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || 'Invalid transfer' }, 400);
  }

  const { fromPoolId, toPoolId, date, note } = parsed.data;
  const fromPool = db.query<MilesPoolRecord, [string]>('SELECT * FROM miles_pools WHERE id = ?').get(fromPoolId);
  const toPool = db.query<MilesPoolRecord, [string]>('SELECT * FROM miles_pools WHERE id = ?').get(toPoolId);
  if (!fromPool || !toPool) return c.json({ error: 'One of those pools no longer exists' }, 404);

  const points = round2(parsed.data.points);
  if (points > fromPool.balance + 1e-9) {
    return c.json({ error: `Not enough points in ${fromPool.name} (balance: ${fromPool.balance} ${fromPool.unit_label})` }, 400);
  }

  const computedMiles = toEquivalentMiles(points, fromPool.ratio_points, fromPool.ratio_miles);
  const milesReceived = parsed.data.milesReceived != null ? Math.round(parsed.data.milesReceived) : computedMiles;
  if (milesReceived <= 0) {
    return c.json({ error: 'Points amount converts to 0 miles — increase points or enter converted miles' }, 400);
  }

  const targetDelta =
    toPool.kind === 'airline' && toPool.ratio_points === 1 && toPool.ratio_miles === 1
      ? milesReceived
      : fromEquivalentMiles(milesReceived, toPool.ratio_points, toPool.ratio_miles);

  const nextFromBalance = Math.max(0, round2(fromPool.balance - points));
  const nextToBalance = round2(toPool.balance + targetDelta);
  const entryDate = date || localISODate();
  const feeSgd = parsed.data.fee_sgd != null ? round2(parsed.data.fee_sgd) : null;
  const transferGroupId = crypto.randomUUID();
  const now = new Date().toISOString();

  db.transaction(() => {
    db.query('UPDATE miles_pools SET balance = ?, updated_at = ? WHERE id = ?').run(nextFromBalance, now, fromPool.id);
    db.query('UPDATE miles_pools SET balance = ?, updated_at = ? WHERE id = ?').run(nextToBalance, now, toPool.id);

    db.query(
      `INSERT INTO miles_entries (
         id, pool_id, kind, delta_points, balance_after, equivalent_miles,
         entry_date, note, fee_sgd, transfer_group_id, counterparty_pool_name, created_at
       ) VALUES (?, ?, 'transfer_out', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      crypto.randomUUID(),
      fromPool.id,
      -points,
      nextFromBalance,
      -milesReceived,
      entryDate,
      note || '',
      feeSgd,
      transferGroupId,
      toPool.name,
      now,
    );

    db.query(
      `INSERT INTO miles_entries (
         id, pool_id, kind, delta_points, balance_after, equivalent_miles,
         entry_date, note, fee_sgd, transfer_group_id, counterparty_pool_name, created_at
       ) VALUES (?, ?, 'transfer_in', ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
    ).run(
      crypto.randomUUID(),
      toPool.id,
      targetDelta,
      nextToBalance,
      milesReceived,
      entryDate,
      note || '',
      transferGroupId,
      fromPool.name,
      now,
    );
  })();

  return c.json({ ok: true, milesReceived, ...readMilesState() });
});

milesRoutes.delete('/entries/:id', requireSession, (c) => {
  const id = c.req.param('id');
  const entry = db.query<MilesEntryRecord, [string]>('SELECT * FROM miles_entries WHERE id = ?').get(id);
  if (!entry) return c.json({ error: 'Entry not found' }, 404);

  const now = new Date().toISOString();
  db.transaction(() => {
    const group = entry.transfer_group_id
      ? db.query<MilesEntryRecord, [string]>('SELECT * FROM miles_entries WHERE transfer_group_id = ?').all(entry.transfer_group_id)
      : [entry];

    for (const item of group) {
      db.query('DELETE FROM miles_entries WHERE id = ?').run(item.id);
      const pool = db.query<MilesPoolRecord, [string]>('SELECT * FROM miles_pools WHERE id = ?').get(item.pool_id);
      if (pool) {
        const reversed = Math.max(0, round2(pool.balance - item.delta_points));
        db.query('UPDATE miles_pools SET balance = ?, updated_at = ? WHERE id = ?').run(reversed, now, pool.id);
      }
    }
  })();

  return c.json({ ok: true, ...readMilesState() });
});
