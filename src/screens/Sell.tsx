import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useStore } from '@/app/session'
import { useToast } from '@/app/toast'
import { PageHeader } from '@/components/PageHeader'
import { CategoryEmoji, DemoBadge, EmptyState, ErrorState, LoadingBlock, PrimaryButton, Segmented, Stepper, SuccessBurst } from '@/components/ui'
import { Icon } from '@/components/ui/Icon'
import { CATEGORIES } from '@/lib/catalog'
import { cop, num, uuid } from '@/lib/format'
import { friendlyError } from '@/lib/errors'
import { normalizeText } from '@shared/normalize.ts'
import { useAsync } from '@/lib/useAsync'
import type { Product, SaleItemInput } from '@/data/types'

export default function Sell() {
  const [params, setParams] = useSearchParams()
  const mode = params.get('modo') === 'cierre' ? 'cierre' : 'rapida'
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Vender" subtitle={mode === 'rapida' ? 'Toca + en lo que se lleva el cliente.' : 'Confirma lo que vendiste hoy sin anotar uno por uno.'} />
      <Segmented label="Forma de registrar" value={mode} onChange={(v) => setParams(v === 'cierre' ? { modo: 'cierre' } : {}, { replace: true })}
        options={[{ id: 'rapida', label: 'Venta rápida' }, { id: 'cierre', label: 'Cierre del día' }]} />
      {mode === 'rapida' ? <QuickSale /> : <DayClose />}
    </div>
  )
}

/** Barra fija con total en vivo y botón principal, sobre la navegación inferior. */
export function CheckoutBar({ count, total, label, onSubmit, busy, disabled }: { count: number; total: number; label: string; onSubmit: () => void; busy: boolean; disabled: boolean }) {
  return (
    <div className="fixed inset-x-0 bottom-[calc(64px+env(safe-area-inset-bottom))] z-20 mx-auto max-w-[480px] px-4 pb-3">
      <div className="animate-rise rounded-[26px] border border-line bg-card/95 p-3 shadow-[0_-10px_40px_-10px_rgb(0_0_0/0.8)] backdrop-blur-md">
        <div className="flex items-baseline justify-between px-2 pb-2">
          <span className="text-sm font-semibold text-muted">{count} {count === 1 ? 'producto' : 'productos'}</span>
          <span className="tabular text-2xl font-extrabold text-yellow" aria-live="polite">{cop(total)}</span>
        </div>
        <PrimaryButton onClick={onSubmit} loading={busy} disabled={disabled}>{label}</PrimaryButton>
      </div>
    </div>
  )
}

