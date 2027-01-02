import { fromPixels, toPixels, type Pans } from '../../shared/pans.ts'
import type { Box, Point } from '../../shared/plan.ts'
import { codeFrom } from '../../shared/types.ts'

/** Un calque en mémoire : pour chaque pixel, le code de sa zone. 0 : on n'y touche pas. */
export type Codes = Uint8Array

export async function loadCodes(url: string, width: number, height: number): Promise<Codes> {
  const img = new Image()
  img.src = url
  await img.decode()
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(img, 0, 0, width, height)
  const { data } = ctx.getImageData(0, 0, width, height)
  const codes = new Uint8Array(width * height)
  for (let i = 0; i < codes.length; i++) codes[i] = codeFrom(data[i * 4])
  return codes
}

/** Le même fichier, avec ses pans. */
export async function loadPans(url: string, width: number, height: number): Promise<Pans> {
  const img = new Image()
  img.src = url
  await img.decode()
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(img, 0, 0, width, height)
  return fromPixels(ctx.getImageData(0, 0, width, height).data, 4, { width, height })
}

export function toPng(pans: Pans): Promise<Blob> {
  const { width, height } = pans
  const canvas = new OffscreenCanvas(width, height)
  const img = new ImageData(width, height)
  const px = new Uint32Array(img.data.buffer)
  const rgb = toPixels(pans)
  for (let i = 0; i < px.length; i++) px[i] = (0xff000000 | (rgb[i * 3 + 2] << 16) | (rgb[i * 3 + 1] << 8) | rgb[i * 3]) >>> 0
  canvas.getContext('2d')!.putImageData(img, 0, 0)
  return canvas.convertToBlob({ type: 'image/png' })
}

/** Deux murs voisins n'ont pas tout à fait la même couleur : on voit qu'ils sont séparés. */
const SHADES = [0, 0.3, -0.22, 0.5, -0.38]
function shade(hex: string, by: number) {
  const n = parseInt(hex.slice(1), 16)
  const [r, g, b] = [n >> 16, (n >> 8) & 0xff, n & 0xff].map((v) => Math.round(by > 0 ? v + (255 - v) * by : v * (1 + by)))
  return (b << 16) | (g << 8) | r
}

/**
 * Colorie les pans sur un canvas de même taille, en entier ou seulement dans un cadre. Un pan laissé tel quel est hachuré : on
 * voit qu'il est connu, et qu'on peut le reprendre. `lit` : celui qu'on montre du doigt ou qu'on a choisi.
 */
export function tint(ctx: CanvasRenderingContext2D, p: Pans, colors: Record<number, string>, lit = 0, box?: Box) {
  const { width, height, ids } = p
  // Une bordure se dessine un peu au-delà de ce qui a changé.
  const edge = Math.max(1, Math.round(width / 700))
  const x0 = Math.max(0, Math.floor(box?.x0 ?? 0) - 2 * edge)
  const y0 = Math.max(0, Math.floor(box?.y0 ?? 0) - 2 * edge)
  const w = Math.min(width, Math.ceil(box?.x1 ?? width) + 2 * edge) - x0
  const h = Math.min(height, Math.ceil(box?.y1 ?? height) + 2 * edge) - y0
  if (w <= 0 || h <= 0) return
  const lut = new Uint32Array(256)
  const rank = new Map<number, number>()
  for (let id = 1; id < 256; id++) {
    const zone = p.zones[id]
    if (!zone || !colors[zone]) continue
    const n = rank.get(zone) ?? 0
    rank.set(zone, n + 1)
    lut[id] = (((id === lit ? 255 : 205) << 24) | shade(colors[zone], SHADES[n % SHADES.length])) >>> 0
  }
  const [LINE, HATCH, VEIL] = [0xffffffff, 0xe6ffffff, 0x5a352c20]
  const period = edge * 9
  const img = new ImageData(w, h)
  const px = new Uint32Array(img.data.buffer)
  for (let y = 0; y < h; y++) {
    const Y = y + y0
    const row = Y * width
    for (let x = 0; x < w; x++) {
      const X = x + x0
      const id = ids[row + X]
      const right = X + edge < width ? ids[row + X + edge] : id
      const under = Y + edge < height ? ids[row + X + edge * width] : id
      const seam = right !== id ? right : under !== id ? under : id
      if (seam !== id && ((id && seam) || (lit && (id === lit || seam === lit)))) px[y * w + x] = LINE
      else if (id) px[y * w + x] = !p.off[id] ? lut[id] : (X + Y) % period < edge * 2 ? HATCH : id === lit ? lut[id] : VEIL
    }
  }
  ctx.putImageData(img, x0, y0)
}

