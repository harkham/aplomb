import type { Box, Point } from './plan.ts'
import { cutFrom, dentsOf, isNewWall, type Dent } from './levels.ts'
import { codeFrom, shadeOf, ZONES, zoneCode, type Pan } from './types.ts'

/**
 * Le calque d'une photo, découpé en pans : un mur par bâtiment, un versant de toit, une porte... Un pan se choisit et
 * se change d'un seul geste. Il reste connu même quand on le laisse tel quel, pour pouvoir le reprendre.
 */
export interface Pans {
  width: number
  height: number
  /** Pour chaque pixel, le numéro de son pan. 0 : rien à changer ici. */
  ids: Uint8Array
  /** Pour chaque numéro : le code de sa zone (mur, toit...). */
  zones: Uint8Array
  /** Pour chaque numéro : 1 si ce pan est laissé tel quel. */
  off: Uint8Array
}
type Size = Pick<Pans, 'width' | 'height'>

/**
 * Dans le fichier, le bleu porte la vraie zone du pan, au-dessus de cette valeur. Un ancien calque, en gris, ne monte jamais
 * jusqu'à `OLD_MARK`. Entre les deux, ses pans datent d'avant `level` : les bâtiments accolés n'y font souvent qu'un.
 */
const [OLD_MARK, MARK] = [200, 220]
/** Un numéro tient sur un octet. On garde de la place pour ce qui sera séparé à la main. */
const MOST = 200
/** Une tache plus petite que cette part de l'image rejoint le pan d'à côté : personne ne la touchera du doigt. */
const TINY = 0.0005

export const emptyPans = ({ width, height }: Size): Pans => ({ width, height, ids: new Uint8Array(width * height), zones: new Uint8Array(256), off: new Uint8Array(256) })
export const codeOf = (p: Pans, id: number) => (p.off[id] ? 0 : p.zones[id])
/** Une copie qu'on peut modifier sans toucher à l'original. `ids` ne se copie que si on va dessiner : il pèse plusieurs mégaoctets. */
export const copyPans = (p: Pans, drawing = true): Pans => ({ ...p, ids: drawing ? p.ids.slice() : p.ids, zones: p.zones.slice(), off: p.off.slice() })

/**
 * Ajoute une étape à l'historique. Seuls les dessins différents comptent dans la limite, car eux seuls pèsent : poser les
 * points d'un long contour ne fait pas oublier ce qui a été peint avant.
 */
export function remember<T extends { pans: Pans }>(steps: T[], step: T, most: number): T[] {
  const kept = [...steps, step]
  while (new Set(kept.map((s) => s.pans)).size > most) kept.shift()
  return kept
}

/** Un numéro libre, ou 0 s'il n'en reste pas. */
export function freeId(p: Pans): number {
  const used = new Uint8Array(256)
  for (const id of p.ids) used[id] = 1
  for (let id = 1; id < 256; id++) if (!used[id]) return id
  return 0
}

/** Le calque en pixels rouge, vert, bleu : la zone à changer, le numéro du pan, et ce que c'est vraiment. */
export function toPixels(p: Pans): Uint8Array {
  const out = new Uint8Array(p.ids.length * 3)
  for (let i = 0; i < p.ids.length; i++) {
    const id = p.ids[i]
    out[i * 3] = id ? shadeOf(codeOf(p, id)) : 0
    out[i * 3 + 1] = id
    out[i * 3 + 2] = MARK + (id ? p.zones[id] : 0)
  }
  return out
}

/**
 * Relit un calque. Celui d'une ancienne version ne connaît que les zones : ses pans se retrouvent d'après les taches. Ce qui a
 * été enregistré depuis n'est plus redécoupé : c'est ce que l'utilisateur a vu, et peut-être corrigé.
 */
export function fromPixels(data: ArrayLike<number>, channels: number, size: Size): Pans {
  const n = size.width * size.height
  if (channels < 3 || !n || data[2] < OLD_MARK) {
    const codes = new Uint8Array(n)
    for (let i = 0; i < n; i++) codes[i] = codeFrom(data[i * channels])
    return level(pansOfCodes(codes, size))
  }
  const mark = data[2] < MARK ? OLD_MARK : MARK
  const p = emptyPans(size)
  for (let i = 0; i < n; i++) {
    const id = data[i * channels + 1]
    if (!id) continue
    p.ids[i] = id
    p.zones[id] = data[i * channels + 2] - mark
    p.off[id] = data[i * channels] ? 0 : 1
  }
  return mark === MARK ? p : level(p)
}

