// Importación de reportes de caja (Excel/CSV). TypeScript puro (navegador + Deno).
import { nameSimilarity, normalizeText } from './normalize.ts'

export type ColumnKey = 'producto' | 'cantidad' | 'precio' | 'fecha' | 'codigo' | 'estado' | 'total'
export type ColumnMapping = Partial<Record<ColumnKey, string>>

export type RowKind = 'venta' | 'devolucion' | 'anulada'

export interface ParsedRow {
  line: number
  producto: string
  codigo: string | null
  cantidad: number
  precio: number | null
  fecha: string | null // ISO con zona -05:00
  kind: RowKind
  error?: string
}

export interface CatalogItem {
  id: string
  nombre: string
  codigo_barras?: string | null
  precio?: number
}

export interface MatchedRow extends ParsedRow {
  duplicate?: boolean
  product_id: string | null
  match: 'codigo' | 'alias' | 'exacto' | 'parecido' | 'ninguno'
  confidence: number
  fingerprint: string
}

const SYNONYMS: Record<ColumnKey, string[]> = {
  producto: ['producto', 'productos', 'descripcion', 'nombre', 'articulo', 'item', 'detalle', 'referencia', 'nombre producto', 'descripcion producto'],
  cantidad: ['cantidad', 'cant', 'unidades', 'und', 'unds', 'qty', 'cantidad vendida', 'uds'],
  precio: ['precio', 'precio unitario', 'valor unitario', 'vr unitario', 'p unitario', 'precio venta', 'pvp', 'valor', 'unitario'],
  total: ['total', 'subtotal', 'valor total', 'vr total', 'importe'],
  fecha: ['fecha', 'fecha venta', 'fecha hora', 'dia', 'date', 'hora', 'fecha y hora'],
  codigo: ['codigo', 'codigo barras', 'codigo de barras', 'cod barras', 'ean', 'barcode', 'plu', 'cod'],
  estado: ['estado', 'tipo', 'tipo movimiento', 'movimiento', 'observacion', 'status'],
}

/** Detecta qué columna corresponde a cada dato a partir de los encabezados. */
export function detectColumns(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {}
  const used = new Set<string>()
  const keys: ColumnKey[] = ['codigo', 'cantidad', 'precio', 'total', 'fecha', 'estado', 'producto']
  for (const key of keys) {
    let best: { h: string; score: number } | null = null
    for (const h of headers) {
      if (used.has(h)) continue
      const n = normalizeText(h)
      for (const syn of SYNONYMS[key]) {
        const score = n === syn ? 3 : n.startsWith(syn + ' ') || n.endsWith(' ' + syn) ? 2 : n.includes(syn) && syn.length > 3 ? 1 : 0
        if (score && (!best || score > best.score)) best = { h, score }
      }
    }
    if (best) {
      mapping[key] = best.h
      used.add(best.h)
    }
  }
  return mapping
}

export function mappingIsComplete(m: ColumnMapping): boolean {
  return Boolean(m.producto && m.cantidad)
}

