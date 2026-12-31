import { CATALOG } from './catalog.ts'
import { eaveOf, groundAt, lengthOf, type Finish, type Maquette, type Side, type Volume } from './maquette.ts'
import { costOf, usualPrice, type Price } from './prices.ts'
import { partName, surfaceOf, type Material, type Project, type Zone } from './types.ts'

/**
 * Ce que mesure la maquette. Deux bâtiments accolés se partagent un mur, et un toit entre dans un autre : au lieu de calculer ces
 * coupes, on pose des points régulièrement sur chaque surface et on ne compte que ceux qu'aucun autre bâtiment ne recouvre.
 */

/** Écart entre deux points, en mètres. L'erreur sur un toit reste sous 1 %. */
const STEP = 0.2
/** Débord du toit devant la gouttière et sur les pignons, comme sur la maquette. */
const [OVER, VERGE] = [0.3, 0.1]

/** Hauteur du toit au-dessus du pied du bâtiment. `c` : la position en travers du faîtage. Hors du bâtiment, le débord continue la pente. */
function roofAt(v: Volume, c: number): number {
  const [lo, hi] = v.axis === 'x' ? v.z : v.x
  const [a, b] = v.eaves
  return c < v.ridge.at ? a + ((v.ridge.h - a) * (c - lo)) / (v.ridge.at - lo) : b + ((v.ridge.h - b) * (hi - c)) / (hi - v.ridge.at)
}
/** Là où un toit entre dans un autre, il s'allonge d'autant plus qu'on approche du faîtage. */
function reachAt(v: Volume, c: number): [number, number] {
  const [lo, hi] = v.axis === 'x' ? v.z : v.x
  const up = Math.max(0, c < v.ridge.at ? (c - lo) / (v.ridge.at - lo) : (hi - c) / (hi - v.ridge.at))
  const [from, to] = v.axis === 'x' ? v.x : v.z
  const [start, end] = v.valley ?? [0, 0]
  return [from - start * up, to + end * up]
}
function covers(v: Volume, x: number, y: number, z: number): boolean {
  const [along, c] = v.axis === 'x' ? [x, z] : [z, x]
  const [lo, hi] = v.axis === 'x' ? v.z : v.x
  if (c <= lo || c >= hi) return false
  const [from, to] = reachAt(v, c)
  const height = v.base + roofAt(v, c)
  // Dans la partie qui entre chez le voisin, il n'y a que le toit, pas de mur dessous.
  const [wallFrom, wallTo] = v.axis === 'x' ? v.x : v.z
  return along > from && along < to && y < height && (along > wallFrom && along < wallTo || y > height - 1)
}

/** Des points au milieu de cases égales, et la largeur de ces cases. */
function* spread(from: number, to: number): Generator<[number, number]> {
  const n = Math.max(1, Math.round((to - from) / STEP))
  for (let i = 0; i < n; i++) yield [from + ((i + 0.5) * (to - from)) / n, (to - from) / n]
}

export type Areas = Record<string, Partial<Record<Zone, number>>>

