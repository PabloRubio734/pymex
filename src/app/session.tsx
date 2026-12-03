import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { createApi, type Api } from '@/data/api'
import { createBackend } from '@/data/config'
import type { SessionUser, Store } from '@/data/types'

interface SessionState {
  api: Api
  ready: boolean
  bootError: unknown
  user: SessionUser | null
  stores: Store[]
  store: Store | null
  setStore: (s: Store) => void
  refreshStores: () => Promise<Store[]>
  signOut: () => Promise<void>
}

const Ctx = createContext<SessionState | null>(null)
const STORE_KEY = 'pymex.currentStore'

export function SessionProvider({ children }: { children: ReactNode }) {
  const api = useMemo(() => createApi(createBackend()), [])
  const [ready, setReady] = useState(false)
  const [bootError, setBootError] = useState<unknown>(null)
  const [user, setUser] = useState<SessionUser | null>(null)
  const [stores, setStores] = useState<Store[]>([])
  const [currentId, setCurrentId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(STORE_KEY)
    } catch {
      return null
    }
  })

  const refreshStores = useCallback(async () => {
    const u = await api.backend.getUser()
    setUser(u)
    if (!u) {
      setStores([])
      return []
    }
    const list = await api.myStores(u.id)
    setStores(list)
    return list
  }, [api])

  useEffect(() => {
    let alive = true
    const boot = async () => {
      try {
        await refreshStores()
      } catch (e) {
        if (alive) setBootError(e)
      } finally {
        if (alive) setReady(true)
      }
    }
    void boot()
    const off = api.backend.onAuthChange(() => void refreshStores().catch(() => undefined))
    return () => {
      alive = false
      off()
    }
  }, [api, refreshStores])

  const store = stores.find((s) => s.id === currentId) ?? stores[0] ?? null

  const setStore = useCallback((s: Store) => {
    setStores((prev) => (prev.some((p) => p.id === s.id) ? prev.map((p) => (p.id === s.id ? s : p)) : [...prev, s]))
    setCurrentId(s.id)
    try {
      localStorage.setItem(STORE_KEY, s.id)
    } catch {
      /* ignore */
    }
  }, [])

  // Al entrar a una tienda: genera cierres pendientes y envía la cola offline.
  useEffect(() => {
    if (!store) return
    void api.ensureClosures(store.id).catch(() => undefined)
    void api.flushQueue().catch(() => undefined) // al abrir; al volver la señal lo hace ConnectionBanner
  }, [api, store?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const signOut = useCallback(async () => {
    await api.backend.signOut()
    try {
      localStorage.removeItem(STORE_KEY)
    } catch {
      /* ignore */
    }
    setStores([])
    setUser(null)
    setCurrentId(null)
  }, [api])

  const value: SessionState = { api, ready, bootError, user, stores, store, setStore, refreshStores, signOut }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useSession() {
  const c = useContext(Ctx)
  if (!c) throw new Error('useSession fuera de SessionProvider')
  return c
}

/** Para pantallas dentro de la app: la tienda siempre existe (lo garantiza el layout). */
export function useStore() {
  const s = useSession()
  if (!s.store) throw new Error('Sin tienda')
  return { ...s, store: s.store }
}
