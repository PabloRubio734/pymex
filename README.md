<p align="center">
  <img src="public/icons/icon-192.png" width="88" alt="Logo de Pymex" />
</p>

<h1 align="center">Pymex</h1>

<p align="center">
  <b>La tecnología detrás de las tiendas de barrio.</b><br />
  Plataforma gratuita para que el tendero colombiano controle ventas, inventario, pedidos y cierres de mes desde el celular.
</p>

<p align="center">
  <a href="https://pymex-nine.vercel.app"><b>🌐 Abrir la aplicación</b></a>
  ·
  <a href="#configuración-local">Ejecutar localmente</a>
  ·
  <a href="#pruebas">Pruebas</a>
</p>

<p align="center">
  <img src="public/img/tendero.webp" width="420" alt="Pantalla de bienvenida de Pymex: tendero detrás de su caja registradora" />
</p>

---

## Qué es Pymex

Pymex es una aplicación web **mobile-first, instalable como PWA**, pensada para las tiendas de barrio de Bogotá. El tendero registra su tienda con tres datos (nombre, localidad y dirección), sin correo ni contraseña, y desde ese momento lleva sus ventas, su inventario y sus compras en el celular.

**Es 100 % gratis para el tendero**: no hay planes, pagos, tarjetas ni pantallas de cobro. El modelo contempla una comisión del 2 % sobre los pedidos enviados a distribuidores, que paga el distribuidor.

## El problema

| Dato | Fuente |
|---|---|
| **540.233** micronegocios de tiendas y panaderías en Colombia | DANE, 2024 |
| **68,8 %** de los micronegocios usa el celular para su negocio | DANE |
| **63 %** de los tenderos de Bogotá nunca había usado una app para hacer pedidos | LOGYCA (muestra de 51 tenderos) |

La mayoría de las tiendas lleva sus cuentas de memoria o en cuaderno; solo una minoría tiene caja POS. Sin datos, el tendero no sabe cuánto gana, qué producto se está agotando ni qué le conviene pedir con la plata que tiene. Pymex convierte cada venta en información útil, sin obligarlo a cambiar su forma de trabajar.

## Funcionalidades principales

| Módulo | Qué hace |
|---|---|
| **Registro y acceso** | Tienda con nombre, una de las 20 localidades de Bogotá y dirección. Sesión anónima persistente: al volver a abrir entra directo. Recuperación segura desde otro celular con un **código de recuperación**. |
| **Hoy** | Ventas, ganancia, margen y ticket promedio por período (hoy, 7 días, mes) con comparación, alertas de poco stock, radar de productos y últimas ventas. |
| **Vender** | Venta rápida con contadores + / − y total en vivo. **Cierre del día asistido**: propone lo que normalmente se vende ese día de la semana para confirmar en un toque. |
| **Escanear** | Lector de **códigos de barras** con la cámara en vivo o con una foto (nativo en Android, ZXing/WebAssembly en iPhone, funciona sin internet). Si el código no existe, permite buscar el producto o crearlo con ese código. |
| **Inventario** | Agregar, editar y quitar productos; ajustar existencias; margen y ganancia en vivo; **costo promedio ponderado**; valor del inventario al costo; alertas; radar *estrella / bien / lento / dormido*. |
| **Historial** | Todas las ventas por día, con anulación que devuelve el inventario y deja registro. |
| **Importar** | Excel o CSV que exporta la caja: detecta columnas, deja confirmar el mapeo y lo recuerda; reconoce productos por nombre parecido o código de barras; maneja devoluciones y anulaciones; **no duplica** si se sube el mismo archivo dos veces; resumen antes de aplicar y plantilla descargable. |
| **Pedir** | **Pedido recomendado calculado en SQL** según lo que se vende y la plata disponible; envío al distribuidor por WhatsApp con el mensaje listo; registro del pedido y de la comisión del 2 %. Espacio de **Publicidad** claramente separado, que nunca altera las recomendaciones. |
| **Cierres de mes** | Automáticos el día 1 a las 00:05 (hora de Bogotá): ventas, ganancia, margen, comparación con el mes anterior, inversión en mercancía, mejor día, ticket promedio, más vendidos, productos sin movimiento y ventas por categoría. |
| **Sin internet** | La app abre sin señal. Ventas y compras se guardan en una cola en el celular y se sincronizan al volver, sin duplicarse. |
| **Datos de ejemplo** | Una tienda de muestra con dos meses de ventas, marcada como «ejemplo», que se carga y se borra con un toque. |

## Tecnologías

