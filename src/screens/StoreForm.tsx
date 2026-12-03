import { useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { useSession } from '@/app/session'
import { markCodeSaved, RecoveryCodePanel } from '@/components/RecoveryCode'
import { Field, Logo, PrimaryButton, TextInput } from '@/components/ui'
import { Icon } from '@/components/ui/Icon'
import { LOCALIDADES } from '@/lib/catalog'
import { friendlyError } from '@/lib/errors'
import type { NewStore } from '@/data/types'

type Mode = 'registro' | 'entrar'

const COPY: Record<Mode, { title: string; sub: string }> = {
  registro: { title: 'Registra tu tienda', sub: 'Solo tres datos. Sin correo, sin contraseña y sin pagar nada.' },
  entrar: { title: 'Entra a tu tienda', sub: 'Escribe el nombre de tu tienda, la localidad y el código de recuperación que te dimos al registrarte.' },
}

/** Formatea lo que escribe el tendero como XXXX-XXXX. */
function formatCode(v: string) {
  const c = v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
  return c.length > 4 ? `${c.slice(0, 4)}-${c.slice(4)}` : c
}

export default function StoreForm({ mode }: { mode: Mode }) {
  const nav = useNavigate()
  const { api, setStore, store } = useSession()
  const [nombre, setNombre] = useState('')
  const [localidad, setLocalidad] = useState('')
  const [direccion, setDireccion] = useState('')
  const [codigo, setCodigo] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notFound, setNotFound] = useState(false)
  const [touched, setTouched] = useState(false)
  const [created, setCreated] = useState<NewStore | null>(null)

  const codeOk = codigo.replace(/[^A-Z0-9]/g, '').length === 8
  const errors = {
    nombre: nombre.trim().length < 2 ? 'Escribe el nombre de tu tienda' : null,
    localidad: !localidad ? 'Elige tu localidad' : null,
    direccion: mode === 'registro' && direccion.trim().length < 3 ? 'Escribe la dirección' : null,
    codigo: mode === 'entrar' && !codeOk ? 'El código tiene 8 letras y números (ej: K7QM-2XRD)' : null,
  }
  const valid = !Object.values(errors).some(Boolean)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (!valid || busy) return
    setBusy(true)
    setError(null)
    setNotFound(false)
    try {
      await api.backend.ensureSession()
      if (mode === 'entrar') {
        const r = await api.backend.recoverStore({ nombre: nombre.trim(), localidad, codigo })
        if (!r.ok) {
          if (r.reason === 'rate_limited') setError('Hiciste muchos intentos. Por seguridad, espera 10 minutos e inténtalo de nuevo.')
          else if (r.reason === 'locked') setError('Por seguridad, la recuperación de esta tienda está pausada 1 hora por demasiados intentos fallidos.')
          else setNotFound(true)
          return
        }
        markCodeSaved(r.store.id)
        setStore(r.store)
        nav('/hoy', { replace: true })
      } else {
        setCreated(await api.createStore(nombre.trim(), localidad, direccion.trim()))
      }
    } catch (err) {
      setError(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  const finish = () => {
    if (!created) return
    const { recovery_code: _code, ...store } = created
    void _code
    markCodeSaved(store.id)
    setStore(store)
    nav('/hoy', { replace: true })
  }

  // Si ya hay tienda (y no estamos mostrando el código recién creado), ir a Hoy.
  if (store && !created && !busy) return <Navigate to="/hoy" replace />

  const c = COPY[mode]
  return (
    <main className="safe-top safe-bottom mx-auto flex min-h-dvh w-full max-w-[480px] flex-col px-4">
      <header className="flex items-center justify-between pt-3">
        {created ? <span className="w-12" /> : (
          <button onClick={() => nav('/')} className="grid h-12 w-12 place-items-center rounded-full bg-card-2" aria-label="Volver">
            <Icon name="back" size={22} />
          </button>
        )}
        <Logo size={26} />
        <span className="w-12" />
      </header>

      {created ? (
        <div className="flex flex-1 flex-col pb-6">
          <div className="animate-rise mt-8 mb-6">
            <h1 className="text-[34px] leading-[1.05] font-extrabold tracking-[-0.03em]">¡Tu tienda quedó registrada! 🎉</h1>
            <p className="mt-3 text-[17px] text-muted">Guarda este código. Es la llave para entrar a <b className="text-cream">{created.nombre}</b> si cambias de celular.</p>
          </div>
          <RecoveryCodePanel code={created.recovery_code} storeName={created.nombre} localidad={created.localidad} onDone={finish} doneLabel="Entrar a mi tienda" />
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-1 flex-col" noValidate>
          <div className="animate-rise mt-8 mb-7">
            <h1 className="text-[34px] leading-[1.05] font-extrabold tracking-[-0.03em]">{c.title}</h1>
            <p className="mt-3 text-[17px] text-muted">{c.sub}</p>
          </div>

          <div className="animate-rise flex flex-col gap-5" style={{ animationDelay: '60ms' }}>
            <Field label="¿Cómo se llama tu tienda?" htmlFor="nombre" error={touched ? errors.nombre : null}>
              <TextInput id="nombre" placeholder="Ej: Tienda Doña Rosa" value={nombre} maxLength={80} autoComplete="organization"
                autoCapitalize="words" enterKeyHint="next" onChange={(e) => setNombre(e.target.value)} aria-invalid={touched && Boolean(errors.nombre)} />
            </Field>
            <Field label="Localidad" htmlFor="localidad" error={touched ? errors.localidad : null}>
              <div className="relative">
                <select id="localidad" className="field appearance-none pr-12" value={localidad} onChange={(e) => setLocalidad(e.target.value)} aria-invalid={touched && Boolean(errors.localidad)}>
                  <option value="" disabled>Elige una de las 20 localidades de Bogotá</option>
                  {LOCALIDADES.map((l) => <option key={l} value={l}>{l}</option>)}
                </select>
                <Icon name="chevron" size={20} className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 rotate-90 text-muted" />
              </div>
            </Field>
            {mode === 'registro' ? (
              <Field label="Dirección" htmlFor="direccion" error={touched ? errors.direccion : null}>
                <TextInput id="direccion" placeholder="Ej: Calle 38 Sur # 78-12" value={direccion} maxLength={120} autoComplete="street-address"
                  enterKeyHint="go" onChange={(e) => setDireccion(e.target.value)} aria-invalid={touched && Boolean(errors.direccion)} />
              </Field>
            ) : (
              <Field label="Código de recuperación" htmlFor="codigo" error={touched ? errors.codigo : null}
                hint="Lo recibiste al registrar tu tienda. También lo puede generar quien tenga la tienda abierta en otro celular (Más → Código de recuperación).">
                <TextInput id="codigo" placeholder="XXXX-XXXX" value={codigo} autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false}
                  enterKeyHint="go" className="tabular font-mono text-xl font-bold tracking-[0.15em] uppercase" maxLength={9}
                  onChange={(e) => setCodigo(formatCode(e.target.value))} aria-invalid={touched && Boolean(errors.codigo)} />
              </Field>
            )}
          </div>

          {notFound && (
            <div className="card animate-rise mt-5 border-red/40 p-4" role="alert">
              <p className="font-bold text-cream">No encontramos esa tienda con ese código.</p>
              <p className="mt-1 text-muted">Revisa el nombre, la localidad y el código, o toca <Link to="/registro" className="font-bold text-yellow underline underline-offset-4">Comenzar</Link> para registrar una tienda nueva.</p>
            </div>
          )}
          {error && <p className="animate-rise mt-5 rounded-2xl bg-red-soft p-4 font-semibold text-red" role="alert">{error}</p>}

          <div className="mt-auto pt-8 pb-6">
            <PrimaryButton type="submit" loading={busy} arrow>Entrar</PrimaryButton>
            {mode === 'registro' && <p className="mt-4 text-center text-sm text-faint">Pymex es 100 % gratis para tu tienda.</p>}
          </div>
        </form>
      )}
    </main>
  )
}
