import type { PDFPage } from 'pdf-lib'
import { apply, type Point } from '../shared/plan.ts'
import { zoneCode, type Wall } from '../shared/types.ts'
import { surroundings, wallMatrix, type Area, type Codes } from '../shared/wall.ts'
import { BLUE, hex, INK, SOFT, WHITE } from './pdf.ts'

/**
 * Le plan au trait d'une façade, relevé sur le calque redressé : contours du mur et du toit, ouvertures d'équerre.
 * Un calque dessine des taches aux bords tremblants. Un plan demande des lignes droites : on les cherche ici.
 */
export interface Outline {
  /** Le haut du toit et sa limite avec le mur, de gauche à droite, en mètres du mur. */
  top: Point[]
  eave: Point[]
  openings: (Area & { kind: 'porte' | 'fenetre' | 'toit' })[]
}

const [TOIT, PORTE, MUR, BAS] = (['toit', 'menuiserie', 'mur', 'soubassement'] as const).map(zoneCode)
/** Pas du relevé, en mètres. */
const STEP = 0.05
/** Un écart plus petit ne fait pas un angle : c'est le tremblé du calque. */
const FLAT = 0.16
/** Deux linteaux plus proches que cela sont alignés. */
const ALIGNED = 0.14

export function outlineOf(m: Codes, wall: Wall): Outline | null {
  const { area, openings } = surroundings(m, wall)
  const toPhoto = wallMatrix(wall, m.width, m.height)
  const rows = Math.ceil((wall.h - area.y) / STEP)
  const tops: number[] = []
  const eaves: number[] = []
  let seen = 0
  const cols = Math.max(2, Math.round(wall.w / STEP))
  for (let i = 0; i < cols; i++) {
    let [roofRun, gap, eave, top] = [0, 0, NaN, NaN]
    let wallTop = NaN
    for (let j = 0; j < rows; j++) {
      const y = wall.h - (j + 0.5) * STEP
      const q = apply(toPhoto, { x: ((i + 0.5) * wall.w) / cols, y })
      const [px, py] = [Math.floor(q.x), Math.floor(q.y)]
      const c = px >= 0 && py >= 0 && px < m.width && py < m.height ? m.codes[py * m.width + px] : 0
      if (c === TOIT) {
        roofRun += STEP
        gap = 0
        // Une vraie toiture, pas trois tuiles égarées.
        if (roofRun >= 0.25) {
          if (Number.isNaN(eave)) eave = y + roofRun
          top = y
        }
      } else {
        if (c === MUR || c === BAS || c === PORTE) wallTop = Number.isNaN(eave) ? y : wallTop
        if (roofRun < 0.25) roofRun = 0
        gap += STEP
        // Au-delà, c'est le toit d'un autre bâtiment, plus loin.
        if (!Number.isNaN(eave) && gap > 1.6) break
      }
    }
    if (!Number.isNaN(wallTop)) seen++
    if (Number.isNaN(eave)) eave = Number.isNaN(wallTop) ? NaN : wallTop
    eaves.push(eave)
    tops.push(Number.isNaN(top) ? eave : top)
  }
  if (seen < cols * 0.4) return null
  const at = (i: number) => ((i + 0.5) * wall.w) / cols
  const profile = (values: number[]) => {
    const line = straighten(smooth(fill(values)).map((y, i) => ({ x: at(i), y })))
    line[0].x = 0
    line.at(-1)!.x = wall.w
    return line
  }
  const [top, eave] = [profile(tops), profile(eaves)]
  const found = align(openings.filter((o) => o.x + o.w > 0 && o.x < wall.w)).map((o) => {
    const x = Math.max(0, o.x)
    const y = Math.max(o.y, heightAt(top, o.x + o.w / 2))
    const box = { x, y, w: Math.min(wall.w, o.x + o.w) - x, h: o.y + o.h - y }
    const roof = o.y + o.h < heightAt(eave, o.x + o.w / 2) + 0.15
    const door = !roof && wall.h - o.y - o.h < 0.4
    return { ...box, h: door ? wall.h - y : box.h, kind: roof ? ('toit' as const) : door ? ('porte' as const) : ('fenetre' as const) }
  })
  return { top, eave, openings: found.filter((o) => o.w > 0.3 && o.h > 0.3) }
}

