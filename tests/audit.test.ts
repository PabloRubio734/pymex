// Auditoría estructural de las 5 migraciones (con los privilegios por defecto de Supabase emulados).
// Revisa TODAS las tablas y funciones, no ejemplos sueltos.
import { readFileSync } from 'node:fs'
import { describe, expect, it, beforeAll } from 'vitest'
import { createTestDb, type TestDb } from './db'

const EXPECTED_TABLES = [
  'find_store_attempts', 'imports', 'monthly_closures', 'notifications', 'products', 'purchases', 'sale_items',
  'sales', 'sponsored_promos', 'store_members', 'store_recovery', 'stores', 'supplier_orders', 'suppliers', 'voided_sales',
]
// Tablas sin políticas a propósito: nadie las lee salvo el servidor (service_role).
const SERVER_ONLY = ['find_store_attempts', 'store_recovery']

describe('Auditoría previa a aplicar migraciones en Supabase', () => {
  let t: TestDb
  beforeAll(async () => {
    t = await createTestDb()
  })

  it('1. crea exactamente 15 tablas en public', async () => {
    const r = await t.db.query<{ t: string }>(`select tablename as t from pg_tables where schemaname = 'public' order by 1`)
    expect(r.rows.map((x) => x.t)).toEqual(EXPECTED_TABLES)
  })

  it('2. todas las tablas tienen RLS; las de una tienda filtran por pertenencia', async () => {
    const r = await t.db.query<{ t: string; rls: boolean; forced: boolean; store_col: boolean; policies: string | null }>(`
      select c.relname as t, c.relrowsecurity as rls, c.relforcerowsecurity as forced,
             exists (select 1 from information_schema.columns k where k.table_schema='public' and k.table_name=c.relname and k.column_name='store_id') as store_col,
             (select string_agg(p.cmd || ':' || p.roles::text || ':' || coalesce(p.qual, ''), ' ; ') from pg_policies p where p.schemaname='public' and p.tablename=c.relname) as policies
      from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind='r' order by 1`)
    for (const row of r.rows) {
      expect(row.rls, `${row.t} sin RLS`).toBe(true)
      if (SERVER_ONLY.includes(row.t)) {
        expect(row.policies, `${row.t} no debe tener políticas`).toBeNull()
        continue
      }
      expect(row.policies, `${row.t} sin políticas`).not.toBeNull()
      // solo políticas de lectura (SELECT) para authenticated; nunca para anon
      for (const pol of row.policies!.split(' ; ')) {
        const [cmd, roles] = pol.split(':')
        expect(cmd, `${row.t}: política no-SELECT`).toBe('SELECT')
        expect(roles, `${row.t}: rol`).toBe('{authenticated}')
      }
      // store_members es aún más estricta: cada usuario ve solo SUS membresías (user_id = auth.uid())
      if (row.store_col && row.t !== 'store_members') expect(row.policies, `${row.t} debe filtrar por tienda`).toMatch(/is_member\(store_id\)/)
    }
    // las tablas especiales
    const special = Object.fromEntries(r.rows.map((x) => [x.t, x.policies]))
    expect(special.stores).toMatch(/is_member\(id\)/)
    expect(special.store_members).toMatch(/user_id = auth\.uid\(\)/)
    expect(special.sponsored_promos).toMatch(/activa/)
  })

  it('3. ningún rol de usuario puede escribir tablas, y anon no puede leer nada ni ejecutar funciones', async () => {
    const write = await t.db.query<{ t: string; role: string; priv: string }>(`
      select c.relname as t, r.role, p.priv from pg_class c join pg_namespace n on n.oid=c.relnamespace
      cross join (values ('anon'), ('authenticated')) r(role)
      cross join (values ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p(priv)
      where n.nspname='public' and c.relkind='r' and has_table_privilege(r.role, c.oid, p.priv)`)
    expect(write.rows).toEqual([])
    const anonRead = await t.db.query(`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind='r' and has_table_privilege('anon', c.oid, 'SELECT')`)
    expect(anonRead.rows).toEqual([])
    const authRead = await t.db.query<{ t: string }>(`select c.relname as t from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind='r' and has_table_privilege('authenticated', c.oid, 'SELECT') order by 1`)
    expect(authRead.rows.map((x) => x.t)).toEqual(EXPECTED_TABLES.filter((x) => !SERVER_ONLY.includes(x)))
    const anonFn = await t.db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and has_function_privilege('anon', p.oid, 'EXECUTE')`)
    expect(anonFn.rows).toEqual([])
  })

  it('3b. aislamiento real: con dos tiendas con datos, cada usuario solo ve lo suyo en las 13 tablas legibles', async () => {
    const a = await t.newUser()
    const b = await t.newUser()
    const sa = (await t.rpc<{ id: string }>(a, 'create_store', { p_nombre: 'PRUEBA-A', p_localidad: 'Bosa', p_direccion: 'Cl 1 # 2-3' })).id
    const sb = (await t.rpc<{ id: string }>(b, 'create_store', { p_nombre: 'PRUEBA-B', p_localidad: 'Suba', p_direccion: 'Cl 4 # 5-6' })).id
    for (const [u, s] of [[a, sa], [b, sb]]) {
      const p = (await t.rpc<{ product: { id: string } }>(u, 'add_product_purchase', {
        p_store: s, p_client_id: crypto.randomUUID(), p_nombre: 'Pan', p_costo: 200, p_precio: 500, p_cantidad: 10 })).product
      await t.rpc(u, 'register_sale', { p_store: s, p_client_id: crypto.randomUUID(), p_items: [{ product_id: p.id, quantity: 1 }] })
      await t.rpc(u, 'upsert_supplier', { p_store: s, p_nombre: 'Distri', p_whatsapp: '3001234567' })
    }
    for (const table of EXPECTED_TABLES.filter((x) => !SERVER_ONLY.includes(x) && x !== 'sponsored_promos')) {
      const col = table === 'stores' ? 'id' : 'store_id'
      const rows = await t.selectAs<{ s: string }>(a, `select ${col}::text as s from public.${table}`)
      expect(rows.every((r) => r.s === sa), `${table}: A vio filas ajenas`).toBe(true)
    }
  })

  it('4. toda función de escritura valida pertenencia, fija search_path y corre con permisos controlados', async () => {
    const fns = await t.db.query<{ name: string; args: string; definer: boolean; config: string | null; src: string; volatile: string }>(`
      select p.proname as name, pg_get_function_identity_arguments(p.oid) as args, p.prosecdef as definer,
             array_to_string(p.proconfig, ',') as config, p.prosrc as src, p.provolatile as volatile
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and has_function_privilege('authenticated', p.oid, 'EXECUTE') order by 1`)
    const noStoreParam = ['create_store', 'my_stores', 'is_member', 'pymex_day', 'pymex_month_name', 'pymex_normalize', 'pymex_today']
    for (const f of fns.rows) {
      if (noStoreParam.includes(f.name)) continue
      expect(f.args, `${f.name} debe recibir p_store`).toMatch(/^p_store uuid/)
      expect(f.definer, `${f.name} debe ser SECURITY DEFINER`).toBe(true)
      expect(f.config, `${f.name} debe fijar search_path`).toMatch(/search_path=public/)
      expect(f.src, `${f.name} debe validar pertenencia`).toMatch(/perform assert_member\(p_store\)/)
    }
    // las escrituras críticas validan además sus datos
    const src = Object.fromEntries(fns.rows.map((f) => [f.name, f.src]))
    expect(src.register_sale).toMatch(/STOCK_INSUFICIENTE/)
    expect(src.register_sale).toMatch(/for update/)
    expect(src.register_sale).toMatch(/CANTIDAD_INVALIDA/)
    expect(src.register_sale).toMatch(/client_id/)
    expect(src.add_product_purchase).toMatch(/COSTO_INVALIDO/)
    expect(src.adjust_stock).toMatch(/stock \+ p_delta >= 0/)
    expect(src.apply_import).toMatch(/on conflict \(store_id, fingerprint\) do nothing/)
    expect(src.void_sale).toMatch(/VENTA_IMPORTADA/)
    expect(src.create_store).toMatch(/NO_AUTH/)
    // y la base de datos lo garantiza aunque una función fallara
    const checks = await t.db.query<{ def: string }>(`select pg_get_constraintdef(oid) as def from pg_constraint where conrelid='public.products'::regclass and contype='c'`)
    expect(checks.rows.map((c) => c.def).join(' ')).toMatch(/stock >= 0/)
  })

  it('4b. compatible con pg_safeupdate de Supabase: ninguna función hace DELETE/UPDATE sin WHERE', async () => {
    const fns = await t.db.query<{ name: string; src: string }>(`select p.proname as name, p.prosrc as src from pg_proc p
      join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'`)
    for (const f of fns.rows) {
      for (const stmt of f.src.split(';')) {
        const s = stmt.replace(/--[^\n]*/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase()
        if (/^(delete from|update)\b/.test(s) && !/\bwhere\b/.test(s)) throw new Error(`${f.name}: "${s.slice(0, 60)}" sin WHERE`)
      }
    }
  })

  it('5. el cron corre el día 1 a las 00:05 de Bogotá (05:05 UTC, Colombia no tiene horario de verano)', () => {
    const sql = readFileSync('supabase/migrations/20261201000004_cron.sql', 'utf8')
    const expr = sql.match(/cron\.schedule\(\s*'pymex-cierre-mensual',\s*'([^']+)'/)![1]
    expect(expr).toBe('5 5 1 * *')
    const [min, hourUtc, day] = expr.split(' ').map(Number)
    const run = new Date(Date.UTC(2027, 0, day, hourUtc, min))
    const bogota = new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(run)
    const get = (t: string) => bogota.find((p) => p.type === t)!.value
    expect([get('day'), get('hour'), get('minute')]).toEqual(['1', '00', '05'])
    expect(sql).toMatch(/run_monthly_closures\(\)/)
  })

  it('6. la recuperación por código funciona con usuarios anónimos y solo la invoca el servidor', async () => {
    const owner = await t.newUser() // auth.users con is_anonymous = true (como signInAnonymously)
    const s = await t.rpc<{ id: string; recovery_code: string }>(owner, 'create_store', { p_nombre: 'PRUEBA-C', p_localidad: 'Usme', p_direccion: 'Cl 9 # 9-9' })
    const otherDevice = await t.newUser()
    const anon = await t.db.query<{ a: boolean }>('select is_anonymous as a from auth.users where id = $1', [otherDevice])
    expect(anon.rows[0].a).toBe(true)
    const r = await t.db.query<{ r: { store?: { id: string } } }>('select public.recover_store($1,$2,$3,$4) as r', ['PRUEBA-C', 'Usme', s.recovery_code, otherDevice])
    expect(r.rows[0].r.store?.id).toBe(s.id)
    const can = await t.db.query<{ auth: boolean; svc: boolean }>(`select has_function_privilege('authenticated', 'public.recover_store(text,text,text,uuid)', 'EXECUTE') as auth,
      has_function_privilege('service_role', 'public.recover_store(text,text,text,uuid)', 'EXECUTE') as svc`)
    expect(can.rows[0]).toEqual({ auth: false, svc: true })
    const cfg = readFileSync('supabase/config.toml', 'utf8')
    expect(cfg).toMatch(/enable_anonymous_sign_ins = true/)
    expect(cfg).toMatch(/\[functions\.recover-store\]\s*\nverify_jwt = true/)
  })
})