/** En m², par partie de la maison et par sol. */
export function areasOf3d(m: Maquette): Areas {
  const out: Areas = {}
  const add = (id: string, zone: Zone, m2: number) => { (out[id] ??= {})[zone] = (out[id][zone] ?? 0) + m2 }
  for (const v of m.volumes) {
    const others = m.volumes.filter((x) => x !== v)
    const free = (x: number, y: number, z: number) => !others.some((o) => covers(o, x, y, z))
    const [lo, hi] = v.axis === 'x' ? v.z : v.x
    for (const [c, wide] of spread(lo - OVER, hi + OVER)) {
      const slope = Math.abs(roofAt(v, c + 0.01) - roofAt(v, c - 0.01)) / 0.02
      const [from, to] = reachAt(v, c)
      for (const [along, long] of [[from - VERGE / 2, VERGE], ...spread(from, to), [to + VERGE / 2, VERGE]]) {
        const [x, z] = v.axis === 'x' ? [along, c] : [c, along]
        // Entre deux maisons de même hauteur, le toit continue : il n'y a pas de débord.
        const beyond = along < from || along > to
        if (free(x, v.base + roofAt(v, c) + (beyond ? -0.05 : 0.02), z)) add(v.part, 'toit', wide * long * Math.hypot(1, slope))
      }
    }
    for (const s of v.skylights ?? []) add(v.part, 'toit', -s.w * s.h)

    for (const side of ['n', 's', 'e', 'o'] as Side[]) {
      const eave = eaveOf(v, side)
      const mine = v.openings.filter((o) => o.side === side)
      for (const [u, wide] of spread(0, lengthOf(v, side))) {
        // Un point du mur, et juste devant lui.
        const [x, z, dx, dz] = { s: [v.x[0] + u, v.z[1], 0, 1], n: [v.x[1] - u, v.z[0], 0, -1], e: [v.x[1], v.z[1] - u, 1, 0], o: [v.x[0], v.z[0] + u, -1, 0] }[side]
        const bump = v.dormers?.find((d) => d.side === side && u > d.at && u < d.at + d.w)
        const top = eave === null ? roofAt(v, v.axis === 'x' ? z : x) : Math.max(eave, bump?.top ?? 0)
        for (const [y, high] of spread(groundAt(m, z) - v.base, top)) {
          if (mine.some((o) => u > o.at && u < o.at + o.w && y > o.y && y < o.y + o.h)) continue
          if (free(x + dx * 0.05, v.base + y, z + dz * 0.05)) add(v.part, 'mur', wide * high)
        }
      }
      for (const o of mine) if (o.painted) add(v.part, 'menuiserie', o.w * o.h)
    }
  }
  // Un sol dessiné après un autre le recouvre, et une maison aussi.
  const all = m.floors.flatMap((f) => (f.fixed ? [] : f.points))
  const bounds = (k: 0 | 1): [number, number] => [Math.min(...all.map((p) => p[k])), Math.max(...all.map((p) => p[k]))]
  if (all.length) {
    const cell = 0.25
    for (let x = bounds(0)[0]; x < bounds(0)[1]; x += cell) {
      for (let z = bounds(1)[0]; z < bounds(1)[1]; z += cell) {
        const floor = m.floors.findLast((f) => within(f.points, x, z))
        if (floor && !floor.fixed && !m.volumes.some((v) => x > v.x[0] && x < v.x[1] && z > v.z[0] && z < v.z[1])) add(floor.id, 'sol', cell * cell)
      }
    }
  }
  return out
}
function within(points: [number, number][], x: number, z: number): boolean {
  let inside = false
  points.forEach(([ax, az], i) => {
    const [bx, bz] = points[(i + 1) % points.length]
    if (az > z !== bz > z && x < ax + ((z - az) * (bx - ax)) / (bz - az)) inside = !inside
  })
  return inside
}

/** Ce qui est posé quelque part sur la maquette : le matériau du projet, ou celui du catalogue. */
export function finish3d(p: Project, zone: Zone, f: Finish): { name: string; material?: Material; usual?: Price | null } {
  const [kind, id] = (f.from ?? '').split(':')
  const material = kind === 'm' ? p.materials.find((x) => x.id === id) : undefined
  const item = kind === 'c' ? CATALOG.find((x) => x.id === id) : undefined
  const base = material ?? (item && ({ name: item.name } as Material))
  return { name: base || f.tint ? partName(zone, base, f.tint) : '', material, usual: item && usualPrice({ surface: surfaceOf(zone), name: item.name }) }
}

export interface Line3d {
  zone: Zone
  name: string
  places: string[]
  m2: number
  cost: Price | null
}
/** Le budget des choix faits sur la maquette : une ligne par matériau, avec les bâtiments qui le portent. */
export function budget3d(p: Project, m: Maquette, areas: Areas): Line3d[] {
  const lines = new Map<string, Line3d & { priced: ReturnType<typeof finish3d> }>()
  for (const { id, name: place } of [...m.parts, ...m.floors.filter((f) => !f.fixed)]) {
    for (const [zone, f] of Object.entries(m.looks[id] ?? {}) as [Zone, Finish][]) {
      const priced = finish3d(p, zone, f)
      const m2 = areas[id]?.[zone]
      if (!priced.name || !m2) continue
      const key = `${zone} ${priced.name}`
      const line = lines.get(key) ?? { zone, name: priced.name, places: [], m2: 0, cost: null, priced }
      line.places.push(place)
      line.m2 += m2
      lines.set(key, line)
    }
  }
  return [...lines.values()].map(({ priced: { material, usual }, ...x }) => ({
    ...x, cost: costOf(x.m2, { zone: x.zone, name: x.name, material: material ?? (usual ? ({ surface: surfaceOf(x.zone), name: x.name, price: null } as Material) : undefined) }),
  }))
}
