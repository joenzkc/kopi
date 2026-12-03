/** In-memory API for the real App entrypoint. Installed only by vite --mode mock. */
import type { Plugin } from 'vite';
import type { EnrichedHolding, PortfolioResponse, OverviewResponse, BudgetMonthResponse } from '../src/shared/types';
import { DEFAULT_APPEARANCE } from '../src/shared/types';
import { combinePurchase, sameInstrument } from '../src/shared/portfolio';
const accounts = [
  { id: 'sample-bank', name: 'DBS Multiplier', offbudget: false, closed: false, account_group_id: 'sample-banks', workingBalance: 485025, clearedBalance: 485025, unclearedBalance: 0 },
  { id: 'sample-ocbc', name: 'OCBC 360', offbudget: false, closed: false, account_group_id: 'sample-banks', workingBalance: 1210050, clearedBalance: 1210050, unclearedBalance: 0 },
  { id: 'sample-uob-one', name: 'UOB One Card', offbudget: false, closed: false, account_group_id: 'sample-cards', workingBalance: -84312, clearedBalance: -84312, unclearedBalance: 0 },
  { id: 'sample-citi', name: 'Citi Rewards', offbudget: false, closed: false, account_group_id: 'sample-cards', workingBalance: -21890, clearedBalance: -21890, unclearedBalance: 0 },
  { id: 'sample-youtrip', name: 'YouTrip', offbudget: false, closed: false, account_group_id: null, workingBalance: 12040, clearedBalance: 12040, unclearedBalance: 0 },
  { id: 'sample-broker', name: 'Sample brokerage', offbudget: true, closed: false, account_group_id: 'sample-investments', workingBalance: 0, clearedBalance: 0, unclearedBalance: 0 },
  { id: 'sample-cpf', name: 'CPF Ordinary Account', offbudget: true, closed: false, account_group_id: 'sample-investments', workingBalance: 4823100, clearedBalance: 4823100, unclearedBalance: 0 },
  { id: 'sample-old-posb', name: 'POSB Savings (old)', offbudget: false, closed: true, account_group_id: null, workingBalance: 0, clearedBalance: 0, unclearedBalance: 0 },
];
const accountGroups = [
  { id: 'sample-banks', name: 'Banks' },
  { id: 'sample-cards', name: 'Credit cards' },
  { id: 'sample-investments', name: 'Investments' },
];
const accountLinks: Record<string, Array<{ fingerprint: string; kind: 'card' | 'account' | 'wallet' | 'alert'; label: string; accountId: string; source: 'learned' | 'manual'; conflicts: number; updatedAt: string }>> = {
  'sample-uob-one': [{ fingerprint: 'uob-card-4821', kind: 'card', label: 'UOB card ••4821', accountId: 'sample-uob-one', source: 'learned', conflicts: 0, updatedAt: '2026-11-20T00:00:00Z' }],
  'sample-citi': [{ fingerprint: 'citi-card-0093', kind: 'card', label: 'Citi card ••0093', accountId: 'sample-citi', source: 'manual', conflicts: 0, updatedAt: '2026-11-20T00:00:00Z' }],
  'sample-bank': [
    { fingerprint: 'dbs-acct-2210', kind: 'account', label: 'DBS account ••2210', accountId: 'sample-bank', source: 'learned', conflicts: 0, updatedAt: '2026-11-20T00:00:00Z' },
    { fingerprint: 'dbs-paylah', kind: 'wallet', label: 'DBS PayLah!', accountId: 'sample-bank', source: 'learned', conflicts: 0, updatedAt: '2026-11-20T00:00:00Z' },
  ],
};
const makeHolding = (id: string, symbol: string, name: string, type: 'stock' | 'etf' | 'crypto', quantity: number, price: number): EnrichedHolding => ({
  id, symbol, name, asset_type: type, provider_id: type === 'crypto' ? 'tether' : symbol, quantity, avg_cost: type === 'etf' ? 100 : 0,
  currency: 'USD', actual_account_id: 'sample-broker', notes: '', updated_at: new Date().toISOString(), price, priceCurrency: 'USD',
  change24hPct: type === 'crypto' ? -0.01 : 0.65, fxRateToBase: 1.29, marketValueNative: quantity * price, marketValueBase: quantity * price * 1.29,
  costBasisBase: type === 'etf' ? quantity * 100 * 1.29 : 0, unrealizedPnlBase: type === 'etf' ? quantity * (price - 100) * 1.29 : null,
  unrealizedPnlPct: type === 'etf' ? price - 100 : null, dayChangeBase: type === 'etf' ? 12.35 : -0.02, fetchedAt: new Date().toISOString(), stale: false,
});
let holdings = [
  { ...makeHolding('sample-stock', 'AAPL', 'Apple', 'stock', 10, 200), avg_cost: 150 },
  makeHolding('sample-etf', 'VWRA.L', 'Vanguard FTSE All-World ETF', 'etf', 20, 135),
  makeHolding('sample-usdt', 'USDT', 'Tether', 'crypto', 168.31, 0.99923),
];
const searches = [
  { symbol: 'VWRA.L', name: 'Vanguard FTSE All-World ETF', asset_type: 'etf', provider_id: 'VWRA.L', currency: 'USD', exchange: 'LSE' },
  { symbol: 'AAPL', name: 'Apple', asset_type: 'stock', provider_id: 'AAPL', currency: 'USD', exchange: 'NASDAQ' },
  { symbol: 'USDT', name: 'Tether', asset_type: 'crypto', provider_id: 'tether', currency: 'USD' },
  { symbol: 'BTC', name: 'Bitcoin', asset_type: 'crypto', provider_id: 'bitcoin', currency: 'USD' },
];
const requests: unknown[] = [];
const receipts = new Map<string, unknown>();

