import React, { useMemo, useState } from 'react';
import { AlertTriangle, ArrowUpRight, CreditCard, X } from 'lucide-react';
import type { AccountLink, ActualCategory } from '@shared/types';
import { apiFetch } from '../../lib/api';
import { useFinancialValues } from '../../lib/valueVisibility';
import { accountDisplayCents, cleanLinkLabel, type AccountGroup, type ManagedAccount } from '../../lib/accountsSummary';
import { Sheet } from '../Sheet';
import { Button } from '@client/components/ui/button';
import { RadioGroup, RadioGroupItem } from '@client/components/ui/radio-group';
import { SegmentThumb } from '@client/components/ui/segment-thumb';
import { Switch, SwitchThumb } from '@client/components/ui/switch';
import { Input } from '@client/components/ui/input';
import { Label } from '@client/components/ui/label';
import { Select } from '@client/components/ui/select';
import { Alert } from '@client/components/ui/alert';

const KNOWN_ISSUERS = ['DBS', 'UOB', 'OCBC', 'Citi', 'MariBank', 'HSBC', 'StanChart', 'Amex', 'Trust', 'GXS', 'Revolut', 'Wise', 'YouTrip'];

export const KIND_HELP = {
  budget: 'Counts toward your monthly budget. For bank accounts and credit cards you spend from.',
  tracking: 'Counts toward net worth only. For investments, loans, property and savings you don’t budget.',
};

export function AccountKindSegmented({
  value,
  onChange,
  label,
}: {
  value: boolean; // offbudget
  onChange: (offbudget: boolean) => void;
  label: string;
}) {
  return (
    <RadioGroup
      value={value ? 'tracking' : 'budget'}
      onValueChange={(kind) => onChange(kind === 'tracking')}
      aria-label={label}
      className="relative grid grid-cols-2 gap-1 rounded-2xl p-1"
      style={{ backgroundColor: 'var(--bg-subtle)' }}
    >
      <SegmentThumb index={value ? 1 : 0} />
      {[
        { off: false, text: 'Budget' },
        { off: true, text: 'Tracking' },
      ].map((o) => {
        const on = value === o.off;
        return (
          <RadioGroupItem
            key={o.text}
            value={o.off ? 'tracking' : 'budget'}
            className="relative h-10 rounded-xl text-label transition-colors duration-150"
            style={{ color: on ? 'var(--accent-fg)' : 'var(--text-muted)' }}
          >
            {o.text}
          </RadioGroupItem>
        );
      })}
    </RadioGroup>
  );
}

interface AccountManagePanelProps {
  account: ManagedAccount;
  openAccounts: ManagedAccount[];
  groups: AccountGroup[];
  categories: ActualCategory[];
  baseCurrency: string;
  onHome: boolean;
  onToggleHome: (accountId: string, show: boolean) => void;
  onOpenTransactions: (accountId: string) => void;
  inline?: boolean;
  onClose: () => void;
  onSaved: (message: string, closePanel?: boolean) => Promise<void> | void;
  onToast: (msg: string, tone?: 'success' | 'error') => void;
}

type ManageTab = 'details' | 'email';

const muted = { color: 'var(--text-muted)' };

/**
 * Focused account editor split into Details (unified Save for name + group, separate confirmed type switch,
 * Home toggle, and progressive Close flow) and Email import (card links with visible labels + auto-import).
 * Renders inline in the desktop side panel or as a bottom sheet on phones.
 */
