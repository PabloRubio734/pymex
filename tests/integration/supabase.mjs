// Pruebas de integración contra el proyecto Supabase REAL (API pública + Edge Functions).
// Crea datos marcados "PRUEBA-PYMEX-<marca>" que luego se borran con tests/integration/cleanup.mjs.
// Uso: VITE_SUPABASE_URL=… VITE_SUPABASE_ANON_KEY=… node tests/integration/supabase.mjs
import { createClient } from '@supabase/supabase-js'

const URL = process.env.VITE_SUPABASE_URL
const KEY = process.env.VITE_SUPABASE_ANON_KEY
if (!URL || !KEY) throw new Error('Faltan VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY')
const MARK = `PRUEBA-PYMEX-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}`
const uuid = () => crypto.randomUUID()
let fails = 0
const results = []
const check = (ok, msg) => { results.push(`${ok ? '✓' : '✗'} ${msg}`); if (!ok) fails++ }
const client = () => createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } })

async function device() {
  const sb = client()
  const { data, error } = await sb.auth.signInAnonymously()
  if (error) throw new Error('signInAnonymously: ' + error.message)
  return { sb, user: data.user }
}
const rpc = async (sb, fn, args) => {
  const { data, error } = await sb.rpc(fn, args)
  if (error) throw Object.assign(new Error(error.message), { code: error.code })
  return data
}
const fails_with = async (p, re) => { try { await p; return false } catch (e) { return re.test(e.message) } }

// ---------------------------------------------------------------- tienda A
const A = await device()
check(A.user?.is_anonymous === true, 'Autenticación anónima activa (signInAnonymously)')
const storeA = await rpc(A.sb, 'create_store', { p_nombre: `${MARK} Doña Rosa`, p_localidad: 'Kennedy', p_direccion: 'Calle 38 Sur # 78-12' })
check(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/.test(storeA.recovery_code), 'Crear tienda devuelve código de recuperación XXXX-XXXX')
const mine = await rpc(A.sb, 'my_stores', {})
check(mine.length === 1 && mine[0].tamano === 'mediana' && mine[0].plata_disponible === null, 'my_stores: 1 tienda, tamaño mediana, sin plata definida')

const choc = (await rpc(A.sb, 'add_product_purchase', {
  p_store: storeA.id, p_client_id: uuid(), p_nombre: 'Choclitos', p_costo: 1000, p_precio: 1500, p_cantidad: 24, p_categoria: 'mecato' })).product
check(choc.stock === 24, 'Agregar 24 Choclitos ($1.000 / $1.500) → stock 24')

const saleCid = uuid()
const sale = await rpc(A.sb, 'register_sale', { p_store: storeA.id, p_client_id: saleCid, p_items: [{ product_id: choc.id, quantity: 3 }] })
check(sale.total === 4500, 'Venta de 3 Choclitos → total $4.500')
const dup = await rpc(A.sb, 'register_sale', { p_store: storeA.id, p_client_id: saleCid, p_items: [{ product_id: choc.id, quantity: 3 }] })
check(dup.duplicate === true && dup.sale_id === sale.sale_id, 'Reenviar la misma venta (mismo client_id) no la duplica')
let prods = await rpc(A.sb, 'list_products', { p_store: storeA.id })
check(prods[0].stock === 21, `Quedan 21 Choclitos (hay ${prods[0].stock})`)
const hoy = await rpc(A.sb, 'period_summary', { p_store: storeA.id, p_period: 'hoy' })
check(hoy.ventas === 4500 && hoy.ganancia === 1500 && hoy.num_ventas === 1, `Hoy: ventas $4.500, ganancia $1.500, 1 venta (${hoy.ventas}/${hoy.ganancia}/${hoy.num_ventas})`)
check(await fails_with(rpc(A.sb, 'register_sale', { p_store: storeA.id, p_client_id: uuid(), p_items: [{ product_id: choc.id, quantity: 999 }] }), /STOCK_INSUFICIENTE/),
  'Vender más de lo que hay se rechaza (STOCK_INSUFICIENTE)')
