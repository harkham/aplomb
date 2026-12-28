import {
  isChanged, isDated, layerOf, partsOf, rootOf, todayOf,
  type Angle, type Part, type Project, type Render, type Retouch,
} from './types.ts'

/** Reprendre sur une photo les changements faits sur une autre, prise d'un autre angle. */

/** Les éléments ajoutés sur une photo, dans l'ordre où ils l'ont été. */
export function elementsOf({ view, base }: Angle): Retouch[] {
  const list: Retouch[] = []
  let pic = base
  while (pic.elements?.length) {
    const made = view.retouches.find((r) => r.picture?.id === pic.id)
    if (!made) break
    if (made.element) list.unshift(made)
    pic = made.from
  }
  return list
}

export const changesOf = (p: Project, from: Angle): { parts: Part[]; elements: Retouch[] } => ({
  parts: partsOf(p, from.view, from.base, from.work), elements: elementsOf(from),
})

/** Le tout premier de la lignée : une copie de copie reste la même chose. */
function origin<T extends { id: string; like?: string }>(list: T[], x: T): T {
  for (let n = 0; n < 50; n++) {
    const next = x.like && list.find((y) => y.id === x.like)
    if (!next) break
    x = next
  }
  return x
}

/** Le même rendu, déjà fait sur cette photo : inutile de le demander encore. */
export function sameRender(p: Project, to: Angle, wanted: Render): Render | undefined {
  const first = origin(p.renders, wanted)
  return p.renders.findLast((r) => {
    if (r.viewId !== to.view.id || rootOf(r.base) !== to.root || r.zone !== wanted.zone || r.status !== 'done' || !r.picture) return false
    if (isDated(p.materials.find((m) => m.id === r.materialId), r)) return false
    const mine = origin(p.renders, r)
    return mine.id === first.id || (mine.materialId === first.materialId && mine.variant === first.variant && !mine.correction && !first.correction)
  })
}

/** Le même élément, déjà posé sur cette photo après les mêmes que lui. */
export function sameElement(p: Project, to: Angle, wanted: Retouch, from: string): Retouch | undefined {
  const all = p.views.flatMap((v) => v.retouches)
  const first = origin(all, wanted).id
  return to.view.retouches.findLast((r) => r.element && r.picture && r.from.id === from && origin(all, r).id === first)
}

/** Combien d'images l'IA devra créer. Les teintes et ce qui existe déjà ne coûtent rien. */
export function imagesFor(p: Project, from: Angle, to: Angle): number {
  const { parts, elements } = changesOf(p, from)
  let base = todayOf(to.base).id
  const layer = layerOf(to.view, todayOf(to.base))
  const renders = parts.filter((x) => x.render && (!layer?.file || layer.shares[x.zone]) && !sameRender(p, to, x.render))
  const placed = elements.filter((e) => {
    const known = sameElement(p, to, e, base)
    if (known) base = known.picture!.id
    return !known
  })
  return (layer?.file ? 0 : 1) + renders.length + placed.length
}

/** Tout ce qui change sur la première photo est déjà pareil sur la seconde. */
export function isSame(p: Project, from: Angle, to: Angle): boolean {
  if (!isChanged(p, to)) return false
  const [a, b] = [changesOf(p, from), changesOf(p, to)]
  const layer = layerOf(to.view, to.base)
  const parts = a.parts.filter((x) => layer?.shares[x.zone])
  return parts.length === b.parts.length && a.elements.length === b.elements.length && parts.every((x) => {
    const y = b.parts.find((z) => z.zone === x.zone)
    return !!y && y.tint?.to === x.tint?.to && (x.render ? sameRender(p, to, x.render)?.id === y.render?.id : !y.render)
  })
}
