import crypto from 'node:crypto';
import { db } from '../db';
import type { HoldingPurchaseInput, HoldingPurchaseResult, HoldingRecord } from '../../shared/types';
import { combinePurchase, sameInstrument } from '../../shared/portfolio';

export class PurchaseError extends Error {
  constructor(message: string, public status: 400 | 404 | 409) { super(message); }
}

export function recordPurchase(input: HoldingPurchaseInput): HoldingPurchaseResult {
  const d = {
    ...input,
    currency: input.currency.toUpperCase(),
    symbol: input.symbol.toUpperCase(),
    provider_id: input.asset_type === 'crypto' ? input.provider_id.toLowerCase() : input.provider_id.toUpperCase(),
  };
  if (d.provider_id.toLowerCase().startsWith('cash:')) throw new PurchaseError('Choose a stock, ETF or crypto asset.', 400);
  const { request_id: _requestId, ...payload } = d;
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  return db.transaction(() => {
    const receipt = db.query<{ fingerprint: string; result_json: string }, [string]>('SELECT fingerprint, result_json FROM portfolio_purchase_receipts WHERE id = ?').get(d.request_id);
    if (receipt) {
      if (receipt.fingerprint !== fingerprint) throw new PurchaseError('This purchase was already recorded with different details. Start a new purchase.', 409);
      return JSON.parse(receipt.result_json) as HoldingPurchaseResult;
    }
    const rows = db.query<HoldingRecord, []>('SELECT * FROM holdings').all();
    const matching = rows.filter((h) => sameInstrument(h, d) && (h.actual_account_id || null) === d.actual_account_id);
    const current = d.holding_id ? rows.find((h) => h.id === d.holding_id) : undefined;
    if (d.holding_id && !current) throw new PurchaseError('This holding no longer exists. Refresh and try again.', 404);
    if (current && (!sameInstrument(current, d) || (current.actual_account_id || null) !== d.actual_account_id || current.currency.toUpperCase() !== d.currency)) throw new PurchaseError('The holding details changed. Refresh and review the purchase.', 409);
    if (!current && matching.length) throw new PurchaseError('This asset already has a holding in this account. Refresh to review its new average cost.', 409);
    if (current && (current.quantity !== d.previous_quantity || current.avg_cost !== d.previous_average_cost)) throw new PurchaseError('Your holding changed. Refresh and review the new average cost before saving.', 409);
    if (current && current.quantity > 0 && current.avg_cost === 0 && d.opening_average_cost === undefined) throw new PurchaseError('Enter the current average cost before adding this purchase.', 400);
    const openingCost = current ? current.avg_cost > 0 ? current.avg_cost : d.opening_average_cost ?? 0 : 0;
    let combined: ReturnType<typeof combinePurchase>;
    try { combined = combinePurchase(current?.quantity ?? 0, openingCost, d.quantity, d.price, d.fees); }
    catch (error) { throw new PurchaseError(error instanceof Error ? error.message : 'Invalid purchase.', 400); }
    const now = new Date().toISOString();
    const id = current?.id ?? crypto.randomUUID();
    if (current) db.query('UPDATE holdings SET quantity = ?, avg_cost = ?, updated_at = ? WHERE id = ?').run(combined.quantity, combined.averageCost, now, id);
    else db.query('INSERT INTO holdings (id, symbol, name, asset_type, provider_id, quantity, avg_cost, currency, actual_account_id, notes, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)').run(id, d.symbol, d.name, d.asset_type, d.provider_id, combined.quantity, combined.averageCost, d.currency, d.actual_account_id, now);
    const result: HoldingPurchaseResult = { holdingId: id, quantity: combined.quantity, averageCost: combined.averageCost, currency: d.currency, addedToExisting: Boolean(current) };
    db.query('INSERT INTO portfolio_purchase_receipts (id, fingerprint, result_json, created_at) VALUES (?, ?, ?, ?)').run(d.request_id, fingerprint, JSON.stringify(result), now);
    return result;
  }).immediate();
}
