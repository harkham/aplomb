import type { Picture, Size, Tint, Wall, Zone } from './types.ts'

/**
 * La maquette 3D d'une maison, en mètres. x va vers la droite quand on regarde la maison depuis la route, z vient vers la
 * route, y monte. Tout est droit : les bâtiments sont alignés sur ces axes.
 */

/** Un morceau de mur ou de toit bien à plat sur une photo : redressé, il sert de texture à sa vraie échelle. */
export interface Patch extends Wall {
  /** Id de la photo. */
  photo: string
  /** Clarté moyenne voulue, de 0 à 1 : les photos à l'ombre et au soleil doivent s'accorder. */
  light?: number
  /** Le morceau déjà redressé, gardé avec la maquette : elle ne change pas si la photo est supprimée. */
  picture?: Picture
}

/** Nord (le fond), sud (la route), est (à droite), ouest (à gauche). */
export type Side = 'n' | 's' | 'e' | 'o'
/** pleine : lames de bois ; coupee : porte d'étable, haut ouvert ; vitree : porte-fenêtre ; demi : porte vitrée en haut. */
export type Leaf = 'pleine' | 'coupee' | 'vitree' | 'demi' | 'fenetre' | 'carreaux' | 'volet' | 'niche'

export interface Opening extends Size {
  side: Side
  /** Du coin gauche du mur au bord gauche de l'ouverture, vu de dehors. */
  at: number
  /** Hauteur du bas. */
  y: number
  leaf: Leaf
  color: string
  /** Suit la couleur choisie pour les portes et volets. */
  painted?: boolean
  frame?: { w: number; color: string }
}

/** Le mur monte plus haut que la gouttière sur une partie de sa longueur. */
export interface Dormer {
  side: Side
  at: number
  w: number
  top: number
  /** Haut de son petit toit. */
  peak: number
  /** rampante : un seul pan, jusqu'au toit ; croupe et pignon : un petit toit à deux pans. */
  roof: 'rampante' | 'croupe' | 'pignon'
}

export interface Skylight extends Size {
  side: Side
  at: number
  /** Distance à la gouttière, en suivant la pente. */
  up: number
}

/** Un bâtiment à deux pans. */
export interface Volume {
  id: string
  /** La partie de la maison dont il suit les choix. */
  part: string
  x: [number, number]
  z: [number, number]
  /** Niveau du sol à son pied. Les hauteurs qui suivent partent de là. */
  base: number
  /** Direction du faîtage. */
  axis: 'x' | 'z'
  ridge: { at: number; h: number }
  /** Hauteurs sous gouttière : côté nord puis sud, ou ouest puis est. */
  eaves: [number, number]
  /** Le toit entre dans celui d'un autre bâtiment : longueur ajoutée au faîtage, au début et à la fin. */
  valley?: [number, number]
  /** Clés de `patches`. */
  wall: string
  roof: string
  sides?: Partial<Record<Side, string>>
  openings: Opening[]
  dormers?: Dormer[]
  skylights?: Skylight[]
}

export interface Floor {
  id: string
  name: string
  points: [number, number][]
  /** Id du catalogue. */
  skin: string
  tint?: string
  /** Rien à y changer : la route, les pavés. */
  fixed?: boolean
}

export interface Camera {
  name: string
  from: [number, number, number]
  to: [number, number, number]
}

/** Ce qui est posé quelque part : « m:<id> » pour un matériau du projet, « c:<id> » pour le catalogue. */
export interface Finish {
  from?: string
  tint?: Tint
}
export type Finishes = Record<string, Partial<Record<Zone, Finish>>>

export interface Maquette {
  parts: { id: string; name: string }[]
  volumes: Volume[]
  floors: Floor[]
  patches: Record<string, Patch>
  chimneys: { x: [number, number]; z: [number, number]; top: number; color: string }[]
  /** Murets et portails, le long d'une ligne. */
  fences: { points: [number, number][]; h: number; w: number; wall?: string; color?: string }[]
  /** Pavés le long d'une courbe. */
  strips: { points: [number, number][]; w: number }[]
  ivy: { volume: string; side: Side; x: [number, number]; y: [number, number]; n: number }[]
  bushes: { x: number; z: number; r: number; h: number; color: string }[]
  /** Pente du terrain vers la route, en mètres par mètre. */
  slope: number
  cameras: Camera[]
  /** D'où viennent les mesures, et ce qui est inventé : affiché sous la maquette. */
  note?: string
  looks: Finishes
  /** Deux vues de la maquette où chaque bâtiment porte une lettre, dans l'ordre de `parts` : de quoi le reconnaître sur une photo. */
  guides?: string[]
}

