import { useEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { LoaderCircle, X } from 'lucide-react';

type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'coral';

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: 'sm' | 'md' | 'lg'; loading?: boolean }) {
  const v: Record<BtnVariant, string> = {
    primary: 'bg-glass text-glass-ink hover:brightness-105',
    secondary: 'bg-surface-2 text-ink ring-1 ring-inset ring-line-strong hover:bg-surface',
    ghost: 'text-ink-2 hover:text-ink hover:bg-surface/60',
    danger: 'bg-transparent text-coral ring-1 ring-inset ring-coral/50 hover:bg-coral/10',
    coral: 'bg-coral text-coral-ink hover:brightness-105',
  };
  const s = { sm: 'h-9 px-3.5 text-sm', md: 'h-11 px-5 text-[0.95rem]', lg: 'h-12 px-6 text-base' }[size];
  return (
    <button
      type="button"
      {...rest}
      disabled={rest.disabled || loading}
      className={`inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full font-semibold transition active:scale-[0.97] disabled:opacity-50 ${v[variant]} ${s} ${className}`}
    >
      {loading && <LoaderCircle className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  );
}

export function IconButton({ label, className = '', children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...rest}
      className={`inline-flex h-10 w-10 items-center justify-center rounded-full text-ink-2 transition hover:bg-surface/70 hover:text-ink active:scale-90 disabled:opacity-40 ${className}`}
    >
      {children}
    </button>
  );
}

export function TextField({ label, hint, className = '', ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1.5 block text-sm font-semibold text-ink-2">{label}</span>
      <input
        {...rest}
        className="h-12 w-full rounded-2xl border border-line-strong bg-surface px-4 text-base text-ink placeholder:text-ink-3 focus:border-glass focus:outline-none disabled:opacity-60"
      />
      {hint && <span className="mt-1.5 block text-xs text-ink-3">{hint}</span>}
    </label>
  );
}

export function Switch({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: ReactNode; disabled?: boolean }) {
  return (
    <label className={`flex items-start justify-between gap-4 py-3 ${disabled ? 'opacity-50' : 'cursor-pointer'}`}>
      <span>
        <span className="block font-semibold text-ink">{label}</span>
        {description && <span className="mt-0.5 block text-sm text-ink-2">{description}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-7 w-12 shrink-0 rounded-full transition-colors ${checked ? 'bg-glass' : 'bg-surface-2 ring-1 ring-inset ring-line-strong'}`}
      >
        <span className={`absolute top-1 h-5 w-5 rounded-full shadow transition-all ${checked ? 'left-6 bg-glass-ink' : 'left-1 bg-ink-2'}`} />
      </button>
    </label>
  );
}

export function Pills<T extends string>({ value, onChange, options, className = '' }: { value: T; onChange: (v: T) => void; options: { value: T; label: string; badge?: number }[]; className?: string }) {
  return (
    <div className={`scroll-x -mx-4 flex scroll-px-4 gap-2 px-4 ${className}`} role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={`inline-flex h-10 shrink-0 items-center gap-2 rounded-full px-4 text-[0.95rem] font-semibold transition ${
            value === o.value ? 'bg-ink text-bg' : 'bg-surface text-ink-2 hover:text-ink'
          }`}
        >
          {o.label}
          {!!o.badge && <span className="rounded-full bg-coral px-1.5 text-xs leading-5 text-coral-ink numeric">{o.badge}</span>}
        </button>
      ))}
    </div>
  );
}

export function Spinner({ className = '' }: { className?: string }) {
  return <LoaderCircle className={`h-5 w-5 animate-spin text-ink-3 ${className}`} />;
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-6 py-14 text-center">
      <svg width="72" height="40" viewBox="0 0 72 40" aria-hidden="true" className="mb-5 text-glass/60">
        <path d="M2 26c8 0 8-8 17-8s9 8 17 8 9-8 17-8 9 8 17 8" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        <path d="M14 36c6 0 6-5 11-5s6 5 11 5 6-5 11-5 6 5 11 5" fill="none" stroke="currentColor" strokeOpacity="0.5" strokeWidth="3" strokeLinecap="round" />
      </svg>
      <h2 className="text-xl font-[680] text-ink">{title}</h2>
      {children && <div className="mt-2 text-ink-2">{children}</div>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

export function ErrorNote({ error, retry }: { error: unknown; retry?: () => void }) {
  const msg = error instanceof Error ? error.message : 'Something went wrong.';
  return (
    <div className="mx-auto my-10 max-w-md rounded-3xl bg-surface px-6 py-6 text-center">
      <p className="font-semibold text-ink">That didn’t load.</p>
      <p className="mt-1 text-sm text-ink-2">{msg}</p>
      {retry && (
        <Button className="mt-4" size="sm" onClick={retry}>
          Try again
        </Button>
      )}
    </div>
  );
}

/** Bottom sheet on phones, centered dialog on larger screens. */
export function Sheet({ open, onClose, title, children, wide = false }: { open: boolean; onClose: () => void; title?: string; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <button type="button" aria-label="Close" className="absolute inset-0 bg-[var(--scrim)] backdrop-blur-sm" onClick={onClose} />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={title}
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 40, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 420, damping: 36 }}
            className={`relative max-h-[88dvh] w-full overflow-y-auto rounded-t-[1.75rem] bg-surface px-5 pt-3 pb-[max(env(safe-area-inset-bottom),1.25rem)] sm:rounded-[1.75rem] sm:pb-6 ${wide ? 'sm:max-w-2xl' : 'sm:max-w-md'}`}
          >
            <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-line-strong sm:hidden" />
            <div className="mb-3 flex items-center justify-between gap-3">
              {title ? <h2 className="text-xl font-[700]">{title}</h2> : <span />}
              <IconButton label="Close" onClick={onClose} className="-mr-2">
                <X className="h-5 w-5" />
              </IconButton>
            </div>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export function Section({ title, action, children, className = '' }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`mt-9 ${className}`}>
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h2 className="min-w-0 text-[1.375rem] font-[700] text-ink sm:text-2xl">{title}</h2>
        {action && <div className="shrink-0 whitespace-nowrap">{action}</div>}
      </div>
      {children}
    </section>
  );
}

export function Chip({ children, tone = 'plain' }: { children: ReactNode; tone?: 'plain' | 'glass' | 'sand' | 'coral' }) {
  const t = {
    plain: 'bg-surface-2 text-ink-2',
    glass: 'bg-glass/15 text-glass',
    sand: 'bg-sand/15 text-sand',
    coral: 'bg-coral/15 text-coral',
  }[tone];
  return <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${t}`}>{children}</span>;
}
