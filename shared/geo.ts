import type { Spot } from './types.ts'

/** Projection des cartes en ligne (Web Mercator), en mètres « de carte ». */
const R = 6378137
const rad = Math.PI / 180

export const toMap = ({ lon, lat }: Spot) => ({ x: R * lon * rad, y: R * Math.log(Math.tan(Math.PI / 4 + (lat * rad) / 2)) })

/** Un mètre réel vaut plus d'un mètre de carte, d'autant plus qu'on est loin de l'équateur. */
export const stretch = (lat: number) => 1 / Math.cos(lat * rad)

/** Décalage réel entre deux points proches, en mètres vers l'est et vers le nord. */
export function offset(from: Spot, to: Spot): { east: number; north: number } {
  const [a, b] = [toMap(from), toMap(to)]
  const k = stretch(from.lat)
  return { east: (b.x - a.x) / k, north: (b.y - a.y) / k }
}

/** Le point situé à tant de mètres vers l'est et vers le nord. */
export const shift = ({ lon, lat }: Spot, east: number, north: number): Spot => ({ lon: lon + east / (R * Math.cos(lat * rad) * rad), lat: lat + north / (R * rad) })
