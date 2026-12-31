import fs from 'node:fs/promises'
import sharp from 'sharp'
import { codeFrom, partsOf, ZONES, zoneCode, type Layer, type Look, type Picture, type Placement, type Project, type View, type Zone } from '../shared/types.ts'
import { carry, tidy } from '../shared/looks.ts'
import { codeOf, fromPixels, group, isNumbered, label, level, listPans, originsOf, toPixels, type Pans } from '../shared/pans.ts'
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

type Rgb = readonly [number, number, number]
/**
 * Les couleurs demandées à Codex : une par mur et une par toiture, sinon deux bâtiments qui se touchent ne feraient qu'une tache.
 * Les prompts les nomment (`SEGMENT_COLORS`) : changer les deux ensemble. Aucune n'est la version sombre d'une autre, car
 * c'est ce que donne un bord flou contre du noir. Dans une pièce, certaines veulent dire autre chose : voir `INDOORS`.
 */
const PALETTE: { zone: Zone; rgb: Rgb }[] = [
  { zone: 'mur', rgb: [255, 0, 0] },
  { zone: 'mur', rgb: [255, 0, 255] },
  { zone: 'mur', rgb: [255, 128, 0] },
  { zone: 'mur', rgb: [255, 128, 192] },
  { zone: 'mur', rgb: [200, 160, 255] },
  { zone: 'toit', rgb: [0, 0, 255] },
  { zone: 'toit', rgb: [0, 255, 255] },
  { zone: 'toit', rgb: [128, 0, 255] },
  { zone: 'toit', rgb: [96, 144, 192] },
  { zone: 'menuiserie', rgb: [0, 255, 0] },
  { zone: 'sol', rgb: [255, 255, 0] },
  // Le bas de mur ne se devine pas : il se dessine, ou se reprend d'une autre photo.
  { zone: 'soubassement', rgb: [255, 255, 255] },
]
/** Les couleurs d'une pièce : les cinq des murs, le premier bleu, le vert et le jaune. */
const INDOORS: Partial<Record<Zone, Zone>> = { mur: 'interieur', toit: 'plafond', menuiserie: 'boiserie', sol: 'plancher' }
const ROOM_PALETTE = PALETTE.flatMap((c, i) => {
  const zone = INDOORS[c.zone]
  return zone && (zone === 'interieur' || PALETTE.findIndex((x) => x.zone === c.zone) === i) ? [{ ...c, zone }] : []
})
/** Une couleur laissée telle quelle se retrouve par son rang. */
const paletteOf = (room?: boolean): typeof PALETTE => (room ? ROOM_PALETTE : PALETTE)
/** Au-delà de cet écart, la couleur n'est aucune des nôtres : c'est un bord flou, ses voisins décideront. */
const DOUBT = 75

/** Un mur coupé par une porte ou une plante reste un seul mur, si l'écart ne dépasse pas cette part de la largeur. */
const REACH = 0.1
/** Dans une pièce, un canapé ou une armoire en cache une bien plus grande part, et chaque mur a déjà sa couleur. */
const ROOM_REACH = 0.5
/** Chaque porte et chaque volet est à part. Un sol ou un plafond n'en font qu'un, même coupés en deux par un meuble. */
const reachOf = (zone: Zone, room: boolean) => (zone === 'menuiserie' || zone === 'boiserie' ? 0 : zone === 'plafond' || zone === 'plancher' ? 2 : room ? ROOM_REACH : REACH)

/** Transforme l'image en aplats de couleur produite par Codex en pans propres. `off` : les couleurs à laisser telles quelles. `room` : une pièce. */
export async function pansFromSegments(image: Buffer, { width, height }: Size, { base = false, off = [], room = false }: { base?: boolean; off?: number[]; room?: boolean } = {}): Promise<Pans> {
  const palette = paletteOf(room)
  const { data, info } = await sharp(image).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  const [w, h] = [info.width, info.height]
  const n = w * h
  const NONE = palette.length + 1
  const colors = palette.flatMap(({ zone, rgb }, k) => (zone === 'soubassement' && !base ? [] : [[k + 1, ...rgb]]))
  colors.push([NONE, 0, 0, 0])
  let keys = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    let best = DOUBT ** 2
    for (const [key, r, g, b] of colors) {
      const d = (data[i * 3] - r) ** 2 + (data[i * 3 + 1] - g) ** 2 + (data[i * 3 + 2] - b) ** 2
      if (d < best) {
        best = d
        keys[i] = key
      }
    }
  }
  keys = settle(keys, w, h, Math.round(n * 0.00012))
  for (let i = 0; i < n; i++) if (keys[i] === NONE) keys[i] = 0
  // Déborde un peu sous les gouttières et contre les encadrements : sans cela, un filet de l'ancien mur reste visible.
  const grown = grow(keys, w, h, Math.max(1, Math.round(w / 480)))
  const zoneOf = (key: number) => palette[key - 1].zone
  // Codex donne parfois la même couleur à deux bâtiments accolés : leur hauteur les distingue.
  const small = level(group(grown, { width: w, height: h }, (key) => zoneCode(zoneOf(key)), (key) => w * reachOf(zoneOf(key), room), (key) => off.includes(key - 1)))
  const ids = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    const row = Math.min(h - 1, Math.floor(((y + 0.5) * h) / height)) * w
    for (let x = 0; x < width; x++) ids[y * width + x] = small.ids[row + Math.min(w - 1, Math.floor(((x + 0.5) * w) / width))]
  }
  return { ...small, width, height, ids }
}

