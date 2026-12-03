// Codifica argumentos de RPC para llamar funciones Postgres con parámetros sin tipo.
// - objetos y arreglos de objetos -> JSON (jsonb)
// - arreglos de strings/números    -> literal de arreglo Postgres (text[])
// - arreglo vacío                  -> '{}' (sirve para text[]; para jsonb el servidor lo rechaza como vacío)
export function encodeArg(v: unknown): unknown {
  if (v === undefined) return null
  if (Array.isArray(v)) {
    if (v.length === 0) return '{}'
    if (v.every((x) => typeof x === 'string' || typeof x === 'number')) {
      return '{' + v.map((x) => '"' + String(x).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"').join(',') + '}'
    }
    return JSON.stringify(v)
  }
  if (v !== null && typeof v === 'object' && !(v instanceof Date)) return JSON.stringify(v)
  if (v instanceof Date) return v.toISOString()
  return v
}

export function buildCall(fn: string, args: Record<string, unknown>) {
  if (!/^[a-z_]+$/.test(fn)) throw new Error('Nombre de función inválido')
  const keys = Object.keys(args).filter((k) => args[k] !== undefined)
  keys.forEach((k) => {
    if (!/^p_[a-z_]+$/.test(k)) throw new Error('Argumento inválido: ' + k)
  })
  return {
    sql: `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`,
    params: keys.map((k) => encodeArg(args[k])),
  }
}