| Capa | Herramientas |
|---|---|
| Frontend | React 19, TypeScript (estricto), Vite 8, Tailwind CSS 4, React Router 7 |
| PWA | vite-plugin-pwa (Workbox): manifest, service worker, caché sin conexión |
| Backend | Supabase: PostgreSQL 17, Auth anónima, Row Level Security, Edge Functions (Deno), pg_cron |
| Modo local | PGlite (PostgreSQL en WebAssembly + IndexedDB) |
| Lectura de códigos | BarcodeDetector nativo + ZXing WebAssembly |
| Importación | SheetJS (Excel) y Papa Parse (CSV) |
| Pruebas | Vitest, PGlite, Puppeteer (Chrome real) |
| Hosting | Vercel (frontend) + Supabase (base de datos y funciones) |

## Arquitectura

```
┌───────────────── Celular (PWA) ─────────────────┐        ┌──────────────── Supabase ────────────────┐
│ React + TypeScript                              │        │ PostgreSQL                                │
│  ├─ src/data/api.ts ── llamadas RPC tipadas ────┼──HTTPS─┼─▶ funciones SQL (toda la lógica)          │
│  ├─ cola sin internet (localStorage)            │        │     · RLS por tienda                      │
│  ├─ caché de la app (service worker)            │        │     · validación de stock e idempotencia  │
│  └─ lector de códigos (nativo / ZXing)          │        │ Auth anónima (sesión por dispositivo)     │
│                                                 │        │ Edge Functions (Deno)                     │
│ Modo local: el mismo SQL en PGlite (IndexedDB)  │        │     · recover-store · import-sales        │
└─────────────────────────────────────────────────┘        │ pg_cron: cierre mensual día 1, 00:05      │
                                                           └───────────────────────────────────────────┘
```

**Toda la lógica de negocio vive en funciones SQL** (`supabase/migrations`): ventas atómicas, stock que nunca queda negativo, pedido recomendado, cierres, importación idempotente y datos de ejemplo. El frontend solo invoca funciones con `rpc(nombre, argumentos)` a través de un contrato común con dos implementaciones:

- **`supabaseBackend`** (producción): Supabase Auth anónima, PostgREST y Edge Functions.
- **`localBackend`** (demostración sin servidor): **las mismas migraciones** ejecutadas en el navegador con PGlite. Las pruebas usan este mismo motor.

**Seguridad del modelo de datos**

- RLS en todas las tablas: cada usuario solo lee filas de las tiendas a las que pertenece.
- El rol `authenticated` **no puede escribir tablas**: toda escritura pasa por funciones `SECURITY DEFINER` que validan pertenencia, stock (con bloqueo de filas) e idempotencia (`client_id`, huella por fila importada).
- `anon` no lee tablas ni ejecuta funciones. Las funciones internas solo las usa `service_role` desde las Edge Functions.
- El código de recuperación se guarda solo como hash SHA-256 con sal, con límite de intentos por dispositivo, por IP y por tienda.

## Estructura de carpetas

```
pymex/
├── public/                  Íconos de la PWA e ilustración del tendero
├── src/
│   ├── app/                 Sesión, navegación inferior, menú «Más», avisos
│   ├── components/          Sistema de diseño (botones, hojas, contadores…), cámara, código de recuperación
│   ├── data/                Contrato de backend, API tipada, Supabase, modo local (PGlite) y cola sin internet
│   ├── lib/                 Formatos de Colombia, categorías, localidades, imágenes, códigos de barras
│   ├── screens/             Pantallas: Bienvenida, Registro, Hoy, Vender, Escanear, Inventario, Pedir, …
│   └── styles/              Tokens de diseño (Tailwind 4)
├── supabase/
│   ├── migrations/          Esquema, lógica de negocio, seguridad, cron (fuente de verdad)
│   ├── functions/           Edge Functions recover-store e import-sales + código compartido
│   ├── local/               Emulación mínima de Supabase Auth para PGlite
│   └── config.toml          Configuración de Supabase CLI
├── tests/
│   ├── *.test.ts            Pruebas SQL, de seguridad, del importador y de la cola sin internet
│   ├── e2e/                 Recorridos completos en Chrome y auditoría visual
│   └── integration/         Pruebas contra un proyecto Supabase real y limpieza de datos de prueba
├── docs/                    Auditoría técnica
├── scripts/                 Generación de íconos y referencia de diseño
└── vercel.json              Fallback SPA, caché del service worker y cabeceras de seguridad
```

## Configuración local

Requisitos: Node.js 20 o superior.

```bash
git clone https://github.com/PabloRubio734/pymex.git
cd pymex
npm install
npm run dev            # http://localhost:5173
```

**Sin variables de entorno, Pymex arranca en modo local de demostración**: el mismo SQL de producción corre en el navegador y los datos quedan solo en ese dispositivo. Es la forma más rápida de probar la app completa.

