import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Trash2 } from 'lucide-react';
import { Button } from '@client/components/ui/button';
import { Label } from '@client/components/ui/label';
import { cn } from '@client/lib/utils';
import { shortSymbol, tileVars } from './format';

export { Segmented, type SegmentOption } from '@client/components/ui/segmented';

/** Rounded tile showing a ticker (Tile.tsx shows one letter; tickers read better in full). */
export function SymbolTile({ symbol, tile, size = 42 }: { symbol: string; tile: number; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className="flex shrink-0 items-center justify-center text-caption font-bold tabular-nums"
      style={{ ...tileVars(tile), width: size, height: size, borderRadius: Math.round(size / 3), letterSpacing: shortSymbol(symbol).length > 3 ? '-0.04em' : '-0.01em' }}
    >
      {shortSymbol(symbol)}
    </span>
  );
}

/** Section header used across the page: heading on the left, muted figure or action on the right. */
export function SectionHeader({ title, right, id }: { title: string; right?: ReactNode; id?: string }) {
  return (
    <div id={id} className="flex min-h-11 items-center justify-between gap-3 px-1">
      <h2 className="text-heading">{title}</h2>
      {right}
    </div>
  );
}

/** Form field: secondary label above the control, optional helper text below. */
export function Field({
  label,
  htmlFor,
  help,
  aside,
  className,
  children,
}: {
  label: string;
  htmlFor?: string;
  help?: ReactNode;
  aside?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <div className="flex items-center justify-between gap-2">
        {htmlFor ? (
          <Label htmlFor={htmlFor} className="text-label" style={{ color: 'var(--text-secondary)' }}>
            {label}
          </Label>
        ) : (
          <span className="text-label" style={{ color: 'var(--text-secondary)' }}>
            {label}
          </span>
        )}
        {aside}
      </div>
      {children}
      {help && (
        <p className="text-caption" style={{ color: 'var(--text-muted)' }}>
          {help}
        </p>
      )}
    </div>
  );
}

/** Full-width destructive action that asks for a second tap instead of a browser confirm. */
export function DeleteButton({ label, onConfirm, disabled }: { label: string; onConfirm: () => void; disabled?: boolean }) {
  const [armed, setArmed] = useState(false);
  const armedAt = useRef(0);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3500);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <Button
      type="button"
      disabled={disabled}
      onClick={() => {
        if (armed) {
          if (Date.now() - armedAt.current < 500) return;
          setArmed(false);
          onConfirm();
        } else {
          armedAt.current = Date.now();
          setArmed(true);
        }
      }}
      className="press flex h-12 w-full items-center justify-center gap-2 rounded-2xl text-body font-semibold transition-colors duration-150 disabled:opacity-50"
      style={{
        backgroundColor: armed ? 'var(--negative-soft)' : 'transparent',
        color: 'var(--negative)',
      }}
    >
      <Trash2 className="h-4 w-4" />
      {armed ? 'Tap again to delete' : label}
    </Button>
  );
}

/** Primary full-width submit used at the bottom of every sheet form. */
export function SubmitButton({ children, disabled, form }: { children: ReactNode; disabled?: boolean; form?: string }) {
  return (
    <Button type="submit" form={form} disabled={disabled} variant="default" className="h-12 w-full rounded-2xl text-body disabled:opacity-50">
      {children}
    </Button>
  );
}
