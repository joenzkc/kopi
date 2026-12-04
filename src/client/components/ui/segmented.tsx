import type { ReactNode } from 'react';
import { RadioGroup, RadioGroupItem } from '@client/components/ui/radio-group';
import { SegmentThumb } from '@client/components/ui/segment-thumb';
import { cn } from '@client/lib/utils';

export interface SegmentOption<V extends string> {
  value: V;
  label: ReactNode;
}

/**
 * Canonical Kopi segmented control built on Radix RadioGroup + animated SegmentThumb.
 * Supports keyboard arrow navigation, roving tabindex, and reduced motion.
 */
export function Segmented<V extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  size = 'md',
  surface,
  color = 'var(--accent)',
  activeTextColor = 'var(--accent-fg)',
  className,
}: {
  value: V;
  onChange: (value: V) => void;
  options: SegmentOption<V>[];
  ariaLabel: string;
  size?: 'sm' | 'md';
  surface?: 'subtle' | 'surface';
  color?: string;
  activeTextColor?: string;
  className?: string;
}) {
  const trackSurface = surface ?? (size === 'sm' ? 'surface' : 'subtle');
  return (
    <RadioGroup
      data-slot="segmented"
      value={value}
      onValueChange={(v) => onChange(v as V)}
      aria-label={ariaLabel}
      className={cn(
        'relative grid gap-1 p-1',
        size === 'sm' ? 'inline-grid grid-flow-col rounded-full' : 'rounded-2xl',
        className,
      )}
      style={{
        backgroundColor: trackSurface === 'surface' ? 'var(--bg-surface)' : 'var(--bg-subtle)',
        gridTemplateColumns: size === 'sm' ? undefined : `repeat(${options.length}, minmax(0, 1fr))`,
      }}
    >
      <SegmentThumb index={options.findIndex((o) => o.value === value)} color={color} />
      {options.map((o) => {
        const on = o.value === value;
        return (
          <RadioGroupItem
            key={o.value}
            value={o.value}
            className={cn(
              'relative min-h-0 min-w-0 truncate text-label transition-colors duration-150',
              size === 'sm'
                ? 'h-9 rounded-full px-3.5'
                : options.length >= 4
                  ? 'h-10 rounded-xl px-1.5 text-[13px] sm:text-[14px]'
                  : 'h-10 rounded-xl px-2',
            )}
            style={{ color: on ? activeTextColor : 'var(--text-muted)' }}
          >
            {o.label}
          </RadioGroupItem>
        );
      })}
    </RadioGroup>
  );
}
