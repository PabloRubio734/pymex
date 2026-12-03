import { describe, it, expect, beforeAll } from 'vitest'
import { createTestDb, type TestDb } from './db'

type Product = { id: string; nombre: string; stock: number; costo: number; precio: number }
const uuid = () => crypto.randomUUID()

describe('Base de datos Pymex (mismas migraciones que Supabase)', () => {
  let t: TestDb
  let user: string
  let store: string

  beforeAll(async () => {
    t = await createTestDb()
    user = await t.newUser()
    const s = await t.rpc<{ id: string }>(user, 'create_store', {
      p_nombre: 'Tienda Doña Rosa', p_localidad: 'Kennedy', p_direccion: 'Calle 38 Sur # 78-12',
    })
    store = s.id
  })

  it('registro: crea la tienda con tamaño "mediana" y sin plata definida', async () => {
    const stores = await t.rpc<Array<{ tamano: string; plata_disponible: number | null }>>(user, 'my_stores')
    expect(stores).toHaveLength(1)
    expect(stores[0].tamano).toBe('mediana')
    expect(stores[0].plata_disponible).toBeNull()
  })

  it('agregar "Choclitos, costo 1000, precio 1500, 24 unidades" crea el producto con 24', async () => {
    const r = await t.rpc<{ product: Product; created: boolean }>(user, 'add_product_purchase', {
      p_store: store, p_client_id: uuid(), p_nombre: 'Choclitos', p_costo: 1000, p_precio: 1500,
      p_cantidad: 24, p_categoria: 'mecato',
    })
    expect(r.created).toBe(true)
    expect(r.product.stock).toBe(24)
  })

  it('si el producto ya existe suma unidades y promedia el costo (ponderado)', async () => {
    const r = await t.rpc<{ product: Product; created: boolean }>(user, 'add_product_purchase', {
      p_store: store, p_client_id: uuid(), p_nombre: '  CHOCLITOS ', p_costo: 1300, p_precio: 1500, p_cantidad: 12,
    })
    expect(r.created).toBe(false)
    expect(r.product.stock).toBe(36)
    expect(r.product.costo).toBe(1100) // (24*1000 + 12*1300) / 36
    // deja el stock como en el criterio de aceptación
    await t.rpc(user, 'adjust_stock', { p_store: store, p_product: r.product.id, p_delta: -12 })
  })

  it('descontar la compra de la plata disponible', async () => {
    await t.rpc(user, 'update_store_settings', { p_store: store, p_plata_disponible: 100000 })
    const r = await t.rpc<{ plata_disponible: number }>(user, 'add_product_purchase', {
      p_store: store, p_client_id: uuid(), p_nombre: 'Agua 600 ml', p_costo: 900, p_precio: 1500,
      p_cantidad: 20, p_categoria: 'bebidas', p_descontar: true,
    })
    expect(r.plata_disponible).toBe(100000 - 18000)
  })

  it('venta de 2 aguas y 3 choclitos baja ambos stocks y aparece en el mes actual', async () => {
    const products = await t.rpc<Product[]>(user, 'list_products', { p_store: store })
    const agua = products.find((p) => p.nombre === 'Agua 600 ml')!
    const choc = products.find((p) => p.nombre === 'Choclitos')!
    const r = await t.rpc<{ total: number }>(user, 'register_sale', {
      p_store: store, p_client_id: uuid(),
      p_items: [{ product_id: agua.id, quantity: 2 }, { product_id: choc.id, quantity: 3 }],
    })
    expect(r.total).toBe(2 * 1500 + 3 * 1500)
    const after = await t.rpc<Product[]>(user, 'list_products', { p_store: store })
    expect(after.find((p) => p.id === agua.id)!.stock).toBe(18)
    expect(after.find((p) => p.id === choc.id)!.stock).toBe(21)
    const snap = await t.rpc<{ ventas: number; num_ventas: number }>(user, 'current_month_snapshot', { p_store: store })
    expect(snap.ventas).toBe(7500)
    expect(snap.num_ventas).toBe(1)
    const today = await t.rpc<{ ventas: number; ganancia: number }>(user, 'today_summary', { p_store: store })
    expect(today.ventas).toBe(7500)
  })

  it('la misma venta enviada dos veces (mismo client_id) no se duplica', async () => {
    const products = await t.rpc<Product[]>(user, 'list_products', { p_store: store })
    const agua = products.find((p) => p.nombre === 'Agua 600 ml')!
    const cid = uuid()
    const a = await t.rpc<{ sale_id: string; duplicate: boolean }>(user, 'register_sale', {
      p_store: store, p_client_id: cid, p_items: [{ product_id: agua.id, quantity: 1 }] })
    const b = await t.rpc<{ sale_id: string; duplicate: boolean }>(user, 'register_sale', {
      p_store: store, p_client_id: cid, p_items: [{ product_id: agua.id, quantity: 1 }] })
    expect(b.duplicate).toBe(true)
    expect(b.sale_id).toBe(a.sale_id)
    const after = await t.rpc<Product[]>(user, 'list_products', { p_store: store })
    expect(after.find((p) => p.id === agua.id)!.stock).toBe(17)
  })

  it('nunca deja stock negativo: la venta completa se rechaza', async () => {
    const products = await t.rpc<Product[]>(user, 'list_products', { p_store: store })
    const agua = products.find((p) => p.nombre === 'Agua 600 ml')!
    const choc = products.find((p) => p.nombre === 'Choclitos')!
    await expect(t.rpc(user, 'register_sale', {
      p_store: store, p_client_id: uuid(),
      p_items: [{ product_id: choc.id, quantity: 1 }, { product_id: agua.id, quantity: 999 }],
    })).rejects.toThrow(/STOCK_INSUFICIENTE/)
    const after = await t.rpc<Product[]>(user, 'list_products', { p_store: store })
    expect(after.find((p) => p.id === choc.id)!.stock).toBe(choc.stock) // nada se descontó
    await expect(t.rpc(user, 'adjust_stock', { p_store: store, p_product: agua.id, p_delta: -1000 }))
      .rejects.toThrow(/STOCK_NEGATIVO/)
  })

  it('una tienda no puede ver ni modificar datos de otra (RLS + funciones)', async () => {
    const intruder = await t.newUser()
    await t.rpc(intruder, 'create_store', { p_nombre: 'Otra tienda', p_localidad: 'Suba', p_direccion: 'Cra 100 # 140-20' })
    await expect(t.rpc(intruder, 'list_products', { p_store: store })).rejects.toThrow(/NO_ACCESS/)
    await expect(t.rpc(intruder, 'register_sale', { p_store: store, p_client_id: uuid(), p_items: [] }))
      .rejects.toThrow(/NO_ACCESS/)
    const rows = await t.selectAs(intruder, 'select * from public.products')
    expect(rows).toHaveLength(0)
    const sales = await t.selectAs(intruder, 'select * from public.sales')
    expect(sales).toHaveLength(0)
    const stores = await t.selectAs<{ nombre: string }>(intruder, 'select nombre from public.stores')
    expect(stores.map((s) => s.nombre)).toEqual(['Otra tienda'])
    // sin escritura directa a tablas
    await expect(t.selectAs(intruder, `update public.products set stock = 0`)).rejects.toThrow(/permission denied/)
    await expect(t.selectAs(user, `insert into public.sales (store_id) values ('${store}')`)).rejects.toThrow(/permission denied/)
    // funciones internas bloqueadas
    await expect(t.selectAs(intruder, `select public.recover_store('Tienda Doña Rosa', 'Kennedy', 'AAAA-AAAA', '${intruder}')`)).rejects.toThrow(/permission denied/)
    await expect(t.selectAs(intruder, `select public._issue_recovery_code('${store}')`)).rejects.toThrow(/permission denied/)
    await expect(t.selectAs(intruder, `select * from public.store_recovery`)).rejects.toThrow(/permission denied/)
    await expect(t.rpc(intruder, 'regenerate_recovery_code', { p_store: store })).rejects.toThrow(/NO_ACCESS/)
    await expect(t.rpc(intruder, 'void_sale', { p_store: store, p_sale: uuid() })).rejects.toThrow(/NO_ACCESS/)
    await expect(t.rpc(intruder, 'sales_history', { p_store: store })).rejects.toThrow(/NO_ACCESS/)
    await expect(t.rpc(intruder, 'adjust_stock', { p_store: store, p_product: uuid(), p_delta: 5 })).rejects.toThrow(/NO_ACCESS/)
    // la tienda de "Doña Rosa" no cambió
    const mine = await t.rpc<Product[]>(user, 'list_products', { p_store: store })
    expect(mine.every((p) => p.stock >= 0)).toBe(true)
    // ningún usuario puede llamar funciones internas ni escribir tablas, aunque Supabase las conceda por defecto
    const exposed = await t.db.query<{ fn: string }>(`
      select p.proname as fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
       `)
    expect(exposed.rows.map((r) => r.fn)).toEqual([])
    const writable = await t.db.query<{ t: string }>(`
      select c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
        and (has_table_privilege('authenticated', c.oid, 'insert') or has_table_privilege('authenticated', c.oid, 'update')
             or has_table_privilege('authenticated', c.oid, 'delete') or has_table_privilege('anon', c.oid, 'select'))`)
    expect(writable.rows.map((r) => r.t)).toEqual([])
  })

  it('importación: subir el mismo archivo dos veces no descuenta dos veces; maneja devoluciones', async () => {
    const products = await t.rpc<Product[]>(user, 'list_products', { p_store: store })
    const choc = products.find((p) => p.nombre === 'Choclitos')!
    const rows = [
      { fingerprint: 'fp-1', product_id: choc.id, quantity: 2, price: 1500, sold_at: '2026-12-01T15:00:00-05:00' },
      { fingerprint: 'fp-2', product_id: choc.id, quantity: 1, price: 1500, sold_at: '2026-12-01T16:00:00-05:00' },
      { fingerprint: 'fp-3', product_id: choc.id, quantity: -1, price: 1500, sold_at: '2026-12-01T17:00:00-05:00' },
    ]
    const first = await t.rpc<{ actualizadas: number; duplicadas: number; devoluciones: number }>(user, 'apply_import', {
      p_store: store, p_archivo: 'caja.csv', p_rows: rows, p_filas_leidas: 3 })
    expect(first.actualizadas).toBe(3)
    expect(first.devoluciones).toBe(1)
    let after = await t.rpc<Product[]>(user, 'list_products', { p_store: store })
    expect(after.find((p) => p.id === choc.id)!.stock).toBe(choc.stock - 2)
    const second = await t.rpc<{ actualizadas: number; duplicadas: number }>(user, 'apply_import', {
      p_store: store, p_archivo: 'caja.csv', p_rows: rows, p_filas_leidas: 3 })
    expect(second.actualizadas).toBe(0)
    expect(second.duplicadas).toBe(3)
    after = await t.rpc<Product[]>(user, 'list_products', { p_store: store })
    expect(after.find((p) => p.id === choc.id)!.stock).toBe(choc.stock - 2)
    const fps = await t.rpc<string[]>(user, 'existing_fingerprints', { p_store: store, p_fingerprints: ['fp-1', 'nuevo'] })
    expect(fps).toEqual(['fp-1'])
  })

  it('importación: una fila sin stock se reporta con error y no rompe las demás', async () => {
    const products = await t.rpc<Product[]>(user, 'list_products', { p_store: store })
    const agua = products.find((p) => p.nombre === 'Agua 600 ml')!
    const r = await t.rpc<{ actualizadas: number; con_error: number; errores: Array<{ error: string }> }>(user, 'apply_import', {
      p_store: store, p_archivo: 'x.csv', p_filas_leidas: 2,
      p_rows: [
        { fingerprint: 'e-1', product_id: agua.id, quantity: 5000, price: 1500 },
        { fingerprint: 'e-2', product_id: agua.id, quantity: 1, price: 1500 },
      ] })
    expect(r.actualizadas).toBe(1)
    expect(r.con_error).toBe(1)
    expect(r.errores[0].error).toMatch(/Sin stock suficiente/)
  })
})