/** Vrai si le fichier numérote ses pans pour de bon. Sinon, ils se retrouvent à la lecture, et seulement à la taille de la photo. */
export const isNumbered = (data: ArrayLike<number>, channels: number) => channels >= 3 && data[2] >= MARK

/** Ce qu'on retient de chaque pan sans rouvrir l'image. */
export function listPans({ ids, zones, off, width, height }: Pans): Pan[] {
  const count = new Uint32Array(256)
  const [top, foot] = [new Int32Array(256).fill(height), new Int32Array(256)]
  for (let i = 0; i < ids.length; i++) {
    const [id, y] = [ids[i], Math.floor(i / width)]
    count[id]++
    if (y < top[id]) top[id] = y
    foot[id] = y
  }
  // Le milieu de sa plus longue ligne, à mi-hauteur : le centre d'un mur en L tomberait à côté. Un pan en deux morceaux peut
  // n'avoir rien à mi-hauteur : la plus longue de toutes les lignes le remplace alors.
  const best = Array.from({ length: 256 }, () => ({ run: 0, x: 0, y: 0, middle: false }))
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width;) {
      const id = ids[y * width + x]
      const from = x
      while (x < width && ids[y * width + x] === id) x++
      if (!id) continue
      const middle = Math.abs(2 * y - top[id] - foot[id]) <= (foot[id] - top[id]) / 2
      const b = best[id]
      if (middle === b.middle ? x - from > b.run : middle) best[id] = { run: x - from, x: (from + x) / 2 / width, y: (y + 0.5) / height, middle }
    }
  }
  const round = (n: number) => Math.round(n * 1e4) / 1e4
  return best.flatMap(({ x, y }, id) => (id && count[id] ? [{ id, zone: ZONES[zones[id] - 1], share: count[id] / ids.length, x: round(x), y: round(y), ...(off[id] && { off: true }) }] : []))
}

/** Après une coupe, un dessin ou une nouvelle détection : de quel ancien pan vient chaque nouveau, s'il le recouvre assez. */
export function originsOf(next: Pans, old: Pans): Map<number, number> {
  const total = new Uint32Array(256)
  const hits = new Uint32Array(256 * 256)
  for (let i = 0; i < next.ids.length; i++) {
    const [id, from] = [next.ids[i], old.ids[i]]
    total[id]++
    if (id && from && old.zones[from] === next.zones[id]) hits[id * 256 + from]++
  }
  return new Map(Array.from({ length: 255 }, (_, k) => k + 1).flatMap((id): [number, number][] => {
    const mine = hits.subarray(id * 256, id * 256 + 256)
    const most = Math.max(...mine)
    return most && most > 0.25 * total[id] ? [[id, mine.indexOf(most)]] : []
  }))
}

/**
 * Ajoute à un calque les zones que `more` a trouvées là où il ne dit rien. Rien de ce qui existe ne change de numéro. Les deux
 * dessins ne tombent pas au pixel près au même endroit : là où `more` voit encore un mur, celui d'à côté s'avance un peu. Sinon,
 * un filet de l'ancienne couleur resterait entre le mur et le plafond.
 */
export function complete(p: Pans, more: Pans, zones: number[]): Pans {
  const next = copyPans(p)
  const used = new Uint8Array(256)
  for (const id of p.ids) used[id] = 1
  const taken = new Map<number, number>()
  for (let i = 0; i < p.ids.length; i++) {
    const from = more.ids[i]
    if (p.ids[i] || !from || !zones.includes(more.zones[from])) continue
    let id = taken.get(from)
    if (id === undefined) {
      id = used.indexOf(0, 1)
      if (id < 0) continue
      used[id] = 1
      taken.set(from, id)
      next.zones[id] = more.zones[from]
      next.off[id] = more.off[from]
    }
    next.ids[i] = id
  }
  const { width: w, ids } = next
  let edge = Array.from(p.ids.keys()).filter((i) => p.ids[i])
  for (let step = 0; step < w / 90 && edge.length; step++) {
    const further: number[] = []
    for (const i of edge) {
      const x = i % w
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= ids.length || ids[j] || more.zones[more.ids[j]] !== p.zones[ids[i]]) continue
        ids[j] = ids[i]
        further.push(j)
      }
    }
    edge = further
  }
  return next
}

