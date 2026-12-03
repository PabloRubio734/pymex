// API tipada de Pymex. Toda la lógica vive en funciones SQL; aquí solo se llaman.
// Incluye cola offline para ventas y compras (modo Supabase sin internet).
import { isNetworkError } from '@/lib/errors'
import { uuid } from '@/lib/format'
import type { Backend } from './backend'
import type {
  Closure, DayCloseItem, HistorySale, ImportRecord, ImportResult, NewStore, PeriodSummary, Product, Promo, RadarItem,
  RecentSale, RecommendedOrder, SaleItemInput, SaleResult, SaleSource, Store, Supplier, SupplierOrder, Tamano, TodaySummary,
} from './types'
import type { MatchedRow } from '@shared/importer.ts'
import type { ClosureData } from '@shared/summary.ts'

const QUEUE_KEY = 'pymex.queue.v1'
const CACHE_PREFIX = 'pymex.cache.'

export interface QueuedOp {
  id: string
  fn: 'register_sale' | 'add_product_purchase'
  args: Record<string, unknown>
  created_at: string
  attempts: number
  label: string
}

function readQueue(): QueuedOp[] {
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]') as QueuedOp[]
  } catch {
    return []
  }
}
function writeQueue(q: QueuedOp[]) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(q))
  } catch {
    /* almacenamiento lleno o bloqueado */
  }
  window.dispatchEvent(new CustomEvent('pymex:queue', { detail: q.length }))
}
function cacheSet(key: string, v: unknown) {
  try {
    localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(v))
  } catch {
    /* ignore */
  }
}
function cacheGet<T>(key: string): T | undefined {
  try {
    const s = localStorage.getItem(CACHE_PREFIX + key)
    return s ? (JSON.parse(s) as T) : undefined
  } catch {
    return undefined
  }
}

