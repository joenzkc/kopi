import { useFinancialValues } from '../lib/valueVisibility';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  ChevronRight,
  Play,
  Plus,
  Repeat,
  Trash2,
  Zap,
} from 'lucide-react';
import type { ActualAccount, ActualPayee, EnrichedSchedule, RecurConfig } from '@shared/types';
import { apiFetch, formatDueBadge } from '../lib/api';
import { peekLaunchCache } from '../lib/launchCache';
import { friendlyDate, localISODate } from '../lib/recent';
import { normalizePayeeName, uniquePayees } from '../lib/payees';
import { WIDE_QUERY, useMediaQuery } from '../lib/useMediaQuery';
import { ConfirmDialog, Sheet } from '../components/Sheet';
import { SwipeRow } from '../components/SwipeRow';
import { Tile } from '../components/Tile';
import { BillsSummaryPanel, type BillsSummaryData } from '../components/bills/BillsSummaryPanel';
import { BillEditorForm, BillEditorPanel, type BillFieldErrors, type BillPreset } from '../components/bills/BillEditorForm';
import { Button } from '@client/components/ui/button';
import { Badge } from '@client/components/ui/badge';
import { Card } from '@client/components/ui/card';
import { Skeleton } from '@client/components/ui/skeleton';
import { Segmented } from '@client/components/ui/segmented';
import type { ToastAction } from '@client/components/ui/toast';

interface SchedulesPageProps {
  accounts: ActualAccount[];
  payees: ActualPayee[];
  baseCurrency: string;
  active?: boolean;
  onToast: (msg: string, tone?: 'success' | 'error', privateMessage?: string, action?: ToastAction) => void;
  refreshTrigger: number;
  dataVersion: number;
  /** Open this bill's edit panel/sheet once schedules have loaded (Home's Coming up). `nonce` makes repeat taps count. */
  openRequest?: { id: string; nonce: number } | null;
}

interface SchedulesRes {
  schedules: EnrichedSchedule[];
  summary: BillsSummaryData;
}

type BillTab = 'upcoming' | 'all' | 'completed';

