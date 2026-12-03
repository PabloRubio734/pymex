import { useEffect, useState } from 'react'
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useSession } from '@/app/session'
import { useToast } from '@/app/toast'
import { markCodeSaved, RecoveryCodePanel } from '@/components/RecoveryCode'
import { PrimaryButton, Sheet } from '@/components/ui'
import { Icon, type IconName } from '@/components/ui/Icon'
import { friendlyError } from '@/lib/errors'

const NAV: Array<{ to: string; label: string; icon: IconName }> = [
  { to: '/hoy', label: 'Hoy', icon: 'home' },
  { to: '/vender', label: 'Vender', icon: 'sell' },
  { to: '/escanear', label: 'Escanear', icon: 'scan' },
  { to: '/inventario', label: 'Inventario', icon: 'box' },
  { to: '/pedir', label: 'Pedir', icon: 'truck' },
]

export default function Layout() {
  const { store, ready } = useSession()
  const [menu, setMenu] = useState(false)
  const [recovery, setRecovery] = useState(false)
  const loc = useLocation()

  useEffect(() => {
    window.scrollTo(0, 0)
    setMenu(false)
  }, [loc.pathname])

  // Abrir la hoja del código desde otras pantallas (ej. recordatorio en Hoy).
  useEffect(() => {
    const open = () => setRecovery(true)
    window.addEventListener('pymex:recovery', open)
    return () => window.removeEventListener('pymex:recovery', open)
  }, [])

  if (ready && !store) return <Navigate to="/" replace />
  if (!store) return null

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[480px] flex-col bg-ink md:border-x md:border-line">
      <header className="safe-top sticky top-0 z-30 bg-ink/90 backdrop-blur-md">
        <div className="flex h-16 items-center justify-between gap-3 px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-9 items-end gap-[3px] rounded-xl bg-card-2 px-2.5 pb-2.5 pt-2" aria-hidden>
              {[0.45, 0.7, 1].map((h) => <span key={h} className="block w-[5px] rounded-full bg-yellow" style={{ height: 16 * h }} />)}
            </span>
            <p className="min-w-0 truncate text-[16px] font-extrabold tracking-tight">{store.nombre}</p>
          </div>
          <button onClick={() => setMenu(true)} className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-card-2 active:scale-95" aria-label="Más opciones">
            <Icon name="menu" size={22} />
          </button>
        </div>
        <ConnectionBanner />
      </header>

      <main className="flex-1 px-4 pt-1 pb-[calc(96px+env(safe-area-inset-bottom))]">
        <Outlet />
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-30 mx-auto max-w-[480px] border-t border-line bg-ink/95 backdrop-blur-md" aria-label="Navegación principal">
        <ul className="safe-bottom grid grid-cols-5">
          {NAV.map((n) => (
            <li key={n.to}>
              <NavLink to={n.to} className={({ isActive }) =>
                `flex min-h-[64px] flex-col items-center justify-center gap-1 text-[11px] font-bold transition ${isActive ? 'text-yellow' : 'text-faint active:text-cream'}`}>
                {({ isActive }) => (
                  <>
                    <span className={`grid h-8 w-12 place-items-center rounded-full transition ${isActive ? 'bg-yellow-soft' : ''}`}>
                      <Icon name={n.icon} size={23} strokeWidth={isActive ? 2.4 : 2} />
                    </span>
                    {n.label}
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      <MoreMenu open={menu} onClose={() => setMenu(false)} onRecovery={() => { setMenu(false); setRecovery(true) }} />
      <RecoverySheet open={recovery} onClose={() => setRecovery(false)} />
    </div>
  )
}

function ConnectionBanner() {
  const { api } = useSession()
  const [online, setOnline] = useState(() => navigator.onLine)
  const [pending, setPending] = useState(() => api.pendingOps().length)
  const toast = useToast()
  useEffect(() => {
    const on = async () => {
      setOnline(true)
      const r = await api.flushQueue().catch(() => null)
      if (r?.sent) toast(`Se sincronizaron ${r.sent} registro(s) guardados sin internet`)
      if (r?.failed.length) toast(`${r.failed.length} registro(s) no se pudieron aplicar (revisa el inventario)`, 'error')
      setPending(api.pendingOps().length)
    }
    const off = () => setOnline(false)
    const q = (e: Event) => setPending((e as CustomEvent<number>).detail)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    window.addEventListener('pymex:queue', q)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
      window.removeEventListener('pymex:queue', q)
    }
  }, [api, toast])
  if (online && !pending) return null
  return (
    <div className="flex items-center gap-2 bg-card-2 px-4 py-2 text-sm font-semibold text-cream" role="status">
      <Icon name="wifiOff" size={18} className="text-yellow" />
      {online ? `Sincronizando ${pending} registro(s)…` : pending ? `Sin internet · ${pending} registro(s) guardado(s) en el celular` : 'Sin internet · puedes seguir vendiendo'}
    </div>
  )
}

function RecoverySheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { api, store } = useSession()
  const toast = useToast()
  const [code, setCode] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) setCode(null)
  }, [open])
  if (!store) return null
  const generate = async () => {
    setBusy(true)
    try {
      setCode(await api.regenerateRecoveryCode(store.id))
    } catch (e) {
      toast(friendlyError(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Sheet open={open} onClose={onClose} title="Código de recuperación">
      {code ? (
        <RecoveryCodePanel code={code} storeName={store.nombre} localidad={store.localidad} doneLabel="Listo"
          onDone={() => { markCodeSaved(store.id); toast('Código nuevo guardado'); onClose() }} />
      ) : (
        <div className="flex flex-col gap-4 pb-2">
          <p className="text-[16px]">Para entrar a <b>{store.nombre}</b> desde otro celular necesitas tres cosas:</p>
          <ol className="card flex flex-col gap-2 p-4 text-[15px]">
            <li>1. El nombre de la tienda: <b>{store.nombre}</b></li>
            <li>2. La localidad: <b>{store.localidad}</b></li>
            <li>3. Tu código de recuperación (8 letras y números).</li>
          </ol>
          <p className="text-sm text-muted">Por seguridad no guardamos el código a la vista: si lo perdiste, genera uno nuevo. El código anterior dejará de funcionar.</p>
          <PrimaryButton onClick={generate} loading={busy}>Generar código nuevo</PrimaryButton>
        </div>
      )}
    </Sheet>
  )
}

function MoreMenu({ open, onClose, onRecovery }: { open: boolean; onClose: () => void; onRecovery: () => void }) {
  const nav = useNavigate()
  const { signOut, store, api } = useSession()
  const [confirm, setConfirm] = useState(false)
  const items: Array<{ icon: IconName; label: string; sub: string; action: () => void }> = [
    { icon: 'plus', label: 'Agregar producto', sub: 'Registra lo que compraste', action: () => nav('/agregar') },
    { icon: 'file', label: 'Historial de ventas', sub: 'Todas tus ventas y anulaciones', action: () => nav('/ventas') },
    { icon: 'calendar', label: 'Cierres de mes', sub: 'Cómo te fue cada mes', action: () => nav('/cierres') },
    { icon: 'upload', label: 'Importar ventas de la caja', sub: 'Excel o CSV de tu caja', action: () => nav('/importar') },
    { icon: 'users', label: 'Proveedores', sub: 'Tus distribuidores por WhatsApp', action: () => nav('/proveedores') },
    { icon: 'store', label: 'Código de recuperación', sub: 'Para entrar desde otro celular', action: onRecovery },
    { icon: 'info', label: 'Acerca de Pymex', sub: 'Quiénes somos y las cifras', action: () => nav('/acerca') },
  ]
  return (
    <Sheet open={open} onClose={() => { setConfirm(false); onClose() }} title="Más">
      <div className="mb-3 flex items-center gap-3 rounded-2xl bg-card-2 p-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-yellow text-ink"><Icon name="store" size={22} /></span>
        <div className="min-w-0">
          <p className="truncate font-bold">{store?.nombre}</p>
          <p className="truncate text-sm text-muted">{store?.direccion} · {store?.localidad}</p>
        </div>
      </div>
      {api.backend.mode === 'local' && (
        <p className="mb-3 rounded-2xl bg-[rgb(124_196_255/0.1)] p-3 text-sm text-blue">
          Modo local de demostración: los datos se guardan solo en este dispositivo.
        </p>
      )}
      <ul className="flex flex-col gap-1">
        {items.map((it) => (
          <li key={it.label}>
            <button onClick={it.action} className="flex min-h-[60px] w-full items-center gap-4 rounded-2xl px-2 text-left active:bg-card-2">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-card-2 text-yellow"><Icon name={it.icon} size={21} /></span>
              <span className="min-w-0 flex-1"><span className="block font-bold">{it.label}</span><span className="block text-sm text-muted">{it.sub}</span></span>
              <Icon name="chevron" size={18} className="shrink-0 text-faint" />
            </button>
          </li>
        ))}
        <li className="mt-2 border-t border-line pt-2">
          {!confirm ? (
            <button onClick={() => setConfirm(true)} className="flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-2 text-left text-red active:bg-card-2">
              <span className="grid h-11 w-11 place-items-center rounded-full bg-red-soft"><Icon name="logout" size={21} /></span>
              <span className="font-bold">Cerrar sesión</span>
            </button>
          ) : (
            <div className="rounded-2xl bg-red-soft p-4">
              <p className="font-bold text-cream">¿Cerrar sesión en este celular?</p>
              <p className="mt-1 text-sm text-muted">Tus datos quedan guardados. Para volver necesitas el nombre de la tienda, la localidad y tu <b className="text-cream">código de recuperación</b>.</p>
              <div className="mt-3 flex gap-2">
                <button className="btn-soft flex-1" onClick={() => setConfirm(false)}>Cancelar</button>
                <button className="btn-soft flex-1 !bg-red !text-ink" onClick={async () => { await signOut(); onClose(); nav('/', { replace: true }) }}>Cerrar sesión</button>
              </div>
            </div>
          )}
        </li>
      </ul>
    </Sheet>
  )
}
