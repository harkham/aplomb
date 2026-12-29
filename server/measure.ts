import sharp from 'sharp'
import { codeOf } from '../shared/pans.ts'
import { coat } from '../shared/tint.ts'
import { rootOf, zoneCode, type AutoSize, type Layer, type Picture, type Project, type View } from '../shared/types.ts'
import { areasOf, isGuess, knownSizes, referenceOf, type Codes } from '../shared/wall.ts'
import { readCodes, readPans } from './layers.ts'
import { filePath, save } from './store.ts'

/** Le calque se lit en plus petit : c'est bien assez précis pour trouver un mur. */
const SMALL = 1000

const smallSize = (base: Picture) => {
  const k = Math.min(1, SMALL / base.width)
  return { width: Math.round(base.width * k), height: Math.round(base.height * k) }
}
export async function smallCodes(p: Project, layer: Layer | undefined, base: Picture): Promise<Codes> {
  const size = smallSize(base)
  return { ...size, codes: layer?.file ? await readCodes(p.id, layer.file, size) : new Uint8Array(size.width * size.height) }
}

async function measureLayer(p: Project, view: View, layer: Layer, base: Picture): Promise<Omit<AutoSize, 'key'>> {
  const pans = await readPans(filePath(p.id, layer.file!), smallSize(base))
  /** Ce qui est à changer, et toute la maison telle qu'elle est, murs laissés de côté compris. */
  const codes = { ...smallSize(base), codes: pans.ids.map((id) => (id ? codeOf(pans, id) : 0)) }
  const house = { ...codes, codes: pans.ids.map((id) => pans.zones[id]) }
  const known = knownSizes(view, base, layer)
  const ref = referenceOf(house, known)
  const areas = ref ? areasOf(house, ref, codes.codes) : {}
  // Une peinture ne couvre que les pans de cette couleur, pas les vitres.
  const code = zoneCode('menuiserie')
  const all = codes.codes.reduce((n, c) => n + +(c === code), 0)
  let paint = 1
  if (all) {
    const data = await sharp(filePath(p.id, base.file)).resize(codes.width, codes.height, { fit: 'fill' }).removeAlpha().toColourspace('srgb').raw().toBuffer()
    const found = coat({ data, channels: 3 }, codes.codes, codes.width, codes.height, 'menuiserie')
    if (found) paint = Math.min(1, found.strength.reduce((n, s) => n + +(s > 127), 0) / all)
  }
  return { areas, paint, guess: isGuess(known) }
}

const working = new Map<string, Promise<void>>()
/** Recalcule les surfaces dont le calque ou le repère a changé. Ne fait rien si tout est à jour. */
export function refreshAreas(p: Project): Promise<void> {
  const known = working.get(p.id)
  if (known) return known
  const pictures = new Map([...p.photos, ...p.views.flatMap((v) => [...v.assemblies, ...v.retouches].flatMap((x) => x.picture ?? []))].map((x) => [x.id, x]))
  const stale = p.views.flatMap((view) => view.layers.flatMap((layer) => {
    const base = pictures.get(layer.pictureId)
    if (!layer.file || !base) return []
    const key = JSON.stringify([layer.file, layer.scale, view.works[rootOf(base)]?.gauge, base.elements?.length])
    return layer.auto?.key === key ? [] : [{ view, layer, base, key }]
  }))
  if (!stale.length) return Promise.resolve()
  const work = (async () => {
    for (const { view, layer, base, key } of stale) {
      // Un calque illisible ne doit pas empêcher d'ouvrir le projet.
      const found = await measureLayer(p, view, layer, base).catch((e: Error) => {
        console.error('[surfaces]', e)
        return { areas: {}, paint: 1, guess: true }
      })
      layer.auto = { key, ...found }
    }
    save(p)
  })().finally(() => working.delete(p.id))
  working.set(p.id, work)
  return work
}
