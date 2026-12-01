import type { AccountLink, ActualAccount } from '@shared/types';

export type ManagedAccount = ActualAccount & {
  linkedHoldings: number;
  /** Live market value in base currency (major units), when Invest holdings/RSUs sync into this account. */
  linkedPortfolioValue?: number;
  autoImport: boolean;
  links: AccountLink[];
};

export interface AccountGroup {
  id: string;
  name: string;
}

/** Primary balance shown on Accounts: Actual's working balance in cents. */
export function accountActualCents(a: Pick<ManagedAccount, 'workingBalance'>): number {
  return a.workingBalance ?? 0;
}

/** Live Invest value in cents when holdings/RSUs sync into this account, else null. */
export function accountInvestCents(a: Pick<ManagedAccount, 'linkedPortfolioValue'>): number | null {
  if (a.linkedPortfolioValue === undefined) return null;
  return Math.round(a.linkedPortfolioValue * 100);
}

export interface AccountsOverviewStats {
  actualTotalCents: number;
  liveNetWorthCents: number;
  assetsCents: number;
  debtCents: number;
  onBudgetCents: number;
  onBudgetCount: number;
  offBudgetCents: number;
  offBudgetCount: number;
}

/** Summarizes open accounts using Actual balances so group totals and rows add up, plus live Net worth with Invest. */
export function summarizeOpenAccounts(openAccounts: ManagedAccount[]): AccountsOverviewStats {
  let actualTotalCents = 0;
  let liveNetWorthCents = 0;
  let assetsCents = 0;
  let debtCents = 0;
  let onBudgetCents = 0;
  let onBudgetCount = 0;
  let offBudgetCents = 0;
  let offBudgetCount = 0;

  for (const a of openAccounts) {
    const actualCents = accountActualCents(a);
    const investCents = accountInvestCents(a);
    actualTotalCents += actualCents;
    liveNetWorthCents += a.offbudget && investCents !== null ? investCents : actualCents;
    if (actualCents >= 0) assetsCents += actualCents;
    else debtCents += actualCents;
    if (a.offbudget) {
      offBudgetCents += actualCents;
      offBudgetCount += 1;
    } else {
      onBudgetCents += actualCents;
      onBudgetCount += 1;
    }
  }

  return {
    actualTotalCents,
    liveNetWorthCents,
    assetsCents,
    debtCents,
    onBudgetCents,
    onBudgetCount,
    offBudgetCents,
    offBudgetCount,
  };
}

/** Formats linked card/account label cleanly without accidental whitespace between bullet pairs. */
export function cleanLinkLabel(label: string): string {
  return label.replace(/•\s+•/g, '••');
}
