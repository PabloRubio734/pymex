// Utilidades HTTP para Edge Functions (Deno).
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0'

// Orígenes permitidos (CORS): lista separada por comas; admite comodín en el subdominio,
// ej. "https://pymex-nine.vercel.app,https://*-pablo-ru-bio.vercel.app,http://localhost:5173".
// Sin la variable, permite cualquier origen (las funciones igual exigen una sesión válida).
const ALLOWED = (Deno.env.get('PYMEX_ALLOWED_ORIGIN') ?? '*').split(',').map((s) => s.trim()).filter(Boolean)

export function originAllowed(origin: string | null, allowed = ALLOWED): boolean {
  if (allowed.includes('*')) return true
  if (!origin) return false
  return allowed.some((pattern) => {
    if (!pattern.includes('*')) return pattern === origin
    const re = new RegExp('^' + pattern.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\/]/g, '\\$&')).join('[a-z0-9-]+') + '$')
    return re.test(origin)
  })
}

function corsFor(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin')
  const base: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
  if (ALLOWED.includes('*')) return { ...base, 'Access-Control-Allow-Origin': '*' }
  return originAllowed(origin) ? { ...base, 'Access-Control-Allow-Origin': origin! } : base
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } })
}

/** Servidor con CORS por petición, preflight y solo POST. */
export function serve(handler: (req: Request) => Promise<Response>) {
  Deno.serve(async (req) => {
    const cors = corsFor(req)
    if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
    const res = req.method === 'POST' ? await handler(req) : json({ error: 'METODO_NO_PERMITIDO' }, 405)
    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v)
    return res
  })
}

/** Cliente con la sesión del usuario: RLS y assert_member aplican normalmente. */
export function userClient(req: Request): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: { persistSession: false },
  })
}

/** Cliente con privilegios de servidor. Usar SOLO para operaciones ya validadas. */
export function serviceClient(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  })
}

export async function requireUser(req: Request) {
  const client = userClient(req)
  const { data, error } = await client.auth.getUser()
  if (error || !data.user) return { client, user: null }
  return { client, user: data.user }
}
