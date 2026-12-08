import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { CalendarClock, ChevronDown, Plus, RefreshCw, RotateCcw, X } from 'lucide-react';
import type { ActualAccount, EnrichedRsuGrant, RsuTrancheStatus } from '@shared/types';
import {
  VESTING_PATTERNS,
  addMonthsIso,
  allocateUnits,
  firstVestOptionsFor,
  frequencyStepMonths,
  generateVestingSchedule,
  shiftVestDate,
  type VestingFrequency,
  type VestingPattern,
} from '@shared/rsu';
import { apiFetch } from '../lib/api';
import { Sheet } from './Sheet';
import { Button } from '@client/components/ui/button';
import { DatePicker } from '@client/components/ui/date-picker';
import { Input } from '@client/components/ui/input';
import { Label } from '@client/components/ui/label';
import { Select } from '@client/components/ui/select';
import { Switch, SwitchThumb } from '@client/components/ui/switch';
import { Alert } from '@client/components/ui/alert';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@client/components/ui/collapsible';
import { Segmented } from '@client/components/ui/segmented';
import { DeleteButton, Field, SubmitButton, SymbolTile } from './portfolio/parts';
import { SymbolSearch, type SearchHit } from './portfolio/SymbolSearch';
import { TYPE_META, accountOptions, currencyOptions, formatShortDate, seriesVar, todayLocalIso, visibleUnits } from './portfolio/format';

interface DraftTranche {
  key: string;
  id?: string;
  vest_date: string;
  units: string;
  status: RsuTrancheStatus;
  vested_price: number | null;
  withheld_units: number;
  notes: string | null;
  grantYear?: number;
}

interface RsuGrantSheetProps {
  open: boolean;
  onClose: () => void;
  editing: EnrichedRsuGrant | null;
  accounts: ActualAccount[];
  onSaved: (msg: string) => void;
  onError: (msg: string) => void;
}

type InvalidField = 'symbol' | 'providerId' | 'totalUnits' | 'grantPrice' | 'taxWithholdPct' | 'firstVestDate' | 'customPcts' | 'tranches';

const RSU_TILE = TYPE_META.rsu.tile;

const FREQUENCY_OPTIONS: Array<{ value: VestingFrequency; label: string }> = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'semiannual', label: '6 mo' },
  { value: 'annual', label: 'Annual' },
];

const DEFAULT_CUSTOM_PCTS = ['25', '25', '25', '25'];

