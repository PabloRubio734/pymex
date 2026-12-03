import { useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Papa from 'papaparse'
import { useStore } from '@/app/session'
import { useToast } from '@/app/toast'
import { PageHeader } from '@/components/PageHeader'
import { Badge, ErrorState, LoadingBlock, PrimaryButton, SectionTitle, SoftButton, Spinner, SuccessBurst } from '@/components/ui'
import { Icon } from '@/components/ui/Icon'
import { formatDate, num } from '@/lib/format'
import { friendlyError } from '@/lib/errors'
import { useAsync } from '@/lib/useAsync'
import { detectColumns, mappingIsComplete, TEMPLATE_CSV, type ColumnKey, type ColumnMapping, type ImportPreview } from '@shared/importer.ts'
import { normalizeText } from '@shared/normalize.ts'
import type { ImportResult } from '@/data/types'

type Step = 'subir' | 'columnas' | 'revisar' | 'listo'
type RawRow = Record<string, unknown>

const FIELDS: Array<{ key: ColumnKey; label: string; required?: boolean }> = [
  { key: 'producto', label: 'Producto', required: true },
  { key: 'cantidad', label: 'Cantidad', required: true },
  { key: 'precio', label: 'Precio unitario' },
  { key: 'total', label: 'Total de la fila' },
  { key: 'fecha', label: 'Fecha' },
  { key: 'codigo', label: 'Código de barras' },
  { key: 'estado', label: 'Estado (venta / devolución / anulada)' },
]
const MAX_ROWS = 5000
const IGNORE = '__ignorar__'

const pad = (n: number) => String(n).padStart(2, '0')
function cellToPlain(v: unknown): unknown {
  if (v instanceof Date) return `${pad(v.getDate())}/${pad(v.getMonth() + 1)}/${v.getFullYear()} ${pad(v.getHours())}:${pad(v.getMinutes())}`
  return v
}

async function readFile(file: File): Promise<{ headers: string[]; rows: RawRow[] }> {
  const name = file.name.toLowerCase()
  if (name.endsWith('.csv') || name.endsWith('.txt')) {
    const text = await file.text()
    const r = Papa.parse<RawRow>(text, { header: true, skipEmptyLines: 'greedy', transformHeader: (h) => h.trim() })
    return { headers: (r.meta.fields ?? []).filter(Boolean), rows: r.data }
  }
  const XLSX = await import('xlsx')
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true })
  const ws = wb.Sheets[wb.SheetNames[0]]
  const rows = XLSX.utils.sheet_to_json<RawRow>(ws, { defval: '', raw: true })
  const headers = rows.length ? Object.keys(rows[0]).map((h) => h.trim()) : []
  return { headers, rows: rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.trim(), cellToPlain(v)]))) }
}

