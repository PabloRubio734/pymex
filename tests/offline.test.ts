// Cola sin internet: ventas y compras hechas sin señal se guardan en el celular y se
// envían al volver, sin duplicarse (el servidor es idempotente por client_id).
import { beforeEach, describe, expect, it } from 'vitest'
import { createApi } from '../src/data/api'
import type { Backend } from '../src/data/backend'

// Entorno mínimo de navegador para la prueba (Node no tiene localStorage ni window).
const store = new Map<string, string>()
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  },
  window: new EventTarget(),
})
let online = true
Object.defineProperty(globalThis.navigator, 'onLine', { get: () => online, configurable: true })

/** Backend falso: simula un servidor idempotente y cortes de red. */
function fakeBackend() {
  const applied = new Map<string, unknown>()
  const calls: string[] = []
  const b: Backend = {
    mode: 'supabase',
    getUser: async () => ({ id: 'u', isAnonymous: true }),
    ensureSession: async () => ({ id: 'u', isAnonymous: true }),
    signOut: async () => undefined,
    onAuthChange: () => () => undefined,
    recoverStore: async () => ({ ok: false, reason: 'not_found' }),
    importPreview: async () => { throw new Error('no usado') },
    async rpc<T>(fn: string, args: Record<string, unknown> = {}) {
      calls.push(fn)
      if (!online) throw new TypeError('Failed to fetch')
      const key = String(args.p_client_id)
      if (fn === 'register_sale' && applied.has(key)) return { ...(applied.get(key) as object), duplicate: true } as T
      const res = { sale_id: 'sale-' + applied.size, total: 4500, duplicate: false }
      applied.set(key, res)
      return res as T
    },
  }
  return { b, applied, calls }
}

describe('cola sin internet', () => {
  beforeEach(() => {
    store.clear()
    online = true
  })

  it('sin señal la venta se guarda en el celular y se envía una sola vez al volver', async () => {
    const { b, applied } = fakeBackend()
    const api = createApi(b)
    online = false
    const r = await api.registerSale('s1', [{ product_id: 'p1', quantity: 3 }])
    expect(r.queued).toBe(true)
    expect(api.pendingOps()).toHaveLength(1)
    expect(applied.size).toBe(0)

    // vuelve la señal: se sincroniza
    online = true
    const flush = await api.flushQueue()
    expect(flush).toMatchObject({ sent: 1, failed: [] })
    expect(applied.size).toBe(1)
    expect(api.pendingOps()).toHaveLength(0)

    // un segundo intento (p. ej. dos pestañas) no duplica
    await api.flushQueue()
    expect(applied.size).toBe(1)
  })

  it('si la señal se cae a mitad de la sincronización, lo pendiente se conserva', async () => {
    const { b } = fakeBackend()
    const api = createApi(b)
    online = false
    await api.registerSale('s1', [{ product_id: 'p1', quantity: 1 }])
    await api.addProduct('s1', { nombre: 'Choclitos', costo: 1000, precio: 1500, cantidad: 24, categoria: 'mecato', descontar: false })
    expect(api.pendingOps()).toHaveLength(2)
    const r = await api.flushQueue() // sigue sin señal
    expect(r.sent).toBe(0)
    expect(api.pendingOps()).toHaveLength(2)
    online = true
    expect((await api.flushQueue()).sent).toBe(2)
  })

  it('un rechazo del servidor (ej. sin stock) no se reintenta para siempre: se informa', async () => {
    const { b } = fakeBackend()
    const original = b.rpc.bind(b)
    let reject = true
    b.rpc = async <T,>(fn: string, args?: Record<string, unknown>) => {
      if (online && reject && fn === 'register_sale') throw new Error('STOCK_INSUFICIENTE: Agua (quedan 0)')
      return original<T>(fn, args)
    }
    const api = createApi(b)
    online = false
    await api.registerSale('s1', [{ product_id: 'p1', quantity: 2 }])
    online = true
    const r = await api.flushQueue()
    expect(r.failed).toHaveLength(1)
    expect(api.pendingOps()).toHaveLength(0)
    reject = false
  })

  it('con señal, un error del servidor NO se encola (se muestra al tendero)', async () => {
    const { b } = fakeBackend()
    b.rpc = async () => { throw new Error('STOCK_INSUFICIENTE: Agua (quedan 0)') }
    const api = createApi(b)
    await expect(api.registerSale('s1', [{ product_id: 'p1', quantity: 2 }])).rejects.toThrow(/STOCK_INSUFICIENTE/)
    expect(api.pendingOps()).toHaveLength(0)
  })
})

describe('cola sin internet: concurrencia', () => {
  it('dos sincronizaciones simultáneas envían una sola vez y no pierden lo encolado durante el envío', async () => {
    store.clear()
    online = true
    const { b, calls } = fakeBackend()
    const api = createApi(b)
    online = false
    await api.registerSale('s1', [{ product_id: 'p1', quantity: 1 }])
    online = true
    const [r1, r2] = await Promise.all([api.flushQueue(), api.flushQueue()])
    expect(r1).toBe(r2)
    expect(calls.filter((c) => c === 'register_sale').length).toBe(2) // 1 intento sin señal + 1 envío
  })

  it('una venta hecha mientras se sincroniza no se pierde', async () => {
    store.clear()
    online = true
    const { b } = fakeBackend()
    const original = b.rpc.bind(b)
    let hook: (() => Promise<void>) | null = null
    b.rpc = async <T,>(fn: string, args?: Record<string, unknown>) => {
      const res = await original<T>(fn, args)
      if (hook) { const h = hook; hook = null; await h() }
      return res
    }
    const api = createApi(b)
    online = false
    await api.registerSale('s1', [{ product_id: 'p1', quantity: 2 }])
    online = true
    // durante el envío, el tendero vende otra cosa y justo se cae la señal
    hook = async () => {
      online = false
      await api.registerSale('s1', [{ product_id: 'p1', quantity: 3 }])
      online = true
    }
    const r = await api.flushQueue()
    expect(r.sent).toBe(1)
    expect(api.pendingOps()).toHaveLength(1)
  })
})