check(await fails_with(rpc(A.sb, 'adjust_stock', { p_store: storeA.id, p_product: choc.id, p_delta: -1000 }), /STOCK_NEGATIVO/), 'El inventario nunca queda negativo')
prods = await rpc(A.sb, 'list_products', { p_store: storeA.id })
check(prods[0].stock === 21, 'Tras los rechazos el stock sigue en 21')

const s2 = await rpc(A.sb, 'register_sale', { p_store: storeA.id, p_client_id: uuid(), p_items: [{ product_id: choc.id, quantity: 2 }] })
await rpc(A.sb, 'void_sale', { p_store: storeA.id, p_sale: s2.sale_id })
prods = await rpc(A.sb, 'list_products', { p_store: storeA.id })
const hist = await rpc(A.sb, 'sales_history', { p_store: storeA.id })
check(prods[0].stock === 21 && hist.length === 1, 'Anular una venta devuelve el inventario y la quita del historial')

const rows = [
  { fingerprint: `${MARK}-1`, product_id: choc.id, quantity: 2, price: 1500, sold_at: new Date().toISOString() },
  { fingerprint: `${MARK}-2`, product_id: choc.id, quantity: -1, price: 1500, sold_at: new Date().toISOString() },
]
const imp1 = await rpc(A.sb, 'apply_import', { p_store: storeA.id, p_archivo: `${MARK}.csv`, p_rows: rows, p_filas_leidas: 2 })
const imp2 = await rpc(A.sb, 'apply_import', { p_store: storeA.id, p_archivo: `${MARK}.csv`, p_rows: rows, p_filas_leidas: 2 })
prods = await rpc(A.sb, 'list_products', { p_store: storeA.id })
check(imp1.actualizadas === 2 && imp2.duplicadas === 2 && imp2.actualizadas === 0 && prods[0].stock === 20,
  `Importación: aplica venta + devolución; reimportar no duplica (stock ${prods[0].stock})`)

// Edge Function import-sales (vista previa)
const { data: preview, error: pErr } = await A.sb.functions.invoke('import-sales', {
  body: { store_id: storeA.id, mapping: { producto: 'p', cantidad: 'c' }, rows: [{ p: 'choclitos', c: '1' }, { p: 'Producto raro', c: '2' }] },
})
check(!pErr && preview.leidas === 2 && preview.sinReconocer.length === 1 && preview.rows[0].product_id === choc.id,
  `Edge Function import-sales: reconoce productos y marca desconocidos${pErr ? ' — ' + pErr.message : ''}`)

// Pedido recomendado y proveedor
await rpc(A.sb, 'update_store_settings', { p_store: storeA.id, p_plata_disponible: 100000 })
const order = await rpc(A.sb, 'recommended_order', { p_store: storeA.id })
check(order.cobertura_dias === 14 && order.plata_disponible === 100000, 'Pedido recomendado calculado en SQL (cobertura 14 días, plata $100.000)')
const sup = await rpc(A.sb, 'upsert_supplier', { p_store: storeA.id, p_nombre: `${MARK} Distri`, p_whatsapp: '3001234567' })
const so = await rpc(A.sb, 'create_supplier_order', { p_store: storeA.id, p_client_id: uuid(), p_supplier: sup.id, p_items: [{ product_id: choc.id, cantidad: 10 }] })
check(so.total === 10000 && so.comision === 200, 'Pedido a proveedor con comisión del 2 %')

