// Genera los íconos PNG de la PWA a partir de los SVG del logo.
import sharp from 'sharp'
const out = 'public/icons/'
await sharp(out + 'logo.svg').resize(192, 192).png().toFile(out + 'icon-192.png')
await sharp(out + 'logo.svg').resize(512, 512).png().toFile(out + 'icon-512.png')
await sharp(out + 'maskable.svg').resize(512, 512).png().toFile(out + 'icon-maskable-512.png')
await sharp(out + 'maskable.svg').resize(180, 180).png().toFile(out + 'apple-touch-icon.png')
console.log('íconos listos')
