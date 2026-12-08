import type { ComponentProps } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@client/lib/utils';

const alertVariants = cva('', {
  variants: {
    variant: {
      default: '',
      info: 'rounded-xl bg-[var(--bg-subtle)] px-3.5 py-2.5 text-caption text-[var(--text-secondary)]',
      warning: 'rounded-xl bg-[var(--warning-soft)] px-3.5 py-2.5 text-label text-[var(--warning)]',
      destructive: 'text-label text-destructive',
      field: 'text-caption text-destructive',
      'destructive-banner': 'rounded-xl bg-[var(--negative-soft)] px-3.5 py-2.5 text-label text-[var(--negative)]',
    },
  },
  defaultVariants: { variant: 'default' },
});

function Alert({
  as: Comp = 'div',
  className,
  variant,
  role,
  ...props
}: ComponentProps<'div'> & VariantProps<typeof alertVariants> & { as?: 'div' | 'p' }) {
  const defaultRole = variant === 'info' ? 'status' : 'alert';
  return <Comp data-slot="alert" role={role ?? defaultRole} className={cn(alertVariants({ variant }), className)} {...props} />;
}

export { Alert };
