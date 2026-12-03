import type { Backend } from './backend'
import { createLocalBackend } from './localBackend'
import { createSupabaseBackend } from './supabaseBackend'

// Solo la URL y la clave PÚBLICA (anon) de Supabase van al frontend.
// La service_role y la clave de IA viven como secretos de las Edge Functions.
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
const forceLocal = import.meta.env.VITE_PYMEX_MODE === 'local'

export function createBackend(): Backend {
  if (url && anon && !forceLocal) return createSupabaseBackend(url, anon)
  return createLocalBackend()
}
