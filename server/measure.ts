import sharp from 'sharp'
import { codeOf } from '../shared/pans.ts'
import { coat } from '../shared/tint.ts'
import { rootOf, ZONES, zoneCode, type AutoSize, type Layer, type Picture, type Project, type View } from '../shared/types.ts'
import { areasOf, isGuess, knownSizes, referenceOf, type Codes } from '../shared/wall.ts'
import { listLayer, readCodes, readPans } from './layers.ts'
import { dropFile, filePath, save } from './store.ts'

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
  const each = ref ? areasOf(house, ref, pans) : {}
  const areas: AutoSize['areas'] = {}
  for (const [id, m2] of Object.entries(each)) {
    const zone = ZONES[pans.zones[Number(id)] - 1]
    areas[zone] = (areas[zone] ?? 0) + m2
  }
  // Une peinture ne couvre que les pans de cette couleur, pas les vitres.
  const code = zoneCode('menuiserie')
  const all = codes.codes.reduce((n, c) => n + +(c === code), 0)
  let paint = 1
  if (all) {
    const data = await sharp(filePath(p.id, base.file)).resize(codes.width, codes.height, { fit: 'fill' }).removeAlpha().toColourspace('srgb').raw().toBuffer()
    const found = coat({ data, channels: 3 }, codes.codes, codes.width, codes.height, 'menuiserie')
    if (found) paint = Math.min(1, found.strength.reduce((n, s) => n + +(s > 127), 0) / all)
  }
  return { areas, pans: each, paint, guess: isGuess(known) }
}

const working = new Map<string, Promise<void>>()
/** Recalcule les surfaces dont le calque ou le repère a changé, et complète un calque d'une ancienne version. Ne fait rien si tout est à jour. */
export function refreshAreas(p: Project): Promise<void> {
  const known = working.get(p.id)
  if (known) return known
  const pictures = new Map([...p.photos, ...p.views.flatMap((v) => [...v.assemblies, ...v.retouches].flatMap((x) => x.picture ?? []))].map((x) => [x.id, x]))
  const stale = p.views.flatMap((view) => view.layers.flatMap((layer) => {
    const base = pictures.get(layer.pictureId)
    if (!layer.file || !base) return []
    const key = JSON.stringify([layer.file, layer.scale, view.works[rootOf(base)]?.gauge, base.elements?.length])
    return layer.auto?.key === key && layer.auto.pans && layer.pans ? [] : [{ view, layer, base, key }]
  }))
  if (!stale.length) return Promise.resolve()
  const work = (async () => {
    const old: string[] = []
    for (const { view, layer, base, key } of stale) {
      const { file } = layer
      // Un calque illisible ne doit pas empêcher d'ouvrir le projet.
      const listed = layer.pans ? {} : await listLayer(p.id, file!, base).catch((e: Error) => {
        console.error('[zones]', e)
        return { pans: [] }
      })
      // Les zones ont été corrigées pendant ce temps : leurs surfaces viennent d'être demandées à part.
      if (layer.file !== file) {
        if ('file' in listed) dropFile(p, listed.file)
        continue
      }
      Object.assign(layer, listed)
      if (layer.file !== file) old.push(file!)
      const found = await measureLayer(p, view, layer, base).catch((e: Error) => {
        console.error('[surfaces]', e)
        return { areas: {}, pans: {}, paint: 1, guess: true }
      })
      layer.auto = { key: key.replace(file!, layer.file!), ...found }
    }
    save(p)
    for (const file of old) dropFile(p, file)
  })().finally(() => working.delete(p.id))
  working.set(p.id, work)
  return work
}
