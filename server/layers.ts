import fs from 'node:fs/promises'
import sharp from 'sharp'
import { CODE_STEP, partsOf, ZONES, zoneCode, type Layer, type Look, type Picture, type Placement, type Project, type View, type Zone } from '../shared/types.ts'
import { around, widen, type Box, type Quad } from '../shared/plan.ts'
import { repaintAll, tintKey } from '../shared/tint.ts'
import { blobs } from '../shared/wall.ts'
import { filePath, newId } from './store.ts'
import { inside } from './warp.ts'

/** Le calque en mémoire : un octet par pixel, le code de sa zone (0 : ne pas toucher). */
type Codes = Uint8Array

interface Size {
  width: number
  height: number
}

type Color = [code: number, r: number, g: number, b: number]
/** Le bas de mur ne se devine pas : il se dessine, ou se reprend d'une autre photo. */
const BASE: Color = [zoneCode('soubassement'), 0, 255, 255]
/** Couleurs demandées à Codex pour le repérage. */
const SEGMENTS: Color[] = [
  [0, 0, 0, 0],
  [zoneCode('mur'), 255, 0, 0],
  [zoneCode('toit'), 0, 0, 255],
  [zoneCode('menuiserie'), 0, 255, 0],
  [zoneCode('sol'), 255, 255, 0],
]

/** Transforme l'image en aplats de couleur produite par Codex en calque propre. */
export async function codesFromSegments(image: Buffer, { width, height }: Size, base = false): Promise<Codes> {
  const colors = base ? [...SEGMENTS, BASE] : SEGMENTS
  const { data, info } = await sharp(image).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  const n = info.width * info.height
  const small = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    let best = Infinity
    for (const [code, r, g, b] of colors) {
      const d = (data[i * 3] - r) ** 2 + (data[i * 3 + 1] - g) ** 2 + (data[i * 3 + 2] - b) ** 2
      if (d < best) {
        best = d
        small[i] = code
      }
    }
  }
  dropSpecks(small, info.width, info.height, Math.round(n * 0.00012))
  // Déborde un peu sous les gouttières et contre les encadrements : sans cela, un filet de l'ancien mur reste visible.
  const grown = grow(small, info.width, info.height, Math.max(1, Math.round(info.width / 480)))
  const codes = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    const row = Math.min(info.height - 1, Math.floor(((y + 0.5) * info.height) / height)) * info.width
    for (let x = 0; x < width; x++) codes[y * width + x] = grown[row + Math.min(info.width - 1, Math.floor(((x + 0.5) * info.width) / width))]
  }
  return codes
}

/** Efface les miettes : les taches d'une même zone trop petites pour être un vrai morceau de mur. */
function dropSpecks(codes: Codes, w: number, h: number, min: number) {
  const seen = new Uint8Array(codes.length)
  const stack: number[] = []
  for (let start = 0; start < codes.length; start++) {
    if (seen[start] || !codes[start]) continue
    const code = codes[start]
    const blob = [start]
    stack.push(start)
    seen[start] = 1
    while (stack.length) {
      const i = stack.pop()!
      const x = i % w
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= w * h || seen[j] || codes[j] !== code) continue
        seen[j] = 1
        stack.push(j)
        blob.push(j)
      }
    }
    if (blob.length < min) for (const i of blob) codes[i] = 0
  }
}

/** Étend chaque zone de quelques pixels, seulement sur ce qui n'appartient à aucune zone. */
function grow(codes: Codes, w: number, h: number, steps: number): Codes {
  let cur = codes
  for (let s = 0; s < steps; s++) {
    const next = cur.slice()
    for (let i = 0; i < cur.length; i++) {
      if (cur[i]) continue
      const x = i % w
      next[i] = (x > 0 && cur[i - 1]) || (x < w - 1 && cur[i + 1]) || (i >= w && cur[i - w]) || (i < w * (h - 1) && cur[i + w]) || 0
    }
    cur = next
  }
  return cur
}