describe('Pedido recomendado (SQL)', () => {
  it('aplica tasa, cobertura, necesidad, prioridad y reparto en dos pasadas', async () => {
    const t = await createTestDb('2026-12-02')
    const u = await t.newUser()
    const s = (await t.rpc<{ id: string }>(u, 'create_store', { p_nombre: 'La Esquina', p_localidad: 'Bosa', p_direccion: 'Cl 65 Sur 80-10' })).id
    const mk = async (nombre: string, costo: number, precio: number, cantidad: number) =>
      (await t.rpc<{ product: Product }>(u, 'add_product_purchase', {
        p_store: s, p_client_id: uuid(), p_nombre: nombre, p_costo: costo, p_precio: precio, p_cantidad: cantidad })).product
    const a = await mk('Alto margen', 1000, 2000, 100)   // margen 100 %
    const b = await mk('Bajo margen', 1000, 1100, 100)   // margen 10 %
    // 14 unidades de cada uno en 7 días => tasa 2/día (días con historial = máx(7, ...))
    for (let d = 1; d <= 7; d++) {
      const when = new Date(Date.UTC(2026, 10, 24 + d, 17)).toISOString() // 25-nov … 1-dic
      await t.rpc(u, 'register_sale', { p_store: s, p_client_id: uuid(), p_sold_at: when,
        p_items: [{ product_id: a.id, quantity: 2 }, { product_id: b.id, quantity: 2 }] })
    }
    // dejamos stock en 6 para ambos
    await t.rpc(u, 'adjust_stock', { p_store: s, p_product: a.id, p_delta: -80 })
    await t.rpc(u, 'adjust_stock', { p_store: s, p_product: b.id, p_delta: -80 })

    // Sin plata definida: devuelve la necesidad completa. Mediana => 14 días.
    const sinPlata = await t.rpc<{ cobertura_dias: number; items: Array<{ nombre: string; cantidad: number; tasa_diaria: number }> }>(
      u, 'recommended_order', { p_store: s })
    expect(sinPlata.cobertura_dias).toBe(14)
    // dias historial: primera venta 25-nov, hoy 2-dic => 8 días => tasa 14/8 = 1.75 ; necesidad = ceil(1.75*14 - 6) = 19
    expect(sinPlata.items.find((i) => i.nombre === 'Alto margen')!.cantidad).toBe(19)

    // Con 25.000: pasada 1 da 2 a cada uno (4.000), pasada 2 prioriza el de alto margen (19 total), sobra 2.000 => +2 al otro
    const conPlata = await t.rpc<{ total: number; items: Array<{ nombre: string; cantidad: number; razon: string }> }>(
      u, 'recommended_order', { p_store: s, p_plata: 25000 })
    const alto = conPlata.items.find((i) => i.nombre === 'Alto margen')!
    const bajo = conPlata.items.find((i) => i.nombre === 'Bajo margen')!
    expect(alto.cantidad).toBe(19)
    expect(bajo.cantidad).toBe(6)
    expect(conPlata.total).toBe(25000)
    expect(conPlata.items[0].nombre).toBe('Alto margen')
    expect(alto.razon).toMatch(/Vendes 1,8 al día/)

    // Con 3.000: la pasada de variedad reparte antes de priorizar
    const poca = await t.rpc<{ items: Array<{ nombre: string; cantidad: number }> }>(u, 'recommended_order', { p_store: s, p_plata: 3000 })
    expect(poca.items.find((i) => i.nombre === 'Alto margen')!.cantidad).toBe(2)
    expect(poca.items.find((i) => i.nombre === 'Bajo margen')!.cantidad).toBe(1)
  })
})

