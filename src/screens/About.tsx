import { useSession } from '@/app/session'
import { PageHeader } from '@/components/PageHeader'
import { Logo } from '@/components/ui'

// Número de soporte (opcional). Sin él, no se muestra el enlace.
const SUPPORT = (import.meta.env.VITE_PYMEX_SUPPORT_WHATSAPP as string | undefined)?.replace(/\D/g, '')

const FACTS = [
  { value: '540.233', text: 'micronegocios de tiendas y panaderías en Colombia', source: 'DANE, 2024' },
  { value: '68,8 %', text: 'de los micronegocios usa el celular para su negocio', source: 'DANE' },
  { value: '63 %', text: 'de tenderos de Bogotá nunca había usado una app para hacer pedidos', source: 'LOGYCA, muestra de 51 tenderos' },
]

export default function About() {
  const { api } = useSession()
  return (
    <div className="flex flex-col gap-5">
      <PageHeader back title="Acerca de Pymex" />
      <section className="card flex flex-col items-start gap-3 p-5">
        <Logo size={34} />
        <p className="text-xl font-extrabold tracking-tight">La tecnología detrás de las tiendas de barrio.</p>
        <p className="text-muted">Pymex te ayuda a llevar ventas, inventario y pedidos desde el celular. Es <b className="text-yellow">100 % gratis</b> para el tendero: sin planes, sin tarjetas y sin cobros.</p>
      </section>

      <ul className="flex flex-col gap-3">
        {FACTS.map((f) => (
          <li key={f.value} className="card p-5">
            <p className="tabular text-4xl font-extrabold tracking-tight text-yellow">{f.value}</p>
            <p className="mt-1 text-[16px]">{f.text}</p>
            <p className="mt-2 text-xs text-faint">Fuente: {f.source}</p>
          </li>
        ))}
      </ul>

      <section className="card p-5 text-[15px] text-muted">
        <p className="font-bold text-cream">¿Cambiaste de celular?</p>
        <p className="mt-1">Toca «Ya tengo una cuenta» y escribe el nombre de tu tienda, la localidad y tu <b className="text-cream">código de recuperación</b> (te lo dimos al registrarte). Si lo perdiste, genera uno nuevo desde un celular donde la tienda siga abierta: Más → Código de recuperación.</p>
        <p className="mt-3 font-bold text-cream">Tus datos son tuyos</p>
        <p className="mt-1">Cada tienda solo ve su propia información. Nunca te pediremos la contraseña de tu caja. Si algún día compartimos estadísticas con marcas, serán agrupadas y anónimas.</p>
        {SUPPORT && (
          <>
            <p className="mt-3 font-bold text-cream">¿Viste un aviso de «celular nuevo» que no reconoces?</p>
            <a className="mt-2 inline-flex min-h-11 items-center font-bold text-yellow underline underline-offset-4" href={`https://wa.me/${SUPPORT}?text=${encodeURIComponent('Hola, vi un aviso de celular nuevo en mi tienda de Pymex.')}`} target="_blank" rel="noreferrer">Escríbenos por WhatsApp</a>
          </>
        )}
      </section>

      <p className="text-center text-xs text-faint">
        {api.backend.mode === 'local' ? 'Modo local · datos guardados solo en este celular' : 'Conectado al servidor de Pymex'} · v{__APP_VERSION__}
      </p>
    </div>
  )
}
