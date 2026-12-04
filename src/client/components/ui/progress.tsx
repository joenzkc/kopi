import type { ComponentProps, CSSProperties } from 'react';
import { Progress as ProgressPrimitive } from 'radix-ui';
import { cn } from '@client/lib/utils';

function Progress({
  value,
  max = 100,
  className,
  indicatorClassName,
  indicatorStyle,
  ...props
}: ComponentProps<typeof ProgressPrimitive.Root> & { indicatorClassName?: string; indicatorStyle?: CSSProperties }) {
  const clamped = Math.min(max, Math.max(0, value ?? 0));
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      value={clamped}
      max={max}
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-accent', className)}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className={cn('h-full rounded-full transition-[width] motion-reduce:transition-none', indicatorClassName)}
        style={{ width: `${max > 0 ? (clamped / max) * 100 : 0}%`, backgroundColor: 'var(--accent-fill)', ...indicatorStyle }}
      />
    </ProgressPrimitive.Root>
  );
}

export { Progress };