describe('Datos de ejemplo, cierres mensuales y radar', () => {
  it('carga dos meses, genera cierres de meses anteriores con aviso, y se borra', async () => {
    const t = await createTestDb('2026-12-02')
    const u = await t.newUser()
    const s = (await t.rpc<{ id: string }>(u, 'create_store', { p_nombre: 'Demo', p_localidad: 'Suba', p_direccion: 'Cl 1 # 2-3' })).id
    const r = await t.rpc<{ productos: number; ventas: number }>(u, 'load_demo_data', { p_store: s })
    expect(r.productos).toBe(24)
    expect(r.ventas).toBeGreaterThan(800)
    const closures = await t.rpc<Array<{ mes: string; ventas: number; top_productos: unknown[]; por_categoria: unknown[]; variacion_pct: number | null }>>(
      u, 'list_closures', { p_store: s })
    expect(closures.map((c) => c.mes)).toEqual(['2026-11-01', '2026-10-01'])
    expect(closures[0].ventas).toBeGreaterThan(0)
    expect(closures[0].top_productos.length).toBe(5)
    expect(closures[0].variacion_pct).not.toBeNull()
    const today = await t.rpc<{ avisos: Array<{ titulo: string; link: string }>; has_demo: boolean }>(u, 'today_summary', { p_store: s })
    expect(today.has_demo).toBe(true)
    expect(today.avisos.map((a) => a.titulo)).toContain('Se acabó noviembre')
    expect(today.avisos.filter((a) => a.titulo.startsWith('Se acabó'))).toHaveLength(1) // solo el último mes
    // idempotente
    expect(await t.rpc(u, 'ensure_closures', { p_store: s })).toBe(0)
    const radar = await t.rpc<Array<{ etiqueta: string }>>(u, 'product_radar', { p_store: s })
    const labels = new Set(radar.map((x) => x.etiqueta))
    expect(labels.has('estrella')).toBe(true)
    const prop = await t.rpc<unknown[]>(u, 'day_close_proposal', { p_store: s })
    expect(prop.length).toBeGreaterThan(0)
    // sin IA: las funciones de IA ya no existen y el cierre no tiene texto de IA
    await expect(t.rpc(u, 'advisor_context', { p_store: s, p_mode: 'mes' })).rejects.toThrow(/does not exist/)
    expect(closures[0]).not.toHaveProperty('resumen_ia')
    const cleared = await t.rpc<{ ventas_borradas: number }>(u, 'clear_demo_data', { p_store: s })
    expect(cleared.ventas_borradas).toBe(r.ventas)
    expect(await t.rpc<unknown[]>(u, 'list_products', { p_store: s })).toEqual([])
  })

  it('el cron run_monthly_closures crea el cierre del mes anterior el día 1', async () => {
    const t = await createTestDb('2026-11-15')
    const u = await t.newUser()
    const s = (await t.rpc<{ id: string }>(u, 'create_store', { p_nombre: 'Cron', p_localidad: 'Usme', p_direccion: 'Cl 1 # 2-3' })).id
    const p = (await t.rpc<{ product: Product }>(u, 'add_product_purchase', {
      p_store: s, p_client_id: uuid(), p_nombre: 'Pan', p_costo: 200, p_precio: 500, p_cantidad: 50 })).product
    await t.rpc(u, 'register_sale', { p_store: s, p_client_id: uuid(), p_items: [{ product_id: p.id, quantity: 4 }] })
    await t.db.exec(`set pymex.today = '2026-12-01'`)
    // Se ejecuta como lo hace pg_cron (dueño de la base)
    await t.db.query(`update public.stores set created_at = '2026-11-10' where id = $1`, [s])
    await t.db.query(`update public.sales set created_at = '2026-11-15T12:00:00-05:00' where store_id = $1`, [s])
    const n = await t.db.query<{ n: number }>('select public.run_monthly_closures() as n')
    expect(n.rows[0].n).toBe(1)
    const c = await t.rpc<Array<{ mes: string; ventas: number; ganancia: number; margen: string }>>(u, 'list_closures', { p_store: s })
    expect(c[0].mes).toBe('2026-11-01')
    expect(c[0].ventas).toBe(2000)
    expect(c[0].ganancia).toBe(1200)
    expect(Number(c[0].margen)).toBe(60)
  })
})

