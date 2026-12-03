// Categorías, localidades y tamaños.
export type Category = 'bebidas' | 'mecato' | 'dulces' | 'lacteos' | 'panaderia' | 'abarrotes' | 'aseo' | 'otros'

export const CATEGORIES: Array<{ id: Category; label: string; emoji: string; tint: string }> = [
  { id: 'bebidas', label: 'Bebidas', emoji: '🥤', tint: '#7cc4ff' },
  { id: 'mecato', label: 'Mecato', emoji: '🍟', tint: '#ffb347' },
  { id: 'dulces', label: 'Dulces', emoji: '🍬', tint: '#ff8fc7' },
  { id: 'lacteos', label: 'Lácteos', emoji: '🥛', tint: '#e8e4da' },
  { id: 'panaderia', label: 'Panadería', emoji: '🥖', tint: '#e3a869' },
  { id: 'abarrotes', label: 'Abarrotes', emoji: '🍚', tint: '#c9d96a' },
  { id: 'aseo', label: 'Aseo', emoji: '🧼', tint: '#8fe3d0' },
  { id: 'otros', label: 'Otros', emoji: '📦', tint: '#b9b2a6' },
]

export const categoryOf = (id: string | null | undefined) => CATEGORIES.find((c) => c.id === id) ?? CATEGORIES[7]

/** Sugerencia de categoría a partir del nombre (el tendero puede cambiarla). */
export function guessCategory(nombre: string): Category {
  const n = nombre.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  const rules: Array<[Category, RegExp]> = [
    ['bebidas', /agua|gaseosa|jugo|cerveza|refresco|soda|malta|te |energiz|bebida|limonada|pony|gatorade/],
    ['lacteos', /leche|yogur|kumis|queso|mantequilla|arequipe|kefir|crema de leche/],
    ['panaderia', /pan|mogolla|croissant|almojabana|bunuelo|torta|ponque|arepa/],
    ['mecato', /papa|chito|choclito|galleta|mani|platanito|snack|tostacos|rosquit|doritos|patacon/],
    ['dulces', /chocolat|bombon|chicle|dulce|caramelo|gomita|colombina|chupeta|bocadillo|helado/],
    ['aseo', /jabon|detergente|papel|shampoo|crema dental|cepillo|cloro|limpia|desodorante|toalla|suavizante/],
    ['abarrotes', /arroz|aceite|azucar|sal|huevo|frijol|lenteja|pasta|harina|cafe|panela|atun|salsa|enlatad|maiz|avena/],
  ]
  for (const [c, re] of rules) if (re.test(n)) return c
  return 'otros'
}

export const LOCALIDADES = [
  'Usaquén', 'Chapinero', 'Santa Fe', 'San Cristóbal', 'Usme', 'Tunjuelito', 'Bosa', 'Kennedy',
  'Fontibón', 'Engativá', 'Suba', 'Barrios Unidos', 'Teusaquillo', 'Los Mártires', 'Antonio Nariño',
  'Puente Aranda', 'La Candelaria', 'Rafael Uribe Uribe', 'Ciudad Bolívar', 'Sumapaz',
] as const

export const TAMANOS = [
  { id: 'pequena', label: 'Pequeña', cobertura: 10, hint: 'Compro seguido, cada semana' },
  { id: 'mediana', label: 'Mediana', cobertura: 14, hint: 'Compro cada dos semanas' },
  { id: 'grande', label: 'Grande', cobertura: 21, hint: 'Compro cada tres semanas' },
] as const
