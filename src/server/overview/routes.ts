import crypto from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import { db, getAccountOrder, getAccountTxOrder, getSetting, saveAccountTxOrder, setSetting } from '../db';
import { requireApiKeyOrSession, requireSession } from '../auth/service';
import { getAuthStatusPayload } from '../auth/routes';
import * as actual from '../actual/client';
import { prepareSubtransactions, SplitValidationError } from '../actual/splits';
import { rememberPayeeCategory, withCategoryDefaults } from '../actual/categoryRules';
import { localISODate } from '../dates';
import { getEnrichedPortfolio } from '../portfolio/prices';
import { linkedValuesByAccount } from '../portfolio/linked';
import { getEnrichedSchedules } from '../schedules/routes';
import { readMilesState } from '../miles/routes';
import { normalizeBudgetMonth } from './budget';
import { clearDeletedTransactionLinks, lockEmail, markTransactionDeleted } from '../ingest/billMatches';
import {
  appearanceSchema,
  DEFAULT_APPEARANCE,
  DEFAULT_EXPERIMENTAL_FEATURES,
  experimentalFeaturesSchema,
  splitItemInputSchema,
  transactionChangesSchema,
} from '../../shared/types';
import type {
  ActualAccount,
  ActualMetaPayload,
  Appearance,
  BootstrapResponse,
  BudgetMonthResponse,
  EnrichedSubtransaction,
  ExperimentalFeatures,
  OverviewResponse,
  ActualTransaction,
  BudgetHistoryResponse,
  RecentTransaction,
  SnapshotPoint,
} from '../../shared/types';

export const overviewRoutes = new Hono();

function recordDailySnapshot(baseCurrency: string, investments: number, actualCash: number, netWorth: number): void {
  const today = new Date().toISOString().slice(0, 10);
  db.query(
    `INSERT INTO portfolio_snapshots (snapshot_date, base_currency, investments_value, actual_cash_value, total_net_worth, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(snapshot_date) DO UPDATE SET
       base_currency = excluded.base_currency,
       investments_value = excluded.investments_value,
       actual_cash_value = excluded.actual_cash_value,
       total_net_worth = excluded.total_net_worth`,
  ).run(today, baseCurrency, investments, actualCash, netWorth, new Date().toISOString());
}

function readPendingInboxCount(): number {
  return (
    db.query<{ c: number }, []>("SELECT COUNT(*) AS c FROM email_events WHERE status IN ('pending_review', 'failed')").get()?.c ?? 0
  );
}

async function buildOverviewPayload(refresh: boolean): Promise<OverviewResponse> {
  const baseCurrency = (getSetting('base_currency') || 'SGD').toUpperCase();

  const portfolioPromise = getEnrichedPortfolio(refresh);
  const pendingInboxCount = readPendingInboxCount();

  let actualConnected = false;
  let actualError: string | undefined;
  let budgetName: string | null = null;
  let budgetSyncId: string | null = null;
  let accounts: ActualAccount[] = [];
  let upcomingSchedules: OverviewResponse['upcomingSchedules'] = [];
  let accountGroups: OverviewResponse['accountGroups'] = [];

  try {
    // Run budget metadata, accounts, schedules, and account groups concurrently instead of waiting on /budgets first.
    const [resolved, accts, scheds, groups] = await Promise.all([
      actual.resolveBudgetSyncId(),
      actual.getAccounts(true),
      getEnrichedSchedules(),
      actual.getAccountGroups().catch(() => []),
    ]);
    budgetSyncId = resolved.syncId;
    budgetName = resolved.budgetName;
    const accountOrder = getAccountOrder();
    accounts = accts
      .filter((a) => !a.closed)
      .map((a, idx) => ({ a, idx, pos: accountOrder.get(a.id) }))
      .sort((x, y) => {
        if (x.pos !== undefined && y.pos !== undefined) return x.pos - y.pos;
        if (x.pos !== undefined) return -1;
        if (y.pos !== undefined) return 1;
        return x.idx - y.idx;
      })
      .map(({ a }) => a);
    accountGroups = groups;
    upcomingSchedules = scheds
      .filter((s) => !s.completed && s.status !== 'paid' && s.daysUntilNext !== null && s.daysUntilNext <= 14)
      .slice(0, 6);
    actualConnected = true;
  } catch (err) {
    actualError = err instanceof Error ? err.message : String(err);
  }

  const portfolio = await portfolioPromise;

  // Map linked portfolio values per Actual account so we never double-count linked off-budget accounts
  const linkedByAccount = linkedValuesByAccount(portfolio);

  let actualCash = 0;
  let actualOffBudgetUnlinked = 0;

  const decoratedAccounts = accounts.map((acc) => {
    const balanceMajor = (acc.workingBalance ?? 0) / 100;
    const linkedVal = linkedByAccount.get(acc.id);
    if (!acc.offbudget) {
      actualCash += balanceMajor;
    } else if (linkedVal === undefined) {
      actualOffBudgetUnlinked += balanceMajor;
    }
    return {
      ...acc,
      linkedPortfolioValue: linkedVal,
    };
  });

  const investments = portfolio.totals.marketValueBase;
  const totalNetWorth = actualCash + actualOffBudgetUnlinked + investments;

  recordDailySnapshot(baseCurrency, investments, actualCash + actualOffBudgetUnlinked, totalNetWorth);

  const snapshotRows = db
    .query<
      { snapshot_date: string; investments_value: number; actual_cash_value: number; total_net_worth: number },
      []
    >(
      'SELECT snapshot_date, investments_value, actual_cash_value, total_net_worth FROM portfolio_snapshots ORDER BY snapshot_date DESC LIMIT 30',
    )
    .all()
    .reverse();

  const snapshots: SnapshotPoint[] = snapshotRows.map((s) => ({
    date: s.snapshot_date,
    investments: s.investments_value,
    cash: s.actual_cash_value,
    netWorth: s.total_net_worth,
  }));

  return {
    baseCurrency,
    actualConnected,
    actualError,
    budgetName,
    budgetSyncId,
    netWorth: {
      total: totalNetWorth,
      actualCash,
      actualOffBudgetUnlinked,
      investments,
      dayChangeBase: portfolio.totals.dayChangeBase,
      dayChangePct: portfolio.totals.dayChangePct,
    },
    accounts: decoratedAccounts,
    accountGroups,
    upcomingSchedules,
    pendingInboxCount,
    snapshots,
    refreshedAt: new Date().toISOString(),
  };
}

