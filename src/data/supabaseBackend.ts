import { createClient, FunctionsHttpError, type SupabaseClient } from '@supabase/supabase-js'
import { PymexError } from '@/lib/errors'
import type { Backend } from './backend'
import type { ImportPreview, Store } from './types'

export function createSupabaseBackend(url: string, anonKey: string): Backend {
  const sb: SupabaseClient = createClient(url, anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'pymex-auth' },
  })

  async function invoke<T>(name: string, body: Record<string, unknown>): Promise<T> {
    const { data, error } = await sb.functions.invoke(name, { body })
    if (error) {
      if (error instanceof FunctionsHttpError) {
        const res = error.context as Response
        let payload: { error?: string } = {}
        try {
          payload = await res.json()
        } catch {
          /* cuerpo vacío */
        }
        throw new PymexError(payload.error ?? 'ERROR_SERVIDOR', payload.error, res.status)
      }
      throw new PymexError('RED', error.message)
    }
    return data as T
  }

  const backend: Backend = {
    mode: 'supabase',

    async getUser() {
      const { data } = await sb.auth.getSession()
      const u = data.session?.user
      return u ? { id: u.id, isAnonymous: Boolean(u.is_anonymous) } : null
    },

    async ensureSession() {
      const current = await backend.getUser()
      if (current) return current
      const { data, error } = await sb.auth.signInAnonymously()
      if (error || !data.user) throw new PymexError('NO_AUTH', error?.message)
      return { id: data.user.id, isAnonymous: true }
    },

    async signOut() {
      await sb.auth.signOut()
    },

    onAuthChange(cb) {
      const { data } = sb.auth.onAuthStateChange(() => cb())
      return () => data.subscription.unsubscribe()
    },

    async rpc<T>(fn: string, args: Record<string, unknown> = {}) {
      const { data, error } = await sb.rpc(fn, args)
      if (error) throw new PymexError(error.code ?? 'SQL', error.message)
      return data as T
    },

    async recoverStore(input) {
      try {
        const r = await invoke<{ store: Store }>('recover-store', input)
        return { ok: true, store: r.store }
      } catch (e) {
        if (e instanceof PymexError && e.status === 404) return { ok: false, reason: 'not_found' }
        if (e instanceof PymexError && e.status === 423) return { ok: false, reason: 'locked' }
        if (e instanceof PymexError && e.status === 429) return { ok: false, reason: 'rate_limited' }
        throw e
      }
    },

    importPreview(input) {
      return invoke<ImportPreview>('import-sales', {
        store_id: input.storeId, rows: input.rows, mapping: input.mapping, aliases: input.aliases,
      })
    },
  }
  return backend
}
