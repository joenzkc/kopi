import { useFinancialValues } from '../lib/valueVisibility';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Eye, EyeOff, GripVertical, Pencil, Plus, Search, SlidersHorizontal, X } from 'lucide-react';
import type { ActualCategory } from '@shared/types';
import { apiFetch } from '../lib/api';
import { peekLaunchCache } from '../lib/launchCache';
import { parseAmountCents } from '../lib/amount';
import { WIDE_QUERY, useMediaQuery } from '../lib/useMediaQuery';
import {
  accountActualCents,
  accountInvestCents,
  summarizeOpenAccounts,
  type AccountGroup,
  type ManagedAccount,
} from '../lib/accountsSummary';
import { Sheet } from '../components/Sheet';
import { Tile } from '../components/Tile';
import { AccountKindSegmented, AccountManagePanel, KIND_HELP } from '../components/accounts/AccountManagePanel';
import { AccountsSummaryPanel } from '../components/accounts/AccountsSummaryPanel';
import { AddToGroupSheet } from '../components/accounts/AddToGroupSheet';
import { Button } from '@client/components/ui/button';
import { Checkbox } from '@client/components/ui/checkbox';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@client/components/ui/collapsible';
import { Input } from '@client/components/ui/input';
import { Label } from '@client/components/ui/label';
import { Select } from '@client/components/ui/select';
import { Alert } from '@client/components/ui/alert';
import { Skeleton } from '@client/components/ui/skeleton';

/** Edit-mode controls slide/fade in instead of popping. They stay mounted (inert while hidden) so they can animate. */
const EDIT_MOTION = 'transition-[width,margin,opacity,scale,flex-grow] duration-200 ease-[var(--ease-out)] motion-reduce:transition-none';

interface AccountsPageProps {
  categories: ActualCategory[];
  baseCurrency: string;
  dataVersion: number;
  /** Whether the Accounts tab is currently visible (guards page-level keyboard shortcuts). */
  active: boolean;
  /** Account ids hidden from the Home screen carousel. */
  hiddenHomeAccounts: string[];
  onToggleHome: (accountId: string, show: boolean) => void;
  /** Opens one account's transaction history. */
  onOpenAccount: (accountId: string) => void;
  /** Edit mode (Home ticks, group edits, tap to manage), toggled by the pen button in the page header. */
  editing: boolean;
  onToggleEditing: () => void;
  onChanged: (message: string) => void;
  onToast: (msg: string, tone?: 'success' | 'error') => void;
}

const muted = { color: 'var(--text-muted)' };

