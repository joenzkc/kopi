import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Plus, Search } from 'lucide-react';
import type { ActualPayee, PayeeHistoryPreview } from '@shared/types';
import { apiFetch } from '../lib/api';
import { useFinancialValues } from '../lib/valueVisibility';
import { Sheet } from './Sheet';
import { Tile } from './Tile';
import { Button } from '@client/components/ui/button';
import { RadioGroup, RadioGroupItem } from '@client/components/ui/radio-group';
import { SegmentThumb } from '@client/components/ui/segment-thumb';
import { Input } from '@client/components/ui/input';
import { Label } from '@client/components/ui/label';
import { Alert } from '@client/components/ui/alert';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@client/components/ui/collapsible';

interface LinkPayeeSheetProps {
  open: boolean;
  onClose: () => void;
  /** The name as the bank writes it, e.g. "McDonalds JE". */
  raw: string;
  payees: ActualPayee[];
  baseCurrency: string;
  onLinked: (result: { targetName: string; merged: boolean; updatedCount: number }) => void;
}

/** Suggests a shorter "contains" text: the leading words, minus branch/outlet codes like "JE" or "#123". */
function suggestContains(raw: string): string {
  const words = raw.trim().split(/\s+/);
  const kept = words.filter((w, i) => i === 0 || (w.length > 2 && !/\d/.test(w)));
  return (kept.slice(0, 2).join(' ') || raw).slice(0, 40);
}

