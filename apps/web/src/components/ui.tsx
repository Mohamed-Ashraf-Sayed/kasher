'use client';

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, ComponentType, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';
import { BRAND } from '@/lib/format';
import { Check, LoaderCircle, Search, TriangleAlert, X } from 'lucide-react';

const cx = (...classes: (string | false | null | undefined)[]) => classes.filter(Boolean).join(' ');
export { cx };

type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger';

const buttonStyles: Record<ButtonVariant, string> = {
  primary: 'bg-denim text-white hover:bg-denim-strong',
  secondary: 'bg-surface text-ink border border-line-strong hover:bg-subtle',
  quiet: 'text-ink hover:bg-denim-soft',
  danger: 'bg-surface text-selvedge border border-selvedge/25 hover:bg-selvedge-soft',
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'sm' | 'md' | 'lg';
  busy?: boolean;
}

export function Button({ variant = 'secondary', size = 'md', busy, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      disabled={disabled || busy}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-tag font-medium whitespace-nowrap transition-colors',
        'disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none',
        size === 'sm' && 'h-8 px-3 text-[13.5px]',
        size === 'md' && 'h-10 px-4 text-sm',
        size === 'lg' && 'h-12 px-5 text-base font-semibold',
        buttonStyles[variant],
        className,
      )}
      {...rest}
    >
      {busy && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

const fieldBox =
  'h-10 w-full rounded-tag border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-faint focus:border-denim focus:outline-none focus:ring-[3px] focus:ring-denim/15 disabled:bg-subtle disabled:text-muted';

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13.5px] font-medium text-body">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-xs leading-relaxed text-muted">{hint}</span>}
    </label>
  );
}

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx(fieldBox, className)} {...rest} />;
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cx(fieldBox, className)} {...rest}>
      {children}
    </select>
  );
}

type Tone = 'neutral' | 'denim' | 'ok' | 'warn' | 'alert';

const tones: Record<Tone, string> = {
  neutral: 'bg-subtle text-body ring-line-strong',
  denim: 'bg-denim-soft text-denim-strong ring-denim/20',
  ok: 'bg-ok-soft text-ok ring-ok/20',
  warn: 'bg-warn-soft text-warn ring-warn/25',
  alert: 'bg-selvedge-soft text-selvedge ring-selvedge/20',
};

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-[6px] px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset', tones[tone])}>
      {children}
    </span>
  );
}

export function Swatch({ hex, size = 14 }: { hex: string | null; size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-block shrink-0 rounded-full border border-ink/15"
      style={{ width: size, height: size, background: hex ?? '#c9ced8' }}
    />
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3 pt-2">
      <div className="min-w-0">
        <h1 className="text-[22px] font-bold text-ink">{title}</h1>
        {description && <p className="mt-0.5 max-w-[72ch] text-[14px] text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** A headline number in a white card: icon in a circle, label, value, and a line under it. */
export function StatCard({
  icon: Icon,
  label,
  value,
  footer,
  accent,
  tone,
}: {
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
  label: string;
  value: ReactNode;
  footer?: ReactNode;
  accent?: boolean;
  tone?: 'warn' | 'alert';
}) {
  return (
    <article className="rounded-card bg-surface p-5 shadow-xs">
      <div className="flex items-center gap-3">
        <span
          className={cx(
            'flex size-9 shrink-0 items-center justify-center rounded-tag',
            accent ? 'bg-denim text-white' : tone === 'alert' ? 'bg-selvedge-soft text-selvedge' : tone === 'warn' ? 'bg-warn-soft text-warn' : 'bg-subtle text-ink',
          )}
        >
          <Icon className="size-5" strokeWidth={1.8} />
        </span>
        <h3 className="flex-1 text-[14px] font-medium text-body">{label}</h3>
      </div>
      <p className="num mt-4 text-[28px] leading-9 font-bold text-ink">{value}</p>
      {footer && <div className="mt-2 text-[13.5px] text-muted">{footer}</div>}
    </article>
  );
}

export function StatGrid({ children }: { children: ReactNode }) {
  return <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">{children}</div>;
}

/** Search box styled for toolbars. */
export function SearchField({ value, onChange, placeholder, label, className }: { value: string; onChange: (value: string) => void; placeholder: string; label: string; className?: string }) {
  return (
    <label className={cx('flex h-10 items-center gap-2 rounded-tag border border-line-strong bg-surface px-3 text-muted focus-within:border-denim focus-within:ring-[3px] focus-within:ring-denim/15', className)}>
      <Search className="size-[18px] shrink-0" aria-hidden />
      <input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} aria-label={label} className="w-full min-w-0 bg-transparent text-[14px] text-ink placeholder:text-muted focus:outline-none" />
    </label>
  );
}

/** A white card whose top is a grey toolbar: title on one side, search and filters on the other. */
export function TableCard({ title, tools, children, className }: { title: string; tools?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('rounded-card bg-surface p-3 shadow-xs sm:p-4', className)}>
      <div className="flex flex-wrap items-center gap-2 border-b border-line pb-3 sm:gap-3">
        <h2 className="me-auto ps-1 text-[16px] font-bold text-ink">{title}</h2>
        {tools}
      </div>
      <div className="mt-2">{children}</div>
    </section>
  );
}

/** Table styling shared by every list: a soft grey header row and hairline rows. */
export const table = {
  wrap: 'overflow-x-auto',
  table: 'w-full border-separate border-spacing-0 text-[14px]',
  headRow: 'bg-subtle',
  th: 'border-b border-line-strong px-4 py-2.5 text-start text-[13px] font-semibold whitespace-nowrap text-muted',
  row: 'cursor-pointer transition-colors hover:bg-hover',
  td: 'border-b border-line px-4 py-3 align-middle',
};

export function Panel({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cx('overflow-hidden rounded-card bg-surface shadow-xs', className)}>{children}</section>;
}

/** Title row of a panel, with an optional action on the far side. */
export function PanelHeader({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-6 pt-5 pb-3">
      <div className="min-w-0">
        <h2 className="text-[16px] font-bold text-ink">{title}</h2>
        {hint && <p className="text-[13px] text-muted">{hint}</p>}
      </div>
      {action}
    </div>
  );
}

export function Empty({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="px-6 py-12 text-center">
      <p className="text-sm font-semibold text-ink">{title}</p>
      {hint && <p className="mx-auto mt-1 max-w-[46ch] text-sm text-muted">{hint}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Loading() {
  return (
    <div className="flex items-center justify-center gap-2 py-14 text-sm text-muted" role="status">
      <LoaderCircle className="size-4 animate-spin" aria-hidden />
      جاري التحميل
    </div>
  );
}

export function ErrorNote({ message }: { message: string }) {
  return (
    <p role="alert" className="flex items-start gap-2 rounded-tag bg-selvedge-soft px-3 py-2.5 text-sm text-selvedge ring-1 ring-selvedge/15 ring-inset">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      {message}
    </p>
  );
}

interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}

export function Modal({ title, onClose, children, footer, wide }: ModalProps) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);

  // Read through a ref: callers pass a new function on every render, and re-running the effect below on each one
  // took the focus back to the panel, so a field inside lost the cursor after a single typed character.
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && close.current();
    document.addEventListener('keydown', onKey);
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
      previous?.focus();
    };
  }, []);

  return (
    <div className="animate-fade fixed inset-0 z-40 flex items-end justify-center bg-ink/55 p-0 sm:items-center sm:p-6" onMouseDown={onClose}>
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onMouseDown={(event) => event.stopPropagation()}
        className={cx(
          'animate-rise flex max-h-[92dvh] w-full flex-col rounded-t-[16px] bg-surface shadow-lift outline-none sm:rounded-[10px]',
          wide ? 'sm:max-w-4xl' : 'sm:max-w-lg',
        )}
      >
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <h2 id={titleId} className="text-[17px] font-bold">
            {title}
          </h2>
          <button type="button" onClick={onClose} aria-label="إغلاق" className="rounded-tag p-1.5 text-muted hover:bg-canvas hover:text-ink">
            <X className="size-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-6 py-5">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 rounded-b-[14px] border-t border-line bg-subtle px-6 py-3.5">{footer}</div>}
      </div>
    </div>
  );
}

