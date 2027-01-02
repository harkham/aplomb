import { codeOf, copyPans, freeId, label, type Pans } from './pans.ts'
import type { Box, Point } from './plan.ts'
import { zoneCode } from './types.ts'

/**
 * « Toucher » : on montre une surface sur la photo, et un petit modèle de découpe (SAM 2.1) en trouve le contour. Il tourne dans
 * le navigateur : rien n'est envoyé à Codex. Il ne sait pas ce qu'est un mur ou un toit, c'est l'utilisateur qui le dit.
 */
export interface Spot extends Point {
  /** Vrai pour un endroit à enlever de la sélection. */
  out?: boolean
}
/** Ce qu'on a montré, en pixels de la photo. */
export interface Aim {
  points: Spot[]
  box?: Box
}
/** Une surface possible. `mask` : 1 pour chaque pixel de la photo qui en fait partie. */
export interface Choice {
  mask: Uint8Array
}
/** De la plus petite à la plus grande : une pierre, un pan de mur, la maison. `best` : celle que le modèle préfère. */
export interface Found {
  choices: Choice[]
  best: number
}
type Size = Pick<Pans, 'width' | 'height'>

/**
 * Les fichiers du modèle, figés : une autre version donnerait d'autres contours. Leur empreinte sert d'adresse, et le serveur la
 * vérifie avant de les garder. C'est la version allégée « q4 » : trois fois plus légère, et aussi juste à l'essai.
 */
export const MODEL = {
  from: 'https://huggingface.co/onnx-community/sam2.1-hiera-small-ONNX/resolve/e0218acf80c8609ba2c7e53ef9666927653193fa/onnx',
  files: [
    { name: 'vision_encoder_q4.onnx', size: 482_995, sha: '22abb6307670882a2a7b0220e2f643a00c9ac43ba6e195c93f6ee90074ff9d6b' },
    { name: 'vision_encoder_q4.onnx_data', size: 48_262_400, sha: '37d5117d329c0dc7321d4d8194df6f4d7e479522f56af1c21a20325ee8316949' },
    { name: 'prompt_encoder_mask_decoder_q4.onnx', size: 226_444, sha: 'cbd9322b1b6ecea19b51aa48e5ca618142c2e54ef38e5e99a86b95318c5de226' },
    { name: 'prompt_encoder_mask_decoder_q4.onnx_data', size: 7_130_112, sha: 'db6f6b66352ee4437fd437f2e74cc31ed5a03f0dd1f2f0d1a7409fcd1dd4a2f0' },
  ],
} as const
/** Le modèle regarde la photo étirée dans un carré de ce côté, et dessine ses contours dans un carré plus petit. */
export const [SIGHT, GRID] = [1024, 256]

/** Une tache ou un trou plus petit que cette part de l'image est une miette du modèle, pas une cheminée. */
const CRUMB = 0.0005
/** Au-delà de cette part commune, deux propositions montrent la même chose. */
const TWIN = 0.93
/** Un pan recouvert à ce point fait partie de la sélection. */
const [WITHIN, SAME] = [0.9, 0.8]
/** Un reste moins large que deux fois cette part de la photo (un centième) est un liseré. */
const SLIVER = 100

/** Les points et le cadre, comme le modèle les attend. Sans cadre, il lui en faut un vide. */
export function promptOf({ points, box }: Aim, { width, height }: Size) {
  const [kx, ky] = [SIGHT / width, SIGHT / height]
  return {
    points: Float32Array.from(points.flatMap((p) => [p.x * kx, p.y * ky])),
    labels: BigInt64Array.from(points, (p) => (p.out ? 0n : 1n)),
    box: Float32Array.from(box ? [box.x0 * kx, box.y0 * ky, box.x1 * kx, box.y1 * ky] : []),
  }
}

/** Un contour du modèle, à la taille de la photo. Il est lissé avant d'être tranché : sinon, le bord ferait des marches d'escalier. */
export function enlarge(grid: ArrayLike<number>, { width, height }: Size, side = GRID): Uint8Array {
  const out = new Uint8Array(width * height)
  const at = (k: number, n: number) => Math.min(side - 1, Math.max(0, ((k + 0.5) * side) / n - 0.5))
  const from = Int32Array.from({ length: width }, (_, x) => Math.min(side - 2, Math.floor(at(x, width))))
  const part = Float32Array.from({ length: width }, (_, x) => at(x, width) - from[x])
  const row = new Float32Array(side)
  for (let y = 0; y < height; y++) {
    const j = Math.min(side - 2, Math.floor(at(y, height)))
    const v = at(y, height) - j
    for (let i = 0; i < side; i++) row[i] = grid[j * side + i] * (1 - v) + grid[(j + 1) * side + i] * v
    for (let x = 0; x < width; x++) {
      const i = from[x]
      if (row[i] + (row[i + 1] - row[i]) * part[x] > 0) out[y * width + x] = 1
    }
  }
  return out
}