async function buildActualMetaPayload(): Promise<ActualMetaPayload> {
  try {
    // Include getRules() in the parallel batch so withCategoryDefaults() hits the warm cache without an extra round-trip.
    const [budgets, resolved, accounts, categories, categoryGroups, payees] = await Promise.all([
      actual.getBudgets(),
      actual.resolveBudgetSyncId(),
      actual.getAccounts(true),
      actual.getCategories(),
      actual.getCategoryGroups(),
      actual.getPayees(),
      actual.getRules().catch(() => []),
    ]);
    const filteredPayees = payees.filter((p) => !p.transfer_acct);
    return {
      connected: true,
      budgets,
      activeBudgetSyncId: resolved.syncId,
      activeBudgetName: resolved.budgetName,
      accounts: accounts.filter((a) => !a.closed),
      categories: categories.filter((cat) => !cat.hidden),
      categoryGroups: categoryGroups.filter((g) => !g.hidden),
      payees: await withCategoryDefaults(filteredPayees).catch(() => filteredPayees),
    };
  } catch (err) {
    return {
      connected: false,
      error: err instanceof Error ? err.message : String(err),
      budgets: [],
      accounts: [],
      categories: [],
      categoryGroups: [],
      payees: [],
    };
  }
}

async function buildBudgetMonthPayload(month: string, includeMonthList = true): Promise<BudgetMonthResponse> {
  if (!includeMonthList) {
    const raw = await actual.getBudgetMonth(month);
    return normalizeBudgetMonth(raw, [month], month);
  }
  const [months, raw] = await Promise.all([actual.getBudgetMonths().catch(() => [] as string[]), actual.getBudgetMonth(month)]);
  return normalizeBudgetMonth(raw, months, month);
}

/** Single-round-trip startup payload for opening the PWA (auth + settings + critical screen data). */
overviewRoutes.get('/bootstrap', async (c) => {
  const auth = getAuthStatusPayload(c);
  if (!auth.authenticated) {
    return c.json({ auth } satisfies BootstrapResponse);
  }

  const includeHome = c.req.query('include') === 'home';
  const requestedMonth = c.req.query('month');
  const month = requestedMonth && /^\d{4}-\d{2}$/.test(requestedMonth) ? requestedMonth : currentMonth();
  const settings = settingsPayload();
  const pendingCount = readPendingInboxCount();

  if (!includeHome) {
    const meta = await buildActualMetaPayload();
    return c.json({ auth, settings, meta, pendingCount } satisfies BootstrapResponse);
  }

  // On Home launch, only fetch what renders the Home screen (overview + current month budget + SQLite miles).
  // Categories, category groups, and payee rules hydrate right after without delaying first fresh paint.
  const [overview, budget] = await Promise.all([
    buildOverviewPayload(false),
    buildBudgetMonthPayload(month, false).catch(() => null),
  ]);
  const miles = settings.experimental.milesTracker ? readMilesState() : null;

  return c.json({
    auth,
    settings,
    pendingCount,
    overview,
    budget,
    budgetMonth: month,
    miles,
  } satisfies BootstrapResponse);
});

overviewRoutes.get('/overview', requireApiKeyOrSession(['budget:read', 'budget:write']), async (c) => {
  const refresh = c.req.query('refresh') === '1' || c.req.query('refresh') === 'true';
  return c.json(await buildOverviewPayload(refresh));
});

overviewRoutes.get('/actual/meta', requireApiKeyOrSession(['budget:read', 'budget:write']), async (c) => {
  return c.json(await buildActualMetaPayload());
});

type PayeeLike = { name?: string | null; transfer_acct?: string | null };

/** Adds display names (account, payee, category) and transfer info to a raw Actual transaction and its split items. */
function enrichTransaction(
  t: ActualTransaction,
  accountMap: Map<string, string>,
  payeeMap: Map<string, PayeeLike>,
  catMap: Map<string, string>,
): RecentTransaction {
  const payee = t.payee ? payeeMap.get(t.payee) : undefined;
  const transferAcct = payee?.transfer_acct || null;
  const isTransfer = Boolean(transferAcct || t.transfer_id);
  const payeeName = transferAcct
    ? `Transfer · ${accountMap.get(transferAcct) || 'Account'}`
    : payee?.name || t.imported_payee || 'Unknown';
  const subtransactions: EnrichedSubtransaction[] | undefined = t.subtransactions?.length
    ? t.subtransactions.map((sub) => {
        const subPayee = sub.payee ? payeeMap.get(sub.payee) : undefined;
        const subTransferAcct = subPayee?.transfer_acct || null;
        const subIsTransfer = Boolean(subTransferAcct || sub.transfer_id);
        const subPayeeName = subTransferAcct
          ? `Transfer · ${accountMap.get(subTransferAcct) || 'Account'}`
          : subPayee?.name || sub.imported_payee || null;
        return {
          ...sub,
          payeeName: subPayeeName,
          categoryName: sub.category ? catMap.get(sub.category) || null : null,
          isTransfer: subIsTransfer,
          transferAccountId: subTransferAcct,
        };
      })
    : t.subtransactions;
  return {
    ...t,
    accountName: accountMap.get(t.account) || 'Account',
    payeeName,
    categoryName: t.category ? catMap.get(t.category) || null : null,
    isTransfer,
    transferAccountId: transferAcct,
    subtransactions,
  };
}

