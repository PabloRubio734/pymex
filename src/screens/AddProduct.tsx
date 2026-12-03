import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useStore } from '@/app/session'
import { useToast } from '@/app/toast'
import { PageHeader } from '@/components/PageHeader'
import { Field, MoneyInput, PrimaryButton, QtyInput, Segmented, SuccessBurst, TextInput } from '@/components/ui'
import { Icon } from '@/components/ui/Icon'
import { CATEGORIES, categoryOf, guessCategory, type Category } from '@/lib/catalog'
import { cop, num } from '@/lib/format'
import { friendlyError } from '@/lib/errors'
import { normalizeText } from '@shared/normalize.ts'
import { useAsync } from '@/lib/useAsync'

export default function AddProduct() {
  const { api, store, setStore } = useStore()
  const nav = useNavigate()
  const toast = useToast()
  const products = useAsync(() => api.listProducts(store.id), [store.id])
  const [params] = useSearchParams()
  const codigoInicial = (params.get('codigo') ?? '').replace(/[^\d]/g, '').slice(0, 32)

  const [nombre, setNombre] = useState('')
  const [costMode, setCostMode] = useState<'unidad' | 'total'>('unidad')
  const [costo, setCosto] = useState<number | null>(null)
  const [precio, setPrecio] = useState<number | null>(null)
  const [cantidad, setCantidad] = useState<number | null>(null)
  const [categoria, setCategoria] = useState<Category>('otros')
  const [catTouched, setCatTouched] = useState(false)
  const [showCats, setShowCats] = useState(false)
  const [codigo, setCodigo] = useState(codigoInicial)
  const [more, setMore] = useState(Boolean(codigoInicial))
  const [descontar, setDescontar] = useState(false)
  const [busy, setBusy] = useState(false)
  const [touched, setTouched] = useState(false)
  const [done, setDone] = useState<string | null>(null)

  const existing = useMemo(() => {
    const n = normalizeText(nombre)
    return n ? products.data?.find((p) => normalizeText(p.nombre) === n) : undefined
  }, [nombre, products.data])

  // Categoría sugerida por el nombre (o la del producto existente).
  useEffect(() => {
    if (catTouched) return
    setCategoria(existing ? existing.categoria : guessCategory(nombre))
  }, [nombre, existing, catTouched])
  // Si ya existe, propone su precio actual.
  useEffect(() => {
    if (existing && precio === null) setPrecio(existing.precio)
  }, [existing]) // eslint-disable-line react-hooks/exhaustive-deps

  const unitCost = costo === null ? null : costMode === 'total' ? (cantidad ? Math.round(costo / cantidad) : null) : costo
  const totalCompra = unitCost !== null && cantidad ? unitCost * cantidad : 0
  const margen = unitCost && precio ? ((precio - unitCost) / unitCost) * 100 : null
  const ganancia = unitCost !== null && precio !== null && cantidad ? (precio - unitCost) * cantidad : null
  const nuevoCosto = existing && unitCost !== null && cantidad
    ? Math.round((existing.stock * existing.costo + cantidad * unitCost) / Math.max(1, existing.stock + cantidad))
    : null

  const errors = {
    nombre: !nombre.trim() ? 'Escribe el nombre del producto' : null,
    costo: unitCost === null ? 'Escribe cuánto te costó' : null,
    precio: precio === null || precio <= 0 ? 'Escribe a cuánto lo vendes' : null,
    cantidad: cantidad === null || cantidad <= 0 ? 'Escribe cuántas unidades compraste' : null,
  }
  const valid = !Object.values(errors).some(Boolean)

  const reset = () => {
    setNombre(''); setCosto(null); setPrecio(null); setCantidad(null); setCodigo('')
    setCatTouched(false); setTouched(false); setDescontar(false); setMore(false)
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (!valid || busy) return
    setBusy(true)
    try {
      const r = await api.addProduct(store.id, {
        nombre: nombre.trim(), costo: unitCost!, precio: precio!, cantidad: cantidad!, categoria, codigo: codigo || null, descontar,
      })
      if ('queued' in r && r.queued) toast('Guardado sin internet. Se sincroniza cuando vuelva la señal.', 'info')
      if (r.plata_disponible !== undefined && r.plata_disponible !== null) setStore({ ...store, plata_disponible: r.plata_disponible })
      setDone(r.created ? `${nombre.trim()} ya está en tu inventario` : `Sumamos ${cantidad} unidades a ${nombre.trim()}`)
      reset()
      void products.reload()
    } catch (err) {
      toast(friendlyError(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  const cat = categoryOf(categoria)
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5 pb-4">
      <PageHeader back title="Agregar producto" subtitle="Lo que compraste para vender. Si ya lo tienes, sumamos las unidades." />

      <Field label="Nombre del producto" htmlFor="pnombre" error={touched ? errors.nombre : null}>
        <TextInput id="pnombre" list="productos-existentes" placeholder="Ej: Choclitos" value={nombre} maxLength={80}
          autoCapitalize="sentences" enterKeyHint="next" onChange={(e) => setNombre(e.target.value)} aria-invalid={touched && Boolean(errors.nombre)} />
        <datalist id="productos-existentes">{products.data?.map((p) => <option key={p.id} value={p.nombre} />)}</datalist>
      </Field>

      {existing && (
        <div className="animate-rise rounded-2xl bg-yellow-soft p-4 text-[15px]">
          <p className="font-bold text-yellow">Ya tienes este producto</p>
          <p className="mt-1 text-cream">Hoy quedan {num(existing.stock)} a {cop(existing.costo)} c/u. Sumaremos las unidades{nuevoCosto !== null ? <> y el costo promedio quedará en <b>{cop(nuevoCosto)}</b></> : ''}.</p>
        </div>
      )}

      <div className="flex items-center justify-between gap-3">
        <span className="text-[15px] text-muted">Categoría: <b className="text-cream">{cat.emoji} {cat.label}</b></span>
        <button type="button" className="min-h-11 px-2 text-sm font-bold text-yellow" onClick={() => setShowCats((s) => !s)}>{showCats ? 'Listo' : 'Cambiar'}</button>
      </div>
      {showCats && (
        <div className="animate-rise -mt-2 flex flex-wrap gap-2">
          {CATEGORIES.map((c) => (
            <button type="button" key={c.id} className="chip" aria-pressed={categoria === c.id} onClick={() => { setCategoria(c.id); setCatTouched(true) }}>
              <span aria-hidden>{c.emoji}</span>{c.label}
            </button>
          ))}
        </div>
      )}

      <Field label="¿Cuántas unidades compraste?" htmlFor="pcant" error={touched ? errors.cantidad : null}>
        <QtyInput id="pcant" placeholder="Ej: 24" value={cantidad} onChange={setCantidad} aria-invalid={touched && Boolean(errors.cantidad)} />
      </Field>

      <Field label="¿Cuánto te costó?" htmlFor="pcosto" error={touched ? errors.costo : null}
        hint={costMode === 'total' && unitCost !== null ? `Sale a ${cop(unitCost)} cada unidad` : undefined}>
        <Segmented label="Cómo escribes el costo" value={costMode} onChange={setCostMode}
          options={[{ id: 'unidad', label: 'Cada unidad' }, { id: 'total', label: 'Total que pagué' }]} />
        <MoneyInput id="pcosto" placeholder={costMode === 'unidad' ? 'Ej: 1.000' : 'Ej: 24.000'} value={costo} onChange={setCosto} aria-invalid={touched && Boolean(errors.costo)} />
      </Field>

      <Field label="¿A cuánto lo vendes?" htmlFor="pprecio" error={touched ? errors.precio : null}>
        <MoneyInput id="pprecio" placeholder="Ej: 1.500" value={precio} onChange={setPrecio} aria-invalid={touched && Boolean(errors.precio)} />
      </Field>

      <div className={`card grid grid-cols-2 gap-3 p-4 transition ${margen !== null && margen <= 0 ? 'border-red/50' : ''}`} aria-live="polite">
        <div>
          <p className="text-sm font-semibold text-muted">Margen</p>
          <p className={`tabular text-2xl font-extrabold ${margen === null ? 'text-faint' : margen <= 0 ? 'text-red' : margen < 15 ? 'text-yellow' : 'text-green'}`}>
            {margen === null ? '—' : `${num(margen, 1)} %`}
          </p>
        </div>
        <div>
          <p className="text-sm font-semibold text-muted">Ganancia posible</p>
          <p className={`tabular text-2xl font-extrabold ${ganancia === null ? 'text-faint' : ganancia < 0 ? 'text-red' : 'text-green'}`}>{ganancia === null ? '—' : cop(ganancia)}</p>
        </div>
        {margen !== null && margen <= 0 && <p className="col-span-2 text-sm font-semibold text-red">Lo estás vendiendo al costo o más barato. Revisa el precio.</p>}
        {totalCompra > 0 && <p className="col-span-2 text-sm text-muted">Esta compra: {cop(totalCompra)}</p>}
      </div>

      {store.plata_disponible !== null ? (
        <label className="card flex min-h-[64px] cursor-pointer items-center gap-4 p-4">
          <input type="checkbox" checked={descontar} onChange={(e) => setDescontar(e.target.checked)} className="h-6 w-6 accent-[#FFC22E]" />
          <span className="flex-1">
            <span className="block font-bold">Descontar de la plata para compras</span>
            <span className="block text-sm text-muted">Tienes {cop(store.plata_disponible)}{totalCompra > 0 && descontar ? ` → quedarían ${cop(Math.max(0, store.plata_disponible - totalCompra))}` : ''}</span>
          </span>
        </label>
      ) : (
        <p className="text-sm text-muted">Consejo: en <b className="text-cream">Pedir</b> puedes decirnos cuánta plata tienes para compras y la iremos descontando.</p>
      )}

      <button type="button" className="flex min-h-11 items-center gap-2 text-sm font-bold text-muted" onClick={() => setMore((m) => !m)} aria-expanded={more}>
        <Icon name="chevron" size={18} className={`transition ${more ? 'rotate-90' : ''}`} /> Código de barras (opcional)
      </button>
      {more && (
        <Field label="Código de barras" htmlFor="pcodigo" hint="Sirve para reconocerlo al importar o escanear.">
          <TextInput id="pcodigo" inputMode="numeric" placeholder="Ej: 7702189000000" value={codigo} maxLength={32} onChange={(e) => setCodigo(e.target.value.replace(/[^\d]/g, ''))} />
        </Field>
      )}

      <PrimaryButton type="submit" loading={busy} arrow>{existing ? 'Sumar al inventario' : 'Guardar producto'}</PrimaryButton>
      <button type="button" className="link-under self-center text-muted" onClick={() => nav('/inventario')}>Ver inventario</button>
      {done && <SuccessBurst title="¡Listo!" subtitle={done} onDone={() => setDone(null)} />}
    </form>
  )
}
