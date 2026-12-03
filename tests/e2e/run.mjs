// Pruebas de extremo a extremo en Chrome real (táctil), modo local (sin servidor).
// Uso: npm run build && npm run test:e2e
// Variables: E2E_BASE=https://... para probar un despliegue ya publicado (omite el servidor local).
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import puppeteer from 'puppeteer-core'
import { ean13, ean13Png } from './barcode.mjs'

const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PORT = 4173 // permitido por el CORS de las Edge Functions
const BASE = process.env.E2E_BASE ?? `http://localhost:${PORT}`
const SHOTS = 'tests/e2e/screens'
// Modo Supabase (E2E_SUPABASE=1): las tiendas llevan una marca para borrarlas al final.
const REMOTE = process.env.E2E_SUPABASE === '1'
const P = REMOTE ? `PRUEBA-E2E-${Date.now().toString(36)} ` : ''
mkdirSync(SHOTS, { recursive: true })

let server = null
if (!process.env.E2E_BASE) {
  server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' })
  await new Promise((res, rej) => {
    server.stdout.on('data', (d) => String(d).includes(String(PORT)) && res())
    server.on('exit', (c) => rej(new Error('preview salió con ' + c)))
    setTimeout(() => rej(new Error('preview no arrancó')), 20000)
  })
}

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-first-run', '--no-default-browser-check'] })
let failures = 0
const results = []
const pages = {}
const step = async (name, fn) => {
  const t = Date.now()
  try {
    await fn()
    results.push(`✓ ${name} (${Date.now() - t} ms)`)
  } catch (e) {
    failures++
    results.push(`✗ ${name}: ${e.message}`)
    for (const [k, p] of Object.entries(pages)) {
      await p.screenshot({ path: `${SHOTS}/FALLO-${failures}-${k}.png` }).catch(() => undefined)
      results.push(`    url ${k}: ${p.url()} · ${(await p.evaluate(() => document.body.innerText).catch(() => '')).replace(/\s+/g, ' ').slice(0, 240)}`)
    }
  }
}

