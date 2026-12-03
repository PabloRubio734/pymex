// Backend local: las mismas migraciones SQL de Supabase corriendo en el navegador
// (PGlite + IndexedDB). Sirve para usar Pymex sin servidor; los datos viven solo
// en este dispositivo. La app lo indica en el menú «Más» y en «Acerca de».
import type { PGlite } from '@electric-sql/pglite'
import { PymexError } from '@/lib/errors'
import { matchRows, parseRows, summarize } from '@shared/importer.ts'
import type { Backend } from './backend'
import type { CatalogItem } from '@shared/importer.ts'
import type { Store } from './types'
import { buildCall } from './local/encode'

const USER_KEY = 'pymex.local.user'
const ATTEMPTS_KEY = 'pymex.local.recoverAttempts'
const listeners = new Set<() => void>()

function readUser(): string | null {
  try {
    return localStorage.getItem(USER_KEY)
  } catch {
    return null
  }
}

/** Aplica las migraciones pendientes según la versión guardada en la base local. */
async function migrate(pg: PGlite) {
  // El SQL solo se descarga en modo local (no viaja en el paquete principal).
  const { SCHEMA_STEPS } = await import('./local/schema')
  const hasStores = (await pg.query<{ v: string | null }>(`select to_regclass('public.stores')::text as v`)).rows[0]?.v
  await pg.exec('create schema if not exists pymex_local; create table if not exists pymex_local.meta (version int not null)')
  let version = 0
  if (hasStores) {
    // v1 guardaba la versión en public.pymex_local_meta
    const legacy = (await pg.query<{ v: string | null }>(`select to_regclass('public.pymex_local_meta')::text as v`)).rows[0]?.v
    const row = (await pg.query<{ version: number }>('select version from pymex_local.meta limit 1')).rows[0]
    version = row?.version ?? (legacy ? (await pg.query<{ version: number }>('select version from public.pymex_local_meta limit 1')).rows[0]?.version ?? 1 : 1)
    if (legacy) await pg.exec('drop table public.pymex_local_meta')
  }
  for (const step of SCHEMA_STEPS) {
    if (step.version <= version) continue
    for (const sql of step.scripts) await pg.exec(sql)
    version = step.version
  }
  await pg.exec(`delete from pymex_local.meta; insert into pymex_local.meta values (${version});`)
  await pg.syncToFs()
}

export function createLocalBackend(dataDir = 'idb://pymex'): Backend {
  let dbPromise: Promise<PGlite> | null = null

  function db(): Promise<PGlite> {
    if (!dbPromise) {
      dbPromise = (async () => {
        const { PGlite } = await import('@electric-sql/pglite')
        const pg = await PGlite.create(dataDir) // durabilidad completa: cada escritura queda guardada
        await migrate(pg)
        return pg
      })()
      dbPromise.catch(() => (dbPromise = null))
    }
    return dbPromise
  }

  async function asUser<T>(user: string | null, sql: string, params: unknown[] = []): Promise<T> {
    const pg = await db()
    try {
      const result = await pg.transaction(async (tx) => {
        await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user ?? ''])
        await tx.exec('set local role authenticated')
        const r = await tx.query<{ r: T }>(sql, params)
        return r.rows[0]?.r as T
      })
      // PGlite no copia a IndexedDB dentro de transaction() (ni en el COMMIT):
      // se fuerza aquí para que una venta no se pierda si el celular cierra la app.
      await pg.syncToFs()
      return result
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      throw new PymexError(msg.split(':')[0].trim(), msg)
    }
  }

  const emit = () => listeners.forEach((l) => l())

  const backend: Backend = {
    mode: 'local',

    async getUser() {
      const id = readUser()
      return id ? { id, isAnonymous: true } : null
    },

    async ensureSession() {
      const existing = readUser()
      const id = existing ?? crypto.randomUUID()
      const pg = await db()
      await pg.query('insert into auth.users (id) values ($1) on conflict do nothing', [id])
      await pg.syncToFs()
      if (existing) return { id, isAnonymous: true }
      localStorage.setItem(USER_KEY, id)
      emit()
      return { id, isAnonymous: true }
    },

    async signOut() {
      localStorage.removeItem(USER_KEY)
      emit()
    },

    onAuthChange(cb) {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },

    async rpc<T>(fn: string, args: Record<string, unknown> = {}) {
      const { sql, params } = buildCall(fn, args)
      return asUser<T>(readUser(), sql, params)
    },

    async recoverStore(input) {
      // Misma función SQL que usa la Edge Function recover-store, con el mismo límite por dispositivo.
      const now = Date.now()
      let attempts: number[] = []
      try {
        attempts = (JSON.parse(localStorage.getItem(ATTEMPTS_KEY) ?? '[]') as number[]).filter((t) => now - t < 600_000)
      } catch {
        attempts = []
      }
      if (attempts.length >= 5) return { ok: false, reason: 'rate_limited' }
      const user = await backend.ensureSession()
      const pg = await db()
      const r = await pg.query<{ r: { store?: Store; error?: string } }>(
        'select public.recover_store($1, $2, $3, $4) as r', [input.nombre, input.localidad, input.codigo, user.id])
      await pg.syncToFs()
      const out = r.rows[0].r
      if (out.store) return { ok: true, store: out.store }
      attempts.push(now)
      localStorage.setItem(ATTEMPTS_KEY, JSON.stringify(attempts))
      return { ok: false, reason: out.error === 'BLOQUEADA' ? 'locked' : 'not_found' }
    },

    async importPreview({ storeId, rows, mapping, aliases }) {
      const catalog = await backend.rpc<CatalogItem[]>('list_products', { p_store: storeId })
      const matched = await matchRows(parseRows(rows, mapping), catalog, aliases)
      const existing = await backend.rpc<string[] | null>('existing_fingerprints', {
        p_store: storeId, p_fingerprints: matched.map((m) => m.fingerprint),
      })
      return summarize(matched, new Set(existing ?? []))
    },
  }
  return backend
}
