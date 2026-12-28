import type { Point } from '../../shared/plan.ts'
import { CODE_STEP } from '../../shared/types.ts'
import type { Box } from '../../shared/plan.ts'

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
  for (let i = 0; i < codes.length; i++) codes[i] = Math.round(data[i * 4] / CODE_STEP)
  return codes
}

export function toPng(codes: Codes, width: number, height: number): Promise<Blob> {
  const canvas = new OffscreenCanvas(width, height)
  const img = new ImageData(width, height)
  const px = new Uint32Array(img.data.buffer)
  for (let i = 0; i < codes.length; i++) px[i] = 0xff000000 | (codes[i] * CODE_STEP * 0x010101)
  canvas.getContext('2d')!.putImageData(img, 0, 0)
  return canvas.convertToBlob({ type: 'image/png' })
}

/** Colorie le calque sur un canvas de même taille, en entier ou seulement dans un cadre. */
export function tint(ctx: CanvasRenderingContext2D, codes: Codes, colors: Record<number, string>, box?: Box) {
  const { width, height } = ctx.canvas
  const x0 = Math.max(0, Math.floor(box?.x0 ?? 0))
  const y0 = Math.max(0, Math.floor(box?.y0 ?? 0))
  const w = Math.min(width, Math.ceil(box?.x1 ?? width)) - x0
  const h = Math.min(height, Math.ceil(box?.y1 ?? height)) - y0
  if (w <= 0 || h <= 0) return
  const lut = new Uint32Array(256)
  for (const [code, hex] of Object.entries(colors)) {
    const n = parseInt(hex.slice(1), 16)
    lut[+code] = (0xff000000 | ((n & 0xff) << 16) | (n & 0xff00) | (n >> 16)) >>> 0
  }
  const img = new ImageData(w, h)
  const px = new Uint32Array(img.data.buffer)
  for (let y = 0; y < h; y++) {
    const row = (y + y0) * width + x0
    for (let x = 0; x < w; x++) px[y * w + x] = lut[codes[row + x]]
  }
  ctx.putImageData(img, x0, y0)
}

/** Trait de pinceau rond entre deux points. Renvoie le cadre modifié. */
export function stroke(codes: Codes, width: number, height: number, a: Point, b: Point, radius: number, code: number): Box {
  const box = { x0: Math.min(a.x, b.x) - radius - 1, y0: Math.min(a.y, b.y) - radius - 1, x1: Math.max(a.x, b.x) + radius + 1, y1: Math.max(a.y, b.y) + radius + 1 }
  const [dx, dy] = [b.x - a.x, b.y - a.y]
  const len = dx * dx + dy * dy
  for (let y = Math.max(0, Math.floor(box.y0)); y < Math.min(height, box.y1); y++) {
    for (let x = Math.max(0, Math.floor(box.x0)); x < Math.min(width, box.x1); x++) {
      const t = len ? Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / len)) : 0
      if ((x - a.x - t * dx) ** 2 + (y - a.y - t * dy) ** 2 <= radius * radius) codes[y * width + x] = code
    }
  }
  return box
}

export function fillPolygon(codes: Codes, width: number, height: number, points: Point[], code: number) {
  const ys = points.map((p) => p.y)
  for (let y = Math.max(0, Math.floor(Math.min(...ys))); y < Math.min(height, Math.max(...ys)); y++) {
    const cuts: number[] = []
    points.forEach((a, i) => {
      const b = points[(i + 1) % points.length]
      if (a.y <= y + 0.5 !== b.y <= y + 0.5) cuts.push(a.x + ((y + 0.5 - a.y) / (b.y - a.y)) * (b.x - a.x))
    })
    cuts.sort((p, q) => p - q)
    for (let i = 0; i + 1 < cuts.length; i += 2) {
      const from = Math.max(0, Math.round(cuts[i]))
      const to = Math.min(width, Math.round(cuts[i + 1]))
      if (to > from) codes.fill(code, y * width + from, y * width + to)
    }
  }
}

/**
 * Change tout un pan d'un coup : les pixels voisins qui ont la même zone que celui touché.
 * Les traits de coupe arrêtent la propagation, sans laisser de trou dans le calque.
 */
export function fillBlock(codes: Codes, width: number, height: number, at: Point, code: number, cuts: [Point, Point][]): boolean {
  const start = Math.floor(at.y) * width + Math.floor(at.x)
  const from = codes[start]
  if (!from || from === code) return false
  const wall = new Uint8Array(codes.length)
  for (const [a, b] of cuts) stroke(wall, width, height, a, b, 1.5, 1)
  if (wall[start]) return false
  const stack = [start]
  codes[start] = code
  const visit = (i: number) => {
    if (codes[i] !== from || wall[i]) return
    codes[i] = code
    stack.push(i)
  }
  while (stack.length) {
    const i = stack.pop()!
    const x = i % width
    if (x > 0) visit(i - 1)
    if (x < width - 1) visit(i + 1)
    if (i >= width) visit(i - width)
    if (i < width * (height - 1)) visit(i + width)
  }
  return true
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