export function LinkPayeeSheet({ open, onClose, raw, payees, baseCurrency, onLinked }: LinkPayeeSheetProps) {
  const { formatMoney } = useFinancialValues();
  const [query, setQuery] = useState('');
  const [targetId, setTargetId] = useState<string | null>(null);
  const [newName, setNewName] = useState<string | null>(null);
  const [match, setMatch] = useState<'exact' | 'contains'>('exact');
  const [containsText, setContainsText] = useState('');
  const [applyPast, setApplyPast] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [containsError, setContainsError] = useState<string | null>(null);
  const [containsFocusRequests, setContainsFocusRequests] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [history, setHistory] = useState<{ key: string; data: PayeeHistoryPreview } | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyRevision, setHistoryRevision] = useState(0);
  const searchId = useId();
  const containsId = useId();
  const containsErrorId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const containsRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const guess = suggestContains(raw);
    setQuery('');
    setTargetId(null);
    setNewName(null);
    setMatch('exact');
    setContainsText(guess);
    setApplyPast(false);
    setHistoryOpen(false);
    setHistory(null);
    setHistoryError(null);
    setError(null);
    setContainsError(null);
    setContainsFocusRequests(0);
    setSettingsOpen(false);
  }, [open, raw]);

  useEffect(() => {
    if (!open || !settingsOpen || !containsError || !containsFocusRequests) return;
    const frame = requestAnimationFrame(() => {
      const input = containsRef.current;
      if (!input) return;
      input.focus({ preventScroll: true });
      const body = input.closest<HTMLElement>('.sheet-body');
      if (!body) return;
      const bounds = body.getBoundingClientRect();
      const field = input.getBoundingClientRect();
      const message = document.getElementById(containsErrorId)?.getBoundingClientRect();
      const top = field.top - 8;
      const bottom = (message?.bottom ?? field.bottom) + 8;
      // Reveal the field and its error inside the sheet, without scrolling the page.
      const delta = top < bounds.top ? top - bounds.top : bottom > bounds.bottom ? Math.min(top - bounds.top, bottom - bounds.bottom) : 0;
      if (delta) body.scrollBy({ top: delta, behavior: 'auto' });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, settingsOpen, containsError, containsFocusRequests, containsErrorId]);

  const candidates = useMemo(() => {
    const q = query.trim().toLowerCase();
    return payees
      .filter((p) => !p.transfer_acct && p.name.toLowerCase() !== raw.toLowerCase())
      .filter((p) => !q || p.name.toLowerCase().includes(q))
      .slice(0, 8);
  }, [payees, query, raw]);
  const exact = payees.some((p) => p.name.toLowerCase() === query.trim().toLowerCase());
  const target = payees.find((p) => p.id === targetId);
  const targetLabel = target?.name || newName;
  const previewKey = targetLabel && (match === 'exact' || containsText.trim().length >= 2)
    ? JSON.stringify({ raw, ...(targetId ? { targetPayeeId: targetId } : { targetName: newName }), match, ...(match === 'contains' ? { containsText: containsText.trim() } : {}) })
    : null;
  const currentHistory = history?.key === previewKey ? history.data : null;
  const pastMatches = currentHistory?.transactions || [];
  const pastCount = pastMatches.length;
  const updatePast = applyPast && pastCount > 0;
  const historyLoading = Boolean(previewKey && !currentHistory && !historyError);
  useEffect(() => {
    setApplyPast(false);
    setHistoryOpen(false);
  }, [previewKey]);

  useEffect(() => {
    setHistory(null);
    setHistoryError(null);
    if (!open || !previewKey) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      apiFetch<PayeeHistoryPreview>('/api/payees/link/preview', {
        method: 'POST', body: previewKey, signal: controller.signal,
      }).then((data) => {
        if (!controller.signal.aborted) setHistory({ key: previewKey, data });
      }).catch(() => {
        if (!controller.signal.aborted) setHistoryError('Could not check previous transactions. You can still save for future imports.');
      });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, previewKey, historyRevision]);

  async function save() {
    if (!targetId && !newName) return setError('Choose the payee to rename to.');
    if (match === 'contains' && containsText.trim().length < 2) {
      setError(null);
      setContainsError('Enter at least 2 characters to match on.');
      setSettingsOpen(true);
      setContainsFocusRequests((requests) => requests + 1);
      return;
    }
    setContainsError(null);
    setBusy(true);
    setError(null);
    try {
      const result = await apiFetch<{ targetName: string; updatedCount: number }>('/api/payees/link', {
        method: 'POST',
        body: JSON.stringify({
          raw, ...(targetId ? { targetPayeeId: targetId } : { targetName: newName }), match,
          ...(match === 'contains' ? { containsText: containsText.trim() } : {}),
          ...(updatePast && currentHistory ? { historyToken: currentHistory.token } : {}),
        }),
      });
      onLinked({ targetName: result.targetName || targetLabel || '', merged: false, updatedCount: result.updatedCount });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the rule');
      if (updatePast) {
        setApplyPast(false);
        setHistoryRevision((revision) => revision + 1);
      }
    } finally {
      setBusy(false);
    }
  }

  const chip = (on: boolean): React.CSSProperties => ({
    color: on ? 'var(--accent-fg)' : 'var(--text-muted)',
  });

  return (
    <Sheet
      open={open}
      dirty={Boolean(targetId || newName || match !== 'exact' || query || containsText !== suggestContains(raw))}
      onClose={() => { if (!busy) onClose(); }}
      title="Link payee"
      subtitle={`Payee from email: ${raw}`}
      layout="tall"
      dismissible={!busy}
      headerContent={
        <div className="flex flex-col gap-2">
          <Label htmlFor={searchId} className="text-label" style={{ color: 'var(--text-muted)' }}>
            Rename to
          </Label>
          <div className="focus-ring-within flex h-11 items-center gap-2 rounded-xl border px-3" style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
            <Search aria-hidden="true" className="h-4 w-4 shrink-0" />
            <Input
              ref={searchRef}
              id={searchId}
              variant="unstyled"
              value={query}
              disabled={busy}
              autoComplete="off"
              spellCheck={false}
              maxLength={120}
              enterKeyHint="done"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  searchRef.current?.blur();
                }
              }}
              onChange={(e) => {
                setQuery(e.target.value);
                setTargetId(null);
                setNewName(null);
                setApplyPast(false);
                setHistoryOpen(false);
              }}
              placeholder="Search your payees"
              className="h-full min-w-0 flex-1 bg-transparent text-body outline-none"
              style={{ color: 'var(--text-primary)' }}
            />
          </div>
        </div>
      }
      footer={
        <div className="flex flex-col gap-3">
          {error && <Alert as="p" variant="destructive" role="alert">{error}</Alert>}
          <Button type="button" disabled={busy || !targetLabel} onClick={() => void save()} variant="default" className="min-h-12 w-full rounded-2xl px-3 py-3 text-body disabled:opacity-40">
            {busy ? 'Saving…' : !targetLabel ? 'Choose a payee' : updatePast ? `Save rule & update ${pastCount} ${pastCount === 1 ? 'transaction' : 'transactions'}` : 'Save rule'}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <Collapsible open={settingsOpen} onOpenChange={setSettingsOpen}>
          <CollapsibleTrigger asChild>
            <Button type="button" disabled={busy} className="flex min-h-11 w-full items-center gap-2 rounded-xl px-2 text-left text-label hover:bg-[var(--bg-hover)]">
              <span className="shrink-0">Match settings</span>
              <span className="ml-auto min-w-0 truncate font-medium" style={{ color: 'var(--text-muted)' }}>
                {match === 'exact' ? 'Exactly this' : `Contains “${containsText}”`}
              </span>
              <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 transition-transform duration-150 motion-reduce:transition-none ${settingsOpen ? 'rotate-180' : ''}`} style={{ color: 'var(--text-muted)' }} />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="flex flex-col gap-3 pb-3 pt-2">
              <RadioGroup disabled={busy} value={match} onValueChange={(value) => { setMatch(value as typeof match); setContainsError(null); }} aria-label="Match type" className="relative grid grid-cols-2 gap-1 rounded-2xl p-1" style={{ backgroundColor: 'var(--bg-subtle)' }}>
                <SegmentThumb index={match === 'exact' ? 0 : 1} />
                <RadioGroupItem value="exact" className="relative min-h-11 rounded-xl text-label transition-colors duration-150" style={chip(match === 'exact')}>
                  Exactly this
                </RadioGroupItem>
                <RadioGroupItem value="contains" className="relative min-h-11 rounded-xl text-label transition-colors duration-150" style={chip(match === 'contains')}>
                  Contains…
                </RadioGroupItem>
              </RadioGroup>
              {match === 'contains' ? (
                <>
                  <Label htmlFor={containsId} className="text-label" style={{ color: 'var(--text-muted)' }}>Payee contains</Label>
                  <Input
                    ref={containsRef}
                    id={containsId}
                    aria-invalid={containsError ? true : undefined}
                    aria-describedby={containsError ? containsErrorId : undefined}
                    disabled={busy}
                    maxLength={120}
                    value={containsText}
                    onChange={(e) => {
                      setContainsText(e.target.value);
                      if (e.target.value.trim().length >= 2) setContainsError(null);
                    }}
                  />
                  {containsError && <Alert id={containsErrorId} as="p" variant="destructive">{containsError}</Alert>}
                  <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
                    Catches every outlet, e.g. “{containsText || 'McDonalds'} JE”, “{containsText || 'McDonalds'} Tampines”.
                  </p>
                </>
              ) : (
                <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
                  Future imports with this exact payee text will be renamed automatically.
                </p>
              )}
            </div>
          </CollapsibleContent>
        </Collapsible>

        <div role="group" aria-label="Payee suggestions" className="flex flex-col gap-1">
          {candidates.length === 0 && (
            <p className="px-2 py-3 text-body" style={{ color: 'var(--text-muted)' }}>
              {query.trim() ? (exact ? 'No matching payees. Try another name.' : 'No matching payees. Try another name or create one below.') : 'No payees yet. Type a name to create one.'}
            </p>
          )}
          {candidates.filter((p) => !targetId || p.id === targetId).map((p) => (
            <Button
              key={p.id}
              type="button"
              disabled={busy}
              aria-pressed={targetId === p.id}
              onClick={() => {
                searchRef.current?.blur();
                setTargetId(p.id);
                setNewName(null);
              }}
              className="flex min-h-11 items-center gap-3 rounded-xl px-2 py-1.5 text-left"
              style={{ backgroundColor: targetId === p.id ? 'var(--accent-soft)' : 'transparent' }}
            >
              <Tile colorKey={p.name} label={p.name} size={32} />
              <span className="flex-1 truncate text-body">{p.name}</span>
              {targetId === p.id && <Check className="h-4 w-4" style={{ color: 'var(--accent-text)' }} />}
            </Button>
          ))}
          {targetId && (
            <Button type="button" disabled={busy} className="min-h-11 self-start rounded-xl px-2 text-label" style={{ color: 'var(--accent-text)' }} onClick={() => {
              setTargetId(null);
              setNewName(null);
              setApplyPast(false);
              setHistoryOpen(false);
              searchRef.current?.focus({ preventScroll: true });
            }}>Choose another payee</Button>
          )}
          {query.trim() && !exact && (
            <Button
              type="button"
              disabled={busy}
              aria-pressed={Boolean(newName)}
              onClick={() => {
                searchRef.current?.blur();
                setNewName(query.trim());
                setTargetId(null);
              }}
              className="flex min-h-11 items-center gap-3 rounded-xl border border-dashed px-2 py-1.5 text-left text-body"
              style={{ borderColor: 'var(--accent-text)', color: 'var(--accent-text)', backgroundColor: newName ? 'var(--accent-soft)' : 'transparent' }}
            >
              <Plus aria-hidden="true" className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1" style={{ overflowWrap: 'anywhere' }}>New payee “{query.trim()}”</span>
              {newName && <Check aria-hidden="true" className="ml-auto h-4 w-4 shrink-0" />}
            </Button>
          )}
        </div>

        {targetLabel && (
          <section aria-label="Apply rule to" className="flex flex-col gap-3">
            <h3 className="text-heading">Apply to</h3>
            <RadioGroup value={updatePast ? 'past' : 'future'} disabled={busy} onValueChange={(value) => setApplyPast(value === 'past')} aria-label="Apply rule to" className="flex flex-col overflow-hidden rounded-2xl border" style={{ borderColor: 'var(--border-subtle)' }}>
              <RadioGroupItem value="future" className="flex min-h-16 items-start gap-3 px-3 py-3 text-left" style={{ backgroundColor: !updatePast ? 'var(--accent-soft)' : 'transparent' }}>
                <span aria-hidden="true" className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border" style={{ borderColor: !updatePast ? 'var(--accent-text)' : 'var(--text-muted)' }}>
                  {!updatePast && <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: 'var(--accent-text)' }} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-body font-semibold">Future imports only</span>
                  <span className="mt-1 block text-caption" style={{ color: 'var(--text-secondary)' }}>Keep previous transactions as they are.</span>
                </span>
              </RadioGroupItem>
              {pastCount > 0 && (
                <RadioGroupItem value="past" className="flex min-h-16 items-start gap-3 border-t px-3 py-3 text-left" style={{ borderColor: 'var(--border-subtle)', backgroundColor: updatePast ? 'var(--accent-soft)' : 'transparent' }}>
                  <span aria-hidden="true" className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border" style={{ borderColor: updatePast ? 'var(--accent-text)' : 'var(--text-muted)' }}>
                    {updatePast && <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: 'var(--accent-text)' }} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-body font-semibold">Also update {pastCount} previous {pastCount === 1 ? 'transaction' : 'transactions'}</span>
                    <span className="mt-1 block text-caption" style={{ color: 'var(--text-secondary)', overflowWrap: 'anywhere' }}>Use “{targetLabel}” for past matches and future imports.</span>
                  </span>
                </RadioGroupItem>
              )}
            </RadioGroup>
            {historyLoading ? (
              <p role="status" className="text-caption" style={{ color: 'var(--text-muted)' }}>Checking previous transactions…</p>
            ) : historyError ? (
              <div className="flex flex-col gap-1">
                <p role="status" className="text-caption" style={{ color: 'var(--text-muted)' }}>{historyError}</p>
                <Button type="button" disabled={busy} onClick={() => setHistoryRevision((revision) => revision + 1)} className="min-h-11 self-start rounded-xl px-2 text-label" style={{ color: 'var(--accent-text)' }}>Try again</Button>
              </div>
            ) : pastCount > 0 ? (
              <Collapsible open={historyOpen} onOpenChange={setHistoryOpen}>
                <CollapsibleTrigger asChild>
                  <Button type="button" disabled={busy} className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-2 text-left text-label" style={{ color: 'var(--accent-text)' }}>
                    Review {pastCount} matching {pastCount === 1 ? 'transaction' : 'transactions'}
                    <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 transition-transform duration-150 motion-reduce:transition-none ${historyOpen ? 'rotate-180' : ''}`} />
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <ul aria-label="Matching previous transactions" className="flex flex-col">
                    {pastMatches.map((transaction) => (
                      <li key={transaction.id} className="flex items-start gap-3 border-b py-3" style={{ borderColor: 'var(--border-subtle)' }}>
                        <div className="min-w-0 flex-1">
                          <div className="break-words text-body">{transaction.description}</div>
                          <div className="mt-1 text-caption" style={{ color: 'var(--text-muted)' }}>{transaction.date} · {transaction.accountName}</div>
                        </div>
                        <span className="shrink-0 text-body tabular-nums">{formatMoney(transaction.amount / 100, baseCurrency)}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="pt-3 text-caption" style={{ color: 'var(--text-muted)' }}>Only the payee changes. Amounts, dates and categories stay the same.</p>
                </CollapsibleContent>
              </Collapsible>
            ) : (
              <p className="text-caption" style={{ color: 'var(--text-muted)' }}>No previous transactions match these settings.</p>
            )}
            {Boolean(currentHistory?.excludedCount) && <p className="text-caption" style={{ color: 'var(--text-muted)' }}>Matching transfers and split transactions are excluded. Change those in Actual.</p>}
          </section>
        )}

      </div>
    </Sheet>
  );
}
