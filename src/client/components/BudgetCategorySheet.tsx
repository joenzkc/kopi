import React, { useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, ChevronRight, PencilLine, Settings2 } from 'lucide-react';
import type { ActualAccount, ActualCategory, ActualPayee, BudgetCategory, BudgetHistoryPoint, BudgetMonthResponse, RecentTransaction } from '@shared/types';
import { apiFetch, formatMoney } from '../lib/api';
import { parseAmountCents } from '../lib/amount';
import { centsToDraftInput, parseDraftCents, shiftMonth, shortMonth } from '../lib/budgetPlanning';
import { Sheet } from './Sheet';
import { ProgressBar, barColor, spentRatio } from './budget/ProgressBar';
import { CategoryTransactions } from './budget/CategoryTransactions';
import { CategoryHistory } from './budget/CategoryHistory';
import { EditTransactionSheet } from './EditTransactionSheet';
import { Button } from '@client/components/ui/button';
import { RadioGroup, RadioGroupItem } from '@client/components/ui/radio-group';
import { Switch, SwitchThumb } from '@client/components/ui/switch';
import { Input } from '@client/components/ui/input';
import { Label } from '@client/components/ui/label';
import { Select, type SelectGroup } from '@client/components/ui/select';
import { Alert } from '@client/components/ui/alert';

interface BudgetCategorySheetProps {
  budgetId: string;
  category: BudgetCategory | null;
  groupName: string;
  data: BudgetMonthResponse;
  monthName: string;
  baseCurrency: string;
  accounts: ActualAccount[];
  categories: ActualCategory[];
  payees: ActualPayee[];
  onClose: () => void;
  onSaved: (message: string, close: boolean) => void;
  onTransactionChanged: (message: string) => void;
  inline?: boolean;
  history?: { months: string[]; points: BudgetHistoryPoint[] };
}

type View = 'overview' | 'budget' | 'cover' | 'move' | 'settings';
const centsToInput = (cents: number) => (cents / 100).toFixed(2);
const muted = { color: 'var(--text-muted)' };

function AmountInput({ id, value, onChange, currency }: {
  id: string; value: string; onChange: (value: string) => void; currency: string;
}) {
  return <div className="relative min-w-0">
    <Input id={id} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)}
      onFocus={(e) => e.target.select()} placeholder="0.00" autoComplete="off" className="h-12 pr-14 tabular-nums" />
    <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-label" style={muted}>{currency}</span>
  </div>;
}

function BalanceRow({ label, value, negative = false }: { label: string; value: string; negative?: boolean }) {
  return <div className="flex items-baseline justify-between gap-4">
    <dt className="min-w-0 text-body" style={muted}>{label}</dt>
    <dd className="min-w-0 break-words text-right text-body font-semibold tabular-nums" style={{ color: negative ? 'var(--negative)' : undefined }}>{value}</dd>
  </div>;
}