function portfolio() {
  holdings = holdings.map((h) => {
    const price = h.asset_type === 'cash' ? 1 : h.price || 135;
    const fxRateToBase = h.currency === 'SGD' ? 1 : 1.29;
    const nativeValue = h.quantity * price;
    const cost = h.quantity * h.avg_cost * fxRateToBase;
    return { ...h, priceCurrency: h.currency, fxRateToBase, marketValueNative: nativeValue, marketValueBase: nativeValue * fxRateToBase, costBasisBase: cost, unrealizedPnlBase: h.avg_cost > 0 ? nativeValue * fxRateToBase - cost : null, unrealizedPnlPct: cost > 0 ? (nativeValue * fxRateToBase - cost) / cost * 100 : null, dayChangeBase: h.change24hPct === null ? null : nativeValue * fxRateToBase * h.change24hPct / 100 };
  });
  const byType = { stock: 0, etf: 0, crypto: 0, rsu: 0, cash: 0 };
  for (const h of holdings) byType[h.asset_type] += h.marketValueBase || 0;
  const costBasisBase = holdings.reduce((sum, h) => sum + h.costBasisBase, 0);
  const unrealizedPnlBase = holdings.reduce((sum, h) => sum + (h.unrealizedPnlBase || 0), 0);
  const marketValueBase = Object.values(byType).reduce((a, b) => a + b, 0);
  const dayChangeBase = holdings.reduce((sum, h) => sum + (h.dayChangeBase || 0), 0);
  return {
    baseCurrency: 'SGD', holdings, rsuGrants: [],
    rsuSummary: { grantCount: 0, heldValueBase: 0, includedHeldValueBase: 0, unvestedGrossValueBase: 0, unvestedNetValueBase: 0, next12mGrossValueBase: 0, next12mNetValueBase: 0, nextVest: null, upcomingTranches: [], byYear: [] },
    totals: { marketValueBase, costBasisBase, unrealizedPnlBase, unrealizedPnlPct: costBasisBase > 0 ? unrealizedPnlBase / costBasisBase * 100 : 0, dayChangeBase, dayChangePct: marketValueBase > dayChangeBase ? dayChangeBase / (marketValueBase - dayChangeBase) * 100 : 0, byType },
    fxRates: { USD: 1.29, SGD: 1 }, refreshedAt: new Date().toISOString(),
  } as PortfolioResponse;
}
async function dispatch(input: string, init: RequestInit = {}): Promise<Response> {
  const url = new URL(input, 'http://kopi.mock');
  if (url.pathname === '/api/portfolio/search') {
    const q = (url.searchParams.get('q') || '').toLowerCase();
    return Response.json({ results: searches.filter((h) => h.asset_type === url.searchParams.get('type') && `${h.name} ${h.symbol}`.toLowerCase().includes(q)) });
  }
  if (url.pathname === '/api/portfolio') return Response.json(portfolio());
  if (/^\/api\/portfolio\/holdings\/[^/]+\/history$/.test(url.pathname)) {
    if (url.searchParams.has('chart-error')) return Response.json({ error: 'Sample chart unavailable. Your holdings are still shown below.' }, { status: 502 });
    const range = url.searchParams.get('range') || '1M';
    const days = ({ '1D': 1, '1W': 7, '1M': 30, '1Y': 365 } as Record<string, number>)[range] || 30;
    const h = holdings.find((holding) => holding.id === url.pathname.split('/')[4]) || holdings[0];
    const finish = Date.now();
    const endPrice = h.price || 135;
    const points = Array.from({ length: 80 }, (_, index) => ({ time: finish - days * 86400000 * (79 - index) / 79, price: endPrice * (1 - (79 - index) * 0.0006 + Math.sin(index * 0.73) * 0.006 + Math.sin(index * 0.2) * 0.01) }));
    return Response.json({ range, currency: h.currency, points, source: h.asset_type === 'crypto' ? 'CoinGecko' : 'Yahoo Finance', fetchedAt: new Date().toISOString(), stale: false });
  }
  if (url.pathname === '/api/portfolio/holdings/purchase') {
    const data = JSON.parse(String(init?.body));
    if (receipts.has(data.request_id)) return Response.json(receipts.get(data.request_id));
    const existing = holdings.find((h) => h.id === data.holding_id);
    if (existing && (existing.quantity !== data.previous_quantity || existing.avg_cost !== data.previous_average_cost)) return Response.json({ error: 'Your holding changed. Review the new average cost.' }, { status: 409 });
    if (existing && existing.avg_cost === 0 && data.opening_average_cost === undefined) return Response.json({ error: 'Enter the current average cost.' }, { status: 400 });
    if (!existing && holdings.some((h) => sameInstrument(h, data) && h.actual_account_id === data.actual_account_id)) return Response.json({ error: 'A holding already exists. Refresh and review it.' }, { status: 409 });
    const combined = combinePurchase(existing?.quantity || 0, existing?.avg_cost || data.opening_average_cost || 0, data.quantity, data.price, data.fees);
    const holdingId = existing?.id || `sample-purchase-${requests.length + 1}`;
    requests.push({ method: 'POST', ...data });
    if (existing) holdings = holdings.map((h) => h.id === holdingId ? { ...h, quantity: combined.quantity, avg_cost: combined.averageCost } : h);
    else holdings.push({ ...makeHolding(holdingId, data.symbol, data.name, data.asset_type, combined.quantity, data.price), ...data, id: holdingId, quantity: combined.quantity, avg_cost: combined.averageCost });
    const result = { holdingId, quantity: combined.quantity, averageCost: combined.averageCost, currency: data.currency, addedToExisting: Boolean(existing) };
    receipts.set(data.request_id, result);
    return Response.json(result);
  }
  if (url.pathname.startsWith('/api/portfolio/holdings')) {
    const data = init?.body ? JSON.parse(String(init.body)) : {};
    requests.push({ method: init?.method, ...data });
    const id = url.pathname.split('/')[4];
    if (init?.method === 'DELETE') holdings = holdings.filter((h) => h.id !== id);
    else {
      const previous = holdings.find((h) => h.id === id) || holdings[0];
      const next = { ...previous, ...data, id: id || `sample-added-${requests.length}` };
      if (id) holdings = holdings.map((h) => h.id === id ? next : h);
      else holdings = [...holdings, next];
    }
    return Response.json({ ok: true });
  }
  if (url.pathname === '/api/portfolio/sync-actual') return Response.json({ synced: [], message: 'Dev preview only. No account balances were changed.' });
  return shellResponse(url, init);
};
const budgets = [{ id: 'sample-budget', cloudFileId: 'sample-budget', groupId: 'sample-budget', name: 'Sample budget' }];
const categories = [
  { id: 'sample-food', name: 'Food', group_id: 'sample-living' },
  { id: 'sample-transport', name: 'Transport', group_id: 'sample-living' },
  { id: 'sample-utilities', name: 'Utilities', group_id: 'sample-living' },
  { id: 'sample-shopping', name: 'Shopping', group_id: 'sample-lifestyle' },
  { id: 'sample-travel', name: 'Travel', group_id: 'sample-lifestyle' },
];
const categoryGroups = [
  { id: 'sample-living', name: 'Essentials', categories: categories.slice(0, 3) },
  { id: 'sample-lifestyle', name: 'Lifestyle', categories: categories.slice(3) },
];
const payees = [
  { id: 'sample-kopi', name: 'Kopi', category: 'sample-food' },
  { id: 'sample-grab', name: 'Grab Transport', category: 'sample-transport' },
  { id: 'sample-sp', name: 'SP Group', category: 'sample-utilities' },
  { id: 'sample-employer', name: 'Acme Pte Ltd', category: null },
  { id: 'sample-spotify', name: 'Spotify', category: 'sample-shopping' },
];
let settings = {
  baseCurrency: 'SGD', budgetSyncId: 'sample-budget', appearance: DEFAULT_APPEARANCE,
  hiddenHomeAccounts: [] as string[], defaultEmailAccountId: '', webhookSecret: 'sample-only',
};
const sampleNow = new Date();
function shiftSampleDay(delta: number): string {
  const d = new Date(sampleNow.getFullYear(), sampleNow.getMonth(), sampleNow.getDate() + delta);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const sampleDate = shiftSampleDay(0);
const sampleMonth = sampleDate.slice(0, 7);
function shiftSampleMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
const sampleAvailableMonths = [-3, -2, -1, 0, 1].map((d) => shiftSampleMonth(sampleMonth, d));
const transactions = [
  {
    id: 'sample-lunch', account: 'sample-bank', accountName: 'DBS Multiplier',
    date: sampleDate, amount: -39919, payee: 'sample-kopi', payeeName: 'Kopi',
    category: 'sample-food', categoryName: 'Food', cleared: true, isTransfer: false, notes: 'Team lunch',
  },
  {
    id: 'sample-grab-1', account: 'sample-uob-one', accountName: 'UOB One Card',
    date: sampleDate, amount: -1850, payee: 'sample-grab', payeeName: 'Grab Transport',
    category: 'sample-transport', categoryName: 'Transport', cleared: false, isTransfer: false, notes: '',
  },
  {
    id: 'sample-salary', account: 'sample-ocbc', accountName: 'OCBC 360',
    date: shiftSampleDay(-1), amount: 520000, payee: 'sample-employer', payeeName: 'Acme Pte Ltd',
    category: null, categoryName: null, cleared: true, isTransfer: false, notes: 'Monthly salary',
  },
  {
    id: 'sample-sp-bill', account: 'sample-bank', accountName: 'DBS Multiplier',
    date: shiftSampleDay(-1), amount: -14620, payee: 'sample-sp', payeeName: 'SP Group',
    category: 'sample-utilities', categoryName: 'Utilities', cleared: true, isTransfer: false, notes: '',
  },
  {
    id: 'sample-card-pay', account: 'sample-bank', accountName: 'DBS Multiplier',
    date: shiftSampleDay(-3), amount: -50000, payee: null, payeeName: 'Transfer · UOB One Card',
    category: null, categoryName: null, cleared: true, isTransfer: true, transferAccountId: 'sample-uob-one', transfer_id: 'sample-card-pay-in', notes: '',
  },
  {
    id: 'sample-card-pay-in', account: 'sample-uob-one', accountName: 'UOB One Card',
    date: shiftSampleDay(-3), amount: 50000, payee: null, payeeName: 'Transfer · DBS Multiplier',
    category: null, categoryName: null, cleared: true, isTransfer: true, transferAccountId: 'sample-bank', transfer_id: 'sample-card-pay', notes: '',
  },
];

const sampleInboxEvents = [
  {
    id: 'sample-email-1',
    source: 'webhook',
    message_id: 'msg-sample-1',
    sender: 'ibanking.alert@dbs.com',
    subject: 'Card Transaction Alert',
    body_text: 'A transaction of SGD 14.80 was charged to your card at YA KUN KAYA TOAST.',
    received_at: new Date(Date.now() - 25 * 60 * 1000).toISOString(),
    status: 'pending_review' as const,
    parsed: {
      amount: -14.8,
      currency: 'SGD',
      amountBase: -14.8,
      payee: 'Ya Kun Kaya Toast',
      date: sampleDate,
      accountId: 'sample-uob-one',
      categoryId: 'sample-food',
      notes: '',
      confidence: 0.94,
      matchedRuleName: null,
      direction: 'expense' as const,
      accountRef: { fingerprint: 'uob-card-4821', kind: 'card' as const, label: 'UOB card ••4821' },
    },
    confidence: 0.94,
    actual_tx_id: null,
    error: null,
    created_at: new Date(Date.now() - 25 * 60 * 1000).toISOString(),
    processed_at: new Date(Date.now() - 24 * 60 * 1000).toISOString(),
  },
];

const sampleSchedules = [
  {
    id: 'sched-rent',
    name: 'Rent',
    next_date: shiftSampleDay(2),
    completed: false,
    posts_transaction: true,
    payee: null,
    payeeName: 'Landlord',
    account: 'sample-bank',
    accountName: 'DBS Multiplier',
    amount: -240000,
    amountCents: -240000,
    amountOp: 'is' as const,
    date: { frequency: 'monthly' as const, interval: 1, start: shiftSampleDay(2), endMode: 'never' as const },
    recurrenceLabel: 'Monthly',
    daysUntilNext: 2,
    status: 'due_soon' as const,
    monthlyEquivalentCents: -240000,
  },
  {
    id: 'sched-sp',
    name: 'SP Utilities',
    next_date: shiftSampleDay(6),
    completed: false,
    posts_transaction: false,
    payee: 'sample-sp',
    payeeName: 'SP Group',
    account: 'sample-bank',
    accountName: 'DBS Multiplier',
    amount: -14500,
    amountCents: -14500,
    amountOp: 'is' as const,
    date: { frequency: 'monthly' as const, interval: 1, start: shiftSampleDay(6), endMode: 'never' as const },
    recurrenceLabel: 'Monthly',
    daysUntilNext: 6,
    status: 'due_soon' as const,
    monthlyEquivalentCents: -14500,
  },
  {
    id: 'sched-spotify',
    name: 'Spotify Family',
    next_date: shiftSampleDay(14),
    completed: false,
    posts_transaction: true,
    payee: 'sample-spotify',
    payeeName: 'Spotify',
    account: 'sample-uob-one',
    accountName: 'UOB One Card',
    amount: -1798,
    amountCents: -1798,
    amountOp: 'is' as const,
    date: { frequency: 'monthly' as const, interval: 1, start: shiftSampleDay(14), endMode: 'never' as const },
    recurrenceLabel: 'Monthly',
    daysUntilNext: 14,
    status: 'upcoming' as const,
    monthlyEquivalentCents: -1798,
  },
  {
    id: 'sched-salary',
    name: 'Salary',
    next_date: shiftSampleDay(25),
    completed: false,
    posts_transaction: true,
    payee: 'sample-employer',
    payeeName: 'Acme Pte Ltd',
    account: 'sample-ocbc',
    accountName: 'OCBC 360',
    amount: 520000,
    amountCents: 520000,
    amountOp: 'is' as const,
    date: { frequency: 'monthly' as const, interval: 1, start: shiftSampleDay(25), endMode: 'never' as const, skipWeekend: true, weekendSolveMode: 'before' as const },
    recurrenceLabel: 'Monthly',
    daysUntilNext: 25,
    status: 'upcoming' as const,
    monthlyEquivalentCents: 520000,
  },
];

const budgetMonths = new Map<string, { toBudget: number; categories: Array<{ id: string; budgeted: number; spent: number; balance: number; carryover: boolean }> }>();
function sampleBudget(month: string): BudgetMonthResponse {
  if (!budgetMonths.has(month)) {
    if (month > sampleMonth) {
      // Fresh new month: nothing budgeted yet, one rollover balance, rest empty.
      budgetMonths.set(month, {
        toBudget: 120000,
        categories: [
          { id: 'sample-food', budgeted: 0, spent: 0, balance: 0, carryover: false },
          { id: 'sample-transport', budgeted: 0, spent: 0, balance: 0, carryover: false },
          { id: 'sample-utilities', budgeted: 0, spent: 0, balance: 0, carryover: false },
          { id: 'sample-shopping', budgeted: 0, spent: 0, balance: 22500, carryover: false },
          { id: 'sample-travel', budgeted: 0, spent: 0, balance: 0, carryover: false },
        ],
      });
    } else if (month < sampleMonth) {
      budgetMonths.set(month, {
        toBudget: 0,
        categories: [
          { id: 'sample-food', budgeted: 35000, spent: 34200, balance: 800, carryover: false },
          { id: 'sample-transport', budgeted: 12000, spent: 10850, balance: 1150, carryover: false },
          { id: 'sample-utilities', budgeted: 15000, spent: 14600, balance: 400, carryover: false },
          { id: 'sample-shopping', budgeted: 30000, spent: 21000, balance: 9000, carryover: false },
          { id: 'sample-travel', budgeted: 10000, spent: 0, balance: 10000, carryover: false },
        ],
      });
    } else {
      budgetMonths.set(month, {
        toBudget: 6970,
        categories: [
          { id: 'sample-food', budgeted: 20000, spent: 39919, balance: -15202, carryover: false },
          { id: 'sample-transport', budgeted: 12000, spent: 4230, balance: 7770, carryover: false },
          { id: 'sample-utilities', budgeted: 0, spent: 0, balance: 0, carryover: false },
          { id: 'sample-shopping', budgeted: 30000, spent: 7500, balance: 22500, carryover: false },
          { id: 'sample-travel', budgeted: 0, spent: 0, balance: 0, carryover: false },
        ],
      });
    }
  }
  const state = budgetMonths.get(month)!;
  const groups = categoryGroups.map((group) => {
    const rows = group.categories.map((category) => ({ ...state.categories.find((c) => c.id === category.id)!, name: category.name }));
    return { id: group.id, name: group.name, isIncome: false, received: 0, categories: rows,
      budgeted: rows.reduce((sum, c) => sum + c.budgeted, 0), spent: rows.reduce((sum, c) => sum + c.spent, 0), balance: rows.reduce((sum, c) => sum + c.balance, 0) };
  });
  return { month, months: sampleAvailableMonths, toBudget: state.toBudget, groups,
    totalBudgeted: groups.reduce((sum, g) => sum + g.budgeted, 0), totalSpent: groups.reduce((sum, g) => sum + g.spent, 0),
    totalBalance: groups.reduce((sum, g) => sum + g.balance, 0), totalIncome: month > sampleMonth ? 0 : 68970,
    overspentCount: state.categories.filter((c) => c.balance < 0).length };
}

function shellResponse(url: URL, init: RequestInit): Response {
  const route = url.pathname;
  const method = init.method || 'GET';
  if (route === '/api/health') return Response.json({ ok: true, mock: true });
  if (route === '/api/auth/status') return Response.json({
    needsSetup: false, authenticated: true, user: { id: 'sample-user', username: 'Sample' },
    hasPasskeys: false, webAuthnSupportedOrigin: false,
  });
  if (route === '/api/settings') {
    if (method === 'PATCH') settings = { ...settings, ...JSON.parse(String(init.body)) };
    return Response.json(settings);
  }
  const budgetRoute = /^\/api\/budget\/(\d{4}-\d{2})\/(move|batch|categories\/([^/]+))$/.exec(route);
  if (budgetRoute && (method === 'POST' || method === 'PATCH')) {
    const [, month, action, categoryId] = budgetRoute;
    sampleBudget(month);
    const state = budgetMonths.get(month)!;
    const body = JSON.parse(String(init.body));
    if (action === 'batch' && method === 'POST') {
      const updates: Array<{ categoryId: string; budgeted: number }> = Array.isArray(body.updates) ? body.updates : [];
      if (!updates.length) return Response.json({ error: 'No budget changes to save.' }, { status: 400 });
      let updatedCount = 0;
      for (const item of updates) {
        const category = state.categories.find((c) => c.id === item.categoryId);
        if (!category || !Number.isSafeInteger(item.budgeted)) return Response.json({ error: 'Invalid budget update.' }, { status: 400 });
        if (category.budgeted !== item.budgeted) {
          const delta = item.budgeted - category.budgeted;
          category.budgeted = item.budgeted;
          category.balance += delta;
          state.toBudget -= delta;
          updatedCount += 1;
        }
      }
      return Response.json({ ok: true, updatedCount });
    }
    if (action === 'move' && method === 'POST') {
      const from = state.categories.find((c) => c.id === body.fromCategoryId);
      const to = state.categories.find((c) => c.id === body.toCategoryId);
      if (!Number.isSafeInteger(body.amount) || body.amount <= 0 || body.fromCategoryId === body.toCategoryId
        || (body.fromCategoryId && !from) || (body.toCategoryId && !to)) return Response.json({ error: 'Check the transfer details.' }, { status: 400 });
      if (from) { from.budgeted -= body.amount; from.balance -= body.amount; } else state.toBudget -= body.amount;
      if (to) { to.budgeted += body.amount; to.balance += body.amount; } else state.toBudget += body.amount;
    } else {
      const category = state.categories.find((c) => c.id === categoryId);
      if (!category) return Response.json({ error: 'Category unavailable.' }, { status: 404 });
      if (body.budgeted !== undefined) {
        if (!Number.isSafeInteger(body.budgeted)) return Response.json({ error: 'Enter a valid amount.' }, { status: 400 });
        const delta = body.budgeted - category.budgeted;
        category.budgeted = body.budgeted; category.balance += delta; state.toBudget -= delta;
      }
      if (typeof body.carryover === 'boolean') category.carryover = body.carryover;
    }
    return Response.json({ ok: true });
  }
  if (/^\/api\/budget\/categories\/[^/]+$/.test(route) && method === 'PATCH') {
    const category = categories.find((c) => c.id === route.split('/')[4]);
    const name = JSON.parse(String(init.body)).name?.trim();
    if (!category || !name) return Response.json({ error: 'Enter a category name.' }, { status: 400 });
    category.name = name;
    return Response.json({ ok: true });
  }
  if (/^\/api\/accounts\/[^/]+$/.test(route) && method === 'PATCH') {
    const acc = accounts.find((a) => a.id === route.split('/')[3]);
    if (!acc) return Response.json({ error: 'Account not found' }, { status: 404 });
    const body = JSON.parse(String(init.body));
    if (typeof body.name === 'string' && body.name.trim()) acc.name = body.name.trim();
    if (typeof body.offbudget === 'boolean') acc.offbudget = body.offbudget;
    if (body.accountGroupId !== undefined) acc.account_group_id = body.accountGroupId;
    return Response.json({ ok: true });
  }
  if (/^\/api\/transactions\/[^/]+$/.test(route) && method === 'DELETE') {
    const id = decodeURIComponent(route.split('/')[3]);
    const target = transactions.find((t) => t.id === id);
    if (!target) return Response.json({ error: 'Transaction not found' }, { status: 404 });
    const removeIds = new Set([id, ...('transfer_id' in target && target.transfer_id ? [target.transfer_id] : [])]);
    for (let i = transactions.length - 1; i >= 0; i--) {
      if (removeIds.has(transactions[i].id)) transactions.splice(i, 1);
    }
    return Response.json({ ok: true });
  }
  // No unhandled API request can fall through to a real backend.
  if (method !== 'GET') return Response.json({ error: 'This action is unavailable with sample data.' }, { status: 400 });
  if (route === '/api/actual/meta') return Response.json({
    connected: true, budgets, activeBudgetSyncId: 'sample-budget', activeBudgetName: 'Sample budget',
    accounts, categories, categoryGroups, payees,
  });
  if (route === '/api/overview') {
    const p = portfolio();
    const investments = p.totals.marketValueBase;
    const actualCash = accounts.filter((a) => !a.offbudget && !a.closed).reduce((sum, a) => sum + a.workingBalance, 0) / 100;
    return Response.json({
      baseCurrency: 'SGD', actualConnected: true, budgetName: 'Sample budget', budgetSyncId: 'sample-budget',
      netWorth: { total: actualCash + investments, actualCash, actualOffBudgetUnlinked: 0, investments,
        dayChangeBase: p.totals.dayChangeBase, dayChangePct: p.totals.dayChangePct },
      accounts: accounts.filter((a) => !a.closed).map((a) => ({ ...a, ...(a.id === 'sample-broker' ? { linkedPortfolioValue: investments } : {}) })),
      accountGroups, upcomingSchedules: [], pendingInboxCount: 0, snapshots: [], refreshedAt: new Date().toISOString(),
    } satisfies OverviewResponse);
  }
  if (route === '/api/budget') {
    return Response.json(sampleBudget(url.searchParams.get('month') || sampleDate.slice(0, 7)));
  }
  if (route === '/api/budget/history') {
    const end = url.searchParams.get('month') || sampleMonth;
    const count = Math.min(12, Math.max(1, Number(url.searchParams.get('count')) || 6));
    const wanted = Array.from({ length: count }, (_, i) => shiftSampleMonth(end, i - (count - 1)));
    const months = wanted.filter((m) => sampleAvailableMonths.includes(m));
    const histCats: Record<string, Array<{ budgeted: number; spent: number; balance: number } | null>> = {};
    months.forEach((m, i) => {
      for (const g of sampleBudget(m).groups) {
        if (g.isIncome) continue;
        for (const cat of g.categories) {
          (histCats[cat.id] ??= Array.from({ length: months.length }, () => null))[i] = {
            budgeted: cat.budgeted,
            spent: cat.spent,
            balance: cat.balance,
          };
        }
      }
    });
    return Response.json({ months, categories: histCats });
  }
  if (/^\/api\/budget\/[^/]+\/categories\/[^/]+\/transactions$/.test(route)) {
    const [, , , month, , categoryId] = route.split('/');
    return Response.json({ transactions: transactions.filter((t) => t.category === categoryId && t.date.startsWith(month)) });
  }
  if (route === '/api/accounts') {
    const investments = portfolio().totals.marketValueBase;
    return Response.json({
      accounts: accounts.map((a) => ({
        ...a,
        autoImport: a.id === 'sample-uob-one',
        links: accountLinks[a.id] ?? [],
        linkedHoldings: holdings.filter((h) => h.actual_account_id === a.id).length,
        ...(a.id === 'sample-broker' ? { linkedPortfolioValue: investments } : {}),
      })),
      groups: accountGroups,
    });
  }
  if (route === '/api/transactions/recent' || /^\/api\/accounts\/[^/]+\/transactions$/.test(route)) {
    return Response.json({ transactions: transactions.filter((t) => !route.startsWith('/api/accounts/') || t.account === route.split('/')[3]) });
  }
  if (route === '/api/inbox') return Response.json({ events: sampleInboxEvents, pendingCount: sampleInboxEvents.length });
  if (route === '/api/inbox/summary') return Response.json({ lastReceivedAt: sampleInboxEvents[0]?.received_at ?? null, lastSender: sampleInboxEvents[0]?.sender ?? null, total: sampleInboxEvents.length, pending: sampleInboxEvents.length, imported: 0, senders: [] });
  if (route === '/api/schedules') {
    const monthlyOutflowCents = sampleSchedules.filter((s) => s.amountCents < 0).reduce((sum, s) => sum + Math.abs(s.monthlyEquivalentCents), 0);
    const monthlyInflowCents = sampleSchedules.filter((s) => s.amountCents > 0).reduce((sum, s) => sum + s.monthlyEquivalentCents, 0);
    return Response.json({
      schedules: sampleSchedules,
      summary: {
        activeCount: sampleSchedules.length,
        dueSoonCount: sampleSchedules.filter((s) => s.daysUntilNext !== null && s.daysUntilNext <= 7).length,
        monthlyOutflowCents,
        monthlyInflowCents,
        monthlyNetCents: monthlyInflowCents - monthlyOutflowCents,
      },
    });
  }
  if (route === '/api/email-rules') return Response.json({ rules: [] });
  if (route === '/api/auth/passkeys') return Response.json({ passkeys: [] });
  if (route === '/api/auth/sessions') return Response.json({ sessions: [] });
  if (route === '/api/auth/api-keys') return Response.json({ keys: [] });
  if (route === '/api/notifications/status') return Response.json({
    vapidPublicKey: '', prefs: { enabled: false, emailTransactions: false, emailMode: 'all', scheduledPosted: false }, subscriptions: [],
  });
  return Response.json({ error: 'This action is unavailable with sample data.' }, { status: 404 });
}

export function mockApi(): Plugin {
  return {
    name: 'kopi-sample-api',
    apply: 'serve',
    transformIndexHtml(html) {
      return html.replace('<title>Kopi</title>', '<title>Kopi · Sample data</title>');
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/')) return next();
        try {
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(Buffer.from(chunk));
          const body = Buffer.concat(chunks).toString('utf8');
          const response = await dispatch(req.url, { method: req.method, ...(body ? { body } : {}) });
          res.statusCode = response.status;
          response.headers.forEach((value, name) => res.setHeader(name, value));
          res.setHeader('Cache-Control', 'no-store');
          res.end(await response.text());
        } catch {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Could not update the sample data.' }));
        }
      });
    },
  };
}
