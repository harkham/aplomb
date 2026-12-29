import type { Point } from './plan.ts'

/** Ce qu'on a tracé sur la photo pour montrer où changer quelque chose, en fractions de l'image. */
export interface Mark {
  path: Point[]
  /** Une boucle montre tout ce qu'elle entoure. Un trait montre ce qu'il suit : un fil électrique, une gouttière. */
  closed: boolean
}

/** Épaisseur du tracé, en part de la largeur de la photo : un contour un peu serré garde ainsi une marge. */
export const BAND = 0.012

/** Ce que veut dire un geste, ou rien si la main n'a presque pas bougé. `ratio` : largeur sur hauteur de la photo. */
export function markOf(path: Point[], ratio: number): Mark | null {
  const far = (a: Point, b: Point) => Math.hypot(a.x - b.x, (a.y - b.y) / ratio)
  const length = path.reduce((sum, p, i) => sum + (i ? far(p, path[i - 1]) : 0), 0)
  if (length < 0.02) return null
  // Personne ne referme exactement sa boucle.
  return { path, closed: far(path[0], path.at(-1)!) < 0.35 * length }
}
