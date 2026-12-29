import sharp, { type Sharp } from 'sharp'
import { apply, box, invert, plane, project, scaled, type Matrix, type Quad } from '../shared/plan.ts'
import type { Wall } from '../shared/types.ts'

interface Raw {
  data: Buffer
  width: number
  height: number
}

const read = async (img: Sharp): Promise<Raw> => {
  const { data, info } = await img.removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}
const write = ({ data, width, height }: Raw) => sharp(data, { raw: { width, height, channels: 3 } }).jpeg({ quality: 93, chromaSubsampling: '4:4:4' }).toBuffer()

/** Remplit dans `out` le quadrilatère `zone` avec les pixels de `from`, que `m` va chercher. */
function warp(out: Raw, zone: Quad, from: Raw, m: Matrix) {
  const [xs, ys] = [zone.map((p) => p.x), zone.map((p) => p.y)]
  for (let y = Math.max(0, Math.floor(Math.min(...ys))); y < Math.min(out.height, Math.max(...ys)); y++) {
    for (let x = Math.max(0, Math.floor(Math.min(...xs))); x < Math.min(out.width, Math.max(...xs)); x++) {
      const p = apply(m, { x: x + 0.5, y: y + 0.5 })
      if (!(p.x >= 0 && p.y >= 0 && p.x < from.width && p.y < from.height)) continue
      const [fx, fy] = [Math.max(0, p.x - 0.5), Math.max(0, p.y - 0.5)]
      const [x0, y0] = [Math.floor(fx), Math.floor(fy)]
      const [x1, y1] = [Math.min(from.width - 1, x0 + 1), Math.min(from.height - 1, y0 + 1)]
      const [u, v] = [fx - x0, fy - y0]
      for (let c = 0; c < 3; c++) {
        const at = (px: number, py: number) => from.data[(py * from.width + px) * 3 + c]
        out.data[(y * out.width + x) * 3 + c] = (at(x0, y0) * (1 - u) + at(x1, y0) * u) * (1 - v) + (at(x0, y1) * (1 - u) + at(x1, y1) * u) * v
      }
    }
  }
}

/** Colle un modèle détouré sur la photo, à sa place et en perspective : l'IA n'a plus qu'à l'intégrer. */
export async function collage(photo: string, model: string, quad: Quad): Promise<Buffer> {
  const out = await read(sharp(photo))
  const q = scaled(quad, out.width, out.height)
  const span = (k: 'x' | 'y') => Math.max(...q.map((p) => p[k])) - Math.min(...q.map((p) => p[k]))
  // Réduit d'abord à la taille voulue, sinon les détails fins scintillent.
  const from = await read(sharp(model).resize(Math.max(8, Math.ceil(span('x'))), Math.max(8, Math.ceil(span('y'))), { fit: 'fill' }))
  warp(out, q, from, invert(plane(q, from.width, from.height)))
  return write(out)
}

/** Redresse et recadre un objet pris en photo, à partir de ses quatre coins. */
export async function cutOut(photo: string, quad: Quad, ratio: number): Promise<Buffer> {
  const from = await read(sharp(photo))
  const [width, height] = ratio > 1 ? [1000, Math.round(1000 / ratio)] : [Math.round(1000 * ratio), 1000]
  const out = { data: Buffer.alloc(width * height * 3), width, height }
  warp(out, box(0, 0, width, height), from, plane(scaled(quad, from.width, from.height), width, height))
  return write(out)
}

/** Redresse un pan de mur entier, à `density` pixels par mètre. `area` : le rectangle à montrer, en mètres du mur. */
export async function straighten(image: string | Buffer, wall: Wall, area: { x: number; y: number; w: number; h: number }, density: number): Promise<Buffer> {
  const from = await read(sharp(image))
  const [width, height] = [Math.round(area.w * density), Math.round(area.h * density)]
  // Ce qui sort de la photo reste blanc, comme le papier.
  const out = { width, height, data: Buffer.alloc(width * height * 3, 255) }
  const corners = project(plane(scaled(wall.quad, from.width, from.height), wall.w, wall.h), box(area.x, area.y, area.x + area.w, area.y + area.h))
  warp(out, box(0, 0, width, height), from, plane(corners, width, height))
  return write(out)
}

