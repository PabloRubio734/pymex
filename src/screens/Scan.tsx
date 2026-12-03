import { useCallback, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '@/app/session'
import { useToast } from '@/app/toast'
import { BarcodeCamera } from '@/components/BarcodeCamera'
import { PageHeader } from '@/components/PageHeader'
import { Badge, CategoryEmoji, EmptyState, ErrorState, LoadingBlock, PrimaryButton, SoftButton, Spinner, Stepper, SuccessBurst } from '@/components/ui'
import { Icon } from '@/components/ui/Icon'
import { cameraSupported, readBarcodes } from '@/lib/barcode'
import { cop, uuid } from '@/lib/format'
import { friendlyError } from '@/lib/errors'
import { resizeImage } from '@/lib/image'
import { normalizeText } from '@shared/normalize.ts'
import { useAsync } from '@/lib/useAsync'
import type { Product } from '@/data/types'
import { CheckoutBar } from './Sell'

export default function Scan() {
  const { api, store } = useStore()
  const nav = useNavigate()
  const toast = useToast()
  const products = useAsync(() => api.listProducts(store.id), [store.id])
  const photoRef = useRef<HTMLInputElement>(null)
  const galleryRef = useRef<HTMLInputElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const [camera, setCamera] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [cart, setCart] = useState<Record<string, number>>({})
  const [unknown, setUnknown] = useState<string | null>(null)
  const [last, setLast] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<number | null>(null)
  const [clientId, setClientId] = useState(uuid)

  const list = products.data ?? []
  const byId = useMemo(() => new Map(list.map((p) => [p.id, p])), [list])
  const byCode = useMemo(() => new Map(list.filter((p) => p.codigo_barras).map((p) => [p.codigo_barras!, p])), [list])

  const add = (p: Product, n = 1) => {
    setCart((c) => {
      const next = Math.min(p.stock, (c[p.id] ?? 0) + n)
      if (next === (c[p.id] ?? 0)) toast(`No quedan más ${p.nombre} en el inventario`, 'error')
      return { ...c, [p.id]: next }
    })
  }

  const onCode = useCallback((code: string) => {
    const p = byCode.get(code)
    if (p) {
      setUnknown(null)
      setLast(p.nombre)
      if (p.stock <= 0) toast(`${p.nombre} está agotado`, 'error')
      else add(p)
    } else {
      setUnknown(code)
    }
  }, [byCode]) // eslint-disable-line react-hooks/exhaustive-deps

  const onCameraError = useCallback((msg: string) => {
    setCamera(false)
    setCameraError(msg)
  }, [])

  const onPhoto = async (file?: File) => {
    if (!file) return
    setReading(true)
    try {
      const img = await resizeImage(file, 1400, 0.9)
      const codes = await readBarcodes(await createImageBitmap(img.blob))
      if (!codes.length) {
        setUnknown(null)
        toast('No encontramos un código de barras en la foto. Acércate más o búscalo por nombre.', 'info')
      } else codes.forEach(onCode)
    } catch (e) {
      toast(friendlyError(e), 'error')
    } finally {
      setReading(false)
    }
  }

  // Asigna el código desconocido a un producto existente y lo agrega a la venta.
  const assignCode = async (p: Product) => {
    if (!unknown) return add(p)
    try {
      const updated = await api.updateProduct(store.id, p.id, { codigo_barras: unknown })
      products.setData((prev) => prev?.map((x) => (x.id === p.id ? updated : x)))
      toast(`Listo: la próxima vez reconoceremos ${p.nombre} por su código`)
      setUnknown(null)
      setQ('')
      add(updated)
    } catch (e) {
      toast(friendlyError(e), 'error')
    }
  }

  const items = Object.entries(cart).filter(([, n]) => n > 0).map(([product_id, quantity]) => ({ product_id, quantity }))
  const total = items.reduce((a, i) => a + (byId.get(i.product_id)?.precio ?? 0) * i.quantity, 0)
  const count = items.reduce((a, i) => a + i.quantity, 0)

  const confirm = async () => {
    setBusy(true)
    try {
      const r = await api.registerSale(store.id, items, 'escaner', clientId)
      setDone(r.queued ? total : r.total)
      setCart({})
      setLast(null)
      setClientId(uuid())
      void products.reload()
    } catch (e) {
      toast(friendlyError(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const n = normalizeText(q)
  const matches = n ? list.filter((p) => normalizeText(p.nombre).includes(n)).slice(0, 8) : []

  if (products.loading && !products.data) return <><PageHeader title="Escanear" /><LoadingBlock rows={3} /></>
  if (products.error != null && !products.data) return <><PageHeader title="Escanear" /><ErrorState error={products.error} onRetry={products.reload} /></>
  if (!list.length) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title="Escanear" />
        <EmptyState emoji="📷" title="Primero agrega productos" text="El escáner reconoce los productos de tu inventario por su código de barras.">
          <PrimaryButton arrow onClick={() => nav('/agregar')}>Agregar producto</PrimaryButton>
        </EmptyState>
      </div>
    )
  }

  return (
    <div className={`flex flex-col gap-4 ${count ? 'pb-36' : ''}`}>
      <PageHeader title="Escanear" subtitle="Lee el código de barras de lo que se lleva el cliente." />
      <input ref={photoRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { void onPhoto(e.target.files?.[0]); e.target.value = '' }} />
      <input ref={galleryRef} type="file" accept="image/*" className="hidden" onChange={(e) => { void onPhoto(e.target.files?.[0]); e.target.value = '' }} />

      {camera ? (
        <>
          <BarcodeCamera onCode={onCode} onError={onCameraError} paused={busy || done !== null} />
          <SoftButton onClick={() => setCamera(false)} className="w-full">Cerrar cámara</SoftButton>
        </>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {cameraSupported() && (
            <button onClick={() => { setCameraError(null); setCamera(true) }}
              className="col-span-2 flex min-h-[120px] flex-col items-center justify-center gap-2 rounded-[24px] bg-yellow text-ink shadow-[0_5px_0_0_var(--color-yellow-dark)] active:translate-y-[3px] active:shadow-none">
              <Icon name="scan" size={34} strokeWidth={2.4} />
              <span className="text-lg font-extrabold">Abrir cámara</span>
            </button>
          )}
          <SoftButton onClick={() => photoRef.current?.click()} disabled={reading}><Icon name="camera" size={20} /> Tomar foto</SoftButton>
          <SoftButton onClick={() => galleryRef.current?.click()} disabled={reading}><Icon name="image" size={20} /> Galería</SoftButton>
        </div>
      )}
      {reading && <div className="flex items-center gap-3 text-muted"><Spinner /> Buscando el código en la foto…</div>}
      {cameraError && <p className="rounded-2xl bg-yellow-soft p-4 text-[15px]">{cameraError}</p>}
      {last && !unknown && <p className="animate-rise text-center font-bold text-green">✓ {last} agregado</p>}

      {unknown && (
        <section className="card animate-rise flex flex-col gap-3 border-yellow/50 p-4" role="alert">
          <div>
            <p className="font-extrabold">No reconocimos el código <span className="tabular text-yellow">{unknown}</span></p>
            <p className="mt-1 text-sm text-muted">Búscalo abajo para venderlo y guardar el código, o créalo como producto nuevo.</p>
          </div>
          <div className="flex flex-col gap-2">
            <SoftButton className="w-full" onClick={() => searchRef.current?.focus()}><Icon name="search" size={18} /> Buscar en mi inventario</SoftButton>
            <SoftButton className="w-full" onClick={() => nav(`/agregar?codigo=${encodeURIComponent(unknown)}`)}><Icon name="plus" size={18} /> Crear producto con este código</SoftButton>
          </div>
        </section>
      )}

      <div className="relative">
        <Icon name="search" size={20} className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-muted" />
        <input ref={searchRef} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="O busca el producto por nombre" className="field pl-11" aria-label="Buscar producto" />
      </div>
      {matches.length > 0 && (
        <ul className="card flex flex-col px-3">
          {matches.map((p) => (
            <li key={p.id} className="flex items-center gap-3 border-b border-line py-2 last:border-0">
              <CategoryEmoji categoria={p.categoria} size={36} />
              <span className="min-w-0 flex-1 truncate font-semibold">{p.nombre}<span className="block text-sm font-normal text-muted">{cop(p.precio)} · quedan {p.stock}</span></span>
              <button className="btn-soft !min-h-11 !px-4" disabled={p.stock <= 0} onClick={() => void assignCode(p)}>{p.stock <= 0 ? 'Agotado' : unknown ? 'Es este' : 'Agregar'}</button>
            </li>
          ))}
        </ul>
      )}

      {items.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label="Productos de la venta">
          {items.map((l) => {
            const p = byId.get(l.product_id)!
            return (
              <li key={p.id} className="card animate-rise flex items-center gap-3 p-3">
                <CategoryEmoji categoria={p.categoria} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold">{p.nombre}</p>
                  <p className="text-sm text-muted">{cop(p.precio)} · quedan {p.stock}</p>
                  {p.codigo_barras && <div className="mt-1"><Badge tone="green">Código de barras</Badge></div>}
                </div>
                <Stepper label={p.nombre} value={l.quantity} max={p.stock} onChange={(v) => setCart((c) => ({ ...c, [p.id]: v }))} />
              </li>
            )
          })}
        </ul>
      )}

      {count > 0 && <CheckoutBar count={count} total={total} label="Confirmar venta" onSubmit={confirm} busy={busy} disabled={!count} />}
      {done !== null && <SuccessBurst title="¡Venta registrada!" subtitle={cop(done)} onDone={() => setDone(null)} />}
    </div>
  )
}
