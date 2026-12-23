import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarClock, ChevronDown, GripVertical } from 'lucide-react';
import type { ActualAccount, ActualCategory, ActualPayee, RecentTransaction } from '@shared/types';
import { formatTransactionCategory } from '@shared/splits';
import { apiFetch } from '../lib/api';
import { friendlyDate, localISODate } from '../lib/recent';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useFinancialValues } from '../lib/valueVisibility';
import { Tile } from '../components/Tile';
import { EditTransactionSheet } from '../components/EditTransactionSheet';
import { SplitBreakdown, SplitToggleButton } from '../components/SplitBreakdown';
import { Button } from '@client/components/ui/button';
import { Badge } from '@client/components/ui/badge';
import { Card } from '@client/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@client/components/ui/collapsible';
import { Skeleton } from '@client/components/ui/skeleton';

const muted = { color: 'var(--text-muted)' };
/** History loads in chunks of this many months, starting with the current month. */
const CHUNK_MONTHS = 3;

/** First day of the month `months - 1` months before this one, e.g. months=3 in November → 1 September. */
function windowStart(months: number): string {
  const now = new Date();
  return localISODate(new Date(now.getFullYear(), now.getMonth() - (months - 1), 1));
}

function monthYear(iso: string): string {
  const [y, m] = iso.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-SG', { month: 'short', year: 'numeric' });
}

function longDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric' });
}

interface AccountPageProps {
  account: ActualAccount;
  accounts: ActualAccount[];
  categories: ActualCategory[];
  payees: ActualPayee[];
  baseCurrency: string;
  dataVersion: number;
  onChanged: (message: string) => void;
}