/**
 * Enlève les miettes et bouche les petits trous, sur la grille du modèle : elle a cinquante fois moins de points que la photo.
 * `touched` : les cases qu'on a montrées. Ce qui s'y trouve reste, même tout petit.
 */
export function clean(grid: ArrayLike<number>, touched: number[] = [], side = GRID): Float32Array {
  const out = Float32Array.from(grid)
  for (const full of [true, false]) {
    const { blobs, of } = label(Uint8Array.from(out, (v) => +(v > 0 === full)), { width: side, height: side })
    const kept = new Set(touched.map((i) => of[i]))
    const crumb = blobs.map((b, k) => b.size < out.length * CRUMB && !kept.has(k + 1))
    // À peine de l'autre côté du bord : lissé avec ses voisins, l'endroit ne laisse pas de trace.
    for (let i = 0; i < out.length; i++) if (of[i] && crumb[of[i] - 1]) out[i] = full ? -0.01 : 0.01
  }
  return out
}

/** Les propositions du modèle, à la taille de la photo, sans les vides ni celles qui se répètent. */
export function choicesOf(grids: ArrayLike<number>[], scores: ArrayLike<number>, size: Size, points: Spot[] = [], side = GRID): Found {
  const cell = (v: number, n: number) => Math.min(side - 1, Math.floor((v * side) / n))
  const touched = points.map((p) => cell(p.y, size.height) * side + cell(p.x, size.width))
  const all = grids.map((grid, k) => {
    const tidy = clean(grid, touched, side)
    return { grid: tidy, area: tidy.reduce((sum, v) => sum + +(v > 0), 0), score: scores[k] }
  })
  const kept: typeof all = []
  // La préférée d'abord : c'est elle qui reste quand une autre lui ressemble.
  for (const one of all.filter((x) => x.area).sort((a, b) => b.score - a.score)) {
    const twin = kept.some((x) => {
      const both = x.grid.reduce((sum, v, i) => sum + +(v > 0 && one.grid[i] > 0), 0)
      return both > TWIN * (x.area + one.area - both)
    })
    if (!twin) kept.push(one)
  }
  const best = kept[0]
  kept.sort((a, b) => a.area - b.area)
  return { choices: kept.map((x) => ({ mask: enlarge(x.grid, size, side) })), best: Math.max(0, kept.indexOf(best)) }
}

/** Combien de pixels de chaque pan : en tout, et sous la sélection. */
function countIn({ ids }: Pans, mask: Uint8Array) {
  const [total, hit] = [new Uint32Array(256), new Uint32Array(256)]
  for (let i = 0; i < ids.length; i++) {
    total[ids[i]]++
    hit[ids[i]] += mask[i]
  }
  return { total, hit }
}

/** La zone que la photo a déjà sous la sélection, s'il y en a une pour de bon : on n'a pas à la redire. */
export function zoneUnder(p: Pans, mask: Uint8Array): number {
  const { hit } = countIn(p, mask)
  const sums = new Uint32Array(256)
  hit.forEach((n, id) => { if (id) sums[p.zones[id]] += n })
  const most = Math.max(...sums)
  return most > 0.3 * hit.reduce((a, b) => a + b, 0) ? sums.indexOf(most) : 0
}

/** Les pans de cette zone presque entièrement recouverts, du plus grand au plus petit. */
const coveredBy = (p: Pans, total: Uint32Array, hit: Uint32Array, code: number) =>
  Array.from(total.keys()).filter((id) => id && total[id] && p.zones[id] === code && hit[id] > SAME * total[id]).sort((a, b) => total[b] - total[a])

/**
 * Les restes trop minces pour être une surface : ce qui disparaît quand on rétrécit `rest` de `by` pixels, puis qu'on l'élargit.
 * Il s'élargit deux fois plus : les distances se comptent en cases, sans diagonale, et une grande surface perdrait sinon ses coins.
 */
