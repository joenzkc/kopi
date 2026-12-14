import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronLeft, ChevronRight, CreditCard, Delete, EyeOff, Link2, Mail, Plus, Search, Split, X } from 'lucide-react';
import type {
  ActualAccount,
  ActualCategory,
  ActualCategoryGroup,
  ActualPayee,
  EmailEventRecord,
  RecentTransaction,
} from '@shared/types';
import { apiFetch } from '../lib/api';
import { parseAmountCents } from '../lib/amount';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useOverlayHistory } from '../lib/overlayHistory';
import { useDialogVirtualKeyboard } from '../lib/useVirtualKeyboard';
import { HIDDEN_VALUE, financialFormats, useFinancialValues } from '../lib/valueVisibility';
import { fetchRecent, friendlyDate, invalidateRecent, localISODate, senderLabel, shiftDays } from '../lib/recent';
import { filterPayees, hasExactPayee, normalizePayeeName, uniquePayees } from '../lib/payees';
import { Tile } from './Tile';
import { LinkPayeeSheet } from './LinkPayeeSheet';
import { ConfirmDialog } from './Sheet';
import {
  SplitEditor,
  createInitialSplitDrafts,
  draftsToSplitInputs,
  splitAllocationStats,
  type SplitDraftItem,
} from './SplitEditor';
import { Button } from '@client/components/ui/button';
import { Checkbox } from '@client/components/ui/checkbox';
import { Segmented } from '@client/components/ui/segmented';
import { Switch, SwitchThumb } from '@client/components/ui/switch';
import { Toggle } from '@client/components/ui/toggle';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@client/components/ui/collapsible';
import { DatePicker } from '@client/components/ui/date-picker';
import { Input } from '@client/components/ui/input';
import { Label } from '@client/components/ui/label';
import { Select } from '@client/components/ui/select';
import { Alert } from '@client/components/ui/alert';
import { Dialog } from '@base-ui/react/dialog';

export type FlowKind = 'expense' | 'income' | 'transfer';
export type ReviewDraft = { categoryId?: string; notes?: string };
export type FlowRequest =
  | { mode: 'add'; kind?: FlowKind }
  | { mode: 'review'; event: EmailEventRecord; draft?: ReviewDraft };

type Step = 'amount' | 'payee' | 'details' | 'category' | 'done';

/** Screen order, for sliding forward (from the right) or back (from the left). */
const STEP_ORDER: Record<string, number> = { amount: 0, payee: 1, details: 2, privateReview: 2, category: 3, done: 4 };

interface TransactionFlowProps {
  request: FlowRequest;
  accounts: ActualAccount[];
  categories: ActualCategory[];
  categoryGroups: ActualCategoryGroup[];
  payees: ActualPayee[];
  baseCurrency: string;
  onClose: () => void;
  /** Called after anything is written to Actual or the inbox, so pages can refresh. */
  onChanged: (message: string) => void;
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'back'] as const;