function QuickSale() {
  const { api, store } = useStore()
  const nav = useNavigate()
  const toast = useToast()
  const products = useAsync(() => api.listProducts(store.id), [store.id])
  const [cart, setCart] = useState<Record<string, number>>({})
  const [q, setQ] = useState('')
  const [cat, setCat] = useState<string>('todas')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ total: number; queued: boolean } | null>(null)
  const [clientId, setClientId] = useState(uuid) // mismo id en reintentos => sin ventas duplicadas

  const list = useMemo(() => {
    const n = normalizeText(q)
    return (products.data ?? [])
      .filter((p) => (cat === 'todas' || p.categoria === cat) && (!n || normalizeText(p.nombre).includes(n)))
      .sort((a, b) => Number(b.stock > 0) - Number(a.stock > 0) || a.nombre.localeCompare(b.nombre, 'es'))
  }, [products.data, q, cat])

  const cats = useMemo(() => CATEGORIES.filter((c) => products.data?.some((p) => p.categoria === c.id)), [products.data])
  const byId = useMemo(() => new Map((products.data ?? []).map((p) => [p.id, p])), [products.data])
  const items: SaleItemInput[] = Object.entries(cart).filter(([, n]) => n > 0).map(([product_id, quantity]) => ({ product_id, quantity }))
  const total = items.reduce((a, i) => a + (byId.get(i.product_id)?.precio ?? 0) * i.quantity, 0)
  const count = items.reduce((a, i) => a + i.quantity, 0)

  const submit = async () => {
    if (!items.length) return
    setBusy(true)
    try {
      const r = await api.registerSale(store.id, items, 'rapida', clientId)
      setDone({ total: r.queued ? total : r.total, queued: Boolean(r.queued) })
      setCart({})
      setClientId(uuid())
      if (r.queued) {
        products.setData((prev) => prev?.map((p) => ({ ...p, stock: p.stock - (cart[p.id] ?? 0) })))
      } else void products.reload()
    } catch (e) {
      toast(friendlyError(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  if (products.loading && !products.data) return <LoadingBlock rows={5} />
  if (products.error != null && !products.data) return <ErrorState error={products.error} onRetry={products.reload} />
  if (!products.data?.length) {
    return (
      <EmptyState emoji="🛍️" title="Aún no tienes productos" text="Agrega lo que vendes y aquí podrás registrar cada venta con un toque.">
        <PrimaryButton arrow onClick={() => nav('/agregar')}>Agregar producto</PrimaryButton>
      </EmptyState>
    )
  }

  return (
    <>
      <div className="relative">
        <Icon name="search" size={20} className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-muted" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar producto" className="field pl-11" aria-label="Buscar producto" enterKeyHint="search" />
      </div>
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
        <button className="chip" aria-pressed={cat === 'todas'} onClick={() => setCat('todas')}>Todas</button>
        {cats.map((c) => (
          <button key={c.id} className="chip" aria-pressed={cat === c.id} onClick={() => setCat(c.id)}><span aria-hidden>{c.emoji}</span>{c.label}</button>
        ))}
      </div>

      <ul className={`flex flex-col gap-2 ${count ? 'pb-36' : ''}`}>
        {list.map((p) => <SaleRow key={p.id} p={p} qty={cart[p.id] ?? 0} onChange={(n) => setCart((c) => ({ ...c, [p.id]: n }))} />)}
        {list.length === 0 && <li className="card p-6 text-center text-muted">No encontramos «{q}». <Link to="/agregar" className="font-bold text-yellow underline underline-offset-4">Agrégalo</Link></li>}
      </ul>

      {count > 0 && <CheckoutBar count={count} total={total} label="Registrar venta" onSubmit={submit} busy={busy} disabled={!count} />}
      {done && <SuccessBurst title="¡Venta registrada!" subtitle={done.queued ? `${cop(done.total)} · se guardó sin internet` : cop(done.total)} onDone={() => setDone(null)} />}
    </>
  )
}

function SaleRow({ p, qty, onChange }: { p: Product; qty: number; onChange: (n: number) => void }) {
  const out = p.stock <= 0
  return (
    <li className={`card flex items-center gap-3 p-3 transition ${qty > 0 ? 'border-yellow/60 bg-card-2' : ''} ${out ? 'opacity-50' : ''}`}>
      <CategoryEmoji categoria={p.categoria} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[16px] font-bold">{p.nombre}</p>
        <p className="tabular text-sm text-muted">{cop(p.precio)} · {out ? <span className="font-bold text-red">Agotado</span> : `quedan ${num(p.stock)}`}</p>
        {p.is_demo && <div className="mt-1"><DemoBadge /></div>}
      </div>
      <Stepper label={p.nombre} value={qty} onChange={onChange} max={Math.max(0, p.stock)} />
    </li>
  )
}

function DayClose() {
  const { api, store } = useStore()
  const toast = useToast()
  const proposal = useAsync(() => api.dayClose(store.id), [store.id])
  const [edits, setEdits] = useState<Record<string, number>>({})
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<number | null>(null)
  const [clientId, setClientId] = useState(uuid)

  const rows = proposal.data ?? []
  const qty = (id: string, def: number) => edits[id] ?? def
  const items = rows.map((r) => ({ product_id: r.product_id, quantity: qty(r.product_id, r.sugerido) })).filter((i) => i.quantity > 0)
  const total = rows.reduce((a, r) => a + r.precio * qty(r.product_id, r.sugerido), 0)
  const count = items.reduce((a, i) => a + i.quantity, 0)
  const weekday = new Intl.DateTimeFormat('es-CO', { weekday: 'long', timeZone: 'America/Bogota' }).format(new Date())

  const submit = async () => {
    setBusy(true)
    try {
      const r = await api.registerSale(store.id, items, 'cierre_dia', clientId)
      setDone(r.queued ? total : r.total)
      setEdits({})
      setClientId(uuid())
      void proposal.reload()
    } catch (e) {
      toast(friendlyError(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  if (proposal.loading && !proposal.data) return <LoadingBlock rows={4} />
  if (proposal.error != null && !proposal.data) return <ErrorState error={proposal.error} onRetry={proposal.reload} />
  if (!rows.length) {
    return (
      <EmptyState emoji="🌙" title="Nada pendiente por hoy" text="Cuando tengas unas semanas de ventas, aquí te propondremos lo que normalmente vendes para que solo confirmes." />
    )
  }
  return (
    <>
      <p className="rounded-2xl bg-yellow-soft p-4 text-[15px] text-cream">
        Un {weekday} normal vendes esto y aún no está registrado. <b>Corrige lo que no cuadre</b> y confirma.
      </p>
      <ul className="flex flex-col gap-2 pb-36">
        {rows.map((r) => (
          <li key={r.product_id} className="card flex items-center gap-3 p-3">
            <CategoryEmoji categoria={r.categoria} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-bold">{r.nombre}</p>
              <p className="text-sm text-muted">Normal: {r.tipico} · hoy van {r.registrado_hoy}</p>
            </div>
            <Stepper label={r.nombre} value={qty(r.product_id, r.sugerido)} max={r.stock} onChange={(n) => setEdits((e) => ({ ...e, [r.product_id]: n }))} />
          </li>
        ))}
      </ul>
      <CheckoutBar count={count} total={total} label="Confirmar ventas del día" onSubmit={submit} busy={busy} disabled={!count} />
      {done !== null && <SuccessBurst title="¡Día cerrado!" subtitle={cop(done)} onDone={() => setDone(null)} />}
    </>
  )
}