describe('Proveedores', () => {
  it('arma el pedido con comisión 2 % y al recibirlo suma inventario', async () => {
    const t = await createTestDb()
    const u = await t.newUser()
    const s = (await t.rpc<{ id: string }>(u, 'create_store', { p_nombre: 'Prov', p_localidad: 'Bosa', p_direccion: 'Cl 1 # 2-3' })).id
    const p = (await t.rpc<{ product: Product }>(u, 'add_product_purchase', {
      p_store: s, p_client_id: uuid(), p_nombre: 'Leche', p_costo: 3000, p_precio: 4000, p_cantidad: 2 })).product
    await expect(t.rpc(u, 'upsert_supplier', { p_store: s, p_nombre: 'Distri', p_whatsapp: '123' })).rejects.toThrow(/WHATSAPP_INVALIDO/)
    const sup = await t.rpc<{ id: string; whatsapp: string }>(u, 'upsert_supplier', {
      p_store: s, p_nombre: 'Distribuidora El Sol', p_whatsapp: '300 123 4567', p_categorias: ['lacteos'] })
    expect(sup.whatsapp).toBe('573001234567')
    const o = await t.rpc<{ id: string; total: number; comision: number; mensaje: string }>(u, 'create_supplier_order', {
      p_store: s, p_client_id: uuid(), p_supplier: sup.id, p_items: [{ product_id: p.id, cantidad: 10 }] })
    expect(o.total).toBe(30000)
    expect(o.comision).toBe(600)
    expect(o.mensaje).toContain('10 x Leche')
    await t.rpc(u, 'set_supplier_order_status', { p_store: s, p_order: o.id, p_estado: 'recibido' })
    const list = await t.rpc<Product[]>(u, 'list_products', { p_store: s })
    expect(list[0].stock).toBe(12)
    await expect(t.rpc(u, 'set_supplier_order_status', { p_store: s, p_order: o.id, p_estado: 'recibido' }))
      .rejects.toThrow(/PEDIDO_YA_CERRADO/)
  })
})

