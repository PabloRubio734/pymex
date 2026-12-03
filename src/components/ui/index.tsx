// Componentes base del sistema de diseño Pymex.
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react'
import { friendlyError } from '@/lib/errors'
import { categoryOf } from '@/lib/catalog'
import { moneyInputValue, parseMoneyInput } from '@/lib/format'
import { Icon } from './Icon'

// ---------------------------------------------------------------- Logo
export function Logo({ size = 40 }: { size?: number }) {
  const bar = size * 0.2
  return (
    <span className="inline-flex items-end gap-[0.32em] font-extrabold tracking-[-0.04em] text-cream" style={{ fontSize: size }} aria-label="Pymex">
      <span className="flex items-end gap-[0.09em] pb-[0.12em]" aria-hidden>
        {[0.45, 0.7, 1].map((h, i) => (
          <span key={i} className="block rounded-full bg-yellow" style={{ width: bar, height: size * 0.62 * h }} />
        ))}
      </span>
      <span className="leading-none">Pymex</span>
    </span>
  )
}

// ---------------------------------------------------------------- Botones
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { loading?: boolean; arrow?: boolean }

export function PrimaryButton({ children, loading, arrow, disabled, className = '', ...rest }: BtnProps) {
  return (
    <button className={`btn-primary ${className}`} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <Spinner dark /> : children}
      {!loading && arrow && <Icon name="arrow" size={22} strokeWidth={2.6} />}
    </button>
  )
}

export function SoftButton({ children, loading, className = '', ...rest }: BtnProps) {
  return (
    <button className={`btn-soft ${className}`} disabled={rest.disabled || loading} {...rest}>
      {loading ? <Spinner /> : children}
    </button>
  )
}

export function IconButton({ label, children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button aria-label={label} title={label} className={`grid h-12 w-12 place-items-center rounded-full bg-card-2 text-cream transition active:scale-95 active:bg-card-3 ${className}`} {...rest}>
      {children}
    </button>
  )
}

export function Spinner({ dark = false, size = 22 }: { dark?: boolean; size?: number }) {
  return (
    <span
      role="status"
      aria-label="Cargando"
      className={`inline-block animate-spin rounded-full border-[3px] ${dark ? 'border-ink/25 border-t-ink' : 'border-cream/20 border-t-yellow'}`}
      style={{ width: size, height: size }}
    />
  )
}

// ---------------------------------------------------------------- Formularios
export function Field({ label, hint, error, children, htmlFor }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={htmlFor} className="text-[15px] font-semibold text-cream">{label}</label>
      {children}
      {error ? <p className="text-sm font-medium text-red">{error}</p> : hint ? <p className="text-sm text-muted">{hint}</p> : null}
    </div>
  )
}

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`field ${props.className ?? ''}`} />
}

/** Campo de plata: teclado numérico, puntos de miles en vivo, sin decimales. */
export function MoneyInput({ value, onChange, id, placeholder = '0', autoFocus, ...rest }: {
  value: number | null; onChange: (n: number | null) => void; id?: string; placeholder?: string; autoFocus?: boolean
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-lg font-bold text-muted">$</span>
      <input
        id={id}
        inputMode="numeric"
        autoComplete="off"
        enterKeyHint="next"
        placeholder={placeholder}
        autoFocus={autoFocus}
        className="field tabular pl-9 text-lg font-bold"
        value={moneyInputValue(value)}
        onChange={(e) => onChange(parseMoneyInput(e.target.value))}
        {...rest}
      />
    </div>
  )
}

export function QtyInput({ value, onChange, id, ...rest }: { value: number | null; onChange: (n: number | null) => void; id?: string } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  return (
    <input
      id={id}
      inputMode="numeric"
      pattern="[0-9]*"
      autoComplete="off"
      className="field tabular text-lg font-bold"
      value={value ?? ''}
      onChange={(e) => {
        const d = e.target.value.replace(/[^\d]/g, '')
        onChange(d ? Math.min(Number(d), 99999) : null)
      }}
      {...rest}
    />
  )
}

