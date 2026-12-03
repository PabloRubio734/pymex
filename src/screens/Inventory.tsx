import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useStore } from '@/app/session'
import { useToast } from '@/app/toast'
import { PageHeader } from '@/components/PageHeader'
import { Badge, CategoryEmoji, DemoBadge, EmptyState, ErrorState, Field, IconButton, LoadingBlock, MoneyInput, PrimaryButton, QtyInput, Segmented, Sheet, Stat, TextInput } from '@/components/ui'
import { Icon } from '@/components/ui/Icon'
import { CATEGORIES, type Category } from '@/lib/catalog'
import { cop, num } from '@/lib/format'
import { friendlyError } from '@/lib/errors'
import { normalizeText } from '@shared/normalize.ts'
import { useAsync } from '@/lib/useAsync'
import type { Product, RadarItem } from '@/data/types'
import { RADAR_STYLE } from './Today'

export default function Inventory() {
  const [params, setParams] = useSearchParams()
  const view = params.get('vista') === 'radar' ? 'radar' : 'stock'
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Inventario" subtitle={view === 'stock' ? 'Lo que tienes, lo que vale y lo que se acaba.' : 'Qué se vende, qué se frena y qué se agota.'} />
      <Segmented label="Vista" value={view} onChange={(v) => setParams(v === 'radar' ? { vista: 'radar' } : {}, { replace: true })}
        options={[{ id: 'stock', label: 'Productos' }, { id: 'radar', label: '📡 Radar' }]} />
      {view === 'stock' ? <StockView initialFilter={params.get('filtro') === 'poco' ? 'poco' : 'todos'} /> : <RadarView />}
    </div>
  )
}

function StockView({ initialFilter }: { initialFilter: string }) {
  const { api, store } = useStore()
  const nav = useNavigate()
  const toast = useToast()
  const products = useAsync(() => api.listProducts(store.id), [store.id])
  const [filter, setFilter] = useState(initialFilter)
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<Product | null>(null)
  const [pending, setPending] = useState<Record<string, boolean>>({})

  const all = products.data ?? []
  const valor = all.reduce((a, p) => a + p.stock * p.costo, 0)
  const pocos = all.filter((p) => p.stock <= p.stock_minimo)
  const list = useMemo(() => {
    const n = normalizeText(q)
    return all
      .filter((p) => (filter === 'todos' ? true : filter === 'poco' ? p.stock <= p.stock_minimo : p.categoria === filter))
      .filter((p) => !n || normalizeText(p.nombre).includes(n))
  }, [all, filter, q])

  const adjust = async (p: Product, delta: number) => {
    if (p.stock + delta < 0 || pending[p.id]) return
    setPending((s) => ({ ...s, [p.id]: true }))
    products.setData((prev) => prev?.map((x) => (x.id === p.id ? { ...x, stock: x.stock + delta } : x)))
    try {
      const updated = await api.adjustStock(store.id, p.id, delta)
      products.setData((prev) => prev?.map((x) => (x.id === p.id ? updated : x)))
    } catch (e) {
      products.setData((prev) => prev?.map((x) => (x.id === p.id ? p : x)))
      toast(friendlyError(e), 'error')
    } finally {
      setPending((s) => ({ ...s, [p.id]: false }))
    }
  }

  if (products.loading && !products.data) return <LoadingBlock rows={5} />
  if (products.error != null && !products.data) return <ErrorState error={products.error} onRetry={products.reload} />
  if (!all.length) {
    return (
      <EmptyState emoji="📦" title="Tu inventario está vacío" text="Agrega lo que compras para vender y Pymex llevará la cuenta por ti.">
        <PrimaryButton arrow onClick={() => nav('/agregar')}>Agregar producto</PrimaryButton>
      </EmptyState>
    )
  }

  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Stat label="Valor al costo" value={cop(valor)} tone="yellow" sub={`${num(all.length)} productos`} />
        <Stat label="Poco stock" value={num(pocos.length)} tone={pocos.length ? 'red' : 'green'} sub={pocos.length ? 'Toca «Pedir» para surtir' : 'Todo bien surtido'} />
      </div>

      <div className="flex gap-2">
        <div className="relative flex-1">
          <Icon name="search" size={20} className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-muted" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar" className="field pl-11" aria-label="Buscar producto" />
        </div>
        <IconButton label="Agregar producto" className="!h-14 !w-14 !bg-yellow !text-ink" onClick={() => nav('/agregar')}><Icon name="plus" size={26} strokeWidth={2.6} /></IconButton>
      </div>

      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
        <button className="chip" aria-pressed={filter === 'todos'} onClick={() => setFilter('todos')}>Todos</button>
        <button className="chip" aria-pressed={filter === 'poco'} onClick={() => setFilter('poco')}>⚠️ Poco stock ({pocos.length})</button>
        {CATEGORIES.filter((c) => all.some((p) => p.categoria === c.id)).map((c) => (
          <button key={c.id} className="chip" aria-pressed={filter === c.id} onClick={() => setFilter(c.id)}>{c.emoji} {c.label}</button>
        ))}
      </div>

      <ul className="flex flex-col gap-2">
        {list.map((p) => {
          const low = p.stock <= p.stock_minimo
          return (
            <li key={p.id} className="card flex items-center gap-3 p-3">
              <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => setEditing(p)} aria-label={`Editar ${p.nombre}`}>
                <CategoryEmoji categoria={p.categoria} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold">{p.nombre}</span>
                  <span className="tabular block text-sm text-muted">Costo {cop(p.costo)} · vale {cop(p.stock * p.costo)}</span>
                  <span className="mt-1 flex gap-1">
                    {low && <Badge tone={p.stock === 0 ? 'red' : 'yellow'}>{p.stock === 0 ? 'Agotado' : 'Poco stock'}</Badge>}
                    {p.is_demo && <DemoBadge />}
                  </span>
                </span>
              </button>
              <div className="flex items-center gap-1">
                <button onClick={() => adjust(p, -1)} disabled={p.stock <= 0} aria-label={`Quitar una unidad de ${p.nombre}`}
                  className="grid h-12 w-12 place-items-center rounded-full bg-card-2 active:scale-90 disabled:opacity-30"><Icon name="minus" size={20} strokeWidth={2.6} /></button>
                <span className={`tabular min-w-[3ch] text-center text-xl font-extrabold ${low ? 'text-yellow' : ''}`}>{num(p.stock)}</span>
                <button onClick={() => adjust(p, 1)} aria-label={`Agregar una unidad de ${p.nombre}`}
                  className="grid h-12 w-12 place-items-center rounded-full bg-card-2 active:scale-90"><Icon name="plus" size={20} strokeWidth={2.6} /></button>
              </div>
            </li>
          )
        })}
        {list.length === 0 && <li className="card p-6 text-center text-muted">No hay productos con ese filtro.</li>}
      </ul>

      <EditSheet product={editing} onClose={() => setEditing(null)} onSaved={(p) => {
        products.setData((prev) => (p ? prev?.map((x) => (x.id === p.id ? p : x)) : prev?.filter((x) => x.id !== editing?.id)))
        setEditing(null)
      }} />
    </>
  )
}

