import { useFinancialValues } from '../lib/valueVisibility';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { CalendarCheck, Check, CreditCard, FlaskConical, ListFilter, Mail, MoreHorizontal, Pencil, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import type { ActualAccount, ActualCategory, ActualCategoryGroup, ActualPayee, EmailEventRecord, RecentTransaction } from '@shared/types';
import { formatTransactionCategory } from '@shared/splits';
import { ApiError, apiFetch } from '../lib/api';
import { peekLaunchCache } from '../lib/launchCache';
import { fetchRecent, friendlyDate, localISODate, relativeTime, senderLabel } from '../lib/recent';
import { WIDE_QUERY, useMediaQuery } from '../lib/useMediaQuery';
import { Sheet } from '../components/Sheet';
import { Tile } from '../components/Tile';
import { LinkPayeeSheet } from '../components/LinkPayeeSheet';
import { BillMatchSheet } from '../components/BillMatchSheet';
import { EditTransactionPanel, EditTransactionSheet } from '../components/EditTransactionSheet';
import { SplitBreakdown, SplitToggleButton } from '../components/SplitBreakdown';
import type { FlowRequest, ReviewDraft } from '../components/TransactionFlow';
import {
  ANY_FILTER,
  ActivityFilterSheet,
  KIND_LABELS,
  NO_FILTERS,
  activeFilterCount,
  matchesFilters,
  useActivityFilterOptions,
  type ActivityFilters,
  type ActivityKind,
} from '../components/activity/ActivityFilterSheet';
import { Alert } from '@client/components/ui/alert';
import { Button } from '@client/components/ui/button';
import { Menu } from '@client/components/ui/menu';
import { Input } from '@client/components/ui/input';
import { Label } from '@client/components/ui/label';
import { Segmented } from '@client/components/ui/segmented';
import { Select, type SelectGroup, type SelectOption } from '@client/components/ui/select';
import { Separator } from '@client/components/ui/separator';
import { Textarea } from '@client/components/ui/textarea';
import { Badge } from '@client/components/ui/badge';
import { Card } from '@client/components/ui/card';
import { Skeleton } from '@client/components/ui/skeleton';
import { Spinner } from '@client/components/ui/spinner';
import { SwipeRow } from '../components/SwipeRow';
import type { ToastAction } from '../components/ui/toast';
import { canDeleteTransaction, deleteTransaction } from '../lib/transactions';

interface ActivityPageProps {
  accounts: ActualAccount[];
  categories: ActualCategory[];
  categoryGroups: ActualCategoryGroup[];
  payees: ActualPayee[];
  baseCurrency: string;
  dataVersion: number;
  active?: boolean;
  onOpenFlow: (req: FlowRequest) => void;
  onChanged: (message: string) => void;
  onToast: (msg: string, tone?: 'success' | 'error', privateMessage?: string, action?: ToastAction) => void;
}

const KINDS: ActivityKind[] = ['all', 'out', 'in', 'transfers'];
const KIND_SHORT: Record<ActivityKind, string> = { all: 'All', out: 'Out', in: 'In', transfers: 'Transfers' };

export function ActivityPage({
  accounts,
  categories,
  categoryGroups,
  payees,
  baseCurrency,
  dataVersion,
  active = true,
  onOpenFlow,
  onChanged,
  onToast,
}: ActivityPageProps) {
  const { valuesHidden, formatMoney, formatSignedMoney } = useFinancialValues();
  const wide = useMediaQuery(WIDE_QUERY);
  const coarsePointer = useMediaQuery('(pointer: coarse)');

  // After a cold start, open on what was shown last time; load() replaces it moments later.
  const [launchInbox] = useState(() => peekLaunchCache<{ events: EmailEventRecord[] }>('/api/inbox'));
  const [launchRecent] = useState(() => peekLaunchCache<{ transactions: RecentTransaction[] }>('/api/transactions/recent?days=60'));
  const [events, setEvents] = useState<EmailEventRecord[]>(() => launchInbox?.data.events ?? []);
  const [txs, setTxs] = useState<RecentTransaction[]>(() => launchRecent?.data.transactions ?? []);
  const pendingCleared = useRef(new Map<string, boolean>());
  // Deleted by swipe/action: hidden while the Undo toast is up, and for good once the delete has gone through.
  const [hiddenTx, setHiddenTx] = useState<ReadonlySet<string>>(() => new Set());
  const [restoredTx, setRestoredTx] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(() => !launchInbox || !launchRecent);
  const [txError, setTxError] = useState<string | null>(null);
  const [filters, setFilters] = useState<ActivityFilters>(NO_FILTERS);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reviewDrafts, setReviewDrafts] = useState<Record<string, ReviewDraft>>({});
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const noteInputRef = useRef<HTMLInputElement>(null);
  const [editTxId, setEditTxId] = useState<string | null>(null);
  const [expandedSplits, setExpandedSplits] = useState<ReadonlySet<string>>(() => new Set());
  const [linkTx, setLinkTx] = useState<RecentTransaction | null>(null);
  const transactionTrigger = useRef<HTMLButtonElement | null>(null);
  const [reviewBillId, setReviewBillId] = useState<string | null>(null);
  const [rescanning, setRescanning] = useState(false);

  const [testOpen, setTestOpen] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [testFrom, setTestFrom] = useState('ibanking.alert@dbs.com');
  const [testSubject, setTestSubject] = useState('Card Transaction Alert');
  const [testBody, setTestBody] = useState(
    'A transaction of SGD 12.34 was charged to your card at SAMPLE MERCHANT on 01 Jan 2026.',
  );

  // Only the newest load applies its results, so a slow older one can't undo a change made since it started.
  const loadSeq = useRef(0);
  const load = useCallback(
    async (force: boolean) => {
      const seq = ++loadSeq.current;
      const [inbox, recent] = await Promise.allSettled([
        apiFetch<{ events: EmailEventRecord[]; pendingCount: number }>('/api/inbox'),
        fetchRecent(force),
      ]);
      if (seq !== loadSeq.current) return;
      if (inbox.status === 'fulfilled') setEvents(inbox.value.events);
      else onToast(inbox.reason instanceof Error ? inbox.reason.message : 'Failed to load inbox', 'error');
      if (recent.status === 'fulfilled') {
        setTxs(recent.value.map((t) => (pendingCleared.current.has(t.id) ? { ...t, cleared: pendingCleared.current.get(t.id) } : t)));
        setTxError(null);
      } else {
        setTxError(recent.reason instanceof Error ? recent.reason.message : 'Could not reach Actual');
      }
      setLoading(false);
    },
    [onToast],
  );

  useEffect(() => {
    void load(dataVersion > 0);
  }, [load, dataVersion]);

  const accountName = useCallback((id: string | null | undefined) => accounts.find((a) => a.id === id)?.name || null, [accounts]);
  const categoryName = useCallback((id: string | null | undefined) => categories.find((c) => c.id === id)?.name || null, [categories]);

  const toReview = events.filter((e) => e.status === 'pending_review' || e.status === 'failed');
  const billEmail = toReview.find((e) => e.id === reviewBillId);
  const resolvedBills = events.filter((e) => e.status === 'imported' && e.parsed?.billReview?.outcome);
  const queued = events.filter((e) => e.status === 'queued').length;

  const shownTxs = useMemo(() => (hiddenTx.size ? txs.filter((t) => !hiddenTx.has(t.id)) : txs), [txs, hiddenTx]);
  const editTx = useMemo(() => (editTxId ? shownTxs.find((t) => t.id === editTxId) ?? null : null), [editTxId, shownTxs]);

  const { categoryOptions, accountOptions } = useActivityFilterOptions({
    transactions: shownTxs,
    categories,
    categoryGroups,
    accounts,
  });

  const reviewCategoryOptions = useMemo<SelectGroup[] | SelectOption[]>(() => {
    const uncategorizedOption: SelectOption = { value: '', label: 'Uncategorized', text: 'Category' };
    if (categoryGroups.length === 0) {
      return [uncategorizedOption, ...categories.map((c) => ({ value: c.id, label: c.name }))];
    }
    const groups: SelectGroup[] = [{ key: '__uncategorized__', label: '', options: [uncategorizedOption] }];
    const seen = new Set<string>();
    for (const g of categoryGroups) {
      const opts = categories
        .filter((c) => c.group_id === g.id)
        .map((c) => {
          seen.add(c.id);
          return { value: c.id, label: c.name };
        });
      if (opts.length > 0) groups.push({ key: g.id, label: g.name, options: opts });
    }
    const rest = categories.filter((c) => !seen.has(c.id)).map((c) => ({ value: c.id, label: c.name }));
    if (rest.length > 0) groups.push({ key: '__other__', label: 'Other', options: rest });
    return groups;
  }, [categories, categoryGroups]);

  function updateReviewDraft(id: string, patch: Partial<ReviewDraft>) {
    setReviewDrafts((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  }

  function clearReviewDraft(id: string) {
    setReviewDrafts((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }

  const closeTransactionSheet = useCallback(() => {
    setEditTxId(null);
    setLinkTx(null);
    const trigger = transactionTrigger.current;
    transactionTrigger.current = null;
    requestAnimationFrame(() => trigger?.focus({ preventScroll: true }));
  }, []);

  // Desktop keyboard shortcut: '/' focuses search (Escape is handled by inline Sheet with dirty guard).
  useEffect(() => {
    if (!active || !wide) return;
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const inField = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (e.key === '/' && !inField) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, wide]);

  async function decideBill(ev: EmailEventRecord, action: 'link' | 'reject' | 'restore', transactionId?: string, remember = false) {
    setBusyId(ev.id);
    try {
      await apiFetch('/api/inbox/' + ev.id + '/bill-match', {
        method: 'POST',
        body: JSON.stringify({ action, transactionId, remember }),
      });
      setReviewBillId(null);
      onChanged(action === 'link' ? 'Matched to paid bill' : action === 'reject' ? 'Match dismissed. Email kept in review.' : 'Bill match refreshed.');
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) void load(false);
      onToast(err instanceof Error ? err.message : 'Could not update bill match', 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function quickAdd(ev: EmailEventRecord, swiped = false): Promise<boolean> {
    const p = ev.parsed;
    const draft = reviewDrafts[ev.id];
    // Unknown account, missing details or an FX estimate: open the full review instead of guessing.
    if (!p || p.amountBase === null || !p.accountId || (!p.payee && !p.transferAccountId) || p.fxEstimated) {
      onOpenFlow({ mode: 'review', event: ev, draft });
      return false;
    }
    const resolvedCategoryId = draft?.categoryId !== undefined ? draft.categoryId : p.categoryId;
    const resolvedNotes = draft?.notes?.trim() || p.notes?.trim() || undefined;
    setBusyId(ev.id);
    try {
      await apiFetch(`/api/inbox/${ev.id}/approve`, {
        method: 'POST',
        body: JSON.stringify({
          accountId: p.accountId,
          amount: p.amountBase,
          ...(p.transferAccountId ? { transferAccountId: p.transferAccountId } : { payee: p.payee }),
          categoryId: p.transferAccountId ? null : resolvedCategoryId || null,
          date: p.date || ev.received_at.slice(0, 10),
          notes: resolvedNotes,
        }),
      });
      clearReviewDraft(ev.id);
      const message = p.transferAccountId ? `Transfer to ${accountName(p.transferAccountId)} recorded` : `Imported "${p.payee}"`;
      if (swiped) onToast(message);
      else onChanged(message);
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) void load(false);
      onToast(err instanceof Error ? err.message : 'Import failed', 'error');
      return false;
    } finally {
      setBusyId(null);
    }
  }

  async function rescan() {
    setRescanning(true);
    try {
      const res = await apiFetch<{ requeued: number }>('/api/inbox/reparse', { method: 'POST' });
      onToast(res.requeued ? `Re-reading ${res.requeued} email${res.requeued === 1 ? '' : 's'}…` : 'Nothing to re-read');
      setTimeout(() => onChanged(''), 1500);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Re-read failed', 'error');
    } finally {
      setRescanning(false);
    }
  }

  async function restore(ev: EmailEventRecord) {
    try {
      await apiFetch(`/api/inbox/${encodeURIComponent(ev.id)}/restore`, { method: 'POST' });
      onChanged('Restored to review');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not restore email', 'error');
    }
  }

  // A swiped-away card leaves the list right away, so if Undo brings it back it mounts fresh instead of
  // reusing the collapsed row.
  function dropEvent(id: string) {
    setEvents((list) => list.filter((e) => e.id !== id));
  }

  function skipped(ev: EmailEventRecord) {
    onChanged('');
    onToast('Skipped', 'success', undefined, { label: 'Undo', onClick: () => void restore(ev) });
  }

  async function skip(ev: EmailEventRecord, swiped = false): Promise<boolean> {
    setBusyId(ev.id);
    try {
      await apiFetch(`/api/inbox/${ev.id}/dismiss`, { method: 'POST' });
      clearReviewDraft(ev.id);
      if (!swiped) skipped(ev);
      return true;
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Dismiss failed', 'error');
      return false;
    } finally {
      setBusyId(null);
    }
  }

  async function toggleCleared(t: RecentTransaction): Promise<boolean> {
    const cleared = !t.cleared;
    pendingCleared.current.set(t.id, cleared);
    setTxs((rows) => rows.map((row) => (row.id === t.id ? { ...row, cleared } : row)));
    try {
      await apiFetch(`/api/transactions/${encodeURIComponent(t.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ accountId: t.account, originalDate: t.date, changes: { cleared } }),
      });
      onChanged(cleared ? 'Marked cleared' : 'Marked uncleared');
      return true;
    } catch (err) {
      setTxs((rows) => rows.map((row) => (row.id === t.id ? { ...row, cleared: t.cleared } : row)));
      onToast(err instanceof Error ? err.message : 'Could not update transaction', 'error');
      return false;
    } finally {
      pendingCleared.current.delete(t.id);
    }
  }

  function setTxsHidden(ids: string[], hidden: boolean) {
    setHiddenTx((cur) => {
      const next = new Set(cur);
      for (const id of ids) {
        if (hidden) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  function hiddenIdsFor(t: RecentTransaction): string[] {
    return t.transfer_id ? [t.id, t.transfer_id] : [t.id];
  }

  // A deleted row waits out the toast's Undo window: it hides now, and Actual is only told once the toast
  // goes away without Undo pressed. So Undo just shows the row again, with nothing in Actual to put back.
  function deleteWithUndo(t: RecentTransaction) {
    const ids = hiddenIdsFor(t);
    setTxsHidden(ids, true);
    if (editTxId && ids.includes(editTxId)) setEditTxId(null);
    onToast(t.isTransfer ? 'Transfer deleted' : 'Transaction deleted', 'success', undefined, {
      label: 'Undo',
      onClick: () => {
        setTxsHidden(ids, false);
        setRestoredTx(new Set(ids));
      },
      onLapse: () => void commitDelete(t),
    });
  }

  async function commitDelete(t: RecentTransaction) {
    try {
      // keepalive: this can run as the app is being left, and the request should still go out.
      await deleteTransaction(t, { keepalive: true });
      onChanged('');
    } catch (err) {
      setTxsHidden(hiddenIdsFor(t), false);
      onToast(err instanceof Error ? `Couldn't delete: ${err.message}` : 'Could not delete transaction', 'error');
    }
  }

  // A row brought back by Undo grows back in; the class only needs to be there when it mounts.
  useEffect(() => {
    if (restoredTx.size === 0) return;
    const id = setTimeout(() => setRestoredTx(new Set()), 400);
    return () => clearTimeout(id);
  }, [restoredTx]);

  async function runTest(e: React.FormEvent) {
    e.preventDefault();
    setTestBusy(true);
    try {
      await apiFetch('/api/inbox/test-parse', {
        method: 'POST',
        body: JSON.stringify({ from: testFrom, subject: testSubject, text: testBody, enqueue: true }),
      });
      setTestOpen(false);
      onToast('Test email queued and parsed');
      setTimeout(() => onChanged(''), 500);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Test failed', 'error');
    } finally {
      setTestBusy(false);
    }
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return shownTxs.filter((t) => {
      if (!matchesFilters(t, filters)) return false;
      if (!q) return true;
      if ([t.payeeName, t.categoryName, t.accountName, t.notes].some((v) => v && v.toLowerCase().includes(q))) {
        return true;
      }
      return Boolean(
        t.subtransactions?.some((sub) =>
          [sub.payeeName, sub.categoryName, sub.notes].some((v) => v && v.toLowerCase().includes(q)),
        ),
      );
    });
  }, [shownTxs, filters, query]);

  const toggleSplit = useCallback((id: string) => {
    setExpandedSplits((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const groups = useMemo(() => {
    const map = new Map<string, RecentTransaction[]>();
    for (const t of filtered) {
      const list = map.get(t.date) || [];
      list.push(t);
      map.set(t.date, list);
    }
    return [...map.entries()].map(([date, items]) => ({
      date,
      items,
      total: items.reduce((s, t) => s + t.amount, 0) / 100,
    }));
  }, [filtered]);

  const month = useMemo(() => {
    const prefix = localISODate().slice(0, 7);
    let inc = 0;
    let out = 0;
    let uncleared = 0;
    for (const t of shownTxs) {
      if (t.cleared === false) uncleared += 1;
      if (!t.date.startsWith(prefix) || t.isTransfer) continue;
      if (t.amount > 0) inc += t.amount;
      else out += -t.amount;
    }
    return {
      inc: inc / 100,
      out: out / 100,
      net: (inc - out) / 100,
      uncleared,
      label: new Date().toLocaleDateString('en-SG', { month: 'long' }),
    };
  }, [shownTxs]);

  const filterCount = activeFilterCount(filters);
  const toggleKind = (k: ActivityKind) => setFilters((cur) => ({ ...cur, kind: cur.kind === k ? 'all' : k }));
  const chips: Array<{ key: string; label: string; clear: () => void }> = [
    ...(filters.kind !== 'all' ? [{ key: 'kind', label: KIND_LABELS[filters.kind], clear: () => setFilters((f) => ({ ...f, kind: 'all' as const })) }] : []),
    ...(filters.categoryId !== null
      ? [{ key: 'cat', label: filters.categoryId === '' ? 'Uncategorized' : categoryName(filters.categoryId) || 'Category', clear: () => setFilters((f) => ({ ...f, categoryId: null })) }]
      : []),
    ...(filters.accountId !== null
      ? [{ key: 'acct', label: accountName(filters.accountId) || 'Account', clear: () => setFilters((f) => ({ ...f, accountId: null })) }]
      : []),
  ];
  const summaryLink = 'press -mx-1.5 inline-flex min-h-11 items-center gap-1 rounded-lg px-1.5 transition-colors duration-150';

  const reviewMenuItems = [
    ...(toReview.length > 0
      ? [{ label: rescanning ? 'Re-reading…' : 'Re-read emails', icon: <RefreshCw />, disabled: rescanning, onSelect: () => void rescan() }]
      : []),
    { label: 'Test parser', icon: <FlaskConical />, onSelect: () => setTestOpen(true) },
  ];

  function renderReviewBody(ev: EmailEventRecord, compact: boolean) {
    const p = ev.parsed;
    const failed = ev.status === 'failed';
    const payee = p?.payee || (!valuesHidden && ev.subject) || 'Email transaction';
    const draft = reviewDrafts[ev.id];
    const resolvedCategoryId = draft?.categoryId !== undefined ? draft.categoryId : p?.categoryId || '';
    const validCategoryId = resolvedCategoryId && categories.some((c) => c.id === resolvedCategoryId) ? resolvedCategoryId : '';
    const userNotes = draft?.notes ?? '';
    const fallbackNote = p?.notes?.trim() || '';
    const notePlaceholder = fallbackNote || 'Add note…';
    const editingThisNote = coarsePointer && editingNoteId === ev.id;
    const cat = categoryName(validCategoryId);
    const acct = accountName(p?.accountId);
    const account = accounts.find((a) => a.id === p?.accountId);
    const busy = busyId === ev.id;
    const billReview = p?.billReview;
    const candidate = billReview?.candidates[0];
    const checkBill = billReview && !billReview.dismissed && (billReview.waitingForBill || billReview.needsReview);
    const readyForQuickAdd = Boolean(
      !failed &&
        !candidate &&
        !checkBill &&
        p &&
        p.amountBase !== null &&
        p.accountId &&
        (p.payee || p.transferAccountId) &&
        !p.fxEstimated,
    );
    const showInlineCategory = readyForQuickAdd && !p?.transferAccountId && account?.offbudget !== true;
    const badge: { text: string; bg: string; fg: string } | null = failed
      ? { text: 'Couldn’t parse', bg: 'var(--negative-soft)', fg: 'var(--negative)' }
      : candidate || checkBill || billReview?.dismissed
        ? { text: candidate ? 'Possible match' : billReview?.dismissed ? 'Match dismissed' : 'Check bill', bg: 'var(--accent-soft)', fg: 'var(--accent-text)' }
        : p
          ? { text: p.matchedRuleName ? 'Rule match' : `${Math.round(p.confidence * 100)}% match`, bg: 'var(--positive-soft)', fg: 'var(--positive)' }
          : null;
    const primaryLabel = busy
      ? 'Saving…'
      : billReview?.dismissed
        ? 'Add separately'
        : failed
          ? 'Fix & import'
          : !p?.accountId
            ? 'Choose account'
            : p.fxEstimated
              ? 'Check & add'
              : p.transferAccountId
                ? 'Add transfer'
                : 'Add to Actual';
    const action = compact ? 'h-9 rounded-xl px-2.5 text-label disabled:opacity-50' : 'h-11 rounded-2xl px-2 text-label disabled:opacity-50';

    return (
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2 text-caption" style={{ color: 'var(--text-muted)' }}>
          <span className="flex min-w-0 items-center gap-1.5">
            <Mail className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              {p?.accountRef?.label.split(' ')[0] || senderLabel(p?.originalSender || ev.sender)} · {relativeTime(ev.received_at)}
            </span>
          </span>
          {badge && (
            <Badge className="shrink-0 px-2 py-0.5 text-caption font-semibold tabular-nums" style={{ backgroundColor: badge.bg, color: badge.fg }}>
              {badge.text}
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-3">
          <Tile colorKey={cat || payee} label={payee} transfer={Boolean(p?.transferAccountId)} />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-body">{payee}</span>
            <span className="truncate text-caption" style={{ color: 'var(--text-muted)' }}>
              {p?.transferAccountId
                ? `Transfer · ${acct || 'account'} → ${accountName(p.transferAccountId)}`
                : showInlineCategory
                  ? acct || 'Account'
                  : [cat || 'Uncategorized', acct || (p?.accountRef ? null : 'No account')].filter(Boolean).join(' · ')}
            </span>
            {p?.accountRef && !p.accountId && (
              <Badge
                className="mt-1 flex max-w-full items-center gap-1 self-start whitespace-nowrap px-2 py-0.5 text-caption font-semibold"
                style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}
              >
                <CreditCard className="h-3 w-3" />
                New: {p.accountRef.label}
              </Badge>
            )}
          </div>
          <div className="flex shrink-0 flex-col items-end">
            <span className="text-body font-semibold tabular-nums" style={{ color: (p?.amountBase ?? 0) > 0 ? 'var(--positive)' : 'var(--text-primary)' }}>
              {p?.amountBase !== null && p?.amountBase !== undefined ? formatSignedMoney(p.amountBase, baseCurrency) : '—'}
            </span>
            {!valuesHidden && p?.fxEstimated && p.amount !== null && (
              <span className="text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
                ≈ {p.currency} {Math.abs(p.amount).toLocaleString('en-SG')}
              </span>
            )}
          </div>
        </div>
        {!valuesHidden && ev.error && (
          <p className="text-caption font-semibold" style={{ color: 'var(--negative)' }}>
            {ev.error}
          </p>
        )}
        {candidate && (
          <div className="flex items-center gap-2 border-l-2 pl-2.5" style={{ borderColor: 'var(--accent-border)' }}>
            <CalendarCheck className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-label">
                {billReview!.candidates.length === 1 ? candidate.scheduleName + ' already posted' : 'Several posted bills match'}
              </p>
              {billReview!.candidates.length === 1 && (
                <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
                  Posted by schedule · {friendlyDate(candidate.date)}
                </p>
              )}
            </div>
          </div>
        )}
        {!candidate && checkBill && (
          <p className="border-l-2 pl-2.5 text-caption" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
            {billReview.waitingForBill ? 'Waiting for the scheduled bill in Actual. Kopi will check again.' : 'Check the scheduled bill or confirm this is a separate charge.'}
          </p>
        )}
        {billReview?.dismissed && (
          <div className="flex items-center justify-between gap-2 border-l-2 pl-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
            <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
              Dismissed bill match.
            </p>
            <Button
              type="button"
              disabled={busy}
              onClick={() => void decideBill(ev, 'restore')}
              className="min-h-9 shrink-0 rounded-lg px-2 text-label disabled:opacity-50"
              style={{ color: 'var(--accent-text)' }}
            >
              Undo
            </Button>
          </div>
        )}
        {readyForQuickAdd && (
          <div className="flex items-center gap-2" data-swipe-ignore="">
            {editingThisNote ? (
              <div
                className="focus-ring-within flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border pl-3 pr-1.5"
                style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--accent-border)' }}
              >
                <Pencil
                  className="h-3.5 w-3.5 shrink-0"
                  aria-hidden="true"
                  style={{ color: userNotes.trim() ? 'var(--text-secondary)' : 'var(--text-muted)' }}
                />
                <Input
                  ref={noteInputRef}
                  variant="unstyled"
                  aria-label={`Note for ${payee}`}
                  value={userNotes}
                  disabled={busy}
                  onChange={(e) => updateReviewDraft(ev.id, { notes: e.target.value })}
                  onBlur={() => setEditingNoteId((cur) => (cur === ev.id ? null : cur))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === 'Escape') {
                      e.preventDefault();
                      e.currentTarget.blur();
                    }
                  }}
                  placeholder={notePlaceholder}
                  enterKeyHint="done"
                  maxLength={500}
                  className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-[var(--text-muted)]"
                  style={{ color: 'var(--text-primary)' }}
                />
                <Button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    noteInputRef.current?.blur();
                    setEditingNoteId(null);
                  }}
                  className="-mr-1.5 flex h-11 min-h-11 shrink-0 items-center rounded-xl px-3 text-label font-semibold"
                  style={{ color: 'var(--accent-text)' }}
                >
                  Done
                </Button>
              </div>
            ) : (
              <>
                {showInlineCategory && (
                  <Select
                    aria-label={`Category for ${payee}`}
                    value={validCategoryId}
                    onValueChange={(next) => updateReviewDraft(ev.id, { categoryId: next })}
                    options={reviewCategoryOptions}
                    disabled={busy}
                    className={[
                      compact ? 'h-9 min-h-9 rounded-xl px-2.5 py-0 text-caption font-semibold' : 'h-11 min-h-11 rounded-xl px-3 py-0 text-label font-semibold',
                      'w-auto max-w-[48%] shrink-0',
                      !validCategoryId
                        ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)] [&_[data-slot=select-icon]]:text-[var(--accent-text)]'
                        : '',
                    ].join(' ')}
                  />
                )}
                {coarsePointer ? (
                  <Button
                    type="button"
                    disabled={busy}
                    aria-label={`Note for ${payee}`}
                    onClick={() => {
                      flushSync(() => setEditingNoteId(ev.id));
                      noteInputRef.current?.focus();
                    }}
                    className="flex h-11 min-h-11 min-w-0 flex-1 items-center gap-1.5 rounded-xl border px-3 text-left text-label font-medium transition-colors disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      borderColor: userNotes.trim() ? 'var(--border-strong)' : 'var(--border-subtle)',
                      color: userNotes.trim() ? 'var(--text-primary)' : 'var(--text-muted)',
                    }}
                  >
                    <Pencil
                      className="h-3.5 w-3.5 shrink-0"
                      aria-hidden="true"
                      style={{ color: userNotes.trim() ? 'var(--text-secondary)' : 'var(--text-muted)' }}
                    />
                    <span className="min-w-0 flex-1 truncate">{userNotes.trim() || notePlaceholder}</span>
                  </Button>
                ) : (
                  <div
                    className={`focus-ring-within flex min-w-0 flex-1 items-center gap-1.5 rounded-xl border ${compact ? 'h-9 px-2.5' : 'h-11 px-3'}`}
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      borderColor: userNotes.trim() ? 'var(--border-strong)' : 'var(--border-subtle)',
                    }}
                  >
                    <Pencil
                      className="h-3.5 w-3.5 shrink-0"
                      aria-hidden="true"
                      style={{ color: userNotes.trim() ? 'var(--text-secondary)' : 'var(--text-muted)' }}
                    />
                    <Input
                      variant="unstyled"
                      aria-label={`Note for ${payee}`}
                      value={userNotes}
                      disabled={busy}
                      onChange={(e) => updateReviewDraft(ev.id, { notes: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          e.currentTarget.blur();
                        }
                      }}
                      placeholder={notePlaceholder}
                      enterKeyHint="done"
                      maxLength={500}
                      className={`h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-[var(--text-muted)] ${compact ? 'text-caption font-medium' : 'text-label font-medium'}`}
                      style={{ color: 'var(--text-primary)' }}
                    />
                  </div>
                )}
              </>
            )}
          </div>
        )}
        <div className={compact ? 'flex items-center gap-1.5 pt-0.5' : 'grid grid-cols-4 gap-2'}>
          <Button type="button" disabled={busy} onClick={() => void skip(ev)} variant="secondary" className={action}>
            Skip
          </Button>
          <Button type="button" disabled={busy} onClick={() => onOpenFlow({ mode: 'review', event: ev, draft })} variant="secondary" className={action}>
            Edit
          </Button>
          {candidate ? (
            <Button type="button" disabled={busy} onClick={() => setReviewBillId(ev.id)} variant="default" className={compact ? `ml-auto ${action}` : `col-span-2 ${action}`}>
              Review match
            </Button>
          ) : checkBill ? (
            <Button type="button" disabled={busy} onClick={() => void decideBill(ev, 'reject')} variant="secondary" className={compact ? `ml-auto ${action}` : `col-span-2 ${action}`}>
              Not a match
            </Button>
          ) : (
            <Button type="button" disabled={busy} onClick={() => void quickAdd(ev)} variant="default" className={compact ? `ml-auto ${action}` : `col-span-2 ${action}`}>
              {primaryLabel}
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5 xl:grid xl:grid-cols-[minmax(0,1fr)_24rem] xl:items-start xl:gap-8">
      {/* Main column: Filters + Transactions (and mobile To review) */}
      <div className="flex min-w-0 flex-col gap-5 xl:col-start-1 xl:row-start-1">
        {/* Mobile & tablet filter header (< xl) */}
        <div className="flex flex-col gap-3 xl:hidden">
          <p className="-my-1 flex flex-wrap items-center gap-x-2.5 text-body tabular-nums" style={{ color: 'var(--text-muted)' }}>
            <span>{month.label}</span>
            <span aria-hidden="true">·</span>
            <Button
              type="button"
              aria-pressed={filters.kind === 'in'}
              title="Show money in"
              onClick={() => toggleKind('in')}
              className={summaryLink}
              style={{ backgroundColor: filters.kind === 'in' ? 'var(--positive-soft)' : undefined }}
            >
              in
              <span className="font-semibold" style={{ color: 'var(--positive)' }}>{formatMoney(month.inc, baseCurrency)}</span>
            </Button>
            <span aria-hidden="true">·</span>
            <Button
              type="button"
              aria-pressed={filters.kind === 'out'}
              title="Show money out"
              onClick={() => toggleKind('out')}
              className={summaryLink}
              style={{ backgroundColor: filters.kind === 'out' ? 'var(--bg-subtle)' : undefined }}
            >
              out
              <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>{formatMoney(month.out, baseCurrency)}</span>
            </Button>
          </p>
          <div className="focus-ring-within flex h-12 items-center gap-1 rounded-2xl pl-3.5 pr-0.5" style={{ backgroundColor: 'var(--bg-surface)', color: 'var(--text-muted)' }}>
            <Label className="flex h-full min-w-0 flex-1 items-center gap-2">
              <Search className="h-4 w-4 shrink-0" />
              <Input
                variant="unstyled"
                aria-label="Search transactions"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search transactions…"
                className="h-full min-w-0 flex-1 bg-transparent text-body outline-none"
                style={{ color: 'var(--text-primary)' }}
              />
            </Label>
            {query && (
              <Button type="button" onClick={() => setQuery('')} aria-label="Clear search" className="flex h-11 min-h-0 w-9 min-w-0 shrink-0 items-center justify-center rounded-full">
                <X className="h-4 w-4" />
              </Button>
            )}
            <Separator orientation="vertical" className="h-6 shrink-0" />
            <Button
              type="button"
              onClick={() => setFilterSheetOpen(true)}
              aria-label={filterCount ? `Filters (${filterCount} active)` : 'Filters'}
              className="press relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors"
              style={filterCount ? { backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' } : undefined}
            >
              <ListFilter className="h-[18px] w-[18px]" />
              {filterCount > 0 && (
                <Badge
                  variant="accent"
                  className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center px-1 text-caption font-bold leading-none tabular-nums"
                >
                  {filterCount}
                </Badge>
              )}
            </Button>
          </div>
          {chips.length > 0 && (
            <div className="-my-1.5 flex flex-wrap items-center gap-x-2">
              {chips.map((c) => (
                <Button key={c.key} type="button" onClick={c.clear} aria-label={`Remove filter: ${c.label}`} className="press flex min-h-11 max-w-full items-center">
                  <span className="flex h-8 min-w-0 items-center gap-1.5 rounded-full pl-3 pr-2 text-label" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
                    <span className="truncate">{c.label}</span>
                    <X className="h-3.5 w-3.5 shrink-0" />
                  </span>
                </Button>
              ))}
              {chips.length > 1 && (
                <Button type="button" onClick={() => setFilters(NO_FILTERS)} className="press min-h-11 px-1 text-label" style={{ color: 'var(--text-muted)' }}>
                  Clear all
                </Button>
              )}
              <span className="ml-auto text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
                {filtered.length} transaction{filtered.length === 1 ? '' : 's'}
              </span>
            </div>
          )}
        </div>

        {/* Desktop inline search & filter bar (xl+) */}
        <div className="hidden xl:flex xl:flex-col xl:gap-2.5">
          <div className="flex items-center gap-2.5">
            <div
              className="focus-ring-within flex h-12 min-w-0 flex-1 items-center gap-1 rounded-2xl border pl-3.5 pr-1.5"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
            >
              <Label className="flex h-full min-w-0 flex-1 items-center gap-2">
                <Search className="h-4 w-4 shrink-0" />
                <Input
                  ref={searchRef}
                  variant="unstyled"
                  aria-label="Search transactions"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search payee, category, account, note (/)"
                  className="h-full min-w-0 flex-1 bg-transparent text-body outline-none"
                  style={{ color: 'var(--text-primary)' }}
                />
              </Label>
              {query && (
                <Button type="button" onClick={() => setQuery('')} aria-label="Clear search" className="flex h-8 min-h-0 w-8 min-w-0 shrink-0 items-center justify-center rounded-full">
                  <X className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
            <Segmented
              ariaLabel="Transaction type"
              surface="surface"
              value={filters.kind}
              onChange={(kind) => setFilters((f) => ({ ...f, kind }))}
              options={KINDS.map((k) => ({ value: k, label: KIND_SHORT[k] }))}
              className="w-[21.5rem] shrink-0"
            />
          </div>

          <div className="flex items-center gap-2.5">
            <div className="w-56">
              <Select
                aria-label="Filter by category"
                value={filters.categoryId ?? ANY_FILTER}
                options={categoryOptions}
                onValueChange={(v) => setFilters((f) => ({ ...f, categoryId: v === ANY_FILTER ? null : v }))}
                className="h-10 min-h-0 rounded-xl text-label"
              />
            </div>
            <div className="w-52">
              <Select
                aria-label="Filter by account"
                value={filters.accountId ?? ANY_FILTER}
                options={accountOptions}
                onValueChange={(v) => setFilters((f) => ({ ...f, accountId: v === ANY_FILTER ? null : v }))}
                className="h-10 min-h-0 rounded-xl text-label"
              />
            </div>
            {(filterCount > 0 || query) && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setFilters(NO_FILTERS);
                  setQuery('');
                }}
                className="h-10 min-h-0 rounded-xl px-3 text-label"
              >
                Reset
              </Button>
            )}
            <span className="ml-auto text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
              {filtered.length} transaction{filtered.length === 1 ? '' : 's'}
            </span>
          </div>
        </div>

        {/* Mobile review queue (< xl): stays above ledger, collapses quietly when empty */}
        <section className="flex flex-col gap-2.5 xl:hidden">
          <div className="flex min-h-11 items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-heading">
              To review
              <span className="text-body tabular-nums" style={{ color: 'var(--text-muted)' }}>
                · {toReview.length}
              </span>
              {rescanning && <Spinner />}
            </h2>
            <Menu
              trigger={
                <Button type="button" aria-label="Review options" className="press -mr-2 flex h-11 w-11 items-center justify-center rounded-full" style={{ color: 'var(--text-muted)' }}>
                  <MoreHorizontal className="h-5 w-5" />
                </Button>
              }
              items={reviewMenuItems}
            />
          </div>
          {queued > 0 && (
            <p className="flex items-center gap-2 text-body" style={{ color: 'var(--text-muted)' }}>
              <Spinner />
              {queued} email{queued === 1 ? '' : 's'} being parsed…
            </p>
          )}
          {toReview.map((ev) => {
            const p = ev.parsed;
            const failed = ev.status === 'failed';
            const busy = busyId === ev.id;
            const billReview = p?.billReview;
            const candidate = billReview?.candidates[0];
            const checkBill = billReview && !billReview.dismissed && (billReview.waitingForBill || billReview.needsReview);
            return (
              <SwipeRow
                key={ev.id}
                className="rounded-3xl"
                surface="var(--bg-surface)"
                disabled={busy || editingNoteId === ev.id}
                left={{
                  label: 'Skip',
                  icon: <X />,
                  tone: 'muted',
                  mode: 'remove',
                  onAction: () => skip(ev, true),
                  onComplete: () => {
                    dropEvent(ev.id);
                    skipped(ev);
                  },
                }}
                right={
                  candidate
                    ? { label: 'Review match', icon: <CalendarCheck />, tone: 'accent', mode: 'return', onAction: () => setReviewBillId(ev.id) }
                    : checkBill
                      ? undefined
                      : {
                          label: 'Add',
                          icon: <Plus />,
                          tone: 'accent',
                          mode: 'remove',
                          onAction: () => quickAdd(ev, true),
                          onComplete: () => {
                            dropEvent(ev.id);
                            onChanged('');
                          },
                        }
                }
              >
                <Card
                  as="article"
                  variant="flat"
                  className="rounded-3xl p-4"
                  style={failed ? { boxShadow: 'inset 0 0 0 1px var(--negative)' } : undefined}
                >
                  {renderReviewBody(ev, false)}
                </Card>
              </SwipeRow>
            );
          })}
        </section>

        {resolvedBills.length > 0 && (
          <section className="flex flex-col gap-2.5 xl:hidden" aria-label="Resolved bill emails">
            <h2 className="text-heading">Resolved bill emails</h2>
            {resolvedBills.map((event) => {
              const matched = event.parsed?.billReview?.outcome === 'matched';
              const bill = event.parsed?.billReview?.candidates[0];
              return (
                <Card key={event.id} variant="flat" className="flex flex-wrap items-center justify-between gap-2 rounded-3xl p-4">
                  <div className="min-w-0">
                    <p className="text-body">{event.parsed?.payee || (valuesHidden ? 'Email transaction' : event.subject)}</p>
                    <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
                      {bill ? bill.scheduleName + ' · ' + friendlyDate(bill.date) : 'Same bank reference · ' + friendlyDate(event.received_at.slice(0, 10))}
                    </p>
                  </div>
                  <Badge className="px-2.5 py-0.5 text-caption font-semibold" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
                    {matched ? 'Matched to paid bill' : 'Repeat alert ignored'}
                  </Badge>
                </Card>
              );
            })}
          </section>
        )}

        {/* Transactions */}
        {txError && (
          <Alert variant="destructive-banner" className="flex items-center justify-between gap-3 rounded-2xl p-4">
            <span className="min-w-0 text-body font-semibold">Couldn't load transactions from Actual: {txError}</span>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void load(true)}
              className="min-h-10 shrink-0 rounded-xl px-4 text-label"
            >
              Retry
            </Button>
          </Alert>
        )}
        {loading && txs.length === 0 && !txError && (
          <div className="space-y-2" aria-busy="true">
            {[0, 1, 2].map((k) => (
              <Skeleton key={k} className="h-14 rounded-2xl" />
            ))}
          </div>
        )}
        {!loading && !txError && groups.length === 0 && (
          <p className="py-8 text-center text-body" style={{ color: 'var(--text-muted)' }}>
            {query || filterCount > 0 ? 'No transactions match.' : 'No transactions in the last 60 days.'}
          </p>
        )}

        {groups.map((g) => (
          <section key={g.date} className="flex flex-col">
            <div className="mb-1.5 flex items-baseline justify-between px-0.5">
              <h2 className="text-heading tabular-nums">{friendlyDate(g.date)}</h2>
              <span className="text-body tabular-nums" style={{ color: 'var(--text-muted)' }}>
                {formatSignedMoney(g.total, baseCurrency)}
              </span>
            </div>

            {wide ? (
              <Card variant="flat" className="divider-list overflow-hidden rounded-3xl">
                {g.items.map((t) => {
                  const selected = editTx?.id === t.id;
                  const subCount = t.subtransactions?.length ?? 0;
                  const isExpanded = subCount > 0 && expandedSplits.has(t.id);
                  const splitListId = `act-split-wide-${t.id}`;
                  const meta = [formatTransactionCategory(t), t.accountName, t.notes || null].filter(Boolean).join(' · ');
                  return (
                    <div
                      key={t.id}
                      className={`flex flex-col transition-colors${restoredTx.has(t.id) ? ' swipe-row-enter' : ''}`}
                      style={{
                        backgroundColor: selected ? 'var(--accent-soft)' : undefined,
                      }}
                    >
                      <div
                        className={`group flex items-center gap-2 px-3.5 py-2.5 ${
                          selected ? '' : '[@media(hover:hover)]:hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        <Button
                          type="button"
                          aria-current={selected ? 'true' : undefined}
                          onClick={(event) => {
                            transactionTrigger.current = event.currentTarget;
                            setEditTxId(selected ? null : t.id);
                          }}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left"
                        >
                          <Tile colorKey={t.categoryName || t.subtransactions?.[0]?.categoryName || t.payeeName} label={t.payeeName} transfer={t.isTransfer} />
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="flex items-center gap-2">
                              <span className="truncate text-body font-medium">{t.payeeName}</span>
                              {t.cleared === false && (
                                <Badge
                                  className="shrink-0 px-2 py-0.5 text-caption"
                                  style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-muted)' }}
                                >
                                  Uncleared
                                </Badge>
                              )}
                            </span>
                            <span className="truncate text-caption" style={{ color: 'var(--text-muted)' }}>
                              {meta}
                            </span>
                          </span>
                        </Button>

                        {subCount > 0 && (
                          <SplitToggleButton
                            count={subCount}
                            expanded={isExpanded}
                            onToggle={() => toggleSplit(t.id)}
                            controlsId={splitListId}
                            compact
                          />
                        )}

                        <div
                          className={`flex shrink-0 items-center gap-1 transition-opacity ${
                            selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100'
                          }`}
                        >
                          {!t.reconciled && (
                            <Button
                              type="button"
                              onClick={() => void toggleCleared(t)}
                              aria-label={t.cleared ? `Mark ${t.payeeName} uncleared` : `Mark ${t.payeeName} cleared`}
                              title={t.cleared ? 'Mark uncleared' : 'Mark cleared'}
                              className="flex h-8 min-h-0 w-8 min-w-0 items-center justify-center rounded-lg transition-colors [@media(hover:hover)]:hover:bg-[var(--bg-subtle)]"
                              style={{ color: t.cleared ? 'var(--accent-text)' : 'var(--text-muted)' }}
                            >
                              <Check className="h-4 w-4" />
                            </Button>
                          )}
                          {canDeleteTransaction(t) && (
                            <Button
                              type="button"
                              onClick={() => deleteWithUndo(t)}
                              aria-label={`Delete ${t.payeeName}`}
                              title={t.isTransfer ? 'Delete transfer' : 'Delete transaction'}
                              className="flex h-8 min-h-0 w-8 min-w-0 items-center justify-center rounded-lg transition-colors [@media(hover:hover)]:hover:bg-[var(--negative-soft)]"
                              style={{ color: 'var(--text-muted)' }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>

                        <span
                          className="min-w-[5.5rem] shrink-0 text-right text-body font-semibold tabular-nums"
                          style={{ color: t.amount > 0 ? 'var(--positive)' : 'var(--text-primary)' }}
                        >
                          {formatSignedMoney(t.amount / 100, baseCurrency)}
                        </span>
                      </div>
                      {isExpanded && t.subtransactions && (
                        <SplitBreakdown
                          id={splitListId}
                          subtransactions={t.subtransactions}
                          parentPayeeName={t.payeeName}
                          baseCurrency={baseCurrency}
                          indentClass="pl-[4.25rem]"
                          className="pr-3.5 pb-1.5"
                        />
                      )}
                    </div>
                  );
                })}
              </Card>
            ) : (
              /* Rows run edge to edge on phones so a swiped row slides off the screen edge like a native list. */
              g.items.map((t) => {
                const subCount = t.subtransactions?.length ?? 0;
                const isExpanded = subCount > 0 && expandedSplits.has(t.id);
                const splitListId = `act-split-mob-${t.id}`;
                return (
                  <div key={t.id} className="flex flex-col">
                    <SwipeRow
                      className={`-mx-5 md:-mx-10${restoredTx.has(t.id) ? ' swipe-row-enter' : ''}`}
                      right={
                        !t.reconciled
                          ? { label: t.cleared ? 'Uncleared' : 'Cleared', icon: <Check />, tone: 'accent', mode: 'return', onAction: () => toggleCleared(t) }
                          : undefined
                      }
                      left={
                        canDeleteTransaction(t)
                          ? {
                              label: 'Delete',
                              icon: <Trash2 />,
                              tone: 'negative',
                              mode: 'reveal',
                              fullSwipe: true,
                              onAction: () => true,
                              onComplete: () => deleteWithUndo(t),
                            }
                          : undefined
                      }
                    >
                      <div className="flex w-full items-center gap-2 px-5 py-2 md:px-10">
                        <Button
                          type="button"
                          onClick={(event) => {
                            transactionTrigger.current = event.currentTarget;
                            setEditTxId(t.id);
                          }}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left"
                          title="Edit transaction"
                        >
                          <Tile colorKey={t.categoryName || t.subtransactions?.[0]?.categoryName || t.payeeName} label={t.payeeName} transfer={t.isTransfer} />
                          <div className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate text-body">{t.payeeName}</span>
                            <span className="truncate text-caption" style={{ color: 'var(--text-muted)' }}>
                              {[formatTransactionCategory(t), t.accountName, t.cleared === false ? 'uncleared' : null]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          </div>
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
                              onToggle={() => toggleSplit(t.id)}
                              controlsId={splitListId}
                              compact
                            />
                            <Button
                              type="button"
                              onClick={(event) => {
                                transactionTrigger.current = event.currentTarget;
                                setEditTxId(t.id);
                              }}
                              aria-label={`Edit ${t.payeeName}`}
                              className="shrink-0 text-right text-body font-semibold tabular-nums"
                              style={{ color: t.amount > 0 ? 'var(--positive)' : 'var(--text-primary)' }}
                            >
                              {formatSignedMoney(t.amount / 100, baseCurrency)}
                            </Button>
                          </>
                        )}
                      </div>
                    </SwipeRow>
                    {isExpanded && t.subtransactions && (
                      <SplitBreakdown
                        id={splitListId}
                        subtransactions={t.subtransactions}
                        parentPayeeName={t.payeeName}
                        baseCurrency={baseCurrency}
                        indentClass="pl-[3.25rem]"
                        className="pb-1"
                      />
                    )}
                  </div>
                );
              })
            )}
          </section>
        ))}
      </div>

      {/* Desktop sticky right rail (xl+): Inspector when a transaction is selected, otherwise Summary + To review */}
      {wide && (
        <aside className="flex flex-col gap-4 xl:sticky xl:top-8 xl:col-start-2 xl:row-start-1">
          {editTx ? (
            <EditTransactionPanel
              key={editTx.id}
              transaction={editTx}
              accounts={accounts}
              categories={categories}
              payees={payees}
              baseCurrency={baseCurrency}
              onClose={closeTransactionSheet}
              onDeleted={() => {
                const label = editTx.isTransfer ? 'Transfer deleted' : 'Transaction deleted';
                closeTransactionSheet();
                onChanged(label);
              }}
              onSaved={() => {
                closeTransactionSheet();
                onChanged('Transaction updated');
              }}
              onLinkPayee={
                editTx.payee && !editTx.isTransfer
                  ? () => {
                      setLinkTx(editTx);
                      setEditTxId(null);
                    }
                  : undefined
              }
            />
          ) : loading && txs.length === 0 && !txError ? (
            <Skeleton className="h-60 rounded-3xl" aria-busy="true" />
          ) : (
            <>
              <Card as="section" variant="flat" aria-label="Monthly summary" className="rounded-3xl p-5">
                <p className="text-label" style={{ color: 'var(--text-muted)' }}>
                  {month.label} net
                </p>
                <p
                  className="mt-1 text-display tabular-nums"
                  style={{ color: month.net > 0 ? 'var(--positive)' : 'var(--text-primary)' }}
                >
                  {formatSignedMoney(month.net, baseCurrency)}
                </p>
                <p className="mt-1 text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
                  {filtered.length} transaction{filtered.length === 1 ? '' : 's'}
                  {month.uncleared > 0 ? ` · ${month.uncleared} uncleared` : ''}
                </p>

                <div className="mt-4 flex flex-col gap-1 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
                  <Button
                    type="button"
                    aria-pressed={filters.kind === 'in'}
                    onClick={() => toggleKind('in')}
                    className="-mx-2 flex items-baseline justify-between gap-3 rounded-xl px-2 py-2 text-left transition-colors [@media(hover:hover)]:hover:bg-[var(--bg-subtle)]"
                    style={{ backgroundColor: filters.kind === 'in' ? 'var(--positive-soft)' : undefined }}
                  >
                    <span className="text-body" style={{ color: 'var(--text-muted)' }}>
                      Money in
                    </span>
                    <span className="text-body font-semibold tabular-nums" style={{ color: 'var(--positive)' }}>
                      +{formatMoney(month.inc, baseCurrency)}
                    </span>
                  </Button>
                  <Button
                    type="button"
                    aria-pressed={filters.kind === 'out'}
                    onClick={() => toggleKind('out')}
                    className="-mx-2 flex items-baseline justify-between gap-3 rounded-xl px-2 py-2 text-left transition-colors [@media(hover:hover)]:hover:bg-[var(--bg-subtle)]"
                    style={{ backgroundColor: filters.kind === 'out' ? 'var(--bg-subtle)' : undefined }}
                  >
                    <span className="text-body" style={{ color: 'var(--text-muted)' }}>
                      Money out
                    </span>
                    <span className="text-body font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                      {month.out > 0 ? `−${formatMoney(month.out, baseCurrency)}` : formatMoney(0, baseCurrency)}
                    </span>
                  </Button>
                </div>
              </Card>

              <Card as="section" variant="flat" aria-label="To review" className="rounded-3xl p-5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="flex items-center gap-2 text-heading">
                    To review
                    {toReview.length > 0 ? (
                      <Badge
                        className="px-2 py-0.5 text-caption font-bold tabular-nums"
                        style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                      >
                        {toReview.length}
                      </Badge>
                    ) : (
                      <span className="text-body tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        · 0
                      </span>
                    )}
                    {rescanning && <Spinner />}
                  </h2>
                  <Menu
                    trigger={
                      <Button
                        type="button"
                        aria-label="Review options"
                        className="press -mr-2 flex h-9 w-9 items-center justify-center rounded-full"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </Button>
                    }
                    items={reviewMenuItems}
                  />
                </div>

                {queued > 0 && (
                  <p className="mt-3 flex items-center gap-2 text-caption" style={{ color: 'var(--text-muted)' }}>
                    <Spinner />
                    {queued} email{queued === 1 ? '' : 's'} being parsed…
                  </p>
                )}

                {toReview.length > 0 && (
                  <div className="mt-3.5 flex flex-col">
                    {toReview.map((ev, idx) => (
                      <div
                        key={ev.id}
                        className={idx === 0 ? 'pt-3.5' : 'mt-3.5 pt-3.5'}
                        style={{ borderTop: '1px solid var(--border-subtle)' }}
                      >
                        {renderReviewBody(ev, true)}
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              {resolvedBills.length > 0 && (
                <Card as="section" variant="flat" aria-label="Resolved bill emails" className="rounded-3xl p-5">
                  <h2 className="text-heading">Resolved bill emails</h2>
                  <div className="mt-3 flex flex-col">
                    {resolvedBills.map((event) => {
                      const matched = event.parsed?.billReview?.outcome === 'matched';
                      const bill = event.parsed?.billReview?.candidates[0];
                      return (
                        <div
                          key={event.id}
                          className="flex items-start justify-between gap-2 border-t py-2.5"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          <div className="min-w-0">
                            <p className="truncate text-body">{event.parsed?.payee || (valuesHidden ? 'Email transaction' : event.subject)}</p>
                            <p className="truncate text-caption" style={{ color: 'var(--text-muted)' }}>
                              {bill ? bill.scheduleName + ' · ' + friendlyDate(bill.date) : 'Same bank reference · ' + friendlyDate(event.received_at.slice(0, 10))}
                            </p>
                          </div>
                          <Badge className="shrink-0 px-2 py-0.5 text-caption font-semibold" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
                            {matched ? 'Matched' : 'Ignored'}
                          </Badge>
                        </div>
                      );
                    })}
                  </div>
                </Card>
              )}
            </>
          )}
        </aside>
      )}

      {billEmail && (
        <BillMatchSheet
          key={billEmail.id}
          event={billEmail}
          accountName={accountName(billEmail.parsed?.accountId)}
          currency={baseCurrency}
          busy={busyId === billEmail.id}
          onClose={() => setReviewBillId(null)}
          onDecision={(action, transactionId, remember) => void decideBill(billEmail, action, transactionId, remember)}
        />
      )}
      <ActivityFilterSheet
        open={filterSheetOpen}
        onClose={() => setFilterSheetOpen(false)}
        filters={filters}
        onChange={setFilters}
        transactions={shownTxs}
        categories={categories}
        categoryGroups={categoryGroups}
        accounts={accounts}
        resultCount={filtered.length}
      />
      {!wide && editTx && (
        <EditTransactionSheet
          key={editTx.id}
          transaction={editTx}
          accounts={accounts}
          categories={categories}
          payees={payees}
          baseCurrency={baseCurrency}
          onClose={closeTransactionSheet}
          onDeleted={() => {
            const label = editTx.isTransfer ? 'Transfer deleted' : 'Transaction deleted';
            closeTransactionSheet();
            onChanged(label);
          }}
          onSaved={() => {
            closeTransactionSheet();
            onChanged('Transaction updated');
          }}
          onLinkPayee={
            editTx.payee && !editTx.isTransfer
              ? () => {
                  setLinkTx(editTx);
                  setEditTxId(null);
                }
              : undefined
          }
        />
      )}
      <LinkPayeeSheet
        open={Boolean(linkTx)}
        onClose={closeTransactionSheet}
        raw={linkTx ? linkTx.imported_payee || linkTx.payeeName : ''}
        payees={payees}
        baseCurrency={baseCurrency}
        onLinked={({ targetName, updatedCount }) =>
          onChanged(
            updatedCount
              ? `Rule saved · ${updatedCount} previous ${updatedCount === 1 ? 'transaction' : 'transactions'} renamed to “${targetName}”`
              : `Future imports will be saved as “${targetName}”`,
          )
        }
      />

      <Sheet financialForm open={testOpen} dismissible={!testBusy} onClose={() => setTestOpen(false)} title="Test email parser" subtitle="Simulates an incoming bank alert email">
        <form onSubmit={runTest} className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="test-from" className="text-label" style={{ color: 'var(--text-secondary)' }}>
              From
            </Label>
            <Input id="test-from" value={testFrom} onChange={(e) => setTestFrom(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="test-subject" className="text-label" style={{ color: 'var(--text-secondary)' }}>
              Subject
            </Label>
            <Input id="test-subject" value={testSubject} onChange={(e) => setTestSubject(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="test-body" className="text-label" style={{ color: 'var(--text-secondary)' }}>
              Email body
            </Label>
            <Textarea id="test-body" rows={4} value={testBody} onChange={(e) => setTestBody(e.target.value)} />
          </div>
          <Button type="submit" disabled={testBusy} variant="default" className="h-12 w-full rounded-2xl text-body">
            {testBusy ? 'Parsing…' : 'Queue & parse test email'}
          </Button>
        </form>
      </Sheet>
    </div>
  );
}