function formatMonthYear(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return isoDate;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function defaultFirstVestDate(grantDate: string, firstVestMonths: number): string {
  return addMonthsIso(grantDate, firstVestMonths);
}

function resizeYearPcts(prev: string[], years: number): string[] {
  if (years === prev.length) return prev;
  if (years < prev.length) return prev.slice(0, years);
  const even = String(Math.round((100 / years) * 10) / 10);
  return [...prev, ...Array(years - prev.length).fill(even)];
}

export function RsuGrantSheet({ open, onClose, editing, accounts, onSaved }: RsuGrantSheetProps) {
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);

  // Core identity & grant basics
  const [symbol, setSymbol] = useState('');
  const [name, setName] = useState('');
  const [providerId, setProviderId] = useState('');
  const [pickerOpen, setPickerOpen] = useState(true);
  const [manualCompany, setManualCompany] = useState(false);

  const [totalUnits, setTotalUnits] = useState('');
  const [grantPrice, setGrantPrice] = useState('');
  const [currency, setCurrency] = useState('USD');

  // Schedule builder state
  const [pattern, setPattern] = useState<VestingPattern>('equal');
  const [frequency, setFrequency] = useState<VestingFrequency>('quarterly');
  const [firstVestDate, setFirstVestDate] = useState(() => addMonthsIso(todayLocalIso(), 12));
  const [firstVestMonths, setFirstVestMonths] = useState<number>(12);
  const [customYears, setCustomYears] = useState('4');
  const [customPcts, setCustomPcts] = useState<string[]>(DEFAULT_CUSTOM_PCTS);
  const [roundWhole, setRoundWhole] = useState(true);
  const [manualOverride, setManualOverride] = useState(false);
  const [userEditedFirstDate, setUserEditedFirstDate] = useState(false);

  // More options (progressively disclosed)
  const [grantName, setGrantName] = useState('');
  const [grantDate, setGrantDate] = useState(todayLocalIso());
  const [taxWithholdPct, setTaxWithholdPct] = useState('0');
  const [includeInTotal, setIncludeInTotal] = useState(true);
  const [actualAccountId, setActualAccountId] = useState('');
  const [notes, setNotes] = useState('');

  // Disclosure toggles
  const [vestsEditorOpen, setVestsEditorOpen] = useState(false);
  const [openEditYears, setOpenEditYears] = useState<Record<string, boolean>>({});
  const [moreOpen, setMoreOpen] = useState(false);
  const [rebuildOpen, setRebuildOpen] = useState(false);
  const [shiftOpen, setShiftOpen] = useState(false);
  const [shiftFromDate, setShiftFromDate] = useState('');
  const [shiftToDate, setShiftToDate] = useState('');

  // Tranches & submission state
  const [tranches, setTranches] = useState<DraftTranche[]>([]);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<InvalidField, string>>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [initialDraft, setInitialDraft] = useState('');

  const draft = JSON.stringify([
    symbol, name, providerId, grantName, grantDate, grantPrice, currency,
    taxWithholdPct, includeInTotal, actualAccountId, notes, totalUnits,
    tranches.map(({ key: _key, grantYear: _gy, ...t }) => t),
  ]);

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setSaveError(null);
    setVestsEditorOpen(false);
    setOpenEditYears({});
    setMoreOpen(false);
    setRebuildOpen(false);
    setShiftOpen(false);
    setShiftFromDate('');
    setShiftToDate('');

    if (editing) {
      const draftTranches: DraftTranche[] = editing.tranches.map((t, i) => ({
        key: t.id || `tr-${i}`,
        id: t.id,
        vest_date: t.vest_date,
        units: String(t.units),
        status: t.status,
        vested_price: t.vested_price,
        withheld_units: t.withheld_units,
        notes: t.notes,
      }));
      setSymbol(editing.symbol);
      setName(editing.name);
      setProviderId(editing.provider_id);
      setPickerOpen(false);
      setManualCompany(false);
      setGrantName(editing.grant_name);
      setGrantDate(editing.grant_date);
      setGrantPrice(editing.grant_price > 0 ? String(editing.grant_price) : '');
      setCurrency(editing.currency);
      setTaxWithholdPct(String(editing.tax_withhold_pct));
      setIncludeInTotal(editing.include_in_total);
      setActualAccountId(editing.actual_account_id || '');
      setNotes(editing.notes || '');
      setTotalUnits(String(editing.totalUnits));
      setPattern('equal');
      setFrequency('quarterly');
      setFirstVestDate(editing.tranches[0]?.vest_date || addMonthsIso(editing.grant_date, 12));
      setFirstVestMonths(12);
      setCustomYears('4');
      setCustomPcts(DEFAULT_CUSTOM_PCTS);
      setRoundWhole(true);
      setManualOverride(true);
      setUserEditedFirstDate(true);
      setTranches(draftTranches);
      setInitialDraft(JSON.stringify([
        editing.symbol, editing.name, editing.provider_id, editing.grant_name, editing.grant_date,
        editing.grant_price > 0 ? String(editing.grant_price) : '', editing.currency,
        String(editing.tax_withhold_pct), editing.include_in_total, editing.actual_account_id || '',
        editing.notes || '', String(editing.totalUnits),
        draftTranches.map(({ key: _key, grantYear: _gy, ...t }) => t),
      ]));
    } else {
      const today = todayLocalIso();
      const initFirstDate = defaultFirstVestDate(today, 12);
      setSymbol('');
      setName('');
      setProviderId('');
      setPickerOpen(true);
      setManualCompany(false);
      setGrantName('');
      setGrantDate(today);
      setGrantPrice('');
      setCurrency('USD');
      setTaxWithholdPct('0');
      setIncludeInTotal(true);
      setActualAccountId('');
      setNotes('');
      setTotalUnits('');
      setPattern('equal');
      setFrequency('quarterly');
      setFirstVestDate(initFirstDate);
      setFirstVestMonths(12);
      setCustomYears('4');
      setCustomPcts(DEFAULT_CUSTOM_PCTS);
      setRoundWhole(true);
      setManualOverride(false);
      setUserEditedFirstDate(false);
      setTranches([]);
      setInitialDraft(JSON.stringify([
        '', '', '', '', today, '', 'USD', '0', true, '', '', '', [],
      ]));
    }
  }, [open, editing]);

  const parsedCustomPcts = useMemo(() => customPcts.map((p) => Number(p) || 0), [customPcts]);
  const customPctSum = useMemo(() => Math.round(parsedCustomPcts.reduce((a, b) => a + b, 0) * 100) / 100, [parsedCustomPcts]);

  // Auto-generate schedule for new grants until the user manually edits individual vest rows
  useEffect(() => {
    if (!open || editing || manualOverride) return;
    const unitsNum = Number(totalUnits);
    if (!Number.isFinite(unitsNum) || unitsNum <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(firstVestDate)) {
      setTranches([]);
      return;
    }
    if (pattern === 'custom' && Math.abs(customPctSum - 100) > 0.01) {
      return;
    }
    const generated = generateVestingSchedule({
      pattern,
      frequency,
      totalUnits: unitsNum,
      startDate: grantDate,
      firstVestDate,
      firstVestMonths,
      years: Number(customYears) || 4,
      yearlyPcts: pattern === 'custom' ? parsedCustomPcts : undefined,
      roundWholeShares: roundWhole,
    });
    setTranches(
      generated.map((t, i) => ({
        key: `gen-${i}-${t.vest_date}`,
        vest_date: t.vest_date,
        units: String(t.units),
        status: t.status,
        vested_price: null,
        withheld_units: 0,
        notes: null,
        grantYear: t.grantYear,
      })),
    );
  }, [
    open, editing, manualOverride, pattern, frequency, totalUnits,
    grantDate, firstVestDate, firstVestMonths, customYears, parsedCustomPcts, customPctSum, roundWhole,
  ]);

  function clearError(field: InvalidField) {
    setErrors((prev) => ({ ...prev, [field]: undefined }));
    setSaveError(null);
  }

  function focusField(field: string) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const el = formRef.current?.elements.namedItem(field) as HTMLElement | null;
      if (!el) return;
      el.focus({ preventScroll: true });
      const body = el.closest('.sheet-body');
      if (!body) return;
      const bounds = body.getBoundingClientRect();
      const rect = el.getBoundingClientRect();
      if (rect.bottom > bounds.bottom - 12) body.scrollTop += rect.bottom - bounds.bottom + 12;
      else if (rect.top < bounds.top + 12) body.scrollTop += rect.top - bounds.top - 12;
    }));
  }

  function pickSearchHit(hit: SearchHit) {
    setSymbol(hit.symbol);
    setName(hit.name);
    setProviderId(hit.provider_id);
    setCurrency(hit.currency);
    setPickerOpen(false);
    setManualCompany(false);
    clearError('symbol');
    clearError('providerId');
    focusField('totalUnits');
  }

  function handlePatternChange(next: VestingPattern) {
    setPattern(next);
    const info = VESTING_PATTERNS.find((p) => p.id === next);
    if (info) {
      setFrequency(info.defaultFrequency);
      setFirstVestMonths(info.defaultFirstVestMonths);
      if (!userEditedFirstDate && !editing) {
        setFirstVestDate(defaultFirstVestDate(grantDate, info.defaultFirstVestMonths));
      }
    }
    if (!editing) setManualOverride(false);
    clearError('customPcts');
  }

  function handleFrequencyChange(next: VestingFrequency) {
    setFrequency(next);
    const validOptions = firstVestOptionsFor(next);
    const nextFirst = validOptions.some((o) => o.value === firstVestMonths)
      ? firstVestMonths
      : validOptions[0].value;
    setFirstVestMonths(nextFirst);
    if (!userEditedFirstDate && !editing) {
      setFirstVestDate(defaultFirstVestDate(grantDate, nextFirst));
    }
    if (!editing) setManualOverride(false);
  }

  function handleFirstVestMonthsChange(next: number) {
    setFirstVestMonths(next);
    if (!userEditedFirstDate && !editing) {
      setFirstVestDate(defaultFirstVestDate(grantDate, next));
    }
    if (!editing) setManualOverride(false);
  }

  function regenerateNow() {
    const unitsNum = Number(totalUnits);
    if (!Number.isFinite(unitsNum) || unitsNum <= 0) {
      setErrors((prev) => ({ ...prev, totalUnits: 'Enter total shares above 0 first.' }));
      focusField('totalUnits');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(firstVestDate)) {
      setErrors((prev) => ({ ...prev, firstVestDate: 'Enter a valid first vest date.' }));
      focusField('firstVestDate');
      return;
    }
    if (pattern === 'custom' && Math.abs(customPctSum - 100) > 0.01) {
      setErrors((prev) => ({ ...prev, customPcts: `Yearly percentages add up to ${customPctSum}%. They must equal 100%.` }));
      return;
    }
    const generated = generateVestingSchedule({
      pattern,
      frequency,
      totalUnits: unitsNum,
      startDate: grantDate,
      firstVestDate,
      firstVestMonths,
      years: Number(customYears) || 4,
      yearlyPcts: pattern === 'custom' ? parsedCustomPcts : undefined,
      roundWholeShares: roundWhole,
    });

    const today = todayLocalIso();
    const recorded = tranches.filter(
      (t) => t.vest_date <= today || t.status !== 'scheduled' || t.vested_price !== null || t.withheld_units > 0 || Boolean(t.notes),
    );
    const recordedDates = new Set(recorded.map((t) => t.vest_date));
    const recordedUnits = recorded.reduce((sum, t) => sum + (Number(t.units) || 0), 0);
    const remainingUnits = Math.round((unitsNum - recordedUnits) * 10_000) / 10_000;
    const upcoming = generated.filter((t) => !recordedDates.has(t.vest_date) && t.vest_date > today);

    if (remainingUnits < 0 || (remainingUnits > 0 && upcoming.length === 0)) {
      setSaveError('The new schedule cannot fit the already-recorded vests. Adjust total shares or the first vest date.');
      return;
    }

    const allocated = remainingUnits > 0
      ? allocateUnits(remainingUnits, upcoming.map((u) => u.units), roundWhole)
      : [];

    const replacement: DraftTranche[] = upcoming
      .map((t, i) => ({
        key: `gen-${Date.now()}-${i}`,
        vest_date: t.vest_date,
        units: String(allocated[i] ?? 0),
        status: t.status,
        vested_price: null,
        withheld_units: 0,
        notes: null,
        grantYear: t.grantYear,
      }))
      .filter((t) => Number(t.units) > 0);

    setManualOverride(true);
    setTranches([...recorded, ...replacement].sort((a, b) => a.vest_date.localeCompare(b.vest_date)));
    setRebuildOpen(false);
    setSaveError(null);
  }

  function addManualTranche() {
    setManualOverride(true);
    const step = frequencyStepMonths(frequency);
    const lastDate = tranches.length > 0
      ? addMonthsIso(tranches[tranches.length - 1].vest_date, step)
      : firstVestDate || todayLocalIso();
    const yr = lastDate.slice(0, 4);
    setOpenEditYears((prev) => ({ ...prev, [yr]: true }));
    setTranches((prev) => [
      ...prev,
      {
        key: `man-${Date.now()}-${Math.random()}`,
        vest_date: lastDate,
        units: '',
        status: 'scheduled',
        vested_price: null,
        withheld_units: 0,
        notes: null,
      },
    ]);
  }

  function updateTranche(key: string, patch: Partial<DraftTranche>) {
    setManualOverride(true);
    clearError('tranches');
    setTranches((prev) => prev.map((t) => (t.key === key ? { ...t, ...patch } : t)));
  }

  function removeTranche(key: string) {
    setManualOverride(true);
    clearError('tranches');
    setTranches((prev) => prev.filter((t) => t.key !== key));
  }

  function openBulkShift() {
    if (shiftOpen) {
      setShiftOpen(false);
      return;
    }
    const sorted = [...tranches]
      .filter((t) => /^\d{4}-\d{2}-\d{2}$/.test(t.vest_date))
      .sort((a, b) => a.vest_date.localeCompare(b.vest_date));
    const nowIso = todayLocalIso();
    const defaultFrom = sorted.find((t) => t.vest_date > nowIso)?.vest_date ?? sorted[0]?.vest_date ?? nowIso;
    setShiftFromDate(defaultFrom);
    setShiftToDate(defaultFrom);
    setShiftOpen(true);
  }

  function applyBulkShift() {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(shiftFromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(shiftToDate)) return;
    if (shiftFromDate === shiftToDate) return;
    setManualOverride(true);
    clearError('tranches');
    setTranches((prev) =>
      prev
        .map((t) => ({
          ...t,
          vest_date: shiftVestDate(t.vest_date, shiftFromDate, shiftToDate),
        }))
        .sort((a, b) => a.vest_date.localeCompare(b.vest_date)),
    );
    setOpenEditYears((prev) => ({ ...prev, [shiftToDate.slice(0, 4)]: true }));
    setShiftOpen(false);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;

    const nextErrors: Partial<Record<InvalidField, string>> = {};
    if (!symbol.trim()) nextErrors.symbol = 'Choose a company or enter a stock symbol.';
    if (!providerId.trim() && !symbol.trim()) nextErrors.providerId = 'Enter a Yahoo ticker for live quotes.';

    const unitsNum = Number(totalUnits);
    if (!editing && (!Number.isFinite(unitsNum) || unitsNum <= 0)) {
      nextErrors.totalUnits = 'Enter total granted shares above 0.';
    }

    const grantPriceNum = grantPrice.trim() === '' ? 0 : Number(grantPrice);
    if (grantPrice.trim() !== '' && (!Number.isFinite(grantPriceNum) || grantPriceNum < 0)) {
      nextErrors.grantPrice = 'Enter a valid grant price (0 or higher).';
    }

    const taxNum = Number(taxWithholdPct || 0);
    if (!Number.isFinite(taxNum) || taxNum < 0 || taxNum >= 100) {
      nextErrors.taxWithholdPct = 'Tax withholding must be between 0% and 99%.';
    }

    if (!editing && !manualOverride && pattern === 'custom' && Math.abs(customPctSum - 100) > 0.01) {
      nextErrors.customPcts = `Yearly percentages add up to ${customPctSum}%. Adjust them to total 100%.`;
    }

    const parsedTranches = tranches.map((t) => ({
      id: t.id,
      vest_date: t.vest_date.trim(),
      units: Number(t.units),
      status: t.status,
      vested_price: t.vested_price,
      withheld_units: t.withheld_units || 0,
      notes: t.notes,
    }));

    if (parsedTranches.length === 0) {
      nextErrors.tranches = 'Add at least one vesting date before saving.';
    } else {
      const badIdx = parsedTranches.findIndex(
        (t) => !/^\d{4}-\d{2}-\d{2}$/.test(t.vest_date) || !Number.isFinite(t.units) || t.units <= 0,
      );
      if (badIdx !== -1) {
        const bad = parsedTranches[badIdx];
        const badYear = bad.vest_date.slice(0, 4);
        nextErrors.tranches = !/^\d{4}-\d{2}-\d{2}$/.test(bad.vest_date)
          ? `Vest #${badIdx + 1} needs a valid date.`
          : `Vest #${badIdx + 1} (${formatShortDate(bad.vest_date)}) needs shares above 0.`;
        setVestsEditorOpen(true);
        if (/^\d{4}$/.test(badYear)) setOpenEditYears((prev) => ({ ...prev, [badYear]: true }));
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      if (nextErrors.symbol) {
        if (!pickerOpen && !manualCompany) setMoreOpen(true);
        focusField('symbol');
      } else if (nextErrors.totalUnits) {
        focusField('totalUnits');
      } else if (nextErrors.grantPrice) {
        focusField('grantPrice');
      } else if (nextErrors.taxWithholdPct) {
        setMoreOpen(true);
        focusField('taxWithholdPct');
      }
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      const payload = {
        symbol: symbol.trim().toUpperCase(),
        name: name.trim() || symbol.trim().toUpperCase(),
        provider_id: (providerId.trim() || symbol.trim()).toUpperCase(),
        grant_name: grantName.trim(),
        grant_date: grantDate,
        grant_price: Number.isFinite(grantPriceNum) && grantPriceNum >= 0 ? grantPriceNum : 0,
        currency: currency.trim().toUpperCase() || 'USD',
        tax_withhold_pct: taxNum,
        include_in_total: includeInTotal,
        actual_account_id: actualAccountId || null,
        notes: notes.trim() || null,
        tranches: parsedTranches,
      };

      if (editing) {
        await apiFetch(`/api/portfolio/rsus/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        onSaved(`Updated ${payload.symbol} RSU grant`);
      } else {
        await apiFetch('/api/portfolio/rsus', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onSaved(`Added ${payload.symbol} RSU grant (${parsedTranches.length} vests)`);
      }
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save RSU grant.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!editing || saving) return;
    const label = editing.grant_name ? `${editing.symbol} (${editing.grant_name})` : editing.symbol;
    setSaving(true);
    setSaveError(null);
    try {
      await apiFetch(`/api/portfolio/rsus/${editing.id}`, { method: 'DELETE' });
      onSaved(`Removed ${label}`);
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not remove grant.');
    } finally {
      setSaving(false);
    }
  }

  const today = todayLocalIso();
  const hasCompany = Boolean(symbol.trim());
  const sumTrancheUnits = useMemo(
    () => Math.round(tranches.reduce((acc, t) => acc + (Number(t.units) || 0), 0) * 10_000) / 10_000,
    [tranches],
  );
  const totalUnitsNum = Number(totalUnits) || 0;
  const hasTotalDrift = manualOverride && totalUnitsNum > 0 && Math.abs(sumTrancheUnits - totalUnitsNum) > 0.001;

  // Live summary bars: grant-year (Yr 1..Yr 4) when generated with grantYear, else calendar year
  const summaryBars = useMemo(() => {
    if (tranches.length === 0) return [];
    const hasGrantYears = tranches.every((t) => typeof t.grantYear === 'number');
    const map = new Map<string, { label: string; units: number }>();
    for (const t of tranches) {
      const u = Number(t.units) || 0;
      const key = hasGrantYears ? `Yr ${t.grantYear}` : t.vest_date.slice(0, 4);
      const cur = map.get(key) ?? { label: key, units: 0 };
      cur.units = Math.round((cur.units + u) * 10_000) / 10_000;
      map.set(key, cur);
    }
    return [...map.values()];
  }, [tranches]);

  // Tranches grouped by calendar year for the collapsed editor
  const tranchesByYear = useMemo(() => {
    const map = new Map<string, Array<{ tranche: DraftTranche; index: number }>>();
    tranches.forEach((tranche, index) => {
      const yr = /^\d{4}/.test(tranche.vest_date) ? tranche.vest_date.slice(0, 4) : 'Other';
      const list = map.get(yr) ?? [];
      list.push({ tranche, index });
      map.set(yr, list);
    });
    return [...map.entries()];
  }, [tranches]);

  const firstYearKey = tranchesByYear[0]?.[0];
  const isYearOpen = (yr: string) => (yr in openEditYears ? openEditYears[yr] : yr === firstYearKey);

  const shiftFromOptions = useMemo(() => {
    const byDate = new Map<string, number>();
    for (const t of tranches) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(t.vest_date)) continue;
      byDate.set(t.vest_date, Math.round(((byDate.get(t.vest_date) ?? 0) + (Number(t.units) || 0)) * 10_000) / 10_000);
    }
    return [...byDate.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([d, u]) => ({ value: d, label: formatShortDate(d), hint: `${visibleUnits(u)} sh` }));
  }, [tranches]);

  const shiftPreview = useMemo(() => {
    if (!shiftOpen || !/^\d{4}-\d{2}-\d{2}$/.test(shiftFromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(shiftToDate)) return null;
    const affected = tranches
      .filter((t) => /^\d{4}-\d{2}-\d{2}$/.test(t.vest_date) && t.vest_date >= shiftFromDate)
      .sort((a, b) => a.vest_date.localeCompare(b.vest_date));
    if (affected.length === 0) return null;
    const mapped = affected.map((t) => ({ from: t.vest_date, to: shiftVestDate(t.vest_date, shiftFromDate, shiftToDate) }));
    return {
      count: mapped.length,
      changed: shiftFromDate !== shiftToDate,
      first: mapped[0],
      second: mapped.length >= 2 ? mapped[1] : null,
      last: mapped.length >= 3 ? mapped[mapped.length - 1] : null,
    };
  }, [shiftOpen, shiftFromDate, shiftToDate, tranches]);

  const firstVestOptions = useMemo(() => firstVestOptionsFor(frequency), [frequency]);
  const patternInfo = VESTING_PATTERNS.find((p) => p.id === pattern);
  const onSurface = 'bg-[var(--bg-surface)]';
  const accentBar = seriesVar(RSU_TILE);
  const maxBarUnits = Math.max(1, ...summaryBars.map((b) => b.units));

  const linkedAccountName = actualAccountId ? accounts.find((a) => a.id === actualAccountId)?.name : null;
  const moreSummary = [
    grantName.trim() || null,
    Number(taxWithholdPct) > 0 ? `${taxWithholdPct}% tax` : '0% tax',
    linkedAccountName || null,
    includeInTotal ? 'In total' : 'Excluded',
  ].filter(Boolean).join(' · ');

  const showBuilder = !editing || rebuildOpen;

  const footer = (
    <div className="flex flex-col gap-2">
      {saveError && (
        <Alert as="p" variant="destructive" role="alert">
          {saveError}
        </Alert>
      )}
      <SubmitButton form={formId} disabled={saving}>
        {saving ? 'Saving…' : editing ? 'Save grant' : 'Add grant'}
      </SubmitButton>
    </div>
  );

  return (
    <Sheet
      financialForm
      open={open}
      dirty={draft !== initialDraft}
      dismissible={!saving}
      layout="tall"
      onClose={onClose}
      title={editing ? `${editing.symbol} grant` : 'Add RSU grant'}
      subtitle="Tracks vested shares and upcoming vests at live prices."
      footer={footer}
    >
      <form id={formId} ref={formRef} noValidate aria-busy={saving} onSubmit={handleSubmit}>
        <fieldset disabled={saving} className="flex min-w-0 flex-col gap-5 disabled:opacity-70">
          {/* 1. Company picker */}
          {!editing && pickerOpen && !manualCompany && (
            <div className="flex flex-col gap-2">
              <SymbolSearch
                type="stock"
                label="Company"
                placeholder="Search ticker or company name…"
                onPick={pickSearchHit}
              />
              {errors.symbol && (
                <p role="alert" className="text-caption" style={{ color: 'var(--negative)' }}>
                  {errors.symbol}
                </p>
              )}
              <div className="flex flex-wrap gap-x-4">
                <Button
                  type="button"
                  className="min-h-11 text-label"
                  style={{ color: 'var(--accent-text)' }}
                  onClick={() => {
                    setPickerOpen(false);
                    setManualCompany(true);
                    focusField('symbol');
                  }}
                >
                  Enter details manually
                </Button>
                {hasCompany && (
                  <Button
                    type="button"
                    className="min-h-11 text-label"
                    style={{ color: 'var(--text-secondary)' }}
                    onClick={() => setPickerOpen(false)}
                  >
                    Keep {symbol}
                  </Button>
                )}
              </div>
            </div>
          )}

          {!editing && manualCompany && (
            <div className="flex flex-col gap-3 rounded-2xl p-4" style={{ backgroundColor: 'var(--bg-subtle)' }}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-label font-semibold">Company details</span>
                <Button
                  type="button"
                  className="text-label"
                  style={{ color: 'var(--accent-text)' }}
                  onClick={() => {
                    setManualCompany(false);
                    setPickerOpen(true);
                  }}
                >
                  Search instead
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Symbol" htmlFor={`${formId}-symbol`}>
                  <Input
                    id={`${formId}-symbol`}
                    name="symbol"
                    autoComplete="off"
                    spellCheck={false}
                    autoCapitalize="characters"
                    value={symbol}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (!providerId || providerId === symbol) {
                        setProviderId(val);
                        clearError('providerId');
                      }
                      setSymbol(val);
                      clearError('symbol');
                    }}
                    placeholder="e.g. AAPL…"
                    className={onSurface}
                    aria-invalid={Boolean(errors.symbol)}
                  />
                  {errors.symbol && (
                    <p role="alert" className="text-caption" style={{ color: 'var(--negative)' }}>
                      {errors.symbol}
                    </p>
                  )}
                </Field>
                <Field label="Yahoo ticker" htmlFor={`${formId}-provider`} help="For live quotes">
                  <Input
                    id={`${formId}-provider`}
                    name="providerId"
                    autoComplete="off"
                    spellCheck={false}
                    autoCapitalize="characters"
                    value={providerId}
                    onChange={(e) => {
                      setProviderId(e.target.value);
                      clearError('providerId');
                    }}
                    placeholder="e.g. AAPL…"
                    className={onSurface}
                  />
                </Field>
              </div>
              <Field label="Company name" htmlFor={`${formId}-company`}>
                <Input
                  id={`${formId}-company`}
                  name="company"
                  autoComplete="off"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Apple Inc.…"
                  className={onSurface}
                />
              </Field>
            </div>
          )}

          {hasCompany && !pickerOpen && !manualCompany && (
            <div className="flex items-center gap-3 rounded-2xl p-3" style={{ backgroundColor: 'var(--bg-subtle)' }}>
              <SymbolTile symbol={symbol} tile={RSU_TILE} />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <p className="truncate text-body font-semibold">{name || symbol}</p>
                <p className="truncate text-caption" style={{ color: 'var(--text-muted)' }}>
                  {symbol} · {currency}
                </p>
              </div>
              {!editing && (
                <Button
                  type="button"
                  onClick={() => setPickerOpen(true)}
                  className="min-h-10 shrink-0 rounded-full px-3 text-label"
                  style={{ color: 'var(--accent-text)' }}
                >
                  Change
                </Button>
              )}
            </div>
          )}

          {/* 2. Grant basics */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Total shares" htmlFor={`${formId}-total`}>
              <Input
                id={`${formId}-total`}
                name="totalUnits"
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                value={totalUnits}
                onChange={(e) => {
                  setTotalUnits(e.target.value);
                  clearError('totalUnits');
                  if (!editing) setManualOverride(false);
                }}
                placeholder="e.g. 400…"
                className="tabular-nums"
                aria-invalid={Boolean(errors.totalUnits)}
                aria-describedby={errors.totalUnits ? `${formId}-total-error` : undefined}
              />
              {errors.totalUnits && (
                <p id={`${formId}-total-error`} role="alert" className="text-caption" style={{ color: 'var(--negative)' }}>
                  {errors.totalUnits}
                </p>
              )}
            </Field>

            <div className="grid grid-cols-[minmax(0,1fr)_5.75rem] items-end gap-2">
              <Field label="Grant price" htmlFor={`${formId}-price`}>
                <Input
                  id={`${formId}-price`}
                  name="grantPrice"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  value={grantPrice}
                  onChange={(e) => {
                    setGrantPrice(e.target.value);
                    clearError('grantPrice');
                  }}
                  placeholder="Optional…"
                  className="tabular-nums"
                  aria-invalid={Boolean(errors.grantPrice)}
                />
              </Field>
              <Field label="Currency" htmlFor={`${formId}-currency`}>
                <Select
                  id={`${formId}-currency`}
                  aria-label="Grant currency"
                  value={currency}
                  onValueChange={setCurrency}
                  options={currencyOptions('USD')}
                />
              </Field>
            </div>
          </div>
          {errors.grantPrice && (
            <p role="alert" className="-mt-3 text-caption" style={{ color: 'var(--negative)' }}>
              {errors.grantPrice}
            </p>
          )}

          {/* 3. Vesting schedule builder & live preview */}
          <section
            className="flex flex-col gap-4 rounded-2xl p-4"
            style={{ backgroundColor: 'var(--bg-subtle)' }}
            aria-label="Vesting schedule"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-heading">Vesting schedule</span>
              {editing && (
                <Button
                  type="button"
                  onClick={() => setRebuildOpen((v) => !v)}
                  className="flex min-h-0 min-w-0 items-center gap-1.5 py-1 text-label"
                  style={{ color: 'var(--accent-text)' }}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  {rebuildOpen ? 'Hide builder' : 'Rebuild schedule'}
                </Button>
              )}
            </div>

            {showBuilder && (
              <div className="flex flex-col gap-3.5">
                {editing && (
                  <Alert variant="info" className="bg-[var(--bg-surface)]">
                    Rebuilding replaces upcoming unrecorded vests. Past vests and any recorded vest price, tax, or notes stay untouched.
                  </Alert>
                )}

                <Field label="Schedule pattern" htmlFor={`${formId}-pattern`} help={patternInfo?.description}>
                  <Select
                    id={`${formId}-pattern`}
                    aria-label="Vesting schedule pattern"
                    value={pattern}
                    onValueChange={(v) => handlePatternChange(v as VestingPattern)}
                    options={VESTING_PATTERNS.map((p) => ({ value: p.id, label: p.label }))}
                    className={onSurface}
                  />
                </Field>

                <Field label="Vesting frequency">
                  <Segmented
                    ariaLabel="Vesting frequency"
                    surface="surface"
                    value={frequency}
                    onChange={(v) => handleFrequencyChange(v)}
                    options={FREQUENCY_OPTIONS}
                  />
                </Field>

                {pattern === 'custom' && (
                  <div className="flex flex-col gap-2.5 rounded-2xl p-3" style={{ backgroundColor: 'var(--bg-surface)' }}>
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor={`${formId}-years`} className="text-label" style={{ color: 'var(--text-muted)' }}>
                        Years &amp; yearly split (%)
                      </Label>
                      <div className="flex items-center gap-2">
                        <span
                          className="text-caption font-semibold tabular-nums"
                          style={{ color: Math.abs(customPctSum - 100) <= 0.01 ? 'var(--positive)' : 'var(--negative)' }}
                        >
                          {customPctSum}% / 100%
                        </span>
                        <Select
                          id={`${formId}-years`}
                          aria-label="Vesting duration in years"
                          value={customYears}
                          onValueChange={(v) => {
                            setCustomYears(v);
                            setCustomPcts((prev) => resizeYearPcts(prev, Number(v) || 4));
                            if (!editing) setManualOverride(false);
                          }}
                          options={[1, 2, 3, 4, 5, 6].map((n) => ({ value: String(n), label: `${n} yr` }))}
                          className="w-[5.25rem]"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-4 gap-2">
                      {customPcts.map((pct, idx) => (
                        <Field key={idx} label={`Yr ${idx + 1} %`} htmlFor={`${formId}-yr-${idx}`}>
                          <Input
                            id={`${formId}-yr-${idx}`}
                            type="number"
                            inputMode="decimal"
                            step="any"
                            min="0"
                            max="100"
                            value={pct}
                            onChange={(e) => {
                              const next = [...customPcts];
                              next[idx] = e.target.value;
                              setCustomPcts(next);
                              clearError('customPcts');
                              if (!editing) setManualOverride(false);
                            }}
                            className="px-2 text-right tabular-nums"
                          />
                        </Field>
                      ))}
                    </div>
                    {errors.customPcts && (
                      <p role="alert" className="text-caption" style={{ color: 'var(--negative)' }}>
                        {errors.customPcts}
                      </p>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 min-[430px]:grid-cols-2">
                  <Field label="First vest date" htmlFor={`${formId}-first-date`}>
                    <DatePicker
                      id={`${formId}-first-date`}
                      name="firstVestDate"
                      aria-label="First vest date"
                      disabled={saving}
                      value={firstVestDate}
                      onValueChange={(next) => {
                        setFirstVestDate(next);
                        setUserEditedFirstDate(true);
                        clearError('firstVestDate');
                        if (!editing) setManualOverride(false);
                      }}
                      align="start"
                      className={onSurface}
                      aria-invalid={Boolean(errors.firstVestDate)}
                    />
                  </Field>
                  <Field label="First vest covers">
                    <Select
                      aria-label="Months covered by first vest"
                      value={String(firstVestMonths)}
                      onValueChange={(v) => handleFirstVestMonthsChange(Number(v))}
                      options={firstVestOptions.map((o) => ({ value: String(o.value), label: o.label }))}
                      className={onSurface}
                    />
                  </Field>
                </div>
                {errors.firstVestDate && (
                  <p role="alert" className="-mt-2 text-caption" style={{ color: 'var(--negative)' }}>
                    {errors.firstVestDate}
                  </p>
                )}

                {firstVestMonths > frequencyStepMonths(frequency) && (
                  <p className="-mt-2 text-caption" style={{ color: 'var(--text-muted)' }}>
                    Combines the first {firstVestMonths} months into the first vest, then vests{' '}
                    {frequency === 'monthly' ? 'monthly' : frequency === 'quarterly' ? 'quarterly' : frequency === 'semiannual' ? 'every 6 months' : 'annually'}.
                  </p>
                )}

                <Switch
                  checked={roundWhole}
                  onCheckedChange={(v) => {
                    setRoundWhole(v);
                    if (!editing) setManualOverride(false);
                  }}
                  className="flex min-h-11 items-center justify-between gap-3 text-left"
                >
                  <span className="text-label" style={{ color: 'var(--text-secondary)' }}>
                    Round vests to whole shares
                  </span>
                  <SwitchThumb className="shrink-0" />
                </Switch>

                {editing && (
                  <div className="flex gap-2 pt-1">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => setRebuildOpen(false)}
                      className="h-11 flex-1 rounded-xl text-label"
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      variant="default"
                      onClick={regenerateNow}
                      className="h-11 flex-1 rounded-xl text-label"
                    >
                      Apply rebuilt schedule
                    </Button>
                  </div>
                )}
              </div>
            )}

            {/* At-a-glance live preview */}
            {tranches.length === 0 ? (
              <p
                className="border-t pt-3.5 text-center text-caption"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
              >
                Enter total shares above to preview your vesting timeline, or add dates manually below.
              </p>
            ) : (
              <div className="flex flex-col gap-3 border-t pt-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="flex items-baseline justify-between gap-2 text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
                  <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {tranches.length} vest{tranches.length === 1 ? '' : 's'} · {visibleUnits(sumTrancheUnits)} sh
                  </span>
                  <span>
                    {formatMonthYear(tranches[0].vest_date)} – {formatMonthYear(tranches[tranches.length - 1].vest_date)}
                  </span>
                </div>

                {/* Year breakdown bars */}
                <div className="flex flex-col gap-2">
                  {summaryBars.map((b) => {
                    const pct = sumTrancheUnits > 0 ? Math.round((b.units / sumTrancheUnits) * 100) : 0;
                    return (
                      <div key={b.label} className="grid grid-cols-[2.75rem_1fr_auto] items-center gap-2.5">
                        <span className="text-caption tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                          {b.label}
                        </span>
                        <div className="h-1.5 overflow-hidden rounded-full" style={{ backgroundColor: 'var(--bg-surface)' }}>
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${(b.units / maxBarUnits) * 100}%`, backgroundColor: accentBar }}
                          />
                        </div>
                        <span className="text-caption tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                          {visibleUnits(b.units)} sh ({pct}%)
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* First 3 vests quick check */}
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {tranches.slice(0, 3).map((t) => (
                    <span
                      key={t.key}
                      className="rounded-xl px-2.5 py-1 text-caption tabular-nums"
                      style={{ backgroundColor: 'var(--bg-surface)', color: 'var(--text-secondary)' }}
                    >
                      {formatShortDate(t.vest_date)} · <strong style={{ color: 'var(--text-primary)' }}>{t.units || 0} sh</strong>
                    </span>
                  ))}
                  {tranches.length > 3 && (
                    <span className="px-1 text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
                      +{tranches.length - 3} more
                    </span>
                  )}
                </div>

                {/* Mismatch guardrail */}
                {hasTotalDrift && (
                  <Alert
                    variant="info"
                    className="flex flex-col gap-1.5 rounded-xl bg-[var(--bg-surface)] p-2.5 text-caption tabular-nums"
                  >
                    <span>
                      Vests add up to <strong>{visibleUnits(sumTrancheUnits)} sh</strong> (total shares is {visibleUnits(totalUnitsNum)}).
                    </span>
                    <div className="flex flex-wrap gap-3">
                      <Button
                        type="button"
                        onClick={() => setTotalUnits(String(sumTrancheUnits))}
                        className="min-h-0 min-w-0 py-1 text-caption font-semibold tabular-nums"
                        style={{ color: 'var(--accent-text)' }}
                      >
                        Update total to {visibleUnits(sumTrancheUnits)}
                      </Button>
                      {!editing && (
                        <Button
                          type="button"
                          onClick={() => setManualOverride(false)}
                          className="min-h-0 min-w-0 py-1 text-caption"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          Reset to schedule
                        </Button>
                      )}
                    </div>
                  </Alert>
                )}
              </div>
            )}

            {errors.tranches && (
              <p role="alert" className="text-caption" style={{ color: 'var(--negative)' }}>
                {errors.tranches}
              </p>
            )}

            {/* Collapsed year-grouped individual vests editor */}
            <Collapsible open={vestsEditorOpen} onOpenChange={setVestsEditorOpen}>
              <CollapsibleTrigger asChild>
                <Button
                  type="button"
                  className="group flex min-h-11 w-full items-center justify-between gap-2 text-left text-label"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <span>
                    Edit individual vests{tranches.length > 0 ? ` (${tranches.length})` : ''}
                  </span>
                  <ChevronDown
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none"
                    style={{ color: 'var(--text-muted)' }}
                  />
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="flex flex-col gap-3 pt-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {tranches.length > 0 ? (
                    <Button
                      type="button"
                      onClick={openBulkShift}
                      className="flex min-h-11 items-center gap-1.5 text-label"
                      style={{ color: shiftOpen ? 'var(--text-secondary)' : 'var(--accent-text)' }}
                    >
                      <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                      {shiftOpen ? 'Hide shift' : 'Shift dates'}
                    </Button>
                  ) : (
                    <span />
                  )}
                  <div className="flex items-center gap-3">
                    {!editing && manualOverride && (
                      <Button
                        type="button"
                        onClick={() => setManualOverride(false)}
                        className="flex min-h-11 items-center gap-1 text-caption"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        Reset
                      </Button>
                    )}
                    <Button
                      type="button"
                      onClick={addManualTranche}
                      className="flex min-h-11 items-center gap-1 text-label"
                      style={{ color: 'var(--accent-text)' }}
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      Add date
                    </Button>
                  </div>
                </div>

                {shiftOpen && shiftFromOptions.length > 0 && (
                  <div className="flex flex-col gap-3 rounded-2xl p-3.5" style={{ backgroundColor: 'var(--bg-surface)' }}>
                    <div className="flex flex-col gap-0.5">
                      <span className="text-label font-semibold">Shift remaining vest dates</span>
                      <span className="text-caption" style={{ color: 'var(--text-muted)' }}>
                        Moves the chosen vest and every vest after it to the new month offset and day of month. Share counts stay unchanged.
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <Field label="Starting from vest" htmlFor={`${formId}-shift-from`}>
                        <Select
                          id={`${formId}-shift-from`}
                          aria-label="Starting from vest"
                          disabled={saving}
                          value={shiftFromDate}
                          onValueChange={(next) => {
                            setShiftFromDate(next);
                            setShiftToDate(next);
                          }}
                          options={shiftFromOptions}
                        />
                      </Field>
                      <Field label="Move to date" htmlFor={`${formId}-shift-to`}>
                        <DatePicker
                          id={`${formId}-shift-to`}
                          aria-label="Move to date"
                          disabled={saving}
                          value={shiftToDate}
                          onValueChange={setShiftToDate}
                          align="end"
                        />
                      </Field>
                    </div>
                    {shiftPreview && (
                      <p className="text-caption tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                        {!shiftPreview.changed ? (
                          <span style={{ color: 'var(--text-muted)' }}>
                            Pick a new date to shift {shiftPreview.count} vest{shiftPreview.count === 1 ? '' : 's'} from {formatShortDate(shiftPreview.first.from)} onward.
                          </span>
                        ) : (
                          <>
                            Moves <strong>{shiftPreview.count} vest{shiftPreview.count === 1 ? '' : 's'}</strong>:{' '}
                            {formatShortDate(shiftPreview.first.from)} → <strong>{formatShortDate(shiftPreview.first.to)}</strong>
                            {shiftPreview.second && (
                              <>
                                , {formatShortDate(shiftPreview.second.from)} → <strong>{formatShortDate(shiftPreview.second.to)}</strong>
                              </>
                            )}
                            {shiftPreview.last && (
                              <>
                                {' '}… {formatShortDate(shiftPreview.last.from)} → <strong>{formatShortDate(shiftPreview.last.to)}</strong>
                              </>
                            )}
                          </>
                        )}
                      </p>
                    )}
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={saving}
                        onClick={() => setShiftOpen(false)}
                        className="h-10 flex-1 rounded-xl text-label"
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        variant="default"
                        disabled={saving || !shiftPreview?.changed}
                        onClick={applyBulkShift}
                        className="h-10 flex-1 rounded-xl text-label"
                      >
                        {shiftPreview?.changed
                          ? `Shift ${shiftPreview.count} vest${shiftPreview.count === 1 ? '' : 's'}`
                          : 'Apply shift'}
                      </Button>
                    </div>
                  </div>
                )}

                {tranchesByYear.length > 0 && (
                  <div className="flex flex-col gap-2">
                    {tranchesByYear.map(([yr, rows]) => {
                      const yrUnits = Math.round(rows.reduce((s, r) => s + (Number(r.tranche.units) || 0), 0) * 10_000) / 10_000;
                      const openYr = isYearOpen(yr);
                      return (
                        <Collapsible
                          key={yr}
                          open={openYr}
                          onOpenChange={(o) => setOpenEditYears((prev) => ({ ...prev, [yr]: o }))}
                          className="overflow-hidden rounded-2xl"
                          style={{ backgroundColor: 'var(--bg-surface)' }}
                        >
                          <CollapsibleTrigger asChild>
                            <Button
                              type="button"
                              className="group flex min-h-11 w-full items-center justify-between gap-2 px-3.5 text-left"
                            >
                              <span className="text-label font-semibold tabular-nums">{yr}</span>
                              <span className="ml-auto text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
                                {rows.length} vest{rows.length === 1 ? '' : 's'} · {visibleUnits(yrUnits)} sh
                              </span>
                              <ChevronDown
                                aria-hidden="true"
                                className="h-4 w-4 shrink-0 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none"
                                style={{ color: 'var(--text-muted)' }}
                              />
                            </Button>
                          </CollapsibleTrigger>
                          <CollapsibleContent className="divider-list border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                            {rows.map(({ tranche: t, index }) => {
                              const past = t.vest_date <= today;
                              const badge =
                                t.status === 'transferred'
                                  ? { label: 'Transferred', color: 'var(--accent-text)' }
                                  : t.status === 'sold'
                                    ? { label: 'Sold', color: 'var(--info)' }
                                    : t.status === 'forfeited'
                                      ? { label: 'Forfeited', color: 'var(--negative)' }
                                      : t.status === 'vested' || past
                                        ? { label: 'Vested', color: 'var(--positive)' }
                                        : { label: 'Upcoming', color: 'var(--text-muted)' };
                              return (
                                <div key={t.key} className="grid grid-cols-[minmax(0,1fr)_5.5rem_2.75rem] items-center gap-1.5 py-1.5 pl-3 pr-1">
                                  <div className="flex min-w-0 flex-col gap-0.5">
                                    {editing && (
                                      <span className="px-1 text-caption" style={{ color: badge.color }}>
                                        {badge.label}
                                      </span>
                                    )}
                                    <DatePicker
                                      aria-label={`Vest ${index + 1} date`}
                                      disabled={saving}
                                      value={t.vest_date}
                                      onValueChange={(next) => updateTranche(t.key, { vest_date: next })}
                                      align="start"
                                      className="min-w-0 px-2.5"
                                    />
                                  </div>
                                  <Input
                                    type="number"
                                    inputMode="decimal"
                                    step="any"
                                    min="0"
                                    aria-label={`Vest ${index + 1} shares`}
                                    value={t.units}
                                    onChange={(e) => updateTranche(t.key, { units: e.target.value })}
                                    placeholder="0"
                                    className="px-2 text-right tabular-nums"
                                  />
                                  <Button
                                    type="button"
                                    onClick={() => removeTranche(t.key)}
                                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
                                    style={{ color: 'var(--text-muted)' }}
                                    aria-label={`Remove vest ${index + 1}`}
                                  >
                                    <X className="h-4 w-4" />
                                  </Button>
                                </div>
                              );
                            })}
                          </CollapsibleContent>
                        </Collapsible>
                      );
                    })}
                  </div>
                )}
              </CollapsibleContent>
            </Collapsible>
          </section>

          {/* 4. More options (progressively disclosed) */}
          <Collapsible open={moreOpen} onOpenChange={setMoreOpen}>
            <CollapsibleTrigger asChild>
              <Button type="button" className="group flex min-h-11 w-full items-center justify-between gap-3 text-left text-label">
                <span>More options</span>
                <span className="ml-auto truncate text-caption" style={{ color: 'var(--text-muted)' }}>
                  {moreSummary}
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none"
                  style={{ color: 'var(--text-muted)' }}
                />
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="flex flex-col gap-4 pt-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Grant label" htmlFor={`${formId}-label`}>
                  <Input
                    id={`${formId}-label`}
                    name="grantName"
                    autoComplete="off"
                    value={grantName}
                    onChange={(e) => setGrantName(e.target.value)}
                    placeholder="e.g. New-hire grant…"
                  />
                </Field>
                <Field label="Grant date" htmlFor={`${formId}-grant-date`} help="For your records only — does not shift vest dates.">
                  <DatePicker
                    id={`${formId}-grant-date`}
                    name="grantDate"
                    aria-label="Grant date"
                    disabled={saving}
                    value={grantDate}
                    onValueChange={setGrantDate}
                    align="end"
                  />
                </Field>
              </div>

              <Field
                label="Shares withheld for tax (%)"
                htmlFor={`${formId}-tax`}
                help="Only if your broker sells shares at vest to cover tax. Leave at 0% if you pay tax separately."
              >
                <Input
                  id={`${formId}-tax`}
                  name="taxWithholdPct"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  max="99"
                  value={taxWithholdPct}
                  onChange={(e) => {
                    setTaxWithholdPct(e.target.value);
                    clearError('taxWithholdPct');
                  }}
                  placeholder="0"
                  className="tabular-nums"
                  aria-invalid={Boolean(errors.taxWithholdPct)}
                />
                {errors.taxWithholdPct && (
                  <p role="alert" className="text-caption" style={{ color: 'var(--negative)' }}>
                    {errors.taxWithholdPct}
                  </p>
                )}
              </Field>

              <Field label="Linked Actual account" help="Vested shares are included when this account is synced to Actual.">
                <Select
                  aria-label="Link to Actual account"
                  value={actualAccountId}
                  onValueChange={setActualAccountId}
                  options={accountOptions(accounts)}
                />
              </Field>

              <Switch
                checked={includeInTotal}
                onCheckedChange={setIncludeInTotal}
                className="flex items-center justify-between gap-3 rounded-2xl p-3.5 text-left"
                style={{ backgroundColor: 'var(--bg-subtle)' }}
              >
                <span className="flex flex-col gap-0.5">
                  <span className="text-body font-semibold">Count vested shares in totals</span>
                  <span className="text-caption" style={{ color: 'var(--text-muted)' }}>
                    Adds vested, held shares to Investments and net worth. Turn off if you already track them as a stock holding. Unvested shares are never counted.
                  </span>
                </span>
                <SwitchThumb className="shrink-0" />
              </Switch>

              <Field label="Notes" htmlFor={`${formId}-notes`}>
                <Input
                  id={`${formId}-notes`}
                  name="notes"
                  autoComplete="off"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Morgan Stanley, grant ID…"
                />
              </Field>

              {editing && (
                <div className="flex flex-col gap-3 rounded-2xl p-3.5" style={{ backgroundColor: 'var(--bg-subtle)' }}>
                  <span className="text-label font-semibold">Asset details</span>
                  <div className="grid grid-cols-1 gap-3 min-[430px]:grid-cols-2">
                    <Field label="Symbol" htmlFor={`${formId}-edit-symbol`}>
                      <Input
                        id={`${formId}-edit-symbol`}
                        name="symbol"
                        autoComplete="off"
                        spellCheck={false}
                        autoCapitalize="characters"
                        value={symbol}
                        onChange={(e) => {
                          setSymbol(e.target.value);
                          clearError('symbol');
                        }}
                        className={onSurface}
                      />
                    </Field>
                    <Field label="Yahoo ticker" htmlFor={`${formId}-edit-provider`}>
                      <Input
                        id={`${formId}-edit-provider`}
                        name="providerId"
                        autoComplete="off"
                        spellCheck={false}
                        autoCapitalize="characters"
                        value={providerId}
                        onChange={(e) => {
                          setProviderId(e.target.value);
                          clearError('providerId');
                        }}
                        className={onSurface}
                      />
                    </Field>
                  </div>
                  <Field label="Company name" htmlFor={`${formId}-edit-name`}>
                    <Input
                      id={`${formId}-edit-name`}
                      name="company"
                      autoComplete="off"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className={onSurface}
                    />
                  </Field>
                </div>
              )}
            </CollapsibleContent>
          </Collapsible>

          {editing && (
            <DeleteButton disabled={saving} label="Remove grant and its vests" onConfirm={() => void handleDelete()} />
          )}
        </fieldset>
      </form>
    </Sheet>
  );
}
