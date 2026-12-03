// Genera una imagen PNG de un código EAN-13 real (para probar el lector sin IA).
import sharp from 'sharp'

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']
const R = L.map((p) => [...p].map((b) => (b === '0' ? '1' : '0')).join(''))
const G = R.map((p) => [...p].reverse().join(''))
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']

export function ean13(base12) {
  const d = [...base12].map(Number)
  const sum = d.reduce((a, n, i) => a + n * (i % 2 ? 3 : 1), 0)
  return base12 + ((10 - (sum % 10)) % 10)
}

export async function ean13Png(code, path) {
  const d = [...code].map(Number)
  const parity = PARITY[d[0]]
  let bits = '101'
  for (let i = 1; i <= 6; i++) bits += (parity[i - 1] === 'L' ? L : G)[d[i]]
  bits += '01010'
  for (let i = 7; i <= 12; i++) bits += R[d[i]]
  bits += '101'
  const m = 4 // ancho del módulo en px
  const quiet = 12 * m
  const w = bits.length * m + quiet * 2
  const h = 260
  const bars = [...bits].map((b, i) => (b === '1' ? `<rect x="${quiet + i * m}" y="30" width="${m}" height="190"/>` : '')).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#fff"/><g fill="#000">${bars}</g><text x="${w / 2}" y="250" font-size="26" text-anchor="middle" font-family="monospace">${code}</text></svg>`
  await sharp(Buffer.from(svg)).png().toFile(path)
  return path
}
