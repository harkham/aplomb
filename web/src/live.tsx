import { useEffect, useRef, useState } from 'react'
import { coat, isLaid, repaint, type Coat } from '../../shared/tint.ts'
import { codeOf } from '../../shared/pans.ts'
import { zoneCode, type Part, type Picture, type Zone } from '../../shared/types.ts'
import { loadPans, type Codes } from './mask.ts'

/** Assez fin pour l'écran, assez petit pour suivre un curseur sans à-coup. */
const WIDE = 1200

interface Scene {
  image: ImageData
  codes: Codes
  /** Le pan de chaque pixel. */
  ids: Uint8Array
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
      const [pans] = await Promise.all([loadPans(layer, width, height), img.decode()])
      const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!
      ctx.drawImage(img, 0, 0, width, height)
      return { image: ctx.getImageData(0, 0, width, height), codes: pans.ids.map((id) => codeOf(pans, id)), ids: pans.ids }
    })()
    loaded.set(key, work)
    work.catch(() => loaded.delete(key))
    // Quelques photos suffisent : chacune pèse plusieurs mégaoctets.
    if (loaded.size > 4) loaded.delete(loaded.keys().next().value!)
  }
  return loaded.get(key)!
}

const coats = new WeakMap<Scene, Map<string, Coat | null>>()
/** `pans` : seulement ceux-là. Absents : toute la zone. `laid` : voir `isLaid`. */
function coatOf(scene: Scene, zone: Zone, from?: string, pans?: number[], laid = false) {
  const mine = coats.get(scene) ?? new Map<string, Coat | null>()
  coats.set(scene, mine)
  const key = `${zone} ${from} ${pans ?? ''} ${laid}`
  if (!mine.has(key)) mine.set(key, coat({ data: scene.image.data, channels: 4 }, scene.codes, scene.image.width, scene.image.height, zone, from, pans && { ids: scene.ids, pans }, laid))
  return mine.get(key)!
}

export interface Source {
  /** Adresse de la photo montée sans teinte, et celle de ses zones. */
  image: string
  layer: string
  pic: Picture
}

/** Repeint la photo dans le navigateur, avec le même calcul que le serveur : la couleur suit le doigt. */
export function LiveTint({ source, parts }: { source: Source; parts: Pick<Part, 'zone' | 'pans' | 'tint' | 'material'>[] }) {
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
    for (const { zone, pans, tint, material } of parts) {
      const c = tint && coatOf(scene, zone, tint.from, pans, isLaid({ zone, material }))
      if (c) repaint({ data: out.data, channels: 4 }, c, tint.to)
    }
    Object.assign(canvas, { width, height })
    canvas.getContext('2d')!.putImageData(out, 0, 0)
  }, [scene, parts])
  return <canvas ref={ref} className="live" aria-hidden="true" />
}

/** La couleur principale d'une partie, telle qu'on la voit sur la photo. */
export async function currentColor(source: Source, zone: Zone, from?: string, pan?: number): Promise<string | null> {
  return coatOf(await load(source.image, source.layer, source.pic), zone, from, pan === undefined ? undefined : [pan])?.from ?? null
}

/** La couleur touchée, de 0 à 1 dans l'image. Rien si ce n'est pas la bonne partie de la maison. */
export async function colorAt(source: Source, x: number, y: number, zone: Zone, pan?: number): Promise<string | null> {
  const { image: { width, height, data }, codes, ids } = await load(source.image, source.layer, source.pic)
  const [cx, cy] = [Math.round(x * width), Math.round(y * height)]
  const sum = [0, 0, 0]
  let n = 0
  for (let j = Math.max(0, cy - 2); j <= Math.min(height - 1, cy + 2); j++) {
    for (let i = Math.max(0, cx - 2); i <= Math.min(width - 1, cx + 2); i++) {
      const k = j * width + i
      if (codes[k] !== zoneCode(zone) || (pan !== undefined && ids[k] !== pan)) continue
      n++
      for (let c = 0; c < 3; c++) sum[c] += data[k * 4 + c]
    }
  }
  return n ? `#${sum.map((v) => Math.round(v / n).toString(16).padStart(2, '0')).join('')}` : null
}
