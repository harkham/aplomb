import { montage } from '../shared/montage.ts'
import { anglesOf, isChanged, mainAngles, partsOf, todayOf, type Angle, type Project, type ProjectSummary, type SideSummary } from '../shared/types.ts'
import { touchedAt } from './store.ts'

/** En dessous, la bande de l'accueil aurait un trou : d'autres photos la complètent. */
const FEW = 4
/** Au-delà, l'accueil serait long à charger, et personne n'irait au bout. */
const MANY = 10

function sideOf(p: Project, { view, root, base, work }: Angle, changed: boolean): SideSummary {
  const today = todayOf(base)
  return {
    root,
    name: view.loose ? '' : view.name,
    thumb: `/files/${p.id}/${today.thumb}`,
    ratio: today.width / today.height,
    today: montage(p, view, today, { picks: {} }),
    project: changed ? montage(p, view, base, work) : null,
    parts: [
      ...partsOf(p, view, base, work).map(({ zone, where, name }) => ({ zone, where, name })),
      ...(base.elements ?? []).map(({ name }) => ({ zone: 'element' as const, name })),
    ],
  }
}

/** Ce que l'accueil montre d'un projet : une photo par côté de la maison et par pièce, celles qui ont changé d'abord. */
export function summaryOf(p: Project): ProjectSummary {
  const sides = mainAngles(p)
  const others = p.views.flatMap((v) => anglesOf(p, v)).filter((a) => !sides.some((s) => s.root === a.root))
  const byChange = (list: Angle[]) => list.map((a) => ({ a, changed: isChanged(p, a) })).sort((x, y) => Number(y.changed) - Number(x.changed))
  return {
    id: p.id, name: p.name, touchedAt: touchedAt(p), photos: p.photos.length, scenes: p.scenes.length,
    news: p.remarks?.filter((r) => !r.read).length ?? 0,
    sides: byChange([...sides, ...byChange(others).map((x) => x.a).slice(0, Math.max(0, FEW - sides.length))])
      .slice(0, MANY).map(({ a, changed }) => sideOf(p, a, changed)),
  }
}
