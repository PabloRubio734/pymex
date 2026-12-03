// Borra SOLO los datos de prueba (tiendas "PRUEBA-PYMEX-…" / "PRUEBA-E2E-…") y las
// sesiones anónimas que las pruebas crearon. Por defecto es un simulacro: solo cuenta.
// Uso: node tests/integration/cleanup.mjs <ruta-al-proyecto> [--apply]
// Requiere: supabase/.temp/pooler-url (supabase link) y SUPABASE_DB_PASSWORD en .env.supabase.local
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const root = process.argv[2] ?? '.'
const apply = process.argv.includes('--apply')
const require = createRequire(process.env.PG_MODULE_DIR ? join(process.env.PG_MODULE_DIR, 'x.js') : import.meta.url)
const { Client } = require('pg')

const url = new URL(readFileSync(join(root, 'supabase/.temp/pooler-url'), 'utf8').trim())
url.password = readFileSync(join(root, '.env.supabase.local'), 'utf8').match(/^SUPABASE_DB_PASSWORD=(.*)$/m)[1]
const TEST = `nombre ~ '^PRUEBA-(PYMEX|E2E)-'`

const c = new Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } })
await c.connect()
const one = async (sql, p = []) => (await c.query(sql, p)).rows
try {
  await c.query('begin')
  const stores = await one(`select id, nombre from public.stores where ${TEST}`)
  const others = await one(`select count(*)::int n from public.stores where not (${TEST})`)
  const storeIds = stores.map((s) => s.id)
  // usuarios de prueba: miembros de tiendas de prueba que NO pertenecen a ninguna tienda real,
  // más sesiones anónimas sin ninguna tienda (intentos de recuperación de las pruebas)
  const users = await one(`
    select u.id from auth.users u
    where u.is_anonymous and (
      (exists (select 1 from public.store_members m where m.user_id = u.id and m.store_id = any($1::uuid[]))
        and not exists (select 1 from public.store_members m where m.user_id = u.id and not (m.store_id = any($1::uuid[]))))
      or not exists (select 1 from public.store_members m where m.user_id = u.id))`, [storeIds])
  const userIds = users.map((u) => u.id)
  console.log(`Tiendas de prueba: ${stores.length} · tiendas reales (no se tocan): ${others[0].n} · sesiones anónimas de prueba: ${userIds.length}`)
  for (const s of stores) console.log('  -', s.nombre)

  if (!apply) {
    await c.query('rollback')
    console.log('\nSimulacro: no se borró nada. Ejecuta con --apply para borrar.')
  } else {
    const items = await c.query('delete from public.sale_items where store_id = any($1::uuid[])', [storeIds])
    const st = await c.query('delete from public.stores where id = any($1::uuid[])', [storeIds]) // el resto cae en cascada
    const att = await c.query('delete from public.find_store_attempts where user_id = any($1::uuid[])', [userIds])
    const au = await c.query('delete from auth.users where id = any($1::uuid[]) and is_anonymous', [userIds])
    const left = await one(`select
      (select count(*) from public.stores where ${TEST})::int tiendas,
      (select count(*) from public.products p where not exists (select 1 from public.stores s where s.id = p.store_id))::int huerfanos`)
    if (left[0].tiendas !== 0 || left[0].huerfanos !== 0) throw new Error('quedaron restos; se revierte todo')
    await c.query('commit')
    console.log(`\nBorrado: ${st.rowCount} tiendas (con productos, ventas, cierres, avisos… en cascada), ${items.rowCount} ítems de venta, ${att.rowCount} intentos, ${au.rowCount} sesiones anónimas.`)
  }
} catch (e) {
  await c.query('rollback').catch(() => undefined)
  console.error('ERROR (nada se borró):', e.message)
  process.exitCode = 1
} finally {
  await c.end()
}
