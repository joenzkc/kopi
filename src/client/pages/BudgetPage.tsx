import { useFinancialValues } from '../lib/valueVisibility';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, Copy, PiggyBank, Plus, Repeat, SlidersHorizontal } from 'lucide-react';
import type { ActualAccount, ActualCategory, ActualPayee, BudgetCategory, BudgetHistoryResponse, BudgetMonthResponse } from '@shared/types';
import { apiFetch } from '../lib/api';
import { peekLaunchCache } from '../lib/launchCache';
import { WIDE_QUERY, useMediaQuery } from '../lib/useMediaQuery';
import { buildBudgetReferences, shiftMonth, shortMonth, type BudgetReferences } from '../lib/budgetPlanning';
import { Tile } from '../components/Tile';
import { BudgetCategorySheet } from '../components/BudgetCategorySheet';
import { ProgressBar, barColor, spentRatio } from '../components/budget/ProgressBar';
import { NewBudgetItemSheet, type NewBudgetItem } from '../components/budget/NewBudgetItemSheet';
import { PlanMonthSheet } from '../components/budget/PlanMonthSheet';
import { DesktopPlanWorkspace } from '../components/budget/DesktopPlanWorkspace';
import { useMonthPlan, type MonthPlanState } from '../components/budget/useMonthPlan';
import { historyBarColor } from '../components/budget/CategoryHistory';
import { Button } from '@client/components/ui/button';
import { Card } from '@client/components/ui/card';
import { Segmented } from '@client/components/ui/segmented';
import { Skeleton } from '@client/components/ui/skeleton';

export { ProgressBar, spentRatio };

interface BudgetPageProps {
  budgetId: string;
  baseCurrency: string;
  accounts: ActualAccount[];
  categories: ActualCategory[];
  payees: ActualPayee[];
  /** Whether the Budget tab is currently visible (gates workspace-level keyboard shortcuts). */
  active?: boolean;
  /** A transaction was edited from a category sheet. */
  onChanged: (message: string) => void;
  refreshTrigger: number;
  dataVersion: number;
  onToast: (msg: string, tone?: 'success' | 'error', privateMessage?: string) => void;
}

/** Owns the active month-planning draft session across responsive desktop/mobile transitions. */
function BudgetPlanController({
  data,
  references,
  initialMode,
  onDirtyChange,
  onClose,
  onSaved,
  onPartialSave,
  children,
}: {
  data: BudgetMonthResponse;
  references: BudgetReferences;
  initialMode: 'current' | 'copy-prev';
  onDirtyChange: (dirty: boolean) => void;
  onClose: () => void;
  onSaved: (message: string) => void;
  onPartialSave?: () => void;
  children: (plan: MonthPlanState) => ReactNode;
}) {
  const plan = useMonthPlan({ data, references, initialMode, onClose, onSaved, onPartialSave });
  useEffect(() => {
    onDirtyChange(plan.hasChanges);
    return () => onDirtyChange(false);
  }, [onDirtyChange, plan.hasChanges]);
  return <>{children(plan)}</>;
}

type Filter = 'all' | 'overspent' | 'available';

export function currentMonthKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-SG', { month: 'long', year: 'numeric' });
}

/** Slides a month in from the side it lies on: later months from the right, earlier from the left. Web Animations
 *  rather than a CSS class, so it doesn't replay when the Budget tab is shown again. */
function slideIn(el: HTMLElement | null, dir: 1 | -1) {
  if (!el?.animate) return;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  el.animate(
    reduced ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: `translate3d(${dir * 24}px, 0, 0)` }, { opacity: 1, transform: 'none' }],
    { duration: reduced ? 160 : 260, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
  );
}

function isEmpty(c: BudgetCategory): boolean {
  return c.budgeted === 0 && c.spent === 0 && c.balance === 0;
}

