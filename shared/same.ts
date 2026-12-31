import {
  anglesOf, isChanged, isDated, isMisread, lacksRest, layerOf, pansOf, partsOf, rootOf, todayOf,
  type Angle, type Layer, type Part, type Project, type Render, type Retouch, type View, type Zone,
} from './types.ts'

/** Reprendre sur une photo les changements faits sur une autre, prise d'un autre angle. */

/** D'un côté de la maison à l'autre, ce sont les mêmes murs et le même toit. Une pièce n'a rien en commun avec la suivante. */
export const canCopy = (from: View, to: View) => from === to || (!from.inside && !to.inside)

/** Une autre photo peut recevoir ce qui est fait sur celle-ci. */
export const hasOthers = (p: Project, { view, root }: Angle) => p.views.some((v) => canCopy(view, v) && anglesOf(p, v).some((a) => a.root !== root))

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

/** Ce qui couvre la plus grande part d'une zone dont les bâtiments diffèrent. Rien si c'est « comme aujourd'hui ». */
export function mostSeen(layer: Layer | undefined, zone: Zone, parts: Part[]): Part | undefined {
  const all = pansOf(layer, zone)
  const share = (part?: Part) => all.reduce((sum, x) => sum + ((part ? part.pans?.includes(x.id) : !parts.some((y) => y.pans?.includes(x.id))) ? x.share : 0), 0)
  return parts.reduce<Part | undefined>((best, x) => (share(x) > share(best) ? x : best), undefined)
}

/** Cette photo de la pièce n'a que ses murs, et l'autre change aussi le plafond, le sol ou les portes : il faut d'abord les y repérer. */
export const needsRest = (view: View, layer: Layer | undefined, parts: Part[]) =>
  lacksRest(view, layer) && parts.some((x) => x.zone !== 'interieur' && !layer!.shares[x.zone] && !layer!.left?.includes(x.zone))

/** Combien d'images l'IA devra créer, au plus. Les teintes et ce qui existe déjà ne coûtent rien. */
export function imagesFor(p: Project, from: Angle, to: Angle): number {
  const { parts, elements } = changesOf(p, from)
  let base = todayOf(to.base).id
  const found = layerOf(to.view, todayOf(to.base))
  const layer = isMisread(to.view, found) ? undefined : found
  const rest = needsRest(to.view, layer, parts)
  const renders = new Set(parts.filter((x) => x.render && (!layer?.file || rest || layer.shares[x.zone]) && !sameRender(p, to, x.render)).map((x) => x.render!.id))
  const placed = elements.filter((e) => {
    const known = sameElement(p, to, e, base)
    if (known) base = known.picture!.id
    return !known
  })
  return (layer?.file && !rest ? 0 : 1) + renders.size + placed.length
}

/** Tout ce qui change sur la première photo est déjà pareil sur la seconde. Dans une pièce, la seconde peut en montrer plus : cela lui reste. */
export function isSame(p: Project, from: Angle, to: Angle): boolean {
  if (!isChanged(p, to)) return false
  const [a, b] = [changesOf(p, from), changesOf(p, to)]
  const layer = layerOf(to.view, to.base)
  const parts = a.parts.filter((x) => layer?.shares[x.zone])
  const alike = (x: Part, y: Part) => y.zone === x.zone && y.tint?.to === x.tint?.to && (x.render ? sameRender(p, to, x.render)?.id === y.render?.id : !y.render)
  // Posé partout d'un côté et sur un seul bâtiment de l'autre, ce n'est pas pareil. Dans le doute, on ne dit pas « déjà pareille ».
  const spread = (x: Part, y: Part) => (x.pans ? !!y.pans || pansOf(layer!, x.zone).length < 2 : !y.pans)
  return a.elements.length === b.elements.length
    && parts.every((x) => b.parts.some((y) => alike(x, y) && spread(x, y)))
    && (!!to.view.inside || b.parts.every((y) => parts.some((x) => alike(x, y))))
}