// ---------------------------------------------------------------- Contador + / −
export function Stepper({ value, onChange, min = 0, max = 9999, size = 'md', label }: {
  value: number; onChange: (n: number) => void; min?: number; max?: number; size?: 'md' | 'lg'; label: string
}) {
  const [bump, setBump] = useState(0)
  const h = size === 'lg' ? 'h-14 w-14' : 'h-12 w-12'
  const set = (n: number) => {
    const v = Math.max(min, Math.min(max, n))
    if (v !== value) {
      onChange(v)
      setBump((b) => b + 1)
      if (navigator.vibrate) navigator.vibrate(8)
    }
  }
  return (
    <div className="flex items-center gap-1.5" role="group" aria-label={label}>
      <button type="button" aria-label={`Quitar uno de ${label}`} onClick={() => set(value - 1)} disabled={value <= min}
        className={`${h} grid place-items-center rounded-full bg-card-2 text-cream transition active:scale-90 disabled:opacity-30`}>
        <Icon name="minus" size={22} strokeWidth={2.6} />
      </button>
      <span key={bump} className={`tabular min-w-[2.2ch] text-center text-xl font-extrabold ${bump ? 'animate-bump' : ''} ${value > 0 ? 'text-cream' : 'text-faint'}`} aria-live="polite">
        {value}
      </span>
      <button type="button" aria-label={`Agregar uno de ${label}`} onClick={() => set(value + 1)} disabled={value >= max}
        className={`${h} grid place-items-center rounded-full bg-yellow text-ink shadow-[0_3px_0_0_var(--color-yellow-dark)] transition active:translate-y-[2px] active:shadow-none disabled:opacity-30`}>
        <Icon name="plus" size={22} strokeWidth={2.8} />
      </button>
    </div>
  )
}

// ---------------------------------------------------------------- Estados
export function LoadingBlock({ rows = 3 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3" aria-busy="true" aria-label="Cargando">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="skeleton h-20" style={{ animationDelay: `${i * 120}ms` }} />
      ))}
    </div>
  )
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="card animate-fade flex flex-col items-center gap-3 px-6 py-8 text-center" role="alert">
      <span className="text-4xl" aria-hidden>😕</span>
      <p className="text-lg font-bold">No pudimos cargar esto</p>
      <p className="text-muted">{friendlyError(error)}</p>
      {onRetry && (
        <SoftButton onClick={onRetry} className="mt-2">
          <Icon name="refresh" size={20} /> Intentar de nuevo
        </SoftButton>
      )}
    </div>
  )
}

export function EmptyState({ emoji = '🛒', title, text, children }: { emoji?: string; title: string; text?: ReactNode; children?: ReactNode }) {
  return (
    <div className="card animate-rise flex flex-col items-center gap-3 px-6 py-9 text-center">
      <span className="grid h-20 w-20 place-items-center rounded-full bg-yellow-soft text-4xl" aria-hidden>{emoji}</span>
      <p className="text-xl font-extrabold tracking-tight">{title}</p>
      {text && <p className="max-w-[30ch] text-muted">{text}</p>}
      {children && <div className="mt-2 flex w-full flex-col gap-3">{children}</div>}
    </div>
  )
}

// ---------------------------------------------------------------- Varios
export function CategoryEmoji({ categoria, size = 44 }: { categoria: string; size?: number }) {
  const c = categoryOf(categoria)
  return (
    <span className="grid shrink-0 place-items-center rounded-2xl" style={{ width: size, height: size, background: c.tint + '22', fontSize: size * 0.5 }} aria-hidden>
      {c.emoji}
    </span>
  )
}