describe('v2: recuperación segura, anulación, historial y períodos', () => {
  it('el registro entrega un código XXXX-XXXX; solo nombre + localidad + código correcto recupera la tienda', async () => {
    const t = await createTestDb()
    const owner = await t.newUser()
    const s = await t.rpc<{ id: string; recovery_code: string }>(owner, 'create_store', {
      p_nombre: 'Tienda Doña Rosa', p_localidad: 'Kennedy', p_direccion: 'Calle 38 Sur # 78-12' })
    expect(s.recovery_code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/)
    // el código no se guarda en texto plano en ninguna parte
    const plain = await t.db.query(`select 1 from public.store_recovery where code_hash like '%' || $1 || '%' or salt like '%' || $1 || '%'`, [s.recovery_code.replace('-', '')])
    expect(plain.rows).toHaveLength(0)

    const phone2 = await t.newUser()
    const recover = (nombre: string, localidad: string, code: string, user = phone2) =>
      t.db.query<{ r: { store?: { id: string }; error?: string } }>('select public.recover_store($1, $2, $3, $4) as r', [nombre, localidad, code, user]).then((r) => r.rows[0].r)

    // conocer nombre y dirección ya NO basta
    expect((await recover('Tienda Doña Rosa', 'Kennedy', 'ABCD-EFGH')).error).toBe('NO_COINCIDE')
    await expect(t.rpc(phone2, 'list_products', { p_store: s.id })).rejects.toThrow(/NO_ACCESS/)
    // código correcto, escrito en minúsculas y sin guion, y nombre sin tildes
    const ok = await recover('tienda dona rosa', 'Kennedy', s.recovery_code.toLowerCase().replace('-', ''))
    expect(ok.store?.id).toBe(s.id)
    expect(await t.rpc<unknown[]>(phone2, 'list_products', { p_store: s.id })).toEqual([])
    // localidad equivocada no recupera
    expect((await recover('Tienda Doña Rosa', 'Suba', s.recovery_code)).error).toBe('NO_COINCIDE')
    // el dueño ve el aviso de seguridad
    const today = await t.rpc<{ avisos: Array<{ tipo: string }> }>(owner, 'today_summary', { p_store: s.id })
    expect(today.avisos.some((a) => a.tipo === 'seguridad')).toBe(true)
  })

  it('10 intentos fallidos bloquean la recuperación de esa tienda 1 hora (aunque luego acierten)', async () => {
    const t = await createTestDb()
    const owner = await t.newUser()
    const s = await t.rpc<{ id: string; recovery_code: string }>(owner, 'create_store', { p_nombre: 'La Esquina', p_localidad: 'Bosa', p_direccion: 'Cl 1 # 2-3' })
    const attacker = await t.newUser()
    for (let i = 0; i < 10; i++) {
      await t.db.query('select public.recover_store($1, $2, $3, $4)', ['La Esquina', 'Bosa', `ZZZZ-ZZ${String(i).padStart(2, '2')}`, attacker])
    }
    const r = await t.db.query<{ r: { error?: string } }>('select public.recover_store($1, $2, $3, $4) as r', ['La Esquina', 'Bosa', s.recovery_code, attacker])
    expect(r.rows[0].r.error).toBe('BLOQUEADA')
    // pasado el bloqueo, el código correcto funciona
    await t.db.query(`update public.store_recovery set locked_until = now() - interval '1 minute' where store_id = $1`, [s.id])
    const ok = await t.db.query<{ r: { store?: { id: string } } }>('select public.recover_store($1, $2, $3, $4) as r', ['La Esquina', 'Bosa', s.recovery_code, attacker])
    expect(ok.rows[0].r.store?.id).toBe(s.id)
  })

  it('regenerar el código invalida el anterior', async () => {
    const t = await createTestDb()
    const owner = await t.newUser()
    const s = await t.rpc<{ id: string; recovery_code: string }>(owner, 'create_store', { p_nombre: 'Reg', p_localidad: 'Usme', p_direccion: 'Cl 1 # 2-3' })
    const nuevo = await t.rpc<string>(owner, 'regenerate_recovery_code', { p_store: s.id })
    expect(nuevo).not.toBe(s.recovery_code)
    const u = await t.newUser()
    const viejo = await t.db.query<{ r: { error?: string } }>('select public.recover_store($1, $2, $3, $4) as r', ['Reg', 'Usme', s.recovery_code, u])
    expect(viejo.rows[0].r.error).toBe('NO_COINCIDE')
    const bien = await t.db.query<{ r: { store?: unknown } }>('select public.recover_store($1, $2, $3, $4) as r', ['Reg', 'Usme', nuevo, u])
    expect(bien.rows[0].r.store).toBeTruthy()
  })

  it('anular una venta devuelve el inventario, sale del historial y del resumen, y no revive al reintentar', async () => {
    const t = await createTestDb()
    const u = await t.newUser()
    const s = (await t.rpc<{ id: string }>(u, 'create_store', { p_nombre: 'Anula', p_localidad: 'Suba', p_direccion: 'Cl 1 # 2-3' })).id
    const p = (await t.rpc<{ product: Product }>(u, 'add_product_purchase', {
      p_store: s, p_client_id: uuid(), p_nombre: 'Choclitos', p_costo: 1000, p_precio: 1500, p_cantidad: 24 })).product
    const cid = uuid()
    const sale = await t.rpc<{ sale_id: string }>(u, 'register_sale', { p_store: s, p_client_id: cid, p_items: [{ product_id: p.id, quantity: 3 }] })
    let period = await t.rpc<{ ventas: number; ganancia: number; num_ventas: number }>(u, 'period_summary', { p_store: s, p_period: 'hoy' })
    expect(period).toMatchObject({ ventas: 4500, ganancia: 1500, num_ventas: 1 })
    const hist = await t.rpc<Array<{ id: string; items: unknown[] }>>(u, 'sales_history', { p_store: s })
    expect(hist).toHaveLength(1)
    expect(hist[0].items).toHaveLength(1)

    await t.rpc(u, 'void_sale', { p_store: s, p_sale: sale.sale_id })
    expect((await t.rpc<Product[]>(u, 'list_products', { p_store: s }))[0].stock).toBe(24)
    expect(await t.rpc<unknown[]>(u, 'sales_history', { p_store: s })).toEqual([])
    period = await t.rpc(u, 'period_summary', { p_store: s, p_period: 'hoy' })
    expect(period.ventas).toBe(0)
    // la cola offline reintenta la misma venta: no se vuelve a registrar
    const retry = await t.rpc<{ duplicate: boolean; voided?: boolean }>(u, 'register_sale', { p_store: s, p_client_id: cid, p_items: [{ product_id: p.id, quantity: 3 }] })
    expect(retry.voided).toBe(true)
    expect((await t.rpc<Product[]>(u, 'list_products', { p_store: s }))[0].stock).toBe(24)
    await expect(t.rpc(u, 'void_sale', { p_store: s, p_sale: sale.sale_id })).rejects.toThrow(/VENTA_NO_EXISTE/)
  })

  it('resumen por período: semana y mes comparan con el período anterior equivalente', async () => {
    const t = await createTestDb('2026-11-10')
    const u = await t.newUser()
    const s = (await t.rpc<{ id: string }>(u, 'create_store', { p_nombre: 'Per', p_localidad: 'Suba', p_direccion: 'Cl 1 # 2-3' })).id
    const p = (await t.rpc<{ product: Product }>(u, 'add_product_purchase', {
      p_store: s, p_client_id: uuid(), p_nombre: 'Pan', p_costo: 200, p_precio: 500, p_cantidad: 100 })).product
    const sell = (iso: string, q: number) => t.rpc(u, 'register_sale', { p_store: s, p_client_id: uuid(), p_sold_at: iso, p_items: [{ product_id: p.id, quantity: q }] })
    await sell('2026-11-09T12:00:00-05:00', 2)   // esta semana y este mes
    await sell('2026-11-02T12:00:00-05:00', 4)   // semana anterior, este mes
    await sell('2026-10-05T12:00:00-05:00', 6)   // mismo tramo del mes anterior (1-10 oct)
    await sell('2026-10-20T12:00:00-05:00', 8)   // fuera del tramo comparable
    const sem = await t.rpc<{ ventas: number; ventas_anterior: number }>(u, 'period_summary', { p_store: s, p_period: 'semana' })
    expect(sem).toMatchObject({ ventas: 1000, ventas_anterior: 2000 })
    const mes = await t.rpc<{ ventas: number; ventas_anterior: number; margen: string }>(u, 'period_summary', { p_store: s, p_period: 'mes' })
    expect(mes).toMatchObject({ ventas: 3000, ventas_anterior: 3000 })
    expect(Number(mes.margen)).toBe(60)
  })
})
