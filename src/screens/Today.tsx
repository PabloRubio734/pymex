import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useStore } from '@/app/session'
import { useToast } from '@/app/toast'
import { Badge, CategoryEmoji, EmptyState, ErrorState, LoadingBlock, PrimaryButton, SectionTitle, Segmented, SoftButton, Spinner } from '@/components/ui'
import { Icon, type IconName } from '@/components/ui/Icon'
import { cop, formatTime, greeting, longToday, num, pct } from '@/lib/format'
import { friendlyError } from '@/lib/errors'
import { useAsync } from '@/lib/useAsync'
import type { PeriodSummary, RadarItem } from '@/data/types'
import { isCodeSaved } from '@/components/RecoveryCode'

export default function Today() {
  const { api, store } = useStore()
  const nav = useNavigate()
  const toast = useToast()
  const summary = useAsync(() => api.today(store.id), [store.id])
  const recent = useAsync(() => api.recentSales(store.id, 5), [store.id])
  const radar = useAsync(() => api.radar(store.id), [store.id])
  const [periodo, setPeriodo] = useState<PeriodSummary['periodo']>('hoy')
  const period = useAsync(() => api.period(store.id, periodo), [store.id, periodo])
  const [codeSaved] = useState(() => isCodeSaved(store.id))
  const [demoBusy, setDemoBusy] = useState<'load' | 'clear' | null>(null)

  const reloadAll = async () => {
    await Promise.all([summary.reload(), recent.reload(), radar.reload(), period.reload()])
  }

  const loadDemo = async () => {
    setDemoBusy('load')
    try {
      const r = await api.loadDemo(store.id)
      toast(`Cargamos ${r.productos} productos y ${num(r.ventas)} ventas de ejemplo`)
      await reloadAll()
    } catch (e) {
      toast(friendlyError(e), 'error')
    } finally {
      setDemoBusy(null)
    }
  }
  const clearDemo = async () => {
    setDemoBusy('clear')
    try {
      await api.clearDemo(store.id)
      toast('Borramos los datos de ejemplo')
      await reloadAll()
    } catch (e) {
      toast(friendlyError(e), 'error')
    } finally {
      setDemoBusy(null)
    }
  }

  const s = summary.data

  return (
    <div className="flex flex-col gap-4">
      <div className="animate-rise mt-2">
        <p className="text-[15px] font-semibold text-muted">{longToday()}</p>
        <h1 className="mt-1 text-[32px] leading-[1.05] font-extrabold tracking-[-0.03em]">{greeting()} 👋</h1>
      </div>

      {summary.loading && !s && <LoadingBlock rows={3} />}
      {summary.error != null && !s && <ErrorState error={summary.error} onRetry={summary.reload} />}

      {s && !s.has_products && (
        <EmptyState emoji="🏪" title="Tu tienda está lista" text="Empieza agregando los productos que vendes. En un minuto verás tus ventas y ganancias aquí.">
          <PrimaryButton arrow onClick={() => nav('/agregar')}>Agregar mi primer producto</PrimaryButton>
          <SoftButton onClick={() => nav('/importar')}><Icon name="upload" size={20} /> Importar ventas de mi caja</SoftButton>
          <div className="mt-3 rounded-2xl bg-card-2 p-4 text-left">
            <p className="font-bold">¿Quieres ver cómo funciona primero?</p>
            <p className="mt-1 text-sm text-muted">Cargamos una tienda de ejemplo con dos meses de ventas inventadas. Quedan marcadas como «ejemplo» y las borras con un toque.</p>
            <SoftButton className="mt-3 w-full !bg-card-3" onClick={loadDemo} loading={demoBusy === 'load'}>Cargar datos de ejemplo</SoftButton>
          </div>
        </EmptyState>
      )}

      {s && s.has_products && (
        <>
          {!codeSaved && (
            <button onClick={() => window.dispatchEvent(new Event('pymex:recovery'))}
              className="animate-rise flex items-center gap-3 rounded-2xl border border-yellow/40 bg-yellow-soft p-4 text-left">
              <span className="text-2xl" aria-hidden>🔑</span>
              <span className="flex-1"><span className="block font-extrabold text-yellow">Guarda tu código de recuperación</span><span className="block text-sm text-muted">Lo necesitas para entrar desde otro celular.</span></span>
              <Icon name="chevron" size={20} className="text-yellow" />
            </button>
          )}

          {s.has_demo && (
            <div className="animate-rise flex items-center gap-3 rounded-2xl bg-[rgb(124_196_255/0.1)] p-3 pl-4">
              <p className="flex-1 text-sm font-semibold text-blue">Estás viendo datos de ejemplo, no ventas reales.</p>
              <button onClick={clearDemo} disabled={demoBusy !== null} className="min-h-11 rounded-full bg-card-2 px-4 text-sm font-bold text-cream">
                {demoBusy === 'clear' ? <Spinner size={18} /> : 'Borrar'}
              </button>
            </div>
          )}

          {s.avisos.map((a) => (
            <button key={a.id} onClick={async () => { await api.markRead(store.id, a.id).catch(() => undefined); if (a.link) nav(a.link); else void summary.reload() }}
              className="animate-rise flex items-center gap-3 rounded-2xl bg-yellow p-4 text-left text-ink shadow-[0_5px_0_0_var(--color-yellow-dark)] active:translate-y-[3px] active:shadow-none">
              <span className="text-2xl" aria-hidden>{a.tipo === 'cierre' ? '📅' : a.tipo === 'seguridad' ? '🔐' : '🔔'}</span>
              <span className="flex-1"><span className="block text-lg font-extrabold">{a.titulo}</span>{a.cuerpo && <span className="block text-sm font-semibold opacity-75">{a.cuerpo}</span>}</span>
              <Icon name="arrow" size={22} strokeWidth={2.6} />
            </button>
          ))}

          <PeriodCard periodo={periodo} setPeriodo={setPeriodo} data={period.data} loading={period.loading} error={period.error} reload={period.reload} />

          <div className="animate-rise grid grid-cols-4 gap-2" style={{ animationDelay: '60ms' }}>
            <QuickAction to="/vender" icon="sell" label="Vender" primary />
            <QuickAction to="/escanear" icon="scan" label="Escanear" />
            <QuickAction to="/agregar" icon="plus" label="Agregar" />
            <QuickAction to="/vender?modo=cierre" icon="check" label="Cierre del día" />
          </div>

          {s.poco_stock.length > 0 && (
            <section>
              <SectionTitle action={<Link to="/inventario?filtro=poco" className="inline-flex min-h-11 items-center px-1 text-sm font-bold text-yellow">Ver todo</Link>}>
                ⚠️ Se está acabando
              </SectionTitle>
              <ul className="card divide-y divide-line">
                {s.poco_stock.slice(0, 4).map((p) => (
                  <li key={p.id} className="flex items-center gap-3 p-3">
                    <CategoryEmoji categoria={p.categoria} size={40} />
                    <span className="flex-1 truncate font-semibold">{p.nombre}</span>
                    <Badge tone={p.stock === 0 ? 'red' : 'yellow'}>{p.stock === 0 ? 'Agotado' : `Quedan ${p.stock}`}</Badge>
                  </li>
                ))}
              </ul>
              <Link to="/pedir" className="mt-2 flex min-h-12 items-center justify-center gap-2 rounded-full bg-card-2 font-bold active:bg-card-3">
                <Icon name="truck" size={20} /> Ver pedido recomendado
              </Link>
            </section>
          )}

          {radar.data && radar.data.some((r) => r.unidades_30 > 0) && <RadarPreview items={radar.data} />}

          <section>
            <SectionTitle>Últimas ventas</SectionTitle>
            {recent.loading && !recent.data && <LoadingBlock rows={2} />}
            {recent.error != null && !recent.data && <ErrorState error={recent.error} onRetry={recent.reload} />}
            {recent.data && recent.data.length === 0 && (
              <p className="card p-5 text-center text-muted">Todavía no hay ventas hoy. ¡La primera siempre trae suerte! 🍀</p>
            )}
            {recent.data && recent.data.length > 0 && (
              <ul className="card divide-y divide-line">
                {recent.data.map((v) => (
                  <li key={v.id} className="flex items-center gap-3 p-3">
                    <span className="tabular w-16 shrink-0 text-sm text-muted">{formatTime(v.created_at)}</span>
                    <span className="min-w-0 flex-1 truncate text-[15px]">{(v.items ?? []).map((i) => `${i.cantidad} ${i.nombre}`).join(', ')}</span>
                    <span className={`tabular font-bold ${v.total < 0 ? 'text-red' : ''}`}>{cop(v.total)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  )
}

function MiniStat({ label, value, tone = 'text-cream', sub }: { label: string; value: string; tone?: string; sub?: string }) {
  return (
    <div className="min-w-0">
      <p className="truncate text-xs font-semibold text-muted">{label}</p>
      <p className={`tabular truncate text-[17px] font-extrabold ${tone}`}>{value}</p>
      {sub && <p className="truncate text-[11px] text-faint">{sub}</p>}
    </div>
  )
}

function QuickAction({ to, icon, label, primary }: { to: string; icon: IconName; label: string; primary?: boolean }) {
  return (
    <Link to={to} className={`flex min-h-[84px] flex-col items-center justify-center gap-2 rounded-2xl text-center text-[13px] leading-tight font-bold transition active:scale-95 ${primary ? 'bg-yellow text-ink shadow-[0_4px_0_0_var(--color-yellow-dark)]' : 'card'}`}>
      <Icon name={icon} size={24} strokeWidth={2.3} />
      {label}
    </Link>
  )
}

export const RADAR_STYLE: Record<RadarItem['etiqueta'], { label: string; emoji: string; tone: 'yellow' | 'green' | 'muted' | 'red' }> = {
  estrella: { label: 'Estrella', emoji: '⭐', tone: 'yellow' },
  bien: { label: 'Bien', emoji: '👍', tone: 'green' },
  lento: { label: 'Lento', emoji: '🐢', tone: 'muted' },
  dormido: { label: 'Dormido', emoji: '😴', tone: 'red' },
}

function RadarPreview({ items }: { items: RadarItem[] }) {
  const stars = items.filter((i) => i.etiqueta === 'estrella').slice(0, 3)
  const agotan = items.filter((i) => i.se_agota).slice(0, 3)
  const dormidos = items.filter((i) => i.etiqueta === 'dormido' && i.stock > 0).slice(0, 3)
  return (
    <section>
      <SectionTitle action={<Link to="/inventario?vista=radar" className="inline-flex min-h-11 items-center px-1 text-sm font-bold text-yellow">Radar completo</Link>}>📡 Radar de productos</SectionTitle>
      <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1">
        <RadarCard title="Los que más salen" emoji="⭐" items={stars.map((i) => `${i.nombre} · ${num(i.unidades_30)} en 30 días`)} />
        <RadarCard title="Se agotan pronto" emoji="⏳" items={agotan.map((i) => `${i.nombre} · ${i.dias_para_agotarse ?? 0} día(s)`)} />
        <RadarCard title="Dormidos" emoji="😴" items={dormidos.map((i) => `${i.nombre} · ${i.dias_sin_venta === null ? 'nunca vendido' : i.dias_sin_venta + ' días sin venta'}`)} />
      </div>
    </section>
  )
}

function RadarCard({ title, emoji, items }: { title: string; emoji: string; items: string[] }) {
  return (
    <div className="card w-[78%] shrink-0 p-4">
      <p className="font-extrabold"><span aria-hidden>{emoji}</span> {title}</p>
      {items.length === 0 ? <p className="mt-2 text-sm text-muted">Nada por ahora 👌</p> : (
        <ul className="mt-2 flex flex-col gap-1.5 text-[14px] text-muted">
          {items.map((t) => <li key={t} className="truncate">{t}</li>)}
        </ul>
      )}
    </div>
  )
}

const PERIOD_LABEL: Record<PeriodSummary['periodo'], { titulo: string; anterior: string }> = {
  hoy: { titulo: 'Ventas de hoy', anterior: 'Ayer' },
  semana: { titulo: 'Ventas de 7 días', anterior: '7 días antes' },
  mes: { titulo: 'Ventas del mes', anterior: 'Mes pasado a la fecha' },
}

function PeriodCard({ periodo, setPeriodo, data, loading, error, reload }: {
  periodo: PeriodSummary['periodo']; setPeriodo: (p: PeriodSummary['periodo']) => void
  data?: PeriodSummary; loading: boolean; error: unknown; reload: () => Promise<void>
}) {
  const label = PERIOD_LABEL[periodo]
  const shown = data && data.periodo === periodo ? data : undefined
  return (
    <section className="card animate-rise relative overflow-clip p-5" aria-label={label.titulo}>
      <div className="pointer-events-none absolute -top-16 -right-16 h-44 w-44 rounded-full bg-yellow/10 blur-2xl" aria-hidden />
      <Segmented label="Período" value={periodo} onChange={setPeriodo}
        options={[{ id: 'hoy', label: 'Hoy' }, { id: 'semana', label: '7 días' }, { id: 'mes', label: 'Mes' }]} />
      <p className="mt-4 text-sm font-bold tracking-wide text-muted uppercase">{label.titulo}</p>
      {error != null && !shown ? (
        <button onClick={() => void reload()} className="mt-2 text-sm font-bold text-red">No se pudo cargar. Toca para reintentar.</button>
      ) : (
        <>
          <p className={`tabular mt-1 text-[44px] leading-none font-extrabold tracking-[-0.04em] text-yellow transition-opacity ${loading || !shown ? 'opacity-40' : ''}`}>
            {cop(shown?.ventas ?? 0)}
          </p>
          <div className="mt-4 grid grid-cols-3 gap-3 border-t border-line pt-4">
            <MiniStat label="Ganancia" value={cop(shown?.ganancia ?? 0)} tone="text-green" sub={shown && shown.ventas > 0 ? `Margen ${pct(shown.margen)}` : undefined} />
            <MiniStat label="Ventas" value={num(shown?.num_ventas ?? 0)} sub={shown && shown.num_ventas > 0 ? `Ticket ${cop(shown.ticket_promedio)}` : undefined} />
            <MiniStat label={label.anterior} value={cop(shown?.ventas_anterior ?? 0)} />
          </div>
        </>
      )}
    </section>
  )
}