export function Badge({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'yellow' | 'green' | 'red' | 'blue' }) {
  const tones = {
    muted: 'bg-card-2 text-muted',
    yellow: 'bg-yellow-soft text-yellow',
    green: 'bg-green-soft text-green',
    red: 'bg-red-soft text-red',
    blue: 'bg-[rgb(124_196_255/0.12)] text-blue',
  }
  return <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${tones[tone]}`}>{children}</span>
}

export function DemoBadge() {
  return <Badge tone="blue">Dato de ejemplo</Badge>
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mt-2 mb-1 flex items-center justify-between gap-3">
      <h2 className="text-lg font-extrabold tracking-tight">{children}</h2>
      {action}
    </div>
  )
}

export function Segmented<T extends string>({ options, value, onChange, label }: { options: Array<{ id: T; label: string }>; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 rounded-full bg-card p-1">
      {options.map((o) => (
        <button key={o.id} role="tab" aria-selected={value === o.id} onClick={() => onChange(o.id)}
          className={`min-h-11 flex-1 rounded-full px-3 text-[15px] font-bold transition ${value === o.id ? 'bg-yellow text-ink' : 'text-muted'}`}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- Hoja inferior (modal)
export function Sheet({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode }) {
  const titleId = useId()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    ref.current?.focus()
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <button aria-label="Cerrar" className="animate-fade absolute inset-0 bg-black/70 backdrop-blur-[2px]" onClick={onClose} />
      <div ref={ref} tabIndex={-1} className="animate-sheet relative flex max-h-[92dvh] w-full max-w-[480px] flex-col rounded-t-[28px] border-t border-line bg-card outline-none">
        <div className="mx-auto mt-3 h-1.5 w-10 rounded-full bg-card-3" aria-hidden />
        <div className="flex items-center justify-between gap-3 px-5 pt-3 pb-2">
          <h2 id={titleId} className="text-xl font-extrabold tracking-tight">{title}</h2>
          <IconButton label="Cerrar" onClick={onClose}><Icon name="close" size={20} /></IconButton>
        </div>
        <div className="overflow-y-auto px-5 pb-4">{children}</div>
        {footer && <div className="safe-bottom border-t border-line px-5 pt-3 pb-4">{footer}</div>}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Confirmación animada
export function SuccessBurst({ title, subtitle, onDone }: { title: string; subtitle?: string; onDone: () => void }) {
  useEffect(() => {
    if (navigator.vibrate) navigator.vibrate([12, 40, 18])
    const t = setTimeout(onDone, 1500)
    return () => clearTimeout(t)
  }, [onDone])
  return (
    <div className="animate-fade fixed inset-0 z-[70] grid place-items-center bg-ink/85 backdrop-blur-sm" role="status" onClick={onDone}>
      <div className="flex flex-col items-center gap-4 text-center">
        <div className="relative">
          {Array.from({ length: 10 }).map((_, i) => (
            <span key={i} className="absolute top-1/2 left-1/2 h-2.5 w-2.5 rounded-full bg-yellow"
              style={{ transform: `rotate(${i * 36}deg) translateY(-78px)`, opacity: 0.9, animation: `pop 600ms ${i * 25}ms cubic-bezier(.2,1.4,.4,1) both` }} />
          ))}
          <div className="animate-pop grid h-28 w-28 place-items-center rounded-full bg-yellow text-ink shadow-[0_8px_0_0_var(--color-yellow-dark),0_24px_60px_-10px_rgb(255_194_46/0.6)]">
            <Icon name="check" size={60} strokeWidth={3} />
          </div>
        </div>
        <p className="animate-rise text-3xl font-extrabold tracking-tight" style={{ animationDelay: '120ms' }}>{title}</p>
        {subtitle && <p className="animate-rise text-lg text-muted" style={{ animationDelay: '200ms' }}>{subtitle}</p>}
      </div>
    </div>
  )
}

export function Stat({ label, value, tone = 'cream', sub }: { label: string; value: ReactNode; tone?: 'cream' | 'yellow' | 'green' | 'red'; sub?: ReactNode }) {
  const color = { cream: 'text-cream', yellow: 'text-yellow', green: 'text-green', red: 'text-red' }[tone]
  return (
    <div className="card flex flex-col gap-1 p-4">
      <span className="text-sm font-semibold text-muted">{label}</span>
      <span className={`tabular text-2xl font-extrabold tracking-tight ${color}`}>{value}</span>
      {sub && <span className="text-xs text-muted">{sub}</span>}
    </div>
  )
}