Para conectarla a Supabase, copia `.env.example` como `.env.local` y completa:

| Variable | Pública | Descripción |
|---|---|---|
| `VITE_SUPABASE_URL` | Sí | URL del proyecto Supabase |
| `VITE_SUPABASE_ANON_KEY` | Sí | Clave **publicable / anon** (protegida por RLS) |
| `VITE_PYMEX_SUPPORT_WHATSAPP` | Sí (opcional) | WhatsApp de soporte en «Acerca de» |

> Nunca pongas en el frontend la clave `service_role`, una clave `sb_secret_` ni la contraseña de la base de datos.

## Configuración de Supabase

```bash
npx supabase login
npx supabase link --project-ref TU_PROYECTO
npx supabase db push --dry-run --remote          # revisa qué se va a aplicar
npx supabase db push --remote                    # aplica las migraciones (incluye pg_cron)
npx supabase functions deploy recover-store import-sales --use-api
npx supabase secrets set "PYMEX_ALLOWED_ORIGIN=https://tu-dominio.vercel.app,https://*-tu-equipo.vercel.app"
npx supabase config push                         # sesiones anónimas y Site URL (revisa el diff antes)
```

En el panel de Supabase, en **Authentication → Sign In / Providers**, debe estar activo **Allow anonymous sign-ins**. Se recomienda activar CAPTCHA (Turnstile) para las sesiones anónimas.

**Despliegue en Vercel**: define `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` en Preview y Production, luego `npx vercel deploy --environment preview` (indícalo siempre: en la rama `main` la CLI publica en producción por defecto) y `npx vercel deploy --prod`.

### Recuperar una tienda en otro celular

1. Al registrar la tienda, Pymex muestra un **código de recuperación** (`XXXX-XXXX`) una sola vez.
2. En el otro celular: **Ya tengo una cuenta** → nombre de la tienda + localidad + código.
3. Si se pierde el código y la tienda sigue abierta en algún celular: **Más → Código de recuperación → Generar código nuevo**.

## Pruebas

```bash
npm test                    # SQL real (PGlite), auditoría de seguridad, importador y cola sin internet
npm run check:functions     # verificación de tipos de las Edge Functions con Deno
npm run build
npm run test:e2e            # 19 recorridos en Chrome + auditoría visual en 360, 375, 390, 430 y 1440 px
npm audit --omit=dev
```

Contra un proyecto Supabase real (crea datos marcados `PRUEBA-…` que luego se borran):

```bash
VITE_SUPABASE_URL=… VITE_SUPABASE_ANON_KEY=… node tests/integration/supabase.mjs
npm run build && E2E_SUPABASE=1 npm run test:e2e
E2E_BASE=https://tu-dominio npm run test:e2e        # contra un despliegue publicado
node tests/integration/cleanup.mjs .                # simulacro; agrega --apply para borrar los datos de prueba
```

Las pruebas E2E usan Google Chrome instalado (`CHROME_PATH` para otra ruta) y cubren registro, recuperación con código, ventas, inventario, anulación, importación sin duplicados, escáner de códigos de barras, pedido por WhatsApp, aislamiento entre tiendas y funcionamiento sin internet.

## Cómo funciona la PWA

- **Instalable**: el manifest (`standalone`, tema negro, íconos normales y *maskable*) permite agregar Pymex a la pantalla de inicio y abrirla a pantalla completa.
- **Sin conexión**: el service worker guarda la app (unos 1,2 MB). El motor SQL local y el lector de Excel solo se descargan si se usan y luego quedan en caché.
- **Datos sin señal**: con servidor, las ventas y compras hechas sin internet se guardan en una cola y se envían al volver la señal; el servidor ignora reenvíos (`client_id`) y nunca deja stock negativo.
- **Actualizaciones**: `sw.js` se sirve sin caché, así que cada nueva versión llega en la siguiente apertura.

## Aplicación publicada

**https://pymex-nine.vercel.app** — frontend en Vercel y base de datos en Supabase (región São Paulo).

## Limitaciones conocidas

- Si se pierde el código de recuperación y no queda ningún celular con la tienda abierta, la recuperación requiere soporte manual (por diseño).
- La cámara en vivo requiere HTTPS; en navegadores sin cámara en vivo se usa una foto.
- Los conectores con cajas POS tienen la arquitectura lista (`supabase/functions/_shared/pos.ts`) pero aún no hay integraciones.
- Las promociones de marcas se gestionan desde Supabase (tabla `sponsored_promos`); no hay panel de administración propio.
- En el plan gratuito, Supabase pausa el proyecto tras un periodo sin uso.