/** Efface les miettes et les filets d'une autre couleur le long des bords : leurs voisins prennent leur place. */
function settle(keys: Uint8Array<ArrayBuffer>, w: number, h: number, min: number): Uint8Array<ArrayBuffer> {
  const n = keys.length
  // Ne reste que ce qui tient dans un carré de cinq pixels d'une même couleur.
  const across = new Uint8Array(n)
  for (let y = 0; y < h; y++) {
    let run = 0
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      run = x && keys[i] === keys[i - 1] ? run + 1 : 1
      if (run >= 5) across[i - 2] = keys[i]
    }
  }
  const out = new Uint8Array(n)
  for (let x = 2; x < w - 2; x++) {
    let run = 0
    for (let y = 0; y < h; y++) {
      const i = y * w + x
      run = across[i] && y && across[i] === across[i - w] ? run + 1 : +!!across[i]
      if (run >= 5) for (let k = i - 4 * w; k <= i; k += w) out.fill(across[i], k - 2, k + 3)
    }
  }
  const { blobs, of } = label(out, { width: w, height: h })
  const queue = new Int32Array(n)
  let end = 0
  for (let i = 0; i < n; i++) {
    if (of[i] && blobs[of[i] - 1].size < min) out[i] = 0
    if (out[i]) queue[end++] = i
  }
  for (let k = 0; k < end; k++) {
    const i = queue[k]
    const x = i % w
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
      if (j < 0 || j >= n || out[j]) continue
      out[j] = out[i]
      queue[end++] = j
    }
  }
  return out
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

/** Endroit marqué dans l'interface, à la taille de l'image de travail. */
async function codesFromUpload(input: Buffer, size: Size): Promise<Codes> {
  const { data } = await sharp(input).removeAlpha().extractChannel(0).resize(size.width, size.height, { fit: 'fill', kernel: 'nearest' }).raw().toBuffer({ resolveWithObject: true })
  return Uint8Array.from(data, (v) => Math.min(ZONES.length, codeFrom(v)))
}

export async function writeLayer(projectId: string, pans: Pans): Promise<Pick<Layer, 'file' | 'shares' | 'left' | 'pans'>> {
  const count = new Array<number>(256).fill(0)
  for (const id of pans.ids) count[id]++
  const shares: Layer['shares'] = {}
  for (const z of ZONES) {
    const sum = count.reduce((s, n, id) => (id && codeOf(pans, id) === zoneCode(z) ? s + n : s), 0)
    if (sum) shares[z] = sum / pans.ids.length
  }
  const left = ZONES.filter((z) => !shares[z] && count.some((n, id) => n && id && pans.zones[id] === zoneCode(z)))
  const file = `${newId()}-calque.png`
  await sharp(toPixels(pans), { raw: { width: pans.width, height: pans.height, channels: 3 } }).png().toFile(filePath(projectId, file))
  return { file, shares, left: left.length ? left : undefined, pans: listPans(pans) }
}

/**
 * Ce qui manque à un calque d'une ancienne version : la liste de ses pans. Si son fichier ne les numérote pas pour de bon, il est
 * réécrit : relus à une autre taille, ils n'auraient pas les mêmes numéros.
 */
export async function listLayer(projectId: string, file: string, size: Size): Promise<Partial<Layer>> {
  const { data, info } = await sharp(filePath(projectId, file)).extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true })
  const pans = await readPans(filePath(projectId, file), size)
  return isNumbered(data, info.channels) ? { pans: listPans(pans) } : writeLayer(projectId, pans)
}

/** Un calque et ses pans, depuis un fichier ou tel que l'interface l'envoie. */
export async function readPans(input: string | Buffer, { width, height }: Size): Promise<Pans> {
  const { data, info } = await sharp(input).removeAlpha().resize(width, height, { fit: 'fill', kernel: 'nearest' }).raw().toBuffer({ resolveWithObject: true })
  const pans = fromPixels(data, info.channels, { width, height })
  for (let id = 0; id < 256; id++) if (pans.zones[id] > ZONES.length) throw new Error('Zones illisibles.')
  return pans
}