function displayAmount(raw: string): string {
  if (!raw) return '0';
  const normalized = /^\d+,\d{1,2}$/.test(raw) ? raw.replace(',', '.') : raw.replace(/,/g, '');
  const [int, dec] = normalized.split('.');
  const grouped = (int || '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return dec !== undefined ? `${grouped}.${dec}` : grouped + (raw.endsWith(',') ? ',' : '');
}

/** The keypad amount can be a sum like "12.5+8-3". Adds it up (a trailing operator is ignored), rounded to cents. */
function evaluateAmount(expr: string): number {
  let cents = 0;
  for (const part of expr.match(/[+-]?[^+-]+/g) ?? []) {
    const amount = parseAmountCents(part.replace(/^\+/, ''));
    if (amount === null) return 0;
    cents += amount;
  }
  return Number.isSafeInteger(cents) ? cents / 100 : 0;
}

/** The keypad amount after pressing `k`; unchanged when the key is refused. */
function nextAmount(a: string, k: string): string {
  if (k === 'back') return a.slice(0, -1);
  if (k === '+' || k === '-') {
    if (!a) return a; // nothing to add to yet
    if (/[+-]$/.test(a)) return a.slice(0, -1) + k; // a second operator replaces the first
    if (a.length >= 40) return a;
    return a.replace(/\.$/, '') + k; // "12." then + → "12+"
  }
  // Digits and the decimal point apply to the number being typed (after the last operator).
  const start = Math.max(a.lastIndexOf('+'), a.lastIndexOf('-')) + 1;
  const head = a.slice(0, start);
  const cur = a.slice(start);
  if (k === '.') return cur.includes('.') ? a : head + (cur || '0') + '.';
  if (k === ',') return cur.includes('.') || !cur || cur.endsWith(',') ? a : a + ',';
  const dot = cur.indexOf('.');
  if (dot >= 0 && cur.length - dot > 2) return a;
  if (cur.replace(/[.,]/g, '').length >= 9) return a;
  if (cur === '0') return head + k;
  return a + k;
}

/** A short head-shake on the typed amount when the keypad refuses a key; a dim blink with reduced motion. */
function shakeAmount(el: HTMLElement | null) {
  if (!el?.animate) return;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  el.getAnimations().forEach((a) => a.cancel());
  el.animate(
    reduced
      ? [{ opacity: 1 }, { opacity: 0.4 }, { opacity: 1 }]
      : [
          { transform: 'translateX(0)' },
          { transform: 'translateX(-7px)' },
          { transform: 'translateX(6px)' },
          { transform: 'translateX(-4px)' },
          { transform: 'translateX(2px)' },
          { transform: 'translateX(0)' },
        ],
    { duration: reduced ? 220 : 320, easing: 'ease-out' },
  );
}

/** "12.5+8-" → "12.5 + 8 −", each number grouped like the main amount. */
function displayExpression(expr: string): string {
  return expr
    .split(/([+-])/)
    .filter(Boolean)
    .map((part) => (part === '+' ? '+' : part === '-' ? '−' : displayAmount(part)))
    .join(' ');
}

/** A computed total for the big amount: whole numbers stay whole, otherwise two decimals. */
function totalText(total: number): string {
  return Number.isInteger(total) ? String(total) : total.toFixed(2);
}

/** Email text with web links made clickable (opened in a new tab, without passing Kopi's address along). */
function EmailText({ text }: { text: string }) {
  const parts = text.trim().split(/(https?:\/\/[^\s<>"]+)/g);
  return (
    <>
      {parts.map((part, i) =>
        /^https?:\/\//.test(part) ? (
          <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="font-semibold underline" style={{ color: 'var(--accent-text)' }}>
            {part}
          </a>
        ) : (
          <React.Fragment key={i}>{part}</React.Fragment>
        ),
      )}
    </>
  );
}

function currencySymbol(currency: string): string {
  try {
    const parts = new Intl.NumberFormat('en-SG', { style: 'currency', currency }).formatToParts(0);
    return parts.find((p) => p.type === 'currency')?.value || currency;
  } catch {
    return currency;
  }
}

export function TransactionFlow({
  request,
  accounts,
  categories,
  categoryGroups,
  payees,
  baseCurrency,
  onClose,
  onChanged,
}: TransactionFlowProps) {
  const review = request.mode === 'review' ? request.event : null;
  const reviewDraft = request.mode === 'review' ? request.draft : undefined;
  const reviewFallbackNote = review?.parsed?.notes?.trim() || '';
  const openAccounts = useMemo(() => accounts.filter((a) => !a.closed), [accounts]);
  const defaultAccountId = openAccounts.find((a) => !a.offbudget)?.id || openAccounts[0]?.id || '';
  const today = localISODate();
  const finePointer = useMediaQuery('(pointer: fine)');

  // Account balances follow the global eye. The transaction itself doesn't: an amount you're typing is never
  // masked, and an imported email's values stay covered only until you reveal them for this review.
  const { valuesHidden, formatMoney } = useFinancialValues();
  const [revealed, setRevealed] = useState(false);
  const hideEntry = Boolean(review) && valuesHidden && !revealed;
  const entry = financialFormats(hideEntry);
  const initialReview = useMemo(() => {
    if (!review) return null;
    const amount = review.parsed?.amountBase ?? review.parsed?.amount;
    const dir: 'expense' | 'income' = !amount ? (review.parsed?.direction || 'expense') : amount > 0 ? 'income' : 'expense';
    const amountBase = review.parsed?.amountBase;
    return {
      direction: dir,
      isTransfer: Boolean(review.parsed?.transferAccountId),
      amt: amountBase !== null && amountBase !== undefined ? Math.abs(amountBase).toFixed(2) : '',
      payeeName: review.parsed?.payee || review.subject || '',
      categoryId: reviewDraft?.categoryId !== undefined ? reviewDraft.categoryId : review.parsed?.categoryId || '',
      accountId: review.parsed?.accountId || '',
      toAccountId: review.parsed?.transferAccountId || '',
      date: review.parsed?.date || review.received_at.slice(0, 10) || today,
      notes: reviewDraft?.notes ?? '',
      remember: true,
    };
  }, [review, reviewDraft, today]);
  const [step, setStep] = useState<Step>(review ? 'details' : 'amount');
  const [direction, setDirection] = useState<'expense' | 'income'>(() => {
    if (initialReview) return initialReview.direction;
    return request.mode === 'add' && request.kind === 'income' ? 'income' : 'expense';
  });
  const [isTransfer, setIsTransfer] = useState(() =>
    initialReview ? initialReview.isTransfer : request.mode === 'add' && request.kind === 'transfer',
  );
  const [amt, setAmt] = useState(() => initialReview?.amt ?? '');
  const [payeeName, setPayeeName] = useState(() => initialReview?.payeeName ?? '');
  const [categoryId, setCategoryId] = useState(() => initialReview?.categoryId ?? '');
  const [suggested, setSuggested] = useState(
    Boolean(review?.parsed?.categoryId && (reviewDraft?.categoryId === undefined || reviewDraft.categoryId === review.parsed.categoryId)),
  );
  // For an email from an unrecognised card, leave the account blank rather than guessing.
  const [accountId, setAccountId] = useState(() => (initialReview ? initialReview.accountId : defaultAccountId));
  const [toAccountId, setToAccountId] = useState(() => initialReview?.toAccountId ?? '');
  const [remember, setRemember] = useState(true);
  const [rememberCategoryFor, setRememberCategoryFor] = useState<string | null>(null);
  const [savedCategoryLinks, setSavedCategoryLinks] = useState<Map<string, string>>(() => new Map());
  const categoryLinkId = useId();
  const notesInputId = useId();
  const [linkOpen, setLinkOpen] = useState(false);
  const [showEmail, setShowEmail] = useState(false);
  const [date, setDate] = useState(() => initialReview?.date ?? today);
  const [notes, setNotes] = useState(() => initialReview?.notes ?? '');
  const [cleared, setCleared] = useState(true);
  const [splitMode, setSplitMode] = useState(false);
  const [splitItems, setSplitItems] = useState<SplitDraftItem[]>([]);
  const [query, setQuery] = useState('');
  const [catQuery, setCatQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<RecentTransaction[]>([]);
  const [done, setDone] = useState<{ title: string; line1: string; line2: string; categoryLinkSaved: boolean } | null>(null);
  // Closing flips this; the parent's onClose runs once the exit transition has finished (onOpenChangeComplete).
  const [open, setOpen] = useState(true);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const payeeInputRef = useRef<HTMLInputElement>(null);
  const linkPayeeOpenerRef = useRef<HTMLButtonElement>(null);

  useDialogVirtualKeyboard(dialogRef, open && !linkOpen);

  useEffect(() => {
    fetchRecent()
      .then(setRecent)
      .catch(() => setRecent([]));
  }, []);

  const n = evaluateAmount(amt);
  const isSum = /[+-]/.test(amt);
  const kind: FlowKind = isTransfer ? 'transfer' : direction;
  const incomingReview = Boolean(review && direction === 'income');
  const transferIncoming = isTransfer && incomingReview;
  const pickingTransferAccount = isTransfer;
  const transferAccounts = openAccounts.filter((a) => a.id !== accountId);
  const accountOptions = openAccounts.map((a) => ({
    value: a.id,
    label: a.name,
    hint: isTransfer
      ? formatMoney((a.workingBalance ?? 0) / 100, baseCurrency)
      : a.offbudget
        ? 'Off budget'
        : undefined,
  }));
  const transferOptions = transferAccounts.map((a) => ({
    value: a.id,
    label: a.name,
    hint: isTransfer
      ? formatMoney((a.workingBalance ?? 0) / 100, baseCurrency)
      : a.offbudget
        ? 'Off budget'
        : undefined,
  }));
  const sourceAccountId = transferIncoming ? toAccountId : accountId;
  const sourceAccount = isTransfer ? openAccounts.find((a) => a.id === sourceAccountId) ?? null : null;
  const sourceBalanceCents = sourceAccount ? (sourceAccount.workingBalance ?? 0) : null;
  const sourceRemainingCents = sourceBalanceCents !== null ? sourceBalanceCents - Math.round(n * 100) : null;
  const sourceRemainingNegative = !valuesHidden && sourceRemainingCents !== null && sourceRemainingCents < 0;
  const renderTransferRemaining = () => {
    if (!isTransfer || sourceBalanceCents === null || sourceRemainingCents === null) return null;
    return (
      <span
        className="text-caption tabular-nums"
        style={{ color: sourceRemainingNegative ? 'var(--negative)' : 'var(--text-muted)' }}
      >
        {n > 0
          ? `${formatMoney(sourceRemainingCents / 100, baseCurrency)} left`
          : `Balance ${formatMoney(sourceBalanceCents / 100, baseCurrency)}`}
      </span>
    );
  };
  const signed = kind === 'income' || transferIncoming ? n : -n;
  const parsedRef = review?.parsed?.accountRef || null;
  const rememberLabel = parsedRef?.label || (review?.parsed?.alertKey ? `${senderLabel(review.parsed.originalSender || review.sender)} alerts like this` : null);
  const rawPayee = review?.parsed?.rawPayee || null;
  const sym = currencySymbol(baseCurrency);
  const accountName = (id: string) => accounts.find((a) => a.id === id)?.name || 'Account';
  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const dedupedPayees = useMemo(() => uniquePayees(payees), [payees]);
  const catName = categoryId ? catMap.get(categoryId)?.name || 'Category' : 'Uncategorized';
  const payeeKey = payeeName.trim().toLowerCase();
  const linkedCategoryId = savedCategoryLinks.get(payeeKey) || dedupedPayees.find((p) => normalizePayeeName(p.name) === payeeKey)?.defaultCategoryId;
  const linkedCategory = linkedCategoryId ? catMap.get(linkedCategoryId) : null;
  const categoryAlreadyLinked = Boolean(linkedCategory && linkedCategoryId === categoryId);
  const categoryLinkKey = !isTransfer && !splitMode && categoryId && payeeName.trim()
    ? JSON.stringify([payeeName.trim().toLowerCase(), categoryId]) : null;
  const rememberCategory = Boolean(categoryLinkKey && !categoryAlreadyLinked && rememberCategoryFor === categoryLinkKey);
  useEffect(() => { setRememberCategoryFor(null); }, [categoryLinkKey]);
  const selectedAccount = openAccounts.find((a) => a.id === accountId);
  const splitDirection: 'out' | 'in' = direction === 'income' ? 'in' : 'out';
  const totalCents = Math.round(signed * 100);

  const dirty = step !== 'done' && (
    initialReview
      ? amt !== initialReview.amt ||
        payeeName !== initialReview.payeeName ||
        categoryId !== initialReview.categoryId ||
        accountId !== initialReview.accountId ||
        toAccountId !== initialReview.toAccountId ||
        direction !== initialReview.direction ||
        isTransfer !== initialReview.isTransfer ||
        date !== initialReview.date ||
        notes !== initialReview.notes ||
        remember !== initialReview.remember ||
        rememberCategory ||
        splitMode ||
        Boolean(query.trim())
      : Boolean(amt || payeeName.trim() || query.trim() || notes.trim() || categoryId || toAccountId || splitMode)
  );

  useOverlayHistory(open, () => {
    if (busy) return false;
    if (dirty) {
      setConfirmDiscard(true);
      return false;
    }
    setOpen(false);
    return true;
  });

  useOverlayHistory(open && confirmDiscard, () => {
    setConfirmDiscard(false);
    return true;
  });

  // --- keypad ---
  // Mirrors `amt` so a key press can tell whether it was refused (and shake the amount) without waiting a render.
  const amtRef = useRef(amt);
  amtRef.current = amt;
  const amountRef = useRef<HTMLDivElement>(null);
  const press = useCallback((k: string) => {
    const a = amtRef.current;
    const next = nextAmount(a, k);
    if (next === a) {
      // Refused: a third decimal, a tenth digit, a second point. Backspace on nothing isn't worth a shake.
      if (k !== 'back') shakeAmount(amountRef.current);
      return;
    }
    amtRef.current = next;
    setAmt(next);
  }, []);

  const goFromAmount = useCallback(() => {
    if (n <= 0) return;
    if (review) setStep('details');
    else if (payeeName || (isTransfer && toAccountId)) setStep('details');
    else setStep('payee');
  }, [n, review, payeeName, isTransfer, toAccountId]);

  function handleAmountKey(e: React.KeyboardEvent) {
    if (step !== 'amount' || hideEntry || confirmDiscard || e.defaultPrevented || e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target;
    if (!(target instanceof HTMLElement) || target.isContentEditable || target.closest('input, textarea, select')) return;

    if (/^[0-9]$/.test(e.key)) press(e.key);
    else if (e.key === '.' || e.key === ',') press(e.key);
    else if (e.key === '+' || e.key === '-') press(e.key);
    else if (e.key === 'Backspace') press('back');
    else if (e.key === 'Enter' && !target.closest('button, a, [role="button"]')) goFromAmount();
    else return;
    e.preventDefault();
  }

  function handleAmountPaste(e: React.ClipboardEvent) {
    if (step !== 'amount' || hideEntry || confirmDiscard) return;
    const target = e.target;
    if (!(target instanceof HTMLElement) || target.isContentEditable || target.closest('input, textarea, select')) return;
    e.preventDefault();
    const cents = parseAmountCents(e.clipboardData.getData('text'));
    if (cents === null || cents < 0) {
      setError('Enter a valid amount.');
      return;
    }
    setAmt(totalText(cents / 100));
    setError(null);
  }

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (step === 'amount' && dialog && document.activeElement === document.body) {
      dialog.focus({ preventScroll: true });
    }
  }, [step]);

  useEffect(() => {
    if (step === 'payee' && !pickingTransferAccount) {
      payeeInputRef.current?.focus({ preventScroll: true });
    }
  }, [step, pickingTransferAccount]);

  useLayoutEffect(() => {
    if (!linkOpen) return;
    // Return to the parent dialog before the next keystroke when the child closes.
    return () => linkPayeeOpenerRef.current?.focus({ preventScroll: true });
  }, [linkOpen]);

  // --- payee suggestions ---
  const lastCategoryFor = useCallback(
    (name: string): string => {
      const normalized = normalizePayeeName(name);
      const p = dedupedPayees.find((x) => normalizePayeeName(x.name) === normalized);
      if (p?.category && catMap.has(p.category)) return p.category;
      const hit = recent.find((t) => !t.isTransfer && normalizePayeeName(t.payeeName) === normalized && t.category);
      if (hit?.category) return hit.category;
      return '';
    },
    [recent, dedupedPayees, catMap],
  );

  const payeeOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      const seen = new Set<string>();
      const out: Array<{ key: string; name: string; sub: string; colorKey: string | null }> = [];
      for (const t of recent) {
        if (t.isTransfer) continue;
        if (kind === 'income' ? t.amount <= 0 : t.amount >= 0) continue;
        const key = normalizePayeeName(t.payeeName);
        if (!key || seen.has(key) || t.payeeName === 'Unknown') continue;
        seen.add(key);
        out.push({ key, name: t.payeeName.trim(), sub: t.categoryName ? `Usually ${t.categoryName}` : 'Recent', colorKey: t.categoryName });
        if (out.length >= 8) break;
      }
      return out;
    }
    return filterPayees(dedupedPayees, q, 20).map((p) => {
      const cid = lastCategoryFor(p.name);
      const cname = cid ? catMap.get(cid)?.name : null;
      return { key: normalizePayeeName(p.name), name: p.name, sub: cname ? `Usually ${cname}` : 'Payee', colorKey: cname || null };
    });
  }, [query, recent, dedupedPayees, kind, lastCategoryFor, catMap]);

  const exactPayee = hasExactPayee(dedupedPayees, query);

  function pickPayee(name: string) {
    const cid = lastCategoryFor(name);
    setPayeeName(name);
    setCategoryId(cid);
    setSuggested(Boolean(cid));
    setQuery('');
    setStep('details');
  }

  // --- category chips ---
  const quickCats = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of recent) {
      if (!t.category || t.isTransfer) continue;
      if (kind === 'income' ? t.amount <= 0 : t.amount >= 0) continue;
      counts.set(t.category, (counts.get(t.category) || 0) + 1);
    }
    const ids = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
    if (ids.length < 6) {
      for (const c of categories) {
        if (ids.length >= 6) break;
        if (Boolean(c.is_income) === (kind === 'income') && !ids.includes(c.id)) ids.push(c.id);
      }
    }
    const top = ids.filter((id) => catMap.has(id)).slice(0, 6);
    if (categoryId && !top.includes(categoryId) && catMap.has(categoryId)) top.unshift(categoryId);
    return top.slice(0, 7);
  }, [recent, categories, kind, categoryId, catMap]);

  const groupedCategories = useMemo(() => {
    const q = catQuery.trim().toLowerCase();
    const groups = categoryGroups.length
      ? categoryGroups.map((g) => ({
          id: g.id,
          name: g.name,
          isIncome: Boolean(g.is_income),
          cats: (g.categories && g.categories.length ? g.categories : categories.filter((c) => c.group_id === g.id)).filter(
            (c) => !c.hidden,
          ),
        }))
      : [{ id: 'all', name: 'Categories', isIncome: false, cats: categories }];
    return groups
      .map((g) => ({ ...g, cats: g.cats.filter((c) => !q || c.name.toLowerCase().includes(q)) }))
      .filter((g) => g.cats.length > 0)
      .sort((a, b) => (a.isIncome === (kind === 'income') ? -1 : 0) - (b.isIncome === (kind === 'income') ? -1 : 0));
  }, [categoryGroups, categories, catQuery, kind]);

  // --- save ---
  async function save() {
    if (busy) return;
    setError(null);
    if (n <= 0) {
      setStep('amount');
      return;
    }
    if (!accountId) {
      setError(parsedRef ? `Pick which account ${parsedRef.label} belongs to.` : 'Pick an account first.');
      return;
    }
    if (isTransfer && !transferAccounts.some((a) => a.id === toAccountId)) {
      // Review picks the other account in the details card; the add flow uses the account list.
      if (review) setError(transferIncoming ? 'Choose the account this transfer came from.' : 'Choose the account this transfer goes to.');
      else setStep('payee');
      return;
    }
    if (!isTransfer && !payeeName.trim()) {
      setStep('payee');
      return;
    }
    let subtransactionsPayload: ReturnType<typeof draftsToSplitInputs> = null;
    if (!isTransfer && splitMode) {
      const stats = splitAllocationStats(splitItems, totalCents, splitDirection);
      if (stats.hasInvalidAmount) {
        setError('Enter a valid amount for every split item.');
        return;
      }
      if (!stats.isBalanced) {
        setError('Split items must add up to the transaction total.');
        return;
      }
      subtransactionsPayload = draftsToSplitInputs(splitItems, splitDirection);
      if (!subtransactionsPayload || subtransactionsPayload.length < 2) {
        setError('A split transaction needs at least 2 items.');
        return;
      }
    }
    setBusy(true);
    try {
      let categoryLinkSaved = false;
      const isSplitSubmit = Boolean(!isTransfer && splitMode && subtransactionsPayload);
      if (review) {
        const result = await apiFetch<{ categoryLinkSaved?: boolean }>(`/api/inbox/${review.id}/approve`, {
          method: 'POST',
          body: JSON.stringify({
            accountId,
            amount: signed,
            ...(isTransfer ? { transferAccountId: toAccountId } : { payee: payeeName.trim() }),
            categoryId: isTransfer || isSplitSubmit ? null : categoryId || null,
            ...(isSplitSubmit ? { subtransactions: subtransactionsPayload } : {}),
            date,
            notes: notes.trim() || reviewFallbackNote || undefined,
            remember: Boolean(rememberLabel) && remember,
            rememberCategory: isSplitSubmit ? false : rememberCategory,
          }),
        });
        categoryLinkSaved = !isSplitSubmit && rememberCategory && result.categoryLinkSaved === true;
      } else {
        const result = await apiFetch<{ categoryLinkSaved?: boolean }>('/api/transactions', {
          method: 'POST',
          body: JSON.stringify({
            accountId,
            amount: signed,
            ...(isTransfer ? { transferAccountId: toAccountId } : { payee: payeeName.trim() }),
            categoryId: isTransfer || isSplitSubmit ? null : categoryId || null,
            ...(isSplitSubmit ? { subtransactions: subtransactionsPayload } : {}),
            date,
            notes: notes.trim() || undefined,
            cleared,
            rememberCategory: isSplitSubmit ? false : rememberCategory,
          }),
        });
        categoryLinkSaved = !isSplitSubmit && rememberCategory && result.categoryLinkSaved === true;
      }
      if (categoryLinkSaved) setSavedCategoryLinks((links) => new Map(links).set(payeeKey, categoryId));
      invalidateRecent();
      const title = review ? 'Imported to Actual' : isTransfer ? 'Transfer recorded' : 'Added to Actual';
      const who = isTransfer
        ? `${accountName(transferIncoming ? toAccountId : accountId)} → ${accountName(transferIncoming ? accountId : toAccountId)}`
        : payeeName.trim();
      setDone({
        title,
        line1: isTransfer ? who : `${who} · ${isSplitSubmit ? `${splitItems.length} split items` : catName}`,
        line2: `${isTransfer ? '' : accountName(accountId) + ' · '}${friendlyDate(date)}${!review && !cleared ? ' · Uncleared' : ''}`,
        categoryLinkSaved,
      });
      setStep('done');
      onChanged(''); // the done screen already confirms it; no toast needed
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save to Actual');
    } finally {
      setBusy(false);
    }
  }

  async function dismiss() {
    if (!review) return;
    setBusy(true);
    try {
      await apiFetch(`/api/inbox/${review.id}/dismiss`, { method: 'POST' });
      onChanged('Dismissed');
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dismiss failed');
    } finally {
      setBusy(false);
    }
  }

  function addAnother() {
    setDirection('expense');
    setIsTransfer(false);
    setAmt('');
    setPayeeName('');
    setCategoryId('');
    setSuggested(false);
    setToAccountId('');
    setNotes('');
    setCleared(true);
    setSplitMode(false);
    setSplitItems([]);
    setDate(today);
    setDone(null);
    setError(null);
    setStep('amount');
  }

  function chooseKind(k: FlowKind) {
    if (k === kind) return;
    setIsTransfer(k === 'transfer');
    if (k === 'transfer') {
      setSplitMode(false);
      setSplitItems([]);
    }
    if (!review || (k !== 'transfer' && k !== direction)) {
      setCategoryId('');
      setSuggested(false);
    }
    if (k !== 'transfer') setDirection(k);
    if (!review) {
      setPayeeName('');
      setToAccountId('');
    }
  }

  function selectAccount(id: string) {
    setAccountId(id);
    if (id === toAccountId) setToAccountId('');
  }

  // --- small building blocks ---
  const iconBtn =
    'press flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition';
  const sectionLabel = 'px-1 text-label';
  const kinds: Array<{ id: FlowKind; label: string }> = [
    { id: 'expense', label: 'Expense' },
    { id: 'income', label: 'Income' },
    { id: 'transfer', label: 'Transfer' },
  ];

  const header = (title: string, onBack: (() => void) | null, sub?: string) => (
    <header className="flex items-center gap-3 px-4 pb-2 pt-4 safe-pt">
      {onBack ? (
        <Button type="button" onClick={onBack} aria-label="Back" className={iconBtn} style={{ backgroundColor: 'var(--bg-surface)' }}>
          <ChevronLeft className="h-5 w-5" />
        </Button>
      ) : (
        <Dialog.Close
          render={
            <Button type="button" aria-label="Close" className={iconBtn} style={{ backgroundColor: 'var(--bg-surface)' }}>
            <X className="h-5 w-5" />
          </Button>
          }
        />
      )}
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-heading">{title}</h1>
        {sub && (
          <p className="truncate text-body tabular-nums" style={{ color: 'var(--text-muted)' }}>
            {sub}
          </p>
        )}
      </div>
      {onBack && (
        <Dialog.Close
          render={
            <Button type="button" aria-label="Close" className={iconBtn} style={{ backgroundColor: 'var(--bg-surface)', color: 'var(--text-secondary)' }}>
              <X className="h-5 w-5" />
            </Button>
          }
        />
      )}
    </header>
  );

  const chip = (on: boolean): React.CSSProperties => ({
    backgroundColor: on ? 'var(--accent)' : 'var(--bg-surface)',
    color: on ? 'var(--accent-fg)' : 'var(--text-primary)',
    borderColor: on ? 'var(--accent)' : 'var(--border-subtle)',
  });

  /** Segmented type control, shared by the keypad and the review screen. */
  const kindControl = (options: Array<{ id: FlowKind; label: string }>) => (
    <Segmented<FlowKind>
      ariaLabel="Transaction type"
      surface="surface"
      value={kind}
      onChange={chooseKind}
      className="shrink-0"
      options={options.map((k) => ({ value: k.id, label: k.label }))}
    />
  );
  // Review: an email is either a payment in one direction or a move between your own accounts.
  const reviewKinds: Array<{ id: FlowKind; label: string }> = [
    { id: direction, label: direction === 'income' ? 'Income' : 'Expense' },
    { id: 'transfer', label: 'Transfer' },
  ];
  const reviewTransfer = Boolean(review) && isTransfer;
  const showLinkPayee = Boolean(review && !isTransfer && rawPayee && !review.parsed?.payeeFromRule);
  const accountLabel = kind === 'income' || transferIncoming ? 'Into account' : isTransfer ? 'From account' : 'Account';

  const amountSummary = isTransfer ? entry.formatMoney(n, baseCurrency) : entry.formatSignedMoney(signed, baseCurrency);
  const amountDisplay = hideEntry ? HIDDEN_VALUE : isSum ? (n > 0 ? displayAmount(totalText(n)) : '0') : displayAmount(amt);
  const amountFontSize = amountDisplay.length > 20 ? '1rem' : amountDisplay.length > 15 ? '1.375rem' : amountDisplay.length > 12 ? '1.75rem' : amountDisplay.length > 9 ? '2.25rem' : undefined;
  const transferAction = incomingReview ? 'Transfer from account' : 'Transfer to account';
  const intoAccount = kind === 'income' || transferIncoming;
  const dialogTitle = review ? 'Review email transaction' : 'New transaction';
  const visibleStep = hideEntry ? 'privateReview' : step;

  // Which way the current screen slid in, recorded when the screen changes (React's "previous value" pattern,
  // so the new screen mounts with the right class). Null until the first change: on open, only the panel rises.
  const [shown, setShown] = useState<{ step: string; dir: 'forward' | 'back' | null }>({ step: visibleStep, dir: null });
  if (shown.step !== visibleStep) {
    const addAnotherStart = shown.step === 'done' && visibleStep === 'amount';
    setShown({ step: visibleStep, dir: addAnotherStart || STEP_ORDER[visibleStep] >= STEP_ORDER[shown.step] ? 'forward' : 'back' });
  }
  const stepIn = shown.dir === null ? '' : shown.dir === 'forward' ? 'step-in-forward' : 'step-in-back';

  const panel = (
    <Dialog.Portal>
      <Dialog.Backdrop className="flow-backdrop fixed inset-0 z-50 hidden bg-black/60 md:block" />
      <Dialog.Viewport className="fixed inset-0 z-50 flex items-stretch justify-center md:items-center md:p-6">
      <Dialog.Popup
        ref={dialogRef}
        // Focus the panel itself (not the first field) so opening the flow doesn't summon a touch keyboard.
        initialFocus={dialogRef}
        onKeyDown={handleAmountKey}
        onPaste={handleAmountPaste}
        aria-label={dialogTitle}
        className="rise-in flow-popup relative flex h-full w-full flex-col overflow-hidden md:h-[min(860px,92dvh)] md:max-w-[440px] md:rounded-[28px] md:border"
        style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)', borderColor: 'var(--border-subtle)' }}
      >
        <Dialog.Title className="sr-only">{dialogTitle}</Dialog.Title>
        <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">{visibleStep === 'done' ? done?.title : ''}</p>
        <div className="flex min-h-0 flex-1 flex-col">
        {/* ---------- AMOUNT ---------- */}
        {visibleStep === 'privateReview' && (
          <div className="flex min-h-0 flex-1 flex-col">
            {header('Review import', null)}
            {/* Values are hidden app-wide; reveal them for this review only, without turning the eye off. */}
            <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 pb-16 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-full" style={{ backgroundColor: 'var(--bg-surface)', color: 'var(--text-muted)' }}>
                <EyeOff className="h-6 w-6" />
              </span>
              <p className="text-body" style={{ color: 'var(--text-muted)' }}>
                Values are hidden. Show them to review this email.
              </p>
              <Button type="button" variant="secondary" onClick={() => setRevealed(true)} className="h-12 rounded-2xl px-6 text-body">
                Show values
              </Button>
            </div>
          </div>
        )}
        {visibleStep === 'amount' && (
          <div className={`flex min-h-0 flex-1 flex-col ${stepIn}`}>
            {header(review ? 'Edit amount' : 'New transaction', review || payeeName ? () => setStep('details') : null)}
            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-5 safe-pb">
              {kindControl(kinds)}

              <div className="flex min-h-[140px] flex-1 flex-col items-center justify-center gap-4">
                <span className="text-label" style={{ color: 'var(--text-muted)' }}>
                  {kind === 'income' ? 'Received' : isTransfer ? 'Moving' : 'Spent'}
                </span>
                <div className="flex max-w-full flex-col items-center gap-1">
                  <div
                    ref={amountRef}
                    aria-live="polite"
                    className="flex max-w-full items-baseline gap-1 tabular-nums"
                    style={{ color: kind === 'income' ? 'var(--positive)' : 'var(--text-primary)' }}
                  >
                    <span className="text-title">
                      {kind === 'income' ? '+' : kind === 'expense' ? '−' : ''}
                      {sym}
                    </span>
                    <span className="whitespace-nowrap text-entry" style={{ fontSize: amountFontSize }}>
                      {amountDisplay}
                    </span>
                  </div>
                  {/* The sum behind the total. Its line is always there so the amount doesn't jump when it appears. */}
                  <span
                    className="h-5 max-w-full truncate text-body tabular-nums"
                    style={{ color: isSum && n <= 0 ? 'var(--warning)' : 'var(--text-muted)' }}
                  >
                    {isSum && !hideEntry && (n > 0 ? displayExpression(amt) : `${displayExpression(amt)} = ${displayAmount(totalText(n)).replace('-', '−')}`)}
                  </span>
                </div>
                <div className="flex max-w-full flex-col items-center gap-1.5">
                  <Select
                    variant="inline"
                    aria-label={intoAccount ? 'Into account' : 'From account'}
                    value={accountId || null}
                    onValueChange={selectAccount}
                    options={accountOptions}
                    placeholder="Choose account"
                    prefix={<span style={{ color: 'var(--text-muted)' }}>{intoAccount ? 'Into' : 'From'}</span>}
                    className="mx-0 h-10 max-w-full justify-center gap-1.5 rounded-full bg-[var(--bg-surface)] pl-4 pr-3 text-label font-semibold"
                  />
                  {isTransfer && !transferIncoming && sourceBalanceCents !== null && sourceRemainingCents !== null && (
                    <span
                      className="text-caption tabular-nums"
                      style={{ color: sourceRemainingNegative ? 'var(--negative)' : 'var(--text-muted)' }}
                    >
                      {n > 0
                        ? `${formatMoney(sourceRemainingCents / 100, baseCurrency)} left after transfer`
                        : `${formatMoney(sourceBalanceCents / 100, baseCurrency)} available`}
                    </span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-4 gap-2">
                {/* Operators first, pinned to the fourth column; the digits fill the first three as before. */}
                {(['-', '+'] as const).map((op, i) => (
                  <Button
                    key={op}
                    type="button"
                    onClick={() => press(op)}
                    aria-label={op === '+' ? 'Plus' : 'Minus'}
                    className={`press col-start-4 row-span-2 flex items-center justify-center rounded-2xl text-title transition ${i === 0 ? 'row-start-1' : 'row-start-3'}`}
                    style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--accent-text)' }}
                  >
                    {op === '+' ? '+' : '−'}
                  </Button>
                ))}
                {KEYS.map((k) => (
                  <Button
                    key={k}
                    type="button"
                    onClick={() => press(k)}
                    aria-label={k === 'back' ? 'Delete digit' : k === '.' ? 'Decimal point' : k}
                    className="press flex h-14 items-center justify-center rounded-2xl text-stat tabular-nums transition"
                    style={{ backgroundColor: 'var(--bg-surface)' }}
                  >
                    {k === 'back' ? <Delete className="h-6 w-6" /> : k}
                  </Button>
                ))}
              </div>
              {error && <Alert variant="destructive">{error}</Alert>}
              <Button
                type="button"
                onClick={goFromAmount}
                disabled={n <= 0}
                variant="default" className="h-12 shrink-0 rounded-2xl text-body"
              >
                Continue
              </Button>
            </div>
          </div>
        )}

        {/* ---------- PAYEE / DESTINATION ---------- */}
        {visibleStep === 'payee' && (
          <div className={`flex min-h-0 flex-1 flex-col ${stepIn}`}>
            {header(
              pickingTransferAccount ? transferAction : kind === 'income' ? 'Who paid you?' : 'Who was it?',
              () => setStep(review || payeeName || toAccountId ? 'details' : 'amount'),
              amountSummary,
            )}
            <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 pb-5 safe-pb">
              {!pickingTransferAccount && (
                <Label
                  className="focus-ring-within flex h-12 items-center gap-2 rounded-2xl border-2 px-3.5"
                  style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--accent-text)', color: 'var(--text-muted)' }}
                >
                  <Search className="h-4 w-4 shrink-0" />
                  <Input
                    variant="unstyled"
                    ref={payeeInputRef}
                    aria-label="Payee"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter') return;
                      e.preventDefault();
                      const q = query.trim();
                      if (!q) return;
                      const match = dedupedPayees.find((p) => normalizePayeeName(p.name) === normalizePayeeName(q));
                      pickPayee(match ? match.name : q);
                    }}
                    placeholder="Search or type a new payee"
                    className="h-full flex-1 bg-transparent text-body outline-none"
                    style={{ color: 'var(--text-primary)' }}
                  />
                </Label>
              )}
              <span className={sectionLabel} style={{ color: 'var(--text-muted)' }}>
                {pickingTransferAccount ? review?.parsed?.counterRef?.label || 'Your accounts' : query.trim() ? 'Matches' : 'Recent payees'}
              </span>
              <div className="no-scrollbar -mx-1 flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-1">
                {!pickingTransferAccount && query.trim() && !exactPayee && (
                  <Button
                    key="__create-payee__"
                    type="button"
                    onClick={() => pickPayee(query.trim())}
                    className="press flex w-full items-center gap-3 rounded-2xl border border-dashed p-3 text-left text-body"
                    style={{ borderColor: 'var(--accent-text)', backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                  >
                    <Plus className="h-5 w-5" />
                    Create “{query.trim()}”
                  </Button>
                )}
                {pickingTransferAccount
                  ? transferAccounts.map((a) => (
                      <Button
                        key={a.id}
                        type="button"
                        onClick={() => {
                          chooseKind('transfer');
                          setToAccountId(a.id);
                          setStep('details');
                        }}
                        className="press flex w-full items-center gap-3 rounded-2xl border p-2.5 text-left"
                        style={{ backgroundColor: 'var(--bg-surface)', borderColor: a.id === toAccountId ? 'var(--accent-text)' : 'var(--border-subtle)' }}
                      >
                        <Tile colorKey={a.name} label={a.name} size={40} />
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-body">{a.name}</span>
                          <span className="text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
                            {a.offbudget ? 'Off budget' : 'On budget'} · {formatMoney((a.workingBalance ?? 0) / 100, baseCurrency)}
                          </span>
                        </span>
                        <ChevronRight className="h-4 w-4" style={{ color: 'var(--text-muted)' }} />
                      </Button>
                    ))
                  : payeeOptions.map((p) => (
                      <Button
                        key={p.key}
                        type="button"
                        onClick={() => pickPayee(p.name)}
                        className="press flex w-full items-center gap-3 rounded-2xl border p-2.5 text-left"
                        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                      >
                        <Tile colorKey={p.colorKey} label={p.name} size={40} />
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-body">{p.name}</span>
                          <span className="truncate text-caption" style={{ color: 'var(--text-muted)' }}>
                            {p.sub}
                          </span>
                        </span>
                        <ChevronRight className="h-4 w-4" style={{ color: 'var(--text-muted)' }} />
                      </Button>
                    ))}
                {pickingTransferAccount && transferAccounts.length === 0 && (
                  <p className="px-1 py-6 text-center text-body" style={{ color: 'var(--text-muted)' }}>
                    A transfer needs two open accounts.
                  </p>
                )}
                {!pickingTransferAccount && !query.trim() && payeeOptions.length === 0 && (
                  <p className="px-1 py-6 text-center text-body" style={{ color: 'var(--text-muted)' }}>
                    Type a payee name to search or create one.
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ---------- DETAILS ---------- */}
        {visibleStep === 'details' && (
          <div className={`flex min-h-0 flex-1 flex-col ${stepIn}`}>
            {header(review ? 'Review import' : 'Details', review ? null : () => setStep('payee'))}
            <div className="no-scrollbar flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden overscroll-x-none px-4 pb-6">
              {review && kindControl(reviewKinds)}

              {review && (
                <Collapsible
                  open={showEmail}
                  onOpenChange={setShowEmail}
                  className="flex flex-col gap-1 rounded-3xl px-4 pb-3 pt-1.5"
                  style={{ backgroundColor: 'var(--bg-surface)' }}
                >
                  {(() => {
                    const summary = (
                      <>
                        <Mail className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-text)' }} />
                        <span className="min-w-0 flex-1 truncate text-body font-semibold">
                          {parsedRef?.label.split(' ')[0] || (review.sender ? senderLabel(review.parsed?.originalSender || review.sender) : review.source)}
                        </span>
                        {review.parsed && (
                          <span className="shrink-0 text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
                            {review.parsed.matchedRuleName ? 'Rule match' : `${Math.round(review.parsed.confidence * 100)}% match`}
                          </span>
                        )}
                      </>
                    );
                    return review.body_text ? (
                      <CollapsibleTrigger className="-mx-2 flex min-h-11 items-center gap-2 rounded-xl px-2 text-left">
                        {summary}
                        <span className="sr-only">{showEmail ? 'Hide email' : 'Show email'}</span>
                        <ChevronDown
                          className="h-4 w-4 shrink-0 transition-transform duration-200 motion-reduce:transition-none"
                          style={{ color: 'var(--text-muted)', transform: showEmail ? 'rotate(180deg)' : 'none', transitionTimingFunction: 'var(--ease-out)' }}
                        />
                      </CollapsibleTrigger>
                    ) : (
                      <div className="flex min-h-11 items-center gap-2">{summary}</div>
                    );
                  })()}
                  {parsedRef && (
                    <span className="flex flex-wrap items-center gap-1.5 text-caption" style={{ color: 'var(--text-muted)' }}>
                      <CreditCard className="h-3.5 w-3.5" />
                      <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>{parsedRef.label}</span>
                      {review.parsed?.accountSource === 'link' && review.parsed.accountId
                        ? `· linked to ${accountName(review.parsed.accountId)}`
                        : '· new card: choose its account below'}
                    </span>
                  )}
                  {review.parsed?.fxEstimated && review.parsed.amount !== null && (
                    <span className="text-caption tabular-nums" style={{ color: 'var(--warning)' }}>
                      {review.parsed.currency} {Math.abs(review.parsed.amount).toLocaleString('en-SG')} converted at today’s rate. Adjust the amount if your statement differs.
                    </span>
                  )}
                  {review.parsed?.matchedRuleName && (
                    <span className="text-caption" style={{ color: 'var(--text-muted)' }}>
                      Rule: {review.parsed.matchedRuleName}
                    </span>
                  )}
                  {review.error && (
                    <Alert as="p" variant="field" className="font-semibold">
                      {review.error}
                    </Alert>
                  )}
                  {review.body_text && (
                    <CollapsibleContent
                      className="mt-1.5 max-h-80 overflow-y-auto whitespace-pre-wrap rounded-2xl p-3 text-caption leading-relaxed [overflow-wrap:anywhere]"
                      style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                    >
                      {review.subject && (
                        <div className="mb-2 font-semibold" style={{ color: 'var(--text-primary)' }}>
                          {review.subject}
                        </div>
                      )}
                      <EmailText text={review.body_text} />
                    </CollapsibleContent>
                  )}
                </Collapsible>
              )}

              <div className="flex items-stretch gap-2">
                {!reviewTransfer && (
                  <div className="relative flex min-w-0 flex-1">
                    <Button
                      type="button"
                      onClick={() => setStep('payee')}
                      className="press flex min-w-0 flex-1 flex-col items-start gap-0.5 rounded-3xl p-4 text-left"
                      style={{ backgroundColor: 'var(--bg-surface)' }}
                    >
                      <span className="text-label" style={{ color: 'var(--text-muted)' }}>
                        {isTransfer ? (transferIncoming ? 'Transfer from' : 'Transfer to') : kind === 'income' ? 'From' : 'Paid to'}
                      </span>
                      <span className="w-full truncate text-heading">
                        {isTransfer ? (toAccountId ? accountName(toAccountId) : 'Pick account') : payeeName || 'Add payee'}
                      </span>
                      {!isTransfer && review?.parsed?.payeeFromRule && rawPayee && payeeName === review.parsed.payee && (
                        <span className="w-full truncate text-caption" style={{ color: 'var(--text-muted)' }}>
                          Renamed by your Actual rule from “{rawPayee}”
                        </span>
                      )}
                      {showLinkPayee && rawPayee && rawPayee !== payeeName && (
                        <span className="w-full truncate text-caption" style={{ color: 'var(--text-muted)' }}>
                          Email says “{rawPayee}”
                        </span>
                      )}
                    </Button>
                  </div>
                )}
                <Button
                  type="button"
                  onClick={() => setStep('amount')}
                  className={`press flex flex-col justify-center gap-0.5 rounded-3xl px-4 ${reviewTransfer ? 'flex-1 items-start py-4 text-left' : 'shrink-0 items-end text-right'}`}
                  style={{ backgroundColor: 'var(--bg-surface)' }}
                  aria-label={`Amount ${amountSummary}, tap to edit`}
                >
                  <span className="text-label" style={{ color: 'var(--text-muted)' }}>
                    {kind === 'income' ? 'Income' : isTransfer ? 'Amount' : 'Expense'}
                  </span>
                  <span
                    className="text-heading tabular-nums"
                    style={{ color: kind === 'income' ? 'var(--positive)' : 'var(--text-primary)' }}
                  >
                    {n > 0 ? amountSummary : 'Add amount'}
                  </span>
                </Button>
              </div>
              {showLinkPayee && (
                <Button
                  type="button"
                  ref={linkPayeeOpenerRef}
                  onClick={() => setLinkOpen(true)}
                  className="-mt-2 flex min-h-11 max-w-full min-w-0 items-center gap-1.5 self-start px-1 text-left text-label"
                  style={{ color: 'var(--accent-text)' }}
                >
                  <Link2 className="h-4 w-4 shrink-0" />
                  <span className="min-w-0 truncate">Always rename “{rawPayee}”…</span>
                </Button>
              )}
              {review && n <= 0 && (
                <p className="-mt-2 px-1 text-caption" style={{ color: 'var(--warning)' }}>
                  No amount found in this email. If it isn’t a transaction, Dismiss it.
                </p>
              )}

              {!isTransfer && (
                <section className="flex flex-col gap-2">
                  {splitMode ? (
                    <SplitEditor
                      items={splitItems}
                      onChange={(next) => {
                        setSplitItems(next);
                        setError(null);
                      }}
                      totalCents={totalCents}
                      direction={splitDirection}
                      categories={categories}
                      showCategory={!selectedAccount?.offbudget}
                      baseCurrency={baseCurrency}
                      parentPayeeName={payeeName}
                      disabled={busy}
                      onRemoveSplit={() => {
                        const firstCat = splitItems.find((item) => item.category)?.category ?? '';
                        if (firstCat && !categoryId) setCategoryId(firstCat);
                        setSplitMode(false);
                        setSplitItems([]);
                        setError(null);
                      }}
                      onMatchTotalToSum={(sumMag) => setAmt((sumMag / 100).toFixed(2))}
                    />
                  ) : (
                    <>
                      <div className="flex items-baseline justify-between gap-2">
                        <div className="flex items-baseline gap-2">
                          <h2 className={sectionLabel} style={{ color: 'var(--text-muted)' }}>
                            Category
                          </h2>
                          {suggested && categoryId && (
                            <span className="text-caption font-semibold" style={{ color: 'var(--accent-text)' }}>
                              {review && categoryId === (review.parsed?.categoryId || '') ? review.parsed?.categoryFromPayee ? 'Linked to payee' : 'From email' : 'Suggested from payee'}
                            </span>
                          )}
                        </div>
                        <Button
                          type="button"
                          onClick={() => {
                            setSplitItems(createInitialSplitDrafts({ category: selectedAccount?.offbudget ? '' : categoryId }));
                            setSplitMode(true);
                            setError(null);
                          }}
                          className="inline-flex min-h-8 items-center gap-1 rounded-lg px-2 text-caption font-medium transition-colors [@media(hover:hover)]:hover:bg-[var(--bg-hover)]"
                          style={{ color: 'var(--accent-text)' }}
                        >
                          <Split className="h-3.5 w-3.5" />
                          Split
                        </Button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {quickCats.map((id) => {
                          const on = id === categoryId;
                          return (
                            <Toggle
                              key={id}
                              pressed={on}
                              onPressedChange={(pressed) => {
                                setCategoryId(pressed ? id : '');
                                setSuggested(false);
                              }}
                              className="press h-10 rounded-xl border px-3 text-label"
                              style={chip(on)}
                            >
                              {catMap.get(id)?.name}
                            </Toggle>
                          );
                        })}
                        <Button
                          type="button"
                          onClick={() => setStep('category')}
                          className="press flex h-10 items-center gap-1 rounded-xl border px-3 text-label"
                          style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent-text)' }}
                        >
                          All categories
                          <ChevronRight className="h-4 w-4" />
                        </Button>
                      </div>
                      {categoryLinkKey && (categoryAlreadyLinked ? (
                        <div className="flex min-h-11 items-start gap-2.5 py-2 text-body" style={{ color: 'var(--text-secondary)' }}>
                          <Check aria-hidden="true" className="mt-0.5 h-[18px] w-[18px] shrink-0" style={{ color: 'var(--accent-text)' }} />
                          <span className="min-w-0" style={{ overflowWrap: 'anywhere' }}>
                            <span><span className="font-semibold" style={{ color: 'var(--text-primary)' }}>{catName}</span> is the default for <span className="font-semibold" style={{ color: 'var(--accent-text)' }}>“{payeeName.trim()}”</span></span>
                            <span className="mt-0.5 block text-caption" style={{ color: 'var(--text-muted)' }}>For future transactions.</span>
                          </span>
                        </div>
                      ) : (
                        <Label className="flex min-h-11 cursor-pointer items-start gap-2 py-2 text-body" style={{ color: 'var(--text-secondary)' }}>
                          <Checkbox
                            className="-ml-2.5 -mt-2"
                            disabled={busy}
                            checked={rememberCategory}
                            aria-labelledby={`${categoryLinkId}-label`}
                            aria-describedby={`${categoryLinkId}-help`}
                            onCheckedChange={(checked) => setRememberCategoryFor(checked ? categoryLinkKey : null)}
                          />
                          <span className="min-w-0" style={{ overflowWrap: 'anywhere' }}>
                            <span id={`${categoryLinkId}-label`}>Save <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>{catName}</span> as the default for <span className="font-semibold" style={{ color: 'var(--accent-text)' }}>“{payeeName.trim()}”</span></span>
                            <span id={`${categoryLinkId}-help`} className="mt-0.5 block text-caption" style={{ color: 'var(--text-muted)' }}>{linkedCategory ? `Replaces ${linkedCategory.name} for future transactions.` : 'For future transactions.'}</span>
                          </span>
                        </Label>
                      ))}
                    </>
                  )}
                </section>
              )}

              <section className="flex flex-col gap-2">
                <div className="flex flex-col rounded-3xl px-4" style={{ backgroundColor: 'var(--bg-surface)' }}>
                  <div className="flex min-h-[54px] items-center justify-between gap-3 py-2">
                    <div className="flex min-w-0 flex-col">
                      <span className="shrink-0 text-body" style={{ color: 'var(--text-muted)' }}>
                        {accountLabel}
                      </span>
                      {isTransfer && !transferIncoming && renderTransferRemaining()}
                    </div>
                    <Select
                      variant="inline"
                      aria-label={accountLabel}
                      value={accountId || null}
                      onValueChange={(id) => {
                        selectAccount(id);
                        setError(null);
                      }}
                      options={accountOptions}
                      placeholder="Choose account"
                    />
                  </div>
                  {reviewTransfer && (
                    <div className="flex min-h-[54px] items-center justify-between gap-3 border-t py-2" style={{ borderColor: 'var(--border-subtle)' }}>
                      <div className="flex min-w-0 flex-col">
                        <span className="shrink-0 text-body" style={{ color: 'var(--text-muted)' }}>
                          {transferIncoming ? 'From account' : 'To account'}
                        </span>
                        {transferIncoming && renderTransferRemaining()}
                      </div>
                      <Select
                        variant="inline"
                        aria-label={transferIncoming ? 'Transfer from account' : 'Transfer to account'}
                        value={toAccountId || null}
                        onValueChange={(id) => {
                          setToAccountId(id);
                          setError(null);
                        }}
                        options={transferOptions}
                        placeholder="Choose account"
                        disabled={transferOptions.length === 0}
                      />
                    </div>
                  )}
                  {review && rememberLabel && accountId && (
                    <Label className="flex min-h-11 cursor-pointer items-center gap-2 border-t py-2 text-caption" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                      <Checkbox
                        className="-ml-2.5"
                        disabled={busy}
                        checked={remember}
                        onCheckedChange={(checked) => setRemember(Boolean(checked))}
                      />
                      <span>
                        Remember: <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>{rememberLabel}</span> → {accountName(accountId)}
                      </span>
                    </Label>
                  )}
                  <div className="flex min-h-[54px] flex-wrap items-center justify-between gap-2 border-t py-2" style={{ borderColor: 'var(--border-subtle)' }}>
                    <span className="text-body" style={{ color: 'var(--text-muted)' }}>
                      Date
                    </span>
                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      {[today, shiftDays(today, -1)].map((d) => {
                        const on = d === date;
                        return (
                          <Toggle
                            key={d}
                            pressed={on}
                            onPressedChange={() => setDate(d)}
                            className="press inline-flex h-9 items-center justify-center rounded-xl border px-3 text-label"
                            style={chip(on)}
                          >
                            {friendlyDate(d)}
                          </Toggle>
                        );
                      })}
                      <DatePicker
                        variant="chip"
                        value={date}
                        max={today}
                        onValueChange={setDate}
                        chipActive={date !== today && date !== shiftDays(today, -1)}
                        chipLabel={date !== today && date !== shiftDays(today, -1) ? friendlyDate(date) : 'Other'}
                        aria-label="Pick a date"
                        align="end"
                      />
                    </div>
                  </div>
                  <div className="flex min-h-[54px] items-center justify-between gap-3 border-t py-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
                    <Label htmlFor={notesInputId} className="shrink-0 cursor-pointer text-body" style={{ color: 'var(--text-muted)' }}>
                      Notes
                    </Label>
                    <Input
                      id={notesInputId}
                      variant="unstyled"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder={reviewFallbackNote || 'Optional'}
                      maxLength={500}
                      className="min-w-0 flex-1 rounded-xl bg-transparent px-2.5 py-2 text-right text-body outline-none transition-[background-color,box-shadow] duration-150 focus:bg-[var(--bg-subtle)] focus:shadow-[inset_0_0_0_1.5px_var(--accent-border)]"
                    />
                  </div>
                  {!review && (
                    <Switch
                      checked={cleared}
                      onCheckedChange={setCleared}
                      className="flex min-h-[54px] items-center justify-between border-t text-body"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <span style={{ color: 'var(--text-muted)' }}>Cleared</span>
                      <SwitchThumb />
                    </Switch>
                  )}
                </div>
                {isTransfer && (
                  <p className="px-1 text-caption" style={{ color: 'var(--text-muted)' }}>
                    Actual creates the matching entry in {toAccountId ? accountName(toAccountId) : 'the other account'}.
                  </p>
                )}
              </section>
            </div>
            <div className="flex flex-col gap-2 border-t px-4 pt-3 safe-pb" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}>
              {error && (
                <Alert as="p" variant="destructive">
                  {error}
                </Alert>
              )}
              <div className="flex gap-2">
                {review && (
                  <Button type="button" onClick={() => void dismiss()} disabled={busy} variant="secondary" className="h-12 flex-1 rounded-2xl text-body disabled:opacity-50">
                    Dismiss
                  </Button>
                )}
                <Button type="button" onClick={() => void save()} disabled={busy} variant="default" className="h-12 flex-[2] rounded-2xl text-body disabled:opacity-50">
                  {busy ? 'Saving…' : review ? 'Import to Actual' : 'Add to Actual'}
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* ---------- CATEGORY PICKER ---------- */}
        {visibleStep === 'category' && (
          <div className={`flex min-h-0 flex-1 flex-col ${stepIn}`}>
            {header('Category', () => setStep('details'))}
            <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 pb-5 safe-pb">
              <Label
                className="focus-ring-within flex h-12 items-center gap-2 rounded-2xl border px-3.5"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
              >
                <Search className="h-4 w-4 shrink-0" />
                <Input
                  variant="unstyled"
                  autoFocus={finePointer}
                  aria-label="Search categories"
                  value={catQuery}
                  onChange={(e) => setCatQuery(e.target.value)}
                  placeholder="Search categories"
                  className="h-full flex-1 bg-transparent text-body outline-none"
                  style={{ color: 'var(--text-primary)' }}
                />
              </Label>
              <div className="no-scrollbar flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
                <Button
                  type="button"
                  onClick={() => {
                    setCategoryId('');
                    setSuggested(false);
                    setStep('details');
                  }}
                  className="press flex items-center justify-between rounded-2xl border px-4 py-3 text-left text-body"
                  style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                >
                  Uncategorized
                  {!categoryId && <Check className="h-4 w-4" style={{ color: 'var(--accent-text)' }} />}
                </Button>
                {groupedCategories.map((g) => (
                  <section key={g.id} className="flex flex-col gap-1.5">
                    <h2 className={sectionLabel} style={{ color: 'var(--text-muted)' }}>
                      {g.name}
                    </h2>
                    <div className="flex flex-col overflow-hidden rounded-2xl border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
                      {g.cats.map((c, i) => (
                        <Button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setCategoryId(c.id);
                            setSuggested(false);
                            setStep('details');
                          }}
                          className="flex min-h-[50px] items-center gap-3 px-3 text-left text-body transition [@media(hover:hover)]:hover:opacity-90"
                          style={{ borderTop: i === 0 ? 'none' : '1px solid var(--border-subtle)' }}
                        >
                          <Tile colorKey={c.name} label={c.name} size={30} />
                          <span className="flex-1 truncate">{c.name}</span>
                          {c.id === categoryId && <Check className="h-4 w-4" style={{ color: 'var(--accent-text)' }} />}
                        </Button>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ---------- DONE ---------- */}
        {visibleStep === 'done' && done && (
          <div className={`flex flex-1 flex-col items-center justify-center gap-5 px-8 text-center safe-pb ${stepIn}`}>
            <span className="done-badge flex h-20 w-20 items-center justify-center rounded-full" style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}>
              <Check className="h-10 w-10" strokeWidth={2.6} />
            </span>
            <h1 className="done-item text-title" style={{ '--delay': '160ms' } as React.CSSProperties}>
              {done.title}
            </h1>
            <div className="done-item flex flex-col gap-1" style={{ '--delay': '230ms' } as React.CSSProperties}>
              <span
                className="text-display tabular-nums"
                style={{ color: kind === 'income' ? 'var(--positive)' : 'var(--text-primary)' }}
              >
                {amountSummary}
              </span>
              <span className="text-body font-bold">{done.line1}</span>
              <span className="text-body" style={{ color: 'var(--text-muted)' }}>
                {done.line2}
              </span>
              {done.categoryLinkSaved && <span className="mt-1 text-label" style={{ color: 'var(--accent-text)' }}>Category link saved</span>}
            </div>
            <div className="done-item mt-3 flex w-full gap-2" style={{ '--delay': '300ms' } as React.CSSProperties}>
              {!review && (
                <Button type="button" onClick={addAnother} variant="secondary" className="h-12 flex-1 rounded-2xl text-body">
                  Add another
                </Button>
              )}
              <Dialog.Close
                render={
                  <Button type="button" variant="default" className="h-12 flex-1 rounded-2xl text-body">
                    Done
                  </Button>
                }
              />
            </div>
          </div>
        )}
        </div>
      </Dialog.Popup>
      </Dialog.Viewport>
      {review && !hideEntry && rawPayee && (
        <LinkPayeeSheet
          open={linkOpen}
          onClose={() => setLinkOpen(false)}
          raw={rawPayee}
          payees={payees}
          baseCurrency={baseCurrency}
          onLinked={({ targetName, updatedCount }) => {
            if (targetName) setPayeeName(targetName);
            onChanged(updatedCount ? `Rule saved · ${updatedCount} previous ${updatedCount === 1 ? 'transaction' : 'transactions'} renamed to “${targetName}”` : `Future “${rawPayee}” will be saved as “${targetName}”`);
          }}
        />
      )}
    </Dialog.Portal>
  );

  return (
    // Outside presses don't dismiss: on desktop the backdrop is visible but a stray click shouldn't lose the entry.
    <Dialog.Root
      open={open}
      disablePointerDismissal
      onOpenChange={(next, details) => {
        if (next) return;
        if (busy) { details.cancel(); return; }
        if (dirty) {
          details.cancel();
          setConfirmDiscard(true);
        } else setOpen(false);
      }}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) onClose();
      }}
    >
      {panel}
      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title="Discard changes?"
        description="Your changes haven’t been saved."
        cancelLabel="Keep editing"
        confirmLabel="Discard"
        onConfirm={() => {
          setConfirmDiscard(false);
          setOpen(false);
        }}
      />
    </Dialog.Root>
  );
}
