// Resumen del mes SIN IA (respaldo garantizado). TypeScript puro.
// El asesor IA redacta a partir de los mismos datos; si falla, se muestra este texto.

export interface ClosureData {
  mes: string
  ventas: number
  ganancia: number
  margen: number | string
  ventas_mes_anterior: number | null
  variacion_pct: number | string | null
  inversion: number
  mejor_dia: string | null
  mejor_dia_ventas: number | null
  ticket_promedio: number
  num_ventas: number
  top_productos: Array<{ nombre: string; unidades: number; ventas: number }>
  sin_salida: Array<{ nombre: string; stock: number }>
  por_categoria: Array<{ categoria: string; ventas: number; unidades: number }>
  parcial?: boolean
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']

export function cop(n: number | null | undefined): string {
  const v = Math.round(Number(n ?? 0))
  const s = Math.abs(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return (v < 0 ? '-$' : '$') + s
}

export function monthName(iso: string): string {
  return MONTHS[Number(iso.slice(5, 7)) - 1] ?? ''
}

function dayLabel(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return `el ${DAYS[dow]} ${d}`
}

export function deterministicMonthSummary(c: ClosureData): string {
  const mes = monthName(c.mes)
  if (!c.num_ventas) {
    return `En ${mes} no hay ventas registradas todavía. Registra cada venta (o importa el reporte de tu caja) y aquí verás cómo te va.`
  }
  const lines: string[] = []
  const varPct = c.variacion_pct === null || c.variacion_pct === undefined ? null : Number(c.variacion_pct)
  lines.push(
    `${c.parcial ? 'Vas' : 'Cerraste ' + mes + ' con'} ${cop(c.ventas)} en ventas y ${cop(c.ganancia)} de ganancia (margen ${String(c.margen).replace('.', ',')} %)${c.parcial ? ' en lo que va de ' + mes : ''}.`,
  )
  // Un mes en curso no se compara con un mes completo: daría una caída falsa.
  if (varPct !== null && !c.parcial) {
    lines.push(varPct >= 0
      ? `Vendiste ${String(varPct).replace('.', ',')} % más que el mes anterior. ¡Bien!`
      : `Vendiste ${String(Math.abs(varPct)).replace('.', ',')} % menos que el mes anterior. Revisa qué productos se frenaron.`)
  }
  if (c.mejor_dia) lines.push(`Tu mejor día fue ${dayLabel(c.mejor_dia)}, con ${cop(c.mejor_dia_ventas)}.`)
  lines.push(`Hiciste ${c.num_ventas} ventas y cada cliente dejó en promedio ${cop(c.ticket_promedio)}.`)
  if (c.top_productos?.length) {
    lines.push(`Lo que más salió: ${c.top_productos.slice(0, 3).map((p) => `${p.nombre} (${p.unidades})`).join(', ')}. No dejes que se te acaben.`)
  }
  if (c.sin_salida?.length && !c.parcial) {
    lines.push(`No se vendieron: ${c.sin_salida.slice(0, 3).map((p) => p.nombre).join(', ')}. Piensa en ponerlos más a la vista o no volver a pedirlos.`)
  }
  if (c.inversion > 0) lines.push(`Invertiste ${cop(c.inversion)} en mercancía.`)
  return lines.join(' ')
}