/** Números colombianos: "$ 1.500", "1.500,50", "2", "-1". Devuelve null si no es número. */
export function parseNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (v === null || v === undefined) return null
  let s = String(v).trim().replace(/[$\s]|COP/gi, '')
  if (!s) return null
  const neg = /^\(.*\)$/.test(s) || s.startsWith('-')
  s = s.replace(/[()-]/g, '')
  const lastDot = s.lastIndexOf('.')
  const lastComma = s.lastIndexOf(',')
  if (lastDot >= 0 && lastComma >= 0) {
    const dec = lastDot > lastComma ? '.' : ','
    const thou = dec === '.' ? ',' : '.'
    s = s.split(thou).join('').replace(dec, '.')
  } else if (lastDot >= 0 || lastComma >= 0) {
    const sep = lastDot >= 0 ? '.' : ','
    const parts = s.split(sep)
    const isThousands = parts.length > 2 || (parts[parts.length - 1].length === 3 && parts[0].length <= 3 && parts[0] !== '0')
    s = isThousands ? parts.join('') : parts.join('.')
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null
  const n = Number(s)
  return neg ? -n : n
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Fecha a ISO en hora de Bogotá (-05:00). Acepta Date, serial de Excel, dd/mm/aaaa [hh:mm], aaaa-mm-dd. */
export function parseDate(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null
  if (v instanceof Date && !isNaN(v.getTime())) {
    // SheetJS entrega fechas "de pared" en hora local del dispositivo: se respetan sus componentes.
    return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}T${pad(v.getHours())}:${pad(v.getMinutes())}:${pad(v.getSeconds())}-05:00`
  }
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const ms = Math.round((v - 25569) * 86400 * 1000)
    const d = new Date(ms)
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:00-05:00`
  }
  const s = String(v).trim()
  let m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(a\.?\s?m\.?|p\.?\s?m\.?)?)?$/i)
  if (m) {
    let year = Number(m[3])
    if (year < 100) year += 2000
    let h = Number(m[4] ?? 12)
    const ampm = m[7]?.toLowerCase().replace(/[^ap]/g, '')
    if (ampm === 'p' && h < 12) h += 12
    if (ampm === 'a' && h === 12) h = 0
    const day = Number(m[1])
    const month = Number(m[2])
    if (month < 1 || month > 12 || day < 1 || day > 31) return null
    return `${year}-${pad(month)}-${pad(day)}T${pad(h)}:${m[5] ?? '00'}:${m[6] ?? '00'}-05:00`
  }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/)
  if (m) return `${m[1]}-${m[2]}-${m[3]}T${m[4] ?? '12'}:${m[5] ?? '00'}:${m[6] ?? '00'}-05:00`
  return null
}

function rowKind(estado: unknown, cantidad: number): RowKind {
  const e = normalizeText(String(estado ?? ''))
  if (/anulad|cancelad|void|anulacion/.test(e)) return 'anulada'
  if (/devol|reembols|return|nota credito/.test(e) || cantidad < 0) return 'devolucion'
  return 'venta'
}

/** Convierte las filas crudas del archivo en filas normalizadas usando el mapeo confirmado. */
export function parseRows(raw: Array<Record<string, unknown>>, m: ColumnMapping): ParsedRow[] {
  return raw.map((r, i) => {
    const line = i + 2 // +1 encabezado, +1 base 1
    const producto = String(r[m.producto!] ?? '').trim()
    const codigoRaw = m.codigo ? String(r[m.codigo] ?? '').trim() : ''
    const cantidadN = parseNumber(r[m.cantidad!])
    let precio = m.precio ? parseNumber(r[m.precio]) : null
    const total = m.total ? parseNumber(r[m.total]) : null
    const fecha = m.fecha ? parseDate(r[m.fecha]) : null
    const base: ParsedRow = { line, producto, codigo: codigoRaw || null, cantidad: 0, precio: null, fecha, kind: 'venta' }
    if (!producto && !codigoRaw) return { ...base, error: 'Fila sin producto' }
    if (cantidadN === null || cantidadN === 0) return { ...base, error: 'Cantidad vacía o inválida' }
    if (!Number.isInteger(cantidadN)) return { ...base, error: 'La cantidad debe ser un número entero' }
    if ((precio === null || precio === 0) && total !== null && cantidadN !== 0) precio = Math.abs(total / cantidadN)
    if (precio !== null) precio = Math.round(Math.abs(precio))
    if (m.fecha && r[m.fecha] !== undefined && r[m.fecha] !== '' && !fecha) return { ...base, error: 'Fecha no reconocida' }
    const kind = rowKind(m.estado ? r[m.estado] : '', cantidadN)
    const cantidad = kind === 'devolucion' ? -Math.abs(cantidadN) : Math.abs(cantidadN)
    return { ...base, cantidad, precio, kind }
  })
}

