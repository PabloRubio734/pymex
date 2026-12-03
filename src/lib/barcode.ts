// Lectura de códigos de barras SIN IA ni servidor.
// - Chrome/Android: BarcodeDetector nativo.
// - iPhone/Safari y otros: ZXing (WebAssembly) alojado en la propia app (funciona sin internet).
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'

export const BARCODE_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'] as const

interface Detector {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue: string }>>
}

let detectorPromise: Promise<Detector> | null = null

async function nativeDetector(): Promise<Detector | null> {
  const BD = (globalThis as unknown as {
    BarcodeDetector?: { new (o?: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> }
  }).BarcodeDetector
  if (!BD?.getSupportedFormats) return null
  try {
    const supported = await BD.getSupportedFormats()
    const formats = BARCODE_FORMATS.filter((f) => supported.includes(f))
    return formats.includes('ean_13') ? new BD({ formats: [...formats] }) : null
  } catch {
    return null
  }
}

export function getBarcodeDetector(): Promise<Detector> {
  if (!detectorPromise) {
    detectorPromise = (async () => {
      const native = await nativeDetector()
      if (native) return native
      const { BarcodeDetector, prepareZXingModule } = await import('barcode-detector/ponyfill')
      await prepareZXingModule({
        overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) },
        fireImmediately: true,
      })
      return new BarcodeDetector({ formats: [...BARCODE_FORMATS] }) as unknown as Detector
    })()
    detectorPromise.catch(() => (detectorPromise = null))
  }
  return detectorPromise
}

/** Lee los códigos de una imagen o cuadro de video. Nunca lanza: devuelve [] si no puede. */
export async function readBarcodes(source: ImageBitmapSource): Promise<string[]> {
  try {
    const d = await getBarcodeDetector()
    const found = await d.detect(source)
    return [...new Set(found.map((f) => f.rawValue.trim()).filter(Boolean))]
  } catch {
    return []
  }
}

export const cameraSupported = () => typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia) && window.isSecureContext