/** Calque envoyé par l'interface : une image en gris, à la taille de l'image de travail. */
export async function codesFromUpload(input: Buffer, size: Size): Promise<Codes> {
  const { data } = await sharp(input).removeAlpha().extractChannel(0).resize(size.width, size.height, { fit: 'fill', kernel: 'nearest' }).raw().toBuffer({ resolveWithObject: true })
  return Uint8Array.from(data, (v) => Math.min(ZONES.length, Math.round(v / CODE_STEP)))
}

export async function writeLayer(projectId: string, codes: Codes, size: Size): Promise<Pick<Layer, 'file' | 'shares'>> {
  const count = new Array<number>(ZONES.length + 1).fill(0)
  for (const c of codes) count[c]++
  const shares: Layer['shares'] = {}
  for (const z of ZONES) if (count[zoneCode(z)]) shares[z] = count[zoneCode(z)] / codes.length
  const file = `${newId()}-calque.png`
  await sharp(codes.map((c) => c * CODE_STEP), { raw: { ...size, channels: 1 } }).png().toFile(filePath(projectId, file))
  return { file, shares }
}

export async function readCodes(projectId: string, file: string, size: Size): Promise<Codes> {
  const data = await sharp(filePath(projectId, file)).extractChannel(0).resize(size.width, size.height, { fit: 'fill', kernel: 'nearest' }).raw().toBuffer()
  return data.map((v) => Math.round(v / CODE_STEP))
}

/** Le masque d'une zone, en noir et blanc, pour montrer à Codex où travailler. */
export async function zoneMask(projectId: string, layer: Layer, zone: Zone, base: Picture): Promise<Buffer> {
  const code = zoneCode(zone)
  const codes = await readCodes(projectId, layer.file!, base)
  return sharp(codes.map((c) => (c === code ? 255 : 0)), { raw: { width: base.width, height: base.height, channels: 1 } }).png().toBuffer()
}

/** Le calque en aplats de couleur, comme Codex les dessine : un modèle à suivre pour une photo prise d'un autre angle. */
export async function segmentsOf(projectId: string, layer: Layer, { width, height }: Picture): Promise<Buffer> {
  const codes = await readCodes(projectId, layer.file!, { width, height })
  const data = Buffer.alloc(codes.length * 3)
  const colors = new Map([...SEGMENTS, BASE].map(([code, ...rgb]) => [code, rgb]))
  codes.forEach((c, i) => data.set(colors.get(c)!, i * 3))
  return sharp(data, { raw: { width, height, channels: 3 } }).png().toBuffer()
}

/** Masque dessiné à la main (« corriger seulement ici »), enregistré tel quel. */
export async function writeArea(projectId: string, input: Buffer, size: Size): Promise<string> {
  const codes = await codesFromUpload(input, size)
  if (!codes.some(Boolean)) throw new Error("Aucun endroit n'est marqué sur l'image.")
  const file = `${newId()}-endroit.png`
  await sharp(codes.map((c) => (c ? 255 : 0)), { raw: { width: size.width, height: size.height, channels: 1 } }).png().toFile(filePath(projectId, file))
  return file
}

const pixels = (input: string | Buffer, { width, height }: Size) =>
  sharp(input).resize(width, height, { fit: 'fill' }).removeAlpha().toColourspace('srgb').raw().toBuffer()

function blend(under: Buffer, over: Buffer, alpha: Uint8Array | Buffer) {
  for (let i = 0; i < alpha.length; i++) {
    const a = alpha[i]
    if (!a) continue
    for (let c = i * 3; c < i * 3 + 3; c++) under[c] = a === 255 ? over[c] : Math.round((over[c] * a + under[c] * (255 - a)) / 255)
  }
}

const jpeg = (raw: Buffer, { width, height }: Size) =>
  sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 93, chromaSubsampling: '4:4:4' }).toBuffer()

/** Un morceau d'image, en fractions de sa taille : il vaut pour toutes les images de la même façade. */
export interface Frame {
  left: number
  top: number
  width: number
  height: number
}

