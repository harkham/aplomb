import { isIndoor, isPaint, zoneCode, type Part, type Tint, type Zone } from './types.ts'

/** Change la teinte d'une partie de la photo sans Codex. Le même calcul sert à l'aperçu (navigateur) et à l'image finale (serveur). */

/** Une image en mémoire : 3 octets par pixel, ou 4 avec la transparence. */
export interface Pixels {
  data: Uint8Array | Uint8ClampedArray
  channels: 3 | 4
}

type Rgb = [number, number, number]

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4))
const BYTE = Uint8Array.from({ length: 4097 }, (_, i) => Math.round(255 * (i / 4096 <= 0.0031308 ? (i / 4096) * 12.92 : 1.055 * (i / 4096) ** (1 / 2.4) - 0.055)))
const luminance = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b

export const isColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)
const parse = (hex: string): Rgb => [1, 3, 5].map((i) => LINEAR[parseInt(hex.slice(i, i + 2), 16)]) as Rgb
const toHex = (c: Rgb) => `#${c.map((v) => BYTE[Math.round(Math.min(1, Math.max(0, v)) * 4096)].toString(16).padStart(2, '0')).join('')}`

/** Couleur sans la lumière : deux coordonnées stables à l'ombre comme au soleil. Un gris vaut (0, 0). */
const hue = (r: number, g: number, b: number): [number, number] => {
  const sum = r + g + b + 0.03
  return [(r - g) / sum, (b - (r + g) / 2) / sum]
}
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
/** Au-delà, une couleur est une vraie peinture, pas un blanc ou un gris. */
const VIVID = 0.3

/** Les morceaux d'un seul tenant d'une zone (une porte, une fenêtre), et ceux qui sont entourés de toiture. */
function pieces(codes: Uint8Array, width: number, height: number, code: number) {
  const label = new Int32Array(codes.length)
  const list: { size: number; onRoof: boolean }[] = [{ size: 0, onRoof: false }]
  // Une fenêtre de toit a un cadre, souvent hors calque : on regarde un peu plus loin que son bord.
  const reach = Math.max(2, Math.round(width / 80))
  const stack: number[] = []
  for (let start = 0; start < codes.length; start++) {
    if (codes[start] !== code || label[start]) continue
    const n = list.length
    let [size, edge, roof] = [0, 0, 0]
    label[start] = n
    stack.push(start)
    while (stack.length) {
      const i = stack.pop()!
      size++
      const x = i % width
      for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (j < 0 || j >= width * height) continue
        if (codes[j] === code) {
          if (!label[j]) {
            label[j] = n
            stack.push(j)
          }
        } else if (Math.abs(i - j) > 1) {
          // Au-dessus et en dessous : une lucarne a un mur ou une gouttière sous elle, une fenêtre de toit non.
          edge++
          for (let k = j, n = 0; n < reach && k >= 0 && k < codes.length; n++, k += j - i) {
            if (codes[k] === ROOF) {
              roof++
              break
            }
            if (codes[k] && codes[k] !== code) break
          }
        }
      }
    }
    list.push({ size, onRoof: roof > 0.8 * edge })
  }
  return { label, list }
}
const ROOF = zoneCode('toit')

/** Une zone d'une image, prête à être repeinte autant de fois qu'on veut. */
export interface Coat {
  zone: Zone
  /** La couleur remplacée. */
  from: string
  /** De 0 à 255 : à quel point chaque pixel prend la nouvelle couleur. */
  strength: Uint8Array
  /** Lumière de la photo : 1 au soleil, moins à l'ombre. Une couleur y paraît plus sombre que sur le nuancier. */
  light: number
  /** De 0 à 1 : ce qu'on garde des nuances d'origine. */
  keep: number
}

/** Une pierre moyenne en plein jour. Les murs servent de repère, comme la charte grise d'un photographe. */
const STONE = 0.16
function exposure(color: (i: number) => Rgb, codes: Uint8Array) {
  const [wall, base] = [zoneCode('mur'), zoneCode('soubassement')]
  const step = Math.max(1, Math.floor(codes.length / 60_000))
  const lights: number[] = []
  for (let i = 0; i < codes.length; i += step) if (codes[i] === wall || codes[i] === base) lights.push(luminance(...color(i)))
  if (lights.length < 200) return 1
  lights.sort((a, b) => a - b)
  return Math.min(1, Math.max(0.25, (lights[Math.floor(lights.length / 2)] / STONE) ** 0.7))
}

