// Arquitectura para conectores de cajas POS (NO implementados todavía).
//
// Cada marca de caja tendrá un adaptador que traduce SUS ventas al mismo formato
// que ya usa la importación de archivos (ParsedRow). Así, todo lo demás —
// reconocimiento de productos, huellas anti-duplicado, devoluciones y
// apply_import()— se reutiliza sin cambios.
//
// Reglas:
//  - Nunca pedir ni guardar la contraseña de la caja del tendero. Solo tokens
//    OAuth / API keys de solo lectura emitidos por el fabricante, guardados como
//    secretos del servidor (nunca en el navegador).
//  - La huella (fingerprint) debe salir del id de transacción del POS cuando exista.
import type { ParsedRow } from './importer.ts'

export interface PosCredentials {
  /** Token de solo lectura emitido por el fabricante para esta tienda. */
  accessToken: string
  /** Identificador de la tienda/terminal dentro del POS. */
  externalStoreId: string
}

export interface PosSale extends ParsedRow {
  /** Id de la transacción en el POS: base de la huella anti-duplicados. */
  externalId: string
}

export interface PosAdapter {
  /** Identificador estable, ej. "marca-x". */
  id: string
  nombre: string
  /** Trae las ventas desde una fecha (ISO) y las normaliza. */
  fetchSales(creds: PosCredentials, sinceIso: string): Promise<PosSale[]>
}

/** Registro de adaptadores disponibles. Vacío hasta firmar integraciones con fabricantes. */
export const POS_ADAPTERS: Record<string, PosAdapter> = {}