/**
 * Le cadre à envoyer pour changer un endroit : lui, et assez d'alentours pour comprendre la scène. Sur une photo large,
 * une fenêtre ne fait que quelques dizaines de pixels : vue de si loin, l'IA la laisse telle quelle.
 */
export async function frameAround(area: string): Promise<Frame> {
  const { data, info: { width: W, height: H } } = await sharp(area).extractChannel(0).raw().toBuffer({ resolveWithObject: true })
  let [x1, y1, x2, y2] = [W, H, 0, 0]
  for (let i = 0; i < data.length; i++) {
    if (data[i] < 128) continue
    const [x, y] = [i % W, Math.floor(i / W)]
    x1 = Math.min(x1, x); x2 = Math.max(x2, x + 1); y1 = Math.min(y1, y); y2 = Math.max(y2, y + 1)
  }
  const least = Math.min(W, H) / 2
  let [w, h] = [Math.max(least, (x2 - x1) * 3), Math.max(least, (y2 - y1) * 3)]
  // Les formats que l'IA sait rendre.
  w = Math.min(W, Math.max(w, h / 1.5))
  h = Math.min(H, Math.max(h, w / 1.5))
  const [left, top] = [Math.min(W - w, Math.max(0, (x1 + x2 - w) / 2)), Math.min(H - h, Math.max(0, (y1 + y2 - h) / 2))]
  return { left: left / W, top: top / H, width: w / W, height: h / H }
}

const boxOf = (f: Frame, { width: W, height: H }: Size) => {
  const [left, top] = [Math.round(f.left * W), Math.round(f.top * H)]
  return { left, top, width: Math.min(W - left, Math.round(f.width * W)), height: Math.min(H - top, Math.round(f.height * H)) }
}

/** L'image vue de près, agrandie. */
export async function closeUp(source: string | Buffer, frame: Frame, side: number): Promise<Buffer> {
  const { width, height } = await sharp(source).metadata()
  const cut = await sharp(source).extract(boxOf(frame, { width, height })).png().toBuffer()
  return sharp(cut).resize(side, side, { fit: 'inside' }).png().toBuffer()
}

/** Remet à sa place, dans l'image entière, un morceau repris de près. */
export async function putBack(whole: string, piece: Buffer, frame: Frame, size: Size): Promise<Buffer> {
  const { left, top, ...inner } = boxOf(frame, size)
  const part = await sharp(await pixels(piece, inner), { raw: { ...inner, channels: 3 } }).png().toBuffer()
  return sharp(await pixels(whole, size), { raw: { width: size.width, height: size.height, channels: 3 } }).composite([{ input: part, left, top }]).png().toBuffer()
}

/** Vrai si l'IA a rendu l'endroit marqué comme il était. Une image redessinée sans changement s'écarte de 3 en moyenne. */
export async function isUntouched(before: Buffer, after: Buffer, area: Buffer): Promise<boolean> {
  const { small, gap } = await compare(before, after, await sharp(before).metadata())
  const spot = await sharp(area).resize(small.width, small.height, { fit: 'fill' }).extractChannel(0).raw().toBuffer()
  const inside = gap.filter((_, i) => spot[i] > 127).sort((x, y) => x - y)
  return inside[inside.length >> 1] < 6 && inside[Math.floor(inside.length * 0.95)] <= 20
}

/** Garde l'image `before` partout, sauf à l'endroit marqué, où passe `after`. */
export async function mergeInArea(before: string, after: Buffer, area: string, size: Size): Promise<Buffer> {
  const [under, over, alpha] = await Promise.all([
    pixels(before, size), pixels(after, size),
    // Un bord fondu cache la reprise.
    sharp(area).resize(size.width, size.height, { fit: 'fill' }).extractChannel(0).blur(Math.max(1, size.width / 300)).raw().toBuffer(),
  ])
  blend(under, over, alpha)
  return jpeg(under, size)
}