export function createApi(b: Backend) {
  const rpc = b.rpc.bind(b)
  const canQueue = b.mode === 'supabase'
  let flushing: Promise<{ sent: number; failed: QueuedOp[] }> | null = null

  async function queued<T>(op: Omit<QueuedOp, 'id' | 'created_at' | 'attempts'>, fallback: T): Promise<T | (T & { queued: true })> {
    try {
      return await rpc<T>(op.fn, op.args)
    } catch (e) {
      if (canQueue && isNetworkError(e)) {
        writeQueue([...readQueue(), { ...op, id: uuid(), created_at: new Date().toISOString(), attempts: 0 }])
        return { ...fallback, queued: true as const }
      }
      throw e
    }
  }

  const api = {
    backend: b,

    // ---- Tienda
    /** Tiendas del usuario. Sin señal usa la última lista conocida para que la app abra igual. */
    async myStores(userId?: string): Promise<Store[]> {
      const key = 'stores.' + (userId ?? 'anon')
      try {
        const r = await rpc<Store[]>('my_stores')
        cacheSet(key, r)
        return r
      } catch (e) {
        const cached = cacheGet<Store[]>(key)
        if (cached && isNetworkError(e)) return cached
        throw e
      }
    },
    createStore: (nombre: string, localidad: string, direccion: string) =>
      rpc<NewStore>('create_store', { p_nombre: nombre, p_localidad: localidad, p_direccion: direccion }),
    regenerateRecoveryCode: (storeId: string) => rpc<string>('regenerate_recovery_code', { p_store: storeId }),
    updateStore: (storeId: string, patch: { tamano?: Tamano; plata?: number; mapping?: Store['import_mapping'] }) =>
      rpc<Store>('update_store_settings', {
        p_store: storeId, p_tamano: patch.tamano, p_plata_disponible: patch.plata, p_import_mapping: patch.mapping ?? undefined,
      }),

    // ---- Productos
    async listProducts(storeId: string): Promise<Product[]> {
      try {
        const r = await rpc<Product[]>('list_products', { p_store: storeId })
        cacheSet('products.' + storeId, r)
        return r
      } catch (e) {
        const cached = cacheGet<Product[]>('products.' + storeId)
        if (cached && isNetworkError(e)) return cached
        throw e
      }
    },
    addProduct: (storeId: string, p: {
      nombre: string; costo: number; precio: number; cantidad: number; categoria: string; codigo?: string | null; descontar: boolean
    }) => queued<{ product: Product | null; created: boolean; plata_disponible?: number | null }>({
      fn: 'add_product_purchase',
      label: `Compra: ${p.cantidad} × ${p.nombre}`,
      args: {
        p_store: storeId, p_client_id: uuid(), p_nombre: p.nombre, p_costo: p.costo, p_precio: p.precio,
        p_cantidad: p.cantidad, p_categoria: p.categoria, p_codigo_barras: p.codigo ?? undefined, p_descontar: p.descontar,
      },
    }, { product: null, created: false }),
    adjustStock: (storeId: string, productId: string, delta: number) =>
      rpc<Product>('adjust_stock', { p_store: storeId, p_product: productId, p_delta: delta }),
    updateProduct: (storeId: string, productId: string, patch: Partial<Pick<Product, 'nombre' | 'categoria' | 'costo' | 'precio' | 'stock_minimo' | 'codigo_barras'>>) =>
      rpc<Product>('update_product', {
        p_store: storeId, p_product: productId, p_nombre: patch.nombre, p_categoria: patch.categoria, p_costo: patch.costo,
        p_precio: patch.precio, p_stock_minimo: patch.stock_minimo, p_codigo_barras: patch.codigo_barras ?? undefined,
      }),
    archiveProduct: (storeId: string, productId: string) => rpc<void>('archive_product', { p_store: storeId, p_product: productId }),

    // ---- Ventas
    registerSale: (storeId: string, items: SaleItemInput[], source: SaleSource = 'rapida', clientId: string = uuid()) =>
      queued<SaleResult>({
        fn: 'register_sale',
        label: `Venta de ${items.reduce((a, i) => a + i.quantity, 0)} producto(s)`,
        args: { p_store: storeId, p_client_id: clientId, p_items: items, p_source: source, p_sold_at: new Date().toISOString() },
      }, { total: 0 }),
    today: (storeId: string) => rpc<TodaySummary>('today_summary', { p_store: storeId }),
    recentSales: (storeId: string, limit = 20) => rpc<RecentSale[]>('recent_sales', { p_store: storeId, p_limit: limit }),
    period: (storeId: string, periodo: PeriodSummary['periodo']) => rpc<PeriodSummary>('period_summary', { p_store: storeId, p_period: periodo }),
    salesHistory: (storeId: string, before?: string, limit = 40) =>
      rpc<HistorySale[]>('sales_history', { p_store: storeId, p_before: before, p_limit: limit }),
    voidSale: (storeId: string, saleId: string) => rpc<{ sale_id: string; total: number }>('void_sale', { p_store: storeId, p_sale: saleId }),
    radar: (storeId: string) => rpc<RadarItem[]>('product_radar', { p_store: storeId }),
    dayClose: (storeId: string) => rpc<DayCloseItem[]>('day_close_proposal', { p_store: storeId }),
    markRead: (storeId: string, id: string) => rpc<void>('mark_notification_read', { p_store: storeId, p_notification: id }),

    // ---- Pedido y proveedores
    recommendedOrder: (storeId: string) => rpc<RecommendedOrder>('recommended_order', { p_store: storeId }),
    suppliers: (storeId: string) => rpc<Supplier[]>('list_suppliers', { p_store: storeId }),
    saveSupplier: (storeId: string, s: { id?: string; nombre: string; whatsapp: string; categorias: string[] }) =>
      rpc<Supplier>('upsert_supplier', { p_store: storeId, p_nombre: s.nombre, p_whatsapp: s.whatsapp, p_categorias: s.categorias, p_id: s.id }),
    deleteSupplier: (storeId: string, id: string) => rpc<void>('delete_supplier', { p_store: storeId, p_id: id }),
    createSupplierOrder: (storeId: string, supplierId: string, items: Array<{ product_id: string; cantidad: number }>, clientId: string) =>
      rpc<SupplierOrder>('create_supplier_order', { p_store: storeId, p_client_id: clientId, p_supplier: supplierId, p_items: items }),
    supplierOrders: (storeId: string) => rpc<SupplierOrder[]>('list_supplier_orders', { p_store: storeId }),
    setOrderStatus: (storeId: string, orderId: string, estado: 'recibido' | 'cancelado', descontar = false) =>
      rpc<SupplierOrder>('set_supplier_order_status', { p_store: storeId, p_order: orderId, p_estado: estado, p_descontar: descontar }),
    promos: (storeId: string) => rpc<Promo[]>('list_promos', { p_store: storeId }),

    // ---- Cierres
    ensureClosures: (storeId: string) => rpc<number>('ensure_closures', { p_store: storeId }),
    closures: (storeId: string) => rpc<Closure[]>('list_closures', { p_store: storeId }),
    currentMonth: (storeId: string) => rpc<ClosureData>('current_month_snapshot', { p_store: storeId }),

    // ---- Importación
    imports: (storeId: string) => rpc<ImportRecord[]>('list_imports', { p_store: storeId }),
    applyImport: (storeId: string, archivo: string, rows: MatchedRow[], stats: { leidas: number; conError: number; anuladas: number }) =>
      rpc<ImportResult>('apply_import', {
        p_store: storeId, p_archivo: archivo,
        p_rows: rows.map((r) => ({ fingerprint: r.fingerprint, product_id: r.product_id, quantity: r.cantidad, price: r.precio, sold_at: r.fecha })),
        p_filas_leidas: stats.leidas, p_con_error: stats.conError, p_anuladas: stats.anuladas,
      }),

    // ---- Datos de ejemplo
    loadDemo: (storeId: string) => rpc<{ productos: number; ventas: number }>('load_demo_data', { p_store: storeId }),
    clearDemo: (storeId: string) => rpc<{ ventas_borradas: number }>('clear_demo_data', { p_store: storeId }),

    // ---- Cola offline
    pendingOps: readQueue,
    /** Envía la cola. Si ya hay un envío en curso, devuelve ese mismo (nunca dos a la vez). */
    flushQueue(): Promise<{ sent: number; failed: QueuedOp[] }> {
      if (flushing) return flushing
      flushing = (async () => {
        const q = readQueue()
        if (!q.length) return { sent: 0, failed: [] }
        const remaining: QueuedOp[] = []
        const failed: QueuedOp[] = []
        let sent = 0
        for (const op of q) {
          try {
            await rpc(op.fn, op.args) // idempotente por p_client_id
            sent++
          } catch (e) {
            if (isNetworkError(e)) remaining.push(op)
            else failed.push(op) // p. ej. ya no hay stock: se informa al tendero
          }
        }
        // conserva lo que se haya encolado mientras se enviaba
        const processed = new Set(q.map((o) => o.id))
        writeQueue([...remaining, ...readQueue().filter((o) => !processed.has(o.id))])
        return { sent, failed }
      })().finally(() => {
        flushing = null
      })
      return flushing
    },
  }
  return api
}

export type Api = ReturnType<typeof createApi>