function EditSheet({ product, onClose, onSaved }: { product: Product | null; onClose: () => void; onSaved: (p: Product | null) => void }) {
  const { api, store } = useStore()
  const toast = useToast()
  const [form, setForm] = useState({ nombre: '', categoria: 'otros' as Category, costo: 0 as number | null, precio: 0 as number | null, stock_minimo: 5 as number | null, codigo: '' })
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    if (product) {
      setForm({ nombre: product.nombre, categoria: product.categoria, costo: product.costo, precio: product.precio, stock_minimo: product.stock_minimo, codigo: product.codigo_barras ?? '' })
      setConfirmDelete(false)
    }
  }, [product])

  if (!product) return null
  const save = async () => {
    if (!form.nombre.trim() || form.costo === null || form.precio === null) return
    setBusy(true)
    try {
      const p = await api.updateProduct(store.id, product.id, {
        nombre: form.nombre.trim(), categoria: form.categoria, costo: form.costo, precio: form.precio,
        stock_minimo: form.stock_minimo ?? 0, codigo_barras: form.codigo,
      })
      toast('Cambios guardados')
      onSaved(p)
    } catch (e) {
      toast(friendlyError(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    setBusy(true)
    try {
      await api.archiveProduct(store.id, product.id)
      toast(`Quitamos ${product.nombre} del inventario`)
      onSaved(null)
    } catch (e) {
      toast(friendlyError(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet open onClose={onClose} title="Editar producto" footer={<PrimaryButton onClick={save} loading={busy}>Guardar cambios</PrimaryButton>}>
      <div className="flex flex-col gap-4">
        <Field label="Nombre" htmlFor="enombre"><TextInput id="enombre" value={form.nombre} maxLength={80} onChange={(e) => setForm({ ...form, nombre: e.target.value })} /></Field>
        <div className="flex flex-wrap gap-2">
          {CATEGORIES.map((c) => (
            <button key={c.id} type="button" className="chip" aria-pressed={form.categoria === c.id} onClick={() => setForm({ ...form, categoria: c.id })}>{c.emoji} {c.label}</button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Costo" htmlFor="ecosto"><MoneyInput id="ecosto" value={form.costo} onChange={(v) => setForm({ ...form, costo: v })} /></Field>
          <Field label="Precio" htmlFor="eprecio"><MoneyInput id="eprecio" value={form.precio} onChange={(v) => setForm({ ...form, precio: v })} /></Field>
        </div>
        <Field label="Avisarme cuando queden" htmlFor="emin" hint="Unidades mínimas antes de mostrar la alerta de poco stock.">
          <QtyInput id="emin" value={form.stock_minimo} onChange={(v) => setForm({ ...form, stock_minimo: v })} />
        </Field>
        <Field label="Código de barras" htmlFor="ecod"><TextInput id="ecod" inputMode="numeric" value={form.codigo} onChange={(e) => setForm({ ...form, codigo: e.target.value.replace(/[^\d]/g, '') })} /></Field>
        <p className="text-sm text-muted">Para sumar unidades compradas usa «Agregar producto»: así se recalcula el costo promedio.</p>
        {!confirmDelete ? (
          <button className="flex min-h-12 items-center gap-2 font-bold text-red" onClick={() => setConfirmDelete(true)}><Icon name="trash" size={20} /> Quitar del inventario</button>
        ) : (
          <div className="rounded-2xl bg-red-soft p-4">
            <p className="font-bold">¿Quitar {product.nombre}?</p>
            <p className="mt-1 text-sm text-muted">Si ya tiene ventas, se conserva en tu historia y cierres.</p>
            <div className="mt-3 flex gap-2">
              <button className="btn-soft flex-1" onClick={() => setConfirmDelete(false)}>Cancelar</button>
              <button className="btn-soft flex-1 !bg-red !text-ink" onClick={remove} disabled={busy}>Quitar</button>
            </div>
          </div>
        )}
      </div>
    </Sheet>
  )
}

function RadarView() {
  const { api, store } = useStore()
  const radar = useAsync(() => api.radar(store.id), [store.id])
  const [label, setLabel] = useState<'todos' | RadarItem['etiqueta'] | 'agota'>('todos')

  if (radar.loading && !radar.data) return <LoadingBlock rows={5} />
  if (radar.error != null && !radar.data) return <ErrorState error={radar.error} onRetry={radar.reload} />
  const items = radar.data ?? []
  if (!items.some((i) => i.unidades_30 > 0)) {
    return <EmptyState emoji="📡" title="El radar se enciende con tus ventas" text="Registra ventas unos días y aquí verás tus productos estrella, los lentos y los que se agotan." />
  }
  const list = items.filter((i) => label === 'todos' || (label === 'agota' ? i.se_agota : i.etiqueta === label))
  const count = (l: RadarItem['etiqueta']) => items.filter((i) => i.etiqueta === l).length
  return (
    <>
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
        <button className="chip" aria-pressed={label === 'todos'} onClick={() => setLabel('todos')}>Todos</button>
        <button className="chip" aria-pressed={label === 'agota'} onClick={() => setLabel('agota')}>⏳ Se agotan ({items.filter((i) => i.se_agota).length})</button>
        {(Object.keys(RADAR_STYLE) as Array<RadarItem['etiqueta']>).map((l) => (
          <button key={l} className="chip" aria-pressed={label === l} onClick={() => setLabel(l)}>{RADAR_STYLE[l].emoji} {RADAR_STYLE[l].label} ({count(l)})</button>
        ))}
      </div>
      <ul className="flex flex-col gap-2">
        {list.map((i) => (
          <li key={i.id} className="card flex items-center gap-3 p-3">
            <CategoryEmoji categoria={i.categoria} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-bold">{i.nombre}</p>
              <p className="text-sm text-muted">
                {i.unidades_30 > 0 ? `${num(i.unidades_30)} vendidos en 30 días · ${num(i.tasa_diaria, 1)} al día` : 'Sin ventas en 30 días'}
              </p>
              <p className="text-sm text-muted">
                {i.dias_sin_venta === null ? 'Nunca se ha vendido' : i.dias_sin_venta === 0 ? 'Se vendió hoy' : `Última venta hace ${i.dias_sin_venta} día(s)`}
                {i.se_agota && <b className="text-yellow"> · se agota en {i.dias_para_agotarse} día(s)</b>}
              </p>
            </div>
            <Badge tone={RADAR_STYLE[i.etiqueta].tone}>{RADAR_STYLE[i.etiqueta].emoji} {RADAR_STYLE[i.etiqueta].label}</Badge>
          </li>
        ))}
      </ul>
      <p className="text-center text-xs text-faint">⭐ Estrella: de lo más vendido y se vendió en los últimos 3 días · 😴 Dormido: 14 días o más sin venderse</p>
    </>
  )
}
