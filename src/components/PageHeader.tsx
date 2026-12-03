import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Icon } from './ui/Icon'

export function PageHeader({ title, subtitle, back, action }: { title: ReactNode; subtitle?: ReactNode; back?: boolean; action?: ReactNode }) {
  const nav = useNavigate()
  return (
    <div className="animate-rise mt-2 mb-5 flex items-end justify-between gap-3">
      <div className="min-w-0">
        {back && (
          <button onClick={() => nav(-1)} className="mb-2 -ml-1 flex h-11 items-center gap-1 pr-3 text-sm font-bold text-muted" aria-label="Volver">
            <Icon name="back" size={20} /> Volver
          </button>
        )}
        <h1 className="text-[32px] leading-[1.05] font-extrabold tracking-[-0.03em]">{title}</h1>
        {subtitle && <p className="mt-1.5 text-[15px] text-muted">{subtitle}</p>}
      </div>
      {action}
    </div>
  )
}