/** Un plafond, une porte ou des plinthes blanches. */
const WHITE = 0.7
/**
 * Dans une pièce, les murs ne servent pas de repère : ils peuvent être bleu nuit comme blancs. Ce qu'on y voit de plus clair,
 * hors lampes et fenêtres, est presque toujours blanc : c'est lui qui dit s'il fait sombre.
 */
function indoors(color: (i: number) => Rgb, n: number) {
  const step = Math.max(1, Math.floor(n / 60_000))
  const lights: number[] = []
  for (let i = 0; i < n; i += step) {
    const y = luminance(...color(i))
    if (y < 0.93) lights.push(y)
  }
  if (lights.length < 200) return 1
  lights.sort((a, b) => a - b)
  return Math.min(1, Math.max(0.35, lights[Math.floor(lights.length * 0.92)] / WHITE))
}

/**
 * Un papier peint ou un lambris est posé dans la pièce : seule la couleur de son fond change, ses motifs restent. Sur un mur nu ou
 * peint, au contraire, la peinture couvre tout.
 */
export const isLaid = ({ zone, material }: Pick<Part, 'zone' | 'material'>) => (zone === 'interieur' || zone === 'plafond') && !isPaint(material)

/** Seulement quelques pans de la zone. `ids` : le pan de chaque pixel. */
export interface Only {
  ids: Uint8Array
  pans: number[]
}

/**
 * Décide ce qui sera repeint. Sur les menuiseries, on change une seule peinture : ni les vitres, ni les cadres
 * d'une autre couleur. Sans `from`, c'est la couleur principale de la zone. `laid` : voir `isLaid`.
 */
export function coat(px: Pixels, codes: Uint8Array, width: number, height: number, zone: Zone, from?: string, only?: Only, laid = false): Coat | null {
  const found = decide(px, codes, width, height, zone, from, only, laid)
  if (found) soften(found.strength, width, height)
  return found
}

/** Adoucit le bord d'un pixel, pour que la reprise ne se voie pas. */
function soften(strength: Uint8Array, width: number, height: number) {
  const src = strength.slice()
  for (let y = 1; y < height - 1; y++) {
    for (let i = y * width + 1; i < (y + 1) * width - 1; i++) {
      const c = src[i]
      if (src[i - 1] === c && src[i + 1] === c && src[i - width] === c && src[i + width] === c) continue
      strength[i] = (4 * c + 2 * (src[i - 1] + src[i + 1] + src[i - width] + src[i + width]) + src[i - width - 1] + src[i - width + 1] + src[i + width - 1] + src[i + width + 1]) >> 4
    }
  }
}

