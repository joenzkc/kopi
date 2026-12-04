import crypto from 'node:crypto';
import { db } from '../db';
import type { HoldingRecord, RsuGrantRecord, RsuTrancheRecord, RsuTransferInput, RsuTransferResult } from '../../shared/types';
import { combinePurchase, sameInstrument } from '../../shared/portfolio';
import { computeEffectiveTrancheStatus } from '../../shared/rsu';

export class RsuTransferError extends Error {
  constructor(
    message: string,
    public status: 400 | 404 | 409,
  ) {
    super(message);
  }
}

interface GrantRow extends Omit<RsuGrantRecord, 'include_in_total'> {
  include_in_total: number;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Atomically transfers one or more vested RSU tranches into a brokerage stock holding:
 * marks the target tranches as 'transferred' (so they are no longer counted under RSUs)
 * and merges into a matching stock holding or creates a new one in `holdings`.
 */
export function transferVestedRsus(grantId: string, input: RsuTransferInput, today = todayIso()): RsuTransferResult {
  return db.transaction(() => {
    const grant = db.query<GrantRow, [string]>('SELECT * FROM rsu_grants WHERE id = ?').get(grantId);
    if (!grant) throw new RsuTransferError('RSU grant not found.', 404);

    const allTranches = db
      .query<RsuTrancheRecord, [string]>('SELECT * FROM rsu_tranches WHERE grant_id = ? ORDER BY vest_date ASC, id ASC')
      .all(grantId);

    const targets = input.tranche_ids
      ? input.tranche_ids.map((id) => {
          const t = allTranches.find((row) => row.id === id);
          if (!t) throw new RsuTransferError('Vesting tranche not found.', 404);
          return t;
        })
      : allTranches.filter((t) => computeEffectiveTrancheStatus(t.status, t.vest_date, today) === 'vested');

    if (targets.length === 0) {
      throw new RsuTransferError('There are no vested shares available to transfer.', 409);
    }

    const singleOverrideWithheld = targets.length === 1 && input.withheld_units !== undefined;
    let totalNetUnits = 0;
    const perTrancheUpdate: Array<{ id: string; withheld: number; vestPrice: number | null }> = [];

    for (const t of targets) {
      const eff = computeEffectiveTrancheStatus(t.status, t.vest_date, today);
      if (eff === 'transferred') throw new RsuTransferError('This vest has already been transferred to a broker.', 409);
      if (eff === 'sold') throw new RsuTransferError('Sold vests cannot be transferred.', 409);
      if (eff === 'forfeited') throw new RsuTransferError('Forfeited vests cannot be transferred.', 409);
      if (eff !== 'vested') throw new RsuTransferError('Only vested shares can be transferred to a broker.', 400);

      let withheld: number;
      if (singleOverrideWithheld) {
        if (input.withheld_units! > t.units) {
          throw new RsuTransferError('Withheld shares cannot exceed vested shares.', 400);
        }
        withheld = input.withheld_units!;
      } else if (t.withheld_units > 0 || t.status === 'vested') {
        withheld = t.withheld_units;
      } else {
        withheld = Number(((t.units * grant.tax_withhold_pct) / 100).toFixed(6));
      }

      const net = Math.max(0, t.units - withheld);
      totalNetUnits += net;
      const vestPrice = t.vested_price !== null ? t.vested_price : input.cost_per_share > 0 ? input.cost_per_share : null;
      perTrancheUpdate.push({ id: t.id, withheld, vestPrice });
    }

    if (totalNetUnits <= 0) {
      throw new RsuTransferError('Net shares to transfer must be greater than 0.', 400);
    }

    const accountId = input.actual_account_id ? input.actual_account_id.trim() || null : null;
    const currency = grant.currency.toUpperCase();
    const symbol = grant.symbol.toUpperCase();
    const providerId = grant.provider_id.toUpperCase();
    const targetShape = { asset_type: 'stock' as const, provider_id: providerId };

    const holdings = db.query<HoldingRecord, []>('SELECT * FROM holdings').all();
    let existing: HoldingRecord | undefined;

    if (input.holding_id) {
      existing = holdings.find((h) => h.id === input.holding_id);
      if (!existing) throw new RsuTransferError('Target stock holding no longer exists. Refresh and try again.', 404);
      if (!sameInstrument(existing, targetShape) || existing.currency.toUpperCase() !== currency) {
        throw new RsuTransferError('Selected holding does not match this stock ticker and currency.', 409);
      }
    } else {
      existing = holdings.find(
        (h) =>
          h.asset_type === 'stock' &&
          sameInstrument(h, targetShape) &&
          (h.actual_account_id || null) === accountId &&
          h.currency.toUpperCase() === currency,
      );
    }

    const now = new Date().toISOString();
    const costBasis = input.cost_per_share;
    let holdingId: string;
    let finalQuantity: number;
    let finalAvgCost: number;
    const addedToExisting = Boolean(existing);

    if (existing) {
      const combined = combinePurchase(existing.quantity, existing.avg_cost, totalNetUnits, costBasis, 0);
      holdingId = existing.id;
      finalQuantity = combined.quantity;
      finalAvgCost = combined.averageCost;
      db.query('UPDATE holdings SET quantity = ?, avg_cost = ?, updated_at = ? WHERE id = ?').run(
        finalQuantity,
        finalAvgCost,
        now,
        holdingId,
      );
    } else {
      holdingId = crypto.randomUUID();
      finalQuantity = totalNetUnits;
      finalAvgCost = costBasis;
      const defaultNote = grant.grant_name ? `Transferred from ${grant.grant_name}` : 'Transferred from RSU grant';
      db.query(
        `INSERT INTO holdings (id, symbol, name, asset_type, provider_id, quantity, avg_cost, currency, actual_account_id, notes, updated_at)
         VALUES (?, ?, ?, 'stock', ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        holdingId,
        symbol,
        grant.name,
        providerId,
        finalQuantity,
        finalAvgCost,
        currency,
        accountId,
        input.notes?.trim() || defaultNote,
        now,
      );
    }

    const updateTranche = db.query(
      'UPDATE rsu_tranches SET status = ?, withheld_units = ?, vested_price = ? WHERE id = ? AND grant_id = ?',
    );
    for (const u of perTrancheUpdate) {
      updateTranche.run('transferred', u.withheld, u.vestPrice, u.id, grantId);
    }
    db.query('UPDATE rsu_grants SET updated_at = ? WHERE id = ?').run(now, grantId);

    return {
      holdingId,
      symbol,
      transferredUnits: totalNetUnits,
      transferredCount: targets.length,
      quantity: finalQuantity,
      averageCost: finalAvgCost,
      currency,
      addedToExisting,
    };
  }).immediate();
}
