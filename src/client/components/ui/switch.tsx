import type { ComponentProps } from 'react';
import { Switch as SwitchPrimitive } from 'radix-ui';
import { cn } from '@client/lib/utils';

function Switch({ className, ...props }: ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn('group/switch disabled:cursor-not-allowed disabled:opacity-50', className)}
      {...props}
    />
  );
}

function SwitchThumb({ className }: { className?: string }) {
  return (
    <span
      data-slot="switch-track"
      className={cn(
        'flex h-7 w-12 shrink-0 items-center rounded-full bg-accent p-[3px] transition-colors duration-150 group-data-[state=checked]/switch:bg-[var(--accent-fill)] motion-reduce:transition-none',
        className,
      )}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="block h-[22px] w-[22px] rounded-full bg-muted-foreground transition-transform duration-150 ease-out data-[state=checked]:translate-x-5 data-[state=checked]:bg-[var(--accent-fill-fg)] motion-reduce:transition-none"
      />
    </span>
  );
}

export { Switch, SwitchThumb };
