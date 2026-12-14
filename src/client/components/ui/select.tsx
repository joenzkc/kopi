import type { ReactNode } from 'react';
import { Select as BaseSelect } from '@base-ui/react/select';
import { Check, ChevronsUpDown } from 'lucide-react';
import { cn } from '@client/lib/utils';

export interface SelectOption<V extends string = string> {
  value: V;
  label: ReactNode;
  /** Plain-text label for the trigger and type-ahead when `label` is not a string. */
  text?: string;
  /** Secondary text shown on the right of the option (e.g. a balance). */
  hint?: ReactNode;
  disabled?: boolean;
}

export interface SelectGroup<V extends string = string> {
  /** Optional unique key when group labels may collide with user-created names. */
  key?: string;
  label: string;
  options: SelectOption<V>[];
}

type Options<V extends string> = SelectOption<V>[] | SelectGroup<V>[];

// Base UI treats '' as "nothing selected", so a real '' option (e.g. "No account") is passed through a sentinel.
const EMPTY = '__kopi_select_empty__';
const toBase = (v: string) => (v === '' ? EMPTY : v);
const fromBase = (v: string) => (v === EMPTY ? '' : v);

function isGrouped<V extends string>(o: Options<V>): o is SelectGroup<V>[] {
  return o.length > 0 && 'options' in o[0];
}

export interface SelectProps<V extends string = string> {
  value: V | null | undefined;
  onValueChange: (value: V) => void;
  options: Options<V>;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  name?: string;
  id?: string;
  'aria-label'?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  'aria-labelledby'?: string;
  /**
   * `field`: full-width input-style trigger (forms).
   * `inline`: borderless trigger that reads as text with a chevron (inside rows/cards).
   */
  variant?: 'field' | 'inline';
  className?: string;
  /** Rendered before the value inside the trigger (e.g. an icon). */
  prefix?: ReactNode;
}

/**
 * Kopi's dropdown. Base UI Select underneath: keyboard + screen reader support, type-ahead,
 * and the popup opens from the trigger (transform-origin) with a short ease-out scale/fade.
 */
export function Select<V extends string = string>({
  value,
  onValueChange,
  options,
  placeholder = 'Select…',
  disabled,
  required,
  name,
  id,
  variant = 'field',
  className,
  prefix,
  ...rest
}: SelectProps<V>) {
  const flat: SelectOption<V>[] = isGrouped(options) ? options.flatMap((g) => g.options) : options;
  const items = flat.map((o) => ({ value: toBase(o.value), label: o.text ?? o.label }));
  const hasEmptyOption = flat.some((o) => o.value === '');
  const baseValue = value == null || (value === '' && !hasEmptyOption) ? null : toBase(value);

  return (
    <BaseSelect.Root<string>
      items={items}
      value={baseValue}
      onValueChange={(v) => {
        if (v != null) onValueChange(fromBase(v) as V);
      }}
      disabled={disabled}
      required={required}
      name={name}
      id={id}
    >
      <BaseSelect.Trigger
        data-slot="select-trigger"
        aria-label={rest['aria-label']}
        aria-invalid={rest['aria-invalid'] || undefined}
        aria-describedby={rest['aria-describedby']}
        aria-labelledby={rest['aria-labelledby']}
        className={cn(
          'group flex min-w-0 select-none items-center gap-2 text-left transition-[background-color,border-color,box-shadow] duration-150 ease-out',
          'disabled:cursor-not-allowed disabled:opacity-50 data-disabled:cursor-not-allowed data-disabled:opacity-50',
          variant === 'field'
            ? 'select-field w-full justify-between'
            : 'select-inline -mx-2 justify-end rounded-lg px-2 py-1 text-body font-semibold',
          className,
        )}
      >
        {prefix}
        <BaseSelect.Value
          className="min-w-0 flex-1 truncate data-placeholder:text-[var(--text-muted)]"
          placeholder={placeholder}
        />
        <BaseSelect.Icon data-slot="select-icon" className="shrink-0 text-[var(--text-muted)]">
          <ChevronsUpDown className="h-4 w-4" />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner className="pointer-events-auto z-[200] outline-none" sideOffset={6} alignItemWithTrigger={false}>
          <BaseSelect.Popup className="popover-surface min-w-[max(var(--anchor-width),12rem)] max-w-[calc(100vw-2rem)]">
            <BaseSelect.List className="max-h-[min(var(--available-height),22rem)] overflow-y-auto overscroll-contain p-1.5">
              {isGrouped(options)
                ? options.map((g, idx) => (
                    <BaseSelect.Group key={g.key ?? `${g.label}-${idx}`} className="[&+&]:mt-1.5">
                      {g.label && (
                        <BaseSelect.GroupLabel className="px-3 pb-1 pt-2 text-caption" style={{ color: 'var(--text-muted)' }}>
                          {g.label}
                        </BaseSelect.GroupLabel>
                      )}
                      {g.options.map((o) => (
                        <SelectItem key={o.value} option={o} />
                      ))}
                    </BaseSelect.Group>
                  ))
                : options.map((o) => <SelectItem key={o.value} option={o} />)}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}

function SelectItem<V extends string>({ option }: { option: SelectOption<V> }) {
  return (
    <BaseSelect.Item value={toBase(option.value)} disabled={option.disabled} label={option.text} className="popover-item">
      <BaseSelect.ItemText className="min-w-0 flex-1 truncate">{option.label}</BaseSelect.ItemText>
      {option.hint != null && (
        <span className="shrink-0 text-caption tabular-nums" style={{ color: 'var(--text-muted)' }}>
          {option.hint}
        </span>
      )}
      <span className="flex w-4 shrink-0 justify-center">
        <BaseSelect.ItemIndicator>
          <Check className="h-4 w-4" style={{ color: 'var(--accent-text)' }} />
        </BaseSelect.ItemIndicator>
      </span>
    </BaseSelect.Item>
  );
}