export function SchedulesPage({
  accounts,
  payees,
  baseCurrency,
  active = true,
  onToast,
  openRequest,
  refreshTrigger,
  dataVersion,
}: SchedulesPageProps) {
  const { formatSignedMoney } = useFinancialValues();
  const wide = useMediaQuery(WIDE_QUERY);

  // After a cold start, open on what was shown last time; load() replaces it moments later.
  const [data, setData] = useState<SchedulesRes | null>(() => peekLaunchCache<SchedulesRes>('/api/schedules')?.data ?? null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hiddenBills, setHiddenBills] = useState<ReadonlySet<string>>(() => new Set());
  const [deleteCandidate, setDeleteCandidate] = useState<EnrichedSchedule | null>(null);
  const [postCandidate, setPostCandidate] = useState<EnrichedSchedule | null>(null);
  const [posting, setPosting] = useState(false);
  const [tab, setTab] = useState<BillTab>('upcoming');

  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<EnrichedSchedule | null>(null);
  const [name, setName] = useState('');
  const [direction, setDirection] = useState<'expense' | 'income'>('expense');
  const [amount, setAmount] = useState('');
  const [accountId, setAccountId] = useState('');
  const [payeeName, setPayeeName] = useState('');
  const [preset, setPreset] = useState<BillPreset>('monthly');
  const [startDate, setStartDate] = useState(localISODate);
  const [postsTransaction, setPostsTransaction] = useState(true);
  const [skipWeekend, setSkipWeekend] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<BillFieldErrors>({});
  const [initialForm, setInitialForm] = useState('');
  const formState = JSON.stringify([name, direction, amount, accountId, payeeName, preset, startDate, postsTransaction, skipWeekend]);
  const accountField = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<SchedulesRes>('/api/schedules');
      setData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load bills');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshTrigger, dataVersion]);

  const handledRequest = useRef<number | null>(null);
  useEffect(() => {
    if (!openRequest || !data || handledRequest.current === openRequest.nonce) return;
    handledRequest.current = openRequest.nonce;
    const s = data.schedules.find((x) => x.id === openRequest.id);
    if (s) openEdit(s);
    // openEdit only sets form state, so it isn't a dependency.
  }, [openRequest, data]);

  function populateForm(s: EnrichedSchedule | null) {
    const nextName = s?.name || '';
    const nextDirection = s && s.amountCents >= 0 ? 'income' : 'expense';
    const nextAmount = s ? (Math.abs(s.amountCents) / 100).toFixed(2) : '';
    const nextAccount = s ? s.account || '' : accounts.find((a) => !a.offbudget)?.id || accounts[0]?.id || '';
    const nextPayee = s?.payeeName || '';
    let nextPreset: BillPreset = 'monthly';
    let nextDate = localISODate();
    let nextSkipWeekend = false;
    if (typeof s?.date === 'string') {
      nextPreset = 'once';
      nextDate = s.date;
    } else if (s?.date) {
      if (s.date.frequency === 'weekly') nextPreset = s.date.interval === 2 ? 'biweekly' : 'weekly';
      else if (s.date.frequency === 'yearly') nextPreset = 'yearly';
      nextDate = s.date.start || s.next_date || nextDate;
      nextSkipWeekend = Boolean(s.date.skipWeekend);
    }
    const nextPosts = s ? Boolean(s.posts_transaction) : true;
    setEditing(s);
    setName(nextName);
    setDirection(nextDirection);
    setAmount(nextAmount);
    setAccountId(nextAccount);
    setPayeeName(nextPayee);
    setPreset(nextPreset);
    setStartDate(nextDate);
    setPostsTransaction(nextPosts);
    setSkipWeekend(nextSkipWeekend);
    setFieldErrors({});
    setInitialForm(JSON.stringify([nextName, nextDirection, nextAmount, nextAccount, nextPayee, nextPreset, nextDate, nextPosts, nextSkipWeekend]));
    setEditorOpen(true);
  }

  function openCreate() {
    populateForm(null);
  }
  function openEdit(s: EnrichedSchedule) {
    populateForm(s);
  }
  function closeEditor() {
    if (saving) return;
    setEditorOpen(false);
    setEditing(null);
  }

  function buildDatePayload(): string | RecurConfig {
    if (preset === 'once') return startDate;
    return {
      frequency: preset === 'biweekly' ? 'weekly' : preset,
      interval: preset === 'biweekly' ? 2 : 1,
      start: startDate,
      endMode: 'never',
      ...(skipWeekend ? { skipWeekend: true, weekendSolveMode: 'before' as const } : {}),
    };
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const amtNum = Number(amount);
    const amountInput = document.getElementById('bill-amount') as HTMLInputElement | null;
    const errors: BillFieldErrors = {};
    if (!name.trim()) errors.name = 'Enter a bill name';
    if (!Number.isFinite(amtNum) || amtNum < 0.01 || amountInput?.validity.stepMismatch) {
      errors.amount = 'Enter an amount of at least 0.01 with up to two decimal places';
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) errors.date = 'Choose a valid date';
    if (!accountId) errors.account = 'Select an account';
    setFieldErrors(errors);
    const firstError = (['name', 'amount', 'date', 'account'] as const).find((field) => errors[field]);
    if (firstError) {
      requestAnimationFrame(() => {
        if (firstError === 'account') accountField.current?.querySelector('button')?.focus();
        else document.getElementById(`bill-${firstError}`)?.focus();
      });
      return;
    }

    setSaving(true);
    try {
      const signedAmount = direction === 'expense' ? -Math.abs(amtNum) : Math.abs(amtNum);
      const matchedPayee = uniquePayees(payees).find((p) => normalizePayeeName(p.name) === normalizePayeeName(payeeName));
      const payload = {
        name: name.trim() || payeeName.trim() || 'Bill',
        account: accountId,
        payee: matchedPayee ? matchedPayee.id : null,
        payeeName: !matchedPayee && payeeName.trim() ? payeeName.trim() : undefined,
        amount: signedAmount,
        amountOp: 'is' as const,
        posts_transaction: postsTransaction,
        date: buildDatePayload(),
      };

      if (editing) {
        await apiFetch(`/api/schedules/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        onToast(`Updated "${payload.name}"`);
      } else {
        await apiFetch('/api/schedules', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onToast(`Created bill "${payload.name}"`);
      }
      setEditorOpen(false);
      setEditing(null);
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save bill', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function confirmPostNow(s: EnrichedSchedule) {
    if (posting) return;
    setPosting(true);
    try {
      const result = await apiFetch<{
        alreadyPosted?: boolean;
        early?: boolean;
        nextDate?: string | null;
      }>(`/api/schedules/${s.id}/post-now`, { method: 'POST' });
      const label = s.name || s.payeeName || 'Untitled bill';
      onToast(
        result.alreadyPosted
          ? `"${label}" is already paid`
          : result.early && result.nextDate
            ? `Posted "${label}" for today (next due ${friendlyDate(result.nextDate)})`
            : result.early
              ? `Posted "${label}" for today`
              : `Posted "${label}" to Actual`,
      );
      setPostCandidate(null);
      if (editing?.id === s.id) {
        setEditorOpen(false);
        setEditing(null);
      }
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to post transaction', 'error');
    } finally {
      setPosting(false);
    }
  }

  function setBillHidden(id: string, hidden: boolean) {
    setHiddenBills((prev) => {
      const next = new Set(prev);
      if (hidden) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function handleDelete(s: EnrichedSchedule) {
    setBillHidden(s.id, true);
    if (editing?.id === s.id) {
      setEditorOpen(false);
      setEditing(null);
    }
    onToast('Bill deleted', 'success', undefined, {
      label: 'Undo',
      onClick: () => setBillHidden(s.id, false),
      onLapse: () => void commitDelete(s),
    });
  }

  async function commitDelete(s: EnrichedSchedule) {
    try {
      await apiFetch(`/api/schedules/${s.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to delete bill', 'error');
    } finally {
      setBillHidden(s.id, false);
    }
  }

  const visibleSchedules = useMemo(
    () => (data?.schedules || []).filter((s) => !hiddenBills.has(s.id)),
    [data, hiddenBills],
  );

  const tabCounts = useMemo(() => {
    let upcoming = 0;
    let all = 0;
    let completed = 0;
    for (const s of visibleSchedules) {
      if (s.completed) {
        completed += 1;
      } else {
        all += 1;
        if (s.status !== 'paid' && (s.daysUntilNext === null || s.daysUntilNext <= 31)) {
          upcoming += 1;
        }
      }
    }
    return { upcoming, all, completed };
  }, [visibleSchedules]);

  const list = useMemo(() => {
    return visibleSchedules.filter((s) => {
      if (tab === 'completed') return Boolean(s.completed);
      if (tab === 'upcoming') return !s.completed && s.status !== 'paid' && (s.daysUntilNext === null || s.daysUntilNext <= 31);
      return !s.completed;
    });
  }, [visibleSchedules, tab]);

  const formProps = {
    editing,
    accounts,
    payees,
    baseCurrency,
    direction,
    onDirectionChange: setDirection,
    name,
    onNameChange: setName,
    amount,
    onAmountChange: setAmount,
    startDate,
    onStartDateChange: setStartDate,
    preset,
    onPresetChange: setPreset,
    accountId,
    onAccountIdChange: setAccountId,
    payeeName,
    onPayeeNameChange: setPayeeName,
    postsTransaction,
    onPostsTransactionChange: setPostsTransaction,
    skipWeekend,
    onSkipWeekendChange: setSkipWeekend,
    saving,
    fieldErrors,
    accountFieldRef: accountField,
    onSubmit: handleSave,
    onPostNow: editing ? () => setPostCandidate(editing) : undefined,
    onDelete: editing ? () => setDeleteCandidate(editing) : undefined,
  };

  function getDueBadgeStyle(s: EnrichedSchedule) {
    const due = s.status === 'paid' ? { text: 'Paid', tone: 'paid' } : formatDueBadge(s.daysUntilNext);
    const style =
      due.tone === 'paid'
        ? { backgroundColor: 'var(--positive-soft)', color: 'var(--positive)' }
        : due.tone === 'rose'
          ? { backgroundColor: 'var(--negative-soft)', color: 'var(--negative)' }
          : due.tone === 'amber'
            ? { backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }
            : { backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' };
    return { text: due.text, style };
  }

  return (
    <div className="flex flex-col gap-5 xl:grid xl:grid-cols-[minmax(0,1fr)_24rem] xl:items-start xl:gap-8">
      {/* Main column */}
      <div className="flex min-w-0 flex-col gap-5 xl:col-start-1 xl:row-start-1">
        {/* Mobile & tablet flat summary card (< xl) */}
        <div className="xl:hidden">
          <BillsSummaryPanel summary={data?.summary ?? null} baseCurrency={baseCurrency} onCreate={openCreate} />
        </div>

        {/* Filter tabs + desktop "+ New bill" action */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Segmented<BillTab>
            ariaLabel="Bills filter"
            value={tab}
            onChange={setTab}
            surface="surface"
            className="w-full xl:w-auto xl:min-w-[22rem]"
            options={[
              {
                value: 'upcoming',
                label: (
                  <span className="inline-flex items-center justify-center gap-1">
                    <span>Next 30d</span>
                    {data && <span className="tabular-nums opacity-70">{tabCounts.upcoming}</span>}
                  </span>
                ),
              },
              {
                value: 'all',
                label: (
                  <span className="inline-flex items-center justify-center gap-1">
                    <span>Active</span>
                    {data && <span className="tabular-nums opacity-70">{tabCounts.all}</span>}
                  </span>
                ),
              },
              {
                value: 'completed',
                label: (
                  <span className="inline-flex items-center justify-center gap-1">
                    <span>Done</span>
                    {data && <span className="tabular-nums opacity-70">{tabCounts.completed}</span>}
                  </span>
                ),
              },
            ]}
          />

          <Button
            type="button"
            onClick={openCreate}
            variant="default"
            className="hidden h-12 shrink-0 items-center gap-1.5 rounded-2xl px-4 text-label xl:inline-flex"
          >
            <Plus className="h-4 w-4" />
            New bill
          </Button>
        </div>

        {error && (
          <Card variant="flat" className="rounded-3xl p-6 text-center" role="alert">
            <p className="text-body font-semibold" style={{ color: 'var(--negative)' }}>{error}</p>
            <Button type="button" onClick={() => void load()} variant="secondary" className="mt-3 rounded-xl px-4 py-2 text-label">
              Retry
            </Button>
          </Card>
        )}

        {/* Schedules List */}
        {loading && !data ? (
          <div className="space-y-2.5" aria-busy="true">
            <Skeleton className="h-20 rounded-2xl" />
            <Skeleton className="h-20 rounded-2xl" />
          </div>
        ) : error && !data ? null : list.length === 0 ? (
          <Card variant="flat" className="rounded-3xl p-8 text-center">
            <CalendarClock className="mx-auto h-7 w-7" style={{ color: 'var(--text-muted)' }} />
            <p className="mt-3 text-body" style={{ color: 'var(--text-primary)' }}>
              No bills in this view
            </p>
            <p className="mt-1 text-caption" style={{ color: 'var(--text-muted)' }}>
              {tab === 'upcoming'
                ? 'Nothing due in the next 30 days.'
                : tab === 'completed'
                  ? 'Completed bills appear here.'
                  : 'Add recurring bills, subscriptions, or salary.'}
            </p>
          </Card>
        ) : (
          <Card variant="flat" className="divider-list overflow-hidden rounded-3xl">
            {list.map((s) => {
              const title = s.name || s.payeeName || 'Untitled bill';
              const due = getDueBadgeStyle(s);
              const canPost = !s.completed && s.status !== 'paid';
              const selected = wide && editorOpen && editing?.id === s.id;
              const extraPayee = s.payeeName && s.payeeName.toLowerCase() !== title.toLowerCase() ? s.payeeName : null;
              const dateLabel = s.next_date ? `${s.status === 'paid' ? 'Paid' : 'Next'} ${friendlyDate(s.next_date)}` : null;
              const compactDate = s.next_date
                ? new Date(`${s.next_date}T00:00:00`).toLocaleDateString('en-SG', { day: 'numeric', month: 'short' })
                : null;

              if (wide) {
                return (
                  <div
                    key={s.id}
                    className="group flex items-center gap-3 px-4 py-3 transition-colors [@media(hover:hover)]:hover:bg-[var(--bg-hover)]"
                    style={{ backgroundColor: selected ? 'var(--accent-soft)' : undefined }}
                  >
                    <Button
                      type="button"
                      aria-current={selected ? 'true' : undefined}
                      onClick={() => (selected ? closeEditor() : openEdit(s))}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <Tile colorKey={s.payeeName || title} label={title} />
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-body font-medium" style={{ color: 'var(--text-primary)' }}>
                            {title}
                          </span>
                          {!s.completed && (
                            <Badge className="px-2 py-0.5 text-caption font-semibold tabular-nums" style={due.style}>
                              {due.text}
                            </Badge>
                          )}
                          {s.posts_transaction && (
                            <Badge
                              className="inline-flex items-center gap-0.5 px-2 py-0.5 text-caption"
                              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                            >
                              <Zap className="h-2.5 w-2.5" />
                              Auto
                            </Badge>
                          )}
                        </span>
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
                          <span className="inline-flex items-center gap-1">
                            <Repeat className="h-3 w-3 shrink-0" />
                            {s.recurrenceLabel}
                          </span>
                          {dateLabel && <span>· {dateLabel}</span>}
                          {s.accountName && <span>· {s.accountName}</span>}
                          {extraPayee && <span>· {extraPayee}</span>}
                        </span>
                      </span>
                    </Button>

                    <div
                      className={`flex shrink-0 items-center gap-1 transition-opacity ${
                        selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100'
                      }`}
                    >
                      {canPost && (
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => setPostCandidate(s)}
                          className="inline-flex h-8 min-h-0 min-w-0 items-center gap-1 rounded-lg px-2.5 text-caption font-semibold"
                        >
                          <Play className="h-3 w-3" style={{ color: 'var(--accent-text)' }} />
                          Post now
                        </Button>
                      )}
                      <Button
                        type="button"
                        onClick={() => setDeleteCandidate(s)}
                        aria-label={`Delete ${title}`}
                        title="Delete bill"
                        className="flex h-8 min-h-0 w-8 min-w-0 items-center justify-center rounded-lg transition-colors [@media(hover:hover)]:hover:bg-[var(--negative-soft)]"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>

                    <span
                      className="min-w-[5.5rem] shrink-0 text-right text-body font-semibold tabular-nums"
                      style={{ color: s.amountCents >= 0 ? 'var(--positive)' : 'var(--text-primary)' }}
                    >
                      {formatSignedMoney(s.amountCents / 100, baseCurrency)}
                    </span>
                  </div>
                );
              }

              return (
                <SwipeRow
                  key={s.id}
                  surface="var(--bg-surface)"
                  right={
                    canPost
                      ? {
                          label: 'Post now',
                          icon: <Play />,
                          tone: 'accent',
                          mode: 'return',
                          onAction: () => {
                            setPostCandidate(s);
                            return true;
                          },
                        }
                      : undefined
                  }
                  left={{
                    label: 'Delete',
                    icon: <Trash2 />,
                    tone: 'negative',
                    mode: 'return',
                    onAction: () => {
                      setDeleteCandidate(s);
                      return true;
                    },
                  }}
                >
                  <Button
                    type="button"
                    onClick={() => openEdit(s)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left"
                  >
                    <Tile colorKey={s.payeeName || title} label={title} />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-body font-medium" style={{ color: 'var(--text-primary)' }}>
                          {title}
                        </span>
                        {s.posts_transaction && (
                          <Zap className="h-3 w-3 shrink-0" style={{ color: 'var(--accent-text)' }} aria-label="Auto-post enabled" />
                        )}
                      </span>
                      <span className="truncate text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        {[s.recurrenceLabel, compactDate, s.accountName].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <span
                        className="text-right text-body font-semibold tabular-nums"
                        style={{ color: s.amountCents >= 0 ? 'var(--positive)' : 'var(--text-primary)' }}
                      >
                        {formatSignedMoney(s.amountCents / 100, baseCurrency)}
                      </span>
                      {!s.completed && (
                        <Badge className="px-2 py-0.5 text-caption font-semibold leading-none tabular-nums" style={due.style}>
                          {due.text}
                        </Badge>
                      )}
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
                  </Button>
                </SwipeRow>
              );
            })}
          </Card>
        )}
      </div>

      {/* Desktop sticky right rail (xl+): Editor when creating/editing, otherwise flat Summary */}
      {wide && (
        <aside className="xl:sticky xl:top-8 xl:col-start-2 xl:row-start-1">
          {editorOpen ? (
            <BillEditorPanel {...formProps} dirty={formState !== initialForm} onClose={closeEditor} />
          ) : (
            <BillsSummaryPanel summary={data?.summary ?? null} baseCurrency={baseCurrency} />
          )}
        </aside>
      )}

      {/* Post-now confirmation dialog */}
      <ConfirmDialog
        open={postCandidate !== null}
        onOpenChange={(open) => { if (!open && !posting) setPostCandidate(null); }}
        title={postCandidate && postCandidate.daysUntilNext !== null && postCandidate.daysUntilNext > 0 ? 'Post bill early?' : 'Post bill now?'}
        description={
          <span className="tabular-nums">
            {postCandidate && postCandidate.daysUntilNext !== null && postCandidate.daysUntilNext > 0 && postCandidate.next_date ? (
              <>
                Record “{postCandidate.name || postCandidate.payeeName || 'Untitled bill'}” (
                {formatSignedMoney(postCandidate.amountCents / 100, baseCurrency)}) dated today instead of{' '}
                {friendlyDate(postCandidate.next_date)}
                {postCandidate.date && typeof postCandidate.date === 'object' ? ', and move the next due date forward' : ''}?
              </>
            ) : (
              <>
                Record “{postCandidate?.name || postCandidate?.payeeName || 'Untitled bill'}” (
                {postCandidate ? formatSignedMoney(postCandidate.amountCents / 100, baseCurrency) : ''}) in Actual now?
              </>
            )}
          </span>
        }
        cancelLabel="Cancel"
        confirmLabel={posting ? 'Posting…' : 'Post now'}
        confirmTone="default"
        busy={posting}
        onConfirm={() => {
          if (postCandidate) void confirmPostNow(postCandidate);
        }}
      />

      {/* Delete confirmation dialog */}
      <ConfirmDialog
        open={deleteCandidate !== null}
        onOpenChange={(open) => { if (!open) setDeleteCandidate(null); }}
        title="Delete bill?"
        description={`Remove “${deleteCandidate?.name || deleteCandidate?.payeeName || 'Untitled bill'}” and its schedule? Past transactions are kept.`}
        cancelLabel="Cancel"
        confirmLabel="Delete bill"
        confirmTone="destructive"
        onConfirm={() => {
          if (!deleteCandidate) return;
          handleDelete(deleteCandidate);
          setDeleteCandidate(null);
        }}
      />

      {/* Mobile / tablet Create / Edit bill Sheet (< xl) */}
      {!wide && (
        <Sheet
          financialForm
          open={editorOpen}
          dirty={formState !== initialForm}
          dismissible={!saving}
          onClose={closeEditor}
          title={editing ? 'Edit bill' : 'New bill'}
        >
          <BillEditorForm {...formProps} />
        </Sheet>
      )}
    </div>
  );
}
