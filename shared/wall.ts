import { apply, box, invert, isClean, plane, project, scaled, type Box, type Matrix, type Point, type Quad } from './plan.ts'
import type { Pans } from './pans.ts'
import { rootOf, zoneCode, type Gauge, type Layer, type Picture, type Placement, type Scale, type View, type Wall } from './types.ts'

/** Un calque en mémoire, à la taille de sa photo ou en plus petit. */
export interface Codes {
  codes: Uint8Array
  width: number
  height: number
}

const [MUR, BAS, TOIT, PORTE, SOL] = (['mur', 'soubassement', 'toit', 'menuiserie', 'sol'] as const).map(zoneCode)
const isWall = (c: number) => c === MUR || c === BAS
/** Pas de lecture du mur, en mètres. */
const STEP = 0.1
/** Au-delà de cette distance sans mur (encadrement, plante), on considère qu'il s'arrête. */
const GAP = 0.9
/** Écart toléré avec la ligne de gouttière ou le pied du mur, en mètres. */
const SLACK = 0.18
/** Au-delà de cette pente par rapport à l'élément, une ligne n'appartient pas à son mur. */
const SLOPE = 0.07
/** Une porte et ses encadrements peuvent interrompre une ligne sur cette longueur, en mètres. */
const BREAK = 3

const mean = (a: number, b: number) => (a + b) / 2
const at = (m: Codes, p: Point) => {
  const [x, y] = [Math.floor(p.x), Math.floor(p.y)]
  return x >= 0 && y >= 0 && x < m.width && y < m.height ? m.codes[y * m.width + x] : -1
}


/** Le cadre de chaque tache d'une zone : une porte, une fenêtre... */
export function blobs({ codes, width, height }: Codes, code: number): (Box & { size: number })[] {
  // Pas de slice() : sur un Buffer de Node, il partagerait la mémoire du calque.
  const left = Uint8Array.from(codes)
  const found: (Box & { size: number })[] = []
  for (let start = 0; start < left.length; start++) {
    if (left[start] !== code) continue
    const b = { x0: width, y0: height, x1: 0, y1: 0, size: 0 }
    const stack = [start]
    left[start] = 0
    while (stack.length) {
      const i = stack.pop()!
      const [x, y] = [i % width, Math.floor(i / width)]
      b.size++
      b.x0 = Math.min(b.x0, x)
      b.x1 = Math.max(b.x1, x + 1)
      b.y0 = Math.min(b.y0, y)
      b.y1 = Math.max(b.y1, y + 1)
      for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (left[j] !== code) continue
        left[j] = 0
        stack.push(j)
      }
    }
    found.push(b)
  }
  return found
}

/** Hauteur courante d'une porte, en mètres : 2,04 m dans le neuf, à peine moins dans l'ancien. */
export const DOOR = 2.05

/** Le repérage déborde un peu sur les encadrements : on le ramène au bord de l'ouverture. Résultat de 0 à 1. */
export function opening(m: Codes, b: Box) {
  const over = m.width / 480
  return { x: (b.x0 + over) / m.width, y: (b.y0 + over) / m.height, width: (b.x1 - b.x0 - 2 * over) / m.width, height: (b.y1 - b.y0 - 2 * over) / m.height }
}

/**
 * Sans aucune mesure, une porte donne l'échelle : l'ouverture la plus haute. On préfère celle qui est vue bien
 * de face, si elle n'est pas nettement plus petite.
 */
export function findDoor(m: Codes): Gauge | null {
  const tall = (b: Box) => b.y1 - b.y0
  const all = blobs(m, PORTE).filter((b) => tall(b) > 1.35 * (b.x1 - b.x0) && tall(b) > 0.06 * m.height).sort((a, b) => tall(b) - tall(a))
  const front = all.find((b) => tall(b) < 3 * (b.x1 - b.x0) && b.size > 0.7 * tall(b) * (b.x1 - b.x0) && tall(b) > 0.75 * tall(all[0]))
  const door = front ?? all[0]
  return door ? { ...opening(m, door), w: null, h: DOOR } : null
}

/** Tout ce qui peut donner l'échelle d'une façade. */
export interface Known {
  elements: Placement[]
  gauge?: Gauge
  scale?: Scale
}
export const knownSizes = (view: View, base: Picture, layer?: Layer): Known => ({
  elements: base.elements ?? [], gauge: view.works[rootOf(base)]?.gauge, scale: layer?.scale,
})
/** Aucune vraie mesure : l'échelle vient d'une porte supposée de hauteur courante. */
export const isGuess = ({ elements, gauge, scale }: Known) => !elements.length && !gauge && !scale

