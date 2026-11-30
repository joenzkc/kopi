import type { AssetType } from './types';

export const instrumentFamily = (type: AssetType) => type === 'stock' || type === 'etf' ? 'equity' : type;

export function sameInstrument(a: { asset_type: AssetType; provider_id: string }, b: { asset_type: AssetType; provider_id: string }) {
  return instrumentFamily(a.asset_type) === instrumentFamily(b.asset_type) && a.provider_id.trim().toLowerCase() === b.provider_id.trim().toLowerCase();
}

/** Keep full precision for fractional units; formatting rounds only the displayed result. */
export function combinePurchase(previousQuantity: number, previousAverageCost: number, quantity: number, price: number, fees: number) {
  if (![previousQuantity, previousAverageCost, quantity, price, fees].every(Number.isFinite) || previousQuantity < 0 || previousAverageCost < 0 || quantity <= 0 || price < 0 || fees < 0) throw new Error('Enter valid quantities and costs.');
  const totalQuantity = previousQuantity + quantity;
  const totalCost = previousQuantity * previousAverageCost + quantity * price + fees;
  const averageCost = totalCost / totalQuantity;
  if (![totalQuantity, totalCost, averageCost].every(Number.isFinite)) throw new Error('The quantity or cost is too large.');
  return { quantity: totalQuantity, averageCost, purchaseCost: quantity * price + fees };
}
