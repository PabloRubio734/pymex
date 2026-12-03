import { describe, it, expect } from 'vitest'
import { normalizeText, normalizeAddress, sameAddress, nameSimilarity } from '../supabase/functions/_shared/normalize'
import { detectColumns, parseNumber, parseDate, parseRows, matchRows, summarize, TEMPLATE_CSV } from '../supabase/functions/_shared/importer'
import { deterministicMonthSummary, cop } from '../supabase/functions/_shared/summary'
import Papa from 'papaparse'
import { createTestDb } from './db'

describe('normalización', () => {
  it('quita tildes, mayúsculas y signos igual que pymex_normalize()', async () => {
    const t = await createTestDb()
    for (const s of ['  Tienda DOÑA Rosa!! ', 'Panadería & Café #2', 'ÁÉÍÓÚ üñ ç']) {
      const r = await t.db.query<{ n: string }>('select public.pymex_normalize($1) as n', [s])
      expect(normalizeText(s)).toBe(r.rows[0].n)
    }
  })
  it('direcciones colombianas equivalentes coinciden; números distintos no', () => {
    expect(normalizeAddress('Cll 38 Sur # 78-12')).toBe('calle 38 sur 78 12')
    expect(sameAddress('Calle 38 Sur # 78-12', 'cl 38 sur no. 78 12')).toBe(true)
    expect(sameAddress('Carrera 7 #45-10', 'KR 7 45 10')).toBe(true)
    expect(sameAddress('Carrera 7 #45-10', 'Carerra 7 # 45-10')).toBe(true) // error de digitación
    expect(sameAddress('Calle 38 Sur # 78-12', 'Calle 38 Sur # 78-14')).toBe(false)
    expect(sameAddress('Calle 38 Sur # 78-12', 'Carrera 38 Sur # 78-12')).toBe(false)
  })
  it('similitud de nombres', () => {
    expect(nameSimilarity('Choclitos', 'choclitos limón 45g')).toBeGreaterThan(0.72)
    expect(nameSimilarity('Agua 600 ml', 'Aceite 500 ml')).toBeLessThan(0.72)
  })
})

describe('importador de reportes de caja', () => {
  it('detecta columnas con nombres típicos de cajas', () => {
    expect(detectColumns(['Fecha', 'Descripción', 'Cant.', 'Vr. Unitario', 'Total'])).toMatchObject({
      fecha: 'Fecha', producto: 'Descripción', cantidad: 'Cant.', precio: 'Vr. Unitario', total: 'Total',
    })
    expect(detectColumns(['fecha', 'producto', 'codigo_barras', 'cantidad', 'precio_unitario', 'estado'])).toMatchObject({
      producto: 'producto', codigo: 'codigo_barras', cantidad: 'cantidad', precio: 'precio_unitario', estado: 'estado',
    })
  })
  it('lee números y fechas colombianas', () => {
    expect(parseNumber('$ 1.500')).toBe(1500)
    expect(parseNumber('1.500,50')).toBe(1500.5)
    expect(parseNumber('2')).toBe(2)
    expect(parseNumber('-1')).toBe(-1)
    expect(parseNumber('abc')).toBeNull()
    expect(parseDate('01/12/2026 08:15')).toBe('2026-12-01T08:15:00-05:00')
    expect(parseDate('1/12/26 2:05 p.m.')).toBe('2026-12-01T14:05:00-05:00')
    expect(parseDate('2026-12-01')).toBe('2026-12-01T12:00:00-05:00')
    expect(parseDate('31/02x')).toBeNull()
  })
  it('procesa la plantilla: ventas, devoluciones, anuladas; reconoce productos y huellas estables', async () => {
    const { data, meta } = Papa.parse<Record<string, string>>(TEMPLATE_CSV, { header: true, skipEmptyLines: true })
    const mapping = detectColumns(meta.fields!)
    const rows = parseRows(data, mapping)
    expect(rows.map((r) => r.kind)).toEqual(['venta', 'venta', 'devolucion', 'anulada'])
    expect(rows[2].cantidad).toBe(-1)
    const catalog = [
      { id: 'a', nombre: 'Agua 600 ml' },
      { id: 'c', nombre: 'Choclitos' },
    ]
    const m1 = await matchRows(rows, catalog)
    const m2 = await matchRows(rows, catalog)
    expect(m1.map((r) => r.product_id)).toEqual(['a', 'c', 'c', null])
    expect(m1.map((r) => r.fingerprint)).toEqual(m2.map((r) => r.fingerprint))
    const s = summarize(m1, new Set([m1[0].fingerprint]))
    expect(s).toMatchObject({ leidas: 4, anuladas: 1, duplicadas: 1, conError: 0 })
    expect(s.sinReconocer).toEqual([])
  })
  it('dos filas idénticas en el mismo archivo son dos ventas distintas', async () => {
    const rows = parseRows([{ p: 'Pan', c: '1' }, { p: 'Pan', c: '1' }], { producto: 'p', cantidad: 'c' })
    const m = await matchRows(rows, [{ id: 'x', nombre: 'Pan' }])
    expect(new Set(m.map((r) => r.fingerprint)).size).toBe(2)
  })
  it('marca filas con error y productos sin reconocer', async () => {
    const rows = parseRows([{ p: '', c: '1' }, { p: 'Gaseosa rara', c: '1,5' }, { p: 'Producto X', c: '2' }], { producto: 'p', cantidad: 'c' })
    expect(rows[0].error).toBeTruthy()
    expect(rows[1].error).toMatch(/entero/)
    const m = await matchRows(rows, [{ id: 'x', nombre: 'Pan' }])
    expect(summarize(m, new Set()).sinReconocer).toEqual(['Producto X'])
    const withAlias = await matchRows(rows, [{ id: 'x', nombre: 'Pan' }], { 'producto x': 'x' })
    expect(withAlias[2].product_id).toBe('x')
  })
})

describe('resumen del mes sin IA', () => {
  it('formatea pesos y redacta con los datos', () => {
    expect(cop(1250000)).toBe('$1.250.000')
    const text = deterministicMonthSummary({
      mes: '2026-11-01', ventas: 3200000, ganancia: 800000, margen: '25.0', ventas_mes_anterior: 3000000,
      variacion_pct: '6.7', inversion: 1500000, mejor_dia: '2026-11-28', mejor_dia_ventas: 210000,
      ticket_promedio: 6400, num_ventas: 500, top_productos: [{ nombre: 'Huevos', unidades: 900, ventas: 720000 }],
      sin_salida: [{ nombre: 'Velas', stock: 40 }], por_categoria: [],
    })
    expect(text).toContain('Cerraste noviembre con $3.200.000')
    expect(text).toContain('6,7 % más')
    expect(text).toContain('sábado 28')
    expect(text).toContain('Velas')
  })
})
