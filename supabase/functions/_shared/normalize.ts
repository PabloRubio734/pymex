// Normalización y comparación de textos. TypeScript puro: lo usan el navegador
// (modo local) y las Edge Functions (Deno). Mantener en sincronía con
// public.pymex_normalize() en la migración de funciones.

const ACCENTS: Record<string, string> = {
  á: 'a', à: 'a', ä: 'a', â: 'a', ã: 'a', é: 'e', è: 'e', ë: 'e', ê: 'e',
  í: 'i', ì: 'i', ï: 'i', î: 'i', ó: 'o', ò: 'o', ö: 'o', ô: 'o', õ: 'o',
  ú: 'u', ù: 'u', ü: 'u', û: 'u', ñ: 'n', ç: 'c',
}

export function normalizeText(s: string | null | undefined): string {
  return (s ?? '')
    .toLowerCase()
    .replace(/[áàäâãéèëêíìïîóòöôõúùüûñç]/g, (c) => ACCENTS[c] ?? c)
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const ADDRESS_WORDS: Record<string, string> = {
  calle: 'calle', cl: 'calle', cll: 'calle', clle: 'calle', call: 'calle',
  carrera: 'carrera', cra: 'carrera', kr: 'carrera', kra: 'carrera', cr: 'carrera', carr: 'carrera', crr: 'carrera', ak: 'avenida carrera',
  avenida: 'avenida', av: 'avenida', avda: 'avenida', ac: 'avenida calle',
  diagonal: 'diagonal', dg: 'diagonal', diag: 'diagonal',
  transversal: 'transversal', tv: 'transversal', tr: 'transversal', trans: 'transversal', transv: 'transversal', tranv: 'transversal',
  sur: 'sur', s: 'sur', este: 'este', e: 'este', bis: 'bis',
}
const ADDRESS_NOISE = new Set(['no', 'n', 'nro', 'num', 'numero'])

/** Dirección colombiana normalizada: "Cll 38 Sur # 78-12" -> "calle 38 sur 78 12". */
export function normalizeAddress(s: string | null | undefined): string {
  const base = normalizeText(s)
    .replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/([a-z])(\d)/g, '$1 $2')
  return base
    .split(' ')
    .filter((t) => t && !ADDRESS_NOISE.has(t))
    .map((t) => ADDRESS_WORDS[t] ?? t)
    .join(' ')
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  if (!a.length) return b.length
  if (!b.length) return a.length
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = cur
  }
  return prev[b.length]
}

/**
 * ¿Es la misma dirección? Tolera abreviaturas, tildes, signos y errores pequeños
 * en las palabras, pero exige que TODOS los números coincidan en el mismo orden
 * (así no se confunde con la tienda de al lado).
 */
export function sameAddress(a: string, b: string): boolean {
  const na = normalizeAddress(a)
  const nb = normalizeAddress(b)
  if (!na || !nb) return false
  if (na === nb) return true
  const nums = (s: string) => s.split(' ').filter((t) => /^\d+$/.test(t)).join(' ')
  if (nums(na) !== nums(nb) || nums(na) === '') return false
  const words = (s: string) => s.split(' ').filter((t) => !/^\d+$/.test(t)).join(' ')
  return levenshtein(words(na), words(nb)) <= 2
}

/** Similitud por bigramas (Dice) entre 0 y 1 para nombres de producto. */
export function nameSimilarity(a: string, b: string): number {
  const na = normalizeText(a)
  const nb = normalizeText(b)
  if (!na || !nb) return 0
  if (na === nb) return 1
  const grams = (s: string) => {
    const m = new Map<string, number>()
    const x = ` ${s} `
    for (let i = 0; i < x.length - 1; i++) {
      const g = x.slice(i, i + 2)
      m.set(g, (m.get(g) ?? 0) + 1)
    }
    return m
  }
  const ga = grams(na)
  const gb = grams(nb)
  let inter = 0
  let total = 0
  ga.forEach((v, k) => {
    inter += Math.min(v, gb.get(k) ?? 0)
    total += v
  })
  gb.forEach((v) => (total += v))
  const dice = (2 * inter) / total
  // bonus si uno contiene al otro ("choclitos" vs "choclitos limon 45g")
  const contains = na.includes(nb) || nb.includes(na) ? 0.15 : 0
  return Math.min(1, dice + contains)
}
