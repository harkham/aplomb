import { areaOf, isPainted, roundArea, surfaceOf, type Layer, type Material, type Part, type Picture, type Placement, type Project, type Surface } from './types.ts'

/** Un prix, ou une fourchette : `low` et `high` sont égaux quand le prix est connu. */
export interface Price {
  low: number
  high: number
}

/**
 * Prix courants, pose comprise, relevés fin 2026 sur des guides de travaux français (sources dans docs/guide.md).
 * Par m², ou à l'unité pour un élément. La première ligne qui convient l'emporte ; null : trop variable pour l'écrire.
 */
const USUAL: Record<Surface, [RegExp, [low: number, high: number] | null][]> = {
  mur: [
    [/bardage/i, [75, 250]],
    [/brique|parement/i, null],
    [/pierres?[ -]vues?|joint/i, [50, 120]],
    [/chaux/i, [40, 100]],
    [/enduit|cr[ée]pi|gratt[ée]|taloch[ée]/i, [35, 80]],
  ],
  toit: [
    [/fibres?[ -]ciment/i, null],
    // Avant l'ardoise et la tuile, que ces plaques imitent souvent : « bac acier imitation tuile ».
    [/bac acier|t[ôo]les?(?!\p{L})|(plaque|panneau|tuile)[sx]? (en |d')?(m[ée]tal|acier)/iu, [30, 130]],
    [/ardoise/i, [110, 220]],
    [/tuile/i, [75, 150]],
    [/zinc/i, [120, 200]],
  ],
  menuiserie: [[/peinture/i, [17, 40]]],
  sol: [],
  interieur: [
    [/papier[ -]peint|tapisserie|toile de jouy/i, [15, 55]],
    [/lambris|boiserie/i, [25, 50]],
    [/carrelage|carreaux|fa[ïi]ence|zellige/i, [40, 150]],
    // Avant la chaux : il existe des peintures à la chaux, au prix d'une peinture.
    [/peinture/i, [20, 50]],
    [/chaux/i, [40, 80]],
  ],
  plancher: [
    [/stratifi[ée]|vinyle|lino/i, [30, 90]],
    [/parquet|plancher/i, [40, 175]],
    [/b[ée]ton cir[ée]/i, [135, 270]],
    [/moquette/i, [20, 55]],
    [/carrelage|carreaux|tomettes?|gr[èe]s/i, [60, 150]],
  ],
  // Se chiffre à la porte et au mètre de plinthe, pas au m².
  boiserie: [],
  element: [
    [/garage/i, [900, 4500]],
    [/fen[êe]tre de toit|velux/i, [600, 2500]],
    [/porte|baie/i, null],
    [/fen[êe]tre/i, [1200, 2400]],
  ],
}

/** Le prix courant d'un matériau, d'après son nom. */
export function usualPrice({ surface, name }: Pick<Material, 'surface' | 'name'>): Price | null {
  const [low, high] = USUAL[surface].find(([word]) => word.test(name))?.[1] ?? []
  return low && high ? { low, high } : null
}
/** Le prix indiqué par l'utilisateur passe toujours avant. */
export const priceOf = (m: Material): Price | null => (m.price ? { low: m.price, high: m.price } : usualPrice(m))

/** Deux chiffres significatifs suffisent à un ordre de grandeur. */
const round = (n: number) => {
  const step = 10 ** Math.max(1, Math.floor(Math.log10(n)) - 1)
  return Math.round(n / step) * step
}

/** La surface qui compte pour cette partie. Une peinture ne couvre ni les vitres, ni les cadres d'une autre couleur. */
export function amountOf(layer: Layer | undefined, base: Picture, { zone, name, tint, pans }: Pick<Part, 'zone' | 'name' | 'tint' | 'pans'>): number | null {
  // Une couleur choisie sur la photo : on ne sait pas ce qu'elle couvre.
  if (tint?.from) return null
  const m2 = areaOf(layer, base, zone, pans)
  return m2 && zone === 'menuiserie' && /^peinture/i.test(name) ? m2 * (layer?.auto?.paint ?? 1) : m2
}

export function costOf(m2: number | null, part: Pick<Part, 'zone' | 'name' | 'material'>): Price | null {
  const price = part.material ? priceOf(part.material) : isPainted(part.zone) ? usualPrice({ surface: surfaceOf(part.zone), name: part.name }) : null
  return m2 && price ? { low: round(roundArea(m2) * price.low), high: round(roundArea(m2) * price.high) } : null
}

/** Le prix d'un élément ajouté sur la photo. */
export function elementCost(p: Project, e: Placement): Price | null {
  const m = p.materials.find((x) => x.id === e.materialId)
  return m ? priceOf(m) : null
}

/** Additionne ce qu'on sait chiffrer, et garde les noms du reste. */
export function totalOf(list: { name: string; cost: Price | null }[]): (Price & { missing: string[] }) | null {
  const known = list.flatMap((x) => x.cost ?? [])
  const missing = [...new Set(list.map((x) => x.name))].filter((name) => list.every((x) => x.name !== name || !x.cost))
  return known.length ? { low: round(known.reduce((s, x) => s + x.low, 0)), high: round(known.reduce((s, x) => s + x.high, 0)), missing } : null
}

const number = (n: number) => n.toLocaleString('fr-FR')
export const euros = (n: number) => `${number(n)}\u00a0€`
export const costText = ({ low, high }: Price) => (low === high ? `environ ${euros(low)}` : `entre ${number(low)} et ${euros(high)}`)
/** Le prix d'un m², ou d'un élément posé. */
export const rateText = ({ low, high }: Price, unit = '') => (low === high ? `${euros(low)}${unit}` : `${number(low)} à ${euros(high)}${unit}`)
export const missingText = (names: string[]) => (names.length ? `Sans compter : ${names.join(', ')}. Prix à demander.` : '')
