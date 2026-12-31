import { picksIn } from './looks.ts'
import { areasOf3d } from './areas3d.ts'
import { amountOf, costOf, elementCost, type Price } from './prices.ts'
import {
  isBusy, isDated, layerOf, OUTSIDE, partName, rootOf, sidesOf,
  type Look, type Part, type Picture, type Project, type Variant, type View, type Zone,
} from './types.ts'

/** Un côté de la maison vu avec un projet complet. */
export interface Face {
  view: View
  /** La photo qui représente ce côté. */
  root: string
  base: Picture
  look: Look
  /** Les images que Codex n'a pas encore faites. */
  missing: { photoId: string; materialId: string; zone: Zone }[]
  /** Celles qu'il est en train de faire. */
  running: number
  /** Ce que le projet change ici, même sans image. */
  costs: { zone: Zone | 'element'; name: string; cost: Price | null }[]
  /** Les surfaces de cette façade ne sont pas encore repérées : le budget ne la compte pas. */
  unmeasured: boolean
}

/** Applique un projet à chaque dossier, avec les rendus qui existent déjà. */
export function facesOf(p: Project, variant: Variant): Face[] {
  return sidesOf(p).map(({ view, root, base, work }): Face => {
    const layer = layerOf(view, base)
    const face: Face = { view, root, base, look: { picks: {}, tints: {} }, missing: [], running: 0, costs: [], unmeasured: false }
    for (const zone of OUTSIDE) {
      const material = p.materials.find((m) => m.id === variant.materials[zone])
      const tint = variant.tints[zone]
      // Cette façade ne montre pas cette partie de la maison.
      if ((!material && !tint) || (layer?.file ? !layer.shares[zone] : zone === 'soubassement')) continue
      if (material) {
        const mine = p.renders.filter((r) => r.viewId === view.id && r.zone === zone && r.materialId === material.id && rootOf(r.base) === rootOf(base))
        const done = mine.filter((r) => r.status === 'done' && r.picture && !isDated(material, r))
        const posed = picksIn(work)
        const best = done.find((r) => posed.includes(r.id)) ?? done.at(-1)
        if (best) face.look.picks[zone] = best.id
        else if (mine.some((r) => isBusy(r.status))) face.running++
        else face.missing.push({ photoId: root, materialId: material.id, zone })
      }
      if (tint) face.look.tints![zone] = tint
      const part: Pick<Part, 'zone' | 'name' | 'material' | 'tint'> = { zone, material, tint, name: partName(zone, material, tint) }
      if (!layer?.file) face.unmeasured = true
      else face.costs.push({ zone, name: part.name, cost: costOf(amountOf(layer, base, part), part) })
    }
    for (const e of base.elements ?? []) face.costs.push({ zone: 'element', name: e.name, cost: elementCost(p, e) })
    return face
  })
}

/**
 * Ce que coûterait le projet pour toute la maison. Une photo ne montre jamais qu'un versant du toit : quand la maison a une
 * maquette, c'est elle qui donne la surface de la toiture. `roof` : cette surface, si elle a servi.
 */
export function costsOf(p: Project, variant: Variant, faces = facesOf(p, variant)): { costs: Face['costs']; roof?: number } {
  const costs = faces.flatMap((f) => f.costs)
  const [material, tint] = [p.materials.find((m) => m.id === variant.materials.toit), variant.tints.toit]
  if (!p.maquette || (!material && !tint)) return { costs }
  const roof = Object.values(areasOf3d(p.maquette)).reduce((sum, x) => sum + (x.toit ?? 0), 0)
  const part = { zone: 'toit' as const, material, tint, name: partName('toit', material, tint) }
  return { costs: [...costs.filter((x) => x.zone !== 'toit'), { zone: 'toit', name: part.name, cost: costOf(roof, part) }], roof }
}

/** Le premier projet part de ce qui est déjà posé : sur chaque partie, le matériau le plus présent. */
export function guessMaterials(p: Project): Variant['materials'] {
  return Object.fromEntries(OUTSIDE.flatMap((zone) => {
    const ids = p.views.flatMap((v) => Object.values(v.works)).flatMap(picksIn).flatMap((id) => p.renders.find((r) => r.id === id && r.zone === zone)?.materialId ?? [])
    const best = [...new Set(ids)].sort((a, b) => ids.filter((x) => x === b).length - ids.filter((x) => x === a).length)[0]
    return best ? [[zone, best]] : []
  }))
}
