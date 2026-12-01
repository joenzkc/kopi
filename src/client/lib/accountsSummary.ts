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

/** Display balance in cents: uses live portfolio value when linked (matching Home), else Actual's working balance. */
export function accountDisplayCents(a: Pick<ManagedAccount, 'workingBalance' | 'linkedPortfolioValue'>): number {
  if (a.linkedPortfolioValue !== undefined) return Math.round(a.linkedPortfolioValue * 100);
  return a.workingBalance ?? 0;
}

export interface AccountsOverviewStats {
  netWorthCents: number;
  assetsCents: number;
  debtCents: number;
  budgetCents: number;
  budgetCount: number;
  trackingCents: number;
  trackingCount: number;
}

/** Summarizes open accounts using the exact same display value as each row and Home's net worth. */
export function summarizeOpenAccounts(openAccounts: ManagedAccount[]): AccountsOverviewStats {
  let netWorthCents = 0;
  let assetsCents = 0;
  let debtCents = 0;
  let budgetCents = 0;
  let budgetCount = 0;
  let trackingCents = 0;
  let trackingCount = 0;

  for (const a of openAccounts) {
    const cents = accountDisplayCents(a);
    netWorthCents += cents;
    if (cents >= 0) assetsCents += cents;
    else debtCents += cents;
    if (a.offbudget) {
      trackingCents += cents;
      trackingCount += 1;
    } else {
      budgetCents += cents;
      budgetCount += 1;
    }
  }

  return {
    netWorthCents,
    assetsCents,
    debtCents,
    budgetCents,
    budgetCount,
    trackingCents,
    trackingCount,
  };
}

/** Formats linked card/account label cleanly without accidental whitespace between bullet pairs. */
export function cleanLinkLabel(label: string): string {
  return label.replace(/•\s+•/g, '••');
}
