import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useStore } from '@/app/session'
import { useToast } from '@/app/toast'
import { PageHeader } from '@/components/PageHeader'
import { Badge, CategoryEmoji, EmptyState, ErrorState, Field, LoadingBlock, MoneyInput, PrimaryButton, SectionTitle, Sheet, SoftButton, Stepper, TextInput } from '@/components/ui'
import { Icon } from '@/components/ui/Icon'
import { categoryOf, TAMANOS } from '@/lib/catalog'
import { cop, formatDate, num, uuid } from '@/lib/format'
import { friendlyError } from '@/lib/errors'
import { useAsync } from '@/lib/useAsync'
import type { Supplier, SupplierOrder, Tamano } from '@/data/types'

export default function Order() {
  const { api, store, setStore } = useStore()
  const toast = useToast()
  const order = useAsync(() => api.recommendedOrder(store.id), [store.id, store.plata_disponible, store.tamano])
  const orders = useAsync(() => api.supplierOrders(store.id), [store.id])
  const promos = useAsync(() => api.promos(store.id), [store.id])
  const [qty, setQty] = useState<Record<string, number>>({})
  const [editPlata, setEditPlata] = useState(false)
  const [plata, setPlata] = useState<number | null>(null)
  const [savingPlata, setSavingPlata] = useState(false)
  const [sendOpen, setSendOpen] = useState(false)

  useEffect(() => setQty({}), [order.data])

  const savePlata = async () => {
    if (plata === null) return
    setSavingPlata(true)
    try {
      setStore(await api.updateStore(store.id, { plata }))
      setEditPlata(false)
    } catch (e) {
      toast(friendlyError(e), 'error')
    } finally {
      setSavingPlata(false)
    }
  }
  const setTamano = async (t: Tamano) => {
    try {
      setStore(await api.updateStore(store.id, { tamano: t }))
    } catch (e) {
      toast(friendlyError(e), 'error')
    }
  }

  const askPlata = store.plata_disponible === null || editPlata
  const items = (order.data?.items ?? []).map((i) => ({ ...i, cantidad: qty[i.product_id] ?? i.cantidad }))
  const chosen = items.filter((i) => i.cantidad > 0)
  const total = chosen.reduce((a, i) => a + i.cantidad * i.costo_unitario, 0)
  const ganancia = chosen.reduce((a, i) => a + i.cantidad * (i.precio - i.costo_unitario), 0)

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Pedir" subtitle="Qué comprar para no quedarte sin lo que más se vende." />

      {askPlata ? (
        <section className="card animate-rise flex flex-col gap-4 p-5">
          <div>
            <p className="text-xl font-extrabold tracking-tight">💵 ¿Cuánta plata tienes para comprar mercancía?</p>
            <p className="mt-1 text-sm text-muted">Con eso repartimos el pedido para que te rinda. Lo recordamos y lo puedes cambiar cuando quieras.</p>
          </div>
          <MoneyInput value={plata ?? store.plata_disponible} onChange={setPlata} placeholder="Ej: 300.000" autoFocus={editPlata} aria-label="Plata disponible para compras" />
          <PrimaryButton onClick={savePlata} loading={savingPlata} disabled={plata === null}>Calcular mi pedido</PrimaryButton>
          {editPlata && <button className="link-under self-center text-muted" onClick={() => setEditPlata(false)}>Cancelar</button>}
        </section>
      ) : (
        <div className="card flex items-center gap-3 p-4">
          <span className="text-2xl" aria-hidden>💵</span>
          <div className="flex-1">
            <p className="text-sm font-semibold text-muted">Plata para compras</p>
            <p className="tabular text-xl font-extrabold">{cop(store.plata_disponible)}</p>
          </div>
          <button className="min-h-11 px-3 font-bold text-yellow" onClick={() => { setPlata(store.plata_disponible); setEditPlata(true) }}>Cambiar</button>
        </div>
      )}

      <div>
        <p className="mb-2 text-sm font-semibold text-muted">¿Cada cuánto surtes la tienda?</p>
        <div className="grid grid-cols-3 gap-2">
          {TAMANOS.map((t) => (
            <button key={t.id} onClick={() => setTamano(t.id)} aria-pressed={store.tamano === t.id}
              className={`flex min-h-[64px] flex-col items-center justify-center rounded-2xl border px-1 text-center transition ${store.tamano === t.id ? 'border-yellow bg-yellow-soft text-yellow' : 'border-line bg-card text-muted'}`}>
              <span className="font-extrabold">{t.cobertura} días</span>
              <span className="text-[11px] leading-tight">{t.label}</span>
            </button>
          ))}
        </div>
      </div>

      {!askPlata && (
        <section className="flex flex-col gap-3">
          <SectionTitle>Pedido recomendado</SectionTitle>
          {order.loading && !order.data && <LoadingBlock rows={4} />}
          {order.error != null && !order.data && <ErrorState error={order.error} onRetry={order.reload} />}
          {order.data && order.data.items.length === 0 && (
            <EmptyState emoji="✅" title={order.data.necesidad_total > 0 ? 'La plata no alcanza para nada todavía' : 'No necesitas pedir nada'}
              text={order.data.necesidad_total > 0
                ? `Para surtir lo que se vende necesitarías ${cop(order.data.necesidad_total)}. Aumenta la plata disponible.`
                : 'Con lo que vendes, tu inventario alcanza para el periodo. Registra ventas para afinar la recomendación.'} />
          )}
          {order.data && order.data.items.length > 0 && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="card p-4"><p className="text-sm font-semibold text-muted">Total del pedido</p><p className="tabular text-2xl font-extrabold text-yellow">{cop(total)}</p></div>
                <div className="card p-4"><p className="text-sm font-semibold text-muted">Ganancia estimada</p><p className="tabular text-2xl font-extrabold text-green">{cop(ganancia)}</p></div>
              </div>
              {store.plata_disponible !== null && total > store.plata_disponible && (
                <p className="rounded-2xl bg-red-soft p-3 text-sm font-semibold text-red">Te pasas {cop(total - store.plata_disponible)} de la plata disponible.</p>
              )}
              <ul className="flex flex-col gap-2">
                {items.map((i) => (
                  <li key={i.product_id} className={`card p-4 ${i.cantidad === 0 ? 'opacity-50' : ''}`}>
                    <div className="flex items-center gap-3">
                      <CategoryEmoji categoria={i.categoria} size={40} />
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 leading-tight font-bold">{i.nombre}</p>
                        <p className="tabular mt-0.5 text-sm text-muted">{cop(i.costo_unitario)} c/u</p>
                      </div>
                      <Stepper label={i.nombre} value={i.cantidad} max={999} onChange={(n) => setQty((q) => ({ ...q, [i.product_id]: n }))} />
                    </div>
                    <p className="mt-3 rounded-xl bg-card-2 p-3 text-[13px] leading-snug text-muted">
                      <span className="font-bold text-cream">¿Por qué? </span>{i.razon}
                      <span className="mt-1 block font-semibold text-green">Ganancia estimada: {cop(i.cantidad * (i.precio - i.costo_unitario))}</span>
                    </p>
                  </li>
                ))}
              </ul>
              <p className="text-center text-xs text-faint">Calculado con tus ventas de los últimos 30 días para {order.data.cobertura_dias} días. Primero variedad (hasta 2 de cada uno) y luego lo que más ganancia deja.</p>
              <PrimaryButton onClick={() => setSendOpen(true)} disabled={!chosen.length}><Icon name="whatsapp" size={22} /> Pedir por WhatsApp</PrimaryButton>
            </>
          )}
        </section>
      )}

      <PromoSlot promos={promos.data ?? []} />

      <OrdersHistory orders={orders.data} loading={orders.loading} error={orders.error} reload={orders.reload} />

      <SendSheet open={sendOpen} onClose={() => setSendOpen(false)} items={chosen.map((i) => ({ product_id: i.product_id, cantidad: i.cantidad }))}
        onSent={() => { setSendOpen(false); void orders.reload() }} />
    </div>
  )
}

