import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { registerSW } from 'virtual:pwa-register'
import '@/styles/index.css'
import { SessionProvider, useSession } from '@/app/session'
import { ToastProvider } from '@/app/toast'
import Layout from '@/app/Layout'
import { ErrorState, Logo, Spinner } from '@/components/ui'
import Welcome from '@/screens/Welcome'
import StoreForm from '@/screens/StoreForm'
import Today from '@/screens/Today'

// Pantallas secundarias se cargan bajo demanda (arranque más rápido en celulares de gama media).
const Sell = lazy(() => import('@/screens/Sell'))
const Scan = lazy(() => import('@/screens/Scan'))
const Inventory = lazy(() => import('@/screens/Inventory'))
const AddProduct = lazy(() => import('@/screens/AddProduct'))
const Order = lazy(() => import('@/screens/Order'))
const Suppliers = lazy(() => import('@/screens/Suppliers'))
const Closures = lazy(() => import('@/screens/Closures'))
const Import = lazy(() => import('@/screens/Import'))
const About = lazy(() => import('@/screens/About'))
const SalesHistory = lazy(() => import('@/screens/SalesHistory'))

registerSW({ immediate: true })

function Splash() {
  return (
    <div className="grid min-h-dvh place-items-center bg-ink">
      <div className="flex flex-col items-center gap-6">
        <div className="animate-pop"><Logo size={44} /></div>
        <Spinner />
      </div>
    </div>
  )
}

function PublicOnly({ children }: { children: React.ReactNode }) {
  const { ready, store } = useSession()
  if (!ready) return <Splash />
  if (store) return <Navigate to="/hoy" replace />
  return <>{children}</>
}

/** Espera a que cargue la sesión; el formulario decide si redirige (para mostrar el código de recuperación). */
function WhenReady({ children }: { children: React.ReactNode }) {
  const { ready } = useSession()
  return ready ? <>{children}</> : <Splash />
}

function Boot() {
  const { ready, bootError } = useSession()
  const loc = useLocation()
  if (!ready) return <Splash />
  if (bootError) {
    return (
      <div className="mx-auto grid min-h-dvh max-w-[480px] place-items-center px-4">
        <ErrorState error={bootError} onRetry={() => window.location.reload()} />
      </div>
    )
  }
  return (
    <Suspense fallback={<div className="grid min-h-[60dvh] place-items-center"><Spinner /></div>}>
      <Routes location={loc}>
        <Route path="/" element={<PublicOnly><Welcome /></PublicOnly>} />
        <Route path="/registro" element={<WhenReady><StoreForm mode="registro" /></WhenReady>} />
        <Route path="/entrar" element={<WhenReady><StoreForm mode="entrar" /></WhenReady>} />
        <Route element={<Layout />}>
          <Route path="/hoy" element={<Today />} />
          <Route path="/vender" element={<Sell />} />
          <Route path="/escanear" element={<Scan />} />
          <Route path="/inventario" element={<Inventory />} />
          <Route path="/agregar" element={<AddProduct />} />
          <Route path="/pedir" element={<Order />} />
          <Route path="/proveedores" element={<Suppliers />} />
          <Route path="/cierres" element={<Closures />} />
          <Route path="/importar" element={<Import />} />
          <Route path="/acerca" element={<About />} />
          <Route path="/ventas" element={<SalesHistory />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <SessionProvider>
          <Boot />
        </SessionProvider>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
)