/** One account's balance and transaction history, newest first. Rows open the transaction editor and can be rearranged within each day. */
export function AccountPage({ account, accounts, categories, payees, baseCurrency, dataVersion, onChanged }: AccountPageProps) {
  const { formatMoney, formatSignedMoney } = useFinancialValues();
  const finePointer = useMediaQuery('(pointer: fine)');
  const [months, setMonths] = useState(CHUNK_MONTHS);
  const [txs, setTxs] = useState<RecentTransaction[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  /** Set when "Show earlier" found nothing in the months it added. */
  const [emptyRange, setEmptyRange] = useState<string | null>(null);
  const [editTx, setEditTx] = useState<RecentTransaction | null>(null);
  const [expandedSplits, setExpandedSplits] = useState<ReadonlySet<string>>(() => new Set());
  const [futureOpen, setFutureOpen] = useState(false);
  const editTrigger = useRef<HTMLElement | null>(null);
  const countBeforeEarlier = useRef<number | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    setFutureOpen(false);
  }, [account.id]);

  // Drag-and-drop reordering within a date group
  const [draggingTx, setDraggingTx] = useState<{ id: string; date: string } | null>(null);
  const [dropSlot, setDropSlot] = useState<{ id: string; position: 'before' | 'after' } | null>(null);

  const since = windowStart(months);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    apiFetch<{ transactions: RecentTransaction[] }>(`/api/accounts/${encodeURIComponent(account.id)}/transactions?since=${windowStart(months)}`)
      .then((res) => {
        if (cancelled) return;
        setTxs(res.transactions);
        if (countBeforeEarlier.current !== null) {
          // "Show earlier" added the CHUNK_MONTHS months before the previous start; say so if they were empty.
          const nothingAdded = res.transactions.length <= countBeforeEarlier.current;
          setEmptyRange(nothingAdded ? `${monthYear(windowStart(months))} and ${monthYear(windowStart(months - CHUNK_MONTHS + 1))}` : null);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Couldn't load transactions");
      })
      .finally(() => {
        if (cancelled) return;
        countBeforeEarlier.current = null;
        setLoadingEarlier(false);
      });
    return () => {
      cancelled = true;
    };
  }, [account.id, months, dataVersion, retry]);

  function showEarlier() {
    countBeforeEarlier.current = txs?.length ?? 0;
    setLoadingEarlier(true);
    setMonths((m) => m + CHUNK_MONTHS);
  }

  function reorderDay(date: string, sourceId: string, targetId: string, position: 'before' | 'after') {
    if (!txs || sourceId === targetId) return;
    const dayItems = txs.filter((t) => t.date === date);
    const fromIdx = dayItems.findIndex((t) => t.id === sourceId);
    if (fromIdx < 0) return;

    const remaining = dayItems.filter((t) => t.id !== sourceId);
    const targetIdx = remaining.findIndex((t) => t.id === targetId);
    if (targetIdx < 0) return;
    const insertAt = position === 'after' ? targetIdx + 1 : targetIdx;
    const reorderedDay = [...remaining.slice(0, insertAt), dayItems[fromIdx], ...remaining.slice(insertAt)];

    // No-op if order didn't actually change.
    if (reorderedDay.every((t, i) => t.id === dayItems[i].id)) return;

    const prevTxs = txs;
    let dayCursor = 0;
    const nextTxs = txs.map((t) => (t.date === date ? reorderedDay[dayCursor++] : t));
    setTxs(nextTxs);

    void apiFetch(`/api/accounts/${encodeURIComponent(account.id)}/transactions/order`, {
      method: 'PUT',
      body: JSON.stringify({ date, transactionIds: reorderedDay.map((t) => t.id) }),
    }).catch(() => {
      setTxs(prevTxs);
    });
  }

  function nudgeInDay(date: string, txId: string, delta: -1 | 1) {
    if (!txs) return;
    const dayItems = txs.filter((t) => t.date === date);
    const idx = dayItems.findIndex((t) => t.id === txId);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= dayItems.length) return;
    reorderDay(date, txId, dayItems[nextIdx].id, delta < 0 ? 'before' : 'after');
  }

  const { futureDays, futureCount, futureTotal, days } = useMemo(() => {
    const today = localISODate();
    const futureMap = new Map<string, RecentTransaction[]>();
    const pastMap = new Map<string, RecentTransaction[]>();
    let upcomingCount = 0;
    let upcomingCents = 0;
    for (const t of txs ?? []) {
      if (t.date > today) {
        upcomingCount += 1;
        upcomingCents += t.amount;
        futureMap.set(t.date, [...(futureMap.get(t.date) ?? []), t]);
      } else {
        pastMap.set(t.date, [...(pastMap.get(t.date) ?? []), t]);
      }
    }
    const groupedFuture = [...futureMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, items]) => ({ date, items, total: items.reduce((s, t) => s + t.amount, 0) / 100 }));
    const groupedPast = [...pastMap.entries()].map(([date, items]) => ({
      date,
      items,
      total: items.reduce((s, t) => s + t.amount, 0) / 100,
    }));
    return {
      futureDays: groupedFuture,
      futureCount: upcomingCount,
      futureTotal: upcomingCents / 100,
      days: groupedPast,
    };
  }, [txs]);
  const hasReorderablePastDay = finePointer && days.some((d) => d.items.length > 1);
  const hasReorderableFutureDay = finePointer && futureDays.some((d) => d.items.length > 1);

  const balance = (account.workingBalance ?? 0) / 100;
  const stats = [
    { label: 'Cleared', value: formatMoney((account.clearedBalance ?? 0) / 100, baseCurrency) },
    { label: 'Uncleared', value: formatMoney((account.unclearedBalance ?? 0) / 100, baseCurrency) },
  ];

  function renderDayGroup(
    d: { date: string; items: RecentTransaction[]; total: number },
    hasReorderableDay: boolean,
    insideCard = false,
  ) {
    const canReorderDay = finePointer && d.items.length > 1;
    return (
      <div key={d.date} className="flex flex-col">
        <div className={`mb-1 flex items-baseline justify-between ${insideCard ? 'px-2' : ''}`}>
          <h2 className={insideCard ? 'text-label font-semibold' : 'text-heading'} style={insideCard ? { color: 'var(--text-secondary)' } : undefined}>
            {friendlyDate(d.date)}
          </h2>
          <span className={`${insideCard ? 'text-caption' : 'text-body'} tabular-nums`} style={muted}>
            {formatSignedMoney(d.total, baseCurrency)}
          </span>
        </div>
        {d.items.map((t) => {
          const category = formatTransactionCategory(t);
          const subCount = t.subtransactions?.length ?? 0;
          const isExpanded = subCount > 0 && expandedSplits.has(t.id);
          const splitListId = `acct-split-${t.id}`;
          const isDragging = draggingTx?.id === t.id;
          const showBefore = dropSlot?.id === t.id && dropSlot.position === 'before' && draggingTx?.id !== t.id;
          const showAfter = dropSlot?.id === t.id && dropSlot.position === 'after' && draggingTx?.id !== t.id;

          const toggleSplit = () => {
            setExpandedSplits((prev) => {
              const next = new Set(prev);
              if (next.has(t.id)) next.delete(t.id);
              else next.add(t.id);
              return next;
            });
          };

          return (
            <div
              key={t.id}
              draggable={canReorderDay}
              onDragStart={(e) => {
                if (!canReorderDay) return;
                setDraggingTx({ id: t.id, date: d.date });
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', t.id);
              }}
              onDragOver={(e) => {
                if (!draggingTx || draggingTx.date !== d.date || draggingTx.id === t.id) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                const rect = e.currentTarget.getBoundingClientRect();
                const pos = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                if (dropSlot?.id !== t.id || dropSlot.position !== pos) {
                  setDropSlot({ id: t.id, position: pos });
                }
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null) && dropSlot?.id === t.id) {
                  setDropSlot(null);
                }
              }}
              onDrop={(e) => {
                if (!draggingTx || draggingTx.date !== d.date) return;
                e.preventDefault();
                const sourceId = e.dataTransfer.getData('text/plain') || draggingTx.id;
                const pos = dropSlot?.id === t.id ? dropSlot.position : 'before';
                setDraggingTx(null);
                setDropSlot(null);
                reorderDay(d.date, sourceId, t.id, pos);
              }}
              onDragEnd={() => {
                setDraggingTx(null);
                setDropSlot(null);
              }}
              className="group relative flex flex-col rounded-2xl transition-colors duration-150 hover:bg-[var(--bg-hover)]"
              style={{ opacity: isDragging ? 0.45 : 1 }}
            >
              {showBefore && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-2 top-0 h-0.5 rounded-full"
                  style={{ backgroundColor: 'var(--accent)' }}
                />
              )}
              <div className="flex items-center">
                {canReorderDay ? (
                  <Button
                    type="button"
                    aria-label={`Reorder ${t.payeeName} (use Up or Down arrows)`}
                    title="Drag to reorder"
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        nudgeInDay(d.date, t.id, -1);
                      } else if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        nudgeInDay(d.date, t.id, 1);
                      }
                    }}
                    className="flex h-8 min-h-0 w-6 min-w-0 shrink-0 cursor-grab items-center justify-center rounded-lg opacity-30 transition-opacity duration-150 hover:opacity-80 focus-visible:opacity-100 group-hover:opacity-75 active:cursor-grabbing"
                    style={muted}
                  >
                    <GripVertical className="h-4 w-4" />
                  </Button>
                ) : hasReorderableDay ? (
                  <span aria-hidden="true" className="w-6 shrink-0" />
                ) : null}
                <Button
                  type="button"
                  onClick={(event) => {
                    editTrigger.current = event.currentTarget;
                    setEditTx(t);
                  }}
                  className={`press flex min-w-0 flex-1 items-center gap-3 py-2 text-left ${hasReorderableDay ? 'pl-1' : 'pl-2'} ${subCount > 0 ? 'pr-1' : 'pr-2'}`}
                  title="Edit transaction"
                >
                  <Tile colorKey={t.categoryName || t.subtransactions?.[0]?.categoryName || t.payeeName} label={t.payeeName} transfer={t.isTransfer} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-body">{t.payeeName}</span>
                    <span className="truncate text-caption" style={muted}>
                      {[category, t.notes || null, t.cleared === false ? 'uncleared' : null].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  {subCount === 0 && (
                    <span className="shrink-0 text-body font-semibold tabular-nums" style={{ color: t.amount > 0 ? 'var(--positive)' : 'var(--text-primary)' }}>
                      {formatSignedMoney(t.amount / 100, baseCurrency)}
                    </span>
                  )}
                </Button>
                {subCount > 0 && (
                  <>
                    <SplitToggleButton
                      count={subCount}
                      expanded={isExpanded}
                      onToggle={toggleSplit}
                      controlsId={splitListId}
                      compact
                    />
                    <Button
                      type="button"
                      onClick={(event) => {
                        editTrigger.current = event.currentTarget;
                        setEditTx(t);
                      }}
                      aria-label={`Edit ${t.payeeName}`}
                      className="press shrink-0 py-2 pl-2 pr-2 text-right text-body font-semibold tabular-nums"
                      style={{ color: t.amount > 0 ? 'var(--positive)' : 'var(--text-primary)' }}
                    >
                      {formatSignedMoney(t.amount / 100, baseCurrency)}
                    </Button>
                  </>
                )}
              </div>
              {isExpanded && t.subtransactions && (
                <SplitBreakdown
                  id={splitListId}
                  subtransactions={t.subtransactions}
                  parentPayeeName={t.payeeName}
                  baseCurrency={baseCurrency}
                  indentClass={hasReorderableDay ? 'pl-[4.75rem]' : 'pl-[3.75rem]'}
                  className="pr-2 pb-1"
                />
              )}
              {showAfter && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-2 bottom-0 h-0.5 rounded-full"
                  style={{ backgroundColor: 'var(--accent)' }}
                />
              )}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    // Phones: summary above the history. Wide screens: history in the main column, summary in a rail.
    <div className="flex flex-col gap-6 xl:grid xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start xl:gap-8">
      <Card as="section" variant="flat" aria-label="Balance" className="flex flex-col gap-3 rounded-3xl p-5 pb-2.5 xl:sticky xl:top-8 xl:col-start-2 xl:row-start-1">
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <span className="text-label" style={muted}>
              Balance
            </span>
            <span className="text-display tabular-nums" style={{ color: balance < 0 ? 'var(--negative)' : 'var(--text-primary)' }}>
              {formatMoney(balance, baseCurrency)}
            </span>
          </div>
          <Badge className="px-2.5 py-1 text-caption font-bold" style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}>
            {account.offbudget ? 'Off budget' : 'On budget'}
          </Badge>
        </div>
        {/* Rows rather than tiles: full amounts don't fit three across in a phone-width column. */}
        <dl className="flex flex-col">
          {stats.map((s) => (
            <div key={s.label} className="flex items-baseline justify-between gap-3 border-t py-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
              <dt className="text-body" style={muted}>
                {s.label}
              </dt>
              <dd className="text-body font-semibold tabular-nums">{s.value}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <section aria-label="Transactions" className="flex flex-col gap-4 xl:col-start-1 xl:row-start-1">
        {error && (
          <Card variant="flat" className="flex flex-col items-center gap-3 rounded-3xl p-6 text-center">
            <p className="text-body font-semibold" style={{ color: 'var(--negative)' }}>
              {error}
            </p>
            <Button type="button" onClick={() => setRetry((n) => n + 1)} variant="secondary" className="rounded-xl px-4 py-2 text-label">
              Retry
            </Button>
          </Card>
        )}

        {!txs && !error && (
          <div className="flex flex-col gap-2" aria-busy="true">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-14 rounded-2xl" />
            ))}
          </div>
        )}

        {txs && txs.length === 0 && (
          <p className="py-6 text-center text-body" style={muted}>
            No transactions since {longDate(since)}.
          </p>
        )}

        {futureCount > 0 && (
          <Card variant="flat" className="overflow-hidden rounded-3xl">
            <Collapsible open={futureOpen} onOpenChange={setFutureOpen}>
              <CollapsibleTrigger asChild>
                <Button
                  type="button"
                  className="press flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors duration-150 [@media(hover:hover)]:hover:bg-[var(--bg-hover)]"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <CalendarClock className="h-4 w-4 shrink-0" style={muted} aria-hidden="true" />
                    <span className="text-body font-semibold" style={{ color: 'var(--text-primary)' }}>
                      Future
                    </span>
                    <Badge
                      className="px-2 py-0.5 text-caption font-semibold tabular-nums"
                      style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                    >
                      {futureCount}
                    </Badge>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span
                      className="text-body font-semibold tabular-nums"
                      style={{ color: futureTotal > 0 ? 'var(--positive)' : 'var(--text-primary)' }}
                    >
                      {formatSignedMoney(futureTotal, baseCurrency)}
                    </span>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 transition-transform duration-200 ${futureOpen ? 'rotate-180' : ''}`}
                      style={muted}
                      aria-hidden="true"
                    />
                  </span>
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div
                  className="flex flex-col gap-3 border-t px-2 pb-2 pt-3"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {futureDays.map((d) => renderDayGroup(d, hasReorderableFutureDay, true))}
                </div>
              </CollapsibleContent>
            </Collapsible>
          </Card>
        )}

        {days.map((d) => renderDayGroup(d, hasReorderablePastDay))}

        {txs && (
          <div className="flex flex-col items-center gap-2 pt-2">
            <span className="text-caption" style={muted}>
              {emptyRange ? `Nothing between ${emptyRange}.` : `Showing since ${longDate(since)}`}
            </span>
            <Button type="button" variant="secondary" disabled={loadingEarlier} onClick={showEarlier} className="h-11 rounded-2xl px-5 text-label disabled:opacity-50">
              {loadingEarlier ? 'Loading…' : 'Show earlier'}
            </Button>
          </div>
        )}
      </section>

      {editTx && (
        <EditTransactionSheet
          key={editTx.id}
          transaction={editTx}
          accounts={accounts}
          categories={categories}
          payees={payees}
          baseCurrency={baseCurrency}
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
      )}
    </div>
  );
}