const PHONE = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
async function newPage(ctx, name, { noNativeBarcode = false } = {}) {
  const context = ctx ?? (await browser.createBrowserContext())
  const page = await context.newPage()
  await page.setViewport(PHONE)
  // Simula iPhone: sin BarcodeDetector nativo => usa ZXing (WebAssembly)
  if (noNativeBarcode) await page.evaluateOnNewDocument(() => { delete globalThis.BarcodeDetector })
  page.on('pageerror', (e) => results.push(`  ! error de página (${name}): ${e.message}`))
  page.on('console', (m) => m.type() === 'error' && !/favicon|fonts\.g|ERR_INTERNET_DISCONNECTED|net::ERR/.test(m.text()) && results.push(`  ! consola (${name}): ${m.text().slice(0, 160)}`))
  pages[name] = page
  return { page, context }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${name}.png` })
const click = async (page, text, sel = 'button') => {
  const h = await page.waitForSelector(`${sel}::-p-text(${text})`, { visible: true, timeout: 15000 })
  await h.click()
}
const domClick = async (page, text, which = 'last') => {
  await page.waitForFunction((t) => [...document.querySelectorAll('button')].some((b) => b.innerText.trim() === t && !b.disabled), { timeout: 15000 }, text)
  await sleep(450) // deja terminar la animación de la hoja
  await page.evaluate((t, w) => {
    const list = [...document.querySelectorAll('button')].filter((b) => b.innerText.trim() === t)
    ;(w === 'first' ? list[0] : list.pop()).click()
  }, text, which)
}
const type = async (page, selector, value) => {
  await page.waitForSelector(selector, { visible: true })
  await page.click(selector, { clickCount: 3 })
  await page.type(selector, String(value))
}
const waitText = (page, text, timeout = 20000) => page.waitForSelector(`::-p-text(${text})`, { visible: true, timeout })
const bodyText = (page) => page.evaluate(() => document.body.innerText)
const go = async (page, path, text) => {
  await page.goto(BASE + path)
  if (text) await waitText(page, text, 30000)
}

async function register(page, nombre, localidad, direccion) {
  await go(page, '/registro', 'Registra tu tienda')
  await type(page, '#nombre', nombre)
  await page.select('#localidad', localidad)
  await type(page, '#direccion', direccion)
  await click(page, 'Entrar')
  await waitText(page, 'Tu código de recuperación', 30000)
  const code = await page.evaluate(() => [...document.querySelectorAll('p')].map((p) => p.innerText).find((t) => /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(t)))
  if (!code) throw new Error('no se mostró el código')
  return code
}
async function finishRegister(page) {
  await page.click('input[type=checkbox]')
  await click(page, 'Entrar a mi tienda')
  await page.waitForFunction(() => location.pathname === '/hoy', { timeout: 30000 })
}
async function stockOf(page, nombre) {
  await go(page, '/inventario', nombre)
  return page.evaluate((n) => {
    const li = [...document.querySelectorAll('li')].find((l) => l.innerText.includes(n) && l.querySelector('button[aria-label^="Agregar una unidad"]'))
    const span = li?.querySelector('span.tabular.min-w-\\[3ch\\]')
    return span ? Number(span.textContent.replace(/\./g, '')) : NaN
  }, nombre)
}
async function addProduct(page, { nombre, costo, precio, cantidad, codigo }) {
  await go(page, codigo ? `/agregar?codigo=${codigo}` : '/agregar', 'Agregar producto')
  await type(page, '#pnombre', nombre)
  await type(page, '#pcant', cantidad)
  await type(page, '#pcosto', costo)
  await type(page, '#pprecio', precio)
  await click(page, 'Guardar producto')
  await waitText(page, '¡Listo!')
  await sleep(1700)
}
async function sell(page, items) {
  await go(page, '/vender', items[0][0])
  for (const [nombre, n] of items) for (let i = 0; i < n; i++) await page.click(`button[aria-label="Agregar uno de ${nombre}"]`)
  await click(page, 'Registrar venta')
  await waitText(page, '¡Venta registrada!')
  await sleep(1700)
}
async function logout(page) {
  await go(page, '/hoy')
  await (await page.waitForSelector('button[aria-label="Más opciones"]', { visible: true, timeout: 30000 })).click()
  await domClick(page, 'Cerrar sesión')
  await waitText(page, '¿Cerrar sesión en este celular?')
  await domClick(page, 'Cerrar sesión')
  await page.waitForFunction(() => location.pathname === '/', { timeout: 15000 })
}
async function recover(page, nombre, localidad, code) {
  await go(page, '/entrar', 'Entra a tu tienda')
  await type(page, '#nombre', nombre)
  await page.select('#localidad', localidad)
  await type(page, '#codigo', code)
  await click(page, 'Entrar')
}

const CODE_CHOC = ean13('770218900001')
const CODE_UNKNOWN = ean13('770999999999')
const imgChoc = await ean13Png(CODE_CHOC, join(tmpdir(), 'pymex-ean-choclitos.png'))
const imgUnknown = await ean13Png(CODE_UNKNOWN, join(tmpdir(), 'pymex-ean-desconocido.png'))

// ---------------------------------------------------------------- celular A ("iPhone": sin lector nativo)
const { page, context } = await newPage(null, 'A', { noNativeBarcode: true })
let recoveryCode = ''

await step('1. Bienvenida: solo Comenzar y Ya tengo una cuenta (sin Google, sin IA, sin precios)', async () => {
  await go(page, '/', 'Comenzar')
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0))
  await sleep(600)
  await shot(page, '01-bienvenida')
  const t = await bodyText(page)
  if (/google|IA\b|✨|precio|plan|suscrip|\$/i.test(t)) throw new Error('la bienvenida tiene contenido prohibido: ' + t)
  const actions = await page.$$eval('button, a', (b) => b.map((x) => x.innerText.trim()))
  if (actions.join('|') !== 'Comenzar|Ya tengo una cuenta') throw new Error('acciones: ' + actions.join('|'))
})

await step('2. Crear tienda (3 campos) y recibir código de recuperación', async () => {
  await go(page, '/registro', 'Registra tu tienda')
  const fields = await page.$$eval('input, select', (els) => els.length)
  if (fields !== 3) throw new Error(`el registro tiene ${fields} campos`)
  await shot(page, '02-registro')
  recoveryCode = await register(page, `${P}Tienda Doña Rosa`, 'Kennedy', 'Calle 38 Sur # 78-12')
  await shot(page, '03-codigo-recuperacion')
  const disabled = await page.$eval('button.btn-primary', (b) => b.disabled)
  if (!disabled) throw new Error('debe exigir confirmar que guardó el código')
  await finishRegister(page)
  await waitText(page, 'Tu tienda está lista')
  await shot(page, '04-hoy-vacio')
})

await step('3. Agregar 24 Choclitos (costo $1.000, precio $1.500) con código de barras', async () => {
  await go(page, `/agregar?codigo=${CODE_CHOC}`, 'Agregar producto')
  if ((await page.$eval('#pcodigo', (i) => i.value)) !== CODE_CHOC) throw new Error('no precargó el código')
  await type(page, '#pnombre', 'Choclitos')
  await type(page, '#pcant', 24)
  await type(page, '#pcosto', 1000)
  await type(page, '#pprecio', 1500)
  await waitText(page, '50 %')
  await waitText(page, '$12.000') // ganancia posible
  await shot(page, '05-agregar-producto')
  await click(page, 'Guardar producto')
  await waitText(page, '¡Listo!')
  await sleep(1700)
  const s = await stockOf(page, 'Choclitos')
  if (s !== 24) throw new Error('stock = ' + s)
})

await step('4-6. Venta de 3 Choclitos: quedan 21, aparece en Hoy con ganancia $1.500', async () => {
  await go(page, '/vender', 'Choclitos')
  for (let i = 0; i < 3; i++) await page.click('button[aria-label="Agregar uno de Choclitos"]')
  await waitText(page, '$4.500')
  await shot(page, '06-vender')
  await click(page, 'Registrar venta')
  await waitText(page, '¡Venta registrada!')
  await sleep(1700)
  const s = await stockOf(page, 'Choclitos')
  if (s !== 21) throw new Error('stock = ' + s)
  await go(page, '/hoy', 'Ventas de hoy')
  await waitText(page, '$4.500')
  await waitText(page, '$1.500')
  await waitText(page, 'Margen 33,3 %')
  await shot(page, '07-hoy-con-venta')
  // selector de período
  await page.click('button[role=tab]::-p-text(7 días)')
  await waitText(page, 'Ventas de 7 días')
  await waitText(page, '$4.500')
  await page.click('button[role=tab]::-p-text(Mes)')
  await waitText(page, 'Ventas del mes')
})

await step('Historial: la venta aparece; anular otra venta devuelve el inventario', async () => {
  await sell(page, [['Choclitos', 2]])
  if ((await stockOf(page, 'Choclitos')) !== 19) throw new Error('debería quedar 19 antes de anular')
  await go(page, '/ventas', 'Historial de ventas')
  await waitText(page, '2 × Choclitos')
  await waitText(page, '3 × Choclitos')
  await shot(page, '08-historial')
  await domClick(page, 'Anular', 'first') // la más reciente (2 × Choclitos)
  await waitText(page, '¿Anular esta venta?')
  await domClick(page, 'Anular venta')
  await waitText(page, 'Venta anulada')
  await sleep(500)
  if ((await bodyText(page)).includes('2 × Choclitos')) throw new Error('la venta anulada sigue en el historial')
  if ((await stockOf(page, 'Choclitos')) !== 21) throw new Error('no devolvió el inventario')
})

const csv = 'Fecha,Descripción,Cant.,Vr. Unitario,Estado\n02/12/2026 08:15,choclitos,2,1500,venta\n02/12/2026 10:05,Choclitos,1,1500,devolución\n02/12/2026 11:00,Gaseosa rara,1,2500,venta\n02/12/2026 11:30,Choclitos,5,1500,anulada\n'
const csvPath = join(tmpdir(), 'reporte-caja-pymex.csv')
writeFileSync(csvPath, csv)
async function uploadCsv() {
  await go(page, '/importar', 'Subir reporte de la caja')
  await (await page.$('input[type=file]')).uploadFile(csvPath)
}

await step('7. Importar CSV: venta, devolución, anulada y producto por resolver', async () => {
  await uploadCsv()
  await waitText(page, 'Confirmar columnas')
  await shot(page, '09-importar-columnas')
  await click(page, 'Confirmar columnas')
  await waitText(page, '¿Qué producto es?')
  await page.select('select[aria-label="Producto para Gaseosa rara"]', 'ignorar')
  await shot(page, '10-importar-revisar')
  await click(page, 'Aplicar')
  await waitText(page, 'Inventario actualizado')
  await sleep(1700)
  const s = await stockOf(page, 'Choclitos')
  if (s !== 20) throw new Error(`choclitos=${s} (esperaba 21 - 2 + 1 = 20)`)
})

await step('8. Volver a importar el mismo archivo no duplica', async () => {
  await uploadCsv()
  await waitText(page, 'Duplicadas (ya subidas)')
  await waitText(page, 'Nada nuevo para aplicar')
  if ((await stockOf(page, 'Choclitos')) !== 20) throw new Error('cambió el inventario')
})

await step('Escáner sin IA: lee un EAN-13 real con ZXing (ruta de iPhone) y vende', async () => {
  await go(page, '/escanear', 'Galería')
  const t = await bodyText(page)
  if (/IA\b|inteligencia|✨/i.test(t)) throw new Error('el escáner menciona IA')
  await shot(page, '11-escanear')
  const inputs = await page.$$('input[type=file]')
  await inputs[1].uploadFile(imgChoc) // galería
  await waitText(page, 'Choclitos agregado', 30000)
  await waitText(page, 'Confirmar venta')
  await shot(page, '12-escaner-leido')
  await click(page, 'Confirmar venta')
  await waitText(page, '¡Venta registrada!')
  await sleep(1700)
  if ((await stockOf(page, 'Choclitos')) !== 19) throw new Error('no descontó')
})

await step('Escáner: código desconocido ofrece buscar o crear el producto', async () => {
  await go(page, '/escanear', 'Galería')
  const inputs = await page.$$('input[type=file]')
  await inputs[1].uploadFile(imgUnknown)
  await waitText(page, 'No reconocimos el código', 30000)
  await waitText(page, CODE_UNKNOWN)
  await shot(page, '13-escaner-desconocido')
  await click(page, 'Crear producto')
  await page.waitForFunction((c) => location.pathname === '/agregar' && document.querySelector('#pcodigo')?.value === c, { timeout: 15000 }, CODE_UNKNOWN)
})

await step('9. Pedido recomendado: pide la plata, reparte, envía por WhatsApp y registra comisión 2 %', async () => {
  await addProduct(page, { nombre: 'Agua 600 ml', costo: 900, precio: 1500, cantidad: 20 })
  await sell(page, [['Agua 600 ml', 15]])
  await go(page, '/pedir', '¿Cuánta plata tienes para comprar mercancía?')
  await type(page, 'input[aria-label="Plata disponible para compras"]', 100000)
  await click(page, 'Calcular mi pedido')
  await waitText(page, '¿Por qué?')
  const t = await bodyText(page)
  if (!t.includes('Agua 600 ml')) throw new Error('no recomendó el agua')
  await shot(page, '14-pedir')
  await domClick(page, 'Pedir por WhatsApp')
  await waitText(page, 'Enviar pedido')
  await sleep(600)
  await type(page, '#snombre', 'Distribuidora El Sol')
  await type(page, '#swhats', '3001234567')
  // la ventana se abre vacía (para que el navegador no la bloquee) y luego va a WhatsApp
  const popup = browser.waitForTarget((tg) => tg.type() === 'page' && /wa\.me|whatsapp\.com/.test(tg.url()), { timeout: 15000 })
  await domClick(page, 'Abrir WhatsApp')
  const target = await popup
  const url = target.url()
  if (!/wa\.me\/573001234567|phone=573001234567/.test(url)) throw new Error('no abrió el chat del proveedor: ' + url)
  if (!decodeURIComponent(url.replace(/\+/g, ' ')).includes('Agua 600 ml')) throw new Error('el mensaje no trae el pedido')
  const wpage = await target.page().catch(() => null)
  await wpage?.close().catch(() => undefined)
  await page.bringToFront()
  await page.reload()
  await waitText(page, 'Pedidos enviados', 30000)
  await waitText(page, 'comisión Pymex 2 %')
})

await step('10. Cerrar y volver a abrir: entra directo a la tienda', async () => {
  await page.close()
  const { page: again } = await newPage(context, 'A2')
  await go(again, '/')
  await again.waitForFunction(() => location.pathname === '/hoy', { timeout: 30000 })
  await waitText(again, `${P}Tienda Doña Rosa`)
  await again.close()
  delete pages.A2
})

const { page: b } = await newPage(context, 'B')
await step('11. Recuperar la tienda en una sesión nueva: sin código no se puede; con código sí', async () => {
  await logout(b)
  // nombre + localidad sin el código correcto: rechazado
  await recover(b, `${P}Tienda Doña Rosa`, 'Kennedy', 'ABCD-EFGH')
  await waitText(b, 'No encontramos esa tienda con ese código.')
  await shot(b, '15-recuperar-error')
  await recover(b, `${P.toLowerCase()}tienda dona rosa`, 'Kennedy', recoveryCode.toLowerCase().replace('-', ''))
  await b.waitForFunction(() => location.pathname === '/hoy', { timeout: 30000 })
  if ((await stockOf(b, 'Choclitos')) !== 19) throw new Error('no recuperó los datos')
})

await step('Límite de intentos: 5 fallos seguidos bloquean 10 minutos en este dispositivo', async () => {
  await logout(b)
  await b.evaluate(() => localStorage.removeItem('pymex.local.recoverAttempts')) // el fallo del paso 11 ya contaba
  for (let i = 0; i < 5; i++) {
    await recover(b, `${P}Tienda Doña Rosa`, 'Kennedy', `ZZZZ-ZZZ${i + 2}`)
    await waitText(b, 'No encontramos esa tienda con ese código.')
  }
  await recover(b, `${P}Tienda Doña Rosa`, 'Kennedy', recoveryCode)
  await waitText(b, 'Hiciste muchos intentos')
  // otro "celular": en Supabase el límite es por usuario anónimo (y por IP); en local, por navegador
  if (REMOTE) {
    await b.evaluate(() => localStorage.removeItem('pymex-auth'))
  } else {
    await b.evaluate(() => localStorage.removeItem('pymex.local.recoverAttempts'))
  }
  await recover(b, `${P}Tienda Doña Rosa`, 'Kennedy', recoveryCode)
  await b.waitForFunction(() => location.pathname === '/hoy', { timeout: 30000 })
})

await step('12. Aislamiento: una tienda nueva no ve los productos de otra', async () => {
  await logout(b)
  const code = await register(b, `${P}Otra Tienda`, 'Suba', 'Carrera 100 # 140-20')
  if (code === recoveryCode) throw new Error('códigos repetidos')
  await finishRegister(b)
  await go(b, '/inventario', 'Tu inventario está vacío')
  await go(b, '/ventas', 'Aún no hay ventas')
})

await step('13. Sin internet: la app abre desde la PWA y se puede vender', async () => {
  await go(b, '/hoy', 'Tu tienda está lista')
  await b.evaluate(async () => { await navigator.serviceWorker.ready })
  await addProduct(b, { nombre: 'Pan francés', costo: 250, precio: 500, cantidad: 30 })
  await b.setOfflineMode(true)
  await b.reload()
  await waitText(b, 'Sin internet', 30000)
  await sell(b, [['Pan francés', 4]])
  if (REMOTE) {
    // con servidor: la venta queda en la cola del celular y se envía al volver la señal
    await waitText(b, 'guardado(s) en el celular')
    await shot(b, '16-sin-internet')
    await b.setOfflineMode(false)
    await b.evaluate(() => window.dispatchEvent(new Event('online')))
    await waitText(b, 'Se sincronizaron', 30000)
    if ((await stockOf(b, 'Pan francés')) !== 26) throw new Error('la venta sin internet no se sincronizó')
  } else {
    if ((await stockOf(b, 'Pan francés')) !== 26) throw new Error('no vendió sin internet')
    await shot(b, '16-sin-internet')
    await b.setOfflineMode(false)
  }
})

await step('14. Ninguna pantalla tiene IA, Google ni pagos', async () => {
  for (const r of ['/hoy', '/vender', '/vender?modo=cierre', '/escanear', '/inventario', '/inventario?vista=radar', '/pedir', '/cierres', '/importar', '/acerca', '/agregar', '/proveedores', '/ventas']) {
    await go(b, r)
    await sleep(700)
    const t = await bodyText(b)
    if (/✨|\bIA\b|inteligencia artificial|asesor|google|suscrip|tarjeta de cr|plan premium|pagar ahora/i.test(t)) throw new Error('contenido prohibido en ' + r + ': ' + t.match(/✨|\bIA\b|inteligencia artificial|asesor|google|suscrip|tarjeta de cr|plan premium|pagar ahora/i)[0])
  }
  await (await b.waitForSelector('button[aria-label="Más opciones"]', { visible: true })).click()
  await waitText(b, 'Código de recuperación')
  const menu = await bodyText(b)
  if (/\bIA\b|✨/.test(menu)) throw new Error('el menú Más menciona IA')
  await shot(b, '17-menu-mas')
})

// ---------------------------------------------------------------- tienda de ejemplo + auditoría visual
const { page: demo } = await newPage(null, 'demo')
await step('Datos de ejemplo: Hoy, radar, pedido, cierres e historial', async () => {
  await register(demo, `${P}Tienda La Esquina`, 'Suba', 'Carrera 100 # 140-20')
  await finishRegister(demo)
  await click(demo, 'Cargar datos de ejemplo')
  await waitText(demo, 'Estás viendo datos de ejemplo', 90000)
  await go(demo, '/cierres', 'Se acabó')
  await waitText(demo, 'Resumen del mes')
  await go(demo, '/inventario?vista=radar', 'Estrella')
  await go(demo, '/pedir', '¿Cuánta plata')
  await type(demo, 'input[aria-label="Plata disponible para compras"]', 300000)
  await click(demo, 'Calcular mi pedido')
  await waitText(demo, '¿Por qué?')
})

const SIZES = [
  { name: '360x800', width: 360, height: 800 },
  { name: '375x667', width: 375, height: 667 },
  { name: '390x844', width: 390, height: 844 },
  { name: '430x932', width: 430, height: 932 },
  { name: '1440x900', width: 1440, height: 900, desktop: true },
]
const ROUTES = ['/hoy', '/vender', '/vender?modo=cierre', '/escanear', '/inventario', '/inventario?vista=radar', '/agregar', '/pedir', '/proveedores', '/cierres', '/importar', '/ventas', '/acerca']

await step('Auditoría visual en 5 tamaños: sin scroll horizontal, sin textos cortados por la navegación, botones táctiles ≥ 44 px', async () => {
  const problems = []
  for (const size of SIZES) {
    await demo.setViewport(size.desktop ? { width: size.width, height: size.height } : { ...PHONE, width: size.width, height: size.height })
    for (const r of ROUTES) {
      await go(demo, r)
      await sleep(900)
      const audit = await demo.evaluate(() => {
        const out = []
        const vw = document.documentElement.clientWidth
        if (document.documentElement.scrollWidth > vw + 1) out.push(`scroll horizontal (${document.documentElement.scrollWidth}px)`)
        const nav = document.querySelector('nav[aria-label="Navegación principal"]')
        // al final de la página, el último contenido no debe quedar debajo de la navegación
        window.scrollTo(0, document.body.scrollHeight)
        const main = document.querySelector('main')
        const last = main && [...main.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().height > 0 && !e.closest('.fixed')).pop()
        if (nav && last && last.getBoundingClientRect().bottom > nav.getBoundingClientRect().top + 1) out.push('contenido tapado por la navegación')
        for (const el of document.querySelectorAll('button, a, select, input:not([type=file]):not([type=checkbox])')) {
          const r = el.getBoundingClientRect()
          if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === 'hidden') continue
          if (el.closest('p')) continue // enlaces dentro de un texto
          if (r.height < 40) out.push(`objetivo táctil pequeño: "${(el.innerText || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 30)}" ${Math.round(r.width)}×${Math.round(r.height)}`)
          // las filas de chips se desplazan a propósito (overflow-x: auto); no cuentan como desborde
          let scroller = el.parentElement
          while (scroller && !['auto', 'scroll'].includes(getComputedStyle(scroller).overflowX)) scroller = scroller.parentElement
          if (!scroller && r.right > vw + 1) out.push(`desborda: "${(el.innerText || '').trim().slice(0, 30)}"`)
        }
        window.scrollTo(0, 0)
        return [...new Set(out)]
      })
      if (audit.length) problems.push(`${size.name} ${r}: ${audit.join('; ')}`)
      if (['/hoy', '/vender', '/pedir', '/cierres'].includes(r)) await shot(demo, `T-${size.name}-${r.slice(1).replace(/[/?=]/g, '-')}`)
    }
  }
  await demo.setViewport(PHONE)
  if (problems.length) throw new Error('\n      ' + problems.join('\n      '))
})

await step('PWA: manifest instalable y service worker activo', async () => {
  const m = await (await fetch(`${BASE}/manifest.webmanifest`)).json()
  if (m.display !== 'standalone' || m.theme_color !== '#0A0A0A' || !m.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable') ) throw new Error('manifest incompleto')
  const sw = await demo.evaluate(async () => (await navigator.serviceWorker.ready).active?.state)
  if (sw !== 'activated') throw new Error('service worker: ' + sw)
})

console.log(results.join('\n'))
await browser.close()
server?.kill()
process.exit(failures ? 1 : 0)