function decide(px: Pixels, all: Uint8Array, width: number, height: number, zone: Zone, from?: string, only?: Only, laid = false): Coat | null {
  const code = zoneCode(zone)
  const { data, channels } = px
  const n = all.length
  const color = (i: number): Rgb => [LINEAR[data[i * channels]], LINEAR[data[i * channels + 1]], LINEAR[data[i * channels + 2]]]
  const strength = new Uint8Array(n)
  // La lumière se lit sur tous les murs, même si un seul se repeint.
  const keep = KEEP[zone]
  const light = isIndoor(zone) ? indoors(color, n) : exposure(color, all)
  const codes = only ? all.map((c, i) => (c === code && !only.pans.includes(only.ids[i]) ? 0 : c)) : all

  if (zone !== 'menuiserie') {
    const main = from ?? mainColor(color, (i) => codes[i] === code, n, () => 1)
    if (!main) return null
    const { near, far, least } = laid ? LAID : FEEL[zone]
    const [u0, v0] = hue(...parse(main))
    for (let i = 0; i < n; i++) {
      if (codes[i] !== code) continue
      const [u, v] = hue(...color(i))
      strength[i] = 255 * Math.max(least, 1 - smooth(near, far, Math.hypot(u - u0, v - v0)))
    }
    return { zone, from: main, strength, light, keep: laid ? KEEP.mur : keep }
  }

  const { label, list } = pieces(codes, width, height, code)
  /** Peint tout ce qui porte cette couleur. Renvoie le nombre de pixels touchés. */
  const paint = (main: string) => {
    strength.fill(0)
    const [r0, g0, b0] = parse(main)
    const [u0, v0] = hue(r0, g0, b0)
    const c0 = Math.hypot(u0, v0)
    const y0 = Math.max(0.004, luminance(r0, g0, b0))
    let count = 0
    if (c0 < VIVID) {
      // Des cadres blancs ou gris : les vitres sont bien plus sombres.
      for (let i = 0; i < n; i++) {
        if (codes[i] !== code) continue
        const c = color(i)
        const [u, v] = hue(...c)
        const bright = luminance(...c) / y0
        strength[i] = 255 * (1 - smooth(0.12, 0.25, Math.hypot(u - u0, v - v0))) * smooth(0.25, 0.5, bright) * (1 - smooth(2.5, 5, bright))
        if (strength[i] > 127) count++
      }
      return count
    }
    const match = new Float32Array(n)
    const share = new Float64Array(list.length)
    const other = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      if (!label[i]) continue
      const [u, v] = hue(...color(i))
      const c = Math.hypot(u, v)
      const angle = Math.acos(Math.min(1, Math.max(-1, (u * u0 + v * v0) / (c * c0 + 1e-6))))
      match[i] = (1 - smooth(0.6, 1, angle)) * smooth(0.18, 0.45, c / c0)
      other[i] = smooth(0.8, 1.3, angle) * smooth(0.15, 0.35, c / c0)
      share[label[i]] += match[i]
    }
    for (let i = 0; i < n; i++) {
      const piece = list[label[i]]
      if (!label[i] || piece.onRoof) continue
      const part = share[label[i]] / piece.size
      // Une porte pleine se peint en entier, écailles et ombres comprises. Ailleurs, seulement ce qui a la bonne couleur.
      const w = part > 0.6 ? Math.max(match[i], 1 - other[i]) : part > 0.2 ? match[i] : 0
      strength[i] = 255 * w
      if (w > 0.5) count++
    }
    return count
  }
  if (from) return paint(from) ? { zone, from, strength, light, keep } : null
  const total = list.reduce((sum, x) => sum + x.size, 0)
  const vivid = mainColor(color, (i) => label[i] > 0 && !list[label[i]].onRoof, n, (c) => Math.max(0, Math.hypot(...hue(...c)) - VIVID))
  if (vivid && Math.hypot(...hue(...parse(vivid))) >= VIVID && paint(vivid) > 0.05 * total) return { zone, from: vivid, strength, light, keep }
  // Aucune peinture vive : on change la couleur des cadres.
  const frames = mainColor(color, (i) => label[i] > 0, n, (c) => (Math.hypot(...hue(...c)) < VIVID ? luminance(...c) : 0))
  return frames && paint(frames) ? { zone, from: frames, strength, light, keep } : null
}

/** La couleur la plus présente, à sa luminosité habituelle : ni celle de l'ombre, ni celle d'un reflet. */
function mainColor(color: (i: number) => Rgb, inside: (i: number) => boolean, n: number, weigh: (c: Rgb) => number): string | null {
  const step = Math.max(1, Math.floor(n / 400_000))
  const bins = new Map<number, number[]>()
  for (let i = 0; i < n; i += step) {
    if (!inside(i)) continue
    const c = color(i)
    const weight = weigh(c)
    if (!weight) continue
    const [u, v] = hue(...c)
    const key = (Math.round(u * 14) + 20) * 10_000 + (Math.round(v * 14) + 20) * 100 + Math.round(Math.cbrt(luminance(...c)) * 7)
    const bin = bins.get(key) ?? [0, 0, 0, 0]
    c.forEach((x, k) => { bin[k] += x * weight })
    bin[3] += weight
    bins.set(key, bin)
  }
  const best = [...bins.values()].sort((a, b) => b[3] - a[3])[0]
  if (!best) return null
  const main = best.slice(0, 3).map((x) => x / best[3]) as Rgb
  const [u0, v0] = hue(...main)
  const lights: number[] = []
  for (let i = 0; i < n; i += step) {
    if (!inside(i)) continue
    const c = color(i)
    const [u, v] = hue(...c)
    if (Math.hypot(u - u0, v - v0) < 0.12) lights.push(luminance(...c))
  }
  lights.sort((a, b) => a - b)
  const y = Math.max(0.004, luminance(...main))
  const k = (lights[Math.floor(lights.length * 0.65)] ?? y) / y
  return toHex(main.map((x) => x * k) as Rgb)
}

