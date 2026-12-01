import { expect, test } from 'bun:test';
import { accountActualCents, accountInvestCents, cleanLinkLabel, summarizeOpenAccounts, type ManagedAccount } from './accountsSummary';

const base = (overrides: Partial<ManagedAccount>): ManagedAccount => ({
  id: 'a1',
  name: 'Account',
  offbudget: false,
  closed: false,
  workingBalance: 0,
  linkedHoldings: 0,
  autoImport: false,
  links: [],
  ...overrides,
});

test('accountActualCents uses Actual workingBalance while accountInvestCents returns live Invest cents', () => {
  expect(accountActualCents(base({ workingBalance: 485025 }))).toBe(485025);
  expect(accountActualCents(base({ workingBalance: 120000, linkedPortfolioValue: 6280.12 }))).toBe(120000);
  expect(accountInvestCents(base({ workingBalance: 485025 }))).toBeNull();
  expect(accountInvestCents(base({ workingBalance: 120000, linkedPortfolioValue: 6280.12 }))).toBe(628012);
});

test('summarizeOpenAccounts computes Actual totals matching rows plus liveNetWorthCents with Invest', () => {
  const stats = summarizeOpenAccounts([
    base({ id: 'bank', workingBalance: 500000 }),
    base({ id: 'card', workingBalance: -80000 }),
    base({ id: 'broker', offbudget: true, workingBalance: 0, linkedPortfolioValue: 6280 }),
    base({ id: 'cpf', offbudget: true, workingBalance: 1000000 }),
  ]);
  expect(stats).toEqual({
    actualTotalCents: 1420000,
    liveNetWorthCents: 2048000,
    assetsCents: 1500000,
    debtCents: -80000,
    onBudgetCents: 420000,
    onBudgetCount: 2,
    offBudgetCents: 1000000,
    offBudgetCount: 2,
  });
});

test('cleanLinkLabel collapses stray space between bullets', () => {
  expect(cleanLinkLabel('DBS account • •2210')).toBe('DBS account ••2210');
  expect(cleanLinkLabel('UOB card ••4821')).toBe('UOB card ••4821');
});