export function BudgetPage({ budgetId, baseCurrency, accounts, categories, payees, active = true, onChanged, refreshTrigger, dataVersion, onToast }: BudgetPageProps) {
  const { formatMoney } = useFinancialValues();
  const [month, setMonth] = useState(currentMonthKey);
  // After a cold start, open on this month as shown last time; load() replaces it moments later.
  const [loadedData, setData] = useState<BudgetMonthResponse | null>(
    () => peekLaunchCache<BudgetMonthResponse>(`/api/budget?month=${currentMonthKey()}`)?.data ?? null,
  );
  // Months seen or prefetched this session, so stepping between months shows figures at once and refreshes behind.
  const monthCache = useRef(new Map<string, BudgetMonthResponse>());
  const inFlight = useRef(new Map<string, Promise<BudgetMonthResponse>>());
  const exact = loadedData?.month === month ? loadedData : monthCache.current.get(month) ?? null;
  // A month not fetched yet keeps the previous one on screen, dimmed and inert, instead of dropping to placeholders.
  const data = exact ?? loadedData;
  const stale = Boolean(data && data.month !== month);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState<NewBudgetItem | null>(null);
  const [planningMode, setPlanningMode] = useState<'current' | 'copy-prev' | null>(null);
  const planButtonRef = useRef<HTMLButtonElement | null>(null);
  const planDirtyRef = useRef(false);
  const [pendingPlanAction, setPendingPlanAction] = useState<(() => void) | null>(null);
  const handlePlanDirtyChange = useCallback((dirty: boolean) => {
    planDirtyRef.current = dirty;
  }, []);
  const clearPendingPlanAction = useCallback(() => setPendingPlanAction(null), []);
  const closePlanning = useCallback(() => {
    setPlanningMode(null);
    requestAnimationFrame(() => {
      planButtonRef.current?.focus({ preventScroll: true });
    });
  }, []);
  // Wide screens: categories as a table with the selected one in a side panel, plus recent months' history.
  const wide = useMediaQuery(WIDE_QUERY);
  const [history, setHistory] = useState<BudgetHistoryResponse | null>(null);

  const money = useCallback((cents: number) => formatMoney(cents / 100, baseCurrency), [baseCurrency, formatMoney]);

  // Changing month: the label slides in at once from the side the new month lies on, and the month's figures
  // follow from the same side when they arrive. Reloads of the same month don't move.
  const monthDir = useRef<1 | -1 | 0>(0);
  const labelRef = useRef<HTMLSpanElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const slidMonth = useRef(month);
  const goToMonth = (next: string) => {
    if (next === month) return;
    const perform = () => {
      monthDir.current = next > month ? 1 : -1;
      setPlanningMode(null);
      setEditingId(null);
      setMonth(next);
    };
    if (wide && planningMode && planDirtyRef.current) {
      setPendingPlanAction(() => perform);
      return;
    }
    perform();
  };
  useLayoutEffect(() => {
    if (monthDir.current) slideIn(labelRef.current, monthDir.current);
  }, [month]);

  /** One request per month at a time; the result also lands in the month cache unless it was invalidated meanwhile. */
  const cacheGen = useRef(0);
  const fetchMonth = useCallback((m: string) => {
    const pending = inFlight.current.get(m);
    if (pending) return pending;
    const gen = cacheGen.current;
    const request = apiFetch<BudgetMonthResponse>(`/api/budget?month=${m}`)
      .then((res) => {
        if (gen === cacheGen.current) monthCache.current.set(m, res);
        return res;
      })
      .finally(() => {
        if (inFlight.current.get(m) === request) inFlight.current.delete(m);
      });
    inFlight.current.set(m, request);
    return request;
  }, []);

  /** Warms the months either side so the arrows land on figures already in hand. */
  const prefetchNeighbours = useCallback(
    (res: BudgetMonthResponse) => {
      for (const delta of [-1, 1]) {
        const m = shiftMonth(res.month, delta);
        if (res.months.length && !res.months.includes(m)) continue;
        if (monthCache.current.has(m) || inFlight.current.has(m)) continue;
        void fetchMonth(m).catch(() => undefined);
      }
    },
    [fetchMonth],
  );

  /** Any month's figures can change after an edit (rollover carries into later months), so start the cache over. */
  const invalidateMonths = useCallback(() => {
    cacheGen.current++;
    monthCache.current.clear();
    inFlight.current.clear();
  }, []);

  const loadSeq = useRef(0);
  const load = useCallback(async (m: string) => {
    const seq = ++loadSeq.current;
    setError(null);
    try {
      const res = await fetchMonth(m);
      if (seq !== loadSeq.current) return;
      setData(res);
      setError(null);
      prefetchNeighbours(res);
    } catch (err) {
      if (seq !== loadSeq.current) return;
      setError(err instanceof Error ? err.message : 'Could not load budget');
    }
  }, [fetchMonth, prefetchNeighbours]);

  // A refresh or a transaction edit elsewhere can change any month's figures.
  const lastVersions = useRef({ refreshTrigger, dataVersion });
  useEffect(() => {
    const prev = lastVersions.current;
    if (prev.refreshTrigger !== refreshTrigger || prev.dataVersion !== dataVersion) {
      invalidateMonths();
      lastVersions.current = { refreshTrigger, dataVersion };
    }
    void load(month);
    return () => { loadSeq.current++; };
  }, [load, invalidateMonths, month, refreshTrigger, dataVersion]);

  // Refetched whenever the month's data reloads, so history charts and quick-budget suggestions stay current.
  // The previous window stays in place meanwhile; it still covers the months either side of the one on screen.
  useEffect(() => {
    if (!exact) return;
    let cancelled = false;
    apiFetch<BudgetHistoryResponse>(`/api/budget/history?month=${exact.month}&count=6`)
      .then((res) => {
        if (!cancelled) setHistory(res);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [exact]);

  useLayoutEffect(() => {
    if (!exact || slidMonth.current === exact.month) return;
    slidMonth.current = exact.month;
    if (monthDir.current) slideIn(contentRef.current, monthDir.current);
  }, [exact]);

  const months = data?.months ?? [];
  const canPrev = months.length === 0 || months.includes(shiftMonth(month, -1));
  const canNext = months.length === 0 || months.includes(shiftMonth(month, 1));
  const isCurrent = month === currentMonthKey();

  const hist = history;
  const references = useMemo(() => buildBudgetReferences(month, hist), [month, hist]);

  const expenseGroups = useMemo(() => {
    if (!data) return [];
    return data.groups
      .filter((g) => !g.isIncome)
      .map((g) => ({
        ...g,
        visible: g.categories.filter((c) => {
          if (filter === 'overspent') return c.balance < 0;
          if (filter === 'available') return c.balance > 0;
          return true;
        }),
      }))
      // A group with no categories at all still shows under "All" so it can get its first one.
      .filter((g) => g.visible.length > 0 || (filter === 'all' && g.categories.length === 0));
  }, [data, filter]);

  const expenseCategories = useMemo(
    () => (data ? data.groups.filter((g) => !g.isIncome).flatMap((g) => g.categories) : []),
    [data],
  );
  const prevMonth = references.prevMonth;
  const prevTotalBudgeted = useMemo(
    () => expenseCategories.reduce((sum, c) => sum + Math.max(0, references.byCategory[c.id]?.prevBudgeted ?? 0), 0),
    [expenseCategories, references.byCategory],
  );
  const isFreshMonth = Boolean(data && expenseCategories.length > 0 && data.totalBudgeted === 0);

  const groupOptions = useMemo(() => (data ? data.groups.filter((g) => !g.isIncome).map((g) => ({ id: g.id, name: g.name })) : []), [data]);
  const incomeGroups = data?.groups.filter((g) => g.isIncome) ?? [];

  // Looked up from fresh data so the sheet reflects reloads while open.
  const editing = useMemo(() => {
    if (!data || !editingId) return null;
    for (const g of data.groups) {
      if (g.isIncome) continue;
      const category = g.categories.find((c) => c.id === editingId);
      if (category) return { category, groupName: g.name };
    }
    return null;
  }, [data, editingId]);

  const closeEditor = useCallback(() => setEditingId(null), []);
  /** After any budget write: other months may have shifted, then reload the one on screen. */
  const reloadAfterEdit = useCallback(() => {
    invalidateMonths();
    void load(month);
  }, [invalidateMonths, load, month]);
  const handleSaved = useCallback(
    (message: string, close: boolean) => {
      if (close) setEditingId(null);
      onToast(message, 'success', 'Budget updated');
      reloadAfterEdit();
    },
    [reloadAfterEdit, onToast],
  );

  const handleCreated = useCallback(
    (message: string, created: { kind: NewBudgetItem['kind']; id: string | null }) => {
      setCreating(null);
      onToast(message, 'success', 'Budget updated');
      if (created.kind === 'category' && created.id) {
        // Open the new bucket so money can go into it straight away (shows once the reload lands).
        setEditingId(created.id);
      }
      reloadAfterEdit();
    },
    [reloadAfterEdit, onToast],
  );

  const handlePlanSaved = useCallback(
    (message: string) => {
      setPlanningMode(null);
      onToast(message, 'success', 'Budget updated');
      reloadAfterEdit();
    },
    [reloadAfterEdit, onToast],
  );

  // Keep the announcement mounted across loading, error and responsive layouts.
  const renderPage = (content: ReactNode) => (
    <>
      <span className="sr-only" aria-live="polite" aria-atomic="true">{monthLabel(month)}</span>
      {content}
    </>
  );

  const monthNav = (
    <div className="flex items-center justify-between gap-2">
      <Button
        type="button"
        onClick={() => goToMonth(shiftMonth(month, -1))}
        disabled={!canPrev}
        aria-label="Previous month"
        className="press flex h-11 w-11 items-center justify-center rounded-full disabled:opacity-30"
        style={{ backgroundColor: 'var(--bg-surface)' }}
      >
        <ChevronLeft className="h-5 w-5" />
      </Button>
      <div className="flex flex-col items-center">
        <span ref={labelRef} className="text-heading">{monthLabel(month)}</span>
        {!isCurrent && (
          <Button type="button" onClick={() => goToMonth(currentMonthKey())} className="text-label" style={{ color: 'var(--accent-text)' }}>
            Back to this month
          </Button>
        )}
      </div>
      <Button
        type="button"
        onClick={() => goToMonth(shiftMonth(month, 1))}
        disabled={!canNext}
        aria-label="Next month"
        className="press flex h-11 w-11 items-center justify-center rounded-full disabled:opacity-30"
        style={{ backgroundColor: 'var(--bg-surface)' }}
      >
        <ChevronRight className="h-5 w-5" />
      </Button>
    </div>
  );

  if (error && !exact) {
    return renderPage(
      <div className="flex flex-col gap-5">
        {monthNav}
        <Card className="rounded-3xl p-6 text-center">
          <p className="text-body font-semibold" style={{ color: 'var(--negative)' }}>{error}</p>
          <Button type="button" onClick={() => void load(month)} variant="secondary" className="mt-3 rounded-xl px-4 py-2 text-label">
            Retry
          </Button>
        </Card>
      </div>
    );
  }

  if (!data) {
    return renderPage(
      wide ? (
        <div className="grid grid-cols-[minmax(0,1fr)_23rem] items-start gap-8" aria-busy="true">
          <div className="flex min-w-0 flex-col gap-5">
            {monthNav}
            <Skeleton className="h-44 rounded-3xl" />
            <Skeleton className="h-64 rounded-3xl" />
          </div>
          <Skeleton className="h-56 rounded-3xl" />
        </div>
      ) : (
        <div className="flex flex-col gap-5" aria-busy="true">
          {monthNav}
          <Skeleton className="h-44 rounded-3xl" />
          <Skeleton className="h-64 rounded-3xl" />
        </div>
      ),
    );
  }

  const overallRatio = data.totalBudgeted > 0 ? Math.min(1, data.totalSpent / data.totalBudgeted) : 0;
  const tb = data.toBudget;

  const freshCaption = data.totalSpent > 0
    ? `${money(data.totalSpent)} spent · nothing budgeted for ${shortMonth(month)} yet`
    : `Nothing budgeted for ${monthLabel(month)} yet`;
  const canCopyPrev = Boolean(prevMonth && prevTotalBudgeted > 0);
  // Phones: two thumb-sized halves under the figure. From sm up they hug their labels beside it, like Plan does later.
  const freshButton = 'flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-2xl px-3 text-label sm:min-h-10 sm:flex-none sm:px-4';
  const freshActions = (
    <div className="flex gap-2 sm:shrink-0">
      {canCopyPrev && prevMonth && (
        <Button type="button" variant="default" onClick={() => setPlanningMode('copy-prev')} className={freshButton}>
          <Copy className="h-4 w-4 shrink-0" />
          <span>Copy {shortMonth(prevMonth)}</span>
        </Button>
      )}
      <Button ref={planButtonRef} type="button" variant={canCopyPrev ? 'secondary' : 'default'} onClick={() => setPlanningMode('current')} className={freshButton}>
        <SlidersHorizontal className="h-4 w-4 shrink-0" />
        <span>Plan {shortMonth(month)}</span>
      </Button>
    </div>
  );

  const summaryCard = (
    <>
      {/* Summary */}
      <Card as="section" variant="flat" className="flex flex-col gap-4 rounded-3xl p-5">
        <div className={`flex gap-3 ${isFreshMonth ? 'flex-col sm:flex-row sm:items-start sm:justify-between' : 'items-start justify-between'}`}>
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-label" style={{ color: 'var(--text-muted)' }}>
              {tb < 0 ? 'Overbudgeted' : 'To budget'}
            </span>
            <span className="text-display tabular-nums" style={{ color: tb < 0 ? 'var(--negative)' : 'var(--text-primary)' }}>
              {money(Math.abs(tb))}
            </span>
            {isFreshMonth && <span className="pt-1 text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>{freshCaption}</span>}
          </div>
          {expenseCategories.length > 0 && !isFreshMonth && (
            <Button
              ref={planButtonRef}
              type="button"
              variant="secondary"
              onClick={() => setPlanningMode('current')}
              className="flex min-h-10 shrink-0 items-center gap-1.5 rounded-2xl px-3.5 text-label"
            >
              <SlidersHorizontal className="h-4 w-4 shrink-0" />
              <span>Plan</span>
            </Button>
          )}
          {isFreshMonth && freshActions}
        </div>
        {!isFreshMonth && (
          <div className="flex flex-col gap-2">
            <ProgressBar ratio={overallRatio} color={overallRatio >= 1 ? 'var(--negative)' : 'var(--budget-ok)'} label="Spent of budgeted this month" />
            <span className="text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
              {money(data.totalSpent)} spent of {money(data.totalBudgeted)} budgeted
            </span>
          </div>
        )}
        <div className="grid grid-cols-3 gap-2">
          {[
            { label: 'Budgeted', value: data.totalBudgeted },
            { label: 'Spent', value: data.totalSpent },
            { label: 'Balance', value: data.totalBalance },
          ].map((s) => (
            <Card key={s.label} variant="subtle" className="flex flex-col gap-0.5 rounded-2xl p-3">
              <span className="text-label" style={{ color: 'var(--text-muted)' }}>{s.label}</span>
              <span className="text-body font-semibold tabular-nums" style={{ color: s.value < 0 ? 'var(--negative)' : undefined }}>
                {formatMoney(s.value / 100, baseCurrency, Math.abs(s.value) >= 1_000_000)}
              </span>
            </Card>
          ))}
        </div>
      </Card>
    </>
  );

  const overspentBanner = (
    <>
      {/* Stays put while filtering (only its action flips) so the filter control never jumps. */}
      {data.overspentCount > 0 && (
        <Button
          type="button"
          onClick={() => setFilter((f) => (f === 'overspent' ? 'all' : 'overspent'))}
          className="press flex items-center gap-3 rounded-3xl p-4 text-left"
          style={{ backgroundColor: 'var(--negative-soft)', color: 'var(--negative)' }}
        >
          <AlertTriangle className="h-5 w-5 shrink-0" />
          <span className="flex-1 text-body font-semibold tabular-nums">
            {data.overspentCount} categor{data.overspentCount === 1 ? 'y is' : 'ies are'} overspent
          </span>
          <span className="shrink-0 text-label">{filter === 'overspent' ? 'Show all' : 'Show'}</span>
        </Button>
      )}
    </>
  );

  const filterControl = (
    <Segmented<Filter>
      ariaLabel="Filter categories"
      surface="surface"
      value={filter}
      onChange={setFilter}
      options={[
        { value: 'all', label: 'All' },
        {
          value: 'overspent',
          label: (
            <span className="tabular-nums">
              Overspent{data.overspentCount ? ` · ${data.overspentCount}` : ''}
            </span>
          ),
        },
        { value: 'available', label: 'Money left' },
      ]}
    />
  );

  const emptyMessage = (
    <>
      {expenseGroups.length === 0 && (
        <p className="py-6 text-center text-body" style={{ color: 'var(--text-muted)' }}>
          {filter === 'overspent' ? 'Nothing overspent this month.' : filter === 'available' ? 'No categories have money left.' : 'No budget categories this month.'}
        </p>
      )}
    </>
  );

  // Phones: each group is a card of category rows that open a sheet.
  const groupCards = (
    <>
      {expenseGroups.map((g) => (
        <section key={g.id} className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between px-1">
            <h2 className="text-heading">{g.name}</h2>
            <span className="text-body font-semibold tabular-nums" style={{ color: g.balance < 0 ? 'var(--negative)' : 'var(--text-muted)' }}>
              {g.balance < 0 ? `${money(-g.balance)} over` : `${money(g.balance)} left`}
            </span>
          </div>
          <div className="flex flex-col rounded-3xl px-4" style={{ backgroundColor: 'var(--bg-surface)' }}>
            {g.visible.map((c, i) => {
              const empty = isEmpty(c);
              const ratio = spentRatio(c.spent, c.balance);
              const over = c.balance < 0;
              const ref = references.byCategory[c.id];
              const emptyCaption = ref?.prevBudgeted && ref.prevBudgeted > 0
                ? `Not budgeted · ${prevMonth ? shortMonth(prevMonth) : 'Last mo'} ${money(ref.prevBudgeted)}`
                : ref?.prevSpent && ref.prevSpent > 0
                  ? `Not budgeted · spent ${money(ref.prevSpent)} in ${prevMonth ? shortMonth(prevMonth) : 'last mo'}`
                  : 'Not budgeted';
              const activeCaption = c.budgeted === 0 && c.spent === 0 && c.balance > 0
                ? `${money(c.balance)} carried over · not budgeted yet`
                : `${money(c.spent)} spent · ${money(c.budgeted)} budgeted${over ? ' · overspent' : ''}`;
              return (
                <Button
                  key={c.id}
                  type="button"
                  onClick={() => setEditingId(c.id)}
                  className="press flex w-full items-center gap-3 py-3 text-left"
                  style={{ borderTop: i === 0 ? 'none' : '1px solid var(--border-subtle)' }}
                >
                  <Tile colorKey={c.name} label={c.name} size={38} />
                  <div className={`flex min-w-0 flex-1 flex-col ${empty ? 'gap-0.5' : 'gap-1.5'}`}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5 truncate text-body">
                        <span className="truncate">{c.name}</span>
                        {c.carryover && <Repeat className="h-3.5 w-3.5 shrink-0" aria-label="Rolls over" style={{ color: 'var(--text-muted)' }} />}
                      </span>
                      <span
                        className="shrink-0 text-body font-semibold tabular-nums"
                        style={{ color: over ? 'var(--negative)' : c.balance === 0 ? 'var(--text-muted)' : 'var(--text-primary)' }}
                      >
                        <span className="sr-only">Balance </span>
                        {over ? `−${money(-c.balance)}` : money(c.balance)}
                      </span>
                    </div>
                    {!empty && <ProgressBar ratio={ratio} color={barColor(c.balance, ratio)} label={`${c.name}: ${Math.round(ratio * 100)}% spent`} />}
                    <span className={`${empty ? 'truncate ' : ''}text-caption tabular-nums`} style={{ color: 'var(--text-muted)' }}>
                      {empty ? emptyCaption : activeCaption}
                    </span>
                  </div>
                </Button>
              );
            })}
            {filter === 'all' && (
              <Button
                type="button"
                onClick={() => setCreating({ kind: 'category', groupId: g.id })}
                className="press flex min-h-12 w-full items-center gap-3 py-3 text-left text-label"
                style={{ borderTop: g.visible.length === 0 ? 'none' : '1px solid var(--border-subtle)', color: 'var(--accent-text)' }}
              >
                <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center">
                  <Plus className="h-4 w-4" />
                </span>
                Add category
              </Button>
            )}
          </div>
        </section>
      ))}
    </>
  );

  const addGroupButton = (
    <>
      {filter === 'all' && (
        <Button
          type="button"
          variant="secondary"
          onClick={() => setCreating({ kind: 'group' })}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl text-body"
        >
          <Plus className="h-4 w-4" />
          Add group
        </Button>
      )}
    </>
  );

  const incomeRows = incomeGroups.flatMap((g) => g.categories).filter((c) => c.spent !== 0);

  const incomeSection = (
    <>
      {filter === 'all' && incomeGroups.length > 0 && (
        wide ? (
          <section aria-label="Income" className="flex flex-col overflow-hidden rounded-3xl" style={{ backgroundColor: 'var(--bg-surface)' }}>
            <div className="flex items-baseline justify-between px-4 py-3">
              <h2 className="text-heading">Income</h2>
              <span className="text-label font-semibold tabular-nums" style={{ color: data.totalIncome > 0 ? 'var(--positive)' : 'var(--text-muted)' }}>
                {money(data.totalIncome)} received
              </span>
            </div>
            {incomeRows.map((c) => (
              <div key={c.id} className="flex items-center gap-2.5 px-4 py-2.5" style={{ borderTop: '1px solid var(--border-subtle)' }}>
                <Tile colorKey={c.name} label={c.name} size={30} />
                <span className="flex-1 truncate text-body">{c.name}</span>
                <span className="text-body font-semibold tabular-nums" style={{ color: 'var(--positive)' }}>
                  {money(c.spent)}
                </span>
              </div>
            ))}
          </section>
        ) : (
          <section className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between px-1">
              <h2 className="text-heading">Income</h2>
              <span className="text-body font-semibold tabular-nums" style={{ color: data.totalIncome > 0 ? 'var(--positive)' : 'var(--text-muted)' }}>
                {money(data.totalIncome)} received
              </span>
            </div>
            {incomeRows.length > 0 && (
              <div className="flex flex-col rounded-3xl px-4" style={{ backgroundColor: 'var(--bg-surface)' }}>
                {incomeRows.map((c, i) => (
                  <div key={c.id} className="flex items-center gap-3 py-3" style={{ borderTop: i === 0 ? 'none' : '1px solid var(--border-subtle)' }}>
                    <Tile colorKey={c.name} label={c.name} size={38} />
                    <span className="flex-1 truncate text-body">{c.name}</span>
                    <span className="text-body font-semibold tabular-nums" style={{ color: 'var(--positive)' }}>
                      {money(c.spent)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )
      )}
    </>
  );

  const creatingSheet = (
    <>
      {creating && (
        <NewBudgetItemSheet
          key={creating.kind === 'category' ? `category:${creating.groupId}` : 'group'}
          item={creating}
          groups={groupOptions}
          onClose={() => setCreating(null)}
          onCreated={handleCreated}
        />
      )}
    </>
  );

  const categoryHistoryFor = (categoryId: string) =>
    hist ? { months: hist.months, points: hist.months.map((_, i) => hist.categories[categoryId]?.[i] ?? null) } : undefined;

  const narrowBudgetContent = (
    <div className="flex flex-col gap-5">
      {monthNav}
      <div ref={contentRef} className="flex flex-col gap-5" style={{ opacity: stale ? 0.55 : 1, pointerEvents: stale ? 'none' : undefined, transition: 'opacity 150ms' }} aria-busy={stale || undefined}>
        {summaryCard}
        {overspentBanner}
        {filterControl}
        {emptyMessage}
        {groupCards}
        {addGroupButton}
        {incomeSection}
      </div>

      {editing && (
        <BudgetCategorySheet
          budgetId={budgetId}
          history={categoryHistoryFor(editing.category.id)}
          key={editing.category.id}
          category={editing.category}
          groupName={editing.groupName}
          data={data}
          monthName={monthLabel(month)}
          baseCurrency={baseCurrency}
          accounts={accounts}
          categories={categories}
          payees={payees}
          onClose={closeEditor}
          onSaved={handleSaved}
          onTransactionChanged={onChanged}
        />
      )}

      {creatingSheet}
    </div>
  );

  if (planningMode) {
    return renderPage(
      <BudgetPlanController
        key={`${data.month}:${planningMode}`}
        data={data}
        references={references}
        initialMode={planningMode}
        onDirtyChange={handlePlanDirtyChange}
        onClose={closePlanning}
        onSaved={handlePlanSaved}
        onPartialSave={reloadAfterEdit}
      >
        {(plan) =>
          wide ? (
            <DesktopPlanWorkspace
              data={data}
              monthName={monthLabel(month)}
              baseCurrency={baseCurrency}
              references={references}
              history={hist}
              plan={plan}
              active={active}
              monthNav={monthNav}
              stale={stale}
              pendingAction={pendingPlanAction}
              onClearPendingAction={clearPendingPlanAction}
              onClose={closePlanning}
            />
          ) : (
            <>
              {narrowBudgetContent}
              <PlanMonthSheet
                data={data}
                monthName={monthLabel(month)}
                baseCurrency={baseCurrency}
                references={references}
                plan={plan}
                onClose={closePlanning}
              />
            </>
          )
        }
      </BudgetPlanController>
    );
  }

  if (wide) {
    const muted = { color: 'var(--text-muted)' };
    // Columns: category, budgeted, spent, balance, [bar when there's room], last 3 months.
    const cols =
      'grid grid-cols-[minmax(0,1fr)_5.5rem_5.5rem_5.5rem_3.5rem] items-center gap-3 @min-[40rem]:grid-cols-[minmax(0,1fr)_5.5rem_5.5rem_5.5rem_6rem_3.5rem]';
    const signed = (cents: number) => (cents < 0 ? `−${money(-cents)}` : money(cents));

    /** Spending in the three months before this one; red where the month ended overspent. Details are in the panel's chart. */
    const lastThree = (id: string) => {
      // The history window can trail the month on screen briefly while it refreshes, so pick by month, not position.
      const idx = hist ? hist.months.map((m, i) => (m < data.month ? i : -1)).filter((i) => i >= 0).slice(-3) : [];
      if (!hist || idx.length === 0) return <span />;
      const pts = idx.map((i) => ({ m: hist.months[i], p: hist.categories[id]?.[i] ?? null }));
      const scale = Math.max(1, ...pts.map(({ p }) => Math.max(p?.spent ?? 0, p?.budgeted ?? 0)));
      return (
        <span
          aria-hidden="true"
          title={pts.map(({ m, p }) => `${shortMonth(m)}: ${p ? `${money(p.spent)} of ${money(p.budgeted)}${p.balance < 0 ? ', overspent' : ''}` : 'no data'}`).join(' · ')}
          className="flex h-5 items-end gap-1"
        >
          {pts.map(({ m, p }) => (
            <span
              key={m}
              className="w-1.5 rounded-sm"
              style={{
                height: `${p && p.spent > 0 ? Math.max(15, (p.spent / scale) * 100) : 15}%`,
                // Same rule as the panel's chart; the row's amber "nearly out" only means something for this month.
                backgroundColor: historyBarColor(p),
              }}
            />
          ))}
        </span>
      );
    };

    return renderPage(
      <div className="grid grid-cols-[minmax(0,1fr)_23rem] items-start gap-8">
        <div className="flex min-w-0 flex-col gap-5">
          {monthNav}
          <div ref={contentRef} className="flex min-w-0 flex-col gap-5" style={{ opacity: stale ? 0.55 : 1, pointerEvents: stale ? 'none' : undefined, transition: 'opacity 150ms' }} aria-busy={stale || undefined}>
          {summaryCard}
          {overspentBanner}
          {filterControl}
          {emptyMessage}
          {expenseGroups.length > 0 && (
            <div className="@container flex flex-col gap-2">
              <div aria-hidden="true" className={`${cols} px-4 text-caption`} style={muted}>
                <span>Category</span>
                <span className="text-right">Budgeted</span>
                <span className="text-right">Spent</span>
                <span className="text-right">Balance</span>
                <span className="hidden @min-[40rem]:block" />
                <span>Last 3 mo</span>
              </div>
              <div className="flex flex-col gap-4">
                {expenseGroups.map((g) => (
                  <section key={g.id} aria-label={g.name} className="flex flex-col overflow-hidden rounded-3xl" style={{ backgroundColor: 'var(--bg-surface)' }}>
                    <div className={`${cols} px-4 py-3`}>
                      <h2 className="truncate text-heading">{g.name}</h2>
                      <span className="text-right text-label tabular-nums" style={muted}>
                        <span className="sr-only">Budgeted </span>
                        {money(g.budgeted)}
                      </span>
                      <span className="text-right text-label tabular-nums" style={muted}>
                        <span className="sr-only">Spent </span>
                        {money(g.spent)}
                      </span>
                      <span className="text-right text-label tabular-nums" style={{ color: g.balance < 0 ? 'var(--negative)' : 'var(--text-muted)' }}>
                        <span className="sr-only">Balance </span>
                        {signed(g.balance)}
                      </span>
                    </div>
                    {g.visible.map((c) => {
                      const ratio = spentRatio(c.spent, c.balance);
                      const selected = c.id === editingId;
                      return (
                        <Button
                          key={c.id}
                          type="button"
                          onClick={() => setEditingId(c.id)}
                          aria-current={selected ? 'true' : undefined}
                          className={`${cols} w-full px-4 py-2.5 text-left transition-colors duration-150 ${selected ? '' : 'hover:bg-[var(--bg-hover)]'}`}
                          style={{ borderTop: '1px solid var(--border-subtle)', backgroundColor: selected ? 'var(--accent-soft)' : undefined }}
                        >
                          <span className="flex min-w-0 items-center gap-2.5">
                            <Tile colorKey={c.name} label={c.name} size={30} />
                            <span className="truncate text-body">{c.name}</span>
                            {c.carryover && <Repeat className="h-3.5 w-3.5 shrink-0" aria-label="Rolls over" style={muted} />}
                          </span>
                          <span className="text-right text-body tabular-nums"><span className="sr-only">Budgeted </span>{money(c.budgeted)}</span>
                          <span className="text-right text-body tabular-nums"><span className="sr-only">Spent </span>{money(c.spent)}</span>
                          <span
                            className="text-right text-body font-semibold tabular-nums"
                            style={{ color: c.balance < 0 ? 'var(--negative)' : c.balance === 0 ? 'var(--text-muted)' : 'var(--text-primary)' }}
                          >
                            <span className="sr-only">Balance </span>{signed(c.balance)}{c.balance < 0 && <span className="sr-only">, overspent</span>}
                          </span>
                          <span className="hidden @min-[40rem]:block">
                            <ProgressBar ratio={ratio} color={barColor(c.balance, ratio)} label={`${c.name}: ${Math.round(ratio * 100)}% spent`} />
                          </span>
                          {lastThree(c.id)}
                        </Button>
                      );
                    })}
                    {filter === 'all' && (
                      <Button
                        type="button"
                        onClick={() => setCreating({ kind: 'category', groupId: g.id })}
                        className="flex min-h-11 w-full items-center gap-2 px-4 text-left text-label transition-colors duration-150 hover:bg-[var(--bg-hover)]"
                        style={{ borderTop: '1px solid var(--border-subtle)', color: 'var(--accent-text)' }}
                      >
                        <Plus className="h-4 w-4" />
                        Add category
                      </Button>
                    )}
                  </section>
                ))}
              </div>
            </div>
          )}
          {addGroupButton}
          {incomeSection}
          </div>
        </div>

        <div className="sticky top-6">
          {editing ? (
            <BudgetCategorySheet
              budgetId={budgetId}
              inline
              history={categoryHistoryFor(editing.category.id)}
              key={editing.category.id}
              category={editing.category}
              groupName={editing.groupName}
              data={data}
              monthName={monthLabel(month)}
              baseCurrency={baseCurrency}
              accounts={accounts}
              categories={categories}
              payees={payees}
              onClose={closeEditor}
              onSaved={handleSaved}
              onTransactionChanged={onChanged}
            />
          ) : (
            <div className="flex flex-col items-center gap-2 rounded-3xl border border-dashed px-6 py-12 text-center" style={{ borderColor: 'var(--border-strong)', color: 'var(--text-muted)' }}>
              <PiggyBank className="h-6 w-6" />
              <p className="text-body">No category selected</p>
            </div>
          )}
        </div>
        {creatingSheet}
      </div>
    );
  }
  return renderPage(narrowBudgetContent);
}
