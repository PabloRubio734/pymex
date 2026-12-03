// Traduce errores técnicos a mensajes claros para el tendero.
export class PymexError extends Error {
  code: string
  status?: number
  constructor(code: string, message?: string, status?: number) {
    super(message ?? code)
    this.code = code
    this.status = status
  }
}

const MESSAGES: Array<[RegExp, string | ((m: RegExpMatchArray) => string)]> = [
  [/STOCK_INSUFICIENTE:\s*(.+?)\s*\(quedan (\d+)\)/, (m) => `No alcanza el inventario de ${m[1]}: quedan ${m[2]}. Ajusta la cantidad o agrega unidades.`],
  [/STOCK_NEGATIVO/, 'El inventario no puede quedar en negativo.'],
  [/VENTA_VACIA/, 'Agrega al menos un producto a la venta.'],
  [/PRODUCTO_NO_EXISTE/, 'Ese producto ya no está en tu inventario.'],
  [/NO_ACCESS/, 'No tienes acceso a esta tienda.'],
  [/NO_AUTH/, 'Tu sesión se cerró. Vuelve a entrar.'],
  [/WHATSAPP_INVALIDO/, 'Escribe un celular colombiano de 10 dígitos (ej: 300 123 4567).'],
  [/PEDIDO_VACIO/, 'El pedido no tiene productos.'],
  [/PEDIDO_YA_CERRADO/, 'Ese pedido ya estaba cerrado.'],
  [/VENTA_NO_EXISTE/, 'Esa venta ya no existe (quizás ya se anuló).'],
  [/VENTA_IMPORTADA/, 'Las ventas importadas se corrigen desde el reporte de tu caja (como devolución).'],
  [/DEMO_YA_CARGADA/, 'Los datos de ejemplo ya están cargados.'],
  [/TIENDA_CON_DATOS/, 'Tu tienda ya tiene ventas reales; no mezclamos datos de ejemplo.'],
  [/NOMBRE_INVALIDO/, 'Escribe el nombre del producto.'],
  [/duplicate key.*nombre_normalizado/, 'Ya existe un producto con ese nombre.'],
  [/Failed to fetch|NetworkError|Load failed|network/i, 'Sin conexión. Revisa tu internet e inténtalo de nuevo.'],
]

export function friendlyError(e: unknown): string {
  const raw = e instanceof PymexError ? e.code + ' ' + e.message : e instanceof Error ? e.message : String(e)
  for (const [re, msg] of MESSAGES) {
    const m = raw.match(re)
    if (m) return typeof msg === 'function' ? msg(m) : msg
  }
  return 'Algo salió mal. Inténtalo de nuevo en un momento.'
}

export function isNetworkError(e: unknown): boolean {
  const m = e instanceof Error ? e.message : String(e)
  return /Failed to fetch|NetworkError|Load failed|network|fetch failed/i.test(m) || (typeof navigator !== 'undefined' && !navigator.onLine)
}
