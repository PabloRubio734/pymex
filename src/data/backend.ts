// Contrato común de los dos backends:
//  - SupabaseBackend: producción (Postgres + Auth anónima + Edge Functions).
//  - LocalBackend: el MISMO SQL corriendo en el navegador con PGlite
//    (para usar/demostrar la app sin servidor; datos solo en este dispositivo).
import type { ColumnMapping, ImportPreview, RecoverStoreResult, SessionUser } from './types'

export type BackendMode = 'supabase' | 'local'

export interface Backend {
  mode: BackendMode

  getUser(): Promise<SessionUser | null>
  ensureSession(): Promise<SessionUser>
  signOut(): Promise<void>
  onAuthChange(cb: () => void): () => void

  rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T>

  /** Vincula este dispositivo a una tienda con nombre + localidad + código de recuperación. */
  recoverStore(input: { nombre: string; localidad: string; codigo: string }): Promise<RecoverStoreResult>
  importPreview(input: {
    storeId: string
    rows: Array<Record<string, unknown>>
    mapping: ColumnMapping
    aliases: Record<string, string>
  }): Promise<ImportPreview>
}
