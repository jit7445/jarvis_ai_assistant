import { type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes,
         useEffect, useId, useRef } from 'react';
import { LoaderCircle, X } from 'lucide-react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

const VARIANT: Record<Variant, string> = {
  primary: 'bg-accent text-accent-fg hover:opacity-90',
  secondary: 'border border-line-strong bg-surface text-fg hover:bg-surface-2',
  ghost: 'text-fg-muted hover:bg-surface-2 hover:text-fg',
  danger: 'text-bad hover:bg-bad/10',
};

export function Button({ variant = 'secondary', busy, children, className = '', ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean }) {
  return (
    <button {...rest} disabled={rest.disabled || busy}
            className={`inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-[13px] font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${VARIANT[variant]} ${className}`}>
      {busy && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
      {children}
    </button>
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-line bg-surface shadow-soft ${className}`}>{children}</div>;
}

export function SectionTitle({ title, hint, action }: { title: string; hint?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-4">
      <div>
        <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
        {hint && <p className="mt-0.5 text-[13px] text-fg-muted">{hint}</p>}
      </div>
      {action}
    </div>
  );
}

const FIELD = 'h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-[13.5px] text-fg outline-none transition placeholder:text-fg-subtle focus:border-accent/70 focus:ring-4 focus:ring-accent-soft disabled:opacity-60';

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-[12.5px] font-medium text-fg-muted">{label}</label>
      {children(id)}
      {hint && <p className="text-[12px] text-fg-subtle">{hint}</p>}
    </div>
  );
}

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${FIELD} ${props.className ?? ''}`} />;
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`${FIELD} pr-8 ${props.className ?? ''}`} />;
}

export function Badge({ tone = 'neutral', children }: { tone?: 'neutral' | 'ok' | 'warn' | 'bad' | 'accent'; children: ReactNode }) {
  const tones = {
    neutral: 'bg-surface-2 text-fg-muted', ok: 'bg-ok/12 text-ok', warn: 'bg-warn/12 text-warn',
    bad: 'bg-bad/12 text-bad', accent: 'bg-accent-soft text-accent',
  };
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-medium ${tones[tone]}`}>{children}</span>;
}

export function Notice({ tone, children }: { tone: 'ok' | 'bad'; children: ReactNode }) {
  return (
    <p role={tone === 'bad' ? 'alert' : 'status'}
       className={`rounded-lg px-3 py-2 text-[13px] ${tone === 'bad' ? 'bg-bad/10 text-bad' : 'bg-ok/10 text-ok'}`}>
      {children}
    </p>
  );
}

/** A native modal dialog: focus is trapped and Escape closes it without extra code. */
export function Dialog({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} onCancel={onClose}
            className="m-auto w-[min(560px,calc(100vw-2rem))] rounded-2xl border border-line-strong bg-surface p-0 text-fg shadow-soft backdrop:bg-black/50 backdrop:backdrop-blur-sm">
      {open && (
        <div className="rise">
          <header className="flex items-center justify-between border-b border-line px-5 py-3.5">
            <h2 className="text-[15px] font-semibold">{title}</h2>
            <button onClick={onClose} aria-label="Close" className="grid h-7 w-7 place-items-center rounded-md text-fg-subtle hover:bg-surface-2 hover:text-fg">
              <X className="h-4 w-4" />
            </button>
          </header>
          <div className="max-h-[70vh] overflow-y-auto p-5">{children}</div>
        </div>
      )}
    </dialog>
  );
}
