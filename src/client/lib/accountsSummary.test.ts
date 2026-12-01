import { expect, test } from 'bun:test';
import { accountDisplayCents, cleanLinkLabel, summarizeOpenAccounts, type ManagedAccount } from './accountsSummary';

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

test('accountDisplayCents prefers linkedPortfolioValue when present', () => {
  expect(accountDisplayCents(base({ workingBalance: 485025 }))).toBe(485025);
  expect(accountDisplayCents(base({ workingBalance: 0, linkedPortfolioValue: 6280.12 }))).toBe(628012);
});

test('summarizeOpenAccounts computes net worth, assets, debt, and budget/tracking totals', () => {
  const stats = summarizeOpenAccounts([
    base({ id: 'bank', workingBalance: 500000 }),
    base({ id: 'card', workingBalance: -80000 }),
    base({ id: 'broker', offbudget: true, workingBalance: 0, linkedPortfolioValue: 6280 }),
    base({ id: 'cpf', offbudget: true, workingBalance: 1000000 }),
  ]);
  expect(stats).toEqual({
    netWorthCents: 2048000,
    assetsCents: 2128000,
    debtCents: -80000,
    budgetCents: 420000,
    budgetCount: 2,
    trackingCents: 1628000,
    trackingCount: 2,
  });
});

test('cleanLinkLabel collapses stray space between bullets', () => {
  expect(cleanLinkLabel('DBS account • •2210')).toBe('DBS account ••2210');
  expect(cleanLinkLabel('UOB card ••4821')).toBe('UOB card ••4821');
});
