import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useStore } from '@/app/session'
import { PageHeader } from '@/components/PageHeader'
import { CategoryEmoji, EmptyState, ErrorState, LoadingBlock, SectionTitle, Stat } from '@/components/ui'
import { Icon } from '@/components/ui/Icon'
import { categoryOf } from '@/lib/catalog'
import { cop, formatDate, num, pct } from '@/lib/format'
import { useAsync } from '@/lib/useAsync'
import { deterministicMonthSummary, monthName } from '@shared/summary.ts'
import type { Closure } from '@/data/types'

export default function Closures() {
  const { api, store } = useStore()
  const [params, setParams] = useSearchParams()
  const closures = useAsync(async () => {
    await api.ensureClosures(store.id).catch(() => undefined)
    return api.closures(store.id)
  }, [store.id])
  const [picker, setPicker] = useState(false)

  const list = closures.data ?? []
  const wanted = params.get('mes')
  const current: Closure | undefined = useMemo(() => list.find((c) => c.mes.startsWith(wanted ?? '')) ?? list[0], [list, wanted])

  useEffect(() => setPicker(false), [wanted])

  if (closures.loading && !closures.data) return <><PageHeader title="Cierres de mes" /><LoadingBlock rows={4} /></>
  if (closures.error != null && !closures.data) return <><PageHeader title="Cierres de mes" /><ErrorState error={closures.error} onRetry={closures.reload} /></>
  if (!current) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader back title="Cierres de mes" />
        <EmptyState emoji="📅" title="Tu primer cierre llega el día 1" text="Cada primero de mes, a las 12:05 de la madrugada, Pymex cierra el mes anterior y te muestra cómo te fue." />
        <CurrentMonth />
      </div>
    )
  }

  const mesLabel = monthName(current.mes)
  const year = current.mes.slice(0, 4)
  const varPct = current.variacion_pct === null ? null : Number(current.variacion_pct)
  const maxCat = Math.max(1, ...current.por_categoria.map((c) => c.ventas))

  return (
    <div className="flex flex-col gap-4">
      <div className="relative">
        <PageHeader back title={<>Se acabó <span className="text-yellow">{mesLabel}</span></>} subtitle={`Cierre de ${mesLabel} ${year}`} />
        <button onClick={() => setPicker((p) => !p)} aria-expanded={picker}
          className="absolute top-0 right-0 flex min-h-11 items-center gap-1.5 rounded-full bg-card-2 px-4 text-sm font-bold">
          <Icon name="calendar" size={18} /> Meses
        </button>
        {picker && (
          <ul className="animate-rise absolute top-12 right-0 z-10 w-52 overflow-hidden rounded-2xl border border-line bg-card-2 shadow-2xl" role="listbox" aria-label="Meses anteriores">
            {list.map((c) => (
              <li key={c.id}>
                <button role="option" aria-selected={c.id === current.id} onClick={() => setParams({ mes: c.mes.slice(0, 7) })}
                  className={`flex min-h-12 w-full items-center justify-between px-4 text-left font-semibold capitalize ${c.id === current.id ? 'text-yellow' : ''}`}>
                  {monthName(c.mes)} {c.mes.slice(0, 4)} {c.id === current.id && <Icon name="check" size={18} />}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <section className="card relative overflow-clip p-5">
        <div className="pointer-events-none absolute -top-20 -right-10 h-48 w-48 rounded-full bg-yellow/10 blur-2xl" aria-hidden />
        <p className="text-sm font-bold tracking-wide text-muted uppercase">Ventas del mes</p>
        <p className="tabular text-[42px] leading-none font-extrabold tracking-[-0.04em] text-yellow">{cop(current.ventas)}</p>
        {varPct !== null && (
          <p className={`mt-2 font-bold ${varPct >= 0 ? 'text-green' : 'text-red'}`}>{varPct >= 0 ? '▲' : '▼'} {pct(Math.abs(varPct))} vs. mes anterior ({cop(current.ventas_mes_anterior)})</p>
        )}
      </section>

      <div className="grid grid-cols-2 gap-3">
        <Stat label="Ganancia" value={cop(current.ganancia)} tone="green" sub={`Margen ${pct(current.margen)}`} />
        <Stat label="Ticket promedio" value={cop(current.ticket_promedio)} sub={`${num(current.num_ventas)} ventas`} />
        <Stat label="Inversión en mercancía" value={cop(current.inversion)} />
        <Stat label="Mejor día" value={current.mejor_dia ? formatDate(current.mejor_dia, { weekday: 'short', day: 'numeric' }) : '—'} sub={current.mejor_dia_ventas ? cop(current.mejor_dia_ventas) : undefined} />
      </div>

      <section className="card p-5">
        <div className="flex items-center gap-3">
          <img src="/img/tendero-cara.webp" alt="" className="h-11 w-11 rounded-full border-2 border-yellow object-cover" />
          <p className="flex-1 font-extrabold">Resumen del mes</p>
        </div>
        <p className="mt-3 text-[15px] leading-relaxed whitespace-pre-line text-cream">{deterministicMonthSummary(current)}</p>
      </section>

      {current.top_productos.length > 0 && (
        <section>
          <SectionTitle>🏆 Lo que más se vendió</SectionTitle>
          <ol className="card divide-y divide-line">
            {current.top_productos.map((p, i) => (
              <li key={p.nombre} className="flex items-center gap-3 p-3">
                <span className="w-6 text-center text-lg font-extrabold text-yellow">{i + 1}</span>
                <span className="flex-1 truncate font-semibold">{p.nombre}</span>
                <span className="tabular text-sm text-muted">{num(p.unidades)} u · {cop(p.ventas)}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {current.por_categoria.length > 0 && (
        <section>
          <SectionTitle>Ventas por categoría</SectionTitle>
          <ul className="card flex flex-col gap-3 p-4">
            {current.por_categoria.map((c) => (
              <li key={c.categoria} className="flex items-center gap-3">
                <CategoryEmoji categoria={c.categoria} size={34} />
                <div className="min-w-0 flex-1">
                  <div className="flex justify-between text-sm"><span className="font-semibold">{categoryOf(c.categoria).label}</span><span className="tabular text-muted">{cop(c.ventas)}</span></div>
                  <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-card-2">
                    <div className="h-full rounded-full bg-yellow" style={{ width: `${Math.max(3, (c.ventas / maxCat) * 100)}%` }} />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {current.sin_salida.length > 0 && (
        <section>
          <SectionTitle>😴 No salieron este mes</SectionTitle>
          <ul className="card divide-y divide-line">
            {current.sin_salida.map((p) => (
              <li key={p.nombre} className="flex items-center justify-between gap-3 p-3"><span className="truncate">{p.nombre}</span><span className="text-sm text-muted">{p.stock} en bodega</span></li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

/** Mes en curso (parcial), calculado en SQL, para cuando aún no hay cierres. */
function CurrentMonth() {
  const { api, store } = useStore()
  const m = useAsync(() => api.currentMonth(store.id), [store.id])
  if (m.loading && !m.data) return <LoadingBlock rows={2} />
  if (m.error != null && !m.data) return <ErrorState error={m.error} onRetry={m.reload} />
  if (!m.data) return null
  return (
    <section className="card p-5">
      <p className="text-sm font-bold tracking-wide text-muted uppercase">Así va {monthName(m.data.mes)}</p>
      <p className="tabular mt-1 text-[34px] leading-none font-extrabold text-yellow">{cop(m.data.ventas)}</p>
      <p className="mt-3 text-[15px] leading-relaxed">{deterministicMonthSummary({ ...m.data, parcial: true })}</p>
    </section>
  )
}
