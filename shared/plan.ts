/** Géométrie d'un mur pris en photo : un rectangle en mètres devient un quadrilatère sur l'image, et inversement. */

export interface Point {
  x: number
  y: number
}
/** Quatre coins, dans l'ordre : haut gauche, haut droit, bas droit, bas gauche. */
export type Quad = [Point, Point, Point, Point]
/** Un cadre droit. */
export interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}
/** Matrice 3 x 3, ligne par ligne. */
export type Matrix = [number, number, number, number, number, number, number, number, number]

/** Le rang du point le plus proche de cet endroit, ou -1 s'ils sont tous à `reach` ou plus. */
export function nearestPoint(points: Point[], at: Point, reach: number): number {
  const away = points.map((p) => Math.hypot(p.x - at.x, p.y - at.y))
  const n = away.indexOf(Math.min(...away))
  return away[n] < reach ? n : -1
}

export const box = (x0: number, y0: number, x1: number, y1: number): Quad => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]

/** Transforme un point du rectangle (0,0)-(w,h) en point du quadrilatère, perspective comprise. */
export function plane([a, b, c, d]: Quad, w: number, h: number): Matrix {
  const [ux, uy, vx, vy] = [b.x - c.x, b.y - c.y, d.x - c.x, d.y - c.y]
  const [sx, sy] = [a.x - b.x + c.x - d.x, a.y - b.y + c.y - d.y]
  const det = ux * vy - vx * uy
  const g = (sx * vy - vx * sy) / det
  const k = (ux * sy - sx * uy) / det
  return [(b.x - a.x + g * b.x) / w, (d.x - a.x + k * d.x) / h, a.x, (b.y - a.y + g * b.y) / w, (d.y - a.y + k * d.y) / h, a.y, g / w, k / h, 1]
}

export function invert([a, b, c, d, e, f, g, h, i]: Matrix): Matrix {
  const [A, B, C] = [e * i - f * h, f * g - d * i, d * h - e * g]
  const det = a * A + b * B + c * C
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((x) => x / det) as Matrix
}

/** Au-delà de la ligne d'horizon du mur, il n'y a pas d'image possible : NaN. */
export function apply([a, b, c, d, e, f, g, h, i]: Matrix, { x, y }: Point): Point {
  const n = g * x + h * y + i
  return n > 0 ? { x: (a * x + b * y + c) / n, y: (d * x + e * y + f) / n } : { x: NaN, y: NaN }
}

export const project = (m: Matrix, q: Quad) => q.map((p) => apply(m, p)) as Quad

/** Un cadre posé droit sur l'image, avec une marge en fraction de sa taille. */
export const around = ({ x0, y0, x1, y1 }: Box, margin: number) => {
  const [dx, dy] = [(x1 - x0) * margin, (y1 - y0) * margin]
  return box(x0 - dx, y0 - dy, x1 + dx, y1 + dy)
}

/** Agrandit (ou réduit) un élément posé sur un mur, d'une marge en mètres de chaque côté. */
export const widen = (q: Quad, w: number, h: number, margin: number, below = margin) => project(plane(q, w, h), box(-margin, -margin, w + margin, h + below))

export const scaled = (q: Quad, sx: number, sy = sx) => q.map((p) => ({ x: p.x * sx, y: p.y * sy })) as Quad

/** Quatre coins bien rangés : dans le bon ordre, sans pli ni coin rentrant. */
export const isClean = (q: Quad) => q.every((a, i) => {
  const [b, c] = [q[(i + 1) % 4], q[(i + 2) % 4]]
  return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > 1e-9
})