/** Seulement les zones à changer : c'est tout ce qu'il faut pour poser un matériau ou mesurer. */
export async function readCodes(projectId: string, file: string, size: Size): Promise<Codes> {
  const data = await sharp(filePath(projectId, file)).extractChannel(0).resize(size.width, size.height, { fit: 'fill', kernel: 'nearest' }).raw().toBuffer()
  return data.map(codeFrom)
}

/** Le pan de chaque pixel. Seulement pour un calque qui a la liste de ses pans : ceux d'avant ne les numérotaient pas. */
const readIds = (projectId: string, file: string, size: Size): Promise<Codes> =>
  sharp(filePath(projectId, file)).extractChannel(1).resize(size.width, size.height, { fit: 'fill', kernel: 'nearest' }).raw().toBuffer()

/** Le masque d'une zone, en noir et blanc, pour montrer à Codex où travailler. */
export async function zoneMask(projectId: string, layer: Layer, zone: Zone, base: Picture): Promise<Buffer> {
  const code = zoneCode(zone)
  const codes = await readCodes(projectId, layer.file!, base)
  return sharp(codes.map((c) => (c === code ? 255 : 0)), { raw: { width: base.width, height: base.height, channels: 1 } }).png().toBuffer()
}

/**
 * Le calque en aplats de couleur, comme Codex les dessine : un modèle à suivre pour une photo prise d'un autre angle.
 * `off` : les couleurs des murs et des toits laissés tels quels, à retrouver et à laisser aussi sur l'autre photo.
 */