const polygon = (quad: Quad, { width, height }: { width: number; height: number }, fill: string, stroke = '') =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><polygon points="${scaled(quad, width, height).map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}" fill="${fill}" ${stroke && `stroke="${stroke}" stroke-width="${width / 200}"`}/></svg>`)

/** Sans modèle détouré : un simple aplat montre à l'IA la place exacte. */
export async function markPlace(photo: string, quad: Quad): Promise<Buffer> {
  const { width, height } = await sharp(photo).metadata()
  return sharp(photo).composite([{ input: polygon(quad, { width, height }, '#ff00ff') }]).jpeg({ quality: 93 }).toBuffer()
}

/** Entoure un élément déjà posé, pour montrer à l'IA de quoi on parle. */
export async function outlined(photo: string, quad: Quad): Promise<Buffer> {
  const { width, height } = await sharp(photo).metadata()
  return sharp(photo).composite([{ input: polygon(quad, { width, height }, 'none', '#ff00ff') }]).jpeg({ quality: 93 }).toBuffer()
}

/** Un chiffre en traits droits, comme sur un réveil : le serveur n'a pas forcément de police de caractères. Dans un carré de 1 x 2. */
const DIGITS = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgedc', 'abc', 'abcdefg', 'abcdfg']
const STROKES: Record<string, string> = { a: 'M0 0H1', b: 'M1 0V1', c: 'M1 1V2', d: 'M0 2H1', e: 'M0 1V2', f: 'M0 0V1', g: 'M0 1H1' }

/** La photo où chaque pan est entouré et porte un numéro, pour en parler avec Codex. `ids` : le pan de chaque pixel, à la taille `size`. */
export async function numbered(photo: string, ids: Uint8Array, size: { width: number; height: number }, marks: { id: number; n: number; x: number; y: number }[]): Promise<Buffer> {
  const { width, height } = size
  const mine = new Set(marks.map((m) => m.id))
  const edge = Buffer.alloc(width * height * 4)
  const reach = Math.max(1, Math.round(width / 700))
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const id = ids[y * width + x]
      if (!mine.has(id)) continue
      const other = [[-reach, 0], [reach, 0], [0, -reach], [0, reach]].some(([dx, dy]) => ids[Math.min(height - 1, Math.max(0, y + dy)) * width + Math.min(width - 1, Math.max(0, x + dx))] !== id)
      if (other) edge.set([255, 0, 255, 255], (y * width + x) * 4)
    }
  }
  const tall = width / 45
  const labels = marks.map(({ n, x, y }) => {
    const digits = String(n).split('').map(Number)
    const wide = digits.length * 0.9 - 0.4
    const paths = digits.map((d, i) => [...DIGITS[d]].map((k) => `<path transform="translate(${i * 0.9} 0) scale(.5 .5)" d="${STROKES[k]}"/>`).join('')).join('')
    return `<g transform="translate(${x * width} ${y * height}) scale(${tall})"><circle r="1.05" fill="#000"/><g transform="translate(${-wide / 2} -.5)" stroke="#fff" stroke-width=".28" stroke-linecap="square" fill="none">${paths}</g></g>`
  })
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${labels.join('')}</svg>`)
  return sharp(photo).resize(width, height, { fit: 'fill' }).composite([{ input: edge, raw: { width, height, channels: 4 } }, { input: svg }]).jpeg({ quality: 92 }).toBuffer()
}

/** 1 dans le quadrilatère, 0 ailleurs. */
export async function inside(quad: Quad, size: { width: number; height: number }): Promise<Uint8Array> {
  const data = await sharp(polygon(quad, size, '#fff')).flatten({ background: '#000' }).extractChannel(0).raw().toBuffer()
  return Uint8Array.from(data, (v) => +(v > 127))
}