/** L'élément est-il posé sur le toit ? On regarde ce qui l'entoure. */
export function onRoof(m: Codes, e: Placement): boolean {
  const p = plane(scaled(e.quad, m.width, m.height), e.w, e.h)
  let [roof, wall] = [0, 0]
  for (let k = 0; k <= 20; k++) {
    for (const d of [0.3, 0.5]) {
      for (const q of [{ x: -d, y: (k / 20) * e.h }, { x: e.w + d, y: (k / 20) * e.h }]) {
        const c = at(m, apply(p, q))
        roof += +(c === TOIT)
        wall += +isWall(c)
      }
    }
  }
  return roof > wall
}

/**
 * La ligne de la gouttière, ou du pied du mur, en mètres depuis l'élément. Elle passe par le plus de points
 * possible sans se laisser tirer par les plantes ; presque parallèle à l'élément, sinon c'est un pignon ou
 * le bâtiment d'à côté. `fits` écarte une ligne qui couperait l'élément.
 */
function mainLine(points: Point[], fits: (y: number) => boolean, w: number): { a: number; b: number; hits: Point[] } | null {
  let best: { a: number; b: number; score: number } | null = null
  const gap = Math.max(1, Math.floor(points.length / 50))
  // Ce qui est près de l'élément compte davantage.
  const weight = (p: Point) => 1 / (1 + (p.x / 6) ** 2)
  for (let i = 0; i < points.length; i += gap) {
    for (let j = i + 3 * gap; j < points.length; j += gap) {
      const a = (points[j].y - points[i].y) / (points[j].x - points[i].x)
      if (Math.abs(a) > SLOPE) continue
      const b = points[i].y - a * points[i].x
      if (!fits(b) || !fits(a * w + b)) continue
      const score = points.reduce((s, p) => s + (Math.abs(a * p.x + b - p.y) < SLACK ? weight(p) : 0), 0)
      if (score > (best?.score ?? 0)) best = { a, b, score }
    }
  }
  if (!best) return null
  const line = best
  const all = points.filter((p) => Math.abs(line.a * p.x + line.b - p.y) < SLACK)
  // Seulement la partie d'un seul tenant autour de l'élément.
  const near = all.reduce((n, p, i) => (Math.abs(p.x) < Math.abs(all[n].x) ? i : n), 0)
  let [from, to] = [near, near]
  while (from > 0 && all[from].x - all[from - 1].x < BREAK) from--
  while (to < all.length - 1 && all[to + 1].x - all[to].x < BREAK) to++
  const hits = all.slice(from, to + 1)
  if (hits.length < 8) return null
  const [mx, my] = [hits.reduce((s, p) => s + p.x, 0) / hits.length, hits.reduce((s, p) => s + p.y, 0) / hits.length]
  const a = hits.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0) / hits.reduce((s, p) => s + (p.x - mx) ** 2, 0)
  return Math.abs(a) < SLOPE ? { a, b: my - a * mx, hits } : { ...line, hits }
}

/**
 * Le pan de mur qui porte un élément, retrouvé d'après le calque : la gouttière en haut, le sol en bas,
 * et l'élément lui-même pour l'aplomb et l'échelle. Une ouverture de 2 m ne suffirait pas à redresser
 * une façade de 20 m : la moindre erreur sur ses coins s'y multiplierait par dix.
 */
export function wallOf(m: Codes, e: Reference): Wall {
  const toPhoto = plane(scaled(e.quad, m.width, m.height), e.w, e.h)
  const tops: Point[] = []
  const feet: Point[] = []
  /** Le haut (-1) ou le bas (1) du mur, en suivant l'aplomb de l'élément. */
  const reach = (x: number, dir: 1 | -1) => {
    let last: number | null = null
    for (let d = 0; d < 12; d += 0.03) {
      const y = e.h / 2 + dir * d
      const c = at(m, apply(toPhoto, { x, y }))
      if (c === -1 || c === TOIT || c === SOL || (c !== PORTE && last !== null && Math.abs(y - last) > GAP)) break
      if (isWall(c)) last = y
    }
    return last
  }
  for (let x = -30; x < 30; x += STEP) {
    if (at(m, apply(toPhoto, { x, y: e.h / 2 })) === -1) continue
    const [top, foot] = [reach(x, -1), reach(x, 1)]
    if (top !== null) tops.push({ x, y: top })
    if (foot !== null) feet.push({ x, y: foot })
  }
  const [up, down] = [mainLine(tops, (y) => y < 0.1, e.w), mainLine(feet, (y) => y > e.h - 0.1, e.w)]
  // Rien de lisible : l'élément donne seul la perspective.
  const [top, foot] = [up ?? { a: 0, b: -1, hits: [] }, down ?? { a: 0, b: e.h, hits: [] }]
  const xs = [...top.hits, ...foot.hits].map((p) => p.x)
  const [x0, x1] = [Math.min(...xs, -0.5), Math.max(...xs, e.w + 0.5)]
  const corner = (x: number, l: { a: number; b: number }) => apply(toPhoto, { x, y: l.a * x + l.b })
  const found: Quad = [corner(x0, top), corner(x1, top), corner(x1, foot), corner(x0, foot)]
  return isClean(found) ? measured(scaled(found, 1 / m.width, 1 / m.height), e, m.width / m.height) : { quad: e.quad, w: e.w, h: e.h }
}