function thin(rest: Uint8Array, { width: w, height: h }: Size, by: number): Uint8Array {
  /** Vrai pour chaque pixel à `most` cases ou moins d'un pixel qui répond à `test`. Hors de la photo, il n'y a rien. */
  const near = (test: (i: number) => boolean, most: number) => {
    const far = new Uint16Array(w * h)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x
      far[i] = test(i) ? 0 : Math.min(9999, (x ? far[i - 1] : 9999) + 1, (y ? far[i - w] : 9999) + 1)
    }
    for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x
      far[i] = Math.min(far[i], (x < w - 1 ? far[i + 1] : 9999) + 1, (y < h - 1 ? far[i + w] : 9999) + 1)
    }
    return far.map((d) => +(d <= most))
  }
  const edge = near((i) => !rest[i], by)
  const thick = near((i) => !edge[i], 2 * by)
  return rest.map((v, i) => (v && !thick[i] ? 1 : 0))
}

/**
 * Ce qui changera vraiment. Le modèle prend un mur avec ses portes et ses fenêtres : celles qu'on connaît déjà restent à part, sauf
 * si on les a touchées. Une partie de la même zone aussi, quand on ne fait que redessiner la surface autour d'elle : quelqu'un l'a
 * séparée. `code` 0 : on enlève, et seules les ouvertures sont alors épargnées.
 *
 * Son contour ne tombe jamais tout à fait sur l'ancien : le liseré qui resterait de l'ancienne surface vient avec la nouvelle.
 */
export function fit(p: Pans, mask: Uint8Array, code: number, points: Spot[] = []): Uint8Array {
  const { total, hit } = countIn(p, mask)
  const whole = hit.reduce((a, b) => a + b, 0)
  const touched = new Set(points.filter((s) => !s.out).map((s) => p.ids[Math.floor(s.y) * p.width + Math.floor(s.x)]))
  const openings = [zoneCode('menuiserie'), zoneCode('boiserie')]
  const [main = 0] = code ? coveredBy(p, total, hit, code) : []
  const redrawn = hit[main] > whole / 2 && main > 0
  const spared = Array.from(total, (n, id) => {
    if (!id || !n || touched.has(id) || n >= whole / 2 || p.zones[id] === code && !redrawn) return false
    // Une ouverture se garde même à moitié recouverte. Le reste, seulement s'il est tout entier dans la sélection.
    if (openings.includes(p.zones[id])) return p.zones[id] !== code || id !== main
    return code > 0 && id !== main && hit[id] > WITHIN * n
  })
  const next = mask.map((v, i) => (v && !spared[p.ids[i]] ? 1 : 0))
  /** Les surfaces que la sélection remplace : elle en prend plus de la moitié, ou elle est surtout faite de l'une d'elles. */
  const replaced = Array.from(total, (n, id) => id > 0 && !spared[id] && (hit[id] > n / 2 || hit[id] > whole / 2))
  const rest = next.map((v, i) => +(!v && replaced[p.ids[i]]))
  const sliver = thin(rest, p, Math.max(2, Math.round(p.width / SLIVER)))
  const { blobs, of } = label(sliver, p)
  const beside = new Uint8Array(blobs.length + 1)
  for (let i = 0; i < of.length; i++) if (of[i] && (next[i - 1] || next[i + 1] || next[i - p.width] || next[i + p.width])) beside[of[i]] = 1
  // Ce qu'on a dit d'enlever ne revient pas par là.
  for (const s of points) if (s.out) beside[of[Math.floor(s.y) * p.width + Math.floor(s.x)]] = 0
  for (let i = 0; i < of.length; i++) if (beside[of[i]]) next[i] = 1
  return next
}

/**
 * Pose la sélection sur le calque, et rend le numéro de son pan. Un pan de la même zone presque entièrement recouvert est la même
 * surface, mieux dessinée : il garde son numéro, donc son matériau. Sinon, c'en est une autre, détachée de ce qui l'entourait.
 */
export function lay(from: Pans, mask: Uint8Array, code: number): { pans: Pans; id: number } {
  const p = copyPans(from)
  if (!code) {
    for (let i = 0; i < mask.length; i++) if (mask[i]) p.ids[i] = 0
    return { pans: p, id: 0 }
  }
  const { total, hit } = countIn(p, mask)
  const same = coveredBy(p, total, hit, code)
  // Plus un seul numéro libre : mieux vaut agrandir un pan de la même zone que de ne rien faire.
  const id = same[0] ?? (freeId(p) || p.zones.findIndex((_, k) => k > 0 && codeOf(p, k) === code))
  if (id <= 0) return { pans: from, id: 0 }
  p.zones[id] = code
  p.off[id] = 0
  const merged = new Set(same)
  for (let i = 0; i < mask.length; i++) if (mask[i] || merged.has(p.ids[i])) p.ids[i] = id
  return { pans: p, id }
}