async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 40)
}

/**
 * Huella por fila: fecha + producto + cantidad + precio (+ ocurrencia dentro del archivo,
 * para que dos ventas idénticas legítimas en el mismo archivo cuenten las dos).
 * Subir el mismo archivo otra vez produce las mismas huellas => no se duplica.
 */
export async function fingerprintRows(rows: ParsedRow[]): Promise<string[]> {
  const seen = new Map<string, number>()
  const out: string[] = []
  for (const r of rows) {
    const key = [r.fecha ?? 'sin-fecha', normalizeText(r.codigo || r.producto), r.cantidad, r.precio ?? ''].join('|')
    const n = (seen.get(key) ?? 0) + 1
    seen.set(key, n)
    out.push(await sha256Hex(`${key}|${n}`))
  }
  return out
}

/** Reconoce productos por código de barras, alias recordado, nombre exacto o parecido. */
export async function matchRows(
  rows: ParsedRow[],
  catalog: CatalogItem[],
  aliases: Record<string, string> = {},
): Promise<MatchedRow[]> {
  const byCode = new Map(catalog.filter((c) => c.codigo_barras).map((c) => [String(c.codigo_barras).trim(), c]))
  const byName = new Map(catalog.map((c) => [normalizeText(c.nombre), c]))
  const ids = new Set(catalog.map((c) => c.id))
  const fps = await fingerprintRows(rows)
  return rows.map((r, i) => {
    const out = (product_id: string | null, match: MatchedRow['match'], confidence: number): MatchedRow => ({
      ...r, product_id, match, confidence, fingerprint: fps[i],
    })
    if (r.error || r.kind === 'anulada') return out(null, 'ninguno', 0)
    if (r.codigo && byCode.has(r.codigo)) return out(byCode.get(r.codigo)!.id, 'codigo', 1)
    const n = normalizeText(r.producto)
    if (aliases[n] && ids.has(aliases[n])) return out(aliases[n], 'alias', 1)
    if (byName.has(n)) return out(byName.get(n)!.id, 'exacto', 1)
    let best: { id: string; s: number } | null = null
    for (const c of catalog) {
      const s = nameSimilarity(r.producto, c.nombre)
      if (!best || s > best.s) best = { id: c.id, s }
    }
    if (best && best.s >= 0.72) return out(best.id, 'parecido', Number(best.s.toFixed(2)))
    return out(null, 'ninguno', best ? Number(best.s.toFixed(2)) : 0)
  })
}

export interface ImportPreview {
  rows: MatchedRow[]
  leidas: number
  conError: number
  anuladas: number
  duplicadas: number
  sinReconocer: string[] // nombres de producto únicos por resolver
}

export function summarize(rows: MatchedRow[], existing: Set<string>): ImportPreview {
  const sinReconocer = new Set<string>()
  let conError = 0
  let anuladas = 0
  let duplicadas = 0
  for (const r of rows) {
    if (r.error) conError++
    else if (r.kind === 'anulada') anuladas++
    else if (existing.has(r.fingerprint)) duplicadas++
    else if (!r.product_id) sinReconocer.add(r.producto || r.codigo || '')
  }
  return {
    rows: rows.map((r) => (existing.has(r.fingerprint) ? { ...r, duplicate: true } : r)),
    leidas: rows.length, conError, anuladas, duplicadas, sinReconocer: [...sinReconocer],
  }
}

export const TEMPLATE_CSV =
  'fecha,producto,codigo_barras,cantidad,precio_unitario,estado\n' +
  '01/12/2026 08:15,Agua 600 ml,,2,1500,venta\n' +
  '01/12/2026 09:40,Choclitos,,3,1500,venta\n' +
  '01/12/2026 10:05,Choclitos,,1,1500,devolucion\n' +
  '01/12/2026 11:30,Leche entera 1 L,,1,4200,anulada\n'
