import type { Pans } from './pans.ts'
import type { Point } from './plan.ts'
import { zoneCode } from './types.ts'

/**
 * Où un toit ou un mur change de niveau, d'après son seul contour, sans regarder la photo. Deux bâtiments accolés n'ont
 * presque jamais le même faîtage : là où l'un dépasse l'autre, le bord du haut fait un angle rentrant. La coupe part de là.
 */

/** Les mesures ci-dessous sont en part de la largeur de la photo, les angles en radians. */
const [NOISE, SHORT, LEVEL] = [0.005, 0.012, 0.02]
/** En dessous de cet angle, le haut du pan ondule, il ne change pas de niveau. */
const TURN = 0.38
/** Une cheminée a des bords presque d'aplomb, et n'est pas plus large que cela. `SHELF` : au bout d'un toit, vue seulement par son pied. */
const [STEEP, CHIMNEY, SHELF] = [1.1, 0.1, 0.05]
/** De part et d'autre d'un vrai changement de niveau, le bord est droit au moins sur cette longueur. */
const PLAIN = 0.045
/** Une ligne interrompue qui reprend plus loin est le même niveau, jusqu'à cette part de la largeur du pan. */
const GAP = 0.24

const slope = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x)
const far = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y)

/** Le bord du haut d'un pan, réduit à ses angles. */
function ridge({ ids, width: w, height: h }: Pans, id: number): Point[] {
  const points: Point[] = []
  for (let x = 0; x < w; x++) {
    let y = 0
    // Une miette de trois pixels n'est pas un toit.
    while (y < h && !(ids[y * w + x] === id && ids[(y + 1) * w + x] === id && ids[(y + 2) * w + x] === id)) y++
    if (y < h) points.push({ x: x + 0.5, y })
  }
  const line = corners(points, Math.max(1, w * NOISE))
  // Une cheminée, prise ou non dans le toit : on fait comme si elle n'était pas là.
  for (let a = 0; a < line.length - 3; a++) {
    const down = slope(line[a], line[a + 1])
    if (Math.abs(down) < STEEP) continue
    for (let b = a + 3; b < line.length && line[b].x - line[a].x < w * CHIMNEY; b++) {
      const up = slope(line[b - 1], line[b])
      if (Math.abs(up) < STEEP || Math.sign(up) === Math.sign(down)) continue
      line.splice(a + 1, b - a - 1)
      break
    }
  }
  return corners(line, w * NOISE)
}

/** Ne garde d'une ligne que ses angles (Douglas-Peucker). */
function corners(points: Point[], slack: number): Point[] {
  const keep = new Set([0, points.length - 1])
  const todo = [[0, points.length - 1]]
  while (todo.length) {
    const [a, b] = todo.pop()!
    const [p, q] = [points[a], points[b]]
    let [most, at] = [slack, 0]
    for (let k = a + 1; k < b; k++) {
      const d = Math.abs((q.x - p.x) * (points[k].y - p.y) - (q.y - p.y) * (points[k].x - p.x)) / far(p, q)
      if (d > most) [most, at] = [d, k]
    }
    if (!at) continue
    keep.add(at)
    todo.push([a, at], [at, b])
  }
  return points.filter((_, k) => keep.has(k))
}

/** Vrai si la ligne d'avant cet angle reprend après, à la même hauteur : une lucarne ou une plante la coupe. */
function resumes(line: Point[], k: number, w: number): boolean {
  const most = (line.at(-1)!.x - line[0].x) * GAP
  for (let a = k; a > 0; a--) {
    if (line[a].x - line[a - 1].x < w * LEVEL) continue
    for (let b = Math.max(k, a + 1); b < line.length - 1; b++) {
      const gap = line[b].x - line[a].x
      if (gap > most) break
      if (line[b + 1].x - line[b].x < w * LEVEL) continue
      const [s, t] = [slope(line[a - 1], line[a]), slope(line[b], line[b + 1])]
      const step = line[a].y + (Math.tan(s) * gap) / 2 - (line[b].y - (Math.tan(t) * gap) / 2)
      if (Math.abs(s - t) < 0.15 && Math.abs(step) < w * NOISE + gap * 0.04) return true
    }
  }
  return false
}

/** Un bord qui arrive à un angle : sa direction, et sa longueur en comptant ce qui continue presque tout droit. */
interface Side {
  angle: number
  length: number
}
/** Un angle rentrant du haut d'un pan. `plain` : de chaque côté, le bord est droit sur une bonne longueur. `room` : ce qui reste du pan, du côté le plus court. */
export interface Dent {
  at: Point
  before: Side
  after: Side
  plain: boolean
  room: number
}

