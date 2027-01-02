import * as ort from 'onnxruntime-web/webgpu'
import engine from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import { choicesOf, GRID, MODEL, promptOf, SIGHT, type Aim, type Found } from '../../shared/touch.ts'

/** Le calcul se fait à part : il prend plusieurs secondes sans carte graphique, et l'écran doit continuer à répondre. */
export type Ask = { kind: 'open'; src: string; width: number; height: number } | { kind: 'aim'; n: number; aim: Aim }
export type Answer =
  | { kind: 'loading'; share: number }
  | { kind: 'reading' }
  | { kind: 'ready' }
  | { kind: 'found'; n: number; found: Found }
  | { kind: 'failed' }

const STORE = 'aplomb-toucher'
/** Le moteur, une fois décompressé. Son poids exact change d'une version à l'autre : il ne sert qu'à l'avancement. */
const ENGINE_SIZE = 28_800_000
const TOTAL = MODEL.files.reduce((sum, f) => sum + f.size, ENGINE_SIZE)

const say = (a: Answer, transfer: Transferable[] = []) => postMessage(a, { transfer })

let size = { width: 0, height: 0 }
let decoder: ort.InferenceSession
/** Ce que le modèle a vu de la photo : toucher ensuite ne prend plus qu'un instant. */
let seen: ort.InferenceSession.OnnxValueMapType

/**
 * Un gros fichier, gardé sur l'appareil. Le cache ordinaire du navigateur refuse souvent ceux de cette taille. Celui-ci n'existe
 * qu'en https ou sur l'ordinateur même : ailleurs, on retélécharge.
 */
async function take(url: string, more: (bytes: number) => void, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  const store = await self.caches?.open(STORE).catch(() => undefined)
  const kept = await store?.match(url)
  const r = kept ?? await fetch(url, { signal })
  if (!r.ok || !r.body) throw new Error(`${url} : ${r.status}`)
  const chunks: Uint8Array<ArrayBuffer>[] = []
  for (const reader = r.body.getReader(); ;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    more(value.length)
  }
  const blob = new Blob(chunks)
  // Plus de place sur l'appareil : tant pis, l'outil marche quand même.
  if (!kept) await store?.put(url, new Response(blob)).catch(() => {})
  return new Uint8Array(await blob.arrayBuffer())
}

/** Le modèle ou le moteur d'une ancienne version ne servira plus. */
async function tidy(urls: string[]) {
  const store = await self.caches?.open(STORE)
  const mine = new Set(urls.map((u) => new URL(u, location.href).href))
  for (const old of (await store?.keys()) ?? []) if (!mine.has(old.url)) await store.delete(old)
}

async function load() {
  let done = 0
  // Un seul fichier manque et tout s'arrête : l'avancement des autres ferait croire que ça continue.
  const stop = new AbortController()
  const more = (bytes: number) => {
    done += bytes
    if (!stop.signal.aborted) say({ kind: 'loading', share: Math.min(1, done / TOTAL) })
  }
  const urls = [engine, ...MODEL.files.map((f) => `/api/touch/${f.sha}`)]
  const [wasm, ...files] = await Promise.all(urls.map((u) => take(u, more, stop.signal))).catch((e) => { stop.abort(); throw e })
  tidy(urls).catch(() => {})
  ort.env.wasm.wasmBinary = wasm.buffer
  // Plusieurs fils demanderaient d'isoler la page, et les fonds de carte de l'IGN n'y passeraient plus.
  if (!self.crossOriginIsolated) ort.env.wasm.numThreads = 1
  const open = (k: number, by: string) => ort.InferenceSession.create(files[k], { executionProviders: [by], logSeverityLevel: 3, externalData: [{ path: MODEL.files[k + 1].name, data: files[k + 1] }] })
  decoder = await open(2, 'wasm')
  return (by: string) => open(0, by)
}

/** La photo telle que le modèle l'attend : un carré, chaque couleur recentrée. */
async function pixels(src: string): Promise<ort.Tensor> {
  const r = await fetch(src)
  if (!r.ok) throw new Error(`${src} : ${r.status}`)
  const photo = await createImageBitmap(await r.blob())
  const ctx = new OffscreenCanvas(SIGHT, SIGHT).getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(photo, 0, 0, SIGHT, SIGHT)
  photo.close()
  const { data } = ctx.getImageData(0, 0, SIGHT, SIGHT)
  const n = SIGHT * SIGHT
  const out = new Float32Array(n * 3)
  const [mean, spread] = [[0.485, 0.456, 0.406], [0.229, 0.224, 0.225]]
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) out[c * n + i] = (data[i * 4 + c] / 255 - mean[c]) / spread[c]
  return new ort.Tensor('float32', out, [1, 3, SIGHT, SIGHT])
}

async function read(src: string, encoder: (by: string) => Promise<ort.InferenceSession>) {
  const pixel_values = await pixels(src)
  const look = async (by: string) => {
    const session = await encoder(by)
    try {
      return await session.run({ pixel_values })
    } finally {
      // Une seule photo par ouverture : sur un téléphone, cette mémoire compte.
      await session.release()
    }
  }
  const card = await (navigator as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu?.requestAdapter().catch(() => null)
  // Une carte graphique trop petite, ou un pilote qui refuse : le processeur fait la même chose, en plus lent.
  return card ? look('webgpu').catch(() => look('wasm')) : look('wasm')
}

async function find(aim: Aim): Promise<Found> {
  const { points, labels, box } = promptOf(aim, size)
  const out = await decoder.run({
    ...seen,
    input_points: new ort.Tensor('float32', points, [1, 1, labels.length, 2]),
    input_labels: new ort.Tensor('int64', labels, [1, 1, labels.length]),
    input_boxes: new ort.Tensor('float32', box, [1, box.length / 4, 4]),
  })
  const [grids, scores] = [out.pred_masks.data as Float32Array, out.iou_scores.data as Float32Array]
  return choicesOf(Array.from(scores, (_, k) => grids.subarray(k * GRID * GRID, (k + 1) * GRID * GRID)), scores, size, points.length ? aim.points : [])
}

/** Les gestes se suivent : seul le dernier compte, inutile de calculer ceux d'avant. */
let wanted = 0
let busy = Promise.resolve()

onmessage = ({ data }: MessageEvent<Ask>) => {
  if (data.kind === 'aim') wanted = data.n
  busy = busy.then(async () => {
    if (data.kind === 'open') {
      size = data
      const encoder = await load()
      say({ kind: 'reading' })
      seen = await read(data.src, encoder)
      say({ kind: 'ready' })
    } else if (data.n === wanted) {
      const found = await find(data.aim)
      say({ kind: 'found', n: data.n, found }, found.choices.map((c) => c.mask.buffer))
    }
  }).catch((e) => {
    console.error(e)
    say({ kind: 'failed' })
  })
}