interface Blob extends Box {
  key: number
  size: number
  /** Un pixel de la tache. */
  first: number
}

/** Les taches d'un seul tenant. `of` donne, pour chaque pixel, le rang de sa tache plus un. */
export function label(keys: Uint8Array, { width: w, height: h }: Size): { blobs: Blob[]; of: Int32Array } {
  const of = new Int32Array(keys.length)
  const blobs: Blob[] = []
  const stack = new Int32Array(keys.length)
  for (let start = 0; start < keys.length; start++) {
    if (!keys[start] || of[start]) continue
    const key = keys[start]
    const b: Blob = { key, size: 0, first: start, x0: w, y0: h, x1: 0, y1: 0 }
    const rank = blobs.push(b)
    let top = 0
    stack[top++] = start
    of[start] = rank
    while (top) {
      const i = stack[--top]
      const x = i % w
      const y = (i - x) / w
      b.size++
      if (x < b.x0) b.x0 = x
      if (x >= b.x1) b.x1 = x + 1
      if (y < b.y0) b.y0 = y
      if (y >= b.y1) b.y1 = y + 1
      if (x > 0 && !of[i - 1] && keys[i - 1] === key) { of[i - 1] = rank; stack[top++] = i - 1 }
      if (x < w - 1 && !of[i + 1] && keys[i + 1] === key) { of[i + 1] = rank; stack[top++] = i + 1 }
      if (y > 0 && !of[i - w] && keys[i - w] === key) { of[i - w] = rank; stack[top++] = i - w }
      if (y < h - 1 && !of[i + w] && keys[i + w] === key) { of[i + w] = rank; stack[top++] = i + w }
    }
  }
  return { blobs, of }
}

const gapOf = (a: Box, b: Box) => Math.hypot(Math.max(0, a.x0 - b.x1, b.x0 - a.x1), Math.max(0, a.y0 - b.y1, b.y0 - a.y1))

/** Pour chaque tache de `lost`, la plus proche de `kept`. Quelques milliers de points suffisent pour en juger. */
function nearest(lost: number[], kept: number[], blobs: Blob[], of: Int32Array, w: number, fits: (lost: Blob, kept: Blob) => boolean): Map<number, number> {
  const wanted = new Set(kept)
  const points: { x: number; y: number; k: number }[] = []
  const step = Math.max(1, Math.floor(of.length / 60_000))
  for (let i = 0; i < of.length; i += step) if (of[i] && wanted.has(of[i] - 1)) points.push({ x: i % w, y: Math.floor(i / w), k: of[i] - 1 })
  for (const k of kept) points.push({ x: blobs[k].first % w, y: Math.floor(blobs[k].first / w), k })
  const found = new Map<number, number>()
  for (const l of lost) {
    const [x, y] = [blobs[l].first % w, Math.floor(blobs[l].first / w)]
    let best = Infinity
    for (const p of points) {
      const d = (p.x - x) ** 2 + (p.y - y) ** 2
      if (d < best && fits(blobs[l], blobs[p.k])) {
        best = d
        found.set(l, p.k)
      }
    }
  }
  return found
}

/**
 * Regroupe les taches en pans. `keys` : ce qui distingue déjà les pixels (une couleur, une zone). `reach` : jusqu'à quelle
 * distance deux taches de même clé sont le même pan (une porte ou une plante coupe un mur sans en faire deux), 0 : jamais.
 */
export function group(keys: Uint8Array, size: Size, zoneOf: (key: number) => number, reach: (key: number) => number, off: (key: number) => boolean = () => false): Pans {
  const { blobs, of } = label(keys, size)
  const p = emptyPans(size)
  const min = keys.length * TINY
  const byKey = new Map<number, number>()
  blobs.forEach((b, k) => { if (b.size > (blobs[byKey.get(b.key)!]?.size ?? 0)) byKey.set(b.key, k) })
  const kept = blobs.map((_, k) => k).filter((k) => blobs[k].size >= min || byKey.get(blobs[k].key) === k).sort((a, b) => blobs[b].size - blobs[a].size).slice(0, MOST)
  const idOf = new Uint8Array(blobs.length)
  let next = 1
  for (const k of kept) {
    if (idOf[k]) continue
    const id = next++
    const b = blobs[k]
    p.zones[id] = zoneOf(b.key)
    p.off[id] = +off(b.key)
    // De proche en proche : la suite d'un mur peut continuer après plusieurs portes.
    const queue = [k]
    idOf[k] = id
    while (queue.length) {
      const from = blobs[queue.pop()!]
      for (const j of kept) {
        if (idOf[j] || blobs[j].key !== b.key || !reach(b.key) || gapOf(from, blobs[j]) > reach(b.key)) continue
        idOf[j] = id
        queue.push(j)
      }
    }
  }
  const lost = blobs.map((_, k) => k).filter((k) => !idOf[k])
  for (const [l, k] of nearest(lost, kept, blobs, of, size.width, (a, b) => a.key === b.key)) idOf[l] = idOf[k]
  for (let i = 0; i < of.length; i++) if (of[i]) p.ids[i] = idOf[of[i] - 1]
  return p
}

