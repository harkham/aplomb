import { CanvasTexture, RepeatWrapping, SRGBColorSpace, type Texture } from 'three'
import { apply, plane, scaled, type Quad } from '../../shared/plan.ts'

/** D'où vient une texture : une image vue de face, ou un pan de photo à redresser. Dimensions en mètres. */
export interface Source {
  url: string
  /** Largeur réelle de l'image, ou du pan. */
  w: number
  quad?: Quad
  h?: number
  light?: number
  /** Photo de l'utilisateur : on n'en garde que la partie la plus unie, sans gouttière ni fenêtre. */
  crop?: boolean
  /** Sans rangs ni lames. */
  loose?: boolean
}
interface Tile {
  data: ImageData
  /** Taille réelle, en mètres. */
  w: number
  h: number
}

const SIZE = 900
const pixels = (width: number, height: number) => new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!
const luma = (d: Uint8ClampedArray, i: number) => (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255

/** La fenêtre, à peu près de la moitié de l'image, où la couleur change le moins d'un bout à l'autre. */
function calmest(img: HTMLImageElement) {
  const [W, H] = [36, Math.max(12, Math.round((36 * img.naturalHeight) / img.naturalWidth))]
  const c = pixels(W, H)
  c.drawImage(img, 0, 0, W, H)
  const { data } = c.getImageData(0, 0, W, H)
  const [w, h] = [Math.round(W * 0.55), Math.round(H * 0.45)]
  const mean = (x0: number, y0: number, mw: number, mh: number) => {
    const sum = [0, 0, 0]
    for (let y = y0; y < y0 + mh; y++) for (let x = x0; x < x0 + mw; x++) for (let k = 0; k < 3; k++) sum[k] += data[(y * W + x) * 4 + k]
    return sum.map((v) => v / (mw * mh))
  }
  let best = { x: 0, y: 0, cost: Infinity }
  for (let y = 0; y <= H - h; y++) for (let x = 0; x <= W - w; x++) {
    const all = mean(x, y, w, h)
    let cost = 0
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
      const cell = mean(x + Math.floor((i * w) / 3), y + Math.floor((j * h) / 3), Math.floor(w / 3), Math.floor(h / 3))
      cost += cell.reduce((s, v, k) => s + (v - all[k]) ** 2, 0)
    }
    if (cost < best.cost) best = { x, y, cost }
  }
  return { x: best.x / W, y: best.y / H, w: w / W, h: h / H }
}

async function read({ url, quad, crop, w, h = w }: Source): Promise<Tile> {
  const img = new Image()
  img.src = url
  await img.decode()
  const [iw, ih] = [img.naturalWidth, img.naturalHeight]
  const full = pixels(iw, ih)
  full.drawImage(img, 0, 0)
  const from = full.getImageData(0, 0, iw, ih)
  if (crop) {
    const c = calmest(img)
    const data = full.getImageData(Math.round(c.x * iw), Math.round(c.y * ih), Math.round(c.w * iw), Math.round(c.h * ih))
    return { data, w: w * c.w, h: (w * c.h * ih) / iw }
  }
  if (!quad) return { data: from, w, h: (w * ih) / iw }
  const k = SIZE / Math.max(w, h)
  const [W, H] = [Math.round(w * k), Math.round(h * k)]
  const m = plane(scaled(quad, iw, ih), W, H)
  const out = new ImageData(W, H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = apply(m, { x: x + 0.5, y: y + 0.5 })
    const [fx, fy] = [Math.min(iw - 1.01, Math.max(0, p.x - 0.5)), Math.min(ih - 1.01, Math.max(0, p.y - 0.5))]
    const [x0, y0] = [Math.floor(fx), Math.floor(fy)]
    const [u, v] = [fx - x0, fy - y0]
    const i = (y0 * iw + x0) * 4
    const o = (y * W + x) * 4
    for (let c = 0; c < 3; c++) {
      out.data[o + c] = (from.data[i + c] * (1 - u) + from.data[i + 4 + c] * u) * (1 - v) + (from.data[i + iw * 4 + c] * (1 - u) + from.data[i + iw * 4 + 4 + c] * u) * v
    }
    out.data[o + 3] = 255
  }
  return { data: out, w, h }
}

