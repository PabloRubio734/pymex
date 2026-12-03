// Procesa un reporte de caja ya leído en el celular (filas + mapeo de columnas):
// normaliza filas, reconoce productos (código de barras, alias, nombre parecido),
// calcula huellas y detecta duplicados. Devuelve la vista previa; aplicar es
// la función SQL apply_import (transaccional e idempotente por huella).
import { json, requireUser, serve } from '../_shared/http.ts'
import { type ColumnMapping, matchRows, parseRows, summarize } from '../_shared/importer.ts'

const MAX_ROWS = 5000

serve(async (req) => {
  const { client, user } = await requireUser(req)
  if (!user) return json({ error: 'NO_AUTH' }, 401)

  let body: { store_id?: string; rows?: Array<Record<string, unknown>>; mapping?: ColumnMapping; aliases?: Record<string, string> }
  try {
    body = await req.json()
  } catch {
    return json({ error: 'DATOS_INVALIDOS' }, 400)
  }
  if (!body.store_id || !Array.isArray(body.rows) || !body.mapping?.producto || !body.mapping?.cantidad) {
    return json({ error: 'DATOS_INVALIDOS' }, 400)
  }
  if (body.rows.length > MAX_ROWS) return json({ error: 'ARCHIVO_MUY_GRANDE', max: MAX_ROWS }, 413)

  const { data: catalog, error } = await client.rpc('list_products', { p_store: body.store_id })
  if (error) return json({ error: 'NO_ACCESS' }, 403)

  const parsed = parseRows(body.rows, body.mapping)
  const matched = await matchRows(parsed, catalog ?? [], body.aliases ?? {})
  const { data: existing } = await client.rpc('existing_fingerprints', {
    p_store: body.store_id,
    p_fingerprints: matched.map((r) => r.fingerprint),
  })
  return json(summarize(matched, new Set((existing as string[] | null) ?? [])))
})
