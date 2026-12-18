import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cls } from '../lib/format.ts';

type Props = ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean; children: ReactNode };

export function IconButton({ label, active = false, className, children, ...rest }: Props) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={cls(
        'no-drag rounded-md p-1.5 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-40',
        active ? 'text-brand' : 'text-ink-200',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}