export function AccountsPage({
  categories,
  baseCurrency,
  dataVersion,
  active,
  hiddenHomeAccounts,
  onToggleHome,
  onOpenAccount,
  editing,
  onToggleEditing,
  onChanged,
  onToast,
}: AccountsPageProps) {
  const { formatMoney, valuesHidden } = useFinancialValues();
  const wide = useMediaQuery(WIDE_QUERY);
  const finePointer = useMediaQuery('(pointer: fine)');

  // After a cold start, open on what was shown last time; load() replaces it moments later.
  const [launch] = useState(() => peekLaunchCache<{ accounts: ManagedAccount[]; groups?: AccountGroup[] }>('/api/accounts'));
  const [accounts, setAccounts] = useState<ManagedAccount[]>(() => launch?.data.accounts ?? []);
  const [groups, setGroups] = useState<AccountGroup[]>(() => launch?.data.groups ?? []);
  const [loading, setLoading] = useState(() => !launch);
  const [error, setError] = useState<string | null>(null);
  const [showClosed, setShowClosed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  // Drag-and-drop: reorder rows within a group and move between groups on desktop
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null); // group id or '__ungrouped__'
  const [dropSlot, setDropSlot] = useState<{ accountId: string; position: 'before' | 'after' } | null>(null);

  // Add account sheet
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newOff, setNewOff] = useState(false);
  const [newBalance, setNewBalance] = useState('');
  const [newGroup, setNewGroup] = useState('');
  const [addFieldError, setAddFieldError] = useState<{ field: 'name' | 'balance'; text: string } | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);

  // Group sheet (new / rename / delete) & bulk add-to-group picker
  const [groupSheet, setGroupSheet] = useState<{ mode: 'new' } | { mode: 'edit'; group: AccountGroup } | null>(null);
  const [groupName, setGroupName] = useState('');
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState(false);
  const [addingToGroup, setAddingToGroup] = useState<AccountGroup | null>(null);

  // Selected account for manage panel (right column on xl+, bottom sheet below xl)
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const money = useCallback((cents: number) => formatMoney(cents / 100, baseCurrency), [baseCurrency, formatMoney]);
  const negColor = (cents: number) => (!valuesHidden && cents < 0 ? 'var(--negative)' : undefined);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<{ accounts: ManagedAccount[]; groups?: AccountGroup[] }>('/api/accounts');
      setAccounts(res.accounts);
      setGroups(res.groups || []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load accounts');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  const openAddSheet = useCallback(() => {
    setSheetError(null);
    setAddFieldError(null);
    setAddOpen(true);
  }, []);

  // Desktop keyboard shortcuts: / focuses search, N opens Add account, E toggles edit mode.
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return;
      }
      if (addOpen || groupSheet || addingToGroup || (!wide && selectedId)) return;
      if (e.key === '/') {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        openAddSheet();
      } else if (e.key === 'e' || e.key === 'E') {
        e.preventDefault();
        onToggleEditing();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, addOpen, groupSheet, addingToGroup, wide, selectedId, openAddSheet, onToggleEditing]);

  const open = useMemo(() => accounts.filter((a) => !a.closed), [accounts]);
  const closed = useMemo(() => accounts.filter((a) => a.closed), [accounts]);
  const stats = useMemo(() => summarizeOpenAccounts(open), [open]);

  const trimmedQuery = query.trim().toLowerCase();
  const matchesQuery = useCallback(
    (a: ManagedAccount) => {
      if (!trimmedQuery) return true;
      if (a.name.toLowerCase().includes(trimmedQuery)) return true;
      const kind = a.offbudget ? 'off budget' : 'on budget';
      if (kind.includes(trimmedQuery)) return true;
      return a.links.some((l) => l.label.toLowerCase().includes(trimmedQuery));
    },
    [trimmedQuery],
  );

  const filteredOpen = useMemo(() => open.filter(matchesQuery), [open, matchesQuery]);
  const filteredClosed = useMemo(() => closed.filter(matchesQuery), [closed, matchesQuery]);
  const groupIds = useMemo(() => new Set(groups.map((g) => g.id)), [groups]);
  const ungrouped = useMemo(
    () => filteredOpen.filter((a) => !a.account_group_id || !groupIds.has(a.account_group_id)),
    [filteredOpen, groupIds],
  );
  const selected = useMemo(() => accounts.find((a) => a.id === selectedId) || null, [accounts, selectedId]);

  async function run(action: () => Promise<unknown>, success: string, after?: () => void) {
    setBusy(true);
    setSheetError(null);
    try {
      await action();
      after?.();
      onChanged(success);
      await load();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Something went wrong';
      setSheetError(msg);
      onToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  function createAccount(e: React.FormEvent) {
    e.preventDefault();
    const name = newName.trim();
    const balanceCents = newBalance.trim() ? parseAmountCents(newBalance) : 0;
    if (!name) {
      setAddFieldError({ field: 'name', text: 'Give the account a name.' });
      return;
    }
    if (balanceCents === null) {
      setAddFieldError({ field: 'balance', text: 'Starting balance must be a number.' });
      return;
    }
    setAddFieldError(null);
    void run(
      () =>
        apiFetch('/api/accounts', {
          method: 'POST',
          body: JSON.stringify({ name, offbudget: newOff, initialBalance: balanceCents / 100, accountGroupId: newGroup || null }),
        }),
      `Added "${name}"`,
      () => {
        setAddOpen(false);
        setNewName('');
        setNewBalance('');
        setNewOff(false);
        setNewGroup('');
      },
    );
  }

  function openGroupSheet(group?: AccountGroup) {
    setGroupSheet(group ? { mode: 'edit', group } : { mode: 'new' });
    setGroupName(group?.name || '');
    setConfirmDeleteGroup(false);
    setSheetError(null);
  }

  function saveGroup(e: React.FormEvent) {
    e.preventDefault();
    if (!groupSheet) return;
    const name = groupName.trim();
    if (!name) return setSheetError('Give the group a name.');
    if (groupSheet.mode === 'new') {
      void run(() => apiFetch('/api/accounts/groups', { method: 'POST', body: JSON.stringify({ name }) }), `Created "${name}"`, () => setGroupSheet(null));
    } else {
      if (name === groupSheet.group.name) return setGroupSheet(null);
      void run(
        () => apiFetch(`/api/accounts/groups/${groupSheet.group.id}`, { method: 'PATCH', body: JSON.stringify({ name }) }),
        `Renamed to "${name}"`,
        () => setGroupSheet(null),
      );
    }
  }

  function deleteGroup() {
    if (!groupSheet || groupSheet.mode !== 'edit') return;
    const g = groupSheet.group;
    void run(() => apiFetch(`/api/accounts/groups/${g.id}`, { method: 'DELETE' }), `Deleted "${g.name}"`, () => setGroupSheet(null));
  }

  function moveAccountToGroup(accountId: string, groupId: string | null) {
    const acc = open.find((a) => a.id === accountId);
    if (!acc) return;
    const currentGroupId = acc.account_group_id && groupIds.has(acc.account_group_id) ? acc.account_group_id : null;
    if (currentGroupId === groupId) return;
    const targetGroup = groupId ? groups.find((g) => g.id === groupId) : null;
    void run(
      () => apiFetch(`/api/accounts/${accountId}`, { method: 'PATCH', body: JSON.stringify({ accountGroupId: groupId }) }),
      targetGroup ? `Moved ${acc.name} to ${targetGroup.name}` : `${acc.name} is now ungrouped`,
    );
  }

  function reorderAccount(sourceId: string, targetId: string, position: 'before' | 'after') {
    if (sourceId === targetId) return;
    const source = accounts.find((a) => a.id === sourceId);
    const target = accounts.find((a) => a.id === targetId);
    if (!source || !target || source.closed || target.closed) return;

    const sourceGroupId = source.account_group_id && groupIds.has(source.account_group_id) ? source.account_group_id : null;
    const targetGroupId = target.account_group_id && groupIds.has(target.account_group_id) ? target.account_group_id : null;

    const prevAccounts = accounts;
    const withoutSource = accounts.filter((a) => a.id !== sourceId);
    const targetIdx = withoutSource.findIndex((a) => a.id === targetId);
    if (targetIdx < 0) return;
    const insertAt = position === 'after' ? targetIdx + 1 : targetIdx;
    const updatedSource: ManagedAccount =
      sourceGroupId !== targetGroupId ? { ...source, account_group_id: targetGroupId } : source;
    const nextAccounts = [...withoutSource.slice(0, insertAt), updatedSource, ...withoutSource.slice(insertAt)];

    const orderUnchanged = nextAccounts.every((a, i) => a.id === accounts[i].id);
    if (orderUnchanged && sourceGroupId === targetGroupId) return;

    setAccounts(nextAccounts);
    const nextIds = nextAccounts.map((a) => a.id);

    if (sourceGroupId !== targetGroupId) {
      const targetGroup = targetGroupId ? groups.find((g) => g.id === targetGroupId) : null;
      void run(
        async () => {
          await apiFetch(`/api/accounts/${sourceId}`, { method: 'PATCH', body: JSON.stringify({ accountGroupId: targetGroupId }) });
          await apiFetch('/api/accounts/order', { method: 'PUT', body: JSON.stringify({ accountIds: nextIds }) });
        },
        targetGroup ? `Moved ${source.name} to ${targetGroup.name}` : `${source.name} is now ungrouped`,
      );
      return;
    }

    void apiFetch('/api/accounts/order', {
      method: 'PUT',
      body: JSON.stringify({ accountIds: nextIds }),
    }).catch((err) => {
      setAccounts(prevAccounts);
      onToast(err instanceof Error ? err.message : 'Could not save account order', 'error');
    });
  }

  function nudgeAccountInList(accountId: string, siblings: ManagedAccount[], delta: -1 | 1) {
    const idx = siblings.findIndex((a) => a.id === accountId);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= siblings.length) return;
    reorderAccount(accountId, siblings[nextIdx].id, delta < 0 ? 'before' : 'after');
  }

  const handlePanelSaved = useCallback(
    async (message: string, closePanel?: boolean) => {
      if (closePanel) setSelectedId(null);
      onChanged(message);
      await load();
    },
    [onChanged, load],
  );

  const row = (a: ManagedAccount, i: number, list: ManagedAccount[]) => {
    const actualCents = accountActualCents(a);
    const investCents = accountInvestCents(a);
    const onHome = !hiddenHomeAccounts.includes(a.id);
    const isSelected = selectedId === a.id;
    const linkCount = a.links.filter((l) => l.kind !== 'alert').length || a.links.length;

    const metaParts: string[] = [];
    if (a.closed) {
      metaParts.push('Closed');
    } else {
      if (editing && !onHome) metaParts.push('Hidden from Home');
      metaParts.push(a.offbudget ? 'Off budget' : 'On budget');
      if (!editing && !onHome) metaParts.push('Hidden from Home');
    }
    if (a.linkedHoldings > 0) {
      metaParts.push(`${a.linkedHoldings} holding${a.linkedHoldings === 1 ? '' : 's'}`);
    }
    if (linkCount > 0) {
      metaParts.push(`${linkCount} email link${linkCount === 1 ? '' : 's'}`);
    }

    const balanceSub = investCents !== null
      ? `Invest ${formatMoney(investCents / 100, baseCurrency, !wide && Math.abs(investCents) >= 1_000_000)}`
      : null;

    const dragEnabled = wide && finePointer && !editing && !trimmedQuery && (open.length > 1 || groups.length > 0);
    const canDrag = dragEnabled && !a.closed && !busy && (list.length > 1 || groups.length > 0);
    const showBefore = dropSlot?.accountId === a.id && dropSlot.position === 'before' && draggingId !== a.id;
    const showAfter = dropSlot?.accountId === a.id && dropSlot.position === 'after' && draggingId !== a.id;

    return (
      <div
        key={a.id}
        draggable={canDrag}
        onDragStart={(e) => {
          if (!canDrag) return;
          setDraggingId(a.id);
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', a.id);
        }}
        onDragOver={
          canDrag
            ? (e) => {
                if (!draggingId || draggingId === a.id) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                const rect = e.currentTarget.getBoundingClientRect();
                const pos = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                if (dropSlot?.accountId !== a.id || dropSlot.position !== pos) {
                  setDropSlot({ accountId: a.id, position: pos });
                }
              }
            : undefined
        }
        onDragLeave={
          canDrag
            ? (e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null) && dropSlot?.accountId === a.id) {
                  setDropSlot(null);
                }
              }
            : undefined
        }
        onDrop={
          canDrag
            ? (e) => {
                if (!draggingId || draggingId === a.id) return;
                e.preventDefault();
                e.stopPropagation();
                const id = e.dataTransfer.getData('text/plain') || draggingId;
                const pos = dropSlot?.accountId === a.id ? dropSlot.position : 'before';
                setDropSlot(null);
                setDropTarget(null);
                setDraggingId(null);
                if (id) reorderAccount(id, a.id, pos);
              }
            : undefined
        }
        onDragEnd={() => {
          setDraggingId(null);
          setDropTarget(null);
          setDropSlot(null);
        }}
        className={`group relative flex items-center px-4 transition-colors duration-150 ${isSelected ? '' : '[@media(hover:hover)]:hover:bg-[var(--bg-hover)]'}`}
        style={{
          borderTop: i === 0 ? 'none' : '1px solid var(--border-subtle)',
          opacity: draggingId === a.id ? 0.45 : a.closed ? 0.72 : 1,
          backgroundColor: isSelected ? 'var(--accent-soft)' : undefined,
        }}
      >
        {showBefore && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-3 top-0 h-0.5 rounded-full"
            style={{ backgroundColor: 'var(--accent)' }}
          />
        )}
        {canDrag ? (
          <Button
            type="button"
            aria-label={`Reorder ${a.name} (use Up or Down arrows)`}
            title="Drag to reorder or move between groups"
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                nudgeAccountInList(a.id, list, -1);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                nudgeAccountInList(a.id, list, 1);
              }
            }}
            className="-ml-1.5 mr-1.5 flex h-8 min-h-0 w-6 min-w-0 shrink-0 cursor-grab items-center justify-center rounded-lg opacity-35 transition-opacity duration-150 hover:opacity-80 focus-visible:opacity-100 group-hover:opacity-80 active:cursor-grabbing"
            style={muted}
          >
            <GripVertical className="h-4 w-4" />
          </Button>
        ) : dragEnabled ? (
          <span aria-hidden="true" className="-ml-1.5 mr-1.5 w-6 shrink-0" />
        ) : null}
        {!a.closed && (
          <div
            inert={!editing}
            className={`flex shrink-0 overflow-hidden ${EDIT_MOTION} ${editing ? '-ml-2.5 mr-1 w-11 opacity-100' : 'ml-0 mr-0 w-0 opacity-0'}`}
          >
            <Checkbox
              checked={onHome}
              onCheckedChange={(checked) => onToggleHome(a.id, checked)}
              aria-label={`Show ${a.name} on Home`}
              title="Show on Home"
            />
          </div>
        )}
        <Button
          type="button"
          onClick={() => (editing || a.closed ? setSelectedId(a.id) : onOpenAccount(a.id))}
          title={editing || a.closed ? `Manage ${a.name}` : `${a.name} transactions`}
          aria-current={isSelected ? 'true' : undefined}
          className="press flex min-w-0 flex-1 items-center gap-3 py-3 text-left"
        >
          <Tile colorKey={a.name} label={a.name} size={wide ? 36 : 40} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="line-clamp-2 text-body [overflow-wrap:anywhere]">{a.name}</span>
            <span className="sr-only">, </span>
            <span
              key={editing ? 'edit' : 'browse'}
              className="truncate text-caption motion-safe:animate-[tab-fade_200ms_ease]"
              style={muted}
            >
              {metaParts.join(' · ')}
            </span>
          </span>
          <span className="sr-only">, </span>
          {!wide && (
            <>
              {!editing && (
                <span className="flex shrink-0 flex-col items-end">
                  <span className="text-body font-semibold tabular-nums" style={{ color: negColor(actualCents) }}>
                    {money(actualCents)}
                  </span>
                  {balanceSub && (
                    <span className="text-caption tabular-nums" style={muted}>
                      {balanceSub}
                    </span>
                  )}
                </span>
              )}
              {editing || a.closed ? (
                <Pencil className="h-4 w-4 shrink-0" aria-hidden="true" style={muted} />
              ) : (
                <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" style={muted} />
              )}
            </>
          )}
        </Button>

        {wide && (
          <div className="ml-2 flex shrink-0 items-center gap-1.5">
            {!a.closed && !editing && (
              <div
                className={`flex items-center gap-0.5 transition-opacity duration-150 ${
                  isSelected ? 'opacity-100' : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100'
                }`}
              >
                <Button
                  type="button"
                  onClick={() => onToggleHome(a.id, !onHome)}
                  aria-label={onHome ? `Hide ${a.name} from Home` : `Show ${a.name} on Home`}
                  title={onHome ? 'Hide from Home' : 'Show on Home'}
                  className="flex h-8 min-h-0 w-8 min-w-0 items-center justify-center rounded-full transition-colors [@media(hover:hover)]:hover:bg-[var(--bg-subtle)]"
                  style={onHome ? muted : { color: 'var(--text-secondary)' }}
                >
                  {onHome ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                </Button>
                <Button
                  type="button"
                  onClick={() => setSelectedId(isSelected ? null : a.id)}
                  aria-label={`Manage ${a.name}`}
                  title="Manage account"
                  className="flex h-8 min-h-0 w-8 min-w-0 items-center justify-center rounded-full transition-colors [@media(hover:hover)]:hover:bg-[var(--bg-subtle)]"
                  style={isSelected ? { color: 'var(--accent-text)' } : muted}
                >
                  <SlidersHorizontal className="h-4 w-4" />
                </Button>
              </div>
            )}
            <span className="flex min-w-[6.5rem] flex-col items-end text-right">
              <span className="text-body font-semibold tabular-nums" style={{ color: negColor(actualCents) }}>
                {money(actualCents)}
              </span>
              {balanceSub && (
                <span className="text-caption tabular-nums" style={muted}>
                  {balanceSub}
                </span>
              )}
            </span>
          </div>
        )}
        {showAfter && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-3 bottom-0 h-0.5 rounded-full"
            style={{ backgroundColor: 'var(--accent)' }}
          />
        )}
      </div>
    );
  };

  const section = (title: string, list: ManagedAccount[], opts?: { group?: AccountGroup; showTotal?: boolean; dropKey?: string }) => {
    const group = opts?.group;
    const showTotal = opts?.showTotal ?? true;
    const dropKey = opts?.dropKey;
    const totalCents = list.reduce((sum, a) => sum + accountActualCents(a), 0);
    const isDropTarget = Boolean(dropKey && dropTarget === dropKey && draggingId);
    const draggingAccount = draggingId ? open.find((a) => a.id === draggingId) : null;
    const draggingGroupKey = draggingAccount
      ? draggingAccount.account_group_id && groupIds.has(draggingAccount.account_group_id)
        ? draggingAccount.account_group_id
        : '__ungrouped__'
      : null;
    const isAvailableDrop = Boolean(dropKey && draggingId && draggingGroupKey !== dropKey);
    const canDrop = Boolean(wide && dropKey);

    return (
      <section
        key={group?.id ?? title}
        className="flex flex-col gap-2"
        onDragOver={
          canDrop
            ? (e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (dropTarget !== dropKey) setDropTarget(dropKey!);
              }
            : undefined
        }
        onDragLeave={
          canDrop
            ? (e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null) && dropTarget === dropKey) {
                  setDropTarget(null);
                }
              }
            : undefined
        }
        onDrop={
          canDrop
            ? (e) => {
                e.preventDefault();
                const id = e.dataTransfer.getData('text/plain') || draggingId;
                setDropTarget(null);
                setDraggingId(null);
                if (id) moveAccountToGroup(id, group?.id ?? null);
              }
            : undefined
        }
      >
        <div className={`group/header flex items-center justify-between gap-2 ${wide ? 'px-4' : 'px-1'}`}>
          <div className="flex min-w-0 items-center gap-1">
            <h2 className="truncate text-heading">{title}</h2>
            {group && (
              <Button
                type="button"
                inert={!editing && !wide}
                onClick={() => openGroupSheet(group)}
                aria-label={`Rename or delete ${group.name}`}
                title="Rename or delete group"
                className={`-my-2 flex shrink-0 items-center justify-center rounded-full [@media(hover:hover)]:hover:bg-[var(--bg-hover)] ${EDIT_MOTION} ${
                  editing
                    ? 'h-11 w-11 opacity-100'
                    : wide
                      ? 'h-9 min-h-0 w-9 min-w-0 opacity-0 group-focus-within/header:opacity-100 group-hover/header:opacity-100 [@media(hover:none)]:opacity-100'
                      : 'h-0 min-h-0 w-0 min-w-0 overflow-hidden opacity-0'
                }`}
                style={muted}
              >
                <Pencil className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
          {showTotal && (
            <span className="shrink-0 text-body font-semibold tabular-nums" style={{ color: negColor(totalCents) ?? 'var(--text-muted)' }}>
              {money(totalCents)}
            </span>
          )}
        </div>
        <div
          className={`flex flex-col overflow-hidden rounded-3xl border transition-colors duration-150 ${isAvailableDrop && !isDropTarget ? 'border-dashed' : ''}`}
          style={{
            backgroundColor: isDropTarget ? 'var(--accent-soft)' : 'var(--bg-surface)',
            borderColor: isDropTarget ? 'var(--accent-border)' : isAvailableDrop ? 'var(--border-strong)' : 'transparent',
          }}
        >
          {list.length ? (
            list.map((item, idx) => row(item, idx, list))
          ) : (
            <div className="flex items-center justify-between gap-3 px-4 py-4">
              <p className="text-body" style={muted}>
                No accounts in this group yet.
              </p>
              {group && open.length > 0 && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setAddingToGroup(group)}
                  className="flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl px-3 text-label"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add accounts</span>
                </Button>
              )}
            </div>
          )}
        </div>
      </section>
    );
  };

  const showSearch = wide || accounts.length >= 6 || query.length > 0;

  const toolbar = (
    <div className="flex flex-wrap items-center gap-2">
      {showSearch && (
        <div className="relative min-w-[12rem] flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2" aria-hidden="true" style={muted} />
          <Input
            ref={searchRef}
            type="text"
            role="searchbox"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={wide ? 'Filter accounts… (/)' : 'Filter accounts…'}
            aria-label="Filter accounts"
            className="h-11 rounded-2xl pl-10 pr-10"
            style={{ backgroundColor: 'var(--bg-surface)' }}
          />
          {query && (
            <Button
              type="button"
              onClick={() => {
                setQuery('');
                searchRef.current?.focus();
              }}
              aria-label="Clear filter"
              className="absolute right-1 top-1/2 flex h-9 min-h-0 w-9 min-w-0 -translate-y-1/2 items-center justify-center rounded-full"
              style={muted}
            >
              <X className="h-4 w-4" />
            </Button>
          )}
        </div>
      )}
      {wide && (
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => openGroupSheet()}
            className="flex h-11 items-center gap-1.5 rounded-2xl px-4 text-label"
          >
            <Plus className="h-4 w-4" />
            <span>Add group</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={openAddSheet}
            className="flex h-11 items-center gap-1.5 rounded-2xl px-4 text-label"
          >
            <Plus className="h-4 w-4" />
            <span>Add account</span>
          </Button>
        </div>
      )}
    </div>
  );

  const visibleGroups = groups
    .map((g) => ({ g, list: filteredOpen.filter((a) => a.account_group_id === g.id) }))
    .filter(({ list }) => (trimmedQuery ? list.length > 0 : editing || wide || list.length > 0));

  const showUngrouped =
    trimmedQuery ? ungrouped.length > 0 : ungrouped.length > 0 || groups.length === 0 || Boolean(draggingId);

  const accountLists = (
    <div className="flex min-w-0 flex-col gap-5">
      {!wide && !loading && !error && open.length > 0 && (
        <AccountsSummaryPanel stats={stats} baseCurrency={baseCurrency} openCount={open.length} compact />
      )}

      {!loading && !error && (showSearch || wide) && toolbar}

      {error && (
        <Alert
          variant="destructive-banner"
          className="flex items-center justify-between gap-3 rounded-2xl p-4"
        >
          <span className="min-w-0 text-body font-semibold">{error}</span>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setLoading(true);
              void load();
            }}
            className="min-h-10 shrink-0 rounded-xl px-4 text-label"
          >
            Retry
          </Button>
        </Alert>
      )}

      {loading && accounts.length === 0 && !error && <Skeleton className="h-48 rounded-3xl" aria-busy="true" />}

      {!loading && !error && (
        <>
          {visibleGroups.map(({ g, list }) => section(g.name, list, { group: g, dropKey: g.id }))}
          {showUngrouped &&
            section(groups.length ? 'Ungrouped' : 'Accounts', ungrouped, {
              dropKey: groups.length ? '__ungrouped__' : undefined,
            })}

          {trimmedQuery && visibleGroups.length === 0 && ungrouped.length === 0 && filteredClosed.length === 0 && (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <p className="text-body" style={muted}>
                No accounts match “{query.trim()}”.
              </p>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setQuery('');
                  searchRef.current?.focus();
                }}
                className="min-h-11 rounded-xl px-4 text-label"
              >
                Clear filter
              </Button>
            </div>
          )}

          {!wide && (
            <div className="flex">
              <Button
                type="button"
                variant="secondary"
                onClick={openAddSheet}
                className="flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl text-body"
              >
                <Plus className="h-4 w-4" />
                Add account
              </Button>
              <div inert={!editing} className={`flex basis-0 overflow-hidden ${EDIT_MOTION} ${editing ? 'ml-2 grow opacity-100' : 'ml-0 w-0 grow-0 opacity-0'}`}>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => openGroupSheet()}
                  className="flex h-12 min-w-0 w-full items-center justify-center gap-2 whitespace-nowrap rounded-2xl text-body"
                >
                  <Plus className="h-4 w-4 shrink-0" />
                  Add group
                </Button>
              </div>
            </div>
          )}

          {filteredClosed.length > 0 && (
            <>
              <CollapsibleTrigger
                className="inline-flex min-h-11 items-center self-center rounded-xl px-4 text-label transition-colors [@media(hover:hover)]:hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--accent-text)' }}
              >
                {showClosed
                  ? 'Hide closed accounts'
                  : `Show ${filteredClosed.length} closed account${filteredClosed.length === 1 ? '' : 's'}`}
              </CollapsibleTrigger>
              <CollapsibleContent asChild>
                {section('Closed', filteredClosed, { showTotal: false })}
              </CollapsibleContent>
            </>
          )}
        </>
      )}
    </div>
  );

  const sheets = (
    <>
      {/* ---------- Add account ---------- */}
      <Sheet
        financialForm
        open={addOpen}
        dirty={newName !== '' || newBalance !== '' || newOff || newGroup !== ''}
        dismissible={!busy}
        onClose={() => setAddOpen(false)}
        title="Add account"
        subtitle="Creates the account in Actual"
      >
        <form onSubmit={createAccount} className="flex flex-col gap-4">
          <div>
            <Label htmlFor="acc-name" className="mb-1 block text-label" style={{ color: 'var(--text-secondary)' }}>
              Name
            </Label>
            <Input
              id="acc-name"
              value={newName}
              aria-invalid={addFieldError?.field === 'name' ? true : undefined}
              aria-describedby={addFieldError?.field === 'name' ? 'acc-name-err' : undefined}
              onChange={(e) => {
                setNewName(e.target.value);
                if (addFieldError?.field === 'name') setAddFieldError(null);
              }}
              placeholder="e.g. Everyday Savings"
              maxLength={100}
            />
            {addFieldError?.field === 'name' && (
              <Alert as="p" id="acc-name-err" variant="field" className="mt-1">
                {addFieldError.text}
              </Alert>
            )}
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-label" style={{ color: 'var(--text-secondary)' }}>
              Type
            </span>
            <AccountKindSegmented value={newOff} onChange={setNewOff} label="Account type" />
            <p className="text-caption" style={muted}>
              {newOff ? KIND_HELP.tracking : KIND_HELP.budget}
            </p>
          </div>
          {groups.length > 0 && (
            <div>
              <Label htmlFor="acc-group" className="mb-1 block text-label" style={{ color: 'var(--text-secondary)' }}>
                Group
              </Label>
              <Select
                id="acc-group"
                value={newGroup}
                onValueChange={setNewGroup}
                placeholder="Ungrouped"
                options={[{ value: '', label: 'Ungrouped' }, ...groups.map((g) => ({ value: g.id, label: g.name }))]}
              />
            </div>
          )}
          <div>
            <Label htmlFor="acc-balance" className="mb-1 block text-label" style={{ color: 'var(--text-secondary)' }}>
              Starting balance ({baseCurrency})
            </Label>
            <Input
              id="acc-balance"
              inputMode="text"
              value={newBalance}
              aria-invalid={addFieldError?.field === 'balance' ? true : undefined}
              aria-describedby={addFieldError?.field === 'balance' ? 'acc-balance-err' : undefined}
              onChange={(e) => {
                setNewBalance(e.target.value);
                if (addFieldError?.field === 'balance') setAddFieldError(null);
              }}
              placeholder="0.00"
              className="tabular-nums"
            />
            {addFieldError?.field === 'balance' ? (
              <Alert as="p" id="acc-balance-err" variant="field" className="mt-1">
                {addFieldError.text}
              </Alert>
            ) : (
              <p className="mt-1 text-caption" style={muted}>
                Use a negative number for a credit card or loan you owe on.
              </p>
            )}
          </div>
          {sheetError && (
            <Alert as="p" variant="destructive">
              {sheetError}
            </Alert>
          )}
          <Button type="submit" disabled={busy} variant="default" className="h-12 rounded-2xl text-body">
            {busy ? 'Adding…' : 'Add account'}
          </Button>
        </form>
      </Sheet>

      {/* ---------- New / edit group ---------- */}
      <Sheet
        open={Boolean(groupSheet)}
        dirty={groupName !== (groupSheet?.mode === 'edit' ? groupSheet.group.name : '')}
        dismissible={!busy}
        onClose={() => setGroupSheet(null)}
        title={groupSheet?.mode === 'edit' ? 'Edit group' : 'New group'}
        subtitle="Groups are shared with the sidebar in Actual"
      >
        {groupSheet && (
          <form onSubmit={saveGroup} className="flex flex-col gap-4">
            <div>
              <Label htmlFor="group-name" className="mb-1 block text-label" style={{ color: 'var(--text-secondary)' }}>
                Name
              </Label>
              <Input
                id="group-name"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="e.g. Savings"
                maxLength={60}
              />
            </div>
            {sheetError && (
              <Alert as="p" variant="destructive">
                {sheetError}
              </Alert>
            )}
            <Button type="submit" disabled={busy} variant="default" className="h-12 rounded-2xl text-body">
              {busy ? 'Saving…' : groupSheet.mode === 'edit' ? 'Save' : 'Create group'}
            </Button>
            {groupSheet.mode === 'edit' && (
              <div className="flex flex-col gap-3 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
                {!confirmDeleteGroup ? (
                  <Button
                    type="button"
                    variant="destructive-soft"
                    onClick={() => setConfirmDeleteGroup(true)}
                    className="h-12 rounded-2xl text-body"
                  >
                    Delete group…
                  </Button>
                ) : (
                  <>
                    <p className="text-caption leading-relaxed" style={muted}>
                      The accounts in “{groupSheet.group.name}” stay as they are and become ungrouped. Nothing else changes.
                    </p>
                    <div className="flex gap-2">
                      <Button type="button" onClick={() => setConfirmDeleteGroup(false)} variant="secondary" className="h-12 flex-1 rounded-2xl text-body">
                        Keep group
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        disabled={busy}
                        onClick={deleteGroup}
                        className="h-12 flex-1 rounded-2xl text-body"
                      >
                        {busy ? 'Deleting…' : 'Delete group'}
                      </Button>
                    </div>
                  </>
                )}
              </div>
            )}
          </form>
        )}
      </Sheet>

      {/* ---------- Add multiple accounts to a group ---------- */}
      {addingToGroup && (
        <AddToGroupSheet
          key={addingToGroup.id}
          group={addingToGroup}
          candidates={open.filter((a) => a.account_group_id !== addingToGroup.id)}
          groups={groups}
          baseCurrency={baseCurrency}
          onClose={() => setAddingToGroup(null)}
          onSaved={(msg) => handlePanelSaved(msg)}
        />
      )}

      {/* ---------- Mobile manage sheet ---------- */}
      {!wide && selected && (
        <AccountManagePanel
          key={selected.id}
          account={selected}
          openAccounts={open}
          groups={groups}
          categories={categories}
          baseCurrency={baseCurrency}
          onHome={!hiddenHomeAccounts.includes(selected.id)}
          onToggleHome={onToggleHome}
          onOpenTransactions={onOpenAccount}
          onClose={() => setSelectedId(null)}
          onSaved={handlePanelSaved}
          onToast={onToast}
        />
      )}
    </>
  );

  if (wide) {
    return (
      <Collapsible open={showClosed} onOpenChange={setShowClosed}>
        <div className="grid grid-cols-[minmax(0,1fr)_24rem] items-start gap-8">
          {accountLists}
          <div className="sticky top-6">
            {selected ? (
              <AccountManagePanel
                key={selected.id}
                inline
                account={selected}
                openAccounts={open}
                groups={groups}
                categories={categories}
                baseCurrency={baseCurrency}
                onHome={!hiddenHomeAccounts.includes(selected.id)}
                onToggleHome={onToggleHome}
                onOpenTransactions={onOpenAccount}
                onClose={() => setSelectedId(null)}
                onSaved={handlePanelSaved}
                onToast={onToast}
              />
            ) : loading && accounts.length === 0 ? (
              <Skeleton className="h-56 rounded-3xl" aria-busy="true" />
            ) : (
              <AccountsSummaryPanel stats={stats} baseCurrency={baseCurrency} openCount={open.length} />
            )}
          </div>
        </div>
        {sheets}
      </Collapsible>
    );
  }

  return (
    <Collapsible open={showClosed} onOpenChange={setShowClosed}>
      {accountLists}
      {sheets}
    </Collapsible>
  );
}