/** Ce qui donne l'échelle d'un mur : quatre coins et leur taille réelle. */
export type Reference = Pick<Placement, 'quad' | 'w' | 'h'>

/**
 * L'échelle vient d'un élément posé sur le mur, sinon d'une fenêtre de toit, sinon d'une ouverture ou
 * d'une longueur connue, sinon d'une porte. Rien de tout cela : pas de plan à l'échelle.
 */
export function referenceOf(m: Codes, known: Known): Reference | null {
  const { elements, scale } = known
  const onWall = elements.find((e) => !onRoof(m, e))
  if (onWall) return onWall
  if (elements.length) return below(m, elements[0])
  const gauge = known.gauge ?? (scale ? null : findDoor(m))
  if (gauge) {
    const { x, y, width, height, h } = gauge
    return { quad: box(x, y, x + width, y + height), h, w: gauge.w ?? (h * width * m.width) / (height * m.height) }
  }
  if (!scale) return null
  const s = Math.hypot((scale.x2 - scale.x1) * m.width, (scale.y2 - scale.y1) * m.height) / scale.meters
  const [x, y] = [((scale.x1 + scale.x2) / 2) * m.width, ((scale.y1 + scale.y2) / 2) * m.height]
  return { w: 1, h: 1, quad: scaled(box(x - s / 2, y - s / 2, x + s / 2, y + s / 2), 1 / m.width, 1 / m.height) }
}

/**
 * Sous une fenêtre de toit : un carré d'un mètre sur le mur, à la même échelle. La fenêtre suit la pente,
 * seule sa largeur se voit en vraie grandeur de face.
 */
function below(m: Codes, e: Placement): Reference {
  const [a, b, c, d] = scaled(e.quad, m.width, m.height)
  const s = (b.x - a.x + c.x - d.x) / 2 / e.w
  const x = mean(d.x, c.x) - s / 2
  let y = Math.max(c.y, d.y)
  while (y < m.height && !isWall(at(m, { x: x + s / 2, y }))) y++
  if (y >= m.height - s) y = Math.max(c.y, d.y)
  return { w: 1, h: 1, quad: scaled(box(x, y + 0.2 * s, x + s, y + 1.2 * s), 1 / m.width, 1 / m.height) }
}

/** Donne sa taille réelle à un pan de mur délimité par quatre coins, d'après l'élément qu'il porte. */
export function measured(quad: Quad, e: Reference, ratio: number): Wall {
  const px = scaled(quad, ratio, 1)
  const [a, b, c, d] = project(invert(plane(px, 1, 1)), scaled(e.quad, ratio, 1))
  return { quad, w: e.w / (mean(b.x, c.x) - mean(a.x, d.x)), h: e.h / (mean(c.y, d.y) - mean(a.y, b.y)) }
}

/** Passe des mètres du mur aux pixels d'une image. */
export const wallMatrix = (wall: Wall, width: number, height: number): Matrix => plane(scaled(wall.quad, width, height), wall.w, wall.h)

export interface Area {
  x: number
  y: number
  w: number
  h: number
}

/**
 * L'élément sur le mur redressé, en mètres depuis le coin haut gauche : d'équerre, à la taille demandée,
 * à l'endroit où l'IA l'a dessiné.
 */
export function placeOnWall(wall: Wall, e: Placement, ratio: number): Area {
  const q = project(invert(wallMatrix(wall, ratio, 1)), scaled(e.drawn ?? e.quad, ratio, 1))
  const [x, foot] = [q.reduce((s, p) => s + p.x, 0) / 4, mean(q[2].y, q[3].y)]
  return { x: x - e.w / 2, y: foot - e.h, w: e.w, h: e.h }
}