/** Les pans d'un calque qui ne connaît que ses zones : chaque tache est un pan. */
export const pansOfCodes = (codes: Uint8Array, size: Size): Pans => group(codes, size, (code) => code, () => 0)

/** Prolonge un trait jusqu'aux bords du pan qu'il traverse : on n'a pas à viser juste. Un petit trou ne l'arrête pas. */
function across({ ids, width, height }: Pans, id: number, a: Point, b: Point): [Point, Point] | null {
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  if (len < 1) return null
  const [ux, uy] = [(b.x - a.x) / len, (b.y - a.y) / len]
  const inPan = (t: number) => {
    const [x, y] = [Math.floor(a.x + ux * t), Math.floor(a.y + uy * t)]
    return x >= 0 && y >= 0 && x < width && y < height && ids[y * width + x] === id
  }
  let [from, to] = [Infinity, -Infinity]
  for (let t = 0; t <= len; t++) if (inPan(t)) { from = Math.min(from, t); to = Math.max(to, t) }
  if (to < from) return null
  const hole = Math.max(3, width / 120)
  for (let t = from; from - t < hole; t--) if (inPan(t)) from = t
  for (let t = to; t - to < hole; t++) if (inPan(t)) to = t
  const at = (t: number) => ({ x: a.x + ux * t, y: a.y + uy * t })
  return [at(from - 2), at(to + 2)]
}

/** Un trait d'aplomb qui passe par ce point, d'un bord à l'autre du pan : de quoi couper un mur en touchant son angle. */
export const upright = (p: Pans, id: number, at: Point): [Point, Point] | null => across(p, id, { x: at.x, y: at.y - 2 }, { x: at.x, y: at.y + 2 })

/** Le pan que ce trait traverse le plus, et la partie du trait à prendre en compte. 0 : aucun. */
export function crossed(p: Pans, a: Point, b: Point): { id: number; line: [Point, Point] | null } {
  const count = new Uint32Array(256)
  const steps = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y)))
  for (let k = 0; k <= steps; k++) {
    const [x, y] = [Math.floor(a.x + ((b.x - a.x) * k) / steps), Math.floor(a.y + ((b.y - a.y) * k) / steps)]
    if (x >= 0 && y >= 0 && x < p.width && y < p.height) count[p.ids[y * p.width + x]]++
  }
  count[0] = 0
  const id = count.indexOf(Math.max(...count))
  return id ? { id, line: across(p, id, a, b) } : { id: 0, line: null }
}

/** Range les pixels d'un pan en deux et numérote la plus petite partie. Rend son numéro, ou 0 si la coupe ne sépare rien. */
function detach(p: Pans, id: number, apart: (i: number) => boolean): number {
  const chosen: number[] = []
  let total = 0
  for (let i = 0; i < p.ids.length; i++) {
    if (p.ids[i] !== id) continue
    total++
    if (apart(i)) chosen.push(i)
  }
  const least = Math.max(20, p.ids.length * 0.00002)
  const next = freeId(p)
  if (!next || chosen.length < least || total - chosen.length < least) return 0
  p.zones[next] = p.zones[id]
  p.off[next] = p.off[id]
  if (chosen.length <= total / 2) for (const i of chosen) p.ids[i] = next
  else {
    const taken = new Uint8Array(p.ids.length)
    for (const i of chosen) taken[i] = 1
    for (let i = 0; i < p.ids.length; i++) if (p.ids[i] === id && !taken[i]) p.ids[i] = next
  }
  return next
}