interface Toast {
  id: number;
  message: string;
  kind: 'ok' | 'error';
}

const ToastContext = createContext<(message: string, kind?: Toast['kind']) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const notify = useCallback((message: string, kind: Toast['kind'] = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current, { id, message, kind }]);
    setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), kind === 'error' ? 6000 : 3200);
  }, []);

  return (
    <ToastContext.Provider value={notify}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-20 z-50 lg:bottom-5 flex flex-col items-center gap-2 px-4" aria-live="polite">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={cx(
              'animate-rise pointer-events-auto flex items-center gap-2 rounded-lg px-3.5 py-2.5 text-sm font-medium text-white shadow-lift',
              toast.kind === 'ok' ? 'bg-denim-deep' : 'bg-selvedge',
            )}
          >
            {toast.kind === 'ok' ? <Check className="size-4" aria-hidden /> : <TriangleAlert className="size-4" aria-hidden />}
            {toast.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/** Run an async action with a busy flag and error toast. */
export function useAction() {
  const notify = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async <T,>(action: () => Promise<T>, success?: string): Promise<T | undefined> => {
      setBusy(true);
      try {
        const result = await action();
        if (success) notify(success);
        return result;
      } catch (error) {
        notify(error instanceof Error ? error.message : 'حصل خطأ غير متوقع', 'error');
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [notify],
  );
  return { busy, run };
}

/** The shop's wordmark. One place, so the brand is drawn the same everywhere. */
export function Wordmark({ className }: { className?: string }) {
  return <span dir="ltr" className={cx('font-black tracking-[0.08em] whitespace-nowrap', className)}>{BRAND}</span>;
}

/** The mark used beside the wordmark and as the app icon: the V cut like a collar, ink on white or white on ink. */
export function BrandMark({ className, invert }: { className?: string; invert?: boolean }) {
  return (
    <span className={cx('inline-flex items-center justify-center rounded-[8px]', invert ? 'bg-white text-ink' : 'bg-denim text-white', className)} aria-hidden>
      <svg viewBox="0 0 24 24" className="size-[58%]" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="square" strokeLinejoin="miter">
        <path d="M5 6l7 13 7-13" />
      </svg>
    </span>
  );
}

/** Filter/section switch: a segmented control, the selected segment filled in ink. */
export function Tabs<T extends string>({ value, onChange, items, label }: { value: T; onChange: (value: T) => void; items: { value: T; label: string; count?: number }[]; label?: string }) {
  return (
    <div className="inline-flex max-w-full gap-0.5 overflow-x-auto rounded-[10px] border border-line-strong bg-surface p-[3px]" role="tablist" aria-label={label}>
      {items.map((item) => {
        const active = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.value)}
            className={cx(
              'flex h-8 shrink-0 items-center gap-1.5 rounded-[7px] px-3.5 text-[13.5px] font-medium whitespace-nowrap transition-colors',
              active ? 'bg-denim text-white' : 'text-body hover:bg-hover',
            )}
          >
            {item.label}
            {item.count !== undefined && (
              <span className={cx('num rounded-[5px] px-1.5 text-[12px] leading-[18px]', active ? 'bg-white/20 text-white' : 'bg-hover text-muted')}>{item.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