export default function Import() {
  const { api, store, setStore } = useStore()
  const nav = useNavigate()
  const toast = useToast()
  const history = useAsync(() => api.imports(store.id), [store.id])
  const products = useAsync(() => api.listProducts(store.id), [store.id])
  const fileRef = useRef<HTMLInputElement>(null)

  const [step, setStep] = useState<Step>('subir')
  const [busy, setBusy] = useState(false)
  const [fileName, setFileName] = useState('')
  const [headers, setHeaders] = useState<string[]>([])
  const [rows, setRows] = useState<RawRow[]>([])
  const [mapping, setMapping] = useState<ColumnMapping>({})
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [resolve, setResolve] = useState<Record<string, string>>({}) // nombre normalizado -> product_id | 'ignorar'
  const [result, setResult] = useState<ImportResult | null>(null)
  const [burst, setBurst] = useState(false)

  const aliases = store.import_mapping?.aliases ?? {}

  const runPreview = async (m: ColumnMapping, r: RawRow[]) => {
    setBusy(true)
    try {
      const p = await api.backend.importPreview({ storeId: store.id, rows: r, mapping: m, aliases })
      setPreview(p)
      // Los nombres que el tendero ya decidió ignorar antes, se ignoran de nuevo.
      setResolve(Object.fromEntries(p.sinReconocer.map((n) => normalizeText(n)).filter((k) => aliases[k] === IGNORE).map((k) => [k, 'ignorar'])))
      setStep('revisar')
    } catch (e) {
      toast(friendlyError(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const onFile = async (file?: File) => {
    if (!file) return
    setBusy(true)
    try {
      const { headers: h, rows: r } = await readFile(file)
      if (!h.length || !r.length) throw new Error('El archivo está vacío o no tiene encabezados en la primera fila.')
      if (r.length > MAX_ROWS) throw new Error(`El archivo tiene ${num(r.length)} filas. Súbelo por partes de máximo ${num(MAX_ROWS)}.`)
      setFileName(file.name)
      setHeaders(h)
      setRows(r)
      const saved = store.import_mapping?.columns
      const savedFits = saved && mappingIsComplete(saved) && Object.values(saved).every((c) => !c || h.includes(c))
      const m = savedFits ? saved! : detectColumns(h)
      setMapping(m)
      if (savedFits) await runPreview(m, r) // mapeo recordado: directo a la revisión
      else setStep('columnas')
    } catch (e) {
      toast(e instanceof Error && !/fetch/i.test(e.message) ? e.message : friendlyError(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const confirmMapping = async () => {
    try {
      const s = await api.updateStore(store.id, { mapping: { columns: mapping, aliases } })
      setStore(s)
    } catch {
      /* si no se pudo recordar, igual seguimos */
    }
    await runPreview(mapping, rows)
  }

  const finalRows = useMemo(() => {
    if (!preview) return []
    const existingDup = new Set<string>()
    return preview.rows
      .filter((r) => !r.error && r.kind !== 'anulada' && !r.duplicate)
      .map((r) => {
        if (r.product_id) return r
        const choice = resolve[normalizeText(r.producto || r.codigo || '')]
        return choice && choice !== 'ignorar' ? { ...r, product_id: choice } : r
      })
      .filter((r) => {
        if (existingDup.has(r.fingerprint)) return false
        existingDup.add(r.fingerprint)
        return true
      })
  }, [preview, resolve])

  const pendingNames = (preview?.sinReconocer ?? []).filter((n) => !resolve[normalizeText(n)])
  const toApply = finalRows.filter((r) => r.product_id)
  const ignored = finalRows.length - toApply.length

  const apply = async () => {
    if (!preview) return
    setBusy(true)
    try {
      // Recordar las equivalencias elegidas para la próxima vez.
      const newAliases = { ...aliases }
      Object.entries(resolve).forEach(([k, v]) => (newAliases[k] = v === 'ignorar' ? IGNORE : v))
      if (JSON.stringify(newAliases) !== JSON.stringify(aliases)) {
        setStore(await api.updateStore(store.id, { mapping: { columns: mapping, aliases: newAliases } }))
      }
      const r = await api.applyImport(store.id, fileName, toApply, {
        leidas: preview.leidas, conError: preview.conError + ignored, anuladas: preview.anuladas,
      })
      setResult(r)
      setStep('listo')
      setBurst(r.actualizadas > 0)
      void history.reload()
    } catch (e) {
      toast(friendlyError(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const downloadTemplate = () => {
    const blob = new Blob(['﻿' + TEMPLATE_CSV], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'plantilla-ventas-pymex.csv'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  const resetAll = () => {
    setStep('subir'); setPreview(null); setResult(null); setRows([]); setHeaders([]); setResolve({})
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader back title="Importar ventas" subtitle="Sube el reporte que exporta tu caja y actualizamos el inventario. Sin anotar dos veces." />
      <Steps step={step} />
      <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" className="hidden"
        onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = '' }} />

      {step === 'subir' && (
        <>
          <button onClick={() => fileRef.current?.click()} disabled={busy}
            className="card flex min-h-[180px] flex-col items-center justify-center gap-3 border-2 border-dashed border-yellow/50 p-6 text-center active:scale-[0.99]">
            {busy ? <Spinner size={36} /> : <span className="grid h-16 w-16 place-items-center rounded-full bg-yellow text-ink shadow-[0_5px_0_0_var(--color-yellow-dark)]"><Icon name="upload" size={30} /></span>}
            <span className="text-xl font-extrabold">{busy ? 'Leyendo archivo…' : 'Subir reporte de la caja'}</span>
            <span className="text-sm text-muted">Excel (.xlsx, .xls) o CSV. Si subes el mismo archivo dos veces, no se descuenta dos veces.</span>
          </button>
          <SoftButton onClick={downloadTemplate} className="w-full"><Icon name="download" size={20} /> Descargar plantilla</SoftButton>
          <p className="text-sm text-muted">¿Tu caja no exporta archivos? Usa la <button className="font-bold text-yellow underline underline-offset-4" onClick={() => nav('/vender')}>venta rápida</button> o el <button className="font-bold text-yellow underline underline-offset-4" onClick={() => nav('/vender?modo=cierre')}>cierre del día</button>. Nunca te pediremos la contraseña de tu caja.</p>

          <SectionTitle>Archivos importados</SectionTitle>
          {history.loading && !history.data && <LoadingBlock rows={2} />}
          {history.error != null && !history.data && <ErrorState error={history.error} onRetry={history.reload} />}
          {history.data?.length === 0 && <p className="card p-5 text-center text-muted">Aún no has importado archivos.</p>}
          <ul className="flex flex-col gap-2">
            {history.data?.map((h) => (
              <li key={h.id} className="card p-4">
                <div className="flex items-center gap-2"><Icon name="file" size={20} className="text-yellow" /><p className="flex-1 truncate font-bold">{h.archivo}</p><span className="text-sm text-muted">{formatDate(h.created_at)}</span></div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <Badge>{h.filas_leidas} leídas</Badge><Badge tone="green">{h.actualizadas} aplicadas</Badge>
                  {h.duplicadas > 0 && <Badge tone="blue">{h.duplicadas} duplicadas</Badge>}
                  {h.con_error > 0 && <Badge tone="red">{h.con_error} con error</Badge>}
                  {h.anuladas > 0 && <Badge>{h.anuladas} anuladas</Badge>}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {step === 'columnas' && (
        <>
          <p className="rounded-2xl bg-yellow-soft p-4 text-[15px]">Revisa que cada dato venga de la columna correcta. <b>Solo te lo preguntamos esta vez</b>: lo recordamos para los próximos archivos.</p>
          <div className="card flex flex-col divide-y divide-line">
            {FIELDS.map((f) => (
              <label key={f.key} className="flex items-center gap-3 p-3">
                <span className="flex-1 font-semibold">{f.label}{f.required && <span className="text-yellow"> *</span>}</span>
                <select className="field !min-h-12 max-w-[55%] text-[16px]" value={mapping[f.key] ?? ''} onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value || undefined })}>
                  <option value="">— No tiene —</option>
                  {headers.map((h) => <option key={h} value={h}>{h}</option>)}
                </select>
              </label>
            ))}
          </div>
          <SamplePreview rows={rows} mapping={mapping} />
          <PrimaryButton onClick={confirmMapping} loading={busy} disabled={!mappingIsComplete(mapping)} arrow>Confirmar columnas</PrimaryButton>
          <button className="link-under self-center text-muted" onClick={resetAll}>Elegir otro archivo</button>
        </>
      )}

      {step === 'revisar' && preview && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Count label="Filas leídas" value={preview.leidas} />
            <Count label="Se aplicarán" value={toApply.length} tone="text-green" />
            <Count label="Duplicadas (ya subidas)" value={preview.duplicadas} tone="text-blue" />
            <Count label="Con error" value={preview.conError} tone={preview.conError ? 'text-red' : undefined} />
          </div>
          {preview.anuladas > 0 && <p className="text-sm text-muted">{preview.anuladas} venta(s) anulada(s) no se cuentan.</p>}
          {preview.rows.some((r) => r.kind === 'devolucion' && !r.error) && <p className="text-sm text-muted">Las devoluciones regresan las unidades al inventario.</p>}
          {!mapping.fecha && <p className="rounded-2xl bg-card-2 p-3 text-sm text-muted">Tu archivo no trae fecha: las ventas quedan con la fecha de hoy. Para evitar duplicados entre días, exporta el reporte con fecha.</p>}

          {preview.sinReconocer.length > 0 && (
            <section className="flex flex-col gap-2">
              <SectionTitle>¿Qué producto es?</SectionTitle>
              <p className="-mt-1 text-sm text-muted">No reconocimos estos nombres. Elige el producto de tu inventario (lo recordamos) o ignóralos.</p>
              {preview.sinReconocer.map((name) => {
                const k = normalizeText(name)
                return (
                  <div key={k} className="card flex flex-col gap-2 p-3">
                    <p className="font-bold">«{name}»</p>
                    <select className="field !min-h-12" value={resolve[k] ?? ''} onChange={(e) => setResolve({ ...resolve, [k]: e.target.value })} aria-label={`Producto para ${name}`}>
                      <option value="" disabled>Elegir producto…</option>
                      <option value="ignorar">Ignorar estas filas</option>
                      {products.data?.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                    </select>
                  </div>
                )
              })}
              {products.data?.length === 0 && (
                <p className="text-sm text-muted">Tu inventario está vacío. <button className="font-bold text-yellow underline" onClick={() => nav('/agregar')}>Agrega tus productos</button> y vuelve a subir el archivo.</p>
              )}
            </section>
          )}

          {preview.rows.some((r) => r.error) && (
            <details className="card p-4">
              <summary className="min-h-8 cursor-pointer font-bold">Ver filas con error</summary>
              <ul className="mt-2 flex flex-col gap-1 text-sm text-muted">
                {preview.rows.filter((r) => r.error).slice(0, 30).map((r) => <li key={r.line}>Fila {r.line}: {r.error}</li>)}
              </ul>
            </details>
          )}

          <PrimaryButton onClick={apply} loading={busy} disabled={pendingNames.length > 0 || toApply.length === 0}>
            {pendingNames.length > 0 ? `Resuelve ${pendingNames.length} producto(s)` : toApply.length === 0 ? 'Nada nuevo para aplicar' : `Aplicar ${num(toApply.length)} venta(s)`}
          </PrimaryButton>
          <button className="link-under self-center text-muted" onClick={() => setStep('columnas')}>Cambiar columnas</button>
        </>
      )}

      {step === 'listo' && result && (
        <>
          <section className="card flex flex-col items-center gap-2 p-6 text-center">
            <span className="text-5xl" aria-hidden>{result.actualizadas > 0 ? '✅' : 'ℹ️'}</span>
            <p className="text-2xl font-extrabold">{result.actualizadas > 0 ? 'Inventario actualizado' : 'No había ventas nuevas'}</p>
            <p className="text-muted">{fileName}</p>
          </section>
          <div className="grid grid-cols-2 gap-3">
            <Count label="Leídas" value={result.filas_leidas} />
            <Count label="Actualizadas" value={result.actualizadas} tone="text-green" />
            <Count label="Duplicadas" value={result.duplicadas} tone="text-blue" />
            <Count label="Con error" value={result.con_error} tone={result.con_error ? 'text-red' : undefined} />
          </div>
          {result.errores.length > 0 && (
            <ul className="card flex flex-col gap-1 p-4 text-sm text-muted">
              {result.errores.map((e) => <li key={e.fila}>Fila {e.fila}: {e.error}</li>)}
            </ul>
          )}
          <PrimaryButton onClick={() => nav('/inventario')} arrow>Ver inventario</PrimaryButton>
          <button className="link-under self-center text-muted" onClick={resetAll}>Subir otro archivo</button>
        </>
      )}
      {burst && result && <SuccessBurst title="¡Importado!" subtitle={`${num(result.actualizadas)} venta(s) aplicadas`} onDone={() => setBurst(false)} />}
    </div>
  )
}

function Steps({ step }: { step: Step }) {
  const order: Step[] = ['subir', 'columnas', 'revisar', 'listo']
  const labels = ['Subir', 'Columnas', 'Revisar', 'Listo']
  const i = order.indexOf(step)
  return (
    <ol className="flex gap-1.5" aria-label="Pasos">
      {labels.map((l, k) => (
        <li key={l} className="flex-1" aria-current={k === i ? 'step' : undefined}>
          <div className={`h-1.5 rounded-full ${k <= i ? 'bg-yellow' : 'bg-card-2'}`} />
          <p className={`mt-1 text-xs font-bold ${k === i ? 'text-cream' : 'text-faint'}`}>{l}</p>
        </li>
      ))}
    </ol>
  )
}

function Count({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return <div className="card p-4"><p className="text-sm font-semibold text-muted">{label}</p><p className={`tabular text-2xl font-extrabold ${tone ?? ''}`}>{num(value)}</p></div>
}

function SamplePreview({ rows, mapping }: { rows: RawRow[]; mapping: ColumnMapping }) {
  const sample = rows.slice(0, 3)
  return (
    <div className="card overflow-x-auto p-3">
      <p className="mb-2 text-sm font-bold text-muted">Así se ven tus primeras filas:</p>
      <table className="w-full text-left text-sm">
        <thead><tr className="text-faint">{(['producto', 'cantidad', 'precio', 'fecha'] as const).map((k) => <th key={k} className="pr-3 pb-1 font-semibold capitalize">{k}</th>)}</tr></thead>
        <tbody>
          {sample.map((r, i) => (
            <tr key={i} className="border-t border-line">
              {(['producto', 'cantidad', 'precio', 'fecha'] as const).map((k) => <td key={k} className="max-w-[9rem] truncate py-1.5 pr-3">{mapping[k] ? String(r[mapping[k]!] ?? '') : '—'}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