function PromoSlot({ promos }: { promos: Array<{ id: string; marca: string; producto: string; texto: string; categoria_objetivo: string | null }> }) {
  return (
    <section aria-label="Publicidad" className="rounded-[20px] border border-dashed border-line p-4">
      <div className="mb-2 flex items-center justify-between">
        <Badge>Publicidad</Badge>
        <span className="text-xs text-faint">No cambia tus recomendaciones</span>
      </div>
      {promos.length === 0 ? (
        <p className="text-sm text-muted">Aquí aparecerán promociones de marcas aliadas, siempre separadas de tu pedido recomendado.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {promos.slice(0, 3).map((p) => (
            <li key={p.id} className="flex items-start gap-3">
              <span className="text-2xl" aria-hidden>{categoryOf(p.categoria_objetivo).emoji}</span>
              <div><p className="font-bold">{p.marca} · {p.producto}</p><p className="text-sm text-muted">{p.texto}</p></div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function OrdersHistory({ orders, loading, error, reload }: { orders?: SupplierOrder[]; loading: boolean; error: unknown; reload: () => Promise<void> }) {
  const { api, store } = useStore()
  const toast = useToast()
  const [busy, setBusy] = useState<string | null>(null)
  const act = async (o: SupplierOrder, estado: 'recibido' | 'cancelado', descontar = false) => {
    setBusy(o.id)
    try {
      await api.setOrderStatus(store.id, o.id, estado, descontar)
      toast(estado === 'recibido' ? 'Sumamos la mercancía a tu inventario' : 'Pedido cancelado')
      await reload()
    } catch (e) {
      toast(friendlyError(e), 'error')
    } finally {
      setBusy(null)
    }
  }
  if (loading && !orders) return null
  if (error != null && !orders) return <ErrorState error={error} onRetry={reload} />
  if (!orders?.length) return null
  return (
    <section>
      <SectionTitle>Pedidos enviados</SectionTitle>
      <ul className="flex flex-col gap-2">
        {orders.slice(0, 8).map((o) => (
          <li key={o.id} className="card p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="font-bold">{o.proveedor ?? 'Proveedor'} · {formatDate(o.created_at)}</p>
              <Badge tone={o.estado === 'recibido' ? 'green' : o.estado === 'cancelado' ? 'muted' : 'yellow'}>
                {o.estado === 'recibido' ? 'Recibido' : o.estado === 'cancelado' ? 'Cancelado' : 'Enviado'}
              </Badge>
            </div>
            <p className="mt-1 text-sm text-muted">{o.productos.map((p) => `${p.cantidad} ${p.nombre}`).join(', ')}</p>
            <p className="tabular mt-1 text-sm">Total {cop(o.total)} · <span className="text-faint">comisión Pymex 2 %: {cop(o.comision)} (la paga el distribuidor)</span></p>
            {o.estado === 'enviado' && (
              <div className="mt-3 flex flex-col gap-2">
                <div className="flex gap-2">
                  <SoftButton className="flex-1 !bg-green-soft !text-green" loading={busy === o.id} onClick={() => act(o, 'recibido', store.plata_disponible !== null)}>
                    <Icon name="check" size={20} /> Ya llegó
                  </SoftButton>
                  <SoftButton className="flex-1" disabled={busy === o.id} onClick={() => act(o, 'cancelado')}>Cancelar</SoftButton>
                </div>
                {o.whatsapp && (
                  <a className="text-center text-sm font-bold text-yellow" href={`https://wa.me/${o.whatsapp}?text=${encodeURIComponent(o.mensaje)}`} target="_blank" rel="noreferrer">Reenviar por WhatsApp</a>
                )}
                {store.plata_disponible !== null && <p className="text-center text-xs text-faint">Al marcar «Ya llegó» se suma al inventario y se descuenta de tu plata para compras.</p>}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

function SendSheet({ open, onClose, items, onSent }: { open: boolean; onClose: () => void; items: Array<{ product_id: string; cantidad: number }>; onSent: () => void }) {
  const { api, store } = useStore()
  const toast = useToast()
  const suppliers = useAsync(() => (open ? api.suppliers(store.id) : Promise.resolve([] as Supplier[])), [store.id, open])
  const [selected, setSelected] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [nombre, setNombre] = useState('')
  const [whats, setWhats] = useState('')
  const [busy, setBusy] = useState(false)
  const [clientId] = useState(uuid)

  useEffect(() => {
    if (suppliers.data?.length && !selected) setSelected(suppliers.data[0].id)
    if (suppliers.data && !suppliers.data.length) setAdding(true)
  }, [suppliers.data, selected])

  const send = async () => {
    setBusy(true)
    // Se abre la ventana antes del await para que el navegador no la bloquee.
    const win = window.open('', '_blank')
    try {
      let supplierId = selected
      if (adding) {
        const s = await api.saveSupplier(store.id, { nombre: nombre.trim(), whatsapp: whats, categorias: [] })
        supplierId = s.id
      }
      if (!supplierId) throw new Error('Elige un proveedor')
      const o = await api.createSupplierOrder(store.id, supplierId, items, clientId)
      const sup = (await api.suppliers(store.id)).find((s) => s.id === supplierId)
      const url = `https://wa.me/${sup?.whatsapp}?text=${encodeURIComponent(o.mensaje)}`
      if (win) win.location.href = url
      else window.location.href = url
      toast('Pedido listo. Envíalo en WhatsApp.')
      onSent()
    } catch (e) {
      win?.close()
      toast(friendlyError(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const canSend = adding ? nombre.trim().length >= 2 && whats.replace(/\D/g, '').length >= 10 : Boolean(selected)
  return (
    <Sheet open={open} onClose={onClose} title="Enviar pedido" footer={<PrimaryButton onClick={send} loading={busy} disabled={!canSend}><Icon name="whatsapp" size={22} /> Abrir WhatsApp</PrimaryButton>}>
      <div className="flex flex-col gap-4">
        <p className="text-muted">Armamos el mensaje con {num(items.reduce((a, i) => a + i.cantidad, 0))} unidades. Tú lo revisas y lo envías desde tu WhatsApp.</p>
        {suppliers.loading && <LoadingBlock rows={2} />}
        {!adding && suppliers.data && suppliers.data.length > 0 && (
          <ul className="flex flex-col gap-2" role="radiogroup" aria-label="Proveedor">
            {suppliers.data.map((s) => (
              <li key={s.id}>
                <button role="radio" aria-checked={selected === s.id} onClick={() => setSelected(s.id)}
                  className={`flex min-h-[60px] w-full items-center gap-3 rounded-2xl border p-3 text-left ${selected === s.id ? 'border-yellow bg-yellow-soft' : 'border-line bg-card-2'}`}>
                  <Icon name="truck" size={22} className="text-yellow" />
                  <span className="flex-1"><span className="block font-bold">{s.nombre}</span><span className="tabular block text-sm text-muted">+{s.whatsapp}</span></span>
                </button>
              </li>
            ))}
            <li><button className="min-h-11 font-bold text-yellow" onClick={() => setAdding(true)}>+ Otro proveedor</button></li>
          </ul>
        )}
        {adding && (
          <div className="flex flex-col gap-3">
            <Field label="Nombre del proveedor o distribuidor" htmlFor="snombre"><TextInput id="snombre" value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Ej: Distribuidora El Sol" /></Field>
            <Field label="WhatsApp" htmlFor="swhats" hint="Celular de 10 dígitos"><TextInput id="swhats" inputMode="tel" value={whats} onChange={(e) => setWhats(e.target.value)} placeholder="300 123 4567" /></Field>
            {suppliers.data && suppliers.data.length > 0 && <button className="min-h-11 self-start font-bold text-muted" onClick={() => setAdding(false)}>Elegir uno guardado</button>}
          </div>
        )}
        <Link to="/proveedores" className="text-sm font-bold text-muted underline underline-offset-4">Administrar proveedores</Link>
      </div>
    </Sheet>
  )
}