/** Entoure quelques pans, à peine éclaircis : on voit lesquels, sans cacher le matériau. */
export function glow(canvas: HTMLCanvasElement, { ids, width, height }: Pans, lit: number[]) {
  const edge = Math.max(2, Math.round(width / 320))
  const mine = new Uint8Array(256)
  for (const id of lit) mine[id] = 1
  const img = new ImageData(width, height)
  const px = new Uint32Array(img.data.buffer)
  // Opaque et rouge, vert, bleu à l'envers : c'est l'ordre des octets en mémoire.
  const [LINE, VEIL] = [0xff3cb2e3, 0x38ffffff]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (!mine[ids[i]]) continue
      const inside = x >= edge && x < width - edge && y >= edge && y < height - edge
        && mine[ids[i - edge]] && mine[ids[i + edge]] && mine[ids[i - edge * width]] && mine[ids[i + edge * width]]
      px[i] = inside ? VEIL : LINE
    }
  }
  Object.assign(canvas, { width, height })
  canvas.getContext('2d')!.putImageData(img, 0, 0)
}

/** La sélection en cours, par-dessus les zones : sa couleur, et un bord jaune comme tout ce qu'on est en train de faire. */
export function veil(canvas: HTMLCanvasElement, mask: Uint8Array | null, { width, height }: Pick<Pans, 'width' | 'height'>, color?: string) {
  Object.assign(canvas, { width, height })
  if (!mask) return
  const edge = Math.max(1, Math.round(width / 600))
  const img = new ImageData(width, height)
  const px = new Uint32Array(img.data.buffer)
  const LINE = 0xff3cb2e3
  // Sans couleur, la partie sera laissée telle quelle : un voile sombre.
  const fill = ((0x99 << 24) | (color ? shade(color, 0) : 0x352c20)) >>> 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (!mask[i]) continue
      const deep = x >= edge && x < width - edge && y >= edge && y < height - edge && mask[i - edge] && mask[i + edge] && mask[i - edge * width] && mask[i + edge * width]
      px[i] = deep ? fill : LINE
    }
  }
  canvas.getContext('2d')!.putImageData(img, 0, 0)
}

/** Le pan sous le doigt, ou juste à côté : une cheminée ou un volet étroit se manque facilement. */
export function panAt(p: Pans, at: Point, slack = 0): number {
  for (const r of [0, slack / 2, slack]) {
    for (let k = 0; k < (r ? 8 : 1); k++) {
      const [x, y] = [Math.floor(at.x + r * Math.cos((k * Math.PI) / 4)), Math.floor(at.y + r * Math.sin((k * Math.PI) / 4))]
      if (x >= 0 && y >= 0 && x < p.width && y < p.height && p.ids[y * p.width + x]) return p.ids[y * p.width + x]
    }
  }
  return 0
}

/** Trait de pinceau rond entre deux points. Renvoie le cadre modifié. */
export function stroke({ ids, width, height }: Pans, a: Point, b: Point, radius: number, id: number): Box {
  const box = { x0: Math.min(a.x, b.x) - radius - 1, y0: Math.min(a.y, b.y) - radius - 1, x1: Math.max(a.x, b.x) + radius + 1, y1: Math.max(a.y, b.y) + radius + 1 }
  const [dx, dy] = [b.x - a.x, b.y - a.y]
  const len = dx * dx + dy * dy
  for (let y = Math.max(0, Math.floor(box.y0)); y < Math.min(height, box.y1); y++) {
    for (let x = Math.max(0, Math.floor(box.x0)); x < Math.min(width, box.x1); x++) {
      const t = len ? Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / len)) : 0
      if ((x - a.x - t * dx) ** 2 + (y - a.y - t * dy) ** 2 <= radius * radius) ids[y * width + x] = id
    }
  }
  return box
}

/** L'endroit où un rectangle recouvre le mieux une zone, de préférence vers le milieu. `standing` : posé au pied du mur. */
export function freeSpot(codes: Codes, width: number, height: number, code: number, w: number, h: number, standing: boolean): Point | null {
  if (w >= width || h >= height) return null
  // Somme cumulée : le nombre de pixels de la zone dans un rectangle se lit en quatre valeurs.
  const row = width + 1
  const sum = new Uint32Array(row * (height + 1))
  for (let y = 0; y < height; y++) {
    let line = 0
    for (let x = 0; x < width; x++) {
      if (codes[y * width + x] === code) line++
      sum[(y + 1) * row + x + 1] = sum[y * row + x + 1] + line
    }
  }
  const count = (x: number, y: number, dh: number) => sum[(y + dh) * row + x + w] - sum[y * row + x + w] - sum[(y + dh) * row + x] + sum[y * row + x]
  const under = Math.max(1, Math.round(h * 0.12))
  let best = 0
  let spot: Point | null = null
  const step = Math.max(1, Math.round(width / 250))
  for (let y = 0; y + h + under < height; y += step) {
    for (let x = 0; x + w < width; x += step) {
      // Au pied du mur, il n'y a plus de mur juste en dessous.
      const foot = standing ? 0.5 * (1 - count(x, y + h, under) / (w * under)) + (0.3 * y) / height : 0
      const score = count(x, y, h) / (w * h) + foot - 0.3 * Math.abs((x + w / 2) / width - 0.5)
      if (score > best) {
        best = score
        spot = { x, y }
      }
    }
  }
  return spot
}