/** Pixels par mètre du mur redressé, et distance de recherche autour de la place demandée, en mètres. */
const DENSITY = 80
const SEARCH = 0.6
const MARGIN = SEARCH + 0.1
/** Épaisseur maximale d'un cadre de porte ou de fenêtre. */
const FRAME = 0.15

/**
 * L'IA décale parfois un peu l'élément, ou le rétrécit faute de place. On cherche où elle l'a vraiment
 * dessiné : sur le mur redressé, son cadre ajoute de longues lignes droites, là où les bords des pierres
 * s'annulent entre eux. `shift` : le plus grand écart avec la place demandée, en mètres.
 */
export async function locate(before: string | Buffer, after: string | Buffer, { quad, w, h }: { quad: Quad; w: number; h: number }): Promise<{ quad: Quad; w: number; h: number; shift: number }> {
  const [width, height] = [Math.round((w + 2 * MARGIN) * DENSITY), Math.round((h + 2 * MARGIN) * DENSITY)]
  const straighten = async (image: string | Buffer) => {
    const from = await read(sharp(image))
    const flat = { width, height, data: Buffer.alloc(width * height * 3) }
    const around = project(plane(scaled(quad, from.width, from.height), w, h), box(-MARGIN, -MARGIN, w + MARGIN, h + MARGIN))
    warp(flat, box(0, 0, width, height), from, plane(around, width, height))
    return flat.data
  }
  const [old, now] = await Promise.all([straighten(before), straighten(after)])

  /** Force de la ligne nouvelle qui passe en `at` (en mètres), verticale ou horizontale, le long de l'élément. */
  const line = (vertical: boolean, at: number, length: number) => {
    const c = Math.round((at + MARGIN) * DENSITY)
    const [start, end] = [0.2, 0.8].map((x) => Math.round((x * length + MARGIN) * DENSITY))
    const sum = [0, 0, 0]
    for (let k = start; k < end; k++) {
      const [a, b] = (vertical ? [k * width + c - 2, k * width + c + 2] : [(c - 2) * width + k, (c + 2) * width + k]).map((x) => x * 3)
      for (let i = 0; i < 3; i++) sum[i] += now[b + i] - now[a + i] - (old[b + i] - old[a + i])
    }
    return Math.max(...sum.map(Math.abs)) / (end - start)
  }
  /** La ligne la plus nette, ou celle qui la suit de peu vers l'extérieur : le cadre plutôt que le bord de son vitrage. */
  const edge = (vertical: boolean, expected: number, out: 1 | -1, length: number) => {
    const reach = Math.min(SEARCH, 0.4 * (vertical ? w : h))
    const tried = Array.from({ length: Math.round(2 * reach * DENSITY) + 1 }, (_, i) => {
      const d = out * (reach - i / DENSITY)
      return { at: expected + d, force: line(vertical, expected + d, length) * Math.exp(-((d / 0.5) ** 2)) }
    })
    const strongest = (list: typeof tried) => list.reduce((a, t) => (t.force > a.force ? t : a))
    const best = strongest(tried)
    if (best.force < 8) return expected
    const n = tried.indexOf(best)
    const from = Math.max(0, n - Math.round(FRAME * DENSITY))
    const first = tried.slice(from, n + 1).findIndex((t) => t.force >= 0.6 * best.force) + from
    return strongest(tried.slice(first, first + 5)).at
  }
  const [x0, x1] = [edge(true, 0, -1, h), edge(true, w, 1, h)]
  const [y0, y1] = [edge(false, 0, -1, w), edge(false, h, 1, w)]
  if (!(x1 - x0 > 0.5 * w && y1 - y0 > 0.5 * h)) return { quad, w, h, shift: 0 }
  return { quad: project(plane(quad, w, h), box(x0, y0, x1, y1)), w: x1 - x0, h: y1 - y0, shift: Math.max(...[x0, x1 - w, y0, y1 - h].map(Math.abs)) }
}
