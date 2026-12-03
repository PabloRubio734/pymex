import { useNavigate } from 'react-router-dom'
import { Logo, PrimaryButton } from '@/components/ui'

export default function Welcome() {
  const nav = useNavigate()
  return (
    <main className="safe-top safe-bottom mx-auto flex min-h-dvh w-full max-w-[480px] flex-col justify-center bg-ink">
      <div className="flex flex-col pt-6">
        <div className="animate-fade flex justify-center">
          <Logo size={46} />
        </div>
        <h1 className="sr-only">Más control, más ventas, más para ti.</h1>
        <div className="animate-rise relative mt-5 px-[2.5%]" style={{ animationDelay: '80ms' }}>
          <img
            src="/img/tendero.webp"
            alt="Tendero sonriente detrás de la caja registradora de su tienda. Más control, más ventas, más para ti."
            width={676}
            height={538}
            className="block h-auto w-full select-none"
            draggable={false}
            fetchPriority="high"
          />
        </div>
      </div>
      <div className="animate-rise flex flex-col items-center gap-2 px-4 pt-9 pb-8" style={{ animationDelay: '180ms' }}>
        <PrimaryButton arrow onClick={() => nav('/registro')} className="text-[19px]">Comenzar</PrimaryButton>
        <button className="link-under mt-3 text-[17px]" onClick={() => nav('/entrar')}>Ya tengo una cuenta</button>
      </div>
    </main>
  )
}
