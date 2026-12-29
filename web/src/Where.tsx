import { useEffect, useRef, type ReactNode } from 'react'
import type { Pans } from '../../shared/pans.ts'
import type { Point } from '../../shared/plan.ts'
import { finishOf, isMixed } from '../../shared/looks.ts'
import { pansOf, placeName, whereOf, type Layer, type Look, type Picture, type Zone } from '../../shared/types.ts'
import { glow, loadPans, panAt } from './mask.ts'

/** Viser un seul bâtiment : d'une liste, ou en le touchant sur la photo. */

/** Assez fin pour l'écran, et bien plus léger que la photo entière. */
const WIDE = 1200
const loaded = new Map<string, Promise<Pans>>()
function pansFor(url: string, pic: Picture): Promise<Pans> {
  if (!loaded.has(url)) {
    const k = Math.min(1, WIDE / pic.width)
    const work = loadPans(url, Math.round(pic.width * k), Math.round(pic.height * k))
    loaded.set(url, work)
    work.catch(() => loaded.delete(url))
    if (loaded.size > 4) loaded.delete(loaded.keys().next().value!)
  }
  return loaded.get(url)!
}

/** Le pan touché. `at` : de 0 à 1 sur l'image. */
export async function touched(url: string, pic: Picture, at: Point): Promise<number> {
  const pans = await pansFor(url, pic)
  return panAt(pans, { x: at.x * pans.width, y: at.y * pans.height }, pans.width / 120)
}

/** Ce qu'on montre un instant sur la photo, après l'avoir choisi. */
export interface Lit {
  ids: number[]
  text: string
  /** Change à chaque fois : montrer deux fois le même le fait briller deux fois. */
  at: number
}

/** Le contour du bâtiment choisi. Il s'efface aussitôt : c'est le matériau qu'on est venu voir. */
export function Glow({ url, pic, lit }: { url: string; pic: Picture; lit: Lit }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let alive = true
    pansFor(url, pic).then((pans) => {
      if (alive && ref.current) glow(ref.current, pans, lit.ids)
    }, () => {})
    return () => { alive = false }
  }, [url])
  return <canvas ref={ref} className="glow" aria-hidden="true" />
}

const capital = (s: string) => s[0].toUpperCase() + s.slice(1)

/**
 * Le pan visé, s'il y en a plusieurs. Sans choix : toute la zone, sauf si ses bâtiments portent déjà des matériaux différents.
 * On part alors du plus grand, sinon le premier clic les effacerait tous.
 */
export function aimed(look: Look, layer: Layer | undefined, zone: Zone, wanted: number | 'partout' | undefined): number | undefined {
  const pans = pansOf(layer, zone)
  if (pans.length < 2 || wanted === 'partout') return undefined
  if (pans.some((x) => x.id === wanted)) return wanted
  return isMixed(look, layer, zone) ? pans.reduce((a, b) => (b.share > a.share ? b : a)).id : undefined
}

/** « Où ? » : partout, ou un seul bâtiment. Rien à demander s'il n'y en a qu'un. */
export function Where({ layer, zone, pan, look, onAim, children }: { layer: Layer | undefined; zone: Zone; pan?: number; look: Look; onAim: (pan: number | 'partout') => void; children?: ReactNode }) {
  const pans = pansOf(layer, zone)
  if (!layer || pans.length < 2) return null
  return (
    <>
      <div className="where">
        <label htmlFor="ou">Où ?</label>
        <select id="ou" value={pan ?? 'partout'} onChange={(e) => onAim(Number(e.target.value) || 'partout')}>
          <option value="partout">Partout</option>
          {pans.map((x) => <option key={x.id} value={x.id}>{capital(whereOf(layer, zone, [x.id]))}</option>)}
        </select>
      </div>
      {pan === undefined && isMixed(look, layer, zone) && <p className="hint">Tout n'est pas pareil aujourd'hui : un choix fait ici s'appliquera partout.</p>}
      {children}
    </>
  )
}

/** Où un matériau est posé, quand il ne l'est pas partout : « à droite ». Vide sinon. */
export function placesOf(look: Look, layer: Layer | undefined, zone: Zone, renders: string[]): string {
  if (!layer || !isMixed(look, layer, zone)) return ''
  const ids = pansOf(layer, zone).filter((x) => renders.includes(finishOf(look, zone, x.id).pick ?? '')).map((x) => x.id)
  return ids.length ? whereOf(layer, zone, ids) : ''
}

export const spotName = (layer: Layer, zone: Zone, pan?: number) => placeName({ zone, where: pan === undefined ? undefined : whereOf(layer, zone, [pan]) })
