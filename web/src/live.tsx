import { useEffect, useRef, useState } from 'react'
import { coat, repaint, type Coat } from '../../shared/tint.ts'
import { zoneCode, type Picture, type Tints, type Zone } from '../../shared/types.ts'
import { loadCodes, type Codes } from './mask.ts'

/** Assez fin pour l'écran, assez petit pour suivre un curseur sans à-coup. */
const WIDE = 1200

interface Scene {
  image: ImageData
  codes: Codes
}
const loaded = new Map<string, Promise<Scene>>()

/** La photo sans aucune teinte, et ses zones, à la même taille. */
function load(image: string, layer: string, pic: Picture): Promise<Scene> {
  const key = `${image} ${layer}`
  if (!loaded.has(key)) {
    const [width, height] = [Math.min(WIDE, pic.width), Math.round((pic.height * Math.min(WIDE, pic.width)) / pic.width)]
    const work = (async () => {
      const img = new Image()
      img.src = image
      const [codes] = await Promise.all([loadCodes(layer, width, height), img.decode()])
      const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!
      ctx.drawImage(img, 0, 0, width, height)
      return { image: ctx.getImageData(0, 0, width, height), codes }
    })()
    loaded.set(key, work)
    work.catch(() => loaded.delete(key))
    // Quelques photos suffisent : chacune pèse plusieurs mégaoctets.
    if (loaded.size > 4) loaded.delete(loaded.keys().next().value!)
  }
  return loaded.get(key)!
}

const coats = new WeakMap<Scene, Map<string, Coat | null>>()
function coatOf(scene: Scene, zone: Zone, from?: string) {
  const mine = coats.get(scene) ?? new Map<string, Coat | null>()
  coats.set(scene, mine)
  const key = `${zone} ${from}`
  if (!mine.has(key)) mine.set(key, coat({ data: scene.image.data, channels: 4 }, scene.codes, scene.image.width, scene.image.height, zone, from))
  return mine.get(key)!
}

export interface Source {
  /** Adresse de la photo montée sans teinte, et celle de ses zones. */
  image: string
  layer: string
  pic: Picture
}

/** Repeint la photo dans le navigateur, avec le même calcul que le serveur : la couleur suit le doigt. */
export function LiveTint({ source, tints }: { source: Source; tints: Tints }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [scene, setScene] = useState<Scene | null>(null)
  useEffect(() => {
    let alive = true
    load(source.image, source.layer, source.pic).then((s) => alive && setScene(s), () => {})
    return () => { alive = false }
  }, [source.image, source.layer])
  useEffect(() => {
    const canvas = ref.current
    if (!canvas || !scene) return
    const { width, height, data } = scene.image
    const out = new ImageData(new Uint8ClampedArray(data), width, height)
    for (const [zone, t] of Object.entries(tints)) {
      const c = coatOf(scene, zone as Zone, t.from)
      if (c) repaint({ data: out.data, channels: 4 }, c, t.to)
    }
    Object.assign(canvas, { width, height })
    canvas.getContext('2d')!.putImageData(out, 0, 0)
  }, [scene, tints])
  return <canvas ref={ref} className="live" aria-hidden="true" />
}

/** La couleur principale d'une partie, telle qu'on la voit sur la photo. */
export async function currentColor(source: Source, zone: Zone, from?: string): Promise<string | null> {
  return coatOf(await load(source.image, source.layer, source.pic), zone, from)?.from ?? null
}

/** La couleur touchée, de 0 à 1 dans l'image. Rien si ce n'est pas la bonne partie de la maison. */
export async function colorAt(source: Source, x: number, y: number, zone: Zone): Promise<string | null> {
  const { image: { width, height, data }, codes } = await load(source.image, source.layer, source.pic)
  const [cx, cy] = [Math.round(x * width), Math.round(y * height)]
  const sum = [0, 0, 0]
  let n = 0
  for (let j = Math.max(0, cy - 2); j <= Math.min(height - 1, cy + 2); j++) {
    for (let i = Math.max(0, cx - 2); i <= Math.min(width - 1, cx + 2); i++) {
      const k = j * width + i
      if (codes[k] !== zoneCode(zone)) continue
      n++
      for (let c = 0; c < 3; c++) sum[c] += data[k * 4 + c]
    }
  }
  return n ? `#${sum.map((v) => Math.round(v / n).toString(16).padStart(2, '0')).join('')}` : null
}