/** One budget category's transactions for a month (any month, not just the recent window).
 *  Split transactions contribute only the parts in this category. */
overviewRoutes.get('/budget/:month/categories/:categoryId/transactions', requireApiKeyOrSession(['budget:read', 'budget:write']), async (c) => {
  const month = c.req.param('month');
  const categoryId = c.req.param('categoryId');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return c.json({ error: 'Month must look like 2026-11' }, 400);
  const [y, m] = month.split('-').map(Number);
  const since = `${month}-01`;
  const until = `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;

  try {
    const [accounts, payees, categories] = await Promise.all([
      actual.getAccounts(false),
      actual.getPayees(),
      actual.getCategories(),
    ]);
    const accountMap = new Map(accounts.map((a) => [a.id, a.name]));
    const payeeMap = new Map(payees.map((p) => [p.id, p]));
    const catMap = new Map(categories.map((cat) => [cat.id, cat.name]));
    // Category spending only happens in on-budget accounts.
    const budgetAccounts = accounts.filter((a) => !a.closed && !a.offbudget);
    const perAccount = await Promise.all(
      budgetAccounts.map((a) => actual.getAccountTransactions(a.id, since, until).catch(() => [] as ActualTransaction[])),
    );

    const transactions: RecentTransaction[] = [];
    for (const t of perAccount.flat()) {
      if (t.is_child) continue; // children are reached through their parent below
      if (t.subtransactions?.length) {
        let enrichedParent: RecentTransaction | null = null;
        for (const sub of t.subtransactions) {
          if (sub.category === categoryId) {
            if (!enrichedParent) enrichedParent = enrichTransaction(t, accountMap, payeeMap, catMap);
            const enrichedSub = enrichTransaction(
              { ...sub, account: t.account, date: t.date, payee: sub.payee ?? t.payee, imported_payee: t.imported_payee, cleared: t.cleared, is_child: true },
              accountMap,
              payeeMap,
              catMap,
            );
            transactions.push({ ...enrichedSub, parentTransaction: enrichedParent });
          }
        }
      } else if (t.category === categoryId) {
        transactions.push(enrichTransaction(t, accountMap, payeeMap, catMap));
      }
    }

    transactions.sort((a, b) => b.date.localeCompare(a.date) || a.amount - b.amount);
    return c.json({ month, categoryId, transactions });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Could not load transactions from Actual' }, 502);
  }
});

/** One account's transactions from `since` onward (including future-dated entries), newest first.
 *  Split transactions appear once, as the parent with its full amount. */
overviewRoutes.get('/accounts/:accountId/transactions', requireApiKeyOrSession(['budget:read', 'budget:write']), async (c) => {
  const accountId = c.req.param('accountId');
  const since = c.req.query('since') || '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) return c.json({ error: 'since must look like 2026-11-01' }, 400);
  // Actual defaults `until_date` to today if omitted; pass a far-future bound so future-dated entries are included.
  const until = '9999-12-31';

  try {
    const [accounts, payees, categories] = await Promise.all([
      actual.getAccounts(false),
      actual.getPayees(),
      actual.getCategories(),
    ]);
    if (!accounts.some((a) => a.id === accountId)) return c.json({ error: 'Account not found' }, 404);
    const accountMap = new Map(accounts.map((a) => [a.id, a.name]));
    const payeeMap = new Map(payees.map((p) => [p.id, p]));
    const catMap = new Map(categories.map((cat) => [cat.id, cat.name]));

    const raw = await actual.getAccountTransactions(accountId, since, until);
    const txOrder = getAccountTxOrder(accountId);
    const transactions = raw
      .filter((t) => !t.is_child)
      .map((t, idx) => ({ tx: enrichTransaction(t, accountMap, payeeMap, catMap), idx }))
      .sort((a, b) => {
        const byDate = b.tx.date.localeCompare(a.tx.date);
        if (byDate !== 0) return byDate;
        const pa = txOrder.get(a.tx.id);
        const pb = txOrder.get(b.tx.id);
        if (pa !== undefined && pb !== undefined) return pa - pb;
        if (pa !== undefined) return -1;
        if (pb !== undefined) return 1;
        return a.idx - b.idx;
      })
      .map(({ tx }) => tx);
    return c.json({ accountId, since, transactions });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Could not load transactions from Actual' }, 502);
  }
});

overviewRoutes.put('/accounts/:accountId/transactions/order', requireApiKeyOrSession('budget:write'), async (c) => {
  const accountId = c.req.param('accountId');
  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      transactionIds: z.array(z.string().trim().min(1)).min(1).max(500),
    })
    .safeParse(body);
  if (!parsed.success) return c.json({ error: 'Provide a valid date and transaction order' }, 400);
  const uniqueIds = Array.from(new Set(parsed.data.transactionIds));
  saveAccountTxOrder(accountId, parsed.data.date, uniqueIds);
  return c.json({ ok: true });
});

overviewRoutes.get('/transactions/recent', requireApiKeyOrSession(['budget:read', 'budget:write']), async (c) => {
  const days = Math.min(90, Math.max(7, Number(c.req.query('days') || 30)));
  const now = new Date();
  const since = localISODate(-days, now);
  // Actual's default end date can still be yesterday in Kopi's time zone.
  const until = localISODate(0, now);

  // Start payees & categories in parallel with accounts, and launch per-account transaction fetches
  // as soon as accounts are ready (0ms when cached) without waiting on payees/categories first.
  const payeesPromise = actual.getPayees();
  const categoriesPromise = actual.getCategories();
  const accounts = await actual.getAccounts(false);
  const activeAccounts = accounts.filter((a) => !a.closed);

  const [perAccount, payees, categories] = await Promise.all([
    Promise.all(activeAccounts.slice(0, 12).map((a) => actual.getAccountTransactions(a.id, since, until).catch(() => []))),
    payeesPromise,
    categoriesPromise,
  ]);

  const accountMap = new Map(accounts.map((a) => [a.id, a.name]));
  const payeeMap = new Map(payees.map((p) => [p.id, p]));
  const catMap = new Map(categories.map((cat) => [cat.id, cat.name]));

  const merged: RecentTransaction[] = perAccount
    .flat()
    .filter((t) => !t.is_child)
    .map((t) => enrichTransaction(t, accountMap, payeeMap, catMap))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 120);

  return c.json({ transactions: merged });
});

overviewRoutes.post('/transactions', requireApiKeyOrSession('budget:write'), async (c) => {
  const body = await c.req.json().catch(() => null);
  const schema = z
    .object({
      accountId: z.string().min(1),
      amount: z.number(),
      payee: z.string().trim().max(120).optional(),
      transferAccountId: z.string().trim().min(1).optional(),
      categoryId: z.string().nullable().optional(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      notes: z.string().max(500).optional(),
      cleared: z.boolean().default(true),
      rememberCategory: z.boolean().default(false),
      subtransactions: z.array(splitItemInputSchema).min(2).max(50).optional(),
    })
    .refine((d) => Boolean(d.transferAccountId) || Boolean(d.payee), { message: 'Payee is required' })
    .refine((d) => d.transferAccountId !== d.accountId, { message: 'Pick a different account to transfer to' })
    .refine((d) => !(d.transferAccountId && d.subtransactions), { message: 'Split transactions cannot be transfers.' })
    .refine((d) => !(d.rememberCategory && d.subtransactions), { message: 'Default categories only apply to single-category transactions.' })
    .refine((d) => !d.rememberCategory || Boolean(!d.transferAccountId && d.payee && d.categoryId), { message: 'Choose a payee and category to remember' });
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || 'Invalid transaction' }, 400);
  }
  const d = parsed.data;
  const amountCents = Math.round(d.amount * 100);

  if (d.transferAccountId) {
    const payees = await actual.getPayees();
    const transferPayee = payees.find((p) => p.transfer_acct === d.transferAccountId);
    if (!transferPayee) {
      return c.json({ error: 'Could not find the transfer payee for that account in Actual' }, 400);
    }
    await actual.addTransaction(
      d.accountId,
      {
        date: d.date,
        amount: amountCents,
        payee: transferPayee.id,
        category: d.categoryId || undefined,
        notes: d.notes || undefined,
        cleared: d.cleared,
      },
      { runTransfers: true },
    );
    return c.json({ ok: true }, 201);
  }

  if (d.subtransactions) {
    let prepared: actual.ActualSubtransactionWrite[];
    try {
      prepared = await prepareSubtransactions({
        accountId: d.accountId,
        totalAmountCents: amountCents,
        items: d.subtransactions,
      });
    } catch (err) {
      if (err instanceof SplitValidationError) return c.json({ error: err.message }, 400);
      throw err;
    }
    await actual.addTransaction(d.accountId, {
      date: d.date,
      amount: amountCents,
      payee_name: d.payee,
      notes: d.notes || undefined,
      cleared: d.cleared,
      subtransactions: prepared,
    });
    return c.json({ ok: true, categoryLinkSaved: false }, 201);
  }

  if (d.rememberCategory) await rememberPayeeCategory(d.payee!, d.categoryId!);
  await actual.addTransaction(d.accountId, {
    date: d.date,
    amount: amountCents,
    payee_name: d.payee,
    category: d.categoryId || undefined,
    notes: d.notes || undefined,
    cleared: d.cleared,
  });
  return c.json({ ok: true, categoryLinkSaved: d.rememberCategory }, 201);
});

const transactionEditSchema = z.object({
  accountId: z.string().min(1),
  originalDate: z.string().date(),
  changes: transactionChangesSchema,
});

overviewRoutes.patch('/transactions/:id', requireApiKeyOrSession('budget:write'), async (c) => {
  const parsed = transactionEditSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || 'Invalid transaction edit' }, 400);
  }

  const id = c.req.param('id');
  const { accountId, originalDate, changes: { payeeName, subtransactions, ...fields } } = parsed.data;
  const transactions = await actual.getAccountTransactions(accountId, originalDate, originalDate);
  const current = transactions.find((tx) => tx.id === id && tx.account === accountId && tx.date === originalDate);
  if (!current) {
    return c.json({ error: 'This transaction changed or was removed. Refresh Activity and try again.' }, 409);
  }

  const isCurrentlySplit = Boolean(current.is_parent || current.subtransactions?.length);
  if (current.reconciled && fields.cleared !== undefined) {
    return c.json({ error: 'Change the cleared status of reconciled transactions in Actual.' }, 400);
  }

  const needsPayees = Boolean(
    current.payee && (payeeName !== undefined || fields.category !== undefined || subtransactions !== undefined),
  ) || Boolean(subtransactions !== undefined && current.subtransactions?.some((sub) => sub.payee));
  const payees = needsPayees ? await actual.getPayees() : [];
  const payeeById = new Map(payees.map((p) => [p.id, p]));
  const payee = current.payee ? payeeById.get(current.payee) : undefined;
  const isTransfer = Boolean(current.transfer_id || payee?.transfer_acct);
  const hasTransferChild = Boolean(
    current.subtransactions?.some((sub) => sub.transfer_id || (sub.payee && payeeById.get(sub.payee)?.transfer_acct)),
  );
  const hasReconciledChild = Boolean(current.subtransactions?.some((sub) => sub.reconciled));

  if (isTransfer && payeeName !== undefined) {
    return c.json({ error: 'Change the transfer account in Actual.' }, 400);
  }

  if (subtransactions === undefined) {
    if (isCurrentlySplit && (fields.amount !== undefined || fields.category !== undefined)) {
      return c.json({ error: 'Edit split items to change split amounts or categories.' }, 400);
    }
    if (fields.category !== undefined) {
      const accounts = await actual.getAccounts(false);
      const account = accounts.find((a) => a.id === accountId);
      const counterpart = accounts.find((a) => a.id === payee?.transfer_acct);
      if (account?.offbudget !== false || (isTransfer && counterpart?.offbudget !== true)) {
        return c.json({ error: 'This transaction does not have an editable budget category.' }, 400);
      }
      if (fields.category && !(await actual.getCategories()).some((cat) => cat.id === fields.category)) {
        return c.json({ error: 'This category no longer exists. Pick another category.' }, 400);
      }
    }

    const payload: Parameters<typeof actual.updateTransaction>[1] = fields;
    if (payeeName !== undefined) {
      payload.payee = payeeName ? await actual.ensurePayeeByName(payeeName) : null;
    }
    await actual.updateTransaction(id, payload);
    return c.json({ ok: true });
  }

  // Creating, updating, or collapsing split subtransactions
  if (current.reconciled || hasReconciledChild) {
    return c.json({ error: 'Change reconciled split transactions in Actual.' }, 400);
  }
  if (isTransfer || hasTransferChild) {
    return c.json({ error: 'Change split transfers in Actual.' }, 400);
  }

  if (subtransactions === null) {
    if (!isCurrentlySplit) {
      return c.json({ error: 'This transaction is not split.' }, 400);
    }
    if (fields.category !== undefined) {
      const accounts = await actual.getAccounts(false);
      const account = accounts.find((a) => a.id === accountId);
      if (account?.offbudget !== false && fields.category) {
        return c.json({ error: 'This transaction does not have an editable budget category.' }, 400);
      }
      if (fields.category && !(await actual.getCategories()).some((cat) => cat.id === fields.category)) {
        return c.json({ error: 'This category no longer exists. Pick another category.' }, 400);
      }
    }
    // Deleting each child lets Actual's own deleteTransaction turn the parent back into a regular transaction cleanly.
    for (const sub of current.subtransactions || []) {
      await actual.deleteTransaction(sub.id);
    }
    const payload: Parameters<typeof actual.updateTransaction>[1] = { ...fields };
    if (payeeName !== undefined) {
      payload.payee = payeeName ? await actual.ensurePayeeByName(payeeName) : null;
    }
    if (Object.keys(payload).length > 0) {
      await actual.updateTransaction(id, payload);
    }
    return c.json({ ok: true });
  }

  // Splitting a regular transaction or replacing/updating split items (>= 2 items)
  const targetAmount = fields.amount ?? current.amount;
  const targetParentPayeeId =
    payeeName !== undefined
      ? payeeName
        ? await actual.ensurePayeeByName(payeeName)
        : null
      : (current.payee ?? null);

  let prepared: actual.ActualSubtransactionWrite[];
  try {
    prepared = await prepareSubtransactions({
      accountId,
      totalAmountCents: targetAmount,
      items: subtransactions,
      defaultPayeeId: targetParentPayeeId,
      existingChildIds: new Set((current.subtransactions || []).map((s) => s.id)),
      includeDefaultPayee: true,
    });
  } catch (err) {
    if (err instanceof SplitValidationError) return c.json({ error: err.message }, 400);
    throw err;
  }

  await actual.updateTransaction(id, {
    ...fields,
    category: null,
    payee: targetParentPayeeId,
    subtransactions: prepared,
  });
  return c.json({ ok: true });
});

const transactionDeleteSchema = z.object({
  accountId: z.string().min(1),
  date: z.string().date(),
});

overviewRoutes.delete('/transactions/:id', requireApiKeyOrSession('budget:write'), async (c) => {
  const parsed = transactionDeleteSchema.safeParse(c.req.query());
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || 'Invalid transaction delete' }, 400);
  }

  const id = c.req.param('id');
  const { accountId, date } = parsed.data;
  const transactions = await actual.getAccountTransactions(accountId, date, date);
  // Actual normally groups split children under their parent.
  const current = transactions.flatMap((tx) => [tx, ...(tx.subtransactions || [])])
    .find((tx) => tx.id === id && tx.account === accountId && tx.date === date);
  if (!current) {
    return c.json({ error: 'This transaction changed or was removed. Refresh Activity and try again.' }, 409);
  }
  if (current.reconciled) return c.json({ error: 'Delete reconciled transactions in Actual.' }, 400);
  const isChild = Boolean(
    current.is_child || transactions.some((tx) => tx.subtransactions?.some((sub) => sub.id === id)),
  );
  if (isChild) {
    return c.json({ error: 'Edit split items on the parent transaction instead.' }, 400);
  }
  const isParentSplit = Boolean(current.is_parent || current.subtransactions?.length);
  const payees = current.payee || current.subtransactions?.some((sub) => sub.payee)
    ? await actual.getPayees()
    : [];
  const payeeById = new Map(payees.map((p) => [p.id, p]));
  const payee = current.payee ? payeeById.get(current.payee) : undefined;
  if (isParentSplit) {
    if (current.subtransactions?.some((sub) => sub.reconciled)) {
      return c.json({ error: 'Delete reconciled split transactions in Actual.' }, 400);
    }
    const parentOrChildTransfer = Boolean(
      current.transfer_id ||
      payee?.transfer_acct ||
      current.subtransactions?.some((sub) => sub.transfer_id || (sub.payee && payeeById.get(sub.payee)?.transfer_acct)),
    );
    if (parentOrChildTransfer) {
      return c.json({ error: 'Delete split transfers in Actual.' }, 400);
    }
  }
  let counterpart: ActualTransaction | undefined;
  if (current.transfer_id && payee?.transfer_acct) {
    const counterpartTxs = await actual.getAccountTransactions(payee.transfer_acct, date, date);
    counterpart = counterpartTxs.flatMap((tx) => [tx, ...(tx.subtransactions || [])])
      .find((tx) => tx.id === current.transfer_id);
    if (counterpart?.reconciled) {
      return c.json({ error: 'Delete transfers with a reconciled counterpart in Actual.' }, 400);
    }
    if (counterpart && (counterpart.is_parent || counterpart.is_child || counterpart.subtransactions?.length ||
        counterpartTxs.some((tx) => tx.subtransactions?.some((sub) => sub.id === counterpart?.id)))) {
      return c.json({ error: 'Delete split transfers in Actual.' }, 400);
    }
  }

  const txRefs: Array<{ id: string; importedId?: string | null }> = [{ id, importedId: current.imported_id }];
  if (current.transfer_id) {
    txRefs.push({ id: current.transfer_id, importedId: counterpart?.imported_id });
  }
  const emailMatchIds = [...new Set(txRefs.flatMap((ref) =>
    ref.importedId?.startsWith('email:') ? [ref.id, ref.importedId] : [ref.id],
  ))];

  const { syncId } = await actual.resolveBudgetSyncId();
  const placeholders = emailMatchIds.map(() => '?').join(', ');
  const linked = db.query<{ id: string }, string[]>(
    `SELECT id FROM email_events WHERE actual_tx_id IN (${placeholders})`,
  ).all(...emailMatchIds);
  const releases: Array<() => void> = [];
  try {
    for (const event of linked) {
      const release = lockEmail(event.id);
      if (!release) return c.json({ error: 'This email is being processed. Try again in a moment.' }, 409);
      releases.push(release);
    }
    const undoMarks = txRefs.map((ref) => markTransactionDeleted(syncId, ref.id));
    try {
      await actual.deleteTransaction(id);
    } catch (err) {
      for (const undo of undoMarks) undo();
      throw err;
    }
    for (const ref of txRefs) {
      clearDeletedTransactionLinks(syncId, ref.id, ref.importedId);
    }
    return c.json({ ok: true });
  } finally {
    for (const release of releases) release();
  }
});

function readAppearance(): Appearance {
  const raw = getSetting('appearance');
  if (!raw) return DEFAULT_APPEARANCE;
  try {
    const parsed = appearanceSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : DEFAULT_APPEARANCE;
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

function readHiddenHomeAccounts(): string[] {
  try {
    const parsed = JSON.parse(getSetting('home_hidden_accounts') || '[]');
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function readExperimental(): ExperimentalFeatures {
  const raw = getSetting('experimental_features');
  if (!raw) return DEFAULT_EXPERIMENTAL_FEATURES;
  try {
    const parsed = experimentalFeaturesSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : DEFAULT_EXPERIMENTAL_FEATURES;
  } catch {
    return DEFAULT_EXPERIMENTAL_FEATURES;
  }
}

function settingsPayload() {
  return {
    baseCurrency: getSetting('base_currency') || 'SGD',
    budgetSyncId: getSetting('budget_sync_id') || '',
    defaultEmailAccountId: getSetting('default_email_account_id') || '',
    webhookSecret: getSetting('email_webhook_secret') || '',
    appearance: readAppearance(),
    hiddenHomeAccounts: readHiddenHomeAccounts(),
    forwardingAddress: getSetting('forwarding_address') || '',
    experimental: readExperimental(),
  };
}

overviewRoutes.get('/settings', requireSession, (c) => {
  return c.json(settingsPayload());
});

overviewRoutes.patch('/settings', requireSession, async (c) => {
  const body = await c.req.json().catch(() => null);
  const schema = z.object({
    baseCurrency: z.string().trim().min(3).max(6).optional(),
    budgetSyncId: z.string().trim().optional(),
    defaultEmailAccountId: z.string().trim().optional(),
    rotateWebhookSecret: z.boolean().optional(),
    appearance: appearanceSchema.optional(),
    hiddenHomeAccounts: z.array(z.string().min(1).max(100)).max(500).optional(),
    forwardingAddress: z.union([z.string().trim().email().max(200), z.literal('')]).optional(),
    experimental: experimentalFeaturesSchema.partial().optional(),
  });
  const parsed = schema.safeParse(body);
  if (!parsed.success) return c.json({ error: 'Invalid settings' }, 400);

  if (parsed.data.baseCurrency) {
    setSetting('base_currency', parsed.data.baseCurrency.toUpperCase());
  }
  if (parsed.data.budgetSyncId !== undefined) {
    setSetting('budget_sync_id', parsed.data.budgetSyncId);
    actual.invalidateActualCache();
  }
  if (parsed.data.defaultEmailAccountId !== undefined) {
    setSetting('default_email_account_id', parsed.data.defaultEmailAccountId);
  }
  if (parsed.data.rotateWebhookSecret) {
    setSetting('email_webhook_secret', crypto.randomBytes(24).toString('hex'));
  }
  if (parsed.data.forwardingAddress !== undefined) {
    setSetting('forwarding_address', parsed.data.forwardingAddress);
  }
  if (parsed.data.hiddenHomeAccounts) {
    setSetting('home_hidden_accounts', JSON.stringify([...new Set(parsed.data.hiddenHomeAccounts)]));
  }
  if (parsed.data.appearance) {
    setSetting('appearance', JSON.stringify(parsed.data.appearance));
  }
  if (parsed.data.experimental) {
    const merged: ExperimentalFeatures = { ...readExperimental(), ...parsed.data.experimental };
    setSetting('experimental_features', JSON.stringify(merged));
  }

  return c.json({ ok: true, ...settingsPayload() });
});

function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function shiftMonthKey(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Expense categories' budgeted/spent for the `count` months ending at `month`, oldest first (Budget page history).
 *  Months Actual doesn't have are left out. */
overviewRoutes.get('/budget/history', requireApiKeyOrSession(['budget:read', 'budget:write']), async (c) => {
  const end = c.req.query('month') || currentMonth();
  if (!/^\d{4}-\d{2}$/.test(end)) return c.json({ error: 'month must be YYYY-MM' }, 400);
  const count = Math.min(12, Math.max(1, Number(c.req.query('count')) || 6));

  try {
    const available = await actual.getBudgetMonths().catch(() => [] as string[]);
    const wanted = Array.from({ length: count }, (_, i) => shiftMonthKey(end, i - (count - 1)));
    const months = available.length ? wanted.filter((m) => available.includes(m)) : wanted;
    const raws = await Promise.all(months.map((m) => actual.getBudgetMonth(m)));

    const categories: BudgetHistoryResponse['categories'] = {};
    raws.forEach((raw, i) => {
      for (const g of normalizeBudgetMonth(raw, available, months[i]).groups) {
        if (g.isIncome) continue;
        for (const cat of g.categories) {
          (categories[cat.id] ??= Array.from({ length: months.length }, () => null))[i] = { budgeted: cat.budgeted, spent: cat.spent, balance: cat.balance };
        }
      }
    });
    return c.json({ months, categories } satisfies BudgetHistoryResponse);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Could not load budget history from Actual' }, 502);
  }
});

overviewRoutes.get('/budget', requireApiKeyOrSession(['budget:read', 'budget:write']), async (c) => {
  const requested = c.req.query('month');
  if (requested && !/^\d{4}-\d{2}$/.test(requested)) {
    return c.json({ error: 'month must be YYYY-MM' }, 400);
  }
  const month = requested || currentMonth();

  try {
    return c.json(await buildBudgetMonthPayload(month));
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Could not load budget from Actual' }, 502);
  }
});

const MONTH_RE = /^\d{4}-\d{2}$/;
const MAX_CENTS = 100_000_000_00; // 100M in major units; guards against typos

/** Looks up expense (non-income) categories in a month so edits never touch income rows. */
async function expenseCategoriesForMonth(month: string) {
  const raw = await actual.getBudgetMonth(month);
  const map = new Map<string, { budgeted: number; balance: number }>();
  for (const g of raw.categoryGroups || []) {
    if (g.is_income) continue;
    for (const cat of g.categories || []) {
      if (cat.is_income) continue;
      map.set(cat.id, { budgeted: cat.budgeted ?? 0, balance: cat.balance ?? 0 });
    }
  }
  return map;
}

overviewRoutes.patch('/budget/:month/categories/:categoryId', requireApiKeyOrSession('budget:write'), async (c) => {
  const month = c.req.param('month');
  const categoryId = c.req.param('categoryId');
  if (!MONTH_RE.test(month)) return c.json({ error: 'month must be YYYY-MM' }, 400);

  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({
      budgeted: z.number().int().min(-MAX_CENTS).max(MAX_CENTS).optional(),
      carryover: z.boolean().optional(),
    })
    .refine((d) => d.budgeted !== undefined || d.carryover !== undefined, { message: 'Nothing to update' })
    .safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message || 'Invalid budget update' }, 400);

  try {
    const cats = await expenseCategoriesForMonth(month);
    if (!cats.has(categoryId)) return c.json({ error: 'That category is not budgetable this month' }, 404);
    await actual.setCategoryBudget(month, categoryId, parsed.data);
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Could not update budget in Actual' }, 502);
  }
});

const batchBudgetSchema = z.object({
  updates: z
    .array(
      z.object({
        categoryId: z.string().min(1),
        budgeted: z.number().int().min(-MAX_CENTS).max(MAX_CENTS),
      }),
    )
    .min(1, 'No budget changes to save')
    .max(500),
});

/** Saves multiple category budget amounts for a month in one request (used by Plan month / Copy last month). */
overviewRoutes.post('/budget/:month/batch', requireApiKeyOrSession('budget:write'), async (c) => {
  const month = c.req.param('month');
  if (!MONTH_RE.test(month)) return c.json({ error: 'month must be YYYY-MM' }, 400);

  const body = await c.req.json().catch(() => null);
  const parsed = batchBudgetSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message || 'Invalid budget updates' }, 400);

  // Deduplicate by categoryId, keeping the last entry if repeated.
  const desired = new Map<string, number>();
  for (const item of parsed.data.updates) {
    desired.set(item.categoryId, item.budgeted);
  }

  try {
    const cats = await expenseCategoriesForMonth(month);
    for (const categoryId of desired.keys()) {
      if (!cats.has(categoryId)) {
        return c.json({ error: 'One or more categories are not budgetable this month' }, 404);
      }
    }

    const changes = [...desired.entries()].filter(([id, budgeted]) => budgeted !== cats.get(id)!.budgeted);
    let updatedCount = 0;
    for (const [categoryId, budgeted] of changes) {
      try {
        await actual.setCategoryBudget(month, categoryId, { budgeted });
        updatedCount += 1;
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Could not update budget in Actual';
        const message = updatedCount > 0 ? `Saved ${updatedCount} of ${changes.length} categories before an error: ${reason}` : reason;
        return c.json({ error: message, updatedCount }, 502);
      }
    }
    return c.json({ ok: true, updatedCount });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Could not update budget in Actual' }, 502);
  }
});

/**
 * Moves budgeted money between two categories, or between a category and "To budget" (null side).
 * Done as two awaited budget writes rather than actual-http-api's categorytransfers endpoint,
 * which doesn't await its writes and so can report success before (or despite) a failure.
 */
overviewRoutes.post('/budget/:month/move', requireApiKeyOrSession('budget:write'), async (c) => {
  const month = c.req.param('month');
  if (!MONTH_RE.test(month)) return c.json({ error: 'month must be YYYY-MM' }, 400);

  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({
      fromCategoryId: z.string().min(1).nullable(),
      toCategoryId: z.string().min(1).nullable(),
      amount: z.number().int().positive().max(MAX_CENTS),
    })
    .refine((d) => d.fromCategoryId || d.toCategoryId, { message: 'Pick a category to move money from or to' })
    .refine((d) => d.fromCategoryId !== d.toCategoryId, { message: 'Pick two different categories' })
    .safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message || 'Invalid move' }, 400);
  const { fromCategoryId, toCategoryId, amount } = parsed.data;

  try {
    const cats = await expenseCategoriesForMonth(month);
    const from = fromCategoryId ? cats.get(fromCategoryId) : null;
    const to = toCategoryId ? cats.get(toCategoryId) : null;
    if ((fromCategoryId && !from) || (toCategoryId && !to)) {
      return c.json({ error: 'That category is not budgetable this month' }, 404);
    }

    if (fromCategoryId && from) {
      await actual.setCategoryBudget(month, fromCategoryId, { budgeted: from.budgeted - amount });
    }
    if (toCategoryId && to) {
      try {
        await actual.setCategoryBudget(month, toCategoryId, { budgeted: to.budgeted + amount });
      } catch (err) {
        // Put the source back so money isn't stranded in "To budget".
        if (fromCategoryId && from) {
          await actual.setCategoryBudget(month, fromCategoryId, { budgeted: from.budgeted }).catch(() => undefined);
        }
        throw err;
      }
    }
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Could not move money in Actual' }, 502);
  }
});

// --- Budget structure: categories ("buckets") and their groups ---

const budgetNameSchema = z.string().trim().min(1, 'Enter a name').max(100, 'Keep the name under 100 characters');
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Visible expense groups; Kopi only creates and renames expense categories. */
async function expenseGroups() {
  const groups = await actual.getCategoryGroups();
  return groups.filter((g) => !g.is_income && !g.hidden);
}

overviewRoutes.post('/budget/categories', requireApiKeyOrSession('budget:write'), async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ name: budgetNameSchema, groupId: z.string().min(1, 'Pick a group') }).safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message || 'Invalid category' }, 400);
  const { name, groupId } = parsed.data;

  try {
    const [groups, categories] = await Promise.all([expenseGroups(), actual.getCategories()]);
    if (!groups.some((g) => g.id === groupId)) return c.json({ error: 'That group is not an expense group in Actual' }, 404);
    if (categories.some((cat) => cat.group_id === groupId && sameName(cat.name, name))) {
      return c.json({ error: `There is already a ${name} category in that group` }, 409);
    }
    const id = await actual.createCategory({ name, groupId });
    return c.json({ ok: true, id });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Could not create the category in Actual' }, 502);
  }
});

overviewRoutes.patch('/budget/categories/:categoryId', requireApiKeyOrSession('budget:write'), async (c) => {
  const categoryId = c.req.param('categoryId');
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ name: budgetNameSchema }).safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message || 'Invalid category' }, 400);
  const { name } = parsed.data;

  try {
    const categories = await actual.getCategories();
    const category = categories.find((cat) => cat.id === categoryId);
    if (!category || category.is_income) return c.json({ error: 'That category is not an expense category in Actual' }, 404);
    if (categories.some((cat) => cat.id !== categoryId && cat.group_id === category.group_id && sameName(cat.name, name))) {
      return c.json({ error: `There is already a ${name} category in that group` }, 409);
    }
    await actual.updateCategory(categoryId, { name });
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Could not rename the category in Actual' }, 502);
  }
});

overviewRoutes.post('/budget/category-groups', requireApiKeyOrSession('budget:write'), async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ name: budgetNameSchema }).safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message || 'Invalid group' }, 400);
  const { name } = parsed.data;

  try {
    const groups = await actual.getCategoryGroups();
    if (groups.some((g) => sameName(g.name, name))) return c.json({ error: `There is already a ${name} group` }, 409);
    const id = await actual.createCategoryGroup({ name });
    return c.json({ ok: true, id });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Could not create the group in Actual' }, 502);
  }
});

overviewRoutes.patch('/budget/category-groups/:groupId', requireApiKeyOrSession('budget:write'), async (c) => {
  const groupId = c.req.param('groupId');
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ name: budgetNameSchema }).safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message || 'Invalid group' }, 400);
  const { name } = parsed.data;

  try {
    const groups = await actual.getCategoryGroups();
    const group = groups.find((g) => g.id === groupId);
    if (!group || group.is_income || group.hidden) return c.json({ error: 'That group is not an expense group in Actual' }, 404);
    if (groups.some((g) => g.id !== groupId && sameName(g.name, name))) return c.json({ error: `There is already a ${name} group` }, 409);
    await actual.updateCategoryGroup(groupId, { name });
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Could not rename the group in Actual' }, 502);
  }
});