/**
 * Coupe un pan en deux le long d'un trait. Le reste du pan suit le côté auquel il tient ; s'il fait le tour du trait, c'est le
 * trait prolongé qui tranche. Modifie `p`, et rend le numéro de la plus petite partie (0 : rien n'est séparé).
 */
export function split(p: Pans, id: number, from: Point, to: Point): number {
  const line = across(p, id, from, to)
  return line ? cutAlong(p, id, line) : 0
}

/** `whole` : ne rien faire si le trait ne sépare pas le pan d'un bord à l'autre. */
function cutAlong(p: Pans, id: number, [a, b]: [Point, Point], whole = false): number {
  const { ids, width: w, height: h } = p
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  const [ux, uy] = [(b.x - a.x) / len, (b.y - a.y) / len]
  /** Distance au trait prolongé : son signe dit de quel côté on est. */
  const away = (i: number) => ux * (Math.floor(i / w) + 0.5 - a.y) - uy * ((i % w) + 0.5 - a.x)
  const keys = new Uint8Array(ids.length)
  for (let i = 0; i < ids.length; i++) {
    if (ids[i] !== id) continue
    const t = ux * ((i % w) + 0.5 - a.x) + uy * (Math.floor(i / w) + 0.5 - a.y)
    keys[i] = Math.abs(away(i)) <= 1.2 && t > -1 && t < len + 1 ? 0 : 1
  }
  const { blobs, of } = label(keys, p)
  // Ce que chaque morceau touche du trait, d'un côté et de l'autre.
  const touch = blobs.map(() => [0, 0])
  for (let t = 0; t <= len; t++) {
    for (const [side, d] of [[0, 3], [1, -3]]) {
      const [x, y] = [Math.floor(a.x + ux * t - uy * d), Math.floor(a.y + uy * t + ux * d)]
      const k = x >= 0 && y >= 0 && x < w && y < h ? of[y * w + x] : 0
      if (k) touch[k - 1][side]++
    }
  }
  const beside = touch.flatMap(([m, n], k) => (m + n ? [k] : []))
  if (!beside.length) return 0
  const around = touch.map(([m, n]) => Math.min(m, n) > 5 && Math.min(m, n) > 0.15 * Math.max(m, n))
  if (whole && around.some(Boolean)) return 0
  const side = touch.map(([m, n]) => m > n)
  for (const [l, k] of nearest(blobs.map((_, k) => k).filter((k) => !beside.includes(k)), beside, blobs, of, w, () => true)) {
    side[l] = side[k]
    around[l] = around[k]
  }
  return detach(p, id, (i) => (of[i] && !around[of[i] - 1] ? side[of[i] - 1] : away(i) > 0))
}

/** Les pixels à l'intérieur d'un contour, ligne par ligne. */
export function insidePolygon({ width, height }: Size, points: Point[], each: (from: number, to: number) => void) {
  const ys = points.map((p) => p.y)
  for (let y = Math.max(0, Math.floor(Math.min(...ys))); y < Math.min(height, Math.max(...ys)); y++) {
    const cuts: number[] = []
    points.forEach((a, i) => {
      const b = points[(i + 1) % points.length]
      if (a.y <= y + 0.5 !== b.y <= y + 0.5) cuts.push(a.x + ((y + 0.5 - a.y) / (b.y - a.y)) * (b.x - a.x))
    })
    cuts.sort((p, q) => p - q)
    for (let i = 0; i + 1 < cuts.length; i += 2) {
      const from = Math.max(0, Math.round(cuts[i]))
      const to = Math.min(width, Math.round(cuts[i + 1]))
      if (to > from) each(y * width + from, y * width + to)
    }
  }
}

/** Détache ce qu'on a entouré à main levée du pan qui en remplit la plus grande part. Rend le numéro du morceau, ou 0. */
export function encircle(p: Pans, points: Point[]): number {
  const within = new Uint8Array(p.ids.length)
  insidePolygon(p, points, (from, to) => within.fill(1, from, to))
  const [count, total] = [new Uint32Array(256), new Uint32Array(256)]
  for (let i = 0; i < p.ids.length; i++) {
    total[p.ids[i]]++
    count[p.ids[i]] += within[i]
  }
  count[0] = 0
  const id = count.indexOf(Math.max(...count))
  if (!id) return 0
  // Déjà seul dans le contour : il n'y a rien à détacher, on le désigne.
  if (count[id] > 0.98 * total[id]) return id
  const next = detach(p, id, (i) => within[i] === 1)
  if (!next) return 0
  return count[id] <= total[id] / 2 ? next : id
}