/** Un endroit qui change (`place`), et jusqu'où ce changement peut déborder : une ombre, un volet rabattu (`reach`). */
interface Spot {
  place: Quad
  reach: Quad
}
/** Marge autour d'un élément ajouté, en mètres. */
const SURROUND = 0.22
export const spotOf = ({ quad, w, h }: Placement): Spot => ({ place: widen(quad, w, h, 0.3), reach: widen(quad, w, h, 1.5, 3) })
export const spotAround = (b: Box): Spot => ({ place: around(b, 0.08), reach: around(b, 0.8) })

/** Le masque des endroits trouvés par l'IA, comme si on les avait entourés à la main. */
export async function maskOf(boxes: Box[], { width, height }: Size): Promise<Buffer> {
  const masks = await Promise.all(boxes.map((b) => inside(around(b, 0.08), { width, height })))
  return sharp(masks.reduce((sum, one) => sum.map((c, i) => c | one[i])).map((c) => c * 255), { raw: { width, height, channels: 1 } }).png().toBuffer()
}

/** Ce qui a vraiment changé entre deux images, repéré en petit et en flou : le grain et les écarts d'un pixel ne comptent pas. */
async function compare(before: string | Buffer, after: Buffer, size: Size) {
  const small = { width: 500, height: Math.max(1, Math.round((500 * size.height) / size.width)) }
  const soft = (x: string | Buffer) => sharp(x).resize(small.width, small.height, { fit: 'fill' }).removeAlpha().toColourspace('srgb').blur(2).raw().toBuffer()
  const [a, b] = await Promise.all([soft(before), soft(after)])
  const n = small.width * small.height
  // Un léger changement de teinte sur toute l'image n'est pas une retouche : on l'ôte avant de comparer.
  const shift = [0, 1, 2].map((c) => {
    const d = Array.from({ length: n }, (_, i) => b[i * 3 + c] - a[i * 3 + c]).sort((x, y) => x - y)
    return d[n >> 1]
  })
  const gap = Array.from({ length: n }, (_, i) => Math.max(...[0, 1, 2].map((c) => Math.abs(b[i * 3 + c] - a[i * 3 + c] - shift[c]))))
  return { small, gap, changed: Uint8Array.from(gap, (d) => +(d > 20)) }
}

/**
 * Codex redessine toute l'image, même pour un détail. On repère ce qui a vraiment changé, et la
 * vraie photo revient partout ailleurs. Quand on sait où regarder (`spots`) : cet endroit, et ce qui
 * change en continu autour de lui (une plante enlevée de devant, une ombre).
 */
export async function mergeChanges(before: string, after: Buffer, size: Size, spots?: Spot[]): Promise<Buffer> {
  const found = await compare(before, after, size)
  const { small } = found
  let changed: Uint8Array = found.changed
  const count = changed.reduce((sum, c) => sum + c, 0)
  dropSpecks(changed, small.width, small.height, 25)
  if (spots) {
    const all = async (quads: Quad[]) => (await Promise.all(quads.map((q) => inside(q, small)))).reduce((sum, one) => sum.map((c, i) => c | one[i]))
    const [place, reach] = await Promise.all([all(spots.map((s) => s.place)), all(spots.map((s) => s.reach))])
    changed = spread(place, changed.map((c, i) => c & reach[i]), small.width, small.height)
  } else if (!changed.some(Boolean) || count > changed.length * 0.6) {
    // Rien de net, ou presque tout : la retouche est diffuse (ciel, lumière), on garde l'image entière.
    return jpeg(await pixels(after, size), size)
  }
  const wide = grow(changed, small.width, small.height, spots ? 4 : 9)
  const mask = await sharp(wide.map((c) => (c ? 255 : 0)), { raw: { ...small, channels: 1 } }).blur(3).extractChannel(0).png().toBuffer()
  const [under, over, alpha] = await Promise.all([
    pixels(before, size), pixels(after, size),
    sharp(mask).resize(size.width, size.height, { fit: 'fill' }).extractChannel(0).raw().toBuffer(),
  ])
  blend(under, over, alpha)
  return jpeg(under, size)
}

