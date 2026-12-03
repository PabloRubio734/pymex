// Muestra el código de recuperación (una sola vez) y ayuda a guardarlo.
import { useState } from 'react'
import { useToast } from '@/app/toast'
import { Icon } from './ui/Icon'
import { PrimaryButton, SoftButton } from './ui'

const KEY = (storeId: string) => `pymex.codeSaved.${storeId}`

export function markCodeSaved(storeId: string) {
  try {
    localStorage.setItem(KEY(storeId), '1')
  } catch {
    /* ignore */
  }
}
export function isCodeSaved(storeId: string) {
  try {
    return localStorage.getItem(KEY(storeId)) === '1'
  } catch {
    return true
  }
}

export function RecoveryCodePanel({ code, storeName, localidad, onDone, doneLabel }: {
  code: string; storeName: string; localidad: string; onDone: () => void; doneLabel: string
}) {
  const toast = useToast()
  const [saved, setSaved] = useState(false)
  const message = `Mi código de recuperación de Pymex para «${storeName}» (${localidad}) es: ${code}\nLo necesito para entrar a mi tienda desde otro celular.`

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      toast('Código copiado')
    } catch {
      toast('No se pudo copiar. Escríbelo en un papel.', 'error')
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="card relative overflow-clip p-6 text-center">
        <div className="pointer-events-none absolute -top-16 left-1/2 h-40 w-40 -translate-x-1/2 rounded-full bg-yellow/15 blur-2xl" aria-hidden />
        <p className="text-sm font-bold tracking-wide text-muted uppercase">Tu código de recuperación</p>
        <p className="tabular mt-2 font-mono text-[40px] font-extrabold tracking-[0.12em] text-yellow" aria-label={`Código ${code.split('').join(' ')}`}>{code}</p>
        <p className="mt-2 text-sm text-muted">Con el nombre de tu tienda, la localidad y este código entras desde cualquier celular.</p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <SoftButton onClick={copy}><Icon name="file" size={19} /> Copiar</SoftButton>
        <a className="btn-soft" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">
          <Icon name="whatsapp" size={19} /> Enviármelo
        </a>
      </div>
      <ul className="flex flex-col gap-2 text-[15px] text-muted">
        <li>📝 Anótalo en un papel o envíatelo por WhatsApp.</li>
        <li>🔒 No lo compartas: quien lo tenga puede entrar a tu tienda.</li>
        <li>🔁 Si lo pierdes, genera uno nuevo en <b className="text-cream">Más → Código de recuperación</b>.</li>
      </ul>
      <label className="card flex min-h-[60px] cursor-pointer items-center gap-4 p-4">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="h-6 w-6 accent-[#FFC22E]" />
        <span className="font-bold">Ya guardé mi código</span>
      </label>
      <PrimaryButton arrow disabled={!saved} onClick={onDone}>{doneLabel}</PrimaryButton>
    </div>
  )
}