// ---------------------------------------------------------------- tienda B (aislamiento)
const B = await device()
const storeB = await rpc(B.sb, 'create_store', { p_nombre: `${MARK} La Esquina`, p_localidad: 'Suba', p_direccion: 'Carrera 100 # 140-20' })
for (const table of ['stores', 'store_members', 'products', 'purchases', 'sales', 'sale_items', 'imports', 'suppliers', 'supplier_orders', 'notifications', 'monthly_closures', 'voided_sales']) {
  const { data, error } = await B.sb.from(table).select('*')
  const foreign = (data ?? []).filter((r) => (r.store_id ?? r.id) === storeA.id)
  check(!error && foreign.length === 0, `Aislamiento: la tienda B no ve filas de A en ${table}`)
}
for (const [fn, args] of [
  ['list_products', { p_store: storeA.id }],
  ['register_sale', { p_store: storeA.id, p_client_id: uuid(), p_items: [{ product_id: choc.id, quantity: 1 }] }],
  ['adjust_stock', { p_store: storeA.id, p_product: choc.id, p_delta: 5 }],
  ['update_product', { p_store: storeA.id, p_product: choc.id, p_precio: 1 }],
  ['void_sale', { p_store: storeA.id, p_sale: sale.sale_id }],
  ['regenerate_recovery_code', { p_store: storeA.id }],
]) check(await fails_with(rpc(B.sb, fn, args), /NO_ACCESS/), `Aislamiento: B no puede ejecutar ${fn} sobre la tienda A`)
const writes = await B.sb.from('products').update({ stock: 0 }).eq('id', choc.id).select()
const inserts = await B.sb.from('sales').insert({ store_id: storeB.id })
check(Boolean(writes.error) && Boolean(inserts.error), 'Nadie puede escribir tablas directamente (ni en su propia tienda)')
check(await fails_with(rpc(B.sb, 'recover_store', { p_nombre: `${MARK} Doña Rosa`, p_localidad: 'Kennedy', p_code: storeA.recovery_code, p_user: B.user.id }), /permission denied|not find|PGRST/),
  'recover_store no se puede llamar directamente desde el navegador')
prods = await rpc(A.sb, 'list_products', { p_store: storeA.id })
check(prods[0].stock === 20 && prods[0].precio === 1500, 'La tienda A quedó intacta tras los intentos de B')
const anonOnly = client()
const { data: anonRows } = await anonOnly.from('stores').select('*')
check((anonRows ?? []).length === 0, 'Sin sesión no se lee ninguna tienda')

// ---------------------------------------------------------------- recuperación (Edge Function recover-store)
const C = await device() // "otro celular"
const wrong = await C.sb.functions.invoke('recover-store', { body: { nombre: `${MARK} Doña Rosa`, localidad: 'Kennedy', codigo: 'ABCD-EFGH' } })
check(wrong.error?.context?.status === 404, `recover-store: código incorrecto → 404 (${wrong.error?.context?.status})`)
const onlyAddress = await C.sb.functions.invoke('recover-store', { body: { nombre: `${MARK} Doña Rosa`, localidad: 'Kennedy', codigo: 'Calle 38 Sur # 78-12' } })
check(Boolean(onlyAddress.error), 'recover-store: conocer la dirección ya no basta')
const right = await C.sb.functions.invoke('recover-store', { body: { nombre: `${MARK.toLowerCase()} dona rosa`, localidad: 'Kennedy', codigo: storeA.recovery_code.toLowerCase() } })
check(!right.error && right.data?.store?.id === storeA.id, `recover-store: código correcto vincula el nuevo celular${right.error ? ' — ' + right.error.message : ''}`)
const cProds = await rpc(C.sb, 'list_products', { p_store: storeA.id })
check(cProds[0]?.stock === 20, 'El celular recuperado ve los datos de la tienda')
const today = await rpc(A.sb, 'today_summary', { p_store: storeA.id })
check(today.avisos.some((a) => a.tipo === 'seguridad'), 'El dueño recibe el aviso «Un celular nuevo entró a tu tienda»')

// CORS
const cors = async (origin) => (await fetch(`${URL}/functions/v1/recover-store`, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' } })).headers.get('access-control-allow-origin')
check(await cors('https://pymex-nine.vercel.app') === 'https://pymex-nine.vercel.app', 'CORS permite el dominio de producción')
check(await cors('https://pymex-abc123-pablo-ru-bio.vercel.app') === 'https://pymex-abc123-pablo-ru-bio.vercel.app', 'CORS permite los previews del equipo')
check(!(await cors('https://evil.example.com')), 'CORS rechaza otros orígenes')

console.log(results.join('\n'))
console.log(`\nMarca de los datos de prueba: ${MARK}`)
console.log(fails ? `${fails} comprobación(es) fallaron` : 'Todas las pruebas de integración pasaron')
process.exit(fails ? 1 : 0)
