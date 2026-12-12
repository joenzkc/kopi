import { HIDDEN_VALUE, useFinancialValues } from '../lib/valueVisibility';
import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ChevronRight, Mail, Plane } from 'lucide-react';
import type { ActualAccount, ActualCategory, ActualPayee, BudgetMonthResponse, MilesResponse, OverviewResponse, RecentTransaction, SnapshotPoint } from '@shared/types';
import { formatMiles } from '@shared/miles';
import { formatTransactionCategory } from '@shared/splits';
import { apiFetch, formatDueBadge } from '../lib/api';
import { currentMonthKey, fetchRecent, friendlyDate } from '../lib/recent';
import { peekLaunchCache } from '../lib/launchCache';
import { WIDE_QUERY, useMediaQuery } from '../lib/useMediaQuery';
import { Tile } from '../components/Tile';
import { ProgressBar } from '../components/budget/ProgressBar';
import { Alert } from '@client/components/ui/alert';
import { Button } from '@client/components/ui/button';
import { RadioGroup, RadioGroupItem } from '@client/components/ui/radio-group';
import { Badge } from '@client/components/ui/badge';
import { Card } from '@client/components/ui/card';
import { Skeleton } from '@client/components/ui/skeleton';

const EditTransactionSheet = lazy(() =>
  import('../components/EditTransactionSheet').then((m) => ({ default: m.EditTransactionSheet })),
);

/** Wide screens: a main column beside a phone-width rail. */
const WIDE_GRID = 'grid grid-cols-[minmax(0,1fr)_22rem] items-start gap-8';

/** `account` is one account's history; it isn't in the nav and is opened from an account. */
export type AppTab = 'home' | 'activity' | 'budget' | 'accounts' | 'invest' | 'bills' | 'miles' | 'settings' | 'account';

export interface HomeBootstrapState {
  status: 'pending' | 'ready' | 'fallback';
  overview?: OverviewResponse;
  budget?: BudgetMonthResponse | null;
  miles?: MilesResponse | null;
  error?: string;
}

interface HomePageProps {
  onNavigate: (tab: AppTab) => void;
  /** Opens one account's history. */
  onOpenAccount: (accountId: string) => void;
  /** Opens a bill's edit sheet on the Bills page. */
  onOpenBill: (scheduleId: string) => void;
  /** For editing a Recent transaction in place. */
  accounts: ActualAccount[];
  categories: ActualCategory[];
  payees: ActualPayee[];
  onChanged: (message: string) => void;
  refreshTrigger: number;
  dataVersion: number;
  pendingCount: number;
  /** Account ids hidden from the Home carousel (chosen on the Accounts screen). */
  hiddenAccountIds: string[];
  /** Experimental Miles tracker enabled in Settings. */
  milesEnabled?: boolean;
  /** Initial Home data bundled into /api/bootstrap so Home avoids duplicate startup requests. */
  bootstrapHome?: HomeBootstrapState;
  /** Called once the initial background recent-transactions fetch settles so App can hydrate non-critical metadata next. */
  onInitialRecentSettled?: () => void;
}