/** Part de `from` et gagne de proche en proche tout ce que `open` autorise. */
function spread(from: Uint8Array, open: Uint8Array, w: number, h: number): Uint8Array {
  const out = from.slice()
  const stack = Array.from(from.keys()).filter((i) => from[i])
  while (stack.length) {
    const i = stack.pop()!
    const x = i % w
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
      if (j < 0 || j >= w * h || out[j] || !open[j]) continue
      out[j] = 1
      stack.push(j)
    }
  }
  return out
}

/**
 * Le calque d'une photo où l'on vient d'ajouter un élément : lui et son encadrement ne se recouvrent pas.
 * `drawn` : là où l'IA l'a vraiment dessiné.
 */
export async function layerAround(projectId: string, from: Layer, picture: Picture, element: Placement, drawn: Pick<Placement, 'quad' | 'w' | 'h'>): Promise<Layer> {
  // Sans encadrement, le bord se repère moins bien, et une fenêtre de toit penche avec la pente : on prend large.
  const holes = element.surround ? [widen(drawn.quad, drawn.w, drawn.h, SURROUND)] : [drawn, element].map((e) => widen(e.quad, e.w, e.h, 0.12))
  const [codes, ...masks] = await Promise.all([readCodes(projectId, from.file!, picture), ...holes.map((q) => inside(q, picture))])
  const next = await writeLayer(projectId, codes.map((c, i) => (masks.some((m) => m[i]) ? 0 : c)), picture)
  return { ...from, ...next, id: newId(), pictureId: picture.id, status: 'done', error: undefined }
}

/**
 * Le calque après avoir enlevé quelque chose (une lucarne, une voiture). Là où la photo a changé, chaque ligne reprend la zone
 * visible à gauche ou à droite, la plus proche : le toit se referme, la gouttière continue, le mur reprend dessous.
 */
export async function layerWithout(projectId: string, from: Layer, before: string, picture: Picture): Promise<Layer> {
  const { width, height } = picture
  const small = { width: 500, height: Math.max(1, Math.round((500 * height) / width)) }
  const soft = (file: string) => sharp(file).resize(small.width, small.height, { fit: 'fill' }).removeAlpha().toColourspace('srgb').blur(1).raw().toBuffer()
  const [a, b, codes, fewer] = await Promise.all([
    soft(before), soft(filePath(projectId, picture.file)), readCodes(projectId, from.file!, picture), readCodes(projectId, from.file!, small),
  ])
  const changed: Codes = Uint8Array.from({ length: small.width * small.height }, (_, i) => Number([0, 1, 2].some((c) => Math.abs(a[i * 3 + c] - b[i * 3 + c]) > 12)))
  const joinery = zoneCode('menuiserie')
  // Codex touche souvent un peu à côté : une porte seulement retouchée reste une porte.
  const gone = blobs({ ...small, codes: fewer }, joinery).flatMap(({ size, x0, y0, x1, y1 }) => {
    let hit = 0
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) hit += Number(fewer[y * small.width + x] === joinery && changed[y * small.width + x])
    const [w, h] = [x1 - x0, y1 - y0]
    return size >= 12 && hit > size * 0.7 ? [{ x0: x0 - w * 0.6, x1: x1 + w * 0.6, y0: y0 - h * 0.6, y1: y1 + h * 0.2 }] : []
  })
  const open = grow(changed, small.width, small.height, 4)
  if (gone.length) {
    for (let i = 0; i < open.length; i++) {
      const [x, y] = [i % small.width, Math.floor(i / small.width)]
      if (!gone.some((g) => x >= g.x0 && x < g.x1 && y >= g.y0 && y < g.y1)) open[i] = 0
    }
  } else {
    // Un objet devant la maison : seul le plus gros changement compte.
    dropSpecks(open, small.width, small.height, Math.max(0, ...blobs({ ...small, codes: open }, 1).map((x) => x.size)))
  }
  const inHole = (x: number, y: number) => open[Math.min(small.height - 1, Math.floor((y * small.height) / height)) * small.width + Math.min(small.width - 1, Math.floor((x * small.width) / width))]
  const next = Uint8Array.from(codes)
  const look = Math.round(width / 100)
  for (let y = 0; y < height; y++) {
    /** La zone la plus présente juste à côté du trou. Une fenêtre voisine ne s'étend pas. */
    const beside = (x: number, step: number) => {
      const votes = new Map<number, number>()
      for (let k = 0; k < look; k++) {
        const at = x + k * step
        if (at < 0 || at >= width) break
        const code = codes[y * width + at]
        if (code !== joinery) votes.set(code, (votes.get(code) ?? 0) + 1)
      }
      return [...votes].sort((p, q) => q[1] - p[1])[0]?.[0]
    }
    for (let x = 0; x < width; x++) {
      if (!inHole(x, y)) continue
      let end = x
      while (end < width && inHole(end, y)) end++
      const [left, right] = [beside(x - 1, -1), beside(end, 1)]
      for (let i = x; i < end; i++) {
        const code = codes[y * width + i]
        if (code && (code !== joinery || !gone.length)) continue
        next[y * width + i] = (i - x < end - i ? (left ?? right) : (right ?? left)) ?? code
      }
      x = end
    }
  }
  return { ...from, ...(await writeLayer(projectId, next, picture)), id: newId(), pictureId: picture.id, status: 'done', error: undefined }
}