/** Jusqu'où une couleur différente de la principale est encore changée. Ce qui en est loin l'est un peu moins : pierres, mousse, joints. */
const FEEL: Record<Exclude<Zone, 'menuiserie'>, { near: number; far: number; least: number }> = {
  mur: { near: 0.1, far: 0.3, least: 0.5 },
  soubassement: { near: 0.1, far: 0.3, least: 0.5 },
  toit: { near: 0.14, far: 0.4, least: 0.6 },
  sol: { near: 0.12, far: 0.35, least: 0.4 },
  // Une peinture couvre tout : taches, raccords, et l'ancienne couleur, qui ressortirait dans l'ombre.
  interieur: { near: 0, far: 1, least: 1 },
  plafond: { near: 0, far: 1, least: 1 },
  // Un parquet se teinte : ses veines et ses joints restent. Une poignée de porte prend un peu moins la peinture que le bois.
  plancher: { near: 0.14, far: 0.4, least: 0.6 },
  boiserie: { near: 0.2, far: 0.6, least: 0.8 },
}
const LAID = { near: 0.1, far: 0.28, least: 0.1 }
/** Ce qu'on garde des nuances d'origine. Une peinture couvre d'une seule couleur, un enduit reste nuancé. */
const KEEP: Record<Zone, number> = { mur: 0.75, soubassement: 0.75, toit: 0.6, menuiserie: 0.15, sol: 0.6, interieur: 0.03, plafond: 0.03, plancher: 0.6, boiserie: 0.1 }

/** Repeint `data`, une copie de l'image d'où vient `coat`. */
export function repaint({ data, channels }: Pixels, { zone, from, strength, light, keep }: Coat, to: string) {
  const [r0, g0, b0] = parse(from)
  const [r1, g1, b1] = parse(to).map((x) => x * light)
  const y0 = Math.max(0.004, luminance(r0, g0, b0))
  for (let i = 0; i < strength.length; i++) {
    const w = strength[i] / 255
    if (!w) continue
    const k = i * channels
    const [r, g, b] = [LINEAR[data[k]], LINEAR[data[k + 1]], LINEAR[data[k + 2]]]
    // La lumière reçue par ce point : la nouvelle peinture en reçoit autant.
    const seen = luminance(r, g, b) / y0
    // Une couverture neuve est d'un seul ton : on ne garde pas tout l'écart entre deux pans d'âges différents.
    const s = zone === 'toit' && seen > 1 ? seen ** 0.65 : seen
    // Le grain et les nuances d'origine, ramenés à la même lumière.
    const grain = seen ? (keep * s) / seen : keep
    const [x, y, z] = [r1 * s + grain * (r - r0 * seen), g1 * s + grain * (g - g0 * seen), b1 * s + grain * (b - b0 * seen)]
    // Une couleur claire en plein soleil ne doit pas virer au blanc pur.
    const top = Math.max(x, y, z)
    const soft = top > 0.75 ? (0.75 + 0.25 * (1 - Math.exp(-(top - 0.75) / 0.25))) / top : 1
    data[k] = BYTE[Math.round(Math.min(1, Math.max(0, r + (x * soft - r) * w)) * 4096)]
    data[k + 1] = BYTE[Math.round(Math.min(1, Math.max(0, g + (y * soft - g) * w)) * 4096)]
    data[k + 2] = BYTE[Math.round(Math.min(1, Math.max(0, b + (z * soft - b) * w)) * 4096)]
  }
}

/** Repeint plusieurs parties. Tout se décide sur l'image de départ : leur ordre ne compte pas. `ids` : inutile si aucune ne vise des pans. */
export function repaintAll(px: Pixels, codes: Uint8Array, ids: Uint8Array | null, width: number, height: number, parts: Pick<Part, 'zone' | 'pans' | 'tint' | 'material'>[]) {
  const coats = parts.flatMap(({ zone, pans, tint, material }) => (tint ? [{ coat: coat(px, codes, width, height, zone, tint.from, pans && ids ? { ids, pans } : undefined, isLaid({ zone, material })), to: tint.to }] : []))
  for (const x of coats) if (x.coat) repaint(px, x.coat, x.to)
}

/** Plus clair ou plus foncé, plus vif ou plus doux : de -1 à 1. */
export function adjust(color: string, light: number, vivid: number): string {
  const [r, g, b] = parse(color).map((v) => v * 2 ** (light * 1.2)) as Rgb
  const y = luminance(r, g, b)
  const k = vivid < 0 ? 1 + vivid : 1 + vivid * 0.9
  return toHex([y + (r - y) * k, y + (g - y) * k, y + (b - y) * k])
}

export const tintKey = (t: Tint) => [t.to, t.from].filter(Boolean).map((c) => c!.slice(1)).join('-')
export const readTint = (s: string | undefined): Tint | null => {
  const [to, from] = (s ?? '').split('-').map((x) => `#${x}`)
  return isColor(to) ? { to, name: '', ...(isColor(from) && { from }) } : null
}