/** Efface les grandes différences de lumière : répétée, une photo plus claire d'un côté ferait des bandes. */
function flatten({ data }: Tile, light?: number, loose = false) {
  const { width, height, data: d } = data
  const N = 5
  const cells = new Float64Array(N * N)
  const count = new Float64Array(N * N)
  let mean = 0
  for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) {
    const l = luma(d, (y * width + x) * 4)
    const c = Math.floor((y / height) * N) * N + Math.floor((x / width) * N)
    cells[c] += l
    count[c]++
    mean += l
  }
  const n = count.reduce((a, b) => a + b, 0)
  mean /= n
  for (let i = 0; i < cells.length; i++) cells[i] /= count[i]
  const at = (i: number, j: number) => cells[Math.min(N - 1, Math.max(0, j)) * N + Math.min(N - 1, Math.max(0, i))]
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const [fx, fy] = [(x / width) * N - 0.5, (y / height) * N - 0.5]
    const [i, j] = [Math.floor(fx), Math.floor(fy)]
    const [u, v] = [fx - i, fy - j]
    const low = (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v
    let gain = (light ?? mean) / Math.max(0.05, low * 0.8 + mean * 0.2)
    const o = (y * width + x) * 4
    // Une pierre très claire se remarque, et trahit la répétition.
    const top = (light ?? mean) * 1.45
    const l = luma(d, o) * gain
    if (loose && l > top) gain *= (top + (l - top) * 0.25) / l
    for (let c = 0; c < 3; c++) d[o + c] *= gain
  }
}

/** Cherche où couper pour que le bord droit retrouve le gauche : un nombre entier de tuiles, de briques ou de lames. */
function period(g: Float32Array, width: number, height: number, across: boolean): number {
  const [n, m] = across ? [width, height] : [height, width]
  const at = (i: number, j: number) => (across ? g[j * width + i] : g[i * width + j])
  const band = Math.max(3, Math.round(n * 0.07))
  let best = { cut: n - band, cost: Infinity }
  for (let cut = Math.round(n * 0.5); cut <= n - band; cut++) {
    let cost = 0
    for (let i = 0; i < band; i++) for (let j = 0; j < m; j += 2) cost += Math.abs(at(i, j) - at(cut + i, j))
    // À ressemblance égale, le plus grand morceau se répète le moins.
    cost *= 1.25 - (0.25 * cut) / n
    if (cost < best.cost) best = { cut, cost }
  }
  return best.cut / n
}

/** Un carreau qui se répète sans couture visible. */
function seamless(t: Tile): Tile {
  const small = pixels(120, Math.max(30, Math.round((120 * t.data.height) / t.data.width)))
  const big = pixels(t.data.width, t.data.height)
  big.putImageData(t.data, 0, 0)
  small.drawImage(big.canvas, 0, 0, small.canvas.width, small.canvas.height)
  const s = small.getImageData(0, 0, small.canvas.width, small.canvas.height)
  const gray = Float32Array.from({ length: s.width * s.height }, (_, i) => luma(s.data, i * 4))
  let now = t
  for (const across of [true, false]) {
    const cut = period(gray, s.width, s.height, across)
    const { width, height, data } = now.data
    const n = across ? width : height
    const keep = Math.round(n * cut)
    const band = Math.min(n - keep, Math.round(n * 0.07))
    const out = new ImageData(across ? keep : width, across ? height : keep)
    for (let y = 0; y < out.height; y++) for (let x = 0; x < out.width; x++) {
      const i = across ? x : y
      const a = (y * width + x) * 4
      const b = (across ? y * width + x + keep : (y + keep) * width + x) * 4
      const k = i < band ? i / band : 1
      const o = (y * out.width + x) * 4
      for (let c = 0; c < 3; c++) out.data[o + c] = k === 1 ? data[a + c] : data[a + c] * k + data[b + c] * (1 - k)
      out.data[o + 3] = 255
    }
    now = { data: out, w: across ? now.w * cut : now.w, h: across ? now.h : now.h * cut }
  }
  return now
}

/** Garde le relief et le dessin, change la couleur. */
function recolor({ data, w, h }: Tile, color: string): Tile {
  const to = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
  const out = new ImageData(new Uint8ClampedArray(data.data), data.width, data.height)
  let mean = 0
  for (let i = 0; i < out.data.length; i += 4) mean += luma(out.data, i)
  mean /= out.data.length / 4
  for (let i = 0; i < out.data.length; i += 4) {
    const k = luma(out.data, i) / mean
    for (let c = 0; c < 3; c++) out.data[i + c] = to[c] * k
  }
  return { data: out, w, h }
}

const tiles = new Map<string, Promise<Tile>>()
const tileOf = (s: Source) => {
  const key = JSON.stringify(s)
  if (!tiles.has(key)) {
    const work = read(s).then((t) => {
      flatten(t, s.light, s.loose)
      return seamless(t)
    })
    tiles.set(key, work)
    work.catch(() => tiles.delete(key))
  }
  return tiles.get(key)!
}

/** La texture prête à poser. Les coordonnées de la maquette sont en mètres : la répétition s'en déduit. */
export async function textureOf(source: Source, tint?: string): Promise<Texture> {
  const base = await tileOf(source)
  const t = tint ? recolor(base, tint) : base
  const ctx = pixels(t.data.width, t.data.height)
  ctx.putImageData(t.data, 0, 0)
  const map = new CanvasTexture(ctx.canvas)
  map.colorSpace = SRGBColorSpace
  map.wrapS = map.wrapT = RepeatWrapping
  map.repeat.set(1 / t.w, 1 / t.h)
  map.anisotropy = 8
  return map
}
