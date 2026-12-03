import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '@/app/session'
import { useToast } from '@/app/toast'
import { PageHeader } from '@/components/PageHeader'
import { Badge, EmptyState, ErrorState, LoadingBlock, PrimaryButton, Sheet, SoftButton } from '@/components/ui'
import { cop, formatDate, formatTime, num } from '@/lib/format'
import { friendlyError } from '@/lib/errors'
import { useAsync } from '@/lib/useAsync'
import type { HistorySale } from '@/data/types'

const SOURCE: Record<string, string> = {
  rapida: 'Venta rápida', escaner: 'Escáner', importacion: 'Importada', cierre_dia: 'Cierre del día', pos: 'Caja',
}
const PAGE = 40

export default function SalesHistory() {
  const { api, store } = useStore()
  const nav = useNavigate()
  const toast = useToast()
  const first = useAsync(() => api.salesHistory(store.id, undefined, PAGE), [store.id])
  const [extra, setExtra] = useState<HistorySale[]>([])
  const [more, setMore] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [voiding, setVoiding] = useState<HistorySale | null>(null)
  const [busy, setBusy] = useState(false)

  const sales = useMemo(() => [...(first.data ?? []), ...extra], [first.data, extra])
  const days = useMemo(() => {
    const m = new Map<string, HistorySale[]>()
    sales.forEach((s) => m.set(s.dia, [...(m.get(s.dia) ?? []), s]))
    return [...m.entries()]
  }, [sales])

  const loadMore = async () => {
    const last = sales[sales.length - 1]
    if (!last) return
    setLoadingMore(true)
    try {
      const next = await api.salesHistory(store.id, last.created_at, PAGE)
      setExtra((e) => [...e, ...next])
      if (next.length < PAGE) setMore(false)
    } catch (e) {
      toast(friendlyError(e), 'error')
    } finally {
      setLoadingMore(false)
    }
  }

  const confirmVoid = async () => {
    if (!voiding) return
    setBusy(true)
    try {
      await api.voidSale(store.id, voiding.id)
      toast(`Venta anulada. Devolvimos ${num((voiding.items ?? []).reduce((a, i) => a + i.cantidad, 0))} unidad(es) al inventario.`)
      setExtra((e) => e.filter((s) => s.id !== voiding.id))
      first.setData((d) => d?.filter((s) => s.id !== voiding.id))
      setVoiding(null)
    } catch (e) {
      toast(friendlyError(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader back title="Historial de ventas" subtitle="Todas tus ventas. Si te equivocaste, anula la venta y el inventario se devuelve." />
      {first.loading && !first.data && <LoadingBlock rows={4} />}
      {first.error != null && !first.data && <ErrorState error={first.error} onRetry={first.reload} />}
      {first.data && sales.length === 0 && (
        <EmptyState emoji="🧾" title="Aún no hay ventas" text="Cuando registres ventas, aquí verás cada una con su hora y productos.">
          <PrimaryButton arrow onClick={() => nav('/vender')}>Registrar una venta</PrimaryButton>
        </EmptyState>
      )}

      {days.map(([dia, list]) => (
        <section key={dia} aria-label={formatDate(dia, { weekday: 'long', day: 'numeric', month: 'long' })}>
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <h2 className="text-lg font-extrabold capitalize">{formatDate(dia, { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
            <span className="tabular text-sm font-bold text-muted">{cop(list.reduce((a, s) => a + s.total, 0))}</span>
          </div>
          <ul className="flex flex-col gap-2">
            {list.map((s) => (
              <li key={s.id} className="card p-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="tabular text-sm font-bold text-muted">{formatTime(s.created_at)}</span>
                    <Badge tone={s.source === 'importacion' ? 'blue' : 'muted'}>{SOURCE[s.source] ?? s.source}</Badge>
                  </div>
                  <span className={`tabular text-lg font-extrabold ${s.total < 0 ? 'text-red' : ''}`}>{cop(s.total)}</span>
                </div>
                <p className="mt-2 text-[15px] text-muted">{(s.items ?? []).map((i) => `${i.cantidad} × ${i.nombre}`).join(' · ')}</p>
                <div className="mt-2 flex items-center justify-between">
                  <span className="text-xs text-green">Ganancia {cop(s.total - s.costo_total)}</span>
                  {s.source !== 'importacion' && (
                    <button className="min-h-11 px-2 text-sm font-bold text-red" onClick={() => setVoiding(s)}>Anular</button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}

      {first.data && sales.length >= PAGE && more && (
        <SoftButton className="w-full" onClick={loadMore} loading={loadingMore}>Ver ventas anteriores</SoftButton>
      )}

      <Sheet open={voiding !== null} onClose={() => setVoiding(null)} title="¿Anular esta venta?"
        footer={<div className="flex gap-2"><SoftButton className="flex-1" onClick={() => setVoiding(null)}>Cancelar</SoftButton><button className="btn-primary flex-1 !bg-red !shadow-[0_6px_0_0_#b8453b]" onClick={confirmVoid} disabled={busy}>{busy ? 'Anulando…' : 'Anular venta'}</button></div>}>
        {voiding && (
          <div className="flex flex-col gap-3 pb-2">
            <p className="text-[16px]">{formatTime(voiding.created_at)} · <b>{cop(voiding.total)}</b></p>
            <ul className="card flex flex-col gap-1 p-4 text-[15px]">
              {(voiding.items ?? []).map((i) => <li key={i.nombre}>{i.cantidad} × {i.nombre}</li>)}
            </ul>
            <p className="text-sm text-muted">Las unidades vuelven al inventario y la venta sale de tus totales y cierres. Queda registro de la anulación.</p>
          </div>
        )}
      </Sheet>
    </div>
  )
}