/** La photo, dans laquelle on cherche l'arête d'un mur. */
export interface Photo extends Size {
  data: ArrayLike<number>
  channels: number
}

/**
 * Cale un trait approximatif sur l'arête la plus nette juste à côté. Un mur de pierre est plein de petits contrastes : on
 * compare donc ce qui se trouve de part et d'autre sur toute la longueur (teinte, et grain de la pierre), jamais un seul point.
 * `within` : ce qui fait partie du pan à couper. Sans cela, le trait se colle au cadre de la porte d'à côté.
 * `reach` : de combien le trait peut bouger, en pixels de la photo.
 */
export function snap({ data, channels, width, height }: Photo, [a, b]: [Point, Point], reach: number, within: (x: number, y: number) => boolean = () => true): [Point, Point] {
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  if (len < 12) return [a, b]
  const [ux, uy] = [(b.x - a.x) / len, (b.y - a.y) / len]
  const R = Math.max(3, Math.min(60, Math.round(reach)))
  /** Largeurs comparées de chaque côté : la petite place le trait, la grande évite de suivre un joint. */
  const bands = [Math.max(3, Math.round(R * 0.3)), Math.max(8, Math.round(R * 0.9))]
  const K = bands[1]
  const rows = Math.min(240, Math.round(len))
  const wide = 2 * (R + K) + 1
  /** Clarté, deux écarts de teinte, grain, et le nombre de pixels du pan. */
  const F = 5
  const sums = new Float32Array(rows * (wide + 1) * F)
  for (let t = 0; t < rows; t++) {
    const along = ((t + 0.5) / rows) * len
    let last = -1
    for (let s = 0; s < wide; s++) {
      const at = (t * (wide + 1) + s + 1) * F
      for (let f = 0; f < F; f++) sums[at + f] = sums[at - F + f]
      const d = s - R - K
      const x = Math.round(a.x + ux * along - uy * d)
      const y = Math.round(a.y + uy * along + ux * d)
      if (x < 0 || y < 0 || x >= width || y >= height || !within(x, y)) {
        last = -1
        continue
      }
      const i = (y * width + x) * channels
      const [r, g, bl] = [data[i], data[i + 1], data[i + 2]]
      const light = 0.3 * r + 0.59 * g + 0.11 * bl
      sums[at] += light
      sums[at + 1] += r - g
      sums[at + 2] += g - bl
      // Le grain : une pierre de taille est lisse, un moellon ne l'est pas.
      if (last >= 0) sums[at + 3] += 1.5 * Math.abs(light - last)
      sums[at + 4]++
      last = light
    }
  }
  const standing = Math.abs(ux) < 0.35
  const score = (s0: number, s1: number) => {
    let total = 0
    for (const k of bands) {
      let [d0, d1, d2, d3, n] = [0, 0, 0, 0, 0]
      for (let t = 0; t < rows; t++) {
        const mid = (t * (wide + 1) + Math.round(s0 + ((s1 - s0) * (t + 0.5)) / rows) + R + K) * F
        const [l0, l1, r0, r1] = [mid - k * F, mid, mid + F, mid + (k + 1) * F]
        const [nl, nr] = [sums[l1 + 4] - sums[l0 + 4], sums[r1 + 4] - sums[r0 + 4]]
        // Il faut du mur des deux côtés pour comparer deux murs.
        if (nl < k / 2 || nr < k / 2) continue
        n++
        d0 += (sums[r1] - sums[r0]) / nr - (sums[l1] - sums[l0]) / nl
        d1 += (sums[r1 + 1] - sums[r0 + 1]) / nr - (sums[l1 + 1] - sums[l0 + 1]) / nl
        d2 += (sums[r1 + 2] - sums[r0 + 2]) / nr - (sums[l1 + 2] - sums[l0 + 2]) / nl
        d3 += (sums[r1 + 3] - sums[r0 + 3]) / nr - (sums[l1 + 3] - sums[l0 + 3]) / nl
      }
      if (n) total += (Math.hypot(d0, d1, d2, d3) / n) * Math.min(1, (3 * n) / rows)
    }
    // À netteté égale, on reste près du trait dessiné, et un angle de bâtiment est d'aplomb.
    const lean = standing ? Math.abs(ux - (uy * (s1 - s0)) / len) : 0
    return total * (1 - (0.4 * (s0 * s0 + s1 * s1)) / (2 * R * R)) * Math.max(0.1, 1 - 2 * lean)
  }
  const start = score(0, 0)
  let best = { s0: 0, s1: 0, score: start }
  const step = Math.max(1, Math.round(R / 15))
  const search = (c0: number, c1: number, by: number, span: number) => {
    for (let s0 = Math.max(-R, c0 - span); s0 <= Math.min(R, c0 + span); s0 += by) {
      for (let s1 = Math.max(-R, c1 - span); s1 <= Math.min(R, c1 + span); s1 += by) {
        const found = score(s0, s1)
        if (found > best.score) best = { s0, s1, score: found }
      }
    }
  }
  search(0, 0, step, R)
  search(best.s0, best.s1, 1, step)
  // Rien de nettement mieux à côté : le trait dessiné fait foi.
  if (best.score < Math.max(4, start * 1.15)) return [a, b]
  return [{ x: a.x - uy * best.s0, y: a.y + ux * best.s0 }, { x: b.x - uy * best.s1, y: b.y + ux * best.s1 }]
}

