import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronsUpDown, Plus, Search, X } from 'lucide-react';
import { Popover } from '@base-ui/react/popover';
import type { ActualPayee } from '@shared/types';
import { filterPayees, hasExactPayee, normalizePayeeName } from '@client/lib/payees';
import { useMediaQuery } from '@client/lib/useMediaQuery';
import { cn } from '@client/lib/utils';
import { Button } from '@client/components/ui/button';
import { Input } from '@client/components/ui/input';

export interface PayeeSelectProps {
  value: string;
  onValueChange: (name: string) => void;
  payees: ActualPayee[];
  placeholder?: string;
  emptyLabel?: string;
  allowEmpty?: boolean;
  allowCreate?: boolean;
  disabled?: boolean;
  id?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  className?: string;
}

type OptionEntry =
  | { kind: 'empty'; key: string; value: ''; label: string }
  | { kind: 'create'; key: string; value: string; label: string }
  | { kind: 'payee'; key: string; value: string; label: string };

/**
 * Searchable payee selector built on Base UI Popover.
 * Matches Kopi's `.select-field` trigger and `.popover-surface` menu while supporting
 * large payee lists, optional clearing, and inline payee creation.
 */
export function PayeeSelect({
  value,
  onValueChange,
  payees,
  placeholder = 'Select payee…',
  emptyLabel = 'No payee',
  allowEmpty = true,
  allowCreate = true,
  disabled,
  id,
  className,
  ...rest
}: PayeeSelectProps) {
  const finePointer = useMediaQuery('(pointer: fine)');
  const listboxId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setHighlightedIndex(-1);
      return;
    }
    if (finePointer) {
      requestAnimationFrame(() => searchRef.current?.focus({ preventScroll: true }));
    }
  }, [open, finePointer]);

  const trimmedValue = value.trim();
  const normalizedValue = normalizePayeeName(trimmedValue);

  const options = useMemo<OptionEntry[]>(() => {
    const out: OptionEntry[] = [];
    const trimmedQuery = query.trim();
    const normalizedQuery = normalizePayeeName(trimmedQuery);
    const matches = filterPayees(payees, trimmedQuery);

    if (allowCreate && trimmedQuery && !hasExactPayee(payees, trimmedQuery) && normalizedQuery !== normalizedValue) {
      out.push({
        kind: 'create',
        key: '__create__',
        value: trimmedQuery,
        label: trimmedQuery,
      });
    }

    if (allowEmpty && !trimmedQuery) {
      out.push({
        kind: 'empty',
        key: '__empty__',
        value: '',
        label: emptyLabel,
      });
    }

    // Keep a newly typed custom payee selectable and visible until the form is saved.
    if (
      trimmedValue &&
      !hasExactPayee(payees, trimmedValue) &&
      (!normalizedQuery || normalizedValue.includes(normalizedQuery))
    ) {
      out.push({
        kind: 'payee',
        key: `custom:${normalizedValue}`,
        value: trimmedValue,
        label: trimmedValue,
      });
    }

    for (const p of matches) {
      out.push({
        kind: 'payee',
        key: `payee:${normalizePayeeName(p.name)}`,
        value: p.name,
        label: p.name,
      });
    }

    return out;
  }, [allowCreate, allowEmpty, emptyLabel, normalizedValue, payees, query, trimmedValue]);

  useEffect(() => {
    setHighlightedIndex(query.trim() && options.length > 0 ? 0 : -1);
  }, [query, options.length]);

  function select(next: string) {
    onValueChange(next);
    setOpen(false);
  }

  function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      if (options.length === 0) return;
      e.preventDefault();
      setHighlightedIndex((prev) => {
        const next = prev < options.length - 1 ? prev + 1 : 0;
        scrollOptionIntoView(next);
        return next;
      });
    } else if (e.key === 'ArrowUp') {
      if (options.length === 0) return;
      e.preventDefault();
      setHighlightedIndex((prev) => {
        const next = prev > 0 ? prev - 1 : options.length - 1;
        scrollOptionIntoView(next);
        return next;
      });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = highlightedIndex >= 0 ? options[highlightedIndex] : options[0];
      if (chosen) select(chosen.value);
    }
  }

  function scrollOptionIntoView(index: number) {
    requestAnimationFrame(() => {
      const el = listRef.current?.querySelector<HTMLElement>(`[data-option-index="${index}"]`);
      el?.scrollIntoView({ block: 'nearest' });
    });
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        data-slot="payee-select-trigger"
        type="button"
        id={id}
        disabled={disabled}
        aria-label={rest['aria-label']}
        aria-labelledby={rest['aria-labelledby']}
        aria-invalid={rest['aria-invalid'] || undefined}
        aria-describedby={rest['aria-describedby']}
        className={cn(
          'select-field group flex w-full min-w-0 select-none items-center justify-between gap-2 text-left',
          'disabled:cursor-not-allowed disabled:opacity-50',
          className,
        )}
      >
        <span
          className="min-w-0 flex-1 truncate"
          style={trimmedValue ? undefined : { color: 'var(--text-muted)' }}
        >
          {trimmedValue || placeholder}
        </span>
        <ChevronsUpDown className="h-4 w-4 shrink-0" aria-hidden="true" style={{ color: 'var(--text-muted)' }} />
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Positioner
          className="pointer-events-auto z-[200] outline-none"
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={12}
        >
          <Popover.Popup
            aria-label="Choose payee"
            className="popover-surface flex w-[max(var(--anchor-width),16rem)] max-w-[calc(100vw-2rem)] flex-col overflow-hidden"
          >
            <div
              className="focus-ring-within flex items-center gap-2 border-b px-3 py-2"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <Search className="h-4 w-4 shrink-0" aria-hidden="true" style={{ color: 'var(--text-muted)' }} />
              <Input
                ref={searchRef}
                variant="unstyled"
                role="combobox"
                aria-expanded={open}
                aria-controls={listboxId}
                aria-autocomplete="list"
                aria-activedescendant={
                  highlightedIndex >= 0 && options[highlightedIndex]
                    ? `${listboxId}-opt-${highlightedIndex}`
                    : undefined
                }
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder={allowCreate ? 'Search or create payee' : 'Search payees'}
                aria-label="Search payees"
                maxLength={120}
                className="min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-[var(--text-muted)]"
                style={{ color: 'var(--text-primary)' }}
              />
              {query && (
                <Button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    searchRef.current?.focus({ preventScroll: true });
                  }}
                  aria-label="Clear search"
                  className="flex h-7 min-h-0 w-7 min-w-0 shrink-0 items-center justify-center rounded-lg transition-colors [@media(hover:hover)]:hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>

            <div
              id={listboxId}
              ref={listRef}
              role="listbox"
              aria-label="Payees"
              className="max-h-[min(var(--available-height),max(8rem,calc(100dvh-var(--pwa-keyboard-inset,0px)-12rem)),18rem)] overflow-y-auto overscroll-contain p-1.5"
            >
              {options.length === 0 ? (
                <p className="px-3 py-4 text-center text-caption" style={{ color: 'var(--text-muted)' }}>
                  {allowCreate ? 'Type a name to create a payee.' : 'No matching payees.'}
                </p>
              ) : (
                options.map((opt, idx) => {
                  const selected =
                    opt.kind === 'empty'
                      ? !normalizedValue
                      : opt.kind === 'payee' && normalizePayeeName(opt.value) === normalizedValue;
                  const highlighted = idx === highlightedIndex;
                  return (
                    <Button
                      key={opt.key}
                      id={`${listboxId}-opt-${idx}`}
                      type="button"
                      role="option"
                      tabIndex={-1}
                      aria-selected={selected}
                      data-option-index={idx}
                      data-selected={selected ? '' : undefined}
                      data-highlighted={highlighted ? '' : undefined}
                      onMouseEnter={() => setHighlightedIndex(idx)}
                      onClick={() => select(opt.value)}
                      className="popover-item w-full text-left"
                      style={
                        opt.kind === 'create'
                          ? { color: 'var(--accent-text)' }
                          : opt.kind === 'empty' && !selected
                            ? { color: 'var(--text-muted)' }
                            : undefined
                      }
                    >
                      {opt.kind === 'create' && <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />}
                      <span className="min-w-0 flex-1 truncate">
                        {opt.kind === 'create' ? `Create “${opt.label}”` : opt.label}
                      </span>
                      <span className="flex w-4 shrink-0 justify-center">
                        {selected && <Check className="h-4 w-4" aria-hidden="true" style={{ color: 'var(--accent-text)' }} />}
                      </span>
                    </Button>
                  );
                })
              )}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