/** Les angles rentrants du haut d'un pan : là où un autre toit, ou un autre mur, commence peut-être. */
export function dentsOf(p: Pans, id: number): Dent[] {
  const line = ridge(p, id)
  const w = p.width
  const angles = line.slice(1).map((b, k) => slope(line[k], b))
  /** Le bord qui part de l'angle `k`, vers l'avant ou vers l'arrière. */
  const side = (k: number, by: 1 | -1): Side => {
    const first = by > 0 ? k : k - 1
    let [n, length] = [first, 0]
    for (; angles[n] !== undefined && Math.abs(angles[n] - angles[first]) < 0.2; n += by) length += far(line[n], line[n + 1])
    return { angle: angles[first], length }
  }
  const plain = (k: number, by: 1 | -1) => {
    for (let n = by > 0 ? k : k - 1, steps = 0; angles[n] !== undefined && steps < 3; n += by, steps++) if (Math.abs(angles[n]) < STEEP && far(line[n], line[n + 1]) > w * PLAIN) return true
    return false
  }
  /** Le pied d'une cheminée posée au bout d'un toit : une marche au milieu de la rive, qui monte avant comme après. */
  const onShelf = (k: number) =>
    (angles[k] < -0.6 && angles[k - 2] < -0.6 && line[k].x - line[k - 1].x < w * SHELF) ||
    (angles[k - 1] > 0.6 && angles[k + 1] > 0.6 && line[k + 1].x - line[k].x < w * SHELF)
  return line.flatMap((at, k) => {
    if (!k || k === line.length - 1) return []
    const [before, after] = [side(k, -1), side(k, 1)]
    if (before.angle - after.angle < TURN || Math.min(before.length, after.length) < w * SHORT || resumes(line, k, w) || onShelf(k)) return []
    return [{ at, before, after, plain: plain(k, -1) && plain(k, 1), room: Math.min(at.x - line[0].x, line.at(-1)!.x - at.x) }]
  })
}

/** Ce qui est hors du pan, sans ses trous : une fenêtre de toit n'arrête pas une coupe. */
function outside({ ids, width: w, height: h }: Pans, id: number): Uint8Array {
  const out = new Uint8Array(w * h)
  const stack: number[] = []
  const visit = (i: number) => { if (!out[i] && ids[i] !== id) { out[i] = 1; stack.push(i) } }
  for (let x = 0; x < w; x++) { visit(x); visit((h - 1) * w + x) }
  for (let y = 0; y < h; y++) { visit(y * w); visit(y * w + w - 1) }
  while (stack.length) {
    const i = stack.pop()!
    const x = i % w
    if (x > 0) visit(i - 1)
    if (x < w - 1) visit(i + 1)
    if (i >= w) visit(i - w)
    if (i < w * (h - 1)) visit(i + w)
  }
  return out
}

/**
 * Par où couper un toit depuis un angle rentrant. Le toit qui passe devant est celui dont le bord est en pente (sa rive) : le
 * faîtage de l'autre disparaît derrière. On prolonge donc cette rive, en s'en écartant un peu s'il y a un passage nettement
 * plus court, comme le bout d'une gouttière.
 */
export function cutFrom(p: Pans, id: number, { at, before, after }: Dent): [Point, Point] | null {
  const out = outside(p, id)
  const { width: w, height: h } = p
  // Une petite marche contre une cheminée est très pentue, mais ne dit rien : la longueur compte aussi.
  const weight = ({ angle, length }: Side) => Math.abs(Math.sin(angle)) * Math.min(length, w * 0.06)
  const first = weight(before) > weight(after)
  /** Vers le bas de l'image, entre le prolongement d'un bord et celui de l'autre. */
  const [start, turn, room] = [first ? before.angle : after.angle + Math.PI, first ? 1 : -1, after.angle + Math.PI - before.angle]
  let best: { to: Point; cost: number } | null = null
  for (let off = 0; off < Math.min(room, 0.8); off += 0.015) {
    const [ux, uy] = [Math.cos(start + turn * off), Math.sin(start + turn * off)]
    let [t, entered] = [0, false]
    for (; t < w; t += 0.5) {
      const [x, y] = [Math.floor(at.x + ux * t), Math.floor(at.y + 1 + uy * t)]
      const gone = x < 0 || y < 0 || x >= w || y >= h || out[y * w + x] === 1
      if (!gone) entered = true
      else if (entered || t > w * SHORT) break
    }
    const cost = t * (1 + 1.5 * off)
    if (entered && t > w * SHORT && (!best || cost < best.cost)) best = { to: { x: at.x + ux * t, y: at.y + 1 + uy * t }, cost }
  }
  return best && [at, best.to]
}

/** Le toit posé sur un mur, de chaque côté d'un angle rentrant. 0 : aucun, ou on ne le voit pas. */
function roofsAbove(p: Pans, wall: number, { at }: Dent): [number, number] {
  const { ids, zones, width: w } = p
  const above = (side: number) => {
    const votes = new Map<number, number>()
    for (let k = 2; k < w * 0.05; k++) {
      const x = Math.floor(at.x + side * k)
      if (x < 0 || x >= w) break
      let y = 0
      while (y < p.height && ids[y * w + x] !== wall) y++
      if (y === p.height) continue
      // La gouttière sépare le mur du toit.
      for (let up = 1; up < w * 0.025 && y >= up; up++) {
        const id = ids[(y - up) * w + x]
        if (!id || zones[id] !== zoneCode('toit')) continue
        votes.set(id, (votes.get(id) ?? 0) + 1)
        break
      }
    }
    return [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0
  }
  return [above(-1), above(1)]
}

/**
 * Vrai si un autre mur commence à cet angle. Sous un même toit, ce n'est qu'une lucarne ou une plante, sauf si le haut du mur
 * descend puis remonte : deux murs se rejoignent alors dans un angle de la maison.
 */
export function isNewWall(p: Pans, wall: number, dent: Dent): boolean {
  const { before, after } = dent
  // Entre une porte et le bord, un bout de mur trop étroit pour être une façade.
  if (dent.room < p.width * PLAIN) return false
  const [down, up] = [before.angle, -after.angle]
  if (Math.min(down, up) > 0.15 && Math.max(down, up) < 1.3 && Math.min(before.length, after.length) > p.width * PLAIN) return true
  const [left, right] = roofsAbove(p, wall, dent)
  return left === right ? !left && dent.plain : true
}