/** Un morceau plus petit que cette part de l'image ne vaut pas d'être un pan à lui. */
const WORTH = 0.0012
/** Largeur où l'on cherche les changements de niveau : chercher en grand ne trouve rien de plus. */
const SKETCH = 700

/**
 * Sépare les toits, puis les murs, là où ils changent de niveau : chaque bâtiment se choisit alors à part, même quand la
 * détection les a confondus. Modifie `p`.
 */
export function level(p: Pans): Pans {
  const k = Math.max(1, p.width / SKETCH)
  const sketch = (): Pans => {
    const [width, height] = [Math.round(p.width / k), Math.round(p.height / k)]
    const ids = new Uint8Array(width * height)
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) ids[y * width + x] = p.ids[Math.min(p.height - 1, Math.floor((y + 0.5) * k)) * p.width + Math.min(p.width - 1, Math.floor((x + 0.5) * k))]
    return { ...p, width, height, ids }
  }
  let small = sketch()
  for (const zone of [zoneCode('toit'), zoneCode('mur')]) {
    const present = new Set(small.ids)
    for (const id of [...present].filter((id) => id && p.zones[id] === zone)) {
      for (const dent of dentsOf(small, id)) {
        // Le pan a pu être coupé juste avant : on reprend celui qui est sous cet angle.
        const under = small.ids[Math.min(small.height - 1, Math.floor(dent.at.y) + 2) * small.width + Math.floor(dent.at.x)]
        const pan = under && p.zones[under] === zone ? under : id
        const next = zone === zoneCode('toit') ? cutRoof(p, small, pan, dent, k) : cutWall(p, small, pan, dent, k)
        if (next) small = sketch()
      }
    }
  }
  return p
}

function cutRoof(p: Pans, small: Pans, id: number, dent: Dent, k: number): number {
  const line = cutFrom(small, id, dent)
  if (!line) return 0
  const [a, b] = line.map(({ x, y }) => ({ x: x * k, y: y * k }))
  // Un peu plus long que mesuré : le bord exact est à quelques pixels près.
  const more = (2.5 * k) / Math.hypot(b.x - a.x, b.y - a.y)
  const [dx, dy] = [(b.x - a.x) * more, (b.y - a.y) * more]
  return worth(p, id, cutAlong(p, id, [{ x: a.x - dx, y: a.y - dy }, { x: b.x + dx, y: b.y + dy }], true))
}

/** Un mur se coupe d'aplomb, et seulement si le toit change aussi : sinon ce n'est qu'une lucarne, ou une plante. */
function cutWall(p: Pans, small: Pans, id: number, dent: Dent, k: number): number {
  if (!isNewWall(small, id, dent)) return 0
  return worth(p, id, detach(p, id, (i) => (i % p.width) + 0.5 > dent.at.x * k))
}

/** Rend au pan d'origine un morceau trop petit. */
function worth(p: Pans, from: number, part: number): number {
  if (!part) return 0
  let size = 0
  for (const id of p.ids) if (id === part) size++
  if (size >= p.ids.length * WORTH) return part
  for (let i = 0; i < p.ids.length; i++) if (p.ids[i] === part) p.ids[i] = from
  return 0
}
