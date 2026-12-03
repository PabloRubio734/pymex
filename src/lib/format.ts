// Formatos para Colombia: pesos sin decimales, fechas en hora de Bogotá.
export { cop, monthName } from '@shared/summary.ts'

const TZ = 'America/Bogota'

export function num(n: number | null | undefined, decimals = 0): string {
  return new Intl.NumberFormat('es-CO', { maximumFractionDigits: decimals, minimumFractionDigits: 0 }).format(Number(n ?? 0))
}

/** Convierte lo que escribe el tendero ("15.000", "15000") en entero. */
export function parseMoneyInput(s: string): number | null {
  const digits = s.replace(/[^\d]/g, '')
  if (!digits) return null
  const n = Number(digits)
  return Number.isSafeInteger(n) ? n : null
}

export function moneyInputValue(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return ''
  return num(n)
}

export function todayBogota(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}

export function formatDate(iso: string, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }): string {
  const d = iso.length === 10 ? new Date(iso + 'T12:00:00-05:00') : new Date(iso)
  return new Intl.DateTimeFormat('es-CO', { timeZone: TZ, ...opts }).format(d)
}

export function formatTime(iso: string): string {
  return new Intl.DateTimeFormat('es-CO', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
}

export function longToday(): string {
  const s = new Intl.DateTimeFormat('es-CO', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export function greeting(): string {
  const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hour12: false }).format(new Date()))
  if (h < 12) return 'Buenos días'
  if (h < 19) return 'Buenas tardes'
  return 'Buenas noches'
}

export function pct(n: number | string | null | undefined, decimals = 1): string {
  if (n === null || n === undefined || n === '') return '—'
  return num(Number(n), decimals) + ' %'
}

export function uuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  // respaldo para navegadores viejos
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}
