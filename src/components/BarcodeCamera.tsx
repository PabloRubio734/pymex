// Cámara en vivo que lee códigos de barras (sin IA). Si no hay permiso o el
// navegador no permite cámara en vivo, el padre ofrece tomar/subir una foto.
import { useEffect, useRef, useState } from 'react'
import { readBarcodes } from '@/lib/barcode'
import { Spinner } from './ui'

export function BarcodeCamera({ onCode, onError, paused }: { onCode: (code: string) => void; onError: (msg: string) => void; paused: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [ready, setReady] = useState(false)
  const lastRef = useRef<{ code: string; at: number }>({ code: '', at: 0 })
  const pausedRef = useRef(paused)
  pausedRef.current = paused
  const onCodeRef = useRef(onCode)
  onCodeRef.current = onCode

  useEffect(() => {
    let stream: MediaStream | null = null
    let alive = true
    let timer: ReturnType<typeof setTimeout>

    const loop = async () => {
      const v = videoRef.current
      if (!alive || !v) return
      if (!pausedRef.current && v.readyState >= 2) {
        const codes = await readBarcodes(v)
        const now = Date.now()
        const code = codes[0]
        // evita leer el mismo producto varias veces seguidas (1,5 s)
        if (code && (code !== lastRef.current.code || now - lastRef.current.at > 1500)) {
          lastRef.current = { code, at: now }
          if (navigator.vibrate) navigator.vibrate(30)
          onCodeRef.current(code)
        }
      }
      timer = setTimeout(loop, 220)
    }

    ;(async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        })
        if (!alive) return stream.getTracks().forEach((t) => t.stop())
        const v = videoRef.current!
        v.srcObject = stream
        await v.play()
        setReady(true)
        void loop()
      } catch (e) {
        const name = e instanceof DOMException ? e.name : ''
        onError(name === 'NotAllowedError'
          ? 'No diste permiso para usar la cámara. Puedes tomar una foto o buscar el producto.'
          : 'No pudimos abrir la cámara en vivo. Puedes tomar una foto o buscar el producto.')
      }
    })()

    return () => {
      alive = false
      clearTimeout(timer)
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [onError])

  return (
    <div className="relative aspect-[4/3.3] w-full overflow-clip rounded-[28px] bg-black">
      <video ref={videoRef} playsInline muted className="h-full w-full object-cover" aria-label="Vista de la cámara" />
      {!ready && <div className="absolute inset-0 grid place-items-center"><Spinner size={34} /></div>}
      {/* marco guía */}
      <div className="pointer-events-none absolute inset-x-[12%] top-1/2 h-[38%] -translate-y-1/2 rounded-2xl border-[3px] border-yellow/90 shadow-[0_0_0_999px_rgb(0_0_0/0.35)]" aria-hidden>
        <div className="absolute inset-x-3 top-1/2 h-0.5 -translate-y-1/2 animate-pulse bg-red/80" />
      </div>
      <p className="absolute inset-x-0 bottom-3 text-center text-sm font-bold text-cream drop-shadow">Apunta al código de barras</p>
    </div>
  )
}