function Sparkline({ snapshots }: { snapshots: SnapshotPoint[] }) {
  const values = snapshots.map((s) => s.netWorth);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const w = 390;
  const h = 72;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 6 - ((v - min) / span) * (h - 16)] as const);
  const line = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const up = values[values.length - 1] >= values[0];
  const stroke = up ? 'var(--accent)' : 'var(--negative)';
  return (
    <svg
      role="img"
      aria-label={`Net worth over the last ${snapshots.length} days, ${up ? 'up' : 'down'}`}
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      className="block h-[72px] w-full xl:h-32"
    >
      <path d={`${line} L${w} ${h} L0 ${h} Z`} fill={stroke} fillOpacity={0.14} />
      <path d={line} fill="none" stroke={stroke} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function HomePage({
  onNavigate,
  onOpenAccount,
  onOpenBill,
  accounts: allAccounts,
  categories,
  payees,
  onChanged,
  refreshTrigger,
  dataVersion,
  pendingCount,
  hiddenAccountIds,
  milesEnabled = false,
  bootstrapHome,
  onInitialRecentSettled,
}: HomePageProps) {
  const { valuesHidden, formatMoney, formatPct, formatSignedMoney, formatWhole } = useFinancialValues();
  const wide = useMediaQuery(WIDE_QUERY);
  // After a cold start, open on what was shown last time (or bootstrap data if already resolved); load() refreshes later.
  const [data, setData] = useState<OverviewResponse | null>(
    () => bootstrapHome?.overview ?? peekLaunchCache<OverviewResponse>('/api/overview')?.data ?? null,
  );
  const [recent, setRecent] = useState<RecentTransaction[]>(
    () => peekLaunchCache<{ transactions: RecentTransaction[] }>('/api/transactions/recent?days=60')?.data.transactions ?? [],
  );
  const [budget, setBudget] = useState<BudgetMonthResponse | null>(
    () => (bootstrapHome?.budget !== undefined ? bootstrapHome.budget : peekLaunchCache<BudgetMonthResponse>(`/api/budget?month=${currentMonthKey()}`)?.data ?? null),
  );
  const [miles, setMiles] = useState<MilesResponse | null>(
    () => (milesEnabled ? (bootstrapHome?.miles !== undefined ? bootstrapHome.miles : peekLaunchCache<MilesResponse>('/api/miles')?.data ?? null) : null),
  );
  const [editTx, setEditTx] = useState<RecentTransaction | null>(null);
  const editTrigger = useRef<HTMLElement | null>(null);
  const [loading, setLoading] = useState(() => !bootstrapHome?.overview && !peekLaunchCache<OverviewResponse>('/api/overview'));
  const [error, setError] = useState<string | null>(null);
  const [groupFilter, setGroupFilter] = useState<string>(() => {
    try {
      return localStorage.getItem('kopi_home_account_group') || 'all';
    } catch {
      return 'all';
    }
  });
  const chooseGroup = (id: string) => {
    setGroupFilter(id);
    try {
      localStorage.setItem('kopi_home_account_group', id);
    } catch {
      // per-device preference only; fine to lose
    }
  };

  // Load each section independently so slow endpoints (e.g. 60-day transactions across accounts)
  // never block rendering Net worth, Accounts, Budget, or Coming up.
  const load = useCallback(async (force: boolean) => {
    const overviewTask = apiFetch<OverviewResponse>(`/api/overview${force ? '?refresh=1' : ''}`)
      .then((ov) => {
        setData(ov);
        setError(null);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load overview');
      })
      .finally(() => {
        setLoading(false);
      });

    const recentTask = fetchRecent(force)
      .then((rc) => setRecent(rc))
      .catch(() => undefined);

    const budgetTask = apiFetch<BudgetMonthResponse>(`/api/budget?month=${currentMonthKey()}`)
      .then((bg) => setBudget(bg))
      .catch(() => undefined);

    const milesTask = milesEnabled
      ? apiFetch<MilesResponse>('/api/miles')
          .then((ml) => setMiles(ml))
          .catch(() => undefined)
      : Promise.resolve().then(() => setMiles(null));

    await Promise.all([overviewTask, recentTask, budgetTask, milesTask]);
  }, [milesEnabled]);

  // Apply startup /api/bootstrap Home payload as soon as it resolves; only fall back to individual fetches if needed.
  const handledInitialRef = useRef(false);
  useEffect(() => {
    if (!bootstrapHome) {
      if (!handledInitialRef.current) {
        handledInitialRef.current = true;
        void load(false);
      }
      return;
    }
    if (bootstrapHome.status === 'pending') return;
    if (bootstrapHome.status === 'ready' && bootstrapHome.overview) {
      handledInitialRef.current = true;
      setData(bootstrapHome.overview);
      if (bootstrapHome.budget !== undefined) setBudget(bootstrapHome.budget);
      if (bootstrapHome.miles !== undefined) setMiles(bootstrapHome.miles);
      setError(null);
      setLoading(false);
      return;
    }
    if (bootstrapHome.status === 'fallback') {
      if (!handledInitialRef.current) {
        handledInitialRef.current = true;
        void load(false);
      }
    } else if (bootstrapHome.error) {
      setError(bootstrapHome.error);
      setLoading(false);
    }
  }, [bootstrapHome, load]);

  // Fetch recent transactions once bootstrap settles so its multi-account scan never contends with bootstrap.
  const recentLoadedForBootstrap = useRef(false);
  const onInitialRecentSettledRef = useRef(onInitialRecentSettled);
  onInitialRecentSettledRef.current = onInitialRecentSettled;
  useEffect(() => {
    if (!bootstrapHome || bootstrapHome.status !== 'ready' || bootstrapHome.error || recentLoadedForBootstrap.current) return;
    recentLoadedForBootstrap.current = true;
    let cancelled = false;
    void fetchRecent(false)
      .then((rc) => {
        if (!cancelled) setRecent(rc);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) onInitialRecentSettledRef.current?.();
      });
    return () => {
      cancelled = true;
    };
  }, [bootstrapHome]);

  // If Miles tracker is toggled on in Settings after initial load, fetch it once.
  const prevMilesEnabled = useRef(milesEnabled);
  useEffect(() => {
    if (prevMilesEnabled.current === milesEnabled) return;
    prevMilesEnabled.current = milesEnabled;
    if (!milesEnabled) {
      setMiles(null);
      return;
    }
    void apiFetch<MilesResponse>('/api/miles')
      .then((ml) => setMiles(ml))
      .catch(() => undefined);
  }, [milesEnabled]);

  useEffect(() => {
    if (refreshTrigger > 0) void load(true);
  }, [load, refreshTrigger]);

  useEffect(() => {
    if (dataVersion > 0) void load(false);
  }, [load, dataVersion]);

  if (loading && !data) {
    if (wide) {
      return (
        <div className={WIDE_GRID} aria-busy="true">
          <div className="space-y-5">
            <Skeleton className="h-80 rounded-3xl" />
            <Skeleton className="h-56 rounded-3xl" />
          </div>
          <div className="space-y-5">
            <Skeleton className="h-36 rounded-3xl" />
            <Skeleton className="h-72 rounded-3xl" />
          </div>
        </div>
      );
    }
    return (
      <div className="space-y-5" aria-busy="true">
        <Skeleton className="h-28 rounded-3xl" />
        <Skeleton className="h-20 rounded-3xl" />
        <Skeleton className="h-32 rounded-3xl" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <Card className="rounded-3xl p-6 text-center">
        <p className="text-body font-semibold" style={{ color: 'var(--negative)' }}>{error}</p>
        <Button type="button" onClick={() => void load(true)} variant="secondary" className="mt-3 rounded-xl px-4 py-2 text-label">
          Retry
        </Button>
      </Card>
    );
  }
  if (!data) return null;

  const cur = data.baseCurrency;
  const nw = data.netWorth;
  const dayUp = nw.dayChangeBase >= 0;
  const whole = Math.trunc(nw.total);
  const cents = Math.abs(nw.total - whole).toFixed(2).slice(1);

  const hidden = new Set(hiddenAccountIds);
  const accounts = data.accounts.filter((a) => !hidden.has(a.id)).sort((a, b) => {
    if (a.offbudget !== b.offbudget) return a.offbudget ? 1 : -1;
    const av = a.linkedPortfolioValue ?? (a.workingBalance ?? 0) / 100;
    const bv = b.linkedPortfolioValue ?? (b.workingBalance ?? 0) / 100;
    return bv - av;
  });

  // Group chips use Actual's own account groups (Banks, Credit Cards, …).
  const groups = data.accountGroups || [];
  const groupIds = new Set(groups.map((g) => g.id));
  const groupOf = (a: (typeof accounts)[number]) => (a.account_group_id && groupIds.has(a.account_group_id) ? a.account_group_id : 'none');
  const chips = [
    { id: 'all', label: 'All' },
    ...groups.filter((g) => accounts.some((a) => groupOf(a) === g.id)).map((g) => ({ id: g.id, label: g.name })),
    ...(groups.length > 0 && accounts.some((a) => groupOf(a) === 'none') ? [{ id: 'none', label: 'Ungrouped' }] : []),
  ];
  const activeGroup = chips.some((c) => c.id === groupFilter) ? groupFilter : 'all';
  const shownAccounts = activeGroup === 'all' ? accounts : accounts.filter((a) => groupOf(a) === activeGroup);
  const shownTotal = shownAccounts.reduce((sum, a) => sum + (a.linkedPortfolioValue ?? (a.workingBalance ?? 0) / 100), 0);

  const netWorthSection = (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        {/* The budget's name is the page title now, so the label stays plain. */}
        <div className="text-label" style={{ color: 'var(--text-muted)' }}>
          Net worth
        </div>
        <div className="text-display tabular-nums">
          {formatMoney(whole, cur).replace(/\.00$/, '')}
          {!valuesHidden && <span style={{ color: 'var(--text-muted)' }}>{cents}</span>}
        </div>
        <p className="mt-1 text-caption tabular-nums" style={{ color: dayUp ? 'var(--positive)' : 'var(--negative)' }}>
          {dayUp ? '+' : '−'}{formatWhole(Math.abs(nw.dayChangeBase), cur)} ({formatPct(nw.dayChangePct)}) today
        </p>
      </section>

      {!valuesHidden && data.snapshots.length >= 2 && (
        <div className="-mx-5 md:mx-0">
          <Sparkline snapshots={data.snapshots} />
        </div>
      )}

      <div className="grid grid-cols-3 gap-2 text-left">
        {[
          { label: 'Cash', value: nw.actualCash, onClick: undefined },
          { label: 'Investments', value: nw.investments, onClick: () => onNavigate('invest') },
          { label: 'Other', value: nw.actualOffBudgetUnlinked, onClick: undefined },
        ].map((s) => {
          const inner = (
            <>
              <span className="inline-flex items-center gap-0.5 whitespace-nowrap text-label" style={{ color: s.onClick ? 'var(--accent-text)' : 'var(--text-muted)' }}>
                <span>{s.label}</span>
                {s.onClick && <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
              </span>
              <span className="text-body font-semibold tabular-nums">{formatMoney(s.value, cur, true)}</span>
            </>
          );
          return s.onClick ? (
            <Card key={s.label} asChild variant="flat">
              <Button type="button" onClick={s.onClick} className="press flex flex-col gap-0.5 rounded-2xl p-3 text-left">
                {inner}
              </Button>
            </Card>
          ) : (
            <Card key={s.label} variant="flat" className="flex flex-col gap-0.5 rounded-2xl p-3">
              {inner}
            </Card>
          );
        })}
      </div>
    </div>
  );

  // Only shown when there is something to do: bills and transfers already have homes
  // (Coming up › All bills, and the + button's Transfer tab).
  const pendingCard = pendingCount > 0 && (
    <Button
      type="button"
      onClick={() => onNavigate('activity')}
      className="press flex items-center gap-3 rounded-3xl p-4 text-left"
      style={{ backgroundColor: 'var(--bg-surface)', color: 'var(--text-primary)' }}
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
        <Mail className="h-[18px] w-[18px]" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-body font-semibold tabular-nums">
          {pendingCount} {pendingCount === 1 ? 'email' : 'emails'} to review
        </span>
        <span className="truncate text-caption" style={{ color: 'var(--text-muted)' }}>
          Imported from your bank alerts
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-0.5 text-label" style={{ color: 'var(--accent-text)' }}>
        Review
        <ChevronRight className="h-4 w-4" />
      </span>
    </Button>
  );

  const budgetCard = budget && (
    <Card asChild variant="flat">
      <Button
        type="button"
        onClick={() => onNavigate('budget')}
        className="press flex flex-col gap-3 rounded-3xl p-4 text-left"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-heading">This month&apos;s budget</span>
          <span className="flex items-center gap-1 text-label" style={{ color: 'var(--accent-text)' }}>
            Budget
            <ChevronRight className="h-4 w-4" />
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-stat tabular-nums" style={{ color: budget.totalBalance < 0 ? 'var(--negative)' : undefined }}>
            {formatMoney(budget.totalBalance / 100, cur)}
            <span className="ml-1.5 text-body" style={{ color: 'var(--text-muted)' }}>
              Balance
            </span>
          </span>
          {budget.toBudget !== 0 && (
            <Badge
              className="px-2.5 py-0.5 text-caption font-bold tabular-nums"
              style={
                budget.toBudget > 0
                  ? { backgroundColor: 'var(--budget-ok)', color: 'var(--bg-canvas)' }
                  : { backgroundColor: 'var(--negative-soft)', color: 'var(--negative)' }
              }
            >
              {budget.toBudget > 0 ? `${formatWhole(budget.toBudget / 100, cur)} to budget` : `${formatWhole(-budget.toBudget / 100, cur)} overbudgeted`}
            </Badge>
          )}
        </div>
        <ProgressBar
          ratio={budget.totalBudgeted > 0 ? Math.min(1, budget.totalSpent / budget.totalBudgeted) : 0}
          color={budget.totalSpent > budget.totalBudgeted ? 'var(--negative)' : 'var(--budget-ok)'}
          label="Spent of budgeted this month"
        />
        <span className="text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
          {formatWhole(budget.totalSpent / 100, cur)} of {formatWhole(budget.totalBudgeted / 100, cur)} spent
          {budget.overspentCount > 0 && (
            <span style={{ color: 'var(--negative)' }}>
              {' '}
              · {budget.overspentCount} overspent
            </span>
          )}
        </span>
      </Button>
    </Card>
  );

  const milesCard = milesEnabled && (
    <Card asChild variant="flat">
      <Button
        type="button"
        onClick={() => onNavigate('miles')}
        className="press flex flex-col gap-2 rounded-3xl p-4 text-left"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-heading">
            <Plane className="h-4 w-4" style={{ color: 'var(--accent-text)' }} aria-hidden="true" />
            Miles
          </span>
          <span className="flex items-center gap-1 text-label" style={{ color: 'var(--accent-text)' }}>
            Open
            <ChevronRight className="h-4 w-4" />
          </span>
        </div>
        {miles && miles.summary.poolCount > 0 ? (
          <>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-stat tabular-nums">
                {valuesHidden ? HIDDEN_VALUE : formatMiles(miles.summary.totalEquivalentMiles)}
                <span className="ml-1.5 text-body font-medium" style={{ color: 'var(--text-muted)' }}>
                  KF eq.
                </span>
              </span>
              <span className="text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
                {miles.summary.poolCount} {miles.summary.poolCount === 1 ? 'pool' : 'pools'}
              </span>
            </div>
            <span className="text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
              {valuesHidden ? HIDDEN_VALUE : formatMiles(miles.summary.usableMilesNow)} usable now
            </span>
          </>
        ) : (
          <span className="text-caption" style={{ color: 'var(--text-muted)' }}>
            Track KrisFlyer miles and Citi, DBS, and UOB points
          </span>
        )}
      </Button>
    </Card>
  );

  const offlineAlert = !data.actualConnected && (
    <Alert variant="warning" className="flex items-start gap-3 rounded-3xl p-4 text-body">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div>
        <div className="font-bold">Actual HTTP API unreachable</div>
        <p className="mt-0.5 opacity-90">{data.actualError || 'Check ACTUAL_API_URL and ACTUAL_API_KEY in container settings.'}</p>
      </div>
    </Alert>
  );

  const accountsSection = data.accounts.length > 0 && (
    <section className="@container flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h2 className="text-heading">Accounts</h2>
        <Button type="button" onClick={() => onNavigate('accounts')} className="inline-flex min-h-11 min-w-11 items-center justify-end text-label" style={{ color: 'var(--accent-text)' }}>
          Manage
        </Button>
      </div>
      {accounts.length === 0 && (
        <Button type="button" onClick={() => onNavigate('accounts')} className="rounded-3xl p-4 text-left text-body" style={{ backgroundColor: 'var(--bg-surface)', color: 'var(--text-muted)' }}>
          All accounts are hidden from Home. Tap to choose which to show.
        </Button>
      )}
      {chips.length > 2 && (
        <div className="flex flex-col gap-2">
          <RadioGroup value={activeGroup} onValueChange={chooseGroup} aria-label="Account group" className="no-scrollbar chip-scroll-mask -mx-5 flex gap-1.5 overflow-x-auto pl-5 pr-8 md:mx-0 md:flex-wrap md:px-0">
            {chips.map((c) => {
              const on = c.id === activeGroup;
              return (
                <RadioGroupItem
                  key={c.id}
                  value={c.id}
                  className="h-10 min-h-0 min-w-[3.25rem] shrink-0 rounded-full px-4 text-label transition"
                  style={{ backgroundColor: on ? 'var(--accent)' : 'var(--bg-surface)', color: on ? 'var(--accent-fg)' : 'var(--text-muted)' }}
                >
                  {c.label}
                </RadioGroupItem>
              );
            })}
          </RadioGroup>
          {activeGroup !== 'all' && (
            <span className="px-1 text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
              {shownAccounts.length} account{shownAccounts.length === 1 ? '' : 's'} ·{' '}
              <span style={{ color: shownTotal < 0 ? 'var(--negative)' : 'var(--text-secondary)' }}>{formatMoney(shownTotal, cur)}</span>
            </span>
          )}
        </div>
      )}
      {/* scroll-px keeps the first card aligned with the heading when the row snaps into place */}
      <div key={activeGroup} className="fade-in no-scrollbar -mx-5 flex snap-x scroll-px-5 gap-2.5 overflow-x-auto px-5 pb-1 md:mx-0 md:grid md:scroll-px-0 md:grid-cols-3 md:overflow-visible md:px-0 md:@min-[52rem]:grid-cols-4">
        {shownAccounts.map((acc) => {
          const linked = acc.linkedPortfolioValue !== undefined;
          const value = linked ? acc.linkedPortfolioValue! : (acc.workingBalance ?? 0) / 100;
          const style: React.CSSProperties = { backgroundColor: 'var(--bg-surface)', color: 'var(--text-primary)', border: '1px solid var(--border-subtle)' };
          const sub = linked
            ? `Actual ${formatWhole((acc.workingBalance ?? 0) / 100, cur)}`
            : acc.offbudget
              ? 'Off budget'
              : (acc.unclearedBalance ?? 0) !== 0
                ? `${formatMoney((acc.unclearedBalance ?? 0) / 100, cur)} uncleared`
                : 'All cleared';
          return (
            <Button
              type="button"
              key={acc.id}
              onClick={() => onOpenAccount(acc.id)}
              title={`${acc.name} transactions`}
              className="press flex h-28 w-[168px] shrink-0 snap-start flex-col justify-between rounded-3xl p-3.5 text-left md:w-auto"
              style={style}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-label">{acc.name}</span>
                {linked && <span className="shrink-0 text-caption opacity-75">Live price</span>}
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-stat tabular-nums" style={value < 0 ? { color: 'var(--negative)' } : undefined}>
                  {formatWhole(value, cur)}
                </span>
                <span className="truncate text-caption tabular-nums opacity-75">{sub}</span>
              </div>
            </Button>
          );
        })}
      </div>
    </section>
  );

  const comingUpSection = (
    <section className="flex flex-col gap-1">
      <div className="flex items-center justify-between">
        <h2 className="text-heading">Coming up</h2>
        <Button type="button" onClick={() => onNavigate('bills')} className="inline-flex min-h-11 min-w-11 items-center justify-end text-label" style={{ color: 'var(--accent-text)' }}>
          All bills
        </Button>
      </div>
      {data.upcomingSchedules.length === 0 && (
        <p className="py-3 text-body" style={{ color: 'var(--text-muted)' }}>
          No bills due in the next 14 days. View all bills to manage upcoming payments.
        </p>
      )}
      {data.upcomingSchedules.slice(0, 4).map((s) => {
        const badge = formatDueBadge(s.daysUntilNext);
        const name = s.name || s.payeeName || 'Bill';
        return (
          <Button
            key={s.id}
            type="button"
            onClick={() => onOpenBill(s.id)}
            title="Edit bill"
            className="press flex w-full items-center gap-3 py-2 text-left"
          >
            <Tile colorKey={name} label={name} />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-body">{name}</span>
              <span className="text-caption tabular-nums" style={{ color: badge.tone === 'rose' ? 'var(--negative)' : badge.tone === 'amber' ? 'var(--warning)' : 'var(--text-muted)' }}>
                {badge.text}
                <span style={{ color: 'var(--text-muted)' }}> · {s.accountName || 'No account'}</span>
              </span>
            </div>
            <span className="text-body font-semibold tabular-nums" style={{ color: s.amountCents >= 0 ? 'var(--positive)' : 'var(--text-primary)' }}>
              {formatSignedMoney(s.amountCents / 100, cur)}
            </span>
          </Button>
        );
      })}
    </section>
  );

  const recentSection = (
    <section className="flex flex-col gap-1">
      <div className="flex items-center justify-between">
        <h2 className="text-heading">Recent</h2>
        <Button type="button" onClick={() => onNavigate('activity')} className="inline-flex min-h-11 min-w-11 items-center justify-end text-label" style={{ color: 'var(--accent-text)' }}>
          All activity
        </Button>
      </div>
      {recent.length === 0 ? (
        <p className="py-4 text-body" style={{ color: 'var(--text-muted)' }}>
          No transactions in the last 60 days.
        </p>
      ) : (
        recent.slice(0, 5).map((t) => (
          <Button
            key={t.id}
            type="button"
            onClick={(event) => {
              editTrigger.current = event.currentTarget;
              setEditTx(t);
            }}
            title="Edit transaction"
            className="press flex w-full items-center gap-3 py-2 text-left"
          >
            <Tile colorKey={t.categoryName || t.subtransactions?.[0]?.categoryName || t.payeeName} label={t.payeeName} transfer={t.isTransfer} />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-body">{t.payeeName}</span>
              <span className="truncate text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
                {t.isTransfer ? t.accountName : formatTransactionCategory(t)} · {friendlyDate(t.date)}
              </span>
            </div>
            <span className="text-body font-semibold tabular-nums" style={{ color: t.amount > 0 ? 'var(--positive)' : 'var(--text-primary)' }}>
              {formatSignedMoney(t.amount / 100, cur)}
            </span>
          </Button>
        ))
      )}
    </section>
  );

  const editSheet = editTx && (
    <Suspense fallback={null}>
      <EditTransactionSheet
        key={editTx.id}
        transaction={editTx}
        accounts={allAccounts}
        categories={categories}
        payees={payees}
        baseCurrency={cur}
        onClose={() => {
          setEditTx(null);
          editTrigger.current?.focus({ preventScroll: true });
        }}
        onDeleted={() => {
          const label = editTx.isTransfer ? 'Transfer deleted' : 'Transaction deleted';
          setEditTx(null);
          onChanged(label);
        }}
        onSaved={() => {
          setEditTx(null);
          onChanged('Transaction updated');
        }}
      />
    </Suspense>
  );

  // Wide screens: what you have (net worth, accounts) in the main column, and what's happening
  // (to-dos, this month's budget, bills, recent activity) in a phone-width rail beside it.
  if (wide) {
    return (
      <div className={WIDE_GRID}>
        <div className="flex flex-col gap-8">
          {netWorthSection}
          {accountsSection}
        </div>
        <div className="flex flex-col gap-6">
          {offlineAlert}
          {pendingCard}
          {budgetCard}
          {milesCard}
          {comingUpSection}
          {recentSection}
        </div>
        {editSheet}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {netWorthSection}
      {pendingCard}
      {budgetCard}
      {milesCard}
      {offlineAlert}
      {accountsSection}
      {comingUpSection}
      {recentSection}
      {editSheet}
    </div>
  );
}
