import type { PortfolioResponse } from '../../shared/types';

/**
 * Live value (base currency, major units) of the holdings and counted RSU grants that sync into each Actual account.
 * Home and Accounts both show this in place of the account's Actual balance, so they always agree.
 */
export function linkedValuesByAccount(portfolio: PortfolioResponse): Map<string, number> {
  const linked = new Map<string, number>();
  for (const h of portfolio.holdings) {
    if (h.actual_account_id && h.marketValueBase !== null) {
      linked.set(h.actual_account_id, (linked.get(h.actual_account_id) || 0) + h.marketValueBase);
    }
  }
  for (const g of portfolio.rsuGrants) {
    if (g.include_in_total && g.actual_account_id && g.heldValueBase !== null) {
      linked.set(g.actual_account_id, (linked.get(g.actual_account_id) || 0) + g.heldValueBase);
    }
  }
  return linked;
}