/** Lecture du calque redressé, en mètres par case. */
const CELL = 0.05

/** Ce qu'il faut montrer de la façade (toit compris), et les ouvertures existantes, en mètres du mur. */
export function surroundings(m: Codes, wall: Wall): { area: Area; openings: Area[] } {
  const toPhoto = wallMatrix(wall, m.width, m.height)
  const [above, cols, rows] = [10, Math.ceil(wall.w / CELL), Math.ceil((wall.h + 10) / CELL)]
  const grid = new Uint8Array(cols * rows)
  const tops: number[] = []
  for (let i = 0; i < cols; i++) {
    let top = rows
    for (let j = rows - 1; j >= 0; j--) {
      const c = at(m, apply(toPhoto, { x: (i + 0.5) * CELL, y: (j + 0.5) * CELL - above }))
      grid[j * cols + i] = +(c === PORTE)
      if (isWall(c) || c === TOIT || c === PORTE) top = j
    }
    tops.push(top * CELL - above)
  }
  tops.sort((a, b) => a - b)
  const roof = Math.min(0, tops[Math.floor(tops.length * 0.03)] ?? 0)

  const openings: Area[] = []
  for (let start = 0; start < grid.length; start++) {
    if (!grid[start]) continue
    const queue = [start]
    grid[start] = 0
    let [x0, y0, x1, y1] = [cols, rows, 0, 0]
    for (let n = 0; n < queue.length; n++) {
      const [x, y] = [queue[n] % cols, Math.floor(queue[n] / cols)]
      ;[x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x + 1), Math.max(y1, y + 1)]
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const [nx, ny] = [x + dx, y + dy]
        const k = ny * cols + nx
        if (nx >= 0 && ny >= 0 && nx < cols && ny < rows && grid[k]) {
          grid[k] = 0
          queue.push(k)
        }
      }
    }
    const [w, h] = [(x1 - x0) * CELL, (y1 - y0) * CELL]
    // Le repérage déborde un peu sur les encadrements : on le ramène au bord de l'ouverture.
    if (w > 0.4 && h > 0.4 && queue.length > 0.5 * (x1 - x0) * (y1 - y0)) openings.push({ x: x0 * CELL + CELL, y: y0 * CELL - above + CELL, w: w - 2 * CELL, h: h - 2 * CELL })
  }
  return { area: { x: -0.4, y: roof - 0.6, w: wall.w + 0.8, h: wall.h - roof + 1.1 }, openings }
}

/** Pente supposée d'un toit, en degrés : de face, il paraît moins haut qu'il n'est. */
const PITCH = 45

/**
 * La surface de chaque pan à changer, en m². L'échelle change d'un bout à l'autre d'une photo prise de biais : chaque pixel
 * compte pour ce qu'il couvre du mur. Loin du mur de référence, la perspective n'y est plus la même : on borne.
 * `m` : toute la maison, murs laissés de côté compris. Sa forme ne dépend pas de ce qu'on a choisi d'y changer : sans cela,
 * retirer un mur pouvait augmenter la surface.
 */
export function areasOf(m: Codes, ref: Reference, { ids, zones, off }: Pick<Pans, 'ids' | 'zones' | 'off'>): Record<number, number> {
  const inv = invert(wallMatrix(wallOf(m, ref), m.width, m.height))
  // Pour une homographie, la surface couverte par un pixel vaut |dét| / n³.
  const [a, b, c, d, e, f, g, h, i] = inv
  const det = Math.abs(a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g))
  const cell = (x: number, y: number) => {
    const n = g * x + h * y + i
    return n > 1e-9 ? det / n ** 3 : Infinity
  }
  const [q0, , q2] = scaled(ref.quad, m.width, m.height)
  const usual = cell((q0.x + q2.x) / 2, (q0.y + q2.y) / 2)
  const sums = new Float64Array(256)
  for (let y = 0; y < m.height; y++) {
    for (let x = 0; x < m.width; x++) {
      const id = ids[y * m.width + x]
      if (id && !off[id] && zones[id] !== SOL) sums[id] += Math.min(3 * usual, Math.max(usual / 3, cell(x + 0.5, y + 0.5)))
    }
  }
  return Object.fromEntries([...sums.entries()].flatMap(([id, m2]) => (m2 ? [[id, zones[id] === TOIT ? m2 / Math.sin((PITCH * Math.PI) / 180) : m2]] : [])))
}