/** La lettre d'un bâtiment sur ces vues. */
export const letterOf = (m: Pick<Maquette, 'parts'>, id: string) => String.fromCharCode(65 + m.parts.findIndex((x) => x.id === id))
/** Dans `Copy.from`, à la place d'une photo : les changements viennent de la maquette. */
export const MODEL = 'maquette'

/** Hauteur du terrain. */
export const groundAt = (m: Pick<Maquette, 'slope'>, z: number) => -m.slope * Math.min(24, Math.max(0, z))

export const lengthOf = (v: Volume, s: Side) => (s === 'n' || s === 's' ? v.x[1] - v.x[0] : v.z[1] - v.z[0])
/** Hauteur sous gouttière d'un côté, ou null si c'est un pignon. */
export const eaveOf = (v: Volume, s: Side) => (v.axis === 'x' ? { n: v.eaves[0], s: v.eaves[1], e: null, o: null } : { o: v.eaves[0], e: v.eaves[1], n: null, s: null })[s]

/** Le contour d'un mur vu de dehors, lucarnes comprises, depuis le coin bas gauche. Le pied s'enfonce dans le terrain. */
export function outline(v: Volume, s: Side, foot = -1.2): [number, number][] {
  const w = lengthOf(v, s)
  const eave = eaveOf(v, s)
  if (eave === null) {
    // Le mur de gauche vu de dehors : celui de l'ouest pour qui regarde du sud, de l'est pour qui regarde du nord.
    const flip = s === 'n' || s === 'e'
    const [a, b] = flip ? [v.eaves[1], v.eaves[0]] : v.eaves
    const start = v.axis === 'x' ? v.z[0] : v.x[0]
    const top = v.ridge.at - start
    return [[0, foot], [w, foot], [w, b], [flip ? w - top : top, v.ridge.h], [0, a]]
  }
  const bumps = (v.dormers ?? []).filter((d) => d.side === s).sort((a, b) => b.at - a.at)
  return [[0, foot], [w, foot], [w, eave], ...bumps.flatMap((d): [number, number][] => [[d.at + d.w, eave], [d.at + d.w, d.top], [d.at, d.top], [d.at, eave]]), [0, eave]]
}

/** Largeur réelle couverte par l'échantillon du catalogue, en mètres. */
export const SAMPLE_WIDTH: Record<string, number> = {
  'pierres-vues': 1.1, 'chaux-talochee': 1.6, 'gratte-blanc': 0.7, 'gratte-gris': 0.7, rejointoiement: 1.05, 'bardage-meleze': 0.7, 'bardage-noir': 0.4, brique: 0.56,
  ardoise: 0.8, 'ardoise-fibre': 0.85, 'tuile-plate': 0.82, 'tuile-mecanique': 0.75, 'tuile-canal': 1, chaume: 0.9, zinc: 1.9, 'bac-acier': 1.1,
  'bleu-breton': 0.6, 'bleu-gris': 0.6, 'vert-sauge': 0.6, 'vert-fonce': 0.6, 'rouge-basque': 0.6, 'gris-anthracite': 0.6, blanc: 0.6, chene: 0.6,
  'paves-granit': 0.65, schiste: 1.6, gravier: 0.6, 'beton-desactive': 0.6, enrobe: 0.7, 'terrasse-bois': 0.7, calcaire: 1.1, stabilise: 0.7,
}

/** Matières sans rangs ni lames : on peut les mélanger pour que l'échantillon ne se répète pas à l'œil. */
export const LOOSE = new Set(['pierres-vues', 'chaux-talochee', 'gratte-blanc', 'gratte-gris', 'rejointoiement', 'chaume', 'schiste', 'gravier', 'beton-desactive', 'enrobe', 'stabilise'])

const isNumber = (x: unknown) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < 1000
const LISTS = ['parts', 'volumes', 'floors', 'chimneys', 'fences', 'strips', 'ivy', 'bushes', 'cameras'] as const
/** Contrôle rapide d'une maquette reçue : une valeur absente ferait planter l'affichage. */
export function isMaquette(x: unknown): x is Maquette {
  const m = x as Maquette
  if (!m || typeof m !== 'object' || !LISTS.every((k) => Array.isArray(m[k])) || !isNumber(m.slope) || !m.patches || !m.cameras.length) return false
  const parts = new Set(m.parts.map((p) => p.id))
  return m.volumes.every((v) => parts.has(v.part) && [...v.x, ...v.z, v.base, v.ridge?.at, v.ridge?.h, ...v.eaves].every(isNumber)
      && !!m.patches[v.wall] && !!m.patches[v.roof] && v.openings.every((o) => [o.at, o.y, o.w, o.h].every(isNumber)))
    && m.floors.every((f) => f.points.length > 2 && f.points.flat().every(isNumber))
}
