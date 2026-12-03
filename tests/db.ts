// Base de datos real (Postgres en WASM) con las mismas migraciones de Supabase.
import { PGlite } from '@electric-sql/pglite'
import { MIGRATIONS } from '../src/data/local/schema'
import { buildCall } from '../src/data/local/encode'

export type TestDb = Awaited<ReturnType<typeof createTestDb>>

export async function createTestDb(today?: string) {
  const db = new PGlite()
  for (const sql of MIGRATIONS) await db.exec(sql)
  if (today) await db.exec(`set pymex.today = '${today}'`)

  async function newUser(): Promise<string> {
    const id = crypto.randomUUID()
    await db.query('insert into auth.users (id) values ($1)', [id])
    return id
  }

  /** Ejecuta una función RPC como un usuario autenticado (con RLS y privilegios reales). */
  async function rpc<T = unknown>(user: string | null, fn: string, args: Record<string, unknown> = {}): Promise<T> {
    const { sql: call, params } = buildCall(fn, args)
    await db.exec(`set request.jwt.claim.sub = '${user ?? ''}'; set role authenticated;`)
    try {
      const res = await db.query<{ r: T }>(call, params)
      return res.rows[0]?.r as T
    } finally {
      await db.exec('reset role')
    }
  }

  /** Consulta directa a tablas como usuario autenticado (para probar RLS). */
  async function selectAs<T = Record<string, unknown>>(user: string, sql: string): Promise<T[]> {
    await db.exec(`set request.jwt.claim.sub = '${user}'; set role authenticated;`)
    try {
      return (await db.query<T>(sql)).rows
    } finally {
      await db.exec('reset role')
    }
  }

  return { db, newUser, rpc, selectAs }
}