export function AccountManagePanel({
  account,
  openAccounts,
  groups,
  categories,
  baseCurrency,
  onHome,
  onToggleHome,
  onOpenTransactions,
  inline = false,
  onClose,
  onSaved,
  onToast,
}: AccountManagePanelProps) {
  const { formatMoney } = useFinancialValues();
  const money = (cents: number) => formatMoney(cents / 100, baseCurrency);

  const [tab, setTab] = useState<ManageTab>('details');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Details tab (unified save for name + group)
  const [editName, setEditName] = useState(account.name);
  const [editGroup, setEditGroup] = useState(account.account_group_id || '');
  const [nameError, setNameError] = useState<string | null>(null);

  // Type switch (separate explicit confirmation because it affects past budget months)
  const [editOff, setEditOff] = useState(account.offbudget);
  const [confirmKind, setConfirmKind] = useState(false);

  // Close flow
  const [closing, setClosing] = useState(false);
  const [transferTo, setTransferTo] = useState('');
  const [transferCat, setTransferCat] = useState('');

  // Email import tab
  const [linkIssuer, setLinkIssuer] = useState('');
  const [linkKind, setLinkKind] = useState<'card' | 'account' | 'wallet'>('card');
  const [linkLast4, setLinkLast4] = useState('');
  const [linkFieldError, setLinkFieldError] = useState<'issuer' | 'last4' | null>(null);
  const [linkErrorText, setLinkErrorText] = useState<string | null>(null);
  const [unlinking, setUnlinking] = useState<AccountLink | null>(null);

  const expenseCategories = useMemo(() => categories.filter((c) => !c.is_income && !c.hidden), [categories]);

  const actualBalance = account.workingBalance ?? 0;
  const displayBalance = accountDisplayCents(account);
  const isLinkedLive = account.linkedPortfolioValue !== undefined;

  const trimmedName = editName.trim();
  const detailsDirty = trimmedName !== account.name || editGroup !== (account.account_group_id || '');
  const dirty = Boolean(
    detailsDirty ||
      editOff !== account.offbudget ||
      linkIssuer.trim() !== '' ||
      linkLast4 !== '' ||
      transferTo !== '' ||
      transferCat !== '',
  );

  const target = openAccounts.find((a) => a.id === transferTo);
  const needsCategory = Boolean(!account.offbudget && target?.offbudget);
  const canClose = actualBalance === 0 || (Boolean(transferTo) && (!needsCategory || Boolean(transferCat)));

  async function runAction(action: () => Promise<unknown>, success: string, opts?: { closePanel?: boolean; after?: () => void }) {
    setBusy(true);
    setError(null);
    try {
      await action();
      opts?.after?.();
      await onSaved(success, opts?.closePanel);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Something went wrong';
      setError(msg);
      onToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  function handleSaveDetails(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!trimmedName) {
      setNameError('Enter an account name.');
      return;
    }
    if (!detailsDirty) return;
    setNameError(null);
    const groupChanged = editGroup !== (account.account_group_id || '');
    const nameChanged = trimmedName !== account.name;
    const targetGroup = groups.find((g) => g.id === editGroup);
    const message = nameChanged && groupChanged
      ? `Updated "${trimmedName}"`
      : nameChanged
        ? `Renamed to "${trimmedName}"`
        : targetGroup
          ? `Moved ${account.name} to ${targetGroup.name}`
          : `${account.name} is now ungrouped`;

    void runAction(
      () =>
        apiFetch(`/api/accounts/${account.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            ...(nameChanged ? { name: trimmedName } : {}),
            ...(groupChanged ? { accountGroupId: editGroup || null } : {}),
          }),
        }),
      message,
    );
  }

  function handleSaveKind() {
    if (busy) return;
    void runAction(
      () => apiFetch(`/api/accounts/${account.id}`, { method: 'PATCH', body: JSON.stringify({ offbudget: editOff }) }),
      `${account.name} is now a ${editOff ? 'tracking' : 'budget'} account`,
      { after: () => setConfirmKind(false) },
    );
  }

  function handleCloseAccount() {
    if (busy || !canClose) return;
    void runAction(
      () =>
        apiFetch(`/api/accounts/${account.id}/close`, {
          method: 'POST',
          body: JSON.stringify(
            actualBalance !== 0 ? { transferAccountId: transferTo, ...(needsCategory ? { transferCategoryId: transferCat } : {}) } : {},
          ),
        }),
      `Closed "${account.name}"`,
      { closePanel: true },
    );
  }

  function handleReopenAccount() {
    if (busy) return;
    void runAction(
      () => apiFetch(`/api/accounts/${account.id}/reopen`, { method: 'POST' }),
      `Reopened "${account.name}"`,
      { closePanel: true },
    );
  }

  function handleAddLink(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!linkIssuer.trim()) {
      setLinkFieldError('issuer');
      setLinkErrorText('Enter the bank name, e.g. UOB.');
      return;
    }
    if (!/^\d{4}$/.test(linkLast4)) {
      setLinkFieldError('last4');
      setLinkErrorText('Enter the last 4 digits.');
      return;
    }
    setLinkFieldError(null);
    setLinkErrorText(null);
    void runAction(
      () =>
        apiFetch(`/api/accounts/${account.id}/links`, {
          method: 'POST',
          body: JSON.stringify({ issuer: linkIssuer.trim(), kind: linkKind, last4: linkLast4 }),
        }),
      `Linked ${linkIssuer.trim()} ••${linkLast4} to ${account.name}`,
      {
        after: () => {
          setLinkIssuer('');
          setLinkLast4('');
        },
      },
    );
  }

  function handleUnlink(link: AccountLink) {
    if (busy) return;
    void runAction(
      () => apiFetch(`/api/accounts/links/${encodeURIComponent(link.fingerprint)}`, { method: 'DELETE' }),
      `Unlinked ${cleanLinkLabel(link.label)}`,
      { after: () => setUnlinking(null) },
    );
  }

  function handleToggleAutoImport(on: boolean) {
    if (busy) return;
    void runAction(
      () => apiFetch(`/api/accounts/${account.id}/prefs`, { method: 'PATCH', body: JSON.stringify({ autoImport: on }) }),
      on ? `Emails for ${account.name} will import automatically` : `Emails for ${account.name} will wait for review`,
    );
  }

  const subtitle = isLinkedLive
    ? Math.abs(displayBalance - actualBalance) < 100
      ? `Invest ${money(displayBalance)} · synced with Actual`
      : `Invest ${money(displayBalance)} · Actual ${money(actualBalance)}`
    : `Balance ${money(actualBalance)}`;

  const linkCount = account.links.filter((l) => l.kind !== 'alert').length || account.links.length;

  const headerContent = !account.closed ? (
    <div className="flex flex-col gap-2.5 pt-2">
      <div className="flex items-center justify-between gap-2">
        <RadioGroup
          value={tab}
          onValueChange={(v) => setTab(v as ManageTab)}
          aria-label="Account sections"
          className="relative grid flex-1 grid-cols-2 gap-1 rounded-2xl p-1"
          style={{ backgroundColor: 'var(--bg-subtle)' }}
        >
          <SegmentThumb index={tab === 'email' ? 1 : 0} />
          {(
            [
              ['details', 'Details'],
              ['email', linkCount > 0 ? `Email · ${linkCount}` : 'Email'],
            ] as const
          ).map(([id, label]) => {
            const on = tab === id;
            return (
              <RadioGroupItem
                key={id}
                value={id}
                className="relative h-9 rounded-xl text-label transition-colors duration-150"
                style={{ color: on ? 'var(--accent-fg)' : 'var(--text-muted)' }}
              >
                {label}
              </RadioGroupItem>
            );
          })}
        </RadioGroup>
        {inline && (
          <Button
            type="button"
            variant="secondary"
            onClick={() => onOpenTransactions(account.id)}
            className="flex h-11 shrink-0 items-center gap-1 rounded-2xl px-3 text-label"
            title="View transactions"
          >
            <span>History</span>
            <ArrowUpRight className="h-4 w-4 shrink-0" />
          </Button>
        )}
      </div>
    </div>
  ) : undefined;

  return (
    <Sheet
      open
      inline={inline}
      dirty={dirty}
      dismissible={!busy}
      onClose={onClose}
      title={account.name}
      subtitle={subtitle}
      headerContent={headerContent}
    >
      <div className="flex min-w-0 flex-col gap-5">
        {account.closed ? (
          <div className="flex flex-col gap-3">
            <p className="text-body" style={{ color: 'var(--text-secondary)' }}>
              This account is closed. Reopening brings it back into Actual with its history intact.
            </p>
            <Button type="button" disabled={busy} onClick={handleReopenAccount} variant="default" className="h-12 rounded-2xl text-body disabled:opacity-50">
              {busy ? 'Reopening…' : 'Reopen account'}
            </Button>
          </div>
        ) : tab === 'details' ? (
          <>
            {/* Unified Details form: Name + Group save together */}
            <form onSubmit={handleSaveDetails} className="flex min-w-0 flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="acc-edit-name" className="text-label" style={{ color: 'var(--text-secondary)' }}>
                  Name
                </Label>
                <Input
                  id="acc-edit-name"
                  value={editName}
                  disabled={busy}
                  aria-invalid={nameError ? true : undefined}
                  aria-describedby={nameError ? 'acc-edit-name-err' : undefined}
                  onChange={(e) => {
                    setEditName(e.target.value);
                    if (nameError) setNameError(null);
                  }}
                  maxLength={100}
                />
                {nameError && (
                  <p id="acc-edit-name-err" className="text-caption" style={{ color: 'var(--negative)' }}>
                    {nameError}
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="acc-edit-group" className="text-label" style={{ color: 'var(--text-secondary)' }}>
                  Group
                </Label>
                <Select
                  id="acc-edit-group"
                  value={editGroup}
                  disabled={busy}
                  onValueChange={setEditGroup}
                  placeholder="Ungrouped"
                  options={[{ value: '', label: 'Ungrouped' }, ...groups.map((g) => ({ value: g.id, label: g.name }))]}
                />
              </div>

              {detailsDirty && (
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => {
                      setEditName(account.name);
                      setEditGroup(account.account_group_id || '');
                      setNameError(null);
                    }}
                    className="h-11 rounded-xl px-4 text-label"
                  >
                    Reset
                  </Button>
                  <Button type="submit" variant="default" disabled={busy || !trimmedName} className="h-11 flex-1 rounded-xl text-label disabled:opacity-50">
                    {busy ? 'Saving…' : 'Save details'}
                  </Button>
                </div>
              )}
            </form>

            {/* Show on Home */}
            <Switch
              checked={onHome}
              onCheckedChange={(checked) => onToggleHome(account.id, checked)}
              disabled={busy}
              className="flex min-h-11 items-center justify-between gap-3 border-t pt-4 text-left"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <span className="flex min-w-0 flex-col">
                <span className="text-body font-semibold">Show on Home</span>
                <span className="text-caption" style={muted}>
                  Include in the Home screen accounts list.
                </span>
              </span>
              <SwitchThumb className="shrink-0" />
            </Switch>

            {/* Type: Budget vs Tracking */}
            <div className="flex flex-col gap-2 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
              <span className="text-label" style={{ color: 'var(--text-secondary)' }}>
                Type
              </span>
              <AccountKindSegmented
                value={editOff}
                onChange={(v) => {
                  setEditOff(v);
                  setConfirmKind(v !== account.offbudget);
                }}
                label="Account type"
              />
              <p className="text-caption" style={muted}>
                {editOff ? KIND_HELP.tracking : KIND_HELP.budget}
              </p>
              {confirmKind && (
                <div className="flex flex-col gap-3 rounded-2xl p-3.5" style={{ backgroundColor: 'var(--warning-soft)' }}>
                  <p className="flex gap-2 text-caption leading-relaxed" style={{ color: 'var(--warning)' }}>
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      <strong>
                        {editOff
                          ? 'Past transactions will leave your budget, changing earlier months and To budget.'
                          : 'Past transactions will enter your budget and uncategorized ones will need categories.'}
                      </strong>{' '}
                      Closing this account and adding a new one is the safer alternative.
                    </span>
                  </p>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      onClick={() => {
                        setEditOff(account.offbudget);
                        setConfirmKind(false);
                      }}
                      variant="secondary"
                      className="h-10 flex-1 rounded-xl text-label"
                    >
                      Cancel
                    </Button>
                    <Button type="button" disabled={busy} onClick={handleSaveKind} variant="default" className="h-10 flex-1 rounded-xl text-label disabled:opacity-50">
                      {busy ? 'Switching…' : `Make it ${editOff ? 'tracking' : 'budget'}`}
                    </Button>
                  </div>
                </div>
              )}
            </div>

            {/* Danger zone: Close account */}
            <div className="flex flex-col gap-3 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
              {!closing ? (
                <Button
                  type="button"
                  onClick={() => setClosing(true)}
                  className="h-11 rounded-2xl text-label"
                  style={{ backgroundColor: 'var(--negative-soft)', color: 'var(--negative)' }}
                >
                  Close account…
                </Button>
              ) : (
                <>
                  <h3 className="text-heading">Close {account.name}</h3>
                  <p className="text-caption leading-relaxed" style={muted}>
                    Closed accounts keep their history and can be reopened later.
                  </p>
                  {account.linkedHoldings > 0 && (
                    <p className="rounded-xl px-3 py-2 text-caption" style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}>
                      {account.linkedHoldings} portfolio holding{account.linkedHoldings === 1 ? ' syncs' : 's sync'} into this account. Unlink {account.linkedHoldings === 1 ? 'it' : 'them'} in Invest so syncing doesn’t fail.
                    </p>
                  )}
                  {actualBalance !== 0 && (
                    <>
                      <div>
                        <Label htmlFor="acc-transfer" className="mb-1 block text-label" style={{ color: 'var(--text-secondary)' }}>
                          Move the remaining {money(actualBalance)} to
                        </Label>
                        <Select
                          id="acc-transfer"
                          value={transferTo || null}
                          onValueChange={setTransferTo}
                          placeholder="Choose an account…"
                          options={openAccounts
                            .filter((a) => a.id !== account.id)
                            .map((a) => ({ value: a.id, label: a.name, hint: a.offbudget ? 'Tracking' : 'Budget' }))}
                        />
                      </div>
                      {needsCategory && (
                        <div>
                          <Label htmlFor="acc-transfer-cat" className="mb-1 block text-label" style={{ color: 'var(--text-secondary)' }}>
                            Category for money leaving the budget
                          </Label>
                          <Select
                            id="acc-transfer-cat"
                            value={transferCat || null}
                            onValueChange={setTransferCat}
                            placeholder="Choose a category…"
                            options={expenseCategories.map((c) => ({ value: c.id, label: c.name }))}
                          />
                        </div>
                      )}
                    </>
                  )}
                  <div className="flex gap-2">
                    <Button type="button" onClick={() => setClosing(false)} variant="secondary" className="h-11 flex-1 rounded-2xl text-label">
                      Keep open
                    </Button>
                    <Button
                      type="button"
                      disabled={busy || !canClose}
                      onClick={handleCloseAccount}
                      className="h-11 flex-1 rounded-2xl text-label disabled:opacity-40"
                      style={{ backgroundColor: 'var(--negative)', color: 'var(--bg-canvas)' }}
                    >
                      {busy ? 'Closing…' : 'Close account'}
                    </Button>
                  </div>
                </>
              )}
            </div>
          </>
        ) : (
          /* Email import tab */
          <div className="flex min-w-0 flex-col gap-4">
            <p className="text-caption leading-relaxed" style={muted}>
              Bank alerts from these cards or accounts route to {account.name}. Kopi learns them automatically the first time you review one.
            </p>

            {account.links.length === 0 ? (
              <p className="rounded-2xl px-3.5 py-3 text-caption" style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-muted)' }}>
                No cards or accounts linked yet.
              </p>
            ) : (
              <div className="flex flex-col border-y" style={{ borderColor: 'var(--border-subtle)' }}>
                {account.links.map((l, i) => (
                  <div
                    key={l.fingerprint}
                    className="flex items-center gap-2.5 py-2.5"
                    style={{ borderTop: i === 0 ? 'none' : '1px solid var(--border-subtle)' }}
                  >
                    <CreditCard className="h-4 w-4 shrink-0" style={muted} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-body">{cleanLinkLabel(l.label)}</span>
                      <span className="text-caption" style={muted}>
                        {l.kind === 'alert' ? 'Alert type' : l.source === 'manual' ? 'Added by you' : 'Learned from a review'}
                        {l.conflicts > 0 ? ' · used for different accounts, always reviewed' : ''}
                      </span>
                    </span>
                    <Button
                      type="button"
                      onClick={() => setUnlinking(l)}
                      disabled={busy}
                      aria-label={`Unlink ${cleanLinkLabel(l.label)}`}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-[var(--bg-hover)]"
                      style={muted}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
              </div>
            )}

            {unlinking && (
              <div className="flex flex-col gap-3 rounded-2xl p-3.5" style={{ backgroundColor: 'var(--negative-soft)' }}>
                <p className="text-caption">
                  Unlink {cleanLinkLabel(unlinking.label)}? Future alerts will wait for review so you can pick an account.
                </p>
                <div className="flex gap-2">
                  <Button type="button" variant="secondary" disabled={busy} onClick={() => setUnlinking(null)} className="h-11 flex-1 rounded-xl text-label">
                    Keep linked
                  </Button>
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() => handleUnlink(unlinking)}
                    className="h-11 flex-1 rounded-xl text-label"
                    style={{ backgroundColor: 'var(--negative)', color: 'var(--bg-canvas)' }}
                  >
                    Unlink
                  </Button>
                </div>
              </div>
            )}

            <form onSubmit={handleAddLink} className="flex min-w-0 flex-col gap-3 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
              <span className="text-label" style={{ color: 'var(--text-secondary)' }}>
                Link a card or account
              </span>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_auto_5.75rem]">
                <div className="flex min-w-0 flex-col gap-1">
                  <Label htmlFor="link-issuer" className="text-caption" style={muted}>
                    Bank
                  </Label>
                  <Input
                    id="link-issuer"
                    list="known-issuers"
                    disabled={busy}
                    aria-invalid={linkFieldError === 'issuer' ? true : undefined}
                    aria-describedby={linkFieldError === 'issuer' ? 'link-form-err' : undefined}
                    value={linkIssuer}
                    onChange={(e) => {
                      setLinkIssuer(e.target.value);
                      if (linkFieldError === 'issuer') { setLinkFieldError(null); setLinkErrorText(null); }
                    }}
                    placeholder="e.g. UOB"
                  />
                  <datalist id="known-issuers">
                    {KNOWN_ISSUERS.map((b) => (
                      <option key={b} value={b} />
                    ))}
                  </datalist>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="link-kind" className="text-caption" style={muted}>
                    Kind
                  </Label>
                  <Select
                    id="link-kind"
                    value={linkKind}
                    disabled={busy}
                    onValueChange={setLinkKind}
                    options={[
                      { value: 'card', label: 'Card' },
                      { value: 'account', label: 'Account' },
                      { value: 'wallet', label: 'Wallet' },
                    ]}
                    className="w-full sm:w-auto"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="link-last4" className="text-caption" style={muted}>
                    Last 4
                  </Label>
                  <Input
                    id="link-last4"
                    inputMode="numeric"
                    maxLength={4}
                    disabled={busy}
                    aria-invalid={linkFieldError === 'last4' ? true : undefined}
                    aria-describedby={linkFieldError === 'last4' ? 'link-form-err' : undefined}
                    value={linkLast4}
                    onChange={(e) => {
                      setLinkLast4(e.target.value.replace(/\D/g, ''));
                      if (linkFieldError === 'last4') { setLinkFieldError(null); setLinkErrorText(null); }
                    }}
                    placeholder="1234"
                    className="tabular-nums"
                  />
                </div>
              </div>
              {linkErrorText && (
                <p id="link-form-err" className="text-caption" style={{ color: 'var(--negative)' }}>
                  {linkErrorText}
                </p>
              )}
              <Button type="submit" disabled={busy} variant="secondary" className="h-11 rounded-xl text-label disabled:opacity-50">
                {busy ? 'Linking…' : 'Link card or account'}
              </Button>
            </form>

            <Switch
              checked={account.autoImport}
              onCheckedChange={handleToggleAutoImport}
              disabled={busy}
              className="flex min-h-11 items-center justify-between gap-3 border-t pt-4 text-left"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <span className="flex min-w-0 flex-col">
                <span className="text-body font-semibold">Import automatically</span>
                <span className="text-caption" style={muted}>
                  Skip review when a linked card’s email is read cleanly. Foreign-currency and transfer emails still wait for you.
                </span>
              </span>
              <SwitchThumb className="shrink-0" />
            </Switch>
          </div>
        )}

        {error && (
          <Alert as="p" variant="destructive">
            {error}
          </Alert>
        )}
      </div>
    </Sheet>
  );
}
