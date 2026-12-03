# Auditoría de Pymex v1 → plan v2

Fecha: 2 de diciembre de 2026 · Base: commits `dfe3bf1`, `177d6cd`, `06005ac`.

## Estado de partida (verificado)

- TypeScript sin errores; 23 pruebas unitarias/SQL pasan; 16 recorridos E2E pasan (modo local).
- Nunca se ha conectado a un Supabase real ni desplegado. No hay CLI de Vercel ni Supabase instaladas.

## Inventario de funcionalidades

| Área | Estado v1 | Acción v2 |
|---|---|---|
| Registro (nombre, localidad, dirección) + sesión anónima persistente | Real | Conservar; mostrar código de recuperación |
| Recuperar tienda (`find-store`) por nombre + localidad + dirección | Real pero **inseguro**: datos visibles en el letrero | **Reemplazar** por código de recuperación (hash con sal, bloqueo por tienda, límite por dispositivo/IP) |
| Continuar con Google | Real en Supabase, no disponible en local | **Eliminar** |
| Asesor IA (streaming, `ai-advisor`) | Real pero sin probar con clave | **Eliminar** (función, botones, columna `resumen_ia`, funciones SQL) |
| Escáner con IA (`scan-products`) | Real pero sin probar | **Eliminar**; dejar lector de códigos de barras (nativo + ZXing para iPhone) con cámara en vivo |
| Hoy: ventas, ganancia, alertas, radar, últimas ventas | Real | Agregar selector de período (hoy / 7 días / mes) |
| Productos: agregar, editar, archivar, ± stock, margen, costo ponderado | Real | Conservar; agregar alta desde código no reconocido |
| Venta rápida, cierre del día asistido (SQL) | Real | Agregar **historial de ventas** y **anulación** con devolución de stock |
| Importación CSV/Excel con huellas | Real | Conservar |
| Pedido recomendado SQL + WhatsApp + comisión 2 % | Real | Conservar |
| Cierres mensuales + cron | Real (cron sin probar en Supabase) | Quitar textos de IA; resumen calculado sin IA |
| Publicidad | Solo lectura; sin forma de gestionarla | Documentar gestión por el administrador (SQL / panel de Supabase) |
| Cola offline (modo Supabase) | Real pero **sin prueba** | Agregar pruebas automáticas |
| PWA | Real | Verificar en producción (HTTPS) |

## Riesgos detectados

1. **Recuperación por datos públicos** (crítico) → código de recuperación.
2. **Privilegios por defecto de Supabase**: las tablas y funciones nuevas reciben `GRANT` automáticos a `anon`/`authenticated`. Las pruebas con PGlite no lo reflejaban → emular esos privilegios en el entorno de pruebas y revocar explícitamente en cada migración.
3. iPhone no tiene `BarcodeDetector` nativo → polyfill ZXing alojado en la propia app (sin CDN).
4. El resumen de un mes en curso no debe compararse con meses completos (corregido en v1).

## Plan

1. Migración incremental `…000005`: quitar IA, recuperación segura, anulación de ventas, historial, resumen por período.
2. Frontend: quitar IA y Google; pantallas de código de recuperación, historial, escáner de barras.
3. Pruebas: SQL (recuperación, bloqueo, anulación, privilegios por defecto), cola offline, E2E en 5 tamaños de pantalla.
4. Vercel: `vercel.json` (SPA + cabeceras del service worker), variables públicas.
5. Supabase real + Preview → autorización → Producción.
