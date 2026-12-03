// "Ya tengo una cuenta": vincula este dispositivo (sesión anónima) a una tienda
// con nombre + localidad + CÓDIGO DE RECUPERACIÓN. El código se verifica en SQL
// (hash con sal) y la tienda se bloquea 1 hora tras 10 fallos.
// Además: máximo 5 intentos fallidos cada 10 minutos por dispositivo y 30 por IP.
import { json, requireUser, serve, serviceClient } from '../_shared/http.ts'

const WINDOW_MS = 10 * 60 * 1000
const MAX_PER_DEVICE = 5
const MAX_PER_IP = 30

serve(async (req) => {

  const { user } = await requireUser(req)
  if (!user) return json({ error: 'NO_AUTH' }, 401)

  let body: { nombre?: string; localidad?: string; codigo?: string }
  try {
    body = await req.json()
  } catch {
    return json({ error: 'DATOS_INVALIDOS' }, 400)
  }
  const nombre = String(body.nombre ?? '').slice(0, 80)
  const localidad = String(body.localidad ?? '').slice(0, 40)
  const codigo = String(body.codigo ?? '').slice(0, 20)
  if (!nombre.trim() || !localidad || !codigo.trim()) return json({ error: 'DATOS_INVALIDOS' }, 400)

  const admin = serviceClient()
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'desconocida'
  const since = new Date(Date.now() - WINDOW_MS).toISOString()

  const [{ count: byUser }, { count: byIp }] = await Promise.all([
    admin.from('find_store_attempts').select('id', { count: 'exact', head: true })
      .eq('user_id', user.id).eq('success', false).gte('created_at', since),
    admin.from('find_store_attempts').select('id', { count: 'exact', head: true })
      .eq('ip', ip).eq('success', false).gte('created_at', since),
  ])
  if ((byUser ?? 0) >= MAX_PER_DEVICE || (byIp ?? 0) >= MAX_PER_IP) {
    return json({ error: 'DEMASIADOS_INTENTOS', retry_after_minutes: 10 }, 429)
  }

  const { data, error } = await admin.rpc('recover_store', {
    p_nombre: nombre, p_localidad: localidad, p_code: codigo, p_user: user.id,
  })
  if (error) return json({ error: 'ERROR_SERVIDOR' }, 500)
  const result = data as { store?: unknown; error?: string }

  await admin.from('find_store_attempts').insert({ user_id: user.id, ip, success: Boolean(result.store) })

  if (result.store) return json({ store: result.store })
  if (result.error === 'BLOQUEADA') return json({ error: 'BLOQUEADA' }, 423)
  return json({ error: 'NO_ENCONTRADA' }, 404)
})