export function BudgetCategorySheet({ budgetId, category, groupName, data, monthName, baseCurrency, accounts, categories, payees, onClose, onSaved, onTransactionChanged, inline, history }: BudgetCategorySheetProps) {
  const [view, setView] = useState<View>('overview');
  const [budgetInput, setBudgetInput] = useState(() => category ? centsToDraftInput(category.budgeted) : '');
  const [nameInput, setNameInput] = useState(() => category?.name || '');
  const [carryover, setCarryover] = useState(() => category?.carryover || false);
  const [coverSource, setCoverSource] = useState('');
  const [choosingSource, setChoosingSource] = useState(true);
  const sourceButton = useRef<HTMLButtonElement>(null);
  const [coverInput, setCoverInput] = useState('');
  const initialCover = useRef('');
  const [moveDir, setMoveDir] = useState('in');
  const [moveOther, setMoveOther] = useState('');
  const [moveInput, setMoveInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editTx, setEditTx] = useState<RecentTransaction | null>(null);
  const txTrigger = useRef<HTMLElement | null>(null);
  const otherGroups = useMemo(() => data.groups.filter((g) => !g.isIncome)
    .map((g) => ({ ...g, categories: g.categories.filter((c) => c.id !== category?.id) }))
    .filter((g) => g.categories.length), [data.groups, category?.id]);
  const budgetSuggestions = useMemo(() => {
    if (!history || history.months.length === 0) return [];
    const expectedPrev = shiftMonth(data.month, -1);
    const prevIdx = history.months.indexOf(expectedPrev);
    const prevPoint = prevIdx >= 0 ? (history.points[prevIdx] ?? null) : null;
    const priorPoints = history.months
      .map((m, i) => (m < data.month ? (history.points[i] ?? null) : null))
      .filter((p): p is NonNullable<typeof p> => p !== null)
      .slice(-3);
    const avgSpent = priorPoints.length > 0
      ? Math.round(priorPoints.reduce((s, p) => s + p.spent, 0) / priorPoints.length)
      : null;

    const items: Array<{ label: string; cents: number }> = [];
    const seen = new Set<number>();
    const add = (label: string, cents: number | null | undefined) => {
      if (cents === null || cents === undefined || cents <= 0 || seen.has(cents)) return;
      seen.add(cents);
      items.push({ label, cents });
    };
    const prevShort = shortMonth(expectedPrev);
    if (prevPoint) {
      add(`${prevShort} budget`, prevPoint.budgeted);
      add(`Spent in ${prevShort}`, prevPoint.spent);
    }
    if (avgSpent && avgSpent > 0) {
      add('3-mo avg', avgSpent);
    }
    return items;
  }, [history, data.month]);
  if (!category) return null;

  const money = (cents: number) => formatMoney(cents / 100, baseCurrency);
  const others = otherGroups.flatMap((g) => g.categories);
  const availableGroups = otherGroups.map((g) => ({ ...g, categories: g.categories.filter((c) => c.balance > 0) })).filter((g) => g.categories.length);
  const over = category.balance < 0;
  const isEmptyCategory = category.budgeted === 0 && category.spent === 0 && category.balance === 0;
  const shortage = Math.max(0, -category.balance);
  const newBudgeted = parseDraftCents(budgetInput);
  const budgetDelta = newBudgeted === null ? 0 : newBudgeted - category.budgeted;
  const toBudgetAfter = data.toBudget - budgetDelta;
  const sourceCategory = others.find((c) => coverSource === 'category:' + c.id);
  const source = coverSource === 'to-budget' ? { id: null, name: 'To budget', balance: data.toBudget }
    : sourceCategory ? { id: sourceCategory.id, name: sourceCategory.name, balance: sourceCategory.balance } : null;
  const coverAmount = parseAmountCents(coverInput);
  const coverValid = Boolean(!choosingSource && source && coverAmount !== null && coverAmount > 0 && coverAmount <= source.balance);
  const otherCategory = others.find((c) => c.id === moveOther);
  const otherName = otherCategory?.name || 'To budget';
  const otherBalance = otherCategory?.balance ?? data.toBudget;
  const moveAmount = parseAmountCents(moveInput);
  const moveFrom = moveDir === 'in' ? otherName : category.name;
  const moveTo = moveDir === 'in' ? category.name : otherName;
  const moveSourceBalance = moveDir === 'in' ? otherBalance : category.balance;
  const moveTargetBalance = moveDir === 'in' ? category.balance : otherBalance;
  const dirty = view === 'budget' ? budgetInput !== centsToDraftInput(category.budgeted)
    : view === 'settings' ? nameInput !== category.name || carryover !== category.carryover
    : view === 'cover' ? Boolean(coverSource) || coverInput !== initialCover.current
    : view === 'move' ? Boolean(moveInput || moveOther) : false;
  const moveOptions: SelectGroup[] = [
    { key: '__to-budget__', label: 'Unassigned money', options: [{ value: '', label: 'To budget', hint: money(data.toBudget) }] },
    ...otherGroups.map((g) => ({ key: g.id, label: g.name, options: g.categories.map((c) => ({ value: c.id, label: c.name, hint: money(c.balance) })) })),
  ];

  function openView(next: View) {
    setError(null);
    if (next === 'budget') setBudgetInput(centsToDraftInput(category!.budgeted));
    if (next === 'settings') { setNameInput(category!.name); setCarryover(category!.carryover); }
    if (next === 'cover') {
      setCoverSource('');
      setChoosingSource(true);
      initialCover.current = centsToInput(Math.max(0, -category!.balance));
      setCoverInput(initialCover.current);
    }
    if (next === 'move') { setMoveDir(category!.balance < 0 ? 'in' : 'out'); setMoveOther(''); setMoveInput(''); }
    setView(next);
  }

  function chooseSource(value: string) {
    setCoverSource(value); setChoosingSource(false); setError(null);
    requestAnimationFrame(() => sourceButton.current?.focus({ preventScroll: true }));
  }

  async function saveBudget(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (newBudgeted === null) return setError('Enter a budget amount, for example 250.00.');
    if (budgetDelta === 0) return openView('overview');
    setBusy(true); setError(null);
    try {
      await apiFetch('/api/budget/' + data.month + '/categories/' + encodeURIComponent(category!.id), { method: 'PATCH', body: JSON.stringify({ budgeted: newBudgeted }) });
      onSaved(category!.name + ' budget set to ' + money(newBudgeted), false);
      setView('overview');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save the budget.'); }
    finally { setBusy(false); }
  }

  async function saveSettings(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    const name = nameInput.trim();
    if (!name) return setError('Enter a category name.');
    setBusy(true); setError(null);
    let saved = false;
    try {
      if (name !== category!.name) {
        await apiFetch('/api/budget/categories/' + encodeURIComponent(category!.id), { method: 'PATCH', body: JSON.stringify({ name }) });
        saved = true;
      }
      if (carryover !== category!.carryover) {
        await apiFetch('/api/budget/' + data.month + '/categories/' + encodeURIComponent(category!.id), { method: 'PATCH', body: JSON.stringify({ carryover }) });
        saved = true;
      }
      if (saved) onSaved('Category settings saved', false);
      setView('overview');
    } catch (reason) {
      if (saved) onSaved('Some category settings saved', false);
      setError(reason instanceof Error ? reason.message : 'Could not save category settings.');
    } finally { setBusy(false); }
  }

  async function moveMoney(event: React.FormEvent, covering: boolean) {
    event.preventDefault();
    if (busy) return;
    const amount = covering ? coverAmount : moveAmount;
    if (amount === null || amount <= 0) return setError('Enter an amount above zero.');
    if (covering && !coverValid) return setError('Choose a source with enough money, or lower the amount.');
    if (!covering && moveOther && !otherCategory) return setError('Choose another category.');
    const fromCategoryId = covering ? source!.id : moveDir === 'in' ? moveOther || null : category!.id;
    const toCategoryId = covering ? category!.id : moveDir === 'in' ? category!.id : moveOther || null;
    setBusy(true); setError(null);
    try {
      await apiFetch('/api/budget/' + data.month + '/move', { method: 'POST', body: JSON.stringify({ fromCategoryId, toCategoryId, amount }) });
      onSaved('Moved ' + money(amount) + ' from ' + (covering ? source!.name : moveFrom) + ' to ' + (covering ? category!.name : moveTo), false);
      setView('overview');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not move the money.'); }
    finally { setBusy(false); }
  }

  const formId = 'category-' + category.id + '-' + view;
  const title = view === 'budget' ? 'Change ' + category.name + ' budget' : view === 'cover' ? 'Cover overspending'
    : view === 'settings' ? category.name + ' settings' : view === 'move' ? 'Move money' : category.name;
  const subtitle = view === 'overview' ? groupName + ' · ' + monthName : view === 'budget' ? monthName : category.name + ' · ' + monthName;
  const footer = view === 'overview' ? undefined : <div className="flex flex-col gap-3">
    {error && <Alert as="p" variant="destructive">{error}</Alert>}
    <div className="flex gap-3">
      <Button type="button" variant="secondary" disabled={busy} onClick={() => openView('overview')} className="min-h-12 rounded-2xl px-5 text-body">Cancel</Button>
      <Button type="submit" form={formId} variant="default" disabled={busy || (view === 'cover' && !coverValid)}
        className="min-h-12 min-w-0 flex-1 rounded-2xl px-3 text-body tabular-nums disabled:opacity-50">
        {busy ? (view === 'cover' || view === 'move' ? 'Moving…' : 'Saving…') : view === 'budget' ? 'Save budget' : view === 'settings' ? 'Save settings' : 'Move ' + (view === 'cover' ? coverAmount && coverAmount > 0 ? money(coverAmount) : 'money' : moveAmount && moveAmount > 0 ? money(moveAmount) : 'money')}
      </Button>
    </div>
  </div>;

  return <Sheet financialForm layout="tall" inline={inline} open dirty={dirty} dismissible={!busy} onClose={onClose} title={title} subtitle={subtitle} footer={footer}>
    {view === 'overview' && <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2" aria-label="This month">
        <span className="text-label" style={muted}>{over ? 'Overspent' : 'Balance'}</span>
        <span className="text-title tabular-nums" style={{ color: over ? 'var(--negative)' : 'var(--text-primary)' }}>{over ? '−' + money(shortage) : money(category.balance)}</span>
        <ProgressBar ratio={spentRatio(category.spent, category.balance)} color={barColor(category.balance, spentRatio(category.spent, category.balance))} label={Math.round(spentRatio(category.spent, category.balance) * 100) + '% spent'} />
        <span className="text-caption tabular-nums" style={muted}>{money(category.spent)} spent of {money(category.budgeted)} budgeted</span>
      </section>
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" variant={isEmptyCategory ? 'default' : 'secondary'} onClick={() => openView('budget')} className="flex min-h-11 items-center justify-center gap-2 rounded-2xl px-2 text-label"><PencilLine className="h-4 w-4 shrink-0" />{isEmptyCategory ? 'Set budget' : 'Change budget'}</Button>
        <Button type="button" variant="secondary" onClick={() => openView('move')} className="flex min-h-11 items-center justify-center gap-2 rounded-2xl px-2 text-label"><ArrowLeftRight className="h-4 w-4 shrink-0" />Move money</Button>
      </div>
      {over && <Button type="button" variant="destructive-soft" onClick={() => openView('cover')} className="-mt-3 flex min-h-12 items-center justify-between gap-3 rounded-2xl px-4 text-left text-label tabular-nums"><span>Cover {money(shortage)} overspending</span><ChevronRight className="h-4 w-4 shrink-0" /></Button>}
      <Button type="button" onClick={() => openView('settings')} className="-mt-3 flex min-h-11 items-center gap-2 self-start rounded-lg px-1 text-label" style={muted}><Settings2 className="h-4 w-4" />Category settings</Button>
      {history && history.months.length > 1 && <CategoryHistory months={history.months} points={history.points} baseCurrency={baseCurrency} />}
      <CategoryTransactions key={budgetId + ':' + data.month + ':' + category.id} budgetId={budgetId} month={data.month} monthName={monthName} categoryId={category.id} categoryName={category.name} baseCurrency={baseCurrency} reloadKey={data} onSelect={(transaction, trigger) => { txTrigger.current = trigger; setEditTx(transaction.parentTransaction ?? transaction); }} />
    </div>}

    {view === 'budget' && <form id={formId} noValidate onSubmit={saveBudget}>
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-5">
        <dl><BalanceRow label="Current budget" value={money(category.budgeted)} /></dl>
        <div className="flex flex-col gap-2">
          <Label htmlFor="budget-amount" className="text-label" style={{ color: 'var(--text-secondary)' }}>New budget</Label>
          <AmountInput id="budget-amount" value={budgetInput} onChange={(value) => { setBudgetInput(value); setError(null); }} currency={baseCurrency} />
          {(budgetSuggestions.length > 0 || category.budgeted !== 0) && (
            <div className="flex flex-wrap gap-2 pt-1">
              {budgetSuggestions.map((s) => {
                const active = newBudgeted === s.cents;
                return (
                  <Button
                    key={s.label}
                    type="button"
                    onClick={() => { setBudgetInput(centsToDraftInput(s.cents)); setError(null); }}
                    className="flex min-h-11 items-center gap-1.5 rounded-xl px-3 text-caption font-semibold tabular-nums transition-colors"
                    style={
                      active
                        ? { backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }
                        : { backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }
                    }
                  >
                    <span>{s.label}</span>
                    <span>{money(s.cents)}</span>
                  </Button>
                );
              })}
              {category.budgeted !== 0 && newBudgeted !== 0 && (
                <Button
                  type="button"
                  onClick={() => { setBudgetInput(''); setError(null); }}
                  className="flex min-h-11 items-center rounded-xl px-3 text-caption font-semibold"
                  style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-muted)' }}
                >
                  Clear
                </Button>
              )}
            </div>
          )}
        </div>
        {newBudgeted !== null && <section aria-label="Budget change" className="flex flex-col gap-3">
          <p className="text-body tabular-nums">{budgetDelta > 0 ? 'Add ' + money(budgetDelta) + ' to ' + category.name + '.' : budgetDelta < 0 ? 'Return ' + money(-budgetDelta) + ' to To budget.' : 'Enter the total you want budgeted for this month.'}</p>
          <dl className="flex flex-col gap-3"><BalanceRow label="To budget after saving" value={money(toBudgetAfter)} negative={toBudgetAfter < 0} /></dl>
          {toBudgetAfter < 0 && <Alert as="p" variant="destructive" className="tabular-nums">{data.toBudget >= 0 ? 'You have ' + money(data.toBudget) + ' available. Find another ' + money(-toBudgetAfter) + ' or choose a lower amount.' : 'This leaves the month overbudgeted by ' + money(-toBudgetAfter) + '.'}</Alert>}
        </section>}
        {over && <Button type="button" onClick={() => openView('cover')} className="flex min-h-12 items-center justify-between gap-3 rounded-xl border p-3 text-left text-label tabular-nums" style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent-text)' }}><span>Choose where to cover {money(shortage)} from</span><ChevronRight className="h-4 w-4 shrink-0" /></Button>}
      </fieldset>
    </form>}

    {view === 'cover' && <form id={formId} noValidate onSubmit={(event) => void moveMoney(event, true)}>
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-5">
        <p className="text-body">{category.name} needs <strong className="tabular-nums">{money(shortage)}</strong> to cover overspending.</p>
        {choosingSource || !source ? <section aria-label="Cover from" className="flex flex-col gap-2">
          <h3 className="text-label" style={{ color: 'var(--text-secondary)' }}>Cover from</h3>
          <RadioGroup aria-label="Cover from" value={coverSource} onValueChange={chooseSource} className="flex flex-col gap-2">
            {[{ key: '__to-budget__', label: '', items: [{ value: 'to-budget', name: 'To budget', balance: data.toBudget }] }, ...availableGroups.map((g) => ({ key: g.id, label: g.name, items: g.categories.map((c) => ({ value: 'category:' + c.id, name: c.name, balance: c.balance })) }))].map((group) => <div key={group.key} className="flex flex-col gap-2">
              {group.label && <p className="mt-2 text-caption" style={muted}>{group.label}</p>}
              {group.items.map((item) => <RadioGroupItem key={item.value} value={item.value} disabled={item.balance <= 0 || busy} className="flex min-h-16 w-full items-center gap-3 rounded-2xl border p-3 text-left disabled:opacity-50" style={{ borderColor: coverSource === item.value ? 'var(--accent)' : 'var(--border-subtle)', backgroundColor: coverSource === item.value ? 'var(--accent-soft)' : undefined }}>
                <span aria-hidden="true" className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border" style={{ borderColor: coverSource === item.value ? 'var(--accent)' : 'var(--text-muted)' }}>{coverSource === item.value && <span className="h-2 w-2 rounded-full" style={{ backgroundColor: 'var(--accent)' }} />}</span>
                <span className="min-w-0 flex-1 break-words text-body">{item.name}</span><span className="shrink-0 text-caption tabular-nums" style={muted}>{item.balance > 0 ? money(item.balance) + ' available' : 'No money available'}</span>
              </RadioGroupItem>)}
            </div>)}
          </RadioGroup>
        </section> : <div className="flex flex-col gap-2">
          <p className="text-label" style={{ color: 'var(--text-secondary)' }}>Cover from</p>
          <div className="flex items-center justify-between gap-3 rounded-2xl border p-3" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="min-w-0"><p className="break-words text-body font-semibold">{source.name}</p><p className="text-caption tabular-nums" style={muted}>{money(source.balance)} available</p></div>
            <Button ref={sourceButton} type="button" disabled={busy} onClick={() => setChoosingSource(true)} className="min-h-11 shrink-0 rounded-lg px-2 text-label" style={{ color: 'var(--accent-text)' }}>Change source</Button>
          </div>
        </div>}
        {choosingSource && availableGroups.length === 0 && <p className="text-caption" style={muted}>No other categories have money available this month.</p>}
        {source && !choosingSource && <>
          <div className="flex flex-col gap-2"><Label htmlFor="cover-amount" className="text-label" style={{ color: 'var(--text-secondary)' }}>Amount to move</Label><AmountInput id="cover-amount" value={coverInput} onChange={(value) => { setCoverInput(value); setError(null); }} currency={baseCurrency} /></div>
          {coverInput.trim() && (coverAmount === null || coverAmount <= 0) && <Alert as="p" variant="destructive">Enter an amount above zero.</Alert>}
          {coverAmount !== null && coverAmount > source.balance && <div className="flex flex-col gap-2"><Alert as="p" variant="destructive" className="tabular-nums">{source.name} has {money(Math.max(0, source.balance))}. Choose another category or lower the amount.</Alert>{source.balance > 0 && <Button type="button" onClick={() => setCoverInput(centsToInput(source.balance))} className="min-h-11 self-start rounded-lg px-2 text-label tabular-nums" style={{ color: 'var(--accent-text)' }}>Use available {money(source.balance)}</Button>}</div>}
          {coverValid && <section aria-label="Transfer preview" className="flex flex-col gap-3 rounded-2xl p-4" style={{ backgroundColor: 'var(--bg-subtle)' }}>
            <p className="break-words text-body font-semibold tabular-nums">Move {money(coverAmount!)} from {source.name} to {category.name}</p>
            <dl className="flex flex-col gap-3"><BalanceRow label={source.name + ' after'} value={money(source.balance - coverAmount!)} /><BalanceRow label={category.name + ' after'} value={money(category.balance + coverAmount!)} negative={category.balance + coverAmount! < 0} /></dl>
            <p className="text-caption tabular-nums" style={{ color: category.balance + coverAmount! < 0 ? 'var(--warning)' : 'var(--positive)' }}>{category.balance + coverAmount! < 0 ? category.name + ' will still need ' + money(-(category.balance + coverAmount!)) + '.' : 'Overspending will be covered.'}</p>
          </section>}
        </>}
      </fieldset>
    </form>}

    {view === 'move' && <form id={formId} noValidate onSubmit={(event) => void moveMoney(event, false)}>
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-5">
        <div className="flex flex-col gap-2"><Label htmlFor="move-direction" className="text-label" style={{ color: 'var(--text-secondary)' }}>Direction</Label><Select id="move-direction" aria-label="Move direction" value={moveDir} disabled={busy} onValueChange={setMoveDir} options={[{ value: 'in', label: 'Into ' + category.name }, { value: 'out', label: 'Out of ' + category.name }]} /></div>
        <div className="flex flex-col gap-2"><Label htmlFor="move-other" className="text-label" style={{ color: 'var(--text-secondary)' }}>{moveDir === 'in' ? 'From' : 'To'}</Label><Select id="move-other" aria-label={moveDir === 'in' ? 'Move from' : 'Move to'} value={moveOther} disabled={busy} onValueChange={setMoveOther} options={moveOptions} /></div>
        <div className="flex flex-col gap-2"><Label htmlFor="move-amount" className="text-label" style={{ color: 'var(--text-secondary)' }}>Amount to move</Label><AmountInput id="move-amount" value={moveInput} onChange={setMoveInput} currency={baseCurrency} /></div>
        {moveAmount !== null && moveAmount > 0 && <section aria-label="Transfer preview" className="flex flex-col gap-3 rounded-2xl p-4" style={{ backgroundColor: 'var(--bg-subtle)' }}>
          <p className="break-words text-body font-semibold tabular-nums">Move {money(moveAmount)} from {moveFrom} to {moveTo}</p>
          <dl className="flex flex-col gap-3"><BalanceRow label={moveFrom + ' after'} value={money(moveSourceBalance - moveAmount)} negative={moveSourceBalance - moveAmount < 0} /><BalanceRow label={moveTo + ' after'} value={money(moveTargetBalance + moveAmount)} negative={moveTargetBalance + moveAmount < 0} /></dl>
          {moveAmount > moveSourceBalance && <p className="text-caption tabular-nums" style={{ color: 'var(--warning)' }}>This leaves {moveFrom} short by {money(moveAmount - moveSourceBalance)}.</p>}
        </section>}
      </fieldset>
    </form>}

    {view === 'settings' && <form id={formId} noValidate onSubmit={saveSettings}>
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-6">
        <div className="flex flex-col gap-2"><Label htmlFor="budget-category-name" className="text-label" style={{ color: 'var(--text-secondary)' }}>Name</Label><Input id="budget-category-name" value={nameInput} onChange={(e) => setNameInput(e.target.value)} autoComplete="off" maxLength={100} /></div>
        <Switch checked={carryover} disabled={busy} onCheckedChange={setCarryover} className="flex min-h-11 items-center justify-between gap-3 text-left">
          <span className="flex min-w-0 flex-col gap-1"><span className="text-body">Roll over overspending</span><span className="text-caption" style={muted}>Carry a negative balance into next month instead of taking it from To budget.</span></span><SwitchThumb className="shrink-0" />
        </Switch>
      </fieldset>
    </form>}

    {editTx && <EditTransactionSheet key={editTx.id} transaction={editTx} accounts={accounts} categories={categories} payees={payees} baseCurrency={baseCurrency}
      onClose={() => { setEditTx(null); txTrigger.current?.focus({ preventScroll: true }); }}
      onDeleted={() => { const label = editTx.isTransfer ? 'Transfer deleted' : 'Transaction deleted'; setEditTx(null); onTransactionChanged(label); }}
      onSaved={() => { setEditTx(null); onTransactionChanged('Transaction updated'); }} />}
  </Sheet>;
}
