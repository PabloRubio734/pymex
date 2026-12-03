import type { Category } from '@/lib/catalog'
import type { ColumnMapping, ImportPreview } from '@shared/importer.ts'
import type { ClosureData } from '@shared/summary.ts'

export type Tamano = 'pequena' | 'mediana' | 'grande'

export interface Store {
  id: string
  nombre: string
  localidad: string
  direccion: string
  tamano: Tamano
  plata_disponible: number | null
  import_mapping: { columns?: ColumnMapping; aliases?: Record<string, string> } | null
  created_at: string
}

export interface Product {
  id: string
  nombre: string
  categoria: Category
  costo: number
  precio: number
  stock: number
  stock_minimo: number
  codigo_barras: string | null
  fotos: string[]
  activo: boolean
  is_demo: boolean
  created_at: string
  updated_at: string
}

export interface SaleItemInput {
  product_id: string
  quantity: number
}

export type SaleSource = 'rapida' | 'escaner' | 'cierre_dia' | 'pos'

export interface SaleResult {
  sale_id?: string
  total: number
  duplicate?: boolean
  queued?: boolean
}

export interface TodaySummary {
  fecha: string
  ventas: number
  ganancia: number
  num_ventas: number
  ventas_ayer: number
  has_products: boolean
  has_sales: boolean
  has_demo: boolean
  poco_stock: Array<{ id: string; nombre: string; stock: number; stock_minimo: number; categoria: Category }>
  avisos: Array<{ id: string; tipo: string; titulo: string; cuerpo: string | null; link: string | null; created_at: string }>
}

export interface RecentSale {
  id: string
  total: number
  source: string
  created_at: string
  items: Array<{ nombre: string; cantidad: number; categoria: Category }> | null
}

export type RadarLabel = 'estrella' | 'bien' | 'lento' | 'dormido'
export interface RadarItem {
  id: string
  nombre: string
  categoria: Category
  stock: number
  unidades_30: number
  tasa_diaria: number
  dias_sin_venta: number | null
  ultima_venta: string | null
  dias_para_agotarse: number | null
  se_agota: boolean
  etiqueta: RadarLabel
}

export interface OrderItem {
  product_id: string
  nombre: string
  categoria: Category
  cantidad: number
  necesidad: number
  costo_unitario: number
  precio: number
  costo_total: number
  ganancia_estimada: number
  tasa_diaria: number
  stock: number
  prioridad: number
  razon: string
}

export interface RecommendedOrder {
  cobertura_dias: number
  tamano: Tamano
  plata_disponible: number | null
  total: number
  ganancia_estimada: number
  necesidad_total: number
  items: OrderItem[]
}

export interface DayCloseItem {
  product_id: string
  nombre: string
  categoria: Category
  precio: number
  stock: number
  tipico: number
  registrado_hoy: number
  sugerido: number
}

export interface Supplier {
  id: string
  nombre: string
  whatsapp: string
  categorias: string[]
}

export interface SupplierOrder {
  id: string
  supplier_id: string | null
  proveedor: string | null
  whatsapp: string | null
  productos: Array<{ product_id: string; nombre: string; cantidad: number; costo_unitario: number }>
  total: number
  comision: number
  estado: 'enviado' | 'recibido' | 'cancelado'
  mensaje: string
  created_at: string
}

export interface Promo {
  id: string
  marca: string
  producto: string
  texto: string
  categoria_objetivo: Category | null
}

export interface Closure extends ClosureData {
  id: string
  created_at: string
}

export interface ImportRecord {
  id: string
  archivo: string
  filas_leidas: number
  actualizadas: number
  duplicadas: number
  con_error: number
  anuladas: number
  devoluciones: number
  created_at: string
}

export interface ImportResult {
  import_id: string
  filas_leidas: number
  actualizadas: number
  duplicadas: number
  con_error: number
  anuladas: number
  devoluciones: number
  errores: Array<{ fila: number; error: string }>
}

export interface SessionUser {
  id: string
  isAnonymous: boolean
}

export type RecoverStoreResult =
  | { ok: true; store: Store }
  | { ok: false; reason: 'not_found' | 'rate_limited' | 'locked' }

/** create_store devuelve la tienda y el código de recuperación (única vez en texto plano). */
export type NewStore = Store & { recovery_code: string }

export interface PeriodSummary {
  periodo: 'hoy' | 'semana' | 'mes'
  desde: string
  hasta: string
  ventas: number
  ganancia: number
  num_ventas: number
  ticket_promedio: number
  margen: number | string
  ventas_anterior: number
}

export interface HistorySale {
  id: string
  total: number
  costo_total: number
  source: string
  created_at: string
  dia: string
  items: Array<{ nombre: string; cantidad: number; categoria: Category; precio_unitario: number }> | null
}

export type { ColumnMapping, ImportPreview }