/** Bouche les colonnes illisibles (une plante, un bord de photo) avec leurs voisines. */
function fill(v: number[]) {
  const out = v.slice()
  let last = v.find((x) => !Number.isNaN(x)) ?? 0
  for (let i = 0; i < out.length; i++) Number.isNaN(out[i]) ? (out[i] = last) : (last = out[i])
  return out
}
/** Médiane glissante sur 55 cm : elle efface les miettes sans arrondir les angles. */
function smooth(v: number[]) {
  const r = 5
  return v.map((_, i) => {
    const near = v.slice(Math.max(0, i - r), i + r + 1).sort((a, b) => a - b)
    return near[near.length >> 1]
  })
}

/** Douglas-Peucker, puis les lignes presque horizontales ou verticales le deviennent. */
function straighten(points: Point[]): Point[] {
  const keep = new Set([0, points.length - 1])
  const split = (a: number, b: number) => {
    let [worst, at] = [FLAT, -1]
    const [p, q] = [points[a], points[b]]
    const len = Math.hypot(q.x - p.x, q.y - p.y) || 1
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((q.x - p.x) * (points[i].y - p.y) - (q.y - p.y) * (points[i].x - p.x)) / len
      if (d > worst) [worst, at] = [d, i]
    }
    if (at < 0) return
    keep.add(at)
    split(a, at)
    split(at, b)
  }
  split(0, points.length - 1)
  const line = [...keep].sort((a, b) => a - b).map((i) => ({ ...points[i] }))
  for (let i = 0; i + 1 < line.length; i++) {
    const [p, q] = [line[i], line[i + 1]]
    const [dx, dy] = [q.x - p.x, q.y - p.y]
    if (Math.abs(dy) < Math.max(0.12, 0.035 * dx)) {
      const y = (p.y + q.y) / 2
      p.y = y
      q.y = y
    } else if (dx < 0.3 && Math.abs(dy) > 0.3) {
      const x = (p.x + q.x) / 2
      p.x = x
      q.x = x
    }
  }
  return line
}

/** Les linteaux et les appuis presque au même niveau y sont vraiment. */
function align(list: Area[]): Area[] {
  const level = (values: number[]) => {
    const groups: number[][] = []
    for (const v of [...values].sort((a, b) => a - b)) {
      const g = groups.at(-1)
      if (g && v - g[0] < ALIGNED) g.push(v)
      else groups.push([v])
    }
    return (v: number) => {
      const g = groups.find((x) => x.includes(v))!
      return g.reduce((a, b) => a + b, 0) / g.length
    }
  }
  const [tops, feet] = [level(list.map((o) => o.y)), level(list.map((o) => o.y + o.h))]
  return list.map((o) => ({ ...o, y: tops(o.y), h: feet(o.y + o.h) - tops(o.y) }))
}

/** Hauteur d'un profil en `x`. */
export function heightAt(line: Point[], x: number): number {
  const i = line.findIndex((p, n) => n + 1 < line.length && x >= p.x && x <= line[n + 1].x && line[n + 1].x > p.x)
  if (i < 0) return (x < line[0].x ? line[0] : line.at(-1)!).y
  const [a, b] = [line[i], line[i + 1]]
  return a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x)
}

type At = (x: number, y: number) => Point
/** Un élément du projet, en mètres du mur. */
export interface Added extends Area {
  name: string
  roof: boolean
}