const cache = new Map<string, Promise<Buffer>>()
const CACHE = 60

/**
 * L'image montrée : la vraie photo, et sur chaque zone du calque le rendu ou la teinte choisis. Aucun appel à Codex.
 * Sans calque, on ne peut montrer qu'un rendu, en entier.
 */
export function compose(p: Project, view: View, base: Picture, look: Look, side = 2048): Promise<Buffer> {
  const layer = view.layers.find((l) => l.pictureId === base.id && l.file)
  const parts = partsOf(p, view, base, look)
  const used = parts.flatMap(({ zone, render }) => (render ? [{ zone, render }] : []))
  const key = [p.id, base.id, side, layer?.file, ...parts.map((x) => `${x.zone}:${x.render?.picture.id ?? ''}:${x.tint ? tintKey(x.tint) : ''}`)].join('|')
  const hit = cache.get(key)
  if (hit) {
    cache.delete(key)
    cache.set(key, hit)
    return hit
  }
  const work = (async () => {
    const s = Math.min(1, side / Math.max(base.width, base.height))
    const size = { width: Math.round(base.width * s), height: Math.round(base.height * s) }
    const under = await pixels(filePath(p.id, base.file), size)
    if (layer?.file && parts.length) {
      const codes = await readCodes(p.id, layer.file, size)
      for (const { zone, render } of used) {
        const code = zoneCode(zone)
        const mask = codes.map((c) => (c === code ? 255 : 0))
        const [over, alpha] = await Promise.all([
          pixels(filePath(p.id, render.picture.file), size),
          sharp(mask, { raw: { ...size, channels: 1 } }).blur(Math.max(0.5, size.width / 1700)).extractChannel(0).raw().toBuffer(),
        ])
        blend(under, over, alpha)
      }
      repaintAll({ data: under, channels: 3 }, codes, size.width, size.height, Object.fromEntries(parts.flatMap((x) => (x.tint ? [[x.zone, x.tint]] : []))))
    } else if (used.length) {
      return jpeg(await pixels(filePath(p.id, used[0].render.picture.file), size), size)
    }
    return jpeg(under, size)
  })()
  cache.set(key, work)
  work.catch(() => cache.delete(key))
  if (cache.size > CACHE) cache.delete(cache.keys().next().value!)
  return work
}

/** Reprend le calque d'une image pour une autre au cadrage identique (photo retouchée). */
export async function copyLayer(projectId: string, from: Layer, pictureId: string): Promise<Layer> {
  const file = `${newId()}-calque.png`
  await fs.copyFile(filePath(projectId, from.file!), filePath(projectId, file))
  return { ...from, id: newId(), pictureId, file, status: 'done', error: undefined }
}