export async function segmentsOf(projectId: string, layer: Layer, { width, height }: Picture, room = false): Promise<{ image: Buffer; base: boolean; off: number[] }> {
  const palette = paletteOf(room)
  const pans = await readPans(filePath(projectId, layer.file!), { width, height })
  const size = new Uint32Array(256)
  for (const id of pans.ids) size[id]++
  // Il y a peu de couleurs : ce qui doit changer passe d'abord, sinon il peut finir en noir, et serait oublié sur l'autre photo.
  const order = Array.from({ length: 255 }, (_, k) => k + 1).filter((id) => size[id]).sort((a, b) => pans.off[a] - pans.off[b] || size[b] - size[a])
  const free = new Map(ZONES.map((z) => [z, palette.flatMap((c, k) => (c.zone === z ? [k] : []))]))
  const colors = new Map<number, Rgb>([[0, [0, 0, 0]]])
  const last = new Map<string, number>()
  const off: number[] = []
  for (const id of order) {
    const zone = ZONES[pans.zones[id] - 1]
    const left = pans.off[id] === 1
    const own = zone === 'mur' || zone === 'toit' || zone === 'interieur'
    // Une porte ou un sol laissé tel quel n'a pas de couleur à lui : il est en noir, comme tout ce qui ne change pas.
    const color = own ? (free.get(zone)!.shift() ?? last.get(`${zone} ${left}`)) : left ? undefined : free.get(zone)![0]
    if (color !== undefined && own && !last.has(`${zone} ${left}`)) last.set(`${zone} ${left}`, color)
    if (color !== undefined && left) off.push(color)
    colors.set(id, color === undefined ? [0, 0, 0] : palette[color].rgb)
  }
  const data = Buffer.alloc(pans.ids.length * 3)
  pans.ids.forEach((id, i) => data.set(colors.get(id)!, i * 3))
  return { image: await sharp(data, { raw: { width, height, channels: 3 } }).png().toBuffer(), base: !!layer.shares.soubassement, off }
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
  const [pans, ...masks] = await Promise.all([readPans(filePath(projectId, from.file!), picture), ...holes.map((q) => inside(q, picture))])
  const next = await writeLayer(projectId, { ...pans, ids: pans.ids.map((id, i) => (masks.some((m) => m[i]) ? 0 : id)) })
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
  const [a, b, pans, fewer] = await Promise.all([
    soft(before), soft(filePath(projectId, picture.file)), readPans(filePath(projectId, from.file!), picture), readCodes(projectId, from.file!, small),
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
  const { ids } = pans
  const next = ids.slice()
  const look = Math.round(width / 100)
  for (let y = 0; y < height; y++) {
    /** Le pan le plus présent juste à côté du trou. Une fenêtre voisine ne s'étend pas. */
    const beside = (x: number, step: number) => {
      const votes = new Map<number, number>()
      for (let k = 0; k < look; k++) {
        const at = x + k * step
        if (at < 0 || at >= width) break
        const id = ids[y * width + at]
        if (pans.zones[id] !== joinery) votes.set(id, (votes.get(id) ?? 0) + 1)
      }
      return [...votes].sort((p, q) => q[1] - p[1])[0]?.[0]
    }
    for (let x = 0; x < width; x++) {
      if (!inHole(x, y)) continue
      let end = x
      while (end < width && inHole(end, y)) end++
      const [left, right] = [beside(x - 1, -1), beside(end, 1)]
      for (let i = x; i < end; i++) {
        const id = ids[y * width + i]
        if (id && (pans.zones[id] !== joinery || !gone.length)) continue
        next[y * width + i] = (i - x < end - i ? (left ?? right) : (right ?? left)) ?? id
      }
      x = end
    }
  }
  return { ...from, ...(await writeLayer(projectId, { ...pans, ids: next })), id: newId(), pictureId: picture.id, status: 'done', error: undefined }
}

const cache = new Map<string, Promise<Buffer>>()
const CACHE = 60

/**
 * L'image montrée : la vraie photo, et sur chaque zone du calque, ou chacun de ses pans, le rendu ou la teinte choisis. Aucun
 * appel à Codex : un rendu couvre toute sa zone, on n'en montre que les pans voulus.
 * Sans calque, on ne peut montrer qu'un rendu, en entier.
 */
export function compose(p: Project, view: View, base: Picture, look: Look, side = 2048): Promise<Buffer> {
  const layer = view.layers.find((l) => l.pictureId === base.id && l.file)
  const parts = partsOf(p, view, base, look)
  const used = parts.flatMap(({ zone, pans, render }) => (render ? [{ zone, pans, render }] : []))
  const key = [p.id, base.id, side, layer?.file, ...parts.map((x) => `${x.zone}:${x.pans ?? ''}:${x.render?.picture.id ?? ''}:${x.tint ? tintKey(x.tint) : ''}`)].join('|')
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
      const [codes, ids] = await Promise.all([readCodes(p.id, layer.file, size), parts.some((x) => x.pans) ? readIds(p.id, layer.file, size) : null])
      for (const { zone, pans, render } of used) {
        const code = zoneCode(zone)
        const mask = codes.map((c, i) => (c === code && (!pans || pans.includes(ids![i])) ? 255 : 0))
        const [over, alpha] = await Promise.all([
          pixels(filePath(p.id, render.picture.file), size),
          sharp(mask, { raw: { ...size, channels: 1 } }).blur(Math.max(0.5, size.width / 1700)).extractChannel(0).raw().toBuffer(),
        ])
        blend(under, over, alpha)
      }
      repaintAll({ data: under, channels: 3 }, codes, ids, size.width, size.height, parts)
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

/**
 * Un calque en remplace un autre au même cadrage (zones redessinées, autre version de la photo) : chaque pan y garde son
 * matériau. `looks` : les aspects à mettre à jour. À appeler avant d'effacer l'ancien fichier.
 */
export async function carryLooks(projectId: string, from: string, to: Pick<Layer, 'file' | 'pans'>, looks: Look[]) {
  const mixed = looks.filter((x) => Object.keys(x.own ?? {}).length)
  if (!mixed.length || from === to.file) return
  const [a, b] = [from, to.file!].map((file) => filePath(projectId, file))
  const { width, height } = await sharp(b).metadata()
  const [old, next] = await Promise.all([a, b].map((file) => readPans(file, { width, height })))
  const origins = originsOf(next, old)
  for (const look of mixed) Object.assign(look, tidy({ ...look, own: carry(look.own, origins) }, to.pans))
}

/** De même pour le bâtiment de la maquette que montre chaque pan. Complète `to.pans`. */
export async function carryParts(projectId: string, from: string, to: Pick<Layer, 'file' | 'pans'>, pans: Layer['pans']) {
  if (!pans?.some((x) => x.part !== undefined) || from === to.file) return
  const [a, b] = [from, to.file!].map((file) => filePath(projectId, file))
  const { width, height } = await sharp(b).metadata()
  const [old, next] = await Promise.all([a, b].map((file) => readPans(file, { width, height })))
  const origins = originsOf(next, old)
  for (const x of to.pans ?? []) {
    const part = pans.find((y) => y.id === origins.get(x.id))?.part
    if (part !== undefined) x.part = part
  }
}

/** Reprend le calque d'une image pour une autre au cadrage identique (photo retouchée). */
export async function copyLayer(projectId: string, from: Layer, pictureId: string): Promise<Layer> {
  const file = `${newId()}-calque.png`
  await fs.copyFile(filePath(projectId, from.file!), filePath(projectId, file))
  return { ...from, id: newId(), pictureId, file, status: 'done', error: undefined }
}