/** Dessine la façade. Ce que le projet change est en bleu. */
export function drawOutline(page: PDFPage, { top, eave, openings }: Outline, wall: Wall, at: At, added: Added[], newRoof: boolean) {
  const path = (points: Point[]) => {
    const d = points.map((p, i) => {
      const q = at(p.x, p.y)
      return `${i ? 'L' : 'M'}${q.x.toFixed(2)} ${(-q.y).toFixed(2)}`
    })
    return `${d.join('')}z`
  }
  const shape = (points: Point[], o: { fill?: typeof INK; line?: typeof INK; width?: number }) =>
    page.drawSvgPath(path(points), { x: 0, y: 0, ...(o.fill && { color: o.fill }), ...(o.line && { borderColor: o.line, borderWidth: o.width ?? 0.8 }) })
  const rect = (a: Area, o: Parameters<typeof shape>[1]) => shape([{ x: a.x, y: a.y }, { x: a.x + a.w, y: a.y }, { x: a.x + a.w, y: a.y + a.h }, { x: a.x, y: a.y + a.h }], o)
  const line = (x0: number, y0: number, x1: number, y1: number, color: typeof INK, thickness: number) => page.drawLine({ start: at(x0, y0), end: at(x1, y1), color, thickness })

  shape([...eave, { x: wall.w, y: wall.h }, { x: 0, y: wall.h }], { fill: WHITE, line: INK, width: 1.1 })
  const roof = [...top, ...eave.toReversed()]
  if (top.some((p) => heightAt(eave, p.x) - p.y > 0.2)) {
    shape(roof, { fill: newRoof ? hex('#e3edf6') : hex('#f1f3f4') })
    // Hachures de couverture, seulement entre le faîtage et la gouttière.
    const from = Math.min(...top.map((p) => p.y))
    const to = Math.max(...eave.map((p) => p.y))
    for (let y = from + 0.22; y < to; y += 0.22) {
      let start: number | null = null
      for (let x = 0; x <= wall.w + 0.05; x += 0.05) {
        const inside = x <= wall.w && y > heightAt(top, x) + 0.04 && y < heightAt(eave, x) - 0.04
        if (inside && start === null) start = x
        if (!inside && start !== null) {
          if (x - start > 0.15) line(start, y, x - 0.05, y, newRoof ? BLUE : SOFT, 0.25)
          start = null
        }
      }
    }
    shape(roof, { line: newRoof ? BLUE : INK, width: 1.1 })
  }
  const covered = (o: Area) => added.some((a) => a.x < o.x + o.w - 0.1 && a.x + a.w > o.x + 0.1 && a.y < o.y + o.h - 0.1 && a.y + a.h > o.y + 0.1)
  for (const o of openings) if (!covered(o)) opening(o, o.kind, INK)
  for (const a of added) opening(a, a.roof ? 'toit' : /garage/i.test(a.name) && !/battant/i.test(a.name) ? 'garage' : wall.h - a.y - a.h < 0.45 ? 'porte' : 'fenetre', BLUE)

  /** Une ouverture, avec le dessin qui la fait reconnaître. */
  function opening(o: Area, kind: 'porte' | 'fenetre' | 'toit' | 'garage', color: typeof INK) {
    const blue = color === BLUE
    const thin = 0.4
    rect(o, { fill: blue ? hex('#e3edf6') : WHITE, line: color, width: blue ? 1.3 : 0.9 })
    const inner = { x: o.x + 0.07, y: o.y + 0.07, w: o.w - 0.14, h: o.h - (kind === 'fenetre' || kind === 'toit' ? 0.14 : 0.07) }
    if (inner.w < 0.15 || inner.h < 0.15) return
    if (kind === 'garage') {
      for (let n = 1; n < 4; n++) line(o.x, o.y + (n * o.h) / 4, o.x + o.w, o.y + (n * o.h) / 4, color, thin)
      return
    }
    rect(inner, { line: color, width: thin })
    if (kind === 'toit') return
    const leaves = o.w > 1.9 && kind === 'fenetre' ? 3 : o.w > 0.95 ? 2 : 1
    for (let n = 1; n < leaves; n++) line(inner.x + (n * inner.w) / leaves, inner.y, inner.x + (n * inner.w) / leaves, inner.y + inner.h, color, 0.6)
    if (kind === 'fenetre') line(o.x - 0.05, o.y + o.h + 0.05, o.x + o.w + 0.05, o.y + o.h + 0.05, color, 0.7)
  }
  // Le sol dépasse de part et d'autre, comme sur un plan.
  line(-0.35, wall.h, wall.w + 0.35, wall.h, INK, 1.8)
}
